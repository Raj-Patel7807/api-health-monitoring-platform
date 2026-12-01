"""Pydantic schemas for notification channel CRUD and validation (US-03).

Secret validation rules per API.md:
  slack   — must start with https://hooks.slack.com/
  email   — valid email address

The raw secret is write-only and is never returned in any response.
"""

import json
import re
from datetime import datetime
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic_core import PydanticCustomError

from app.modules.channels.models import ChannelType

# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _validate_secret(channel_type: ChannelType, secret: str) -> str:
    """Validate secret_value according to channel type rules from API.md."""
    s = secret.strip()
    if not s:
        raise PydanticCustomError("value_error", "Secret value cannot be empty.")

    if channel_type == ChannelType.slack:
        if not s.startswith("https://hooks.slack.com/"):
            raise PydanticCustomError(
                "value_error",
                "Slack webhook URL must start with https://hooks.slack.com/",
            )

    elif channel_type == ChannelType.email:
        if not _EMAIL_RE.match(s):
            raise PydanticCustomError("value_error", "Must be a valid email address.")

    return s


def _make_display_hint(channel_type: ChannelType, secret: str) -> str:
    """Build a safe, non-secret preview of the secret for UI display.

    The result is stored in secret_display_hint and shown to users; it must
    never allow reconstruction of the full secret.
    """
    s = secret.strip()

    if channel_type == ChannelType.slack:
        # Show host + first few path chars + "…" + last 3 chars of path
        parsed = urlparse(s)
        path = parsed.path or ""
        suffix = path[-3:] if len(path) >= 3 else path
        return f"{parsed.netloc}/…/{suffix}"

    if channel_type == ChannelType.email:  # noqa: SIM102
        # Show only first char + domain: "r…@example.com"
        local, _, domain = s.partition("@")
        return f"{local[0]}…@{domain}" if local else f"…@{domain}"

    return "…"  # type: ignore[unreachable]


# ---------------------------------------------------------------------------
# Request schemas
# ---------------------------------------------------------------------------


class ChannelCreateRequest(BaseModel):
    type: ChannelType
    name: str = Field(..., min_length=1, max_length=150)
    monitor_id: UUID | None = None
    # Write-only; validated against type then discarded after hint is built.
    secret_value: str = Field(..., min_length=1)
    configuration: dict[str, Any] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise PydanticCustomError("value_error", "Name cannot be empty or whitespace only.")
        return cleaned

    @model_validator(mode="after")
    def validate_secret_against_type(self) -> "ChannelCreateRequest":
        self.secret_value = _validate_secret(self.type, self.secret_value)
        return self


class ChannelUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    is_enabled: bool | None = None
    # Omit to keep the current secret; provide to rotate it.
    secret_value: str | None = Field(default=None, min_length=1)
    configuration: dict[str, Any] | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str | None) -> str | None:
        if v is not None:
            cleaned = v.strip()
            if not cleaned:
                raise PydanticCustomError("value_error", "Name cannot be empty or whitespace only.")
            return cleaned
        return v


# ---------------------------------------------------------------------------
# Response schemas
# ---------------------------------------------------------------------------


class ChannelResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    type: ChannelType
    name: str
    monitor_id: UUID | None
    is_enabled: bool
    secret_display_hint: str | None
    configuration: dict[str, Any]
    created_at: datetime
    updated_at: datetime

    @field_validator("configuration", mode="before")
    @classmethod
    def parse_configuration(cls, v: Any) -> dict[str, Any]:
        if isinstance(v, str):
            try:
                parsed = json.loads(v)
                if isinstance(parsed, dict):
                    return parsed
                return {}
            except Exception:
                return {}
        if isinstance(v, dict):
            return v
        return {}


class ChannelListResponse(BaseModel):
    items: list[ChannelResponse]
