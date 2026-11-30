"""Unit tests for Google OAuth and Email Verification (US-01 extension)."""

import smtplib
from collections.abc import AsyncGenerator, Generator
from unittest.mock import patch
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.auth.google import verify_google_id_token
from app.auth.password import hash_password
from app.auth.tokens import create_access_token, create_email_verification_token
from app.db.base import Base
from app.db.models import Team, TeamMembership, TeamRole, User
from app.db.session import get_db
from app.main import app

_SQLITE_URL = "sqlite+aiosqlite:///:memory:"
_engine = create_async_engine(
    _SQLITE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
    echo=False,
)
_TestSessionFactory = async_sessionmaker(_engine, expire_on_commit=False)


async def _override_get_db() -> AsyncGenerator[AsyncSession, None]:
    async with _TestSessionFactory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


@pytest_asyncio.fixture(autouse=True, scope="module")
async def _create_tables() -> AsyncGenerator[None, None]:
    async with _engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield
    async with _engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture()
async def client() -> AsyncGenerator[AsyncClient, None]:
    app.dependency_overrides[get_db] = _override_get_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


_TEST_SECRET = "unit-test-secret-long-enough-for-hs256"


@pytest.fixture(autouse=True)
def _patch_settings(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    from app.core import config as cfg

    cfg.get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET_KEY", _TEST_SECRET)
    monkeypatch.setenv("JWT_ALGORITHM", "HS256")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "mock-google-client-id.apps.googleusercontent.com")
    yield
    cfg.get_settings.cache_clear()


# ---------------------------------------------------------------------------
# verify_google_id_token tests
# ---------------------------------------------------------------------------


def test_verify_google_id_token_success() -> None:
    mock_payload = {
        "sub": "google-user-12345",
        "email": "googleuser@example.com",
        "email_verified": True,
        "name": "Google User",
    }
    with patch("google.oauth2.id_token.verify_oauth2_token", return_value=mock_payload):
        claims = verify_google_id_token("fake-token")
        assert claims["sub"] == "google-user-12345"
        assert claims["email"] == "googleuser@example.com"
        assert claims["email_verified"] is True


def test_verify_google_id_token_invalid_raises_401() -> None:
    with patch(
        "google.oauth2.id_token.verify_oauth2_token", side_effect=ValueError("Token expired")
    ):
        with pytest.raises(HTTPException) as exc_info:
            verify_google_id_token("expired-token")
        assert exc_info.value.status_code == 401


# ---------------------------------------------------------------------------
# Google Auth Endpoint (/api/v1/auth/google) tests
# ---------------------------------------------------------------------------


async def test_google_login_new_user_success(client: AsyncClient) -> None:
    sub = f"sub-{uuid4()}"
    email = f"newuser-{uuid4()}@example.com"
    mock_claims = {
        "sub": sub,
        "email": email,
        "email_verified": True,
        "name": "New Google User",
    }

    with patch("app.auth.router.verify_google_id_token", return_value=mock_claims):
        resp = await client.post("/api/v1/auth/google", json={"id_token": "valid-id-token"})

    assert resp.status_code == 200
    data = resp.json()
    assert "access_token" in data
    assert "refresh_token" in data
    assert data["token_type"] == "bearer"


async def test_google_login_existing_google_user_success(client: AsyncClient) -> None:
    sub = f"sub-{uuid4()}"
    email = f"existing-google-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            email=email,
            full_name="Existing Google",
            google_id=sub,
            is_email_verified=True,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    mock_claims = {
        "sub": sub,
        "email": email,
        "email_verified": True,
        "name": "Existing Google",
    }

    with patch("app.auth.router.verify_google_id_token", return_value=mock_claims):
        resp = await client.post("/api/v1/auth/google", json={"id_token": "valid-id-token"})

    assert resp.status_code == 200
    assert "access_token" in resp.json()


async def test_google_login_rejects_unverified_email(client: AsyncClient) -> None:
    mock_claims = {
        "sub": f"sub-{uuid4()}",
        "email": f"unverified-{uuid4()}@example.com",
        "email_verified": False,
        "name": "Unverified User",
    }

    with patch("app.auth.router.verify_google_id_token", return_value=mock_claims):
        resp = await client.post(
            "/api/v1/auth/google", json={"id_token": "valid-token-unverified-email"}
        )

    assert resp.status_code == 403
    assert "not verified with Google" in resp.json()["detail"]


