# Mutation Testing Report

## Summary

Mutation testing was performed on the backend Python core business, security, scheduling, and state-machine modules using the AST-based mutation runner in `scripts/mutation_test.py`. Across **16 core modules** (**588 single-point mutants**), targeted unit test improvements increased the overall mutation score from **73.0%** (429/588 killed or timed out) to **94.0%** (553/588 killed or timed out), eliminating **124 surviving mutants** and raising unit test coverage from **91%** (530 tests) to **91.83%** (552 tests).

Frontend mutation testing (Stryker / Vitest) could not be executed in this environment because `node` / `npm` is not installed on the Windows host or in WSL; a static test-gap review for the frontend utility modules is documented below.

---

## Tooling & Methodology

Because `mutmut` requires POSIX `fork()` / `fcntl` / `resource` APIs unavailable on native Windows, `scripts/mutation_test.py` implements an isolated, cross-platform Python `ast` mutation runner:

- Copies `backend/app`, `backend/tests`, and config into isolated temporary worker directories (never mutating the working tree in place).
- Applies single-point AST mutations across executable code (skipping docstrings, type annotations, `logger.*` / `print` calls, raise strings, and `__main__` guards):
  - `CompareOp` (`<` ↔ `<=`/`>=`, `>` ↔ `>=`/`<=`, `==` ↔ `!=`, `is` ↔ `is not`, `in` ↔ `not in`)
  - `BoolOp` (`and` ↔ `or`)
  - `BinOp` / `AugAssign` (`+` ↔ `-`, `*` → `//`, `/` → `*`, `//` → `/`, `%` → `//`, `+=` ↔ `-=`)
  - `UnaryOp` (`-x` → `+x`)
  - `NegateIf` (`if cond:` → `if not (cond):`)
  - `BoolConst` (`True` ↔ `False`) and `IntConst` (`0` → `1`, `1` → `0`, `n` → `n + 1`)
  - `ReturnNone` (`return <expr>` → `return None`)
- Runs each mutant in parallel subprocesses against the module's mapped unit test files with `-x` (fail-fast) and a 20s timeout.

Run command from repository root:

```powershell
.\backend\.venv\Scripts\python.exe scripts\mutation_test.py --workers 8
```

---

## Backend Results (Before vs. After)

| Module | Mutants | Before Killed/TO | Before Score | After Killed/TO | After Score | Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `app/modules/monitors/backoff.py` | 25 | 19 | 76.0% | 24 | 96.0% | +20.0% |
| `app/modules/monitors/scheduler.py` | 31 | 23 | 74.2% | 27 | 87.1% | +12.9% |
| `app/modules/monitors/checker.py` | 107 | 76 | 71.0% | 97 | 90.7% | +19.7% |
| `app/modules/incidents/service.py` | 109 | 71 | 65.1% | 100 | 91.7% | +26.6% |
| `app/modules/alerts/dispatcher.py` | 16 | 16 | 100.0% | 16 | 100.0% | 0.0% |
| `app/modules/alerts/senders.py` | 14 | 14 | 100.0% | 14 | 100.0% | 0.0% |
| `app/core/crypto.py` | 35 | 31 | 88.6% | 32 | 91.4% | +2.8% |
| `app/auth/tokens.py` | 17 | 17 | 100.0% | 17 | 100.0% | 0.0% |
| `app/auth/password.py` | 5 | 3 | 60.0% | 5 | 100.0% | +40.0% |
| `app/modules/importer/ssrf.py` | 50 | 23 | 46.0% | 49 | 98.0% | +52.0% |
| `app/modules/results/recorder.py` | 14 | 14 | 100.0% | 14 | 100.0% | 0.0% |
| `app/modules/results/service.py` | 46 | 32 | 69.6% | 44 | 95.7% | +26.1% |
| `app/workers/failure.py` | 32 | 26 | 81.2% | 30 | 93.8% | +12.6% |
| `app/modules/team/service.py` | 31 | 27 | 87.1% | 28 | 90.3% | +3.2% |
| `app/modules/channels/service.py` | 22 | 14 | 63.6% | 22 | 100.0% | +36.4% |
| `app/modules/ai/service.py` | 34 | 23 | 67.6% | 34 | 100.0% | +32.4% |
| **TOTAL** | **588** | **429** | **73.0%** | **553** | **94.0%** | **+21.0%** |

---

## Follow-up Pass (Post-PR #87 & PR #94)

