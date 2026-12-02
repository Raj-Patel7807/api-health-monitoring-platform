"""Unit tests closing all coverage gaps in app.modules.ai and app.integrations.llm."""

from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.core.config import get_settings
from app.db.models import Team, TeamRole
from app.integrations.llm import extractor
from app.integrations.llm.extractor import (
    _heuristic_extract,
    _resolve_url,
    extract_endpoints_from_markdown,
)
from app.modules.ai import router as ai_router
from app.modules.ai.models import AIAnalysis
from app.modules.ai.provider import (
    BaseAIProvider,
    DeterministicRuleAIProvider,
    GeminiAIProvider,
    IncidentAnalysisContext,
    get_ai_provider,
)
from app.modules.ai.service import get_or_generate_ai_analysis, sync_generate_ai_analysis
from app.modules.incidents.models import Incident
from app.modules.monitors.dependencies import TeamContext
from app.modules.monitors.models import Monitor
from app.modules.monitors.schemas import HttpMethod
from app.modules.results.models import HealthCheckResult


@pytest.fixture(autouse=True)
def _reset_settings_cache() -> Iterator[None]:
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _ctx() -> IncidentAnalysisContext:
    return IncidentAnalysisContext(
        incident_id=str(uuid4()),
        monitor_name="Orders API",
        monitor_url="https://orders.example.com/health",
        failure_count=3,
        http_status_code=503,
        response_time_ms=1200,
        error_message="Service Unavailable",
        is_timeout=False,
        is_connection_error=False,
        is_ssl_error=False,
    )


def _scalar_result(val: object) -> SimpleNamespace:
    return SimpleNamespace(scalar_one_or_none=lambda: val)


def test_extractor_resolve_url_and_heuristic_branches() -> None:
    assert _resolve_url("health", None) == "http://localhost:8000/health"
    assert _resolve_url("/health", None) == "http://localhost:8000/health"

    dup_doc = "### `GET /health`\n\n### `GET /health`\n"
    endpoints = _heuristic_extract(dup_doc, "https://api.example.com")
    assert len(endpoints) == 1

    # Cover defensive ValueError handler in _heuristic_extract if HttpMethod rejects a token.
    with patch.object(extractor, "HttpMethod", side_effect=[ValueError("bad"), HttpMethod.POST]):
        filtered = _heuristic_extract(
            "### `GET /skip`\n\n### `POST /keep`\n",
            "https://api.example.com",
        )
    assert len(filtered) == 1
    assert filtered[0].url == "https://api.example.com/keep"


