"""Unit tests closing coverage gaps in app.modules.importer and app.modules.incidents."""

import builtins
import socket
from datetime import UTC, datetime
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi import HTTPException, UploadFile
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.db.base import Base
from app.db.models import Team, TeamRole, User
from app.modules.importer import parser as importer_parser
from app.modules.importer import router as importer_router
from app.modules.importer.schemas import CandidateMonitor, ImportCommitRequest
from app.modules.importer.service import commit_import_service
from app.modules.importer.ssrf import is_safe_url
from app.modules.incidents import hooks as incident_hooks
from app.modules.incidents.models import (
    Incident,
    register_incident_opened_hook,
    unregister_incident_opened_hook,
)
from app.modules.incidents.service import process_monitor_failure
from app.modules.monitors.dependencies import TeamContext
from app.modules.monitors.models import Monitor
from app.modules.monitors.schemas import HttpMethod


def test_importer_parser_openapi_and_markdown_branches() -> None:
    # 1. Invalid JSON and JSON dict without "paths" fall back to markdown
    assert importer_parser.parse_api_documentation("{invalid", "spec.json") == []
    assert importer_parser.parse_api_documentation('{"openapi": "3.0.0"}', "spec.json") == []

    # 2. YAML valid OpenAPI dict, YAML dict without paths, and invalid YAML
    yaml_spec = """
openapi: 3.0.0
servers:
  - not-a-dict
paths:
  /invalid-methods: "not-a-dict"
  /items:
    parameters: []
    get:
      summary: List items
      responses:
        "404":
          description: Missing
        "201":
          description: Created
"""
    items = importer_parser.parse_api_documentation(yaml_spec, "spec.yaml")
    assert len(items) == 1
    assert items[0].expected_status_code == 201
    assert importer_parser.parse_api_documentation("openapi: 3.0.0\n", "spec.yml") == []
    assert importer_parser.parse_api_documentation("a: [unclosed", "spec.yml") == []

    # 3. OpenAPI responses non-dict or non-2xx only
    spec_non_dict_resp = {
        "paths": {
            "/raw": {
                "get": {
                    "responses": "not-a-dict",
                },
                "post": {
                    "responses": {"500": {"description": "err"}},
                },
            }
        }
    }
    res_resp = importer_parser._parse_openapi_dict(spec_non_dict_resp, "https://api.example.com")
    assert len(res_resp) == 2
    assert all(r.expected_status_code == 200 for r in res_resp)

    # 4. Markdown: duplicate headers, heading break, code fence, out-of-range status, table skips
    md = """
### `GET /health`
```bash
curl /health
```
Status: 999
### `POST /next`
Created item
### `GET /health`
Duplicate header skipped

| Method | Path | Status |
| --- | --- | --- |
| GET | no_slash_path | 200 |
| GET | /health | 200 |
| POST | /created | 201 |
"""
    md_items = importer_parser.parse_api_documentation(md, "api.md", "https://api.example.com")
    urls = [(m.method, m.url, m.expected_status_code) for m in md_items]
    assert (HttpMethod.GET, "https://api.example.com/health", 200) in urls
    assert (HttpMethod.POST, "https://api.example.com/next", 201) in urls
    assert (HttpMethod.POST, "https://api.example.com/created", 201) in urls
    assert len(md_items) == 3

    # Cover defensive except ValueError in status parsing without altering runtime code
    real_int = builtins.int

    def _raising_int(val: object) -> int:
        if val == "503":
            raise ValueError("forced")
        return real_int(val)  # type: ignore[call-overload]

    with patch.dict(importer_parser.__dict__, {"int": _raising_int}):
        err_items = importer_parser._parse_markdown(
            "### `GET /status-err`\nStatus: 503\n",
            "https://api.example.com",
        )
    assert err_items[0].expected_status_code == 200


