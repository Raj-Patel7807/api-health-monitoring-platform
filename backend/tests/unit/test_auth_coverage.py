"""Unit tests closing coverage gaps in app.auth modules."""

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.auth.dependencies import get_current_user
from app.auth.google import verify_google_id_token
from app.auth.password import hash_password, verify_password
from app.auth.router import (
    _acquire_resend_cooldown,
    forgot_password,
    google_login,
    me,
    refresh,
    resend_verification,
    reset_password,
    signup,
    update_me,
    verify_email,
)
from app.auth.schemas import (
    AccountEmailRequest,
    GoogleAuthRequest,
    RefreshRequest,
    ResetPasswordRequest,
    SignupRequest,
    UpdateMeRequest,
    VerifyEmailRequest,
)
from app.auth.tokens import (
    create_access_token,
    create_password_reset_token,
    create_refresh_token,
    decode_email_verification_token,
    decode_password_reset_token,
)
from app.core.config import get_settings
from app.core.crypto import generate_key
from app.db.models import Team, TeamMembership, TeamRole, User


@pytest.fixture(autouse=True)
def _configure_auth_secrets(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("JWT_SECRET_KEY", "test-jwt-secret-key-at-least-32-chars!!")
    monkeypatch.setenv("ENCRYPTION_KEY", generate_key())
    monkeypatch.setenv("ENVIRONMENT", "development")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _user(
    *,
    is_active: bool = True,
    is_email_verified: bool = True,
    password: str | None = "secret1234",
    google_id: str | None = None,
) -> User:
    return User(
        id=uuid.uuid4(),
        email="alice@example.com",
        full_name="Alice Example",
        password_hash=hash_password(password) if password is not None else None,
        google_id=google_id,
        is_active=is_active,
        is_email_verified=is_email_verified,
        created_at=datetime.now(UTC),
    )


def _scalar_result(value: object) -> SimpleNamespace:
    return SimpleNamespace(scalar_one_or_none=lambda: value, first=lambda: value)


def test_schema_blank_password_validators() -> None:
    with pytest.raises(ValidationError, match="password must not be blank"):
        SignupRequest(email="a@example.com", full_name="Alice", password="        ")

    with pytest.raises(ValidationError, match="password must not be blank"):
        UpdateMeRequest(new_password="        ")


def test_verify_password_malformed_hash_returns_false() -> None:
    assert verify_password("any-password", "not-a-valid-bcrypt-hash") is False


def test_decode_email_verification_token_rejects_access_token() -> None:
    access = create_access_token({"sub": str(uuid.uuid4())})
    with pytest.raises(HTTPException) as exc:
        decode_email_verification_token(access)
    assert exc.value.status_code == 401
    assert "email verification" in exc.value.detail.lower()


@pytest.mark.asyncio
async def test_get_current_user_returns_active_verified_user() -> None:
    user = _user()
    token = create_access_token({"sub": str(user.id)})
    creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
    db = AsyncMock()
    db.execute.return_value = _scalar_result(user)

    result = await get_current_user(credentials=creds, db=db)
    assert result is user


def test_verify_google_id_token_unexpected_exception_and_missing_claims() -> None:
    with patch("app.auth.google.id_token.verify_oauth2_token", side_effect=RuntimeError("net err")):
        with pytest.raises(HTTPException) as exc:
            verify_google_id_token("bad-token")
    assert exc.value.status_code == 401
    assert exc.value.detail == "Could not verify Google ID token."

    with patch("app.auth.google.id_token.verify_oauth2_token", return_value={"sub": "only-sub"}):
        with pytest.raises(HTTPException) as exc2:
            verify_google_id_token("missing-email")
    assert exc2.value.status_code == 401
    assert "missing required subject or email" in exc2.value.detail.lower()


@pytest.mark.asyncio
async def test_signup_duplicate_email_fast_fail() -> None:
    existing = _user()
    db = AsyncMock()
    db.execute.return_value = _scalar_result(existing)

    req = SignupRequest(email="alice@example.com", full_name="Alice", password="password123")
    with pytest.raises(HTTPException) as exc:
        await signup(body=req, db=db)
    assert exc.value.status_code == 409


@pytest.mark.asyncio
async def test_verify_email_all_paths() -> None:
    verified_user = _user(is_email_verified=True)
    db = AsyncMock()
    db.execute.return_value = _scalar_result(verified_user)

    with patch(
        "app.auth.router.decode_email_verification_token",
        return_value={"sub": str(verified_user.id)},
    ):
        with pytest.raises(HTTPException) as exc:
            await verify_email(body=VerifyEmailRequest(token="tok"), db=db)
    assert exc.value.status_code == 400
    assert "already verified" in exc.value.detail.lower()

    unverified_user = _user(is_email_verified=False)
    db_ok = AsyncMock()
    db_ok.execute.return_value = _scalar_result(unverified_user)

    with patch(
        "app.auth.router.decode_email_verification_token",
        return_value={"sub": str(unverified_user.id)},
    ):
        tokens = await verify_email(body=VerifyEmailRequest(token="tok"), db=db_ok)
    assert tokens.access_token
    assert tokens.refresh_token
    assert unverified_user.is_email_verified is True
    assert unverified_user.email_verified_at is not None
    db_ok.flush.assert_awaited_once()


@pytest.mark.asyncio
async def test_acquire_resend_cooldown_with_redis_and_error() -> None:
    fake_client = AsyncMock()
    fake_client.set.return_value = True
    with patch("redis.asyncio.from_url", return_value=fake_client):
        assert await _acquire_resend_cooldown("User@Example.com", 60) is True
    fake_client.aclose.assert_awaited_once()

    fake_client_busy = AsyncMock()
    fake_client_busy.set.return_value = None
    with patch("redis.asyncio.from_url", return_value=fake_client_busy):
        assert await _acquire_resend_cooldown("User@Example.com", 60) is False
    fake_client_busy.aclose.assert_awaited_once()

    with patch("redis.asyncio.from_url", side_effect=RuntimeError("redis down")):
        assert await _acquire_resend_cooldown("User@Example.com", 60) is True


@pytest.mark.asyncio
async def test_resend_verification_all_branches() -> None:
    unverified = _user(is_email_verified=False, is_active=True)
    db = AsyncMock()
    db.execute.return_value = _scalar_result(unverified)

    # Allowed and Celery succeeds
    with (
        patch("app.auth.router._acquire_resend_cooldown", AsyncMock(return_value=True)),
        patch("app.workers.tasks.send_verification_email") as mock_task,
    ):
        res = await resend_verification(body=AccountEmailRequest(email="alice@example.com"), db=db)
        assert "verification link has been sent" in res["message"]
        mock_task.delay.assert_called_once()

    # Allowed and Celery raises
    with (
        patch("app.auth.router._acquire_resend_cooldown", AsyncMock(return_value=True)),
        patch("app.workers.tasks.send_verification_email") as mock_task_err,
    ):
        mock_task_err.delay.side_effect = RuntimeError("broker down")
        res2 = await resend_verification(body=AccountEmailRequest(email="alice@example.com"), db=db)
        assert "verification link has been sent" in res2["message"]

    # Rate limited
    with patch("app.auth.router._acquire_resend_cooldown", AsyncMock(return_value=False)):
        res3 = await resend_verification(body=AccountEmailRequest(email="alice@example.com"), db=db)
        assert "verification link has been sent" in res3["message"]

    # Unknown / inactive / already verified users -> silent no-op (branch 233->246)
    for target in (
        None,
        _user(is_active=False, is_email_verified=False),
        _user(is_email_verified=True),
    ):
        db_skip = AsyncMock()
        db_skip.execute.return_value = _scalar_result(target)
        res_skip = await resend_verification(
            body=AccountEmailRequest(email="alice@example.com"), db=db_skip
        )
        assert "verification link has been sent" in res_skip["message"]


@pytest.mark.asyncio
async def test_google_login_existing_and_new_and_conflicts() -> None:
    req = GoogleAuthRequest(id_token="google-tok")

    # Existing by google_id, active
    active_g_user = _user(google_id="g-1")
    db1 = AsyncMock()
    db1.execute.return_value = _scalar_result(active_g_user)
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={"sub": "g-1", "email": "alice@example.com", "email_verified": True},
    ):
        tok1 = await google_login(body=req, db=db1)
    assert tok1.access_token

    # Existing by google_id, inactive
    disabled_g_user = _user(google_id="g-2", is_active=False)
    db2 = AsyncMock()
    db2.execute.return_value = _scalar_result(disabled_g_user)
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={"sub": "g-2", "email": "alice@example.com", "email_verified": True},
    ):
        with pytest.raises(HTTPException) as exc_disabled:
            await google_login(body=req, db=db2)
    assert exc_disabled.value.status_code == 403

    # Not by google_id, exists by email -> 409
    existing_email_user = _user(google_id=None)
    db3 = AsyncMock()
    db3.execute.side_effect = [_scalar_result(None), _scalar_result(existing_email_user)]
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={"sub": "g-3", "email": "alice@example.com", "email_verified": True},
    ):
        with pytest.raises(HTTPException) as exc_link:
            await google_login(body=req, db=db3)
    assert exc_link.value.status_code == 409

    # New user registration success (assign IDs during flush, no name claim -> fallback)
    def _add_side_effect(obj: object) -> None:
        if getattr(obj, "id", None) is None:
            obj.id = uuid.uuid4()  # type: ignore[attr-defined]

    db4 = AsyncMock()
    db4.add = MagicMock(side_effect=_add_side_effect)
    db4.execute.side_effect = [_scalar_result(None), _scalar_result(None)]
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={"sub": "g-4", "email": "new@example.com", "email_verified": True},
    ):
        tok4 = await google_login(body=req, db=db4)
    assert tok4.access_token
    assert db4.flush.await_count == 3

    # New user IntegrityError on user flush
    db5 = AsyncMock()
    db5.add = MagicMock(side_effect=_add_side_effect)
    db5.execute.side_effect = [_scalar_result(None), _scalar_result(None)]
    db5.flush.side_effect = IntegrityError("ins", {}, Exception("dup"))
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={
            "sub": "g-5",
            "email": "dup@example.com",
            "email_verified": True,
            "name": "Dup",
        },
    ):
        with pytest.raises(HTTPException) as exc_user_int:
            await google_login(body=req, db=db5)
    assert exc_user_int.value.status_code == 409
    db5.rollback.assert_awaited_once()

    # New user IntegrityError on team flush
    db6 = AsyncMock()
    db6.add = MagicMock(side_effect=_add_side_effect)
    db6.execute.side_effect = [_scalar_result(None), _scalar_result(None)]
    db6.flush.side_effect = [None, IntegrityError("ins", {}, Exception("dup team"))]
    with patch(
        "app.auth.router.verify_google_id_token",
        return_value={
            "sub": "g-6",
            "email": "team@example.com",
            "email_verified": True,
            "name": "Team",
        },
    ):
        with pytest.raises(HTTPException) as exc_team_int:
            await google_login(body=req, db=db6)
    assert exc_team_int.value.status_code == 409
    db6.rollback.assert_awaited_once()