async def test_google_login_does_not_auto_link_existing_password_account(
    client: AsyncClient,
) -> None:
    email = f"password-user-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            email=email,
            full_name="Password User",
            password_hash=hash_password("mypassword123"),
            google_id=None,
            is_email_verified=True,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    mock_claims = {
        "sub": f"google-sub-different-{uuid4()}",
        "email": email,
        "email_verified": True,
        "name": "Password User",
    }

    with patch("app.auth.router.verify_google_id_token", return_value=mock_claims):
        resp = await client.post("/api/v1/auth/google", json={"id_token": "google-token"})

    assert resp.status_code == 409
    assert "already exists" in resp.json()["detail"]


# ---------------------------------------------------------------------------
# Email Verification (/api/v1/auth/verify-email) tests
# ---------------------------------------------------------------------------


async def test_verify_email_success(client: AsyncClient) -> None:
    user_id = uuid4()
    email = f"verify-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            id=user_id,
            email=email,
            full_name="To Verify",
            password_hash=hash_password("secretpass"),
            is_email_verified=False,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    token = create_email_verification_token(str(user_id), email)
    resp = await client.post("/api/v1/auth/verify-email", json={"token": token})

    assert resp.status_code == 200
    assert "access_token" in resp.json()

    # Verify that the user is now active and verified in database
    async with _TestSessionFactory() as db:
        updated_user = await db.get(User, user_id)
        assert updated_user is not None
        assert updated_user.is_email_verified is True
        assert updated_user.email_verified_at is not None


async def test_login_rejects_unverified_email_password_user(client: AsyncClient) -> None:
    email = f"unverified-login-{uuid4()}@example.com"
    raw_password = "mysecretpassword123"

    async with _TestSessionFactory() as db:
        user = User(
            email=email,
            full_name="Unverified User",
            password_hash=hash_password(raw_password),
            is_email_verified=False,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": raw_password})
    assert resp.status_code == 403
    assert "not been verified" in resp.json()["detail"]


async def test_resend_verification_endpoint(client: AsyncClient) -> None:
    email = f"resend-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            email=email,
            full_name="Resend User",
            password_hash=hash_password("password123"),
            is_email_verified=False,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    with patch("app.workers.tasks.send_verification_email.delay") as mock_task:
        resp = await client.post("/api/v1/auth/resend-verification", json={"email": email})
        assert mock_task.called

    assert resp.status_code == 200
    assert "verification link has been sent" in resp.json()["message"]


async def test_verify_email_replay_rejected(client: AsyncClient) -> None:
    user_id = uuid4()
    email = f"replay-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            id=user_id,
            email=email,
            full_name="Replay User",
            password_hash=hash_password("password123"),
            is_email_verified=False,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    token = create_email_verification_token(str(user_id), email)

    # First attempt: success, verifies email and returns tokens
    resp1 = await client.post("/api/v1/auth/verify-email", json={"token": token})
    assert resp1.status_code == 200
    assert "access_token" in resp1.json()

    # Second attempt with same token (replay): rejected with HTTP 400
    resp2 = await client.post("/api/v1/auth/verify-email", json={"token": token})
    assert resp2.status_code == 400
    assert "already verified" in resp2.json()["detail"]
    assert "access_token" not in resp2.json()


async def test_resend_verification_cooldown_rate_limit(client: AsyncClient) -> None:
    email = f"cooldown-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            email=email,
            full_name="Cooldown User",
            password_hash=hash_password("password123"),
            is_email_verified=False,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    with (
        patch("app.auth.router._acquire_resend_cooldown", return_value=False),
        patch("app.workers.tasks.send_verification_email.delay") as mock_delay,
    ):
        resp = await client.post("/api/v1/auth/resend-verification", json={"email": email})

    assert resp.status_code == 200
    assert "verification link has been sent" in resp.json()["message"]
    # Cooldown blocked the dispatch
    assert not mock_delay.called


async def test_resend_verification_redis_failure_fails_open(client: AsyncClient) -> None:
    email = f"failopen-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            email=email,
            full_name="Failopen User",
            password_hash=hash_password("password123"),
            is_email_verified=False,
            is_active=True,
        )
        db.add(user)
        await db.commit()

    with (
        patch("redis.asyncio.from_url", side_effect=ConnectionError("Redis down")),
        patch("app.workers.tasks.send_verification_email.delay") as mock_delay,
    ):
        resp = await client.post("/api/v1/auth/resend-verification", json={"email": email})

    assert resp.status_code == 200
    # Fails open: task was dispatched despite Redis outage
    assert mock_delay.called