@pytest.mark.asyncio
async def test_importer_router_and_service_validation() -> None:
    user = User(id=uuid4(), email="admin@example.com", full_name="Admin")
    team = Team(id=uuid4(), name="Ops")
    ctx = TeamContext(user=user, team=team, role=TeamRole.admin)

    # 1. File > 2MB -> 413
    oversized = UploadFile(filename="big.md", file=BytesIO(b"x" * (2 * 1024 * 1024 + 5)))
    with pytest.raises(HTTPException) as exc_413:
        await importer_router.preview_api_documentation_upload(ctx, oversized, None)
    assert exc_413.value.status_code == 413

    # 2. Non-UTF8 -> 400
    bad_utf8 = UploadFile(filename="bad.md", file=BytesIO(b"\xff\xfe\xfd"))
    with pytest.raises(HTTPException) as exc_400:
        await importer_router.preview_api_documentation_upload(ctx, bad_utf8, None)
    assert exc_400.value.status_code == 400

    # 3. Valid preview
    ok_file = UploadFile(filename="api.md", file=BytesIO(b"### `GET /ping`\nStatus: 200\n"))
    preview = await importer_router.preview_api_documentation_upload(
        ctx, ok_file, "https://api.example.com"
    )
    assert preview.total_found == 1

    # 4. Router commit delegates to commit_import_service
    db = AsyncMock()
    db.add = MagicMock()
    commit_req = ImportCommitRequest(
        items=[
            CandidateMonitor(
                name="Ping",
                url="https://api.example.com/ping",
                method=HttpMethod.GET,
            )
        ]
    )
    with patch("app.modules.importer.ssrf.is_safe_url", return_value=(True, None)):
        res = await importer_router.commit_imported_monitors(commit_req, ctx, db)
    assert res.imported_count == 1

    # 5. Service empty items -> 400
    with pytest.raises(HTTPException) as exc_empty:
        await commit_import_service(db, team.id, ImportCommitRequest(items=[]))
    assert exc_empty.value.status_code == 400

    # 6. Service unsafe URL -> 400
    unsafe_req = ImportCommitRequest(
        items=[
            CandidateMonitor(
                name="Bad",
                url="http://127.0.0.1/admin",
                method=HttpMethod.GET,
            )
        ]
    )
    with pytest.raises(HTTPException) as exc_unsafe:
        await commit_import_service(db, team.id, unsafe_req)
    assert exc_unsafe.value.status_code == 400


def test_ssrf_is_safe_url_edge_branches() -> None:
    assert is_safe_url("") == (False, "URL cannot be empty.")

    with patch("app.modules.importer.ssrf.urlparse", side_effect=ValueError("malformed")):
        assert is_safe_url("http://example.com") == (False, "Malformed URL format.")

    assert is_safe_url("https://") == (False, "URL is missing a valid hostname.")

    ok_ip, err_ip = is_safe_url("https://8.8.8.8/ping")
    assert ok_ip is True and err_ip is None

    with patch(
        "app.modules.importer.ssrf.socket.getaddrinfo",
        return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.1.50", 443))],
    ):
        safe, msg = is_safe_url("https://rebind.example.com/hook")
        assert safe is False
        assert msg is not None and "private/internal IP" in msg

    with patch(
        "app.modules.importer.ssrf.socket.getaddrinfo",
        side_effect=socket.gaierror("nxdomain"),
    ):
        safe_single, msg_single = is_safe_url("https://singlelabelhost/hook")
        assert safe_single is False
        assert msg_single is not None and "Cannot resolve hostname" in msg_single

    with patch(
        "app.modules.importer.ssrf.socket.getaddrinfo",
        side_effect=RuntimeError("unexpected dns failure"),
    ):
        safe_err, msg_err = is_safe_url("https://example.com/hook")
        assert safe_err is False
        assert msg_err is not None and "Error validating host" in msg_err