@pytest.mark.asyncio
async def test_me_and_update_me_remaining_branches() -> None:
    user = _user(password="correct123")
    team = Team(id=uuid.uuid4(), name="Alpha Team")
    membership = TeamMembership(team_id=team.id, user_id=user.id, role=TeamRole.admin)

    db_me = AsyncMock()
    db_me.execute.return_value = _scalar_result((membership, team))
    profile = await me(current_user=user, db=db_me)
    assert profile.team is not None
    assert profile.team.id == team.id
    assert profile.team.role == TeamRole.admin

    # 1. Valid current_password provided without new_password (branch 483->491)
    db = AsyncMock()
    db.execute.return_value = _scalar_result(None)
    res = await update_me(
        body=UpdateMeRequest(current_password="correct123"),
        current_user=user,
        db=db,
    )
    assert res.email == user.email

    # 2. OAuth user setting password for first time (branch 470->481)
    oauth_user = _user(password=None)
    db_oauth = AsyncMock()
    db_oauth.execute.return_value = _scalar_result(None)
    await update_me(
        body=UpdateMeRequest(new_password="newpassword123"),
        current_user=oauth_user,
        db=db_oauth,
    )
    assert oauth_user.password_hash is not None
    assert verify_password("newpassword123", oauth_user.password_hash)

    # 3. IntegrityError on final flush -> 409
    user_conflict = _user(password="correct123")
    db_int = AsyncMock()
    db_int.execute.return_value = _scalar_result(None)
    db_int.flush.side_effect = IntegrityError("upd", {}, Exception("dup"))
    with pytest.raises(HTTPException) as exc:
        await update_me(
            body=UpdateMeRequest(email="other@example.com"),
            current_user=user_conflict,
            db=db_int,
        )
    assert exc.value.status_code == 409
    db_int.rollback.assert_awaited_once()