async def test_google_user_set_initial_password_without_current_password(
    client: AsyncClient,
) -> None:
    user_id = uuid4()
    email = f"google-nopw-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            id=user_id,
            email=email,
            full_name="Google NoPW",
            google_id=f"sub-{uuid4()}",
            password_hash=None,
            is_email_verified=True,
            is_active=True,
        )
        team = Team(name=f"Team-{uuid4()}")
        db.add_all([user, team])
        await db.flush()
        db.add(TeamMembership(user_id=user.id, team_id=team.id, role=TeamRole.admin))
        await db.commit()

    token = create_access_token({"sub": str(user_id)})

    # Set new password without providing current_password
    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"new_password": "NewSecurePassword123"},
    )
    assert resp.status_code == 200

    # User can now log in using the newly set password
    login_resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "NewSecurePassword123"},
    )
    assert login_resp.status_code == 200
    assert "access_token" in login_resp.json()


async def test_password_user_still_requires_current_password(client: AsyncClient) -> None:
    user_id = uuid4()
    email = f"pw-user-{uuid4()}@example.com"

    async with _TestSessionFactory() as db:
        user = User(
            id=user_id,
            email=email,
            full_name="PW User",
            password_hash=hash_password("OldPassword123"),
            is_email_verified=True,
            is_active=True,
        )
        team = Team(name=f"Team-{uuid4()}")
        db.add_all([user, team])
        await db.flush()
        db.add(TeamMembership(user_id=user.id, team_id=team.id, role=TeamRole.admin))
        await db.commit()

    token = create_access_token({"sub": str(user_id)})

    # Missing current_password should fail with HTTP 400
    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"new_password": "NewPassword123"},
    )
    assert resp.status_code == 400
    assert "Current password is required" in resp.json()["detail"]


def test_send_verification_email_task_retries_transient_error() -> None:
    from app.workers.tasks import send_verification_email

    with (
        patch.object(
            send_verification_email, "retry", side_effect=RuntimeError("retry called")
        ) as mock_retry,
        patch(
            "app.services.email_sender.send_email",
            side_effect=smtplib.SMTPConnectError(111, "Connection refused"),
        ),
        pytest.raises(RuntimeError, match="retry called"),
    ):
        send_verification_email(
            "test@example.com",
            "fake-token",
            "Test User",
        )

    mock_retry.assert_called_once()
    assert mock_retry.call_args[1].get("countdown") == 60


def test_send_verification_email_task_raises_permanent_auth_error() -> None:
    from app.workers.tasks import send_verification_email

    with (
        patch.object(send_verification_email, "retry") as mock_retry,
        patch(
            "app.services.email_sender.send_email",
            side_effect=smtplib.SMTPAuthenticationError(535, "Auth failed"),
        ),
        pytest.raises(smtplib.SMTPAuthenticationError),
    ):
        send_verification_email(
            "test@example.com",
            "fake-token",
            "Test User",
        )

    assert not mock_retry.called


def test_verification_email_points_to_the_configured_frontend(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.workers.tasks import send_verification_email

    monkeypatch.setenv("FRONTEND_URL", "https://workspace.example.test/")
    with patch("app.services.email_sender.send_email") as delivery:
        assert send_verification_email("team@example.com", "sample-token") is True
    address, subject, body = delivery.call_args.args
    assert address == "team@example.com"
    assert "PulseWatch" in subject
    assert "https://workspace.example.test/verify-email?token=sample-token" in body


@pytest.mark.parametrize("code,retry", [(450, True), (550, False)])
def test_verification_delivery_retries_only_temporary_responses(code: int, retry: bool) -> None:
    from app.workers.tasks import send_verification_email

    failure = smtplib.SMTPResponseException(code, "delivery failed")
    with (
        patch("app.services.email_sender.send_email", side_effect=failure),
        patch.object(
            send_verification_email, "retry", side_effect=RuntimeError("retry")
        ) as schedule,
        pytest.raises(RuntimeError if retry else smtplib.SMTPResponseException),
    ):
        send_verification_email("team@example.com", "token")
    if retry:
        schedule.assert_called_once_with(exc=failure, countdown=60)
    else:
        schedule.assert_not_called()
