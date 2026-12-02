"""Unit tests closing coverage gaps in dashboard and team routers/services."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.db.models import Team, TeamRole, User
from app.modules.dashboard import router as dashboard_router
from app.modules.dashboard.schemas import DashboardResponse, DashboardSummary
from app.modules.dashboard.service import get_monitor_health
from app.modules.incidents.models import Incident
from app.modules.monitors.dependencies import TeamContext
from app.modules.monitors.models import Monitor
from app.modules.results.models import HealthCheckResult
from app.modules.team import router as team_router
from app.modules.team.schemas import (
    AddTeamMemberRequest,
    TeamMemberResponse,
    UpdateTeamMemberRoleRequest,
)


def _ctx() -> TeamContext:
    user = User(id=uuid4(), email="admin@example.com", full_name="Admin")
    team = Team(id=uuid4(), name="Ops Team")
    return TeamContext(user=user, team=team, role=TeamRole.admin)


@pytest.mark.asyncio
async def test_dashboard_router_calls_get_dashboard() -> None:
    ctx = _ctx()
    db = AsyncMock()
    expected = DashboardResponse(
        monitors=[],
        summary=DashboardSummary(
            total_monitors=0, healthy=0, failing=0, unknown=0, open_incidents=0
        ),
    )
    with patch("app.modules.dashboard.router.get_dashboard", AsyncMock(return_value=expected)) as m:
        res = await dashboard_router.read_dashboard(context=ctx, db=db)
    assert res is expected
    m.assert_awaited_once_with(db=db, team_id=ctx.team.id)


@pytest.mark.asyncio
async def test_get_monitor_health_states() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with session_factory() as db:
            team = Team(id=uuid4(), name="Ops")
            mon = Monitor(id=uuid4(), team_id=team.id, name="API", url="https://api.example.com")
            db.add_all([team, mon])
            await db.commit()

            # 1. No checks and no open incident -> unknown
            assert await get_monitor_health(db, mon.id) == "unknown"

            # 2. Recent check and no open incident -> healthy
            db.add(
                HealthCheckResult(
                    id=uuid4(),
                    monitor_id=mon.id,
                    checked_at=datetime.now(UTC),
                    status="healthy",
                    http_status_code=200,
                    response_time_ms=42,
                )
            )
            await db.commit()
            assert await get_monitor_health(db, mon.id) == "healthy"

            # 3. Open incident -> failing
            db.add(
                Incident(
                    id=uuid4(),
                    monitor_id=mon.id,
                    status="open",
                    opened_at=datetime.now(UTC),
                    failure_count=3,
                    recovery_count=0,
                )
            )
            await db.commit()
            assert await get_monitor_health(db, mon.id) == "failing"
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_get_monitor_health_with_asyncmock() -> None:
    db = AsyncMock()
    db.execute.return_value = SimpleNamespace(one=lambda: (None, None))
    assert await get_monitor_health(db, uuid4()) == "unknown"


@pytest.mark.asyncio
async def test_team_router_endpoints() -> None:
    ctx = _ctx()
    db = AsyncMock()
    member = TeamMemberResponse(
        user_id=uuid4(),
        email="op@example.com",
        full_name="Op",
        role=TeamRole.operator,
    )

    with patch(
        "app.modules.team.router.service.list_team_members", AsyncMock(return_value=[member])
    ) as list_mock:
        listed = await team_router.list_members(context=ctx, db=db)
    assert listed.items == [member]
    list_mock.assert_awaited_once_with(db=db, team_id=ctx.team.id)

    with patch(
        "app.modules.team.router.service.add_team_member", AsyncMock(return_value=member)
    ) as add_mock:
        added = await team_router.add_member(
            body=AddTeamMemberRequest(email="op@example.com", role=TeamRole.operator),
            context=ctx,
            db=db,
        )
    assert added == member
    add_mock.assert_awaited_once_with(
        db=db,
        team_id=ctx.team.id,
        email="op@example.com",
        role=TeamRole.operator,
    )

    updated_member = TeamMemberResponse(
        user_id=member.user_id,
        email=member.email,
        full_name=member.full_name,
        role=TeamRole.read_only,
    )
    with patch(
        "app.modules.team.router.service.update_team_member_role",
        AsyncMock(return_value=updated_member),
    ) as upd_mock:
        updated = await team_router.update_member_role(
            user_id=member.user_id,
            body=UpdateTeamMemberRoleRequest(role=TeamRole.read_only),
            context=ctx,
            db=db,
        )
    assert updated.role == TeamRole.read_only
    upd_mock.assert_awaited_once_with(
        db=db,
        team_id=ctx.team.id,
        user_id=member.user_id,
        new_role=TeamRole.read_only,
    )
