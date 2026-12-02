"""Unit tests closing coverage gaps in app.modules.alerts and app.modules.channels."""

from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from pydantic_core import PydanticCustomError

from app.core.config import get_settings
from app.core.crypto import encrypt, generate_key
from app.db.models import Team, TeamRole, User
from app.modules.alerts import hooks as alert_hooks
from app.modules.alerts.senders import (
    AlertMessage,
    AlertSendError,
    EmailSender,
    SlackSender,
    _format_message,
    _sanitize_error,
)
from app.modules.channels import router as channels_router
from app.modules.channels.models import ChannelType, NotificationChannel
from app.modules.channels.schemas import (
    ChannelCreateRequest,
    ChannelResponse,
    ChannelUpdateRequest,
    _make_display_hint,
    _validate_secret,
)
from app.modules.monitors.dependencies import TeamContext


@pytest.fixture(autouse=True)
def _set_crypto_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("ENCRYPTION_KEY", generate_key())
    monkeypatch.setenv("JWT_SECRET_KEY", "x" * 32)
    monkeypatch.setenv("ENVIRONMENT", "development")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_alert_hooks_publish_opened_and_resolved() -> None:
    inc_id = uuid4()
    mon_id = uuid4()
    now = datetime.now(UTC)

    fake_session = MagicMock()
    cm = MagicMock()
    cm.__enter__.return_value = fake_session
    cm.__exit__.return_value = False

    with (
        patch("app.db.session.get_db_session", return_value=cm),
        patch("app.modules.alerts.dispatcher.publish_pending_deliveries") as mock_pub,
        patch("app.workers.tasks.analyze_incident") as mock_analyze,
    ):
        alert_hooks._opened_hook(inc_id, mon_id, 3, now)
        mock_pub.assert_called_once()
        mock_analyze.delay.assert_called_once_with(str(inc_id))

    # Exception when queuing analyze_incident should be swallowed safely
    with (
        patch("app.db.session.get_db_session", return_value=cm),
        patch("app.modules.alerts.dispatcher.publish_pending_deliveries"),
        patch("app.workers.tasks.analyze_incident") as mock_analyze_err,
    ):
        mock_analyze_err.delay.side_effect = RuntimeError("celery down")
        alert_hooks._opened_hook(inc_id, mon_id, 3, now)

    with (
        patch("app.db.session.get_db_session", return_value=cm),
        patch("app.modules.alerts.dispatcher.publish_pending_deliveries") as mock_pub_res,
    ):
        alert_hooks._resolved_hook(inc_id)
        mock_pub_res.assert_called_once()


def test_alert_senders_error_sanitization_and_network_failures() -> None:
    assert _sanitize_error("plain error", "") == "plain error"

    now = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    formatted = _format_message(
        monitor_name="Orders",
        monitor_url="https://orders.example.com",
        event_type="opened",
        checked_at=now,
        failure_reason="HTTP 500",
        ai_diagnosis="Database pool exhausted",
    )
    assert "Reason: HTTP 500" in formatted
    assert "AI Advisory Diagnosis: Database pool exhausted" in formatted

    msg = AlertMessage(
        monitor_name="Orders",
        monitor_url="https://orders.example.com",
        event_type="opened",
        checked_at=now,
        failure_reason="500",
        ai_diagnosis="Pool exhausted",
    )

    slack_secret = "https://hooks.slack.com/services/T1/B1/SECRET123"
    slack_channel = SimpleNamespace(secret_ref=encrypt(slack_secret))
    req = httpx.Request("POST", slack_secret)
    client_req_err = MagicMock()
    client_req_err.post.side_effect = httpx.ConnectError("connect failed", request=req)
    client_req_err.__enter__.return_value = client_req_err
    client_req_err.__exit__.return_value = False
    with patch("httpx.Client", return_value=client_req_err):
        with pytest.raises(
            AlertSendError, match="Slack webhook request error: ConnectError"
        ) as exc:
            SlackSender().send(slack_channel, msg)
        assert slack_secret not in str(exc.value)

    from app.services.email_sender import EmailDeliveryError

    email_channel = SimpleNamespace(secret_ref=encrypt("alerts@example.com"))
    with patch("app.services.email_sender.send_email", side_effect=EmailDeliveryError("mail down")):
        with pytest.raises(AlertSendError, match="mail down"):
            EmailSender().send(email_channel, msg)


