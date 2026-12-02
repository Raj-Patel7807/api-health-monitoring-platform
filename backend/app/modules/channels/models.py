"""SQLAlchemy ORM model for notification_channels (US-03)."""

import enum
from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import JSON, Boolean, Enum, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, DateTimeUTC


class ChannelType(enum.StrEnum):
    slack = "slack"
    email = "email"


class NotificationChannel(Base):
    """A team notification target. Historical deliveries retain their original type.

    ``monitor_id=None`` means the channel applies to the whole team.
    The raw secret is **never** stored in plaintext — only AES-256-GCM encrypted
    in ``secret_ref`` and exposed as a safe display hint in ``secret_display_hint``.
    """

    __tablename__ = "notification_channels"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    team_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    monitor_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    type: Mapped[str] = mapped_column(
        # PostgreSQL retains retired values for incident delivery history.
        Enum("slack", "discord", "email", "webhook", name="channel_type", create_type=False),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Non-secret configuration stored as JSON to match the JSONB column in PostgreSQL.
    # Passing a dict avoids the VARCHAR cast that rejects JSONB on the migrated schema.
    configuration: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    # AES-256-GCM encrypted secret ciphertext + nonce + tag (never plaintext).
    secret_ref: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Safe, truncated preview shown to users after creation (e.g. "hooks.slack.com/…/X7Q").
    secret_display_hint: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Soft-delete: alert_deliveries FK prevents hard deletes once deliveries exist.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTimeUTC, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTimeUTC, nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTimeUTC,
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    @property
    def encrypted_secret(self) -> str | None:
        """Alias for secret_ref holding the AES-256-GCM encrypted secret value."""
        return self.secret_ref

    @encrypted_secret.setter
    def encrypted_secret(self, value: str | None) -> None:
        self.secret_ref = value