def test_incident_hooks_and_service_conflict_branches() -> None:
    def _dummy_opened(*_args: object) -> None:
        return None

    def _dummy_resolved(_inc_id: object) -> None:
        return None

    # Idempotent register and safe unregister when absent
    register_incident_opened_hook(_dummy_opened)
    register_incident_opened_hook(_dummy_opened)
    unregister_incident_opened_hook(_dummy_opened)
    unregister_incident_opened_hook(_dummy_opened)

    incident_hooks.register_incident_resolved_hook(_dummy_resolved)
    incident_hooks.register_incident_resolved_hook(_dummy_resolved)
    assert _dummy_resolved in incident_hooks.get_incident_resolved_hooks()
    incident_hooks.unregister_incident_resolved_hook(_dummy_resolved)
    incident_hooks.unregister_incident_resolved_hook(_dummy_resolved)

    # Real sync SQLite session for twice-scheduled resolved hook + failing opened hook
    engine = create_engine("sqlite:///:memory:", echo=False)
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)
    try:

        def _boom_hook(*_args: object) -> None:
            raise RuntimeError("hook boom")

        register_incident_opened_hook(_boom_hook)
        with SessionLocal() as session:
            # Test schedule_incident_resolved_hook twice (covers early return branch at line 54)
            inc1, inc2 = uuid4(), uuid4()
            incident_hooks.schedule_incident_resolved_hook(session, inc1)
            incident_hooks.schedule_incident_resolved_hook(session, inc2)
            assert session.info["resolved_hook_listener_attached"] is True
            session.rollback()
            # Trigger empty commit path too
            session.commit()

            # Test failing opened hook caught by _on_commit (lines 187-188)
            team = Team(id=uuid4(), name="Ops")
            mon = Monitor(id=uuid4(), team_id=team.id, name="API", url="https://api.example.com")
            session.add_all([team, mon])
            session.flush()
            process_monitor_failure(session, mon, consecutive_failures=3)
            session.commit()
    finally:
        incident_hooks.clear_incident_resolved_hooks()
        unregister_incident_opened_hook(_boom_hook)
        engine.dispose()

    # process_monitor_failure with recovery_count > 0 + IntegrityError conflict recovery paths
    mon = Monitor(
        id=uuid4(),
        team_id=uuid4(),
        name="API",
        url="https://api.example.com",
        failure_threshold=3,
    )

    # 1. Existing incident with recovery_count > 0 resets recovery_count
    inc_recovering = Incident(
        id=uuid4(),
        monitor_id=mon.id,
        status="open",
        opened_at=datetime.now(UTC),
        failure_count=3,
        recovery_count=1,
    )
    sess_rec = MagicMock(spec=Session)
    sess_rec.execute.side_effect = [
        SimpleNamespace(scalar_one_or_none=lambda: inc_recovering),
        SimpleNamespace(one=lambda: (4,)),
    ]
    updated = process_monitor_failure(sess_rec, mon, 4)
    assert updated is inc_recovering
    assert inc_recovering.recovery_count == 0
    assert inc_recovering.failure_count == 4

    # 2. IntegrityError savepoint fallback -> conflicted incident variants
    for conflict_rec_count in (2, 0, None):
        nested_cm = MagicMock()
        nested_cm.__enter__.return_value = None
        nested_cm.__exit__.return_value = False
        sess_int = MagicMock(spec=Session)
        sess_int.begin_nested.return_value = nested_cm
        sess_int.flush.side_effect = IntegrityError("dup", {}, Exception("dup"))

        if conflict_rec_count is None:
            sess_int.execute.side_effect = [
                SimpleNamespace(scalar_one_or_none=lambda: None),
                SimpleNamespace(scalar_one_or_none=lambda: None),
            ]
            assert process_monitor_failure(sess_int, mon, 3) is None
        else:
            conflict_inc = Incident(
                id=uuid4(),
                monitor_id=mon.id,
                status="open",
                opened_at=datetime.now(UTC),
                failure_count=3,
                recovery_count=conflict_rec_count,
            )
            sess_int.execute.side_effect = [
                SimpleNamespace(scalar_one_or_none=lambda: None),
                SimpleNamespace(scalar_one_or_none=lambda inc=conflict_inc: inc),
                SimpleNamespace(one=lambda: (4,)),
            ]
            res = process_monitor_failure(sess_int, mon, 3)
            assert res is conflict_inc
            assert conflict_inc.recovery_count == 0
            assert conflict_inc.failure_count == 4
