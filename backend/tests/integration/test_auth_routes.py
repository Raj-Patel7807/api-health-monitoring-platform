"""Integration tests for auth routes (US-01 & Google OAuth extension).

These tests spin up the real FastAPI app but swap the database for an
async SQLite in-memory DB so they run without a live PostgreSQL.
"""

from collections.abc import AsyncGenerator, Generator
from contextlib import nullcontext
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.auth.tokens import create_email_verification_token
from app.db.base import Base
from app.db.session import get_db
from app.main import app

# ---------------------------------------------------------------------------
# Test database — async SQLite in-memory (no real PostgreSQL needed)
# ---------------------------------------------------------------------------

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


@pytest_asyncio.fixture(autouse=True, scope="session")
async def _create_tables() -> AsyncGenerator[None, None]:
    """Create all ORM tables once for the entire test session."""
    async with _engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield
    async with _engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture()
async def client() -> AsyncGenerator[AsyncClient, None]:
    """Async HTTP client wired to the FastAPI app with a DB override."""
    app.dependency_overrides[get_db] = _override_get_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# Settings override — use a known JWT secret so tests are deterministic
# ---------------------------------------------------------------------------

_TEST_SECRET = "integration-test-secret-long-enough-for-hs256"


@pytest.fixture(autouse=True)
def _patch_settings(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    from app.core import config as cfg

    cfg.get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET_KEY", _TEST_SECRET)
    monkeypatch.setenv("JWT_ALGORITHM", "HS256")
    monkeypatch.setenv("ACCESS_TOKEN_EXPIRE_MINUTES", "15")
    monkeypatch.setenv("REFRESH_TOKEN_EXPIRE_DAYS", "7")
    with patch("app.workers.tasks.send_verification_email.delay"):
        yield
    cfg.get_settings.cache_clear()


# ---------------------------------------------------------------------------
# Common test payload & helper
# ---------------------------------------------------------------------------

_SIGNUP_PAYLOAD = {
    "email": "alice@example.com",
    "full_name": "Alice Example",
    "password": "password123",
    "team_name": "Alice Team",
}


async def _signup_and_verify(client: AsyncClient, payload: dict) -> dict[str, str]:
    """Helper: sign up a user and verify their email via /verify-email endpoint."""
    signup_resp = await client.post("/api/v1/auth/signup", json=payload)
    data = signup_resp.json()
    user_id = data["user_id"]
    token = create_email_verification_token(str(user_id), payload["email"])
    verify_resp = await client.post("/api/v1/auth/verify-email", json={"token": token})
    return verify_resp.json()


# ---------------------------------------------------------------------------
# Signup tests
# ---------------------------------------------------------------------------


async def test_signup_returns_201_and_requires_email_verification(client: AsyncClient) -> None:
    resp = await client.post("/api/v1/auth/signup", json=_SIGNUP_PAYLOAD)
    assert resp.status_code == 201
    body = resp.json()
    assert body["is_email_verified"] is False
    assert body["email"] == _SIGNUP_PAYLOAD["email"]
    assert "verify your address" in body["message"]


async def test_signup_duplicate_email_returns_409(client: AsyncClient) -> None:
    payload = {**_SIGNUP_PAYLOAD, "email": "bob@example.com"}
    r1 = await client.post("/api/v1/auth/signup", json=payload)
    assert r1.status_code == 201

    r2 = await client.post("/api/v1/auth/signup", json=payload)
    assert r2.status_code == 409


async def test_signup_short_password_returns_422(client: AsyncClient) -> None:
    payload = {**_SIGNUP_PAYLOAD, "email": "carol@example.com", "password": "short"}
    resp = await client.post("/api/v1/auth/signup", json=payload)
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# Login tests
# ---------------------------------------------------------------------------


async def test_login_unverified_user_returns_403(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "unverified-dave@example.com"}
    await client.post("/api/v1/auth/signup", json=signup_payload)

    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": "unverified-dave@example.com", "password": "password123"},
    )
    assert resp.status_code == 403
    assert "not been verified" in resp.json()["detail"]


async def test_login_verified_credentials_returns_200(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "verified-dave@example.com"}
    tokens = await _signup_and_verify(client, signup_payload)
    assert "access_token" in tokens
    assert "refresh_token" in tokens


async def test_login_wrong_password_returns_401(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "eve@example.com"}
    await _signup_and_verify(client, signup_payload)

    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": "eve@example.com", "password": "wrong-password"},
    )
    assert resp.status_code == 401


async def test_login_unknown_email_returns_401(client: AsyncClient) -> None:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "whatever"},
    )
    assert resp.status_code == 401


# ---------------------------------------------------------------------------
# Refresh tests
# ---------------------------------------------------------------------------


