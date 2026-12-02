"""Reliability & Resilience Non-Functional Tests (NFT-REL-01 through NFT-REL-05)."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError

from app.auth.router import _acquire_resend_cooldown
from app.auth.tokens import create_email_verification_token
from app.db.session import get_db
from app.main import app
from app.services.email_sender import (
    EmailDeliveryError,
    TemporaryEmailDeliveryError,
    send_email,
)
from app.workers.failure import TaskFailureTracker


@pytest.mark.asyncio
async def test_nft_rel_01_redis_unavailable_graceful_degradation(nft_client: AsyncClient) -> None:
    """NFT-REL-01: When Redis is unavailable, rate limit fails open and /health stays up."""
    with patch("redis.asyncio.from_url", side_effect=ConnectionError("Redis connection refused")):
        allowed = await _acquire_resend_cooldown("user@example.com")
        assert allowed is True

        resp = await nft_client.post(
            "/api/v1/auth/resend-verification", json={"email": "nobody@example.com"}
        )
        assert resp.status_code == 200

    health = await nft_client.get("/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_nft_rel_02_database_unavailable_clean_500_without_leak() -> None:
    """NFT-REL-02: When DB is unavailable, API returns clean 500 without leaking connection info."""

    async def _failing_db():
        raise OperationalError(
            "SELECT 1",
            {},
            Exception("connection to server at postgresql://user:secretpass@db:5432 failed"),
        )
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = _failing_db
    try:
        token = create_email_verification_token("00000000-0000-0000-0000-000000000001", "x@y.com")
        async with AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://test",
        ) as client:
            resp = await client.get(
                "/api/v1/monitors",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert resp.status_code == 500
            body = resp.json()
            assert body["error"]["code"] == "INTERNAL_ERROR"
            assert "secretpass" not in resp.text
            assert "postgresql://" not in resp.text
            assert "Traceback" not in resp.text

            # /health does not depend on DB and must remain 200
            health = await client.get("/health")
            assert health.status_code == 200
    finally:
        app.dependency_overrides.clear()


def test_nft_rel_03_smtp_gmail_unavailable_error_classification(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """NFT-REL-03: Gmail/SMTP outages raise TemporaryEmailDeliveryError for worker retry."""
    monkeypatch.setenv("GMAIL_CLIENT_ID", "test-client")
    monkeypatch.setenv("GMAIL_CLIENT_SECRET", "test-secret")
    monkeypatch.setenv("GMAIL_REFRESH_TOKEN", "test-refresh")
    monkeypatch.setenv("EMAIL_FROM", "alerts@example.com")
    from google.auth.exceptions import TransportError

    from app.core import config as cfg

    cfg.get_settings.cache_clear()

    with patch("app.services.email_sender.AuthorizedSession") as mock_session_cls:
        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session
        mock_session.post.side_effect = TransportError("Gmail API unreachable")
        mock_session_cls.return_value = mock_session

        with pytest.raises((TemporaryEmailDeliveryError, EmailDeliveryError)):
            send_email(recipient="dest@example.com", subject="Alert", body="Down")

    cfg.get_settings.cache_clear()


def test_nft_rel_04_failed_background_task_bounded_tracking() -> None:
    """NFT-REL-04: Failed worker tasks are recorded safely with bounded memory retention."""
    tracker = TaskFailureTracker(max_entries=5)
    for i in range(12):
        tracker.record_failure(
            task_id=f"task-{i}",
            task_name="app.workers.tasks.execute_monitor_check",
            exception=TimeoutError("Upstream timed out"),
            args=[f"monitor-{i}"],
            kwargs={"api_key": "super-secret"},
            retries=3,
        )

    recent = tracker.list_failures(limit=10)
    assert len(recent) == 5
    recorded_ids = [r.task_id for r in recent]
    assert recorded_ids == ["task-11", "task-10", "task-9", "task-8", "task-7"]
    for item in recent:
        assert item.exception_type == "TimeoutError"
        assert item.exception_message == "[REDACTED]"
        assert "super-secret" not in str(item.to_dict())


@pytest.mark.asyncio
async def test_nft_rel_05_repeated_requests_stability(nft_client: AsyncClient) -> None:
    """NFT-REL-05: 200 repeated requests complete with 0% error rate and consistent responses."""
    signup = await nft_client.post(
        "/api/v1/auth/signup",
        json={
            "email": "stability@example.com",
            "full_name": "Stability User",
            "password": "StablePassword123!",
            "team_name": "Stable Team",
        },
    )
    assert signup.status_code == 201
    token = create_email_verification_token(str(signup.json()["user_id"]), "stability@example.com")
    verify = await nft_client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify.status_code == 200
    headers = {"Authorization": f"Bearer {verify.json()['access_token']}"}

    for i in range(200):
        r = await nft_client.get("/api/v1/monitors", headers=headers)
        assert r.status_code == 200, f"Request {i} failed with {r.status_code}"
        assert "items" in r.json()


@pytest.mark.asyncio
async def test_nft_rel_06_recovery_after_temporary_dependency_outage(
    nft_client: AsyncClient,
) -> None:
    """NFT-REL-06: System recovers cleanly after temporary DB and Redis outages."""
    # 1. Redis outage -> fail-open -> Redis recovery -> rate limit resumes
    with patch("redis.asyncio.from_url", side_effect=ConnectionError("Redis down")):
        assert await _acquire_resend_cooldown("recover@example.com") is True

    mock_redis = MagicMock()
    mock_redis.set = AsyncMock(side_effect=[True, False])
    mock_redis.aclose = AsyncMock()
    with patch("redis.asyncio.from_url", return_value=mock_redis):
        assert await _acquire_resend_cooldown("recover@example.com") is True
        assert await _acquire_resend_cooldown("recover@example.com") is False

    # 2. DB outage -> clean 500 -> DB restored -> 200 OK
    signup = await nft_client.post(
        "/api/v1/auth/signup",
        json={
            "email": "dbrecover@example.com",
            "full_name": "DB Recover",
            "password": "RecoverPassword123!",
            "team_name": "Recover Team",
        },
    )
    assert signup.status_code == 201
    token = create_email_verification_token(str(signup.json()["user_id"]), "dbrecover@example.com")
    verify = await nft_client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify.status_code == 200
    headers = {"Authorization": f"Bearer {verify.json()['access_token']}"}

    saved_override = app.dependency_overrides[get_db]

    async def _temp_failing_db():
        raise OperationalError("SELECT 1", {}, Exception("transient DB disconnect"))
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = _temp_failing_db
    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    ) as err_client:
        down_resp = await err_client.get("/api/v1/monitors", headers=headers)
        assert down_resp.status_code == 500

    # Restore healthy DB dependency
    app.dependency_overrides[get_db] = saved_override
    recovered_resp = await nft_client.get("/api/v1/monitors", headers=headers)
    assert recovered_resp.status_code == 200


def test_nft_rel_08_ai_provider_unavailable_falls_back_gracefully() -> None:
    """NFT-REL-08: When external Gemini LLM is unreachable, AI falls back to deterministic rules."""
    from uuid import uuid4

    import httpx

    from app.modules.ai.provider import GeminiAIProvider, IncidentAnalysisContext

    provider = GeminiAIProvider(api_key="test-fake-key", model="gemini-1.5-flash")
    context = IncidentAnalysisContext(
        incident_id=str(uuid4()),
        monitor_name="Checkout API",
        monitor_url="https://checkout.example.com/health",
        failure_count=3,
        http_status_code=503,
        response_time_ms=None,
        error_message="503 Service Unavailable",
        is_timeout=False,
        is_connection_error=False,
        is_ssl_error=False,
    )

    with patch("httpx.post", side_effect=httpx.ConnectError("Gemini endpoint unreachable")):
        result = provider.analyze(context)

    assert result.summary
    assert result.root_cause
    assert len(result.suggested_actions) > 0