After PR #86 was merged, PR #87 (Gmail API email transport & channel-type filtering) and PR #94 (password recovery & `password_version` session invalidation) modified four previously tested modules and added/updated `app/services/email_sender.py` and `app/auth/dependencies.py`. Those two modules were added to `scripts/mutation_test.py` and all six affected modules were evaluated (**107 mutants**):

| Module | Mutants | Before Killed | Before Score | After Killed | After Score | Delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `app/auth/tokens.py` | 22 | 21 | 95.5% | 22 | 100.0% | +4.5% |
| `app/auth/dependencies.py` | 12 | 4 | 33.3% | 12 | 100.0% | +66.7% |
| `app/modules/alerts/dispatcher.py` | 13 | 13 | 100.0% | 13 | 100.0% | 0.0% |
| `app/modules/alerts/senders.py` | 14 | 14 | 100.0% | 14 | 100.0% | 0.0% |
| `app/modules/channels/service.py` | 22 | 22 | 100.0% | 22 | 100.0% | 0.0% |
| `app/services/email_sender.py` | 24 | 19 | 79.2% | 24 | 100.0% | +20.8% |
| **TOTAL** | **107** | **93** | **86.9%** | **107** | **100.0%** | **+13.1%** |

### Follow-up Tests Added

- `backend/tests/unit/test_auth_dependencies.py`: Verified `_bearer.auto_error is True`, real SQLite user lookup by `User.id`, matching/omitted `pwdv` (`0`) vs. stale/missing `pwdv` returning `401` (`Session expired`).
- `backend/tests/unit/test_email_sender.py`: Added HTTP `408` and `500` transient error classification cases and pinned `timeout=10` and `allow_redirects=False` on `AuthorizedSession.post`.
- `backend/tests/unit/test_auth_tokens.py`: Pinned `PASSWORD_RESET_MINUTES == 30` and exact `exp - iat == 1800` seconds.

---

## Key Weaknesses Identified and Fixed

1. **SSRF validation (`app/modules/importer/ssrf.py`, 46.0% → 98.0%)**: Added `test_ssrf_edge_cases_and_dns_resolution` in `backend/tests/unit/test_importer_service.py` covering empty/whitespace URLs, malformed IPv6 URLs, missing hostnames, `.local`/`.internal` suffixes, public vs. multicast IP literals, HTTP (80) vs. HTTPS (443) DNS resolution ports, `socket.gaierror` handling for single-label vs. dotted domains, and unexpected socket errors.
2. **Channel queries (`app/modules/channels/service.py`, 63.6% → 100.0%)**: Existing tests mocked `db.execute` and never executed SQL `WHERE` predicates. Added `test_get_and_list_channels_with_real_sqlite_queries` in `backend/tests/unit/test_channel_service.py` verifying cross-team isolation, soft-delete filtering, `monitor_id` filtering, and `scope_team_only`.
3. **AI incident analysis (`app/modules/ai/service.py`, 67.6% → 100.0%)**: Added tests in `backend/tests/unit/test_ai_service.py` and `backend/tests/unit/test_ai_worker_analysis.py` pinning default `False` failure flags when `HealthCheckResult` is absent, `force=True` with no prior analysis, incident-ID scoping, and `ORDER BY checked_at DESC LIMIT 1`.
4. **Incident state machine & conflict recovery (`app/modules/incidents/service.py`, 65.1% → 91.7%)**: Added tests in `backend/tests/unit/test_incidents.py`, `backend/tests/unit/test_incident_reads.py`, and `backend/tests/unit/test_incident_state_machine.py` covering monitor-scoped lookups, `recovery_count` resets, concurrent `IntegrityError` handling, `recovery_threshold` clamping (`max(1, ...)`), and `list_incidents` pagination/clamping (`20` default, `100` max).
5. **Password verification (`app/auth/password.py`, 60.0% → 100.0%)**: Added tests in `backend/tests/unit/test_auth_password.py` verifying malformed/empty bcrypt hashes return `False` (`verify_password`) and pinning the `$2b$12$` cost factor.
6. **Health checker (`app/modules/monitors/checker.py`, 71.0% → 90.7%)**: Added tests in `backend/tests/unit/test_checker.py` verifying `CheckResult` defaults, exact millisecond latency calculations across all 5 outcome branches, port selection (`80` vs. `443`), malformed URLs, gzipped response excerpt skipping, and backoff/incident propagation.
7. **Results pagination, backoff, scheduler, worker tracker, RBAC**: Added boundary and regression tests in `test_results_service.py`, `test_backoff_review.py`, `test_scheduler.py`, `test_workers.py`, `test_team_service.py`, and `test_crypto.py`.