async def test_refresh_returns_new_token_pair(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "frank@example.com"}
    tokens = await _signup_and_verify(client, signup_payload)
    refresh_token = tokens["refresh_token"]

    resp = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert resp.status_code == 200
    body = resp.json()
    assert "access_token" in body
    assert "refresh_token" in body


async def test_refresh_with_access_token_returns_401(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "grace@example.com"}
    tokens = await _signup_and_verify(client, signup_payload)
    access_token = tokens["access_token"]

    resp = await client.post("/api/v1/auth/refresh", json={"refresh_token": access_token})
    assert resp.status_code == 401


# ---------------------------------------------------------------------------
# /me tests
# ---------------------------------------------------------------------------


async def test_me_authenticated_returns_user_profile(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "heidi@example.com"}
    tokens = await _signup_and_verify(client, signup_payload)
    access_token = tokens["access_token"]

    resp = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["email"] == "heidi@example.com"
    assert body["full_name"] == "Alice Example"
    assert body["is_email_verified"] is True
    assert "id" in body


async def test_me_no_token_returns_401(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/auth/me")
    assert resp.status_code in (401, 403)


async def test_two_signups_without_team_name_create_distinct_teams(client: AsyncClient) -> None:
    names = []
    for email in ["default-one@example.com", "default-two@example.com"]:
        payload = {**_SIGNUP_PAYLOAD, "email": email}
        del payload["team_name"]
        tokens = await _signup_and_verify(client, payload)
        profile = await client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"}
        )
        names.append(profile.json()["team"]["name"])
    assert len(set(names)) == 2


# ---------------------------------------------------------------------------
# PATCH /me tests (US-01, US-19, Issue #77)
# ---------------------------------------------------------------------------


async def test_patch_me_updates_name_and_email(client: AsyncClient) -> None:
    signup_payload = {
        **_SIGNUP_PAYLOAD,
        "email": "patch-user@example.com",
        "full_name": "Original Name",
    }
    tokens = await _signup_and_verify(client, signup_payload)
    token = tokens["access_token"]

    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"full_name": "Updated Name", "email": "patch-new@example.com"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["full_name"] == "Updated Name"
    assert data["email"] == "patch-new@example.com"
    assert data["team"]["name"] == "Alice Team"


async def test_patch_me_duplicate_email_returns_409(client: AsyncClient) -> None:
    await _signup_and_verify(client, {**_SIGNUP_PAYLOAD, "email": "user-a@example.com"})
    tokens2 = await _signup_and_verify(client, {**_SIGNUP_PAYLOAD, "email": "user-b@example.com"})
    token2 = tokens2["access_token"]

    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token2}"},
        json={"email": "user-a@example.com"},
    )
    assert resp.status_code == 409


async def test_patch_me_change_password_success_and_login(client: AsyncClient) -> None:
    signup_payload = {
        **_SIGNUP_PAYLOAD,
        "email": "pwd-user@example.com",
        "password": "oldpassword123",
    }
    tokens = await _signup_and_verify(client, signup_payload)
    token = tokens["access_token"]

    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "oldpassword123", "new_password": "newpassword456"},
    )
    assert resp.status_code == 200

    # Old password should now fail
    fail_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "pwd-user@example.com", "password": "oldpassword123"},
    )
    assert fail_login.status_code == 401

    # New password should succeed
    succ_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "pwd-user@example.com", "password": "newpassword456"},
    )
    assert succ_login.status_code == 200


async def test_patch_me_change_password_wrong_current_password_returns_400(
    client: AsyncClient,
) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "pwd-wrong@example.com", "password": "correct123"}
    tokens = await _signup_and_verify(client, signup_payload)
    token = tokens["access_token"]

    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "wrongpassword", "new_password": "newpassword456"},
    )
    assert resp.status_code == 400
    assert "Incorrect current password." in resp.json()["detail"]


async def test_patch_me_change_password_missing_current_password_returns_400(
    client: AsyncClient,
) -> None:
    signup_payload = {
        **_SIGNUP_PAYLOAD,
        "email": "pwd-missing@example.com",
        "password": "correct123",
    }
    tokens = await _signup_and_verify(client, signup_payload)
    token = tokens["access_token"]

    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"new_password": "newpassword456"},
    )
    assert resp.status_code == 400


async def test_patch_me_short_new_password_returns_422(client: AsyncClient) -> None:
    signup_payload = {**_SIGNUP_PAYLOAD, "email": "pwd-short@example.com", "password": "correct123"}
    tokens = await _signup_and_verify(client, signup_payload)
    token = tokens["access_token"]

    resp = await client.patch(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
        json={"current_password": "correct123", "new_password": "short"},
    )
    assert resp.status_code == 422


