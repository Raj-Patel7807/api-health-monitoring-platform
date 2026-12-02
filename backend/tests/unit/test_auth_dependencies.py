from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

from app.auth import dependencies


@pytest.fixture
def credentials() -> HTTPAuthorizationCredentials:
    return HTTPAuthorizationCredentials(
        scheme="Bearer",
        credentials="test-token",
    )


@pytest.mark.asyncio
async def test_missing_subject_returns_401(
    monkeypatch: pytest.MonkeyPatch,
    credentials: HTTPAuthorizationCredentials,
) -> None:
    monkeypatch.setattr(dependencies, "decode_access_token", lambda _: {})

    with pytest.raises(HTTPException) as exc:
        await dependencies.get_current_user(credentials, AsyncMock())

    assert exc.value.status_code == 401
    assert exc.value.detail == "Invalid token payload."


@pytest.mark.asyncio
async def test_invalid_subject_returns_401(
    monkeypatch: pytest.MonkeyPatch,
    credentials: HTTPAuthorizationCredentials,
) -> None:
    monkeypatch.setattr(
        dependencies,
        "decode_access_token",
        lambda _: {"sub": "not-a-uuid"},
    )

    with pytest.raises(HTTPException) as exc:
        await dependencies.get_current_user(credentials, AsyncMock())

    assert exc.value.status_code == 401
    assert exc.value.detail == "Invalid token subject."


@pytest.mark.asyncio
async def test_user_not_found_returns_401(
    monkeypatch: pytest.MonkeyPatch,
    credentials: HTTPAuthorizationCredentials,
) -> None:
    monkeypatch.setattr(
        dependencies,
        "decode_access_token",
        lambda _: {"sub": str(uuid4())},
    )

    db = AsyncMock()
    db.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: None)

    with pytest.raises(HTTPException) as exc:
        await dependencies.get_current_user(credentials, db)

    assert exc.value.status_code == 401
    assert "User not found" in exc.value.detail


@pytest.mark.asyncio
async def test_unverified_user_returns_401(
    monkeypatch: pytest.MonkeyPatch,
    credentials: HTTPAuthorizationCredentials,
) -> None:
    user_id = uuid4()
    monkeypatch.setattr(
        dependencies,
        "decode_access_token",
        lambda _: {"sub": str(user_id)},
    )

    unverified_user = SimpleNamespace(
        id=user_id,
        is_active=True,
        is_email_verified=False,
    )
    db = AsyncMock()
    db.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: unverified_user)

    with pytest.raises(HTTPException) as exc:
        await dependencies.get_current_user(credentials, db)

    assert exc.value.status_code == 401
    assert "email unverified" in exc.value.detail


@pytest.mark.asyncio
async def test_bearer_auto_error_and_password_version_checks(
    monkeypatch: pytest.MonkeyPatch,
    credentials: HTTPAuthorizationCredentials,
) -> None:
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.db.base import Base
    from app.db.models import User

    assert dependencies._bearer.auto_error is True

    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    try:
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        async with session_factory() as db:
            user_a = User(
                id=uuid4(),
                email="a@example.com",
                full_name="User A",
                password_hash="hash",
                is_active=True,
                is_email_verified=True,
                password_version=0,
            )
            user_b = User(
                id=uuid4(),
                email="b@example.com",
                full_name="User B",
                password_hash="hash",
                is_active=True,
                is_email_verified=True,
                password_version=2,
            )
            db.add_all([user_a, user_b])
            await db.commit()

            # 1. Token without `pwdv` matches user_a (password_version=0) and returns user_a.
            monkeypatch.setattr(
                dependencies,
                "decode_access_token",
                lambda _: {"sub": str(user_a.id)},
            )
            resolved = await dependencies.get_current_user(credentials, db)
            assert resolved is not None
            assert resolved.id == user_a.id

            # 2. Matching explicit `pwdv` succeeds.
            monkeypatch.setattr(
                dependencies,
                "decode_access_token",
                lambda _: {"sub": str(user_b.id), "pwdv": 2},
            )
            resolved_b = await dependencies.get_current_user(credentials, db)
            assert resolved_b.id == user_b.id

            # 3. Stale `pwdv` (including missing `pwdv` when user.password_version > 0) returns 401.
            monkeypatch.setattr(
                dependencies,
                "decode_access_token",
                lambda _: {"sub": str(user_b.id), "pwdv": 1},
            )
            with pytest.raises(HTTPException) as stale_exc:
                await dependencies.get_current_user(credentials, db)
            assert stale_exc.value.status_code == 401
            assert "Session expired" in stale_exc.value.detail

            monkeypatch.setattr(
                dependencies,
                "decode_access_token",
                lambda _: {"sub": str(user_b.id)},
            )
            with pytest.raises(HTTPException) as missing_pwdv_exc:
                await dependencies.get_current_user(credentials, db)
            assert missing_pwdv_exc.value.status_code == 401
    finally:
        await engine.dispose()
