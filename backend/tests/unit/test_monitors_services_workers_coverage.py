"""Unit tests closing coverage gaps in monitors, services, and workers."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.modules.alerts.models import AlertDelivery, DeliveryStatus
from app.modules.channels.models import ChannelType, NotificationChannel
from app.modules.incidents.models import Incident
from app.modules.monitors.checker import CheckResult, check_monitor_by_id, is_public_target
from app.modules.monitors.models import Monitor
from app.modules.monitors.scheduler import find_and_schedule_due_monitors
from app.modules.monitors.schemas import (
    HttpMethod,
    MonitorCreateRequest,
    MonitorUpdateRequest,
    _validate_url_str,
)
from app.modules.monitors.service import create_monitors_batch, update_monitor
from app.services.email_sender import EmailDeliveryError, TemporaryEmailDeliveryError, send_email
from app.workers import tasks


def test_monitor_schemas_remaining_branches() -> None:
    # _validate_url_str directly rejects URLs > 2048 chars (line 27)
    with pytest.raises(ValidationError):
        MonitorCreateRequest.model_validate(
            {
                "name": "Long URL",
                "url": "https://example.com/" + "a" * 2048,
            }
        )
    with pytest.raises(Exception, match="2048"):
        _validate_url_str("https://example.com/" + "a" * 2048)

    # Non-str values hit passthrough return branch in normalize_method (lines 73, 133)
    with pytest.raises(ValidationError):
        MonitorCreateRequest.model_validate(
            {
                "name": "Bad Method Type",
                "url": "https://example.com/health",
                "method": 123,
            }
        )

    upd_none = MonitorUpdateRequest.model_validate({"name": None, "url": None, "method": None})
    assert upd_none.name is None
    assert upd_none.url is None
    assert upd_none.method is None

    create_req = MonitorCreateRequest(
        name="Enum Method",
        url="https://example.com/health",
        method=HttpMethod.GET,
    )
    assert create_req.method == HttpMethod.GET


@pytest.mark.asyncio
async def test_monitor_service_update_and_batch_create() -> None:
    db = AsyncMock()
    db.add = MagicMock()
    team_id = uuid4()

    # Create batch
    reqs = [
        MonitorCreateRequest(name="API One", url="https://one.example.com/health"),
        MonitorCreateRequest(name="API Two", url="https://two.example.com/health"),
    ]
    created = await create_monitors_batch(db, team_id, reqs)
    assert len(created) == 2
    assert db.add.call_count == 2
    db.flush.assert_awaited_once()
    assert db.refresh.await_count == 2

    # Update monitor without check_interval_seconds (branch 125->129)
    mon = created[0]
    await update_monitor(db, mon, MonitorUpdateRequest(name="Renamed API"))
    assert mon.name == "Renamed API"

    # Update monitor with future backoff_until keeps backed-off current_interval_seconds (126->128)
    mon.backoff_until = datetime.now(UTC) + timedelta(minutes=10)
    mon.current_interval_seconds = 120
    await update_monitor(db, mon, MonitorUpdateRequest(check_interval_seconds=45))
    assert mon.check_interval_seconds == 45
    assert mon.current_interval_seconds == 120


def test_checker_and_scheduler_remaining_branches() -> None:
    # is_public_target ValueError / OSError branches
    assert is_public_target("http://[::1") is False
    with patch("app.modules.monitors.checker.socket.getaddrinfo", side_effect=OSError("dns error")):
        assert is_public_target("https://example.com/health") is False

    # check_monitor_by_id returns None when atomic update finds row disabled/deleted concurrently
    mon_id = uuid4()
    monitor = Monitor(
        id=mon_id,
        team_id=uuid4(),
        name="API",
        url="https://example.com/health",
        method="GET",
        expected_status_code=200,
        timeout_seconds=10,
        enabled=True,
    )
    mock_session = MagicMock(spec=Session)
    mock_session.get.return_value = monitor
    mock_session.execute.return_value = SimpleNamespace(one_or_none=lambda: None)
    fake_result = CheckResult(
        monitor_id=str(mon_id),
        status="healthy",
        http_status_code=200,
        response_time_ms=15,
    )
    with patch("app.modules.monitors.checker.execute_http_check", return_value=fake_result):
        assert check_monitor_by_id(str(mon_id), db_session=mock_session) is None
    mock_session.commit.assert_called_once()

    # find_and_schedule_due_monitors skips disappeared/locked row (session.scalar returns None)
    sched_session = MagicMock(spec=Session)
    sched_session.scalars.return_value = [mon_id]
    sched_session.scalar.return_value = None
    assert find_and_schedule_due_monitors(sched_session, task_dispatcher=lambda *_: None) == []
    sched_session.commit.assert_called_once()


def test_worker_tasks_remaining_error_and_partition_branches() -> None:
    # 1. ensure_next_month_partition
    part_session = MagicMock()
    part_cm = MagicMock()
    part_cm.__enter__.return_value = part_session
    part_cm.__exit__.return_value = False
    with patch("app.workers.tasks.get_db_session", return_value=part_cm):
        msg = tasks.ensure_next_month_partition.run()
    assert "Next month's" in msg
    part_session.execute.assert_called_once()
    part_session.commit.assert_called_once()

    # 2. run_health_check exception triggers self.retry
    with (
        patch(
            "app.modules.monitors.checker.check_monitor_by_id", side_effect=RuntimeError("db lost")
        ),
        patch.object(
            tasks.run_health_check,
            "retry",
            side_effect=RuntimeError("retry scheduled"),
        ) as mock_retry,
    ):
        with pytest.raises(RuntimeError, match="retry scheduled"):
            tasks.run_health_check.run(str(uuid4()), check_id=str(uuid4()))
        mock_retry.assert_called_once()

    # 3. send_alert_task edge branches
    deliv_id = uuid4()
    inc_id = uuid4()
    ch_id = uuid4()

    # 3a. claimed delivery vanished on session.get -> returns early
    s_none = MagicMock()
    s_none.scalar.return_value = deliv_id
    s_none.get.return_value = None
    cm_none = MagicMock()
    cm_none.__enter__.return_value = s_none
    cm_none.__exit__.return_value = False
    with patch("app.workers.tasks.get_db_session", return_value=cm_none):
        assert tasks.send_alert_task.run(str(deliv_id)) == str(deliv_id)

    # 3b. incident or channel not found -> marks delivery FAILED
    delivery_missing_rel = AlertDelivery(
        id=deliv_id,
        incident_id=inc_id,
        notification_channel_id=ch_id,
        event_type="opened",
        status=DeliveryStatus.PENDING,
    )
    s_missing = MagicMock()
    s_missing.scalar.return_value = deliv_id
    s_missing.get.side_effect = [delivery_missing_rel, None, None]
    cm_missing = MagicMock()
    cm_missing.__enter__.return_value = s_missing
    cm_missing.__exit__.return_value = False
    with patch("app.workers.tasks.get_db_session", return_value=cm_missing):
        tasks.send_alert_task.run(str(deliv_id))
    assert delivery_missing_rel.status == DeliveryStatus.FAILED
    assert delivery_missing_rel.error_message == "Incident or channel not found."

    # 3c. unexpected non-AlertSendError from sender.send -> marks delivery FAILED safely
    delivery_err = AlertDelivery(
        id=deliv_id,
        incident_id=inc_id,
        notification_channel_id=ch_id,
        event_type="opened",
        status=DeliveryStatus.PENDING,
    )
    incident_obj = Incident(
        id=inc_id,
        monitor_id=uuid4(),
        status="open",
        opened_at=datetime.now(UTC),
        failure_count=3,
        recovery_count=0,
    )
    channel_obj = NotificationChannel(
        id=ch_id,
        team_id=uuid4(),
        type=ChannelType.email.value,
        name="Email",
        configuration={},
    )
    s_boom = MagicMock()
    s_boom.scalar.return_value = deliv_id
    s_boom.get.side_effect = [delivery_err, incident_obj, channel_obj, None]
    s_boom.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: None)
    cm_boom = MagicMock()
    cm_boom.__enter__.return_value = s_boom
    cm_boom.__exit__.return_value = False
    failing_sender = MagicMock()
    failing_sender.send.side_effect = RuntimeError("sensitive internal detail")
    with (
        patch("app.workers.tasks.get_db_session", return_value=cm_boom),
        patch("app.modules.alerts.senders.get_sender", return_value=failing_sender),
    ):
        tasks.send_alert_task.run(str(deliv_id))
    assert delivery_err.status == DeliveryStatus.FAILED
    assert delivery_err.error_message == "RuntimeError: send failed"

    # 4. send_verification_email transient error triggers Celery retry
    with (
        patch(
            "app.core.config.get_settings",
            return_value=SimpleNamespace(
                frontend_url="https://app.example.com",
                email_verification_token_expire_hours=24,
            ),
        ),
        patch(
            "app.services.email_sender.send_email",
            side_effect=TemporaryEmailDeliveryError("temporary failure"),
        ),
        patch.object(
            tasks.send_verification_email,
            "retry",
            side_effect=RuntimeError("retry scheduled"),
        ) as email_retry,
    ):
        with pytest.raises(RuntimeError, match="retry scheduled"):
            tasks.send_verification_email.run("user@example.com", "tok")
        email_retry.assert_called_once()

    with (
        patch(
            "app.core.config.get_settings",
            return_value=SimpleNamespace(
                frontend_url="https://app.example.com",
                email_verification_token_expire_hours=24,
            ),
        ),
        patch("app.services.email_sender.send_email", side_effect=ValueError("bad template")),
    ):
        with pytest.raises(ValueError, match="bad template"):
            tasks.send_verification_email.run("user@example.com", "tok", "Alice")

    # 5. email_sender edge errors (retryable RefreshError, TransportError, invalid 403 JSON)
    from google.auth.exceptions import RefreshError, TransportError

    fake_cfg = SimpleNamespace(
        gmail_client_id="cid",
        gmail_client_secret="csec",
        gmail_refresh_token="rtok",
        email_from="alerts@example.com",
    )
    sess_refresh_err = MagicMock()
    sess_refresh_err.post.side_effect = RefreshError("temp", retryable=True)
    sess_refresh_err.__enter__.return_value = sess_refresh_err
    sess_refresh_err.__exit__.return_value = False
    with (
        patch("app.services.email_sender.get_settings", return_value=fake_cfg),
        patch("app.services.email_sender._credentials", return_value=MagicMock()),
        patch("app.services.email_sender.AuthorizedSession", return_value=sess_refresh_err),
        pytest.raises(TemporaryEmailDeliveryError, match="token refresh temporarily failed"),
    ):
        send_email("u@example.com", "Sub", "Body")

    sess_transport_err = MagicMock()
    sess_transport_err.post.side_effect = TransportError("socket fail")
    sess_transport_err.__enter__.return_value = sess_transport_err
    sess_transport_err.__exit__.return_value = False
    with (
        patch("app.services.email_sender.get_settings", return_value=fake_cfg),
        patch("app.services.email_sender._credentials", return_value=MagicMock()),
        patch("app.services.email_sender.AuthorizedSession", return_value=sess_transport_err),
        pytest.raises(TemporaryEmailDeliveryError, match="Could not reach the Gmail service"),
    ):
        send_email("u@example.com", "Sub", "Body")

    resp_403_bad_json = MagicMock(status_code=403)
    resp_403_bad_json.json.side_effect = ValueError("not json")
    sess_403 = MagicMock()
    sess_403.post.return_value = resp_403_bad_json
    sess_403.__enter__.return_value = sess_403
    sess_403.__exit__.return_value = False
    with (
        patch("app.services.email_sender.get_settings", return_value=fake_cfg),
        patch("app.services.email_sender._credentials", return_value=MagicMock()),
        patch("app.services.email_sender.AuthorizedSession", return_value=sess_403),
        pytest.raises(EmailDeliveryError, match="HTTP 403"),
    ):
        send_email("u@example.com", "Sub", "Body")

    # 6. send_password_reset_email branches: missing user, Google-only user, password user, retry
    s_none_user = MagicMock()
    s_none_user.scalar.return_value = None
    cm_none_user = MagicMock()
    cm_none_user.__enter__.return_value = s_none_user
    cm_none_user.__exit__.return_value = False
    with (
        patch(
            "app.core.config.get_settings",
            return_value=SimpleNamespace(frontend_url="https://app.example.com/"),
        ),
        patch("app.workers.tasks.get_db_session", return_value=cm_none_user),
        patch("app.services.email_sender.send_email") as mock_send_none,
    ):
        tasks.send_password_reset_email.run("missing@example.com")
        mock_send_none.assert_not_called()

    s_google = MagicMock()
    s_google.scalar.return_value = SimpleNamespace(
        id=uuid4(),
        email="g@example.com",
        password_hash=None,
        password_version=0,
    )
    cm_google = MagicMock()
    cm_google.__enter__.return_value = s_google
    cm_google.__exit__.return_value = False
    with (
        patch(
            "app.core.config.get_settings",
            return_value=SimpleNamespace(frontend_url="https://app.example.com/"),
        ),
        patch("app.workers.tasks.get_db_session", return_value=cm_google),
        patch("app.services.email_sender.send_email") as mock_send_google,
    ):
        tasks.send_password_reset_email.run("g@example.com")
        assert "Google sign-in" in mock_send_google.call_args.args[2]

    s_pw = MagicMock()
    s_pw.scalar.return_value = SimpleNamespace(
        id=uuid4(),
        email="p@example.com",
        password_hash="hashed",
        password_version=2,
    )
    cm_pw = MagicMock()
    cm_pw.__enter__.return_value = s_pw
    cm_pw.__exit__.return_value = False
    with (
        patch(
            "app.core.config.get_settings",
            return_value=SimpleNamespace(frontend_url="https://app.example.com"),
        ),
        patch("app.workers.tasks.get_db_session", return_value=cm_pw),
        patch("app.auth.tokens.create_password_reset_token", return_value="reset-tok-123"),
        patch(
            "app.services.email_sender.send_email",
            side_effect=[None, TemporaryEmailDeliveryError("temp error")],
        ) as mock_send_pw,
        patch.object(
            tasks.send_password_reset_email,
            "retry",
            side_effect=RuntimeError("reset retry"),
        ) as mock_reset_retry,
    ):
        tasks.send_password_reset_email.run("p@example.com")
        assert "/reset-password#token=reset-tok-123" in mock_send_pw.call_args.args[2]
        with pytest.raises(RuntimeError, match="reset retry"):
            tasks.send_password_reset_email.run("p@example.com")
        mock_reset_retry.assert_called_once()