---

## Remaining Surviving Mutants (35 / 588)

Most of the remaining 35 survivors are **equivalent mutants** or SQLite-vs-PostgreSQL concurrency flags:

- **Equivalent / semantic-preserving mutants (21)**:
  - `backoff.py:34` (`<= 0` → `< 0`, since `2**0 == 1`).
  - `crypto.py:103` (3 mutants in `1 + NONCE_SIZE_BYTES + 16`: `AESGCM.decrypt` still rejects short tokens with `InvalidTag`).
  - `incidents/service.py:90,91,144,145` (`recovery_count > 0` → `>= 0` and redundant in-memory `= 0` alongside `update(...).values(recovery_count=0)`).
  - `incidents/service.py:288,292` (`max(1, page)` → `max(0, page)` where SQLite treats negative offset `-1` as `0`, and default `page=1` → `0`).
  - `checker.py:55,59,60` (`repr=False` → `repr=True` on `CheckResult` dataclass fields).
  - `checker.py:137` (`response.encoding or "utf-8"` → `and` when default response encoding is `"utf-8"`).
  - `team/service.py:131` (`scalar() or 0` → `or 1` when `membership` is already confirmed as `admin`, so `admin_count >= 1`).
  - `scheduler.py:52` / `team/service.py:105,112` (row-level locking `.with_for_update(skip_locked=True)` / `populate_existing=True` not exercised in single-connection SQLite unit tests).
  - `failure.py:55,172` (default `retries=0` on `FailedTaskRecord` when constructed directly and `limit=50` when `>= 50` global entries not asserted).
- **Non-equivalent low-risk boundary gaps (14)**:
  - `checker.py:121,140,158,167,184` (`1000` → `1001`: mocked latency deltas like `0.25s` yield `int(250.25) == 250`; testing a `1.0s` delta distinguishes `1000` vs. `1001`).
  - `checker.py:237` (`execution_options(populate_existing=True)` on `check_id` lock path).
  - `scheduler.py:59,62,82` (`current_interval_seconds` vs `0/1` fallback and empty-list info log branch).
  - `incidents/service.py:94,211,313` (`Incident.id == existing_incident.id` when multiple incidents exist in DB, `max(1, recovery_threshold)` vs `0`, `scalar_one() or 0` vs `1` on empty result).
  - `ssrf.py:13` (`is_safe_url("/relative")` called with default `allow_relative=False`).
  - `results/service.py:62` (exact valid boundary `page_size=1` and `page_size=100`).

---

## Frontend Status (Static Review & Blocked Execution)

Frontend mutation testing (e.g., `@stryker-mutator/core` with `@stryker-mutator/vitest-runner`) **could not be executed** because Node.js is not installed in this environment (neither on Windows nor inside WSL).

A static inspection of `frontend/src/lib/*.test.ts` identified these concrete test gaps to address once Node.js 22 (`.nvmrc`) is available:

- `frontend/src/lib/historyWindow.ts` (`historyWindow.test.ts`):
  - `windowError(from, to)` does not test equal timestamps (`span === 0` for `<= 0` vs `< 0`) or the exact 31-day boundary (`span === MAX_CUSTOM_RANGE_DAYS * day` for `>` vs `>=`).
  - `windowParams()` and `historyWindow()` `"1h"`, `"24h"`, `"7d"`, `"custom"` branches have no assertions.
- `frontend/src/lib/incidents.ts` (`incidents.test.ts`):
  - `formatDuration()` does not test `end < start` vs `<=` (`0s`), exact whole-hour (`"2h"`) or whole-day (`"3d"`) formatting without remainder units, or `formatIncidentDuration` invalid-date `"Open"` fallback.
- `frontend/src/lib/latency.ts` (`latency.test.ts`):
  - Does not test even-count median averaging vs odd-count median indexing, negative/non-finite filtering (`v >= 0`), or `formatLatency(null)` / `formatLatency(12.34)`.

Recommended frontend mutation command once Node.js 22 is installed:

```bash
cd frontend
npm ci
npm run test
npx --yes @stryker-mutator/core run
```
