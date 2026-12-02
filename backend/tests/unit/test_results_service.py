from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.modules.results.service import list_health_check_results


def make_db():
    """Create a mocked async database session."""
    db = MagicMock()

    count_result = MagicMock()
    count_result.scalar_one.return_value = 2

    rows_result = MagicMock()
    rows_result.scalars.return_value.all.return_value = ["result1", "result2"]

    db.execute = AsyncMock(side_effect=[count_result, rows_result])

    return db


@pytest.mark.asyncio
async def test_default_time_range_is_last_24_hours():
    db = make_db()

    _, _, start, end = await list_health_check_results(
        db=db,
        monitor_id=uuid4(),
    )

    assert end - start == timedelta(hours=24)


@pytest.mark.asyncio
async def test_returns_results_and_total_count():
    db = make_db()

    items, total, _, _ = await list_health_check_results(
        db=db,
        monitor_id=uuid4(),
    )

    assert items == ["result1", "result2"]
    assert total == 2
    assert db.execute.await_count == 2


@pytest.mark.asyncio
async def test_passes_filters_and_pagination_to_query():
    db = make_db()
    monitor_id = uuid4()
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = datetime(2026, 1, 10, tzinfo=UTC)

    await list_health_check_results(
        db=db,
        monitor_id=monitor_id,
        page=2,
        page_size=10,
        start_time=start,
        end_time=end,
        result_status="failing",
    )

    count_query = str(db.execute.await_args_list[0].args[0])
    results_query = str(db.execute.await_args_list[1].args[0])

    assert "health_check_results.monitor_id" in count_query
    assert "health_check_results.checked_at" in count_query
    assert "health_check_results.status" in count_query
    assert "ORDER BY" in results_query
    assert "LIMIT" in results_query
    assert "OFFSET" in results_query


@pytest.mark.asyncio
@pytest.mark.parametrize("field", ["start_time", "end_time"])
async def test_rejects_timezone_naive_datetime(field):
    db = make_db()
    start = datetime(2026, 1, 1, tzinfo=UTC)
    end = datetime(2026, 1, 2, tzinfo=UTC)

    if field == "start_time":
        start = datetime(2026, 1, 1)
    else:
        end = datetime(2026, 1, 2)

    with pytest.raises(HTTPException) as exc:
        await list_health_check_results(
            db=db,
            monitor_id=uuid4(),
            start_time=start,
            end_time=end,
        )

    assert exc.value.status_code == 422
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_rejects_start_time_after_end_time():
    db = make_db()

    with pytest.raises(HTTPException) as exc:
        await list_health_check_results(
            db=db,
            monitor_id=uuid4(),
            start_time=datetime(2026, 1, 5, tzinfo=UTC),
            end_time=datetime(2026, 1, 1, tzinfo=UTC),
        )

    assert exc.value.status_code == 422
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_rejects_time_range_over_31_days():
    db = make_db()

    with pytest.raises(HTTPException) as exc:
        await list_health_check_results(
            db=db,
            monitor_id=uuid4(),
            start_time=datetime(2026, 1, 1, tzinfo=UTC),
            end_time=datetime(2026, 2, 2, tzinfo=UTC),
        )

    assert exc.value.status_code == 422
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_rejects_page_less_than_one():
    db = make_db()

    with pytest.raises(HTTPException) as exc:
        await list_health_check_results(
            db=db,
            monitor_id=uuid4(),
            page=0,
        )

    assert exc.value.status_code == 422
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("page_size", [0, 101])
async def test_rejects_invalid_page_size(page_size):
    db = make_db()

    with pytest.raises(HTTPException) as exc:
        await list_health_check_results(
            db=db,
            monitor_id=uuid4(),
            page_size=page_size,
        )

    assert exc.value.status_code == 422
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_rejects_invalid_result_status():
    db = make_db()

    with pytest.raises(HTTPException) as exc:
        await list_health_check_results(
            db=db,
            monitor_id=uuid4(),
            result_status="degraded",
        )

    assert exc.value.status_code == 422
    db.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_results_service_boundaries_and_pagination_with_sqlite() -> None:
    """Verify exact range boundaries, inclusive time filters, status filter, and pagination."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.db.base import Base
    from app.db.models import Team
    from app.modules.monitors.models import Monitor
    from app.modules.results.models import HealthCheckResult

    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    try:
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        async with session_factory() as db:
            team = Team(id=uuid4(), name="Results Team")
            mon = Monitor(id=uuid4(), team_id=team.id, name="R1", url="https://r1.example.com")
            other_mon = Monitor(
                id=uuid4(), team_id=team.id, name="R2", url="https://r2.example.com"
            )
            db.add_all([team, mon, other_mon])
            await db.flush()

            base_time = datetime(2026, 2, 1, 12, 0, 0, tzinfo=UTC)

            # Equal start_time and end_time must fail validation (>= boundary)
            with pytest.raises(HTTPException) as eq_exc:
                await list_health_check_results(
                    db=db, monitor_id=mon.id, start_time=base_time, end_time=base_time
                )
            assert eq_exc.value.status_code == 422

            # Exactly 31 days must succeed (> MAX_RANGE_DAYS boundary)
            items_31d, total_31d, _, _ = await list_health_check_results(
                db=db,
                monitor_id=mon.id,
                start_time=base_time - timedelta(days=31),
                end_time=base_time,
            )
            assert items_31d == []
            assert total_31d == 0

            # 25 rows for `mon` within [base_time - 24m, base_time], plus boundary & other-monitor
            rows: list[HealthCheckResult] = []
            for i in range(25):
                rows.append(
                    HealthCheckResult(
                        id=uuid4(),
                        monitor_id=mon.id,
                        status="healthy" if i % 2 == 0 else "failing",
                        checked_at=base_time - timedelta(minutes=i),
                    )
                )
            rows.append(
                HealthCheckResult(
                    id=uuid4(),
                    monitor_id=mon.id,
                    status="healthy",
                    checked_at=base_time + timedelta(seconds=1),
                )
            )
            rows.append(
                HealthCheckResult(
                    id=uuid4(),
                    monitor_id=other_mon.id,
                    status="healthy",
                    checked_at=base_time,
                )
            )
            db.add_all(rows)
            await db.commit()

            # Default page_size=20 returns first 20 items (newest first), including exact end_time
            page1, total1, _, _ = await list_health_check_results(
                db=db,
                monitor_id=mon.id,
                start_time=base_time - timedelta(minutes=24),
                end_time=base_time,
            )
            assert total1 == 25
            assert len(page1) == 20
            assert page1[0].checked_at.replace(tzinfo=UTC) == base_time
            assert page1[-1].checked_at.replace(tzinfo=UTC) == base_time - timedelta(minutes=19)

            # Page 2 returns remaining 5 items with correct offset
            page2, total2, _, _ = await list_health_check_results(
                db=db,
                monitor_id=mon.id,
                page=2,
                start_time=base_time - timedelta(minutes=24),
                end_time=base_time,
            )
            assert total2 == 25
            assert len(page2) == 5
            assert page2[0].checked_at.replace(tzinfo=UTC) == base_time - timedelta(minutes=20)
            assert page2[-1].checked_at.replace(tzinfo=UTC) == base_time - timedelta(minutes=24)

            # Status filter returns only matching rows
            failing_only, failing_total, _, _ = await list_health_check_results(
                db=db,
                monitor_id=mon.id,
                start_time=base_time - timedelta(minutes=24),
                end_time=base_time,
                result_status="failing",
            )
            assert failing_total == 12
            assert all(r.status == "failing" for r in failing_only)
    finally:
        await engine.dispose()
