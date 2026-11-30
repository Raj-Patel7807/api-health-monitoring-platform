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
