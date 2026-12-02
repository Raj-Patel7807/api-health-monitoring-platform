"""Check the background worker's cached, generated and missing-incident outcomes."""

from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import pytest

from app.modules.ai import service
from app.modules.ai.provider import DeterministicRuleAIProvider


@pytest.mark.parametrize("scenario", ["cached", "missing incident", "missing monitor", "new"])
def test_worker_analysis_writes_only_new_results(monkeypatch, scenario):
    session = Mock()
    existing = object() if scenario == "cached" else None
    monitor_id, incident_id = uuid4(), uuid4()
    incident = SimpleNamespace(monitor_id=monitor_id, failure_count=3)
    monitor = SimpleNamespace(id=monitor_id, name="Checkout", url="https://example.test/")
    session.execute.side_effect = [
        Mock(scalar_one_or_none=Mock(return_value=value)) for value in [existing, None]
    ]
    session.get.side_effect = [
        None if scenario == "missing incident" else incident,
        None if scenario == "missing monitor" else monitor,
    ]
    monkeypatch.setattr(service, "get_ai_provider", DeterministicRuleAIProvider)
    result = service.sync_generate_ai_analysis(session, incident_id)
    if scenario == "new":
        assert result.incident_id == incident_id
        assert result.status == "completed"
        assert result.summary
        session.add.assert_called_once_with(result)
        session.commit.assert_called_once()
        session.refresh.assert_called_once_with(result)
    else:
        assert result is existing
        session.add.assert_not_called()
        session.commit.assert_not_called()


def test_sync_worker_analysis_context_from_sqlite(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify sync_generate_ai_analysis queries latest result and defaults booleans."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.db.base import Base
    from app.modules.ai.models import AIAnalysis
    from app.modules.ai.provider import IncidentAnalysisContext
    from app.modules.incidents.models import Incident
    from app.modules.monitors.models import Monitor
    from app.modules.results.models import HealthCheckResult

    captured: list[IncidentAnalysisContext] = []
    real_provider = DeterministicRuleAIProvider()

    class CapturingProvider:
        def analyze(self, ctx: IncidentAnalysisContext):
            captured.append(ctx)
            return real_provider.analyze(ctx)

    monkeypatch.setattr(service, "get_ai_provider", CapturingProvider)

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        mon = Monitor(id=uuid4(), team_id=uuid4(), name="Sync API", url="https://sync.example.com")
        inc1 = Incident(
            id=uuid4(),
            monitor_id=mon.id,
            status="open",
            failure_count=3,
            opened_at=datetime.now(UTC),
        )
        inc2 = Incident(
            id=uuid4(),
            monitor_id=mon.id,
            status="resolved",
            failure_count=3,
            opened_at=datetime.now(UTC) - timedelta(hours=2),
            resolved_at=datetime.now(UTC) - timedelta(hours=1),
        )
        other_analysis = AIAnalysis(
            incident_id=inc2.id,
            status="completed",
            summary="Other",
            root_cause="Other",
            suggested_actions=["a"],
            investigation_steps=["b"],
            prevention_steps=["c"],
            model="deterministic-rules",
        )
        session.add_all([mon, inc1, inc2, other_analysis])
        session.commit()

        # No HealthCheckResult yet -> boolean flags must all be False; inc2 must not match inc1.
        res1 = service.sync_generate_ai_analysis(session, inc1.id)
        assert res1 is not None and res1.incident_id == inc1.id
        assert len(captured) == 1
        assert captured[0].is_timeout is False
        assert captured[0].is_connection_error is False
        assert captured[0].is_ssl_error is False

        # Third incident WITH two HealthCheckResults picks the latest one.
        inc3 = Incident(
            id=uuid4(),
            monitor_id=mon.id,
            status="resolved",
            failure_count=4,
            opened_at=datetime.now(UTC) - timedelta(minutes=10),
            resolved_at=datetime.now(UTC),
        )
        now = datetime.now(UTC)
        older = HealthCheckResult(
            id=uuid4(),
            monitor_id=mon.id,
            status="failing",
            http_status_code=500,
            checked_at=now - timedelta(minutes=5),
        )
        newer = HealthCheckResult(
            id=uuid4(),
            monitor_id=mon.id,
            status="failing",
            timeout=True,
            response_time_ms=5000,
            error_message="Timed out",
            checked_at=now,
        )
        session.add_all([inc3, older, newer])
        session.commit()

        res3 = service.sync_generate_ai_analysis(session, inc3.id)
        assert res3 is not None
        assert len(captured) == 2
        assert captured[1].is_timeout is True
        assert captured[1].response_time_ms == 5000