@pytest.mark.asyncio
async def test_extract_endpoints_from_markdown_all_gemini_branches() -> None:
    # Empty content
    empty_res = await extract_endpoints_from_markdown("   \n\t  ")
    assert empty_res.total_found == 0
    assert empty_res.warnings == ["Markdown content is empty."]

    sample_md = "### `GET /ping`\nStatus: 200\n"

    with patch("app.integrations.llm.extractor.get_settings") as mock_settings:
        mock_settings.return_value.gemini_api_key = "test-key"
        mock_settings.return_value.gemini_model = "gemini-2.0-flash-lite"

        # 1. HTTP non-200 status fallback
        client_err = AsyncMock()
        client_err.post.return_value = SimpleNamespace(status_code=502, text="bad gateway")
        client_err.__aenter__.return_value = client_err
        client_err.__aexit__.return_value = False
        with patch("app.integrations.llm.extractor.httpx.AsyncClient", return_value=client_err):
            res_http_err = await extract_endpoints_from_markdown(sample_md, "https://api.test.com")
        assert res_http_err.used_llm is False
        assert any("HTTP 502" in w for w in res_http_err.warnings)
        assert res_http_err.total_found == 1

        # 2. HTTP 200 with empty candidates fallback
        client_empty = AsyncMock()
        client_empty.post.return_value = SimpleNamespace(
            status_code=200,
            json=lambda: {"candidates": []},
        )
        client_empty.__aenter__.return_value = client_empty
        client_empty.__aexit__.return_value = False
        with patch("app.integrations.llm.extractor.httpx.AsyncClient", return_value=client_empty):
            res_empty = await extract_endpoints_from_markdown(sample_md, "https://api.test.com")
        assert res_empty.used_llm is False
        assert any("no candidates" in w for w in res_empty.warnings)

        # 3. HTTP 200 with skipped blank item, invalid method -> GET, and duplicate pair skipped
        raw_items = (
            '[{"path": "", "method": "GET"}, '
            '{"url": "/items", "method": "UNKNOWN", "expected_status_code": 200}, '
            '{"path": "/items", "method": "GET", "expected_status_code": 200}]'
        )
        client_ok = AsyncMock()
        client_ok.post.return_value = SimpleNamespace(
            status_code=200,
            json=lambda: {"candidates": [{"content": {"parts": [{"text": raw_items}]}}]},
        )
        client_ok.__aenter__.return_value = client_ok
        client_ok.__aexit__.return_value = False
        with patch("app.integrations.llm.extractor.httpx.AsyncClient", return_value=client_ok):
            res_ok = await extract_endpoints_from_markdown(sample_md, "https://api.test.com")
        assert res_ok.used_llm is True
        assert res_ok.total_found == 1
        assert res_ok.endpoints[0].method == HttpMethod.GET
        assert res_ok.endpoints[0].url == "https://api.test.com/items"

        # 4. Network exception fallback
        client_boom = AsyncMock()
        client_boom.post.side_effect = httpx.ConnectError("connection failed")
        client_boom.__aenter__.return_value = client_boom
        client_boom.__aexit__.return_value = False
        with patch("app.integrations.llm.extractor.httpx.AsyncClient", return_value=client_boom):
            res_boom = await extract_endpoints_from_markdown(sample_md, "https://api.test.com")
        assert res_boom.used_llm is False
        assert any("AI extraction encountered an error" in w for w in res_boom.warnings)


def test_ai_providers_and_factory(monkeypatch: pytest.MonkeyPatch) -> None:
    ctx = _ctx()

    # Abstract method line coverage
    with pytest.raises(NotImplementedError):
        BaseAIProvider.analyze(object(), ctx)  # type: ignore[arg-type]

    # Empty key uses deterministic fallback
    fallback_res = GeminiAIProvider(api_key="").analyze(ctx)
    assert fallback_res.model == "deterministic-rules"

    provider = GeminiAIProvider(api_key="real-key", model="gemini-1.5-flash")

    # Success response with candidates
    ok_client = MagicMock()
    ok_client.post.return_value = SimpleNamespace(
        status_code=200,
        json=lambda: {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": (
                                    '{"summary":"Upstream overloaded",'
                                    '"root_cause":"Worker pool exhausted",'
                                    '"suggested_actions":["Scale workers"],'
                                    '"investigation_steps":["Check queue depth"],'
                                    '"prevention_steps":["Add autoscaling"]}'
                                )
                            }
                        ]
                    }
                }
            ]
        },
    )
    ok_client.__enter__.return_value = ok_client
    ok_client.__exit__.return_value = False
    with patch("app.modules.ai.provider.httpx.Client", return_value=ok_client):
        res_ok = provider.analyze(ctx)
    assert res_ok.model == "gemini-gemini-1.5-flash"
    assert res_ok.summary == "Upstream overloaded"

    # Non-200 response -> fallback
    err_client = MagicMock()
    err_client.post.return_value = SimpleNamespace(status_code=429)
    err_client.__enter__.return_value = err_client
    err_client.__exit__.return_value = False
    with patch("app.modules.ai.provider.httpx.Client", return_value=err_client):
        res_429 = provider.analyze(ctx)
    assert res_429.model == "deterministic-rules"

    # 200 with empty candidates -> fallback
    empty_client = MagicMock()
    empty_client.post.return_value = SimpleNamespace(
        status_code=200, json=lambda: {"candidates": []}
    )
    empty_client.__enter__.return_value = empty_client
    empty_client.__exit__.return_value = False
    with patch("app.modules.ai.provider.httpx.Client", return_value=empty_client):
        res_empty = provider.analyze(ctx)
    assert res_empty.model == "deterministic-rules"

    # Exception raised -> fallback
    boom_client = MagicMock()
    boom_client.post.side_effect = RuntimeError("timeout")
    boom_client.__enter__.return_value = boom_client
    boom_client.__exit__.return_value = False
    with patch("app.modules.ai.provider.httpx.Client", return_value=boom_client):
        res_exc = provider.analyze(ctx)
    assert res_exc.model == "deterministic-rules"

    # Factory function
    monkeypatch.setenv("LLM_ENABLED", "true")
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("LLM_API_KEY", "secret-key")
    monkeypatch.setenv("LLM_MODEL", "gemini-2.0-flash")
    get_settings.cache_clear()
    selected = get_ai_provider()
    assert isinstance(selected, GeminiAIProvider)
    assert selected.model == "gemini-2.0-flash"

    monkeypatch.setenv("LLM_ENABLED", "false")
    get_settings.cache_clear()
    assert isinstance(get_ai_provider(), DeterministicRuleAIProvider)


