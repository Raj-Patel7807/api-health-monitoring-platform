"""Incident queries use the same team, monitor and pagination constraints as the API."""

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.base import Base
from app.db.models import Team
from app.modules.incidents.models import Incident, IncidentStatus
from app.modules.incidents.service import get_incident, list_incidents
from app.modules.monitors.models import Monitor


@pytest_asyncio.fixture()
async def incident_store() -> AsyncIterator[AsyncSession]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            yield session
    finally:
        await engine.dispose()


async def test_incident_queries_filter_every_page_and_exclude_deleted_monitors(
    incident_store: AsyncSession,
) -> None:
    now = datetime.now(UTC)
    owner = Team(id=uuid4(), name="Incident owners")
    other = Team(id=uuid4(), name="Other workspace")
    monitor = Monitor(id=uuid4(), team_id=owner.id, name="Checkout", url="https://example.test/")
    deleted = Monitor(
        id=uuid4(), team_id=owner.id, name="Retired", url="https://example.test/", deleted_at=now
    )
    foreign = Monitor(id=uuid4(), team_id=other.id, name="External", url="https://example.test/")
    active = Incident(id=uuid4(), monitor_id=monitor.id, recovery_count=1, opened_at=now)
    resolved = Incident(
        id=uuid4(),
        monitor_id=monitor.id,
        status="resolved",
        opened_at=now - timedelta(hours=1),
        resolved_at=now,
    )
    archived = Incident(id=uuid4(), monitor_id=deleted.id, opened_at=now)
    isolated = Incident(id=uuid4(), monitor_id=foreign.id, opened_at=now)
    incident_store.add_all(
        [owner, other, monitor, deleted, foreign, active, resolved, archived, isolated]
    )
    await incident_store.commit()

    items, total = await list_incidents(incident_store, owner.id, page=0, page_size=0)
    assert total == 2
    assert [(item.id, item.state) for item in items] == [(active.id, "recovering")]

    items, total = await list_incidents(
        incident_store, owner.id, monitor_id=monitor.id, status_filter=IncidentStatus.RESOLVED
    )
    assert total == 1
    assert [item.id for item in items] == [resolved.id]
    detail = await get_incident(incident_store, owner.id, active.id)
    assert detail is not None
    assert detail.monitor_url == monitor.url
    assert detail.state == "recovering"
    assert await get_incident(incident_store, owner.id, archived.id) is None
    assert await get_incident(incident_store, owner.id, isolated.id) is None


async def test_list_incidents_default_pagination_and_page_size_clamp(
    incident_store: AsyncSession,
) -> None:
    """Verify default page=1, page_size=20, page=2 offset, and max page_size=100 clamping."""
    now = datetime.now(UTC)
    owner = Team(id=uuid4(), name="Paginated Owners")
    monitor = Monitor(id=uuid4(), team_id=owner.id, name="Bulk API", url="https://example.test/")
    incident_store.add_all([owner, monitor])
    await incident_store.flush()

    incidents = [
        Incident(
            id=uuid4(),
            monitor_id=monitor.id,
            status="resolved",
            opened_at=now - timedelta(minutes=i),
            resolved_at=now,
        )
        for i in range(105)
    ]
    incident_store.add_all(incidents)
    await incident_store.commit()

    page1, total1 = await list_incidents(incident_store, owner.id)
    assert total1 == 105
    assert len(page1) == 20
    assert page1[0].opened_at.replace(tzinfo=UTC) == now

    page2, total2 = await list_incidents(incident_store, owner.id, page=2)
    assert total2 == 105
    assert len(page2) == 20
    assert page2[0].opened_at.replace(tzinfo=UTC) == now - timedelta(minutes=20)

    clamped, total3 = await list_incidents(incident_store, owner.id, page_size=150)
    assert total3 == 105
    assert len(clamped) == 100