def test_channel_model_encrypted_secret_property_and_schemas() -> None:
    ch = NotificationChannel(
        team_id=uuid4(),
        type=ChannelType.slack.value,
        name="Ops Slack",
        configuration={},
    )
    assert ch.encrypted_secret is None
    ch.encrypted_secret = "cipher-token"
    assert ch.secret_ref == "cipher-token"
    assert ch.encrypted_secret == "cipher-token"

    with pytest.raises(PydanticCustomError, match="valid email"):
        _validate_secret(ChannelType.email, "not-an-email")

    # Fallback branches when an unexpected channel type string is passed
    assert _validate_secret("custom", "  raw-secret  ") == "raw-secret"  # type: ignore[arg-type]
    assert _make_display_hint("custom", "abc") == "…"  # type: ignore[arg-type]
    assert _make_display_hint(ChannelType.email, "@example.com") == "…@example.com"

    with pytest.raises(ValidationError, match="empty or whitespace"):
        ChannelCreateRequest(
            type=ChannelType.email,
            name="   ",
            secret_value="ops@example.com",
        )

    assert ChannelUpdateRequest(name="  Ops Team  ").name == "Ops Team"
    assert ChannelUpdateRequest(name=None).name is None

    now = datetime.now(UTC)
    for raw_cfg, expected in [
        ('{"key": "val"}', {"key": "val"}),
        ("[1, 2, 3]", {}),
        ("{bad-json", {}),
        (None, {}),
    ]:
        resp = ChannelResponse.model_validate(
            {
                "id": uuid4(),
                "type": "email",
                "name": "Email",
                "monitor_id": None,
                "is_enabled": True,
                "secret_display_hint": "o…@example.com",
                "configuration": raw_cfg,
                "created_at": now,
                "updated_at": now,
            }
        )
        assert resp.configuration == expected


@pytest.mark.asyncio
async def test_channel_router_monitor_and_secret_rotation_branches() -> None:
    user = User(id=uuid4(), email="admin@example.com", full_name="Admin")
    team = Team(id=uuid4(), name="Ops")
    ctx = TeamContext(user=user, team=team, role=TeamRole.admin)
    db = AsyncMock()
    mon_id = uuid4()
    ch_id = uuid4()
    now = datetime.now(UTC)
    fake_channel = SimpleNamespace(
        id=ch_id,
        type="slack",
        name="Primary Slack",
        monitor_id=mon_id,
        is_enabled=True,
        secret_display_hint="hooks.slack.com/…/123",
        configuration={},
        created_at=now,
        updated_at=now,
    )

    with (
        patch(
            "app.modules.monitors.service.get_monitor",
            AsyncMock(return_value=SimpleNamespace(id=mon_id)),
        ),
        patch(
            "app.modules.channels.router.service.list_channels",
            AsyncMock(return_value=[fake_channel]),
        ),
    ):
        listed = await channels_router.list_channels(context=ctx, db=db, monitor_id=mon_id)
    assert len(listed.items) == 1

    with (
        patch(
            "app.modules.monitors.service.get_monitor",
            AsyncMock(return_value=SimpleNamespace(id=mon_id)),
        ),
        patch(
            "app.modules.channels.router.service.create_channel",
            AsyncMock(return_value=fake_channel),
        ),
    ):
        created = await channels_router.create_channel(
            body=ChannelCreateRequest(
                type=ChannelType.slack,
                name="Primary Slack",
                monitor_id=mon_id,
                secret_value="https://hooks.slack.com/services/T1/B1/123",
            ),
            context=ctx,
            db=db,
        )
    assert created.id == ch_id

    # PATCH with invalid secret raises 422 from PydanticCustomError
    with patch(
        "app.modules.channels.router.service.get_channel", AsyncMock(return_value=fake_channel)
    ):
        with pytest.raises(HTTPException) as exc_422:
            await channels_router.update_channel(
                id=ch_id,
                body=ChannelUpdateRequest(secret_value="https://invalid.example.com/bad"),
                context=ctx,
                db=db,
            )
        assert exc_422.value.status_code == 422

    # PATCH with valid rotated secret succeeds
    with (
        patch(
            "app.modules.channels.router.service.get_channel", AsyncMock(return_value=fake_channel)
        ),
        patch(
            "app.modules.channels.router.service.update_channel",
            AsyncMock(return_value=fake_channel),
        ),
    ):
        updated = await channels_router.update_channel(
            id=ch_id,
            body=ChannelUpdateRequest(secret_value="https://hooks.slack.com/services/T1/B1/456"),
            context=ctx,
            db=db,
        )
    assert updated.id == ch_id
