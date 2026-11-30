"""Transaction and resource ownership at the database dependency boundary."""

from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.db import session as database


async def test_async_factory_is_shared_until_reset(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite://")
    create = Mock(return_value=engine)
    monkeypatch.setattr(
        database,
        "get_settings",
        lambda: SimpleNamespace(database_url="postgresql+psycopg://example/test"),
    )
    monkeypatch.setattr(database, "create_async_engine", create)
    monkeypatch.setattr(database, "_AsyncSessionFactory", None)
    try:
        first = database.get_async_session_factory()
        assert database.get_async_session_factory() is first
        create.assert_called_once_with(
            "postgresql+psycopg_async://example/test", pool_pre_ping=True
        )
    finally:
        await engine.dispose()


@pytest.mark.parametrize("fail", [False, True])
async def test_request_transaction_commits_or_rolls_back(monkeypatch, fail):
    session = AsyncMock()
    factory = AsyncMock()
    factory.__aenter__.return_value = session
    monkeypatch.setattr(database, "get_async_session_factory", lambda: lambda: factory)
    dependency = asynccontextmanager(database.get_db)
    if fail:
        with pytest.raises(ValueError, match="validation"):
            async with dependency() as active:
                assert active is session
                raise ValueError("validation")
        session.rollback.assert_awaited_once()
        session.commit.assert_not_called()
    else:
        async with dependency() as active:
            assert active is session
        session.commit.assert_awaited_once()
        session.rollback.assert_not_called()
    factory.__aexit__.assert_awaited_once()