@pytest.mark.asyncio
async def test_password_version_and_recovery_flows() -> None:
    # 1. decode_password_reset_token rejects non-reset token (tokens.py:36)
    access_tok = create_access_token({"sub": str(uuid.uuid4())})
    with pytest.raises(HTTPException) as exc_tok:
        decode_password_reset_token(access_tok)
    assert exc_tok.value.status_code == 400

    # 2. get_current_user & refresh reject stale pwdv (dependencies.py:61, router.py:477)
    stale_user = _user()
    stale_user.password_version = 1
    creds = HTTPAuthorizationCredentials(
        scheme="Bearer",
        credentials=create_access_token({"sub": str(stale_user.id), "pwdv": 0}),
    )
    db_dep = AsyncMock()
    db_dep.execute.return_value = _scalar_result(stale_user)
    with pytest.raises(HTTPException) as exc_dep:
        await get_current_user(credentials=creds, db=db_dep)
    assert exc_dep.value.status_code == 401
    assert "Session expired" in exc_dep.value.detail

    ref_tok = create_refresh_token({"sub": str(stale_user.id), "pwdv": 0})
    db_ref = AsyncMock()
    db_ref.execute.return_value = _scalar_result(stale_user)
    with pytest.raises(HTTPException) as exc_ref:
        await refresh(body=RefreshRequest(refresh_token=ref_tok), db=db_ref)
    assert exc_ref.value.status_code == 401
    assert "Session expired" in exc_ref.value.detail

    # 3. forgot_password branches (allowed, OperationalError -> 503, cooldown active)
    from kombu.exceptions import OperationalError  # type: ignore[import-untyped]

    with (
        patch("app.auth.router._acquire_resend_cooldown", AsyncMock(return_value=True)),
        patch("app.workers.tasks.send_password_reset_email") as mock_reset_task,
    ):
        res_ok = await forgot_password(body=AccountEmailRequest(email="alice@example.com"))
        assert "check your inbox" in res_ok["message"]
        mock_reset_task.apply_async.assert_called_once()

    with (
        patch("app.auth.router._acquire_resend_cooldown", AsyncMock(return_value=True)),
        patch("app.workers.tasks.send_password_reset_email") as mock_reset_err,
    ):
        mock_reset_err.apply_async.side_effect = OperationalError("broker down")
        with pytest.raises(HTTPException) as exc_503:
            await forgot_password(body=AccountEmailRequest(email="alice@example.com"))
        assert exc_503.value.status_code == 503

    with patch("app.auth.router._acquire_resend_cooldown", AsyncMock(return_value=False)):
        res_limited = await forgot_password(body=AccountEmailRequest(email="alice@example.com"))
        assert "check your inbox" in res_limited["message"]

    # 4. reset_password branches (mismatch -> 422, bad token -> 400, changed=None -> 400, success)
    with pytest.raises(HTTPException) as exc_422:
        await reset_password(
            body=ResetPasswordRequest(
                token="t",
                new_password="        ",
                confirm_password="        ",
            ),
            db=AsyncMock(),
        )
    assert exc_422.value.status_code == 422

    with pytest.raises(HTTPException) as exc_bad:
        await reset_password(
            body=ResetPasswordRequest(
                token="not-a-jwt",
                new_password="newpassword123",
                confirm_password="newpassword123",
            ),
            db=AsyncMock(),
        )
    assert exc_bad.value.status_code == 400

    valid_reset_tok = create_password_reset_token(str(stale_user.id), stale_user.email, 1)
    db_none = AsyncMock()
    db_none.scalar.return_value = None
    with pytest.raises(HTTPException) as exc_stale:
        await reset_password(
            body=ResetPasswordRequest(
                token=valid_reset_tok,
                new_password="newpassword123",
                confirm_password="newpassword123",
            ),
            db=db_none,
        )
    assert exc_stale.value.status_code == 400

    db_reset_ok = AsyncMock()
    db_reset_ok.scalar.return_value = stale_user.id
    await reset_password(
        body=ResetPasswordRequest(
            token=valid_reset_tok,
            new_password="newpassword123",
            confirm_password="newpassword123",
        ),
        db=db_reset_ok,
    )
    db_reset_ok.scalar.assert_awaited_once()
