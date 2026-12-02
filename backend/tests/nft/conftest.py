"""Shared fixtures for Non-Functional Testing (NFT) against the FastAPI app."""

from __future__ import annotations

import base64
from collections.abc import AsyncGenerator, Generator
from unittest.mock import patch

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core import config as cfg
from app.db.base import Base
from app.db.session import get_db
from app.main import app

_TEST_JWT_SECRET = "nft-test-jwt-secret-key-at-least-32-chars"
_TEST_ENCRYPTION_KEY = base64.urlsafe_b64encode(b"0123456789abcdef0123456789abcdef").decode()


@pytest.fixture(autouse=True)
def _nft_test_settings(monkeypatch: pytest.MonkeyPatch) -> Generator[None, None, None]:
    """Configure deterministic, non-production secrets for NFT execution."""
    cfg.get_settings.cache_clear()
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("JWT_SECRET_KEY", _TEST_JWT_SECRET)
    monkeypatch.setenv("ENCRYPTION_KEY", _TEST_ENCRYPTION_KEY)
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173")
    monkeypatch.setenv("LLM_ENABLED", "false")
    yield
    cfg.get_settings.cache_clear()


@pytest_asyncio.fixture()
async def nft_db_engine():
    """Provide an isolated in-memory async SQLite engine per test module/function."""
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        echo=False,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await engine.dispose()


@pytest_asyncio.fixture()
async def nft_client(nft_db_engine) -> AsyncGenerator[AsyncClient, None]:
    """Provide an AsyncClient wired to the isolated NFT SQLite session."""
    session_factory = async_sessionmaker(nft_db_engine, expire_on_commit=False)

    async def _override_get_db() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    app.dependency_overrides[get_db] = _override_get_db
    with patch("app.workers.tasks.send_verification_email.delay"):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client
    app.dependency_overrides.clear()