@pytest.mark.asyncio
async def test_ai_service_missing_incident_or_monitor_and_force_regenerate() -> None:
    inc_id = uuid4()
    mon_id = uuid4()
    incident = Incident(
        id=inc_id,
        monitor_id=mon_id,
        status="open",
        opened_at=datetime.now(UTC),
        failure_count=2,
        recovery_count=0,
    )
    monitor = Monitor(id=mon_id, team_id=uuid4(), name="API", url="https://api.example.com")
    existing = AIAnalysis(
        id=uuid4(),
        incident_id=inc_id,
        status="completed",
        summary="Old",
        root_cause="Old cause",
        suggested_actions=[],
        investigation_steps=[],
        prevention_steps=[],
        model="deterministic-rules",
    )

    # 1. Existing returned without force
    db_cached = AsyncMock()
    db_cached.execute.return_value = _scalar_result(existing)
    assert await get_or_generate_ai_analysis(db_cached, inc_id, force=False) is existing

    # 2. Missing incident returns None
    db_no_inc = AsyncMock()
    db_no_inc.execute.return_value = _scalar_result(None)
    db_no_inc.get.return_value = None
    assert await get_or_generate_ai_analysis(db_no_inc, inc_id) is None

    # 3. Missing monitor returns None
    db_no_mon = AsyncMock()
    db_no_mon.execute.return_value = _scalar_result(None)
    db_no_mon.get.side_effect = [incident, None]
    assert await get_or_generate_ai_analysis(db_no_mon, inc_id) is None

    # 4. Existing + force=True updates in place (with last_res present)
    last_res = HealthCheckResult(
        id=uuid4(),
        monitor_id=mon_id,
        checked_at=datetime.now(UTC),
        status="failing",
        http_status_code=503,
        response_time_ms=400,
        error_message="503",
        timeout=False,
        connection_error=False,
        ssl_error=False,
    )
    db_force = AsyncMock()
    db_force.execute.side_effect = [_scalar_result(existing), _scalar_result(last_res)]
    db_force.get.side_effect = [incident, monitor]
    updated = await get_or_generate_ai_analysis(db_force, inc_id, force=True)
    assert updated is existing
    assert "503" in updated.summary
    db_force.commit.assert_awaited_once()
    db_force.refresh.assert_awaited_once_with(existing)

    # 5. New analysis created when existing is None
    db_new = AsyncMock()
    db_new.add = MagicMock()
    db_new.execute.side_effect = [_scalar_result(None), _scalar_result(None)]
    db_new.get.side_effect = [incident, monitor]
    created = await get_or_generate_ai_analysis(db_new, inc_id)
    assert created is not None
    assert created.incident_id == inc_id
    db_new.add.assert_called_once()
    db_new.commit.assert_awaited_once()


