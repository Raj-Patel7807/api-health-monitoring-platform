"""Reliability Non-Functional Tests using Pytest (Phase 4)."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from google.auth.exceptions import TransportError
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError

from app.auth.router import _acquire_resend_cooldown
from app.auth.tokens import create_email_verification_token
from app.core import config as cfg
from app.db.session import get_db
from app.main import app
from app.modules.ai.provider import GeminiAIProvider, IncidentAnalysisContext
from app.services.email_sender import EmailDeliveryError, TemporaryEmailDeliveryError, send_email
from app.workers.failure import TaskFailureTracker


@pytest.mark.asyncio
async def test_nft_rel_01_repeated_requests_stability(nft_client: AsyncClient) -> None:
    """NFT-REL-01: 100 repeated sequential requests succeed with 0% error rate."""
    signup = await nft_client.post(
        "/api/v1/auth/signup",
        json={
            "email": "rel01@example.com",
            "full_name": "Reliability User",
            "password": "RelPassword123!",
            "team_name": "Reliability Team",
        },
    )
    assert signup.status_code == 201
    token = create_email_verification_token(str(signup.json()["user_id"]), "rel01@example.com")
    verify = await nft_client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify.status_code == 200
    headers = {"Authorization": f"Bearer {verify.json()['access_token']}"}

    for i in range(100):
        resp = await nft_client.get("/api/v1/monitors", headers=headers)
        assert resp.status_code == 200, f"Request {i} failed with {resp.status_code}"
        assert "items" in resp.json()


@pytest.mark.asyncio
async def test_nft_rel_02_redis_unavailable_and_recovery(nft_client: AsyncClient) -> None:
    """NFT-REL-02: Redis outage fails open cleanly; rate-limit lock resumes on recovery."""
    with patch("redis.asyncio.from_url", side_effect=ConnectionError("Redis connection refused")):
        assert await _acquire_resend_cooldown("rel02@example.com") is True
        resp = await nft_client.post(
            "/api/v1/auth/resend-verification", json={"email": "nobody@example.com"}
        )
        assert resp.status_code == 200
        assert (await nft_client.get("/health")).status_code == 200

    mock_redis = MagicMock()
    mock_redis.set = AsyncMock(side_effect=[True, False])
    mock_redis.aclose = AsyncMock()
    with patch("redis.asyncio.from_url", return_value=mock_redis):
        assert await _acquire_resend_cooldown("rel02@example.com") is True
        assert await _acquire_resend_cooldown("rel02@example.com") is False


@pytest.mark.asyncio
async def test_nft_rel_03_database_outage_and_recovery(nft_client: AsyncClient) -> None:
    """NFT-REL-03: DB outage yields clean 500 without leaking URI; recovers when DB returns."""
    signup = await nft_client.post(
        "/api/v1/auth/signup",
        json={
            "email": "rel03@example.com",
            "full_name": "DB Recover User",
            "password": "RelPassword123!",
            "team_name": "DB Recover Team",
        },
    )
    assert signup.status_code == 201
    token = create_email_verification_token(str(signup.json()["user_id"]), "rel03@example.com")
    verify = await nft_client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify.status_code == 200
    headers = {"Authorization": f"Bearer {verify.json()['access_token']}"}

    saved_override = app.dependency_overrides[get_db]

    async def _failing_db():
        raise OperationalError(
            "SELECT 1",
            {},
            Exception("connection to postgresql://user:secretpass@db:5432/app failed"),
        )
        yield  # pragma: no cover

    app.dependency_overrides[get_db] = _failing_db
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://test",
        ) as err_client:
            down_resp = await err_client.get("/api/v1/monitors", headers=headers)
            assert down_resp.status_code == 500
            assert down_resp.json()["error"]["code"] == "INTERNAL_ERROR"
            assert "secretpass" not in down_resp.text
            assert "postgresql://" not in down_resp.text
            assert "Traceback" not in down_resp.text
            assert (await err_client.get("/health")).status_code == 200
    finally:
        app.dependency_overrides[get_db] = saved_override

    assert (await nft_client.get("/api/v1/monitors", headers=headers)).status_code == 200


def test_nft_rel_04_email_ai_and_worker_failure_handling(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """NFT-REL-04: Gmail outage, Gemini outage fallback, and bounded worker failure tracking."""
    monkeypatch.setenv("GMAIL_CLIENT_ID", "test-client")
    monkeypatch.setenv("GMAIL_CLIENT_SECRET", "test-secret")
    monkeypatch.setenv("GMAIL_REFRESH_TOKEN", "test-refresh")
    monkeypatch.setenv("EMAIL_FROM", "alerts@example.com")
    cfg.get_settings.cache_clear()

    with patch("app.services.email_sender.AuthorizedSession") as mock_session_cls:
        mock_session = MagicMock()
        mock_session.__enter__.return_value = mock_session
        mock_session.post.side_effect = TransportError("Gmail API unreachable")
        mock_session_cls.return_value = mock_session
        with pytest.raises((TemporaryEmailDeliveryError, EmailDeliveryError)):
            send_email(recipient="dest@example.com", subject="Alert", body="Down")
    cfg.get_settings.cache_clear()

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
    with patch("httpx.post", side_effect=httpx.ConnectError("Gemini unreachable")):
        result = provider.analyze(context)
    assert result.summary
    assert result.root_cause
    assert len(result.suggested_actions) > 0

    tracker = TaskFailureTracker(max_entries=5)
    for i in range(10):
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
    assert [r.task_id for r in recent] == ["task-9", "task-8", "task-7", "task-6", "task-5"]
    for item in recent:
        assert item.exception_message == "[REDACTED]"
        assert "super-secret" not in str(item.to_dict())