async def test_patch_me_unauthenticated_returns_401(client: AsyncClient) -> None:
    resp = await client.patch("/api/v1/auth/me", json={"full_name": "Ghost"})
    assert resp.status_code in (401, 403)


async def test_blank_signup_password_returns_a_serializable_validation_error(
    client: AsyncClient,
) -> None:
    resp = await client.post("/api/v1/auth/signup", json={**_SIGNUP_PAYLOAD, "password": " " * 10})
    assert resp.status_code == 422
    error = resp.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert error["details"][0]["input"] == "[REDACTED]"
    assert "blank" in error["details"][0]["msg"]


async def test_recover_password_from_emailed_link(client: AsyncClient) -> None:
    from app.workers.tasks import send_password_reset_email

    email = "recover@example.com"
    unknown = "unknown-recovery@example.com"
    old_session = await _signup_and_verify(
        client, {**_SIGNUP_PAYLOAD, "email": email, "team_name": "Recovery Team"}
    )
    with (
        patch(
            "app.auth.router._acquire_resend_cooldown", new_callable=AsyncMock, return_value=True
        ),
        patch.object(send_password_reset_email, "apply_async") as enqueue,
    ):
        known_response = await client.post("/api/v1/auth/forgot-password", json={"email": email})
        unknown_response = await client.post(
            "/api/v1/auth/forgot-password", json={"email": unknown}
        )
        assert known_response.status_code == unknown_response.status_code == 202
        assert known_response.json() == unknown_response.json()
        assert enqueue.call_args_list[0].kwargs["args"] == [email]

    async with _TestSessionFactory() as db:

        def deliver(session):
            with (
                patch("app.workers.tasks.get_db_session", return_value=nullcontext(session)),
                patch("app.services.email_sender.send_email") as send,
            ):
                send_password_reset_email.run(unknown)
                send.assert_not_called()
                send_password_reset_email.run(email)
                send.assert_called_once()
                recipient, _, message = send.call_args.args
                assert recipient == email
                link = next(line for line in message.splitlines() if "/reset-password#" in line)
                return parse_qs(urlsplit(link).fragment)["token"][0]

        token = await db.run_sync(deliver)

    path = "/api/v1/auth/reset-password"
    body = {
        "token": token,
        "new_password": "replacement-pass",
        "confirm_password": "replacement-pass",
    }
    mismatch = await client.post(path, json={**body, "confirm_password": "different-pass"})
    assert mismatch.status_code == 422
    short = await client.post(path, json={**body, "new_password": "short"})
    assert short.status_code == 422
    assert short.json()["error"]["details"][0]["input"] == "[REDACTED]"
    wrong_purpose = await client.post(path, json={**body, "token": old_session["access_token"]})
    assert wrong_purpose.status_code == 400
    assert (await client.post(path, json=body)).status_code == 204
    assert (await client.post(path, json=body)).status_code == 400
    assert (
        await client.post("/api/v1/auth/login", json={"email": email, "password": "password123"})
    ).status_code == 401
    assert (
        await client.get(
            "/api/v1/auth/me", headers={"Authorization": "Bearer " + old_session["access_token"]}
        )
    ).status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/refresh", json={"refresh_token": old_session["refresh_token"]}
        )
    ).status_code == 401
    assert (
        await client.post(
            "/api/v1/auth/login", json={"email": email, "password": body["new_password"]}
        )
    ).status_code == 200


async def test_google_only_recovery_gives_sign_in_guidance(client: AsyncClient) -> None:
    from app.workers.tasks import send_password_reset_email

    email = "recovery-google@example.com"
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={
            "email": email,
            "email_verified": True,
            "name": "Recovery User",
            "sub": "recovery-google",
        },
    ):
        assert (
            await client.post("/api/v1/auth/google", json={"id_token": "test"})
        ).status_code == 200

    async with _TestSessionFactory() as db:

        def deliver(session):
            with (
                patch("app.workers.tasks.get_db_session", return_value=nullcontext(session)),
                patch("app.services.email_sender.send_email") as send,
            ):
                send_password_reset_email.run(email)
                send.assert_called_once()
                recipient, _, message = send.call_args.args
                assert recipient == email and "Google sign-in" in message
                assert "/reset-password" not in message

        await db.run_sync(deliver)


async def test_recovery_cooldown_suppresses_duplicate_email(client: AsyncClient) -> None:
    with (
        patch(
            "app.auth.router._acquire_resend_cooldown", new_callable=AsyncMock, return_value=False
        ),
        patch("app.workers.tasks.send_password_reset_email.apply_async") as enqueue,
    ):
        response = await client.post(
            "/api/v1/auth/forgot-password", json={"email": "cooldown@example.com"}
        )
        assert response.status_code == 202
        enqueue.assert_not_called()