def test_sync_generate_ai_analysis_branches() -> None:
    inc_id = uuid4()
    mon_id = uuid4()
    existing = AIAnalysis(
        id=uuid4(),
        incident_id=inc_id,
        status="completed",
        summary="Cached",
        root_cause="Cause",
        suggested_actions=[],
        investigation_steps=[],
        prevention_steps=[],
        model="deterministic-rules",
    )

    sess_cached = MagicMock()
    sess_cached.execute.return_value = _scalar_result(existing)
    assert sync_generate_ai_analysis(sess_cached, inc_id) is existing

    sess_no_inc = MagicMock()
    sess_no_inc.execute.return_value = _scalar_result(None)
    sess_no_inc.get.return_value = None
    assert sync_generate_ai_analysis(sess_no_inc, inc_id) is None

    incident = Incident(
        id=inc_id,
        monitor_id=mon_id,
        status="open",
        opened_at=datetime.now(UTC),
        failure_count=1,
        recovery_count=0,
    )
    sess_no_mon = MagicMock()
    sess_no_mon.execute.return_value = _scalar_result(None)
    sess_no_mon.get.side_effect = [incident, None]
    assert sync_generate_ai_analysis(sess_no_mon, inc_id) is None


@pytest.mark.asyncio
async def test_ai_router_endpoints() -> None:
    inc_id = uuid4()
    team = Team(id=uuid4(), name="Ops")
    ctx = TeamContext(user=SimpleNamespace(id=uuid4()), team=team, role=TeamRole.admin)  # type: ignore[arg-type]
    analysis = SimpleNamespace(id=uuid4(), incident_id=inc_id, status="completed")

    # GET 404 when incident missing
    db_missing = AsyncMock()
    db_missing.execute.return_value = _scalar_result(None)
    with pytest.raises(HTTPException) as exc_get_404:
        await ai_router.get_incident_ai_analysis(inc_id, ctx, db_missing)
    assert exc_get_404.value.status_code == 404

    # GET 404 when service returns None
    db_found = AsyncMock()
    db_found.execute.return_value = _scalar_result(SimpleNamespace(id=inc_id))
    with patch(
        "app.modules.ai.router.service.get_or_generate_ai_analysis",
        AsyncMock(return_value=None),
    ):
        with pytest.raises(HTTPException) as exc_get_none:
            await ai_router.get_incident_ai_analysis(inc_id, ctx, db_found)
        assert exc_get_none.value.status_code == 404

    # GET 200
    with patch(
        "app.modules.ai.router.service.get_or_generate_ai_analysis",
        AsyncMock(return_value=analysis),
    ) as mock_get:
        res_get = await ai_router.get_incident_ai_analysis(inc_id, ctx, db_found)
        assert res_get is analysis
        mock_get.assert_awaited_once_with(db_found, inc_id, force=False)

    # POST 404 when incident missing
    with pytest.raises(HTTPException) as exc_post_404:
        await ai_router.trigger_incident_ai_analysis(inc_id, ctx, db_missing)
    assert exc_post_404.value.status_code == 404

    # POST 404 when service returns None
    with patch(
        "app.modules.ai.router.service.get_or_generate_ai_analysis",
        AsyncMock(return_value=None),
    ):
        with pytest.raises(HTTPException) as exc_post_none:
            await ai_router.trigger_incident_ai_analysis(inc_id, ctx, db_found)
        assert exc_post_none.value.status_code == 404

    # POST 200
    with patch(
        "app.modules.ai.router.service.get_or_generate_ai_analysis",
        AsyncMock(return_value=analysis),
    ) as mock_post:
        res_post = await ai_router.trigger_incident_ai_analysis(inc_id, ctx, db_found)
        assert res_post is analysis
        mock_post.assert_awaited_once_with(db_found, inc_id, force=True)
