"""Unit tests for app.auth.tokens — JWT creation and decoding."""

from collections.abc import Generator
from datetime import timedelta

import pytest
from fastapi import HTTPException

from app.auth.tokens import (
    create_access_token,
    create_email_verification_token,
    create_refresh_token,
    decode_access_token,
    decode_email_verification_token,
    decode_refresh_token,
)

# Use a fixed test secret so tests never depend on environment.
_TEST_SECRET = "test-secret-key-that-is-long-enough-for-hs256-unit-tests"
_TEST_ALGO = "HS256"


@pytest.fixture(autouse=True)
def _patch_settings(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    """Override settings so tokens use a known key without touching .env."""
    from app.core import config as cfg

    # Clear the lru_cache so our patched env is picked up.
    cfg.get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET_KEY", _TEST_SECRET)
    monkeypatch.setenv("JWT_ALGORITHM", _TEST_ALGO)
    monkeypatch.setenv("ACCESS_TOKEN_EXPIRE_MINUTES", "15")
    monkeypatch.setenv("REFRESH_TOKEN_EXPIRE_DAYS", "7")
    yield
    cfg.get_settings.cache_clear()


# ---------------------------------------------------------------------------
# Access token
# ---------------------------------------------------------------------------


def test_access_token_round_trip() -> None:
    token = create_access_token({"sub": "user-123"})
    payload = decode_access_token(token)
    assert payload["sub"] == "user-123"
    assert payload["type"] == "access"


def test_access_token_cannot_be_used_as_refresh() -> None:
    token = create_access_token({"sub": "user-123"})
    with pytest.raises(HTTPException) as exc_info:
        decode_refresh_token(token)
    assert exc_info.value.status_code == 401


# ---------------------------------------------------------------------------
# Refresh token
# ---------------------------------------------------------------------------


def test_refresh_token_round_trip() -> None:
    token = create_refresh_token({"sub": "user-456"})
    payload = decode_refresh_token(token)
    assert payload["sub"] == "user-456"
    assert payload["type"] == "refresh"


def test_refresh_token_cannot_be_used_as_access() -> None:
    token = create_refresh_token({"sub": "user-456"})
    with pytest.raises(HTTPException) as exc_info:
        decode_access_token(token)
    assert exc_info.value.status_code == 401


# ---------------------------------------------------------------------------
# Expired tokens
# ---------------------------------------------------------------------------


def test_expired_access_token_raises_401() -> None:
    token = create_access_token({"sub": "user-789"}, expires_delta=timedelta(seconds=-1))
    with pytest.raises(HTTPException) as exc_info:
        decode_access_token(token)
    assert exc_info.value.status_code == 401


# ---------------------------------------------------------------------------
# Tampered / garbage tokens
# ---------------------------------------------------------------------------


def test_tampered_token_raises_401() -> None:
    token = create_access_token({"sub": "user-000"})
    # Flip a single character in the signature portion.
    tampered = token[:-3] + "xxx"
    with pytest.raises(HTTPException) as exc_info:
        decode_access_token(tampered)
    assert exc_info.value.status_code == 401


def test_garbage_string_raises_401() -> None:
    with pytest.raises(HTTPException) as exc_info:
        decode_access_token("not.a.jwt")
    assert exc_info.value.status_code == 401


# ---------------------------------------------------------------------------
# Email verification token
# ---------------------------------------------------------------------------


def test_email_verification_token_round_trip() -> None:
    token = create_email_verification_token("user-verification-1", "user@example.com")
    payload = decode_email_verification_token(token)
    assert payload["sub"] == "user-verification-1"
    assert payload["email"] == "user@example.com"
    assert payload["type"] == "email_verification"


def test_email_verification_token_cannot_be_used_as_access_or_refresh() -> None:
    token = create_email_verification_token("user-verification-1", "user@example.com")
    with pytest.raises(HTTPException) as exc1:
        decode_access_token(token)
    assert exc1.value.status_code == 401

    with pytest.raises(HTTPException) as exc2:
        decode_refresh_token(token)
    assert exc2.value.status_code == 401


def test_only_unexpired_reset_tokens_can_be_used_for_recovery(monkeypatch):
    from datetime import UTC, datetime, timedelta

    import app.auth.tokens as tokens

    issued = datetime.now(UTC) - timedelta(hours=1)
    with monkeypatch.context() as clock:
        clock.setattr(tokens, "_now_utc", lambda: issued)
        expired = tokens.create_password_reset_token("user-id", "account@example.com", 2)
    with pytest.raises(HTTPException):
        tokens.decode_password_reset_token(expired)
    token = tokens.create_password_reset_token("user-id", "account@example.com", 2)
    assert tokens.decode_password_reset_token(token)["pwdv"] == 2
    with pytest.raises(HTTPException):
        tokens.decode_access_token(token)


def test_password_reset_token_expires_at_thirty_minutes(monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import UTC, datetime

    import app.auth.tokens as tokens

    assert tokens.PASSWORD_RESET_MINUTES == 30
    base = datetime.now(UTC).replace(microsecond=0)
    with monkeypatch.context() as clock:
        clock.setattr(tokens, "_now_utc", lambda: base)
        token = tokens.create_password_reset_token("user-id", "account@example.com", 1)

    payload = tokens.decode_password_reset_token(token)
    assert payload["exp"] - payload["iat"] == 30 * 60
