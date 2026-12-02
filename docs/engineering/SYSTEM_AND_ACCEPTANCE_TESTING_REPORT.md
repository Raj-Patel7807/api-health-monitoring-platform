# System Testing & Acceptance Testing Report

**Project:** Distributed API Health & Incident Monitoring Platform  
**Branch Tested:** `prince/notification-channels` (commit `01f7f51`)  
**Test Date:** 2026-12-02  
**Test Environment:** Windows 11, Python 3.12.15 (`uv`), Node.js v26.13.0, Playwright Chromium v1243, SQLite/aiosqlite (in-memory & file-backed live servers)

---

## 1. Executive Summary

System testing and user acceptance testing (UAT) were executed against the current codebase across four layers:
1. **Automated Static & Unit Verification** (Backend `ruff`, `mypy`, `pytest`; Frontend `prettier`, `eslint`, `tsc`, `vitest`, `vite build`).
2. **Route & Component Integration / E2E Suites** (Backend FastAPI + async SQLite integration suite; Frontend Playwright E2E suite).
3. **Live System Testing** (Running FastAPI `uvicorn` server on localhost exercising auth, CRUD, RBAC, multi-tenancy, SSRF protections, AES-256-GCM encryption, scheduler, backoff, and threshold-based incident state transitions).
4. **Live Full-Stack Browser UAT** (Playwright driving Chromium against the live `vite preview` build connected directly to the live FastAPI backend with **no API mocks**).

**Overall Verdict — CONDITIONAL PASS for Implemented Scope (Sprints 1–3 Core), NOT READY for Full MVP Release.**  
All implemented authentication, monitor management, notification channel CRUD, SSRF protection, AES-256-GCM crypto, scheduler/backoff, and threshold-incident opening behaviors passed functional and security tests. However, **4 defects** (including 1 visual modal bug on `<ConfirmDialog>` and 1 API error-envelope mismatch) were identified, **PostgreSQL/Docker live-stack tests could not run** because Docker Desktop is stopped in this environment, and **Sprint 3/4 features** (result persistence/APIs, incident resolution/notification dispatch, live `/dashboard`, and `/team/members`) remain incomplete.

### Summary Scorecard

| Test Layer | Executed | Passed | Failed | Partial / Info / Blocked |
| --- | ---: | ---: | ---: | ---: |
| Backend Static Analysis (`ruff`, `mypy`) | 3 | 3 | 0 | 0 |
| Backend Unit Tests (`tests/unit`) | 243 | 243 | 0 | 0 (88.56% cov) |
| Backend SQLite Integration Tests | 22 | 22 | 0 | 0 |
| Backend PostgreSQL / Docker Integration | 2 suites + Compose boot | 0 | 0 | **Blocked** (Docker daemon down) |
| Frontend Static & Build (`prettier`, `eslint`, `tsc`, `build`) | 4 | 4 | 0 | 0 |
| Frontend Component Tests (`vitest`) | 70 | 70 | 0 | 0 |
| Frontend Playwright E2E (`npm run test:e2e`) | 2 | 2 | 0 | 0 |
| Live System Tests (`ST-01` – `ST-10`) | 10 | 9 | 0 | 1 Info (`ST-07` unbuilt routes) |
| Live Full-Stack Browser UAT (`UAT-01` – `UAT-06`) | 6 | 5 | 0 | 1 Partial (`UAT-06` placeholder dashboard) |

---

## 2. Test Environment & Scope Constraints

- **Executed Successfully:**
  - `backend/`: `uv run ruff format --check .`, `uv run ruff check .`, `uv run mypy app`, `uv run pytest tests/unit --cov=app --cov-fail-under=80`, `uv run pytest tests/integration/test_auth_routes.py tests/integration/test_monitor_routes.py tests/integration/test_channel_routes.py -v`.
  - `frontend/`: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run test:e2e`.
  - Infrastructure Config: `docker compose -f docker-compose.yml config -q` (exit code `0`).
  - Live System & Browser UAT: Live FastAPI (`uvicorn`) + live `vite preview` with file-backed SQLite database.
- **Environment Constraints / Not Executed:**
  - **Docker Compose Full Stack (`docker compose up --build`)**: Docker Desktop Linux engine pipe (`//./pipe/dockerDesktopLinuxEngine`) was not running.
  - **PostgreSQL-Specific Integration Tests (`test_incidents_integration.py`, `test_migration_contract.py`)**: Require PostgreSQL (`pgvector/pgvector:pg16`) and Redis (`redis:7-alpine`). Local `postgresql-x64-18` rejected default `postgres:postgres` credentials (`FATAL: password authentication failed`). Therefore, PostgreSQL partial unique index concurrency (`ux_incident_one_open_per_monitor`), `pgvector`, partitioned tables (`health_check_results`), and live Celery worker/Beat process execution over Redis were **not verified in a live container stack**.

---

## 3. Baseline CI & Automated Test Results

### 3.1 Backend Verification

| Check | Command | Outcome | Key Metrics |
| --- | --- | --- | --- |
| Code Formatting | `uv run ruff format --check .` | **PASS** | 70 files formatted |
| Linter | `uv run ruff check .` | **PASS** | 0 errors |
| Static Typing | `uv run mypy app` | **PASS** | 41 source files, strict mode, 0 issues |
| Unit Tests | `uv run pytest tests/unit --cov=app --cov-fail-under=80` | **PASS** | **243 passed** in 7.86s; **88.56%** coverage |
| Route Integration | `uv run pytest tests/integration/test_{auth,monitor,channel}_routes.py -v` | **PASS** | **22 passed** in 6.12s |

### 3.2 Frontend Verification

| Check | Command | Outcome | Key Metrics |
| --- | --- | --- | --- |
| Formatting | `npm run format:check` | **PASS** | Prettier clean |
| Linter | `npm run lint` | **PASS** | ESLint 0 errors |
| Type Check | `npm run typecheck` | **PASS** | `tsc -b` 0 errors |
| Component Tests | `npm run test` | **PASS** | **7 files, 70 tests passed** in 3.93s |
| Production Build | `npm run build` | **PASS** | 122 modules built in 860ms (`336.60 kB` JS) |
| Playwright E2E (mocked) | `npm run test:e2e` | **PASS** | **2 passed** in 5.2s (`home.spec.ts`, `monitor-flow.spec.ts`) |

---

## 4. System Testing Results (`ST-01` – `ST-10`)

System tests ran against a live FastAPI server (`uvicorn`) with real JWT signing, CORS middleware, SQLAlchemy persistence, and backend domain modules.

| Test ID | Test Case & Scope | Requirements | Status | Observed Evidence |
| --- | --- | --- | --- | --- |
| **ST-01** | API Liveness, OpenAPI Docs, Request-ID & CORS | `US-21` | **PASS** | `GET /health` → `200 {"status": "ok"}`, `X-Request-ID` header present, `Access-Control-Allow-Origin: http://localhost:5173`, `GET /docs` → `200`. |
| **ST-02** | Auth Signup, Login, Token Isolation & Refresh | `US-01`, `FR11` | **PASS** | Signup → `201`; duplicate email → `409`; short password → `422`; login → `200`; wrong password & unknown email return identical `401` (`"Invalid email or password."`); refresh token rejected on `/auth/me` (`401`); access token rejected on `/auth/refresh` (`401`); valid refresh → `200`. |
| **ST-03** | Monitor Registration, Validation, Read & Update | `US-02`, `FR1` | **PASS** | `POST /api/v1/monitors` → `201`; invalid `ftp://` URL → `422`; `check_interval_seconds=5` → `422`; paginated `GET` (`total=1`) → `200`; `GET /{id}` → `200`; `PATCH /{id}` → `200`. |
| **ST-04** | Notification Channels CRUD, Secret Masking & SSRF | `US-03`, `FR7`, `FR13`, `US-17` | **PASS** | Created `slack`, `discord`, `email`, `webhook` (`201`). Rejected `https://127.0.0.1/hook`, `https://169.254.169.254/...`, and `http://...` (`422`). `?scope=team` (`3`) and `?monitor_id=...` (`1`) filtered accurately. Raw secrets never returned; `secret_display_hint` rotated on secret `PATCH`; soft-delete → `204`. |
| **ST-05** | Multi-Tenant Isolation & RBAC Enforcement | `US-19`, `FR17`, `NFR6` | **PASS** | Team B receives `404` on Team A monitors/channels. `read_only` receives `200` on `GET /monitors`, `403` on monitor mutations and all `/notification-channels` routes. `operator` receives `200`/`201` on monitors & channels. |
| **ST-06** | Monitor Soft-Delete Lifecycle | `US-02` | **PASS** | `DELETE /api/v1/monitors/{id}` → `204`; subsequent `GET` → `404`. |
| **ST-07** | Planned Sprint 3/4 API Endpoints Readiness | `US-08`, `US-10`, `US-13`, `US-19` | **INFO** | `/api/v1/dashboard`, `/api/v1/incidents`, `/api/v1/team/members`, `/api/v1/monitors/{id}/results` all return `404` (unimplemented). |
| **ST-08** | AES-256-GCM Crypto, Bcrypt & Outbound SSRF Guard | `US-17`, `NFR5` | **PASS** | `encrypt()`/`decrypt()` round-trip succeeded; AAD tampering raised `DecryptionError`; DB password stored as `$2b$` bcrypt hash; `_is_public_target()` blocked `localhost`, `127.0.0.1`, `10.0.0.5`, `169.254.169.254`, `ftp://`, and embedded credentials, while allowing `https://8.8.8.8/`. |
| **ST-09** | Background Pipeline: Schedule → Backoff → Incident → Recovery | `US-05`, `US-09`, `US-16`, `FR2`, `FR5`, `DR4`, `DR5` | **PASS** | `find_and_schedule_due_monitors` dispatched due monitor. Failure 1 & 2 set `consecutive_failures=1,2`, doubled `current_interval_seconds` (`60→120→240`), set `backoff_until`, opened `0` incidents. Failure 3 (`threshold=3`) opened `1` incident (`status='open'`). Failure 4 incremented `failure_count=4` on same incident. Recovery check reset `consecutive_failures=0`, restored `current_interval_seconds=60`, cleared `backoff_until`. |
| **ST-10** | Failure Mode Classification | `US-06`, `FR3` | **PASS** | `execute_http_check` accurately flagged `ReadTimeout` (`timeout=True`), `ConnectError` (`connection_error=True`), and `ssl.SSLError` (`ssl_error=True`). |

---

## 5. User Acceptance Testing (UAT) Results (`UAT-01` – `UAT-06`)

UAT was executed in headless Chromium against the live production build (`vite preview` on `http://localhost:5173`) communicating with the live FastAPI backend (`http://localhost:8000`) with zero network mocking.

| UAT ID | User Story / AC | Scenario | Status | Duration | Notes |
| --- | --- | --- | --- | ---: | --- |
| **UAT-01** | `US-21`, `NFR9`, `AC-13.6` | Home Page & Live Backend `/health` Widget | **PASS** | 1,767 ms | Loaded under 3s target; live `Backend API ok` indicator rendered. |
| **UAT-02** | `US-01`, `AC-01.1–01.6` | User Signup & Redirect to `/monitors` | **PASS** | 882 ms | `POST /api/v1/auth/signup` → `201`; tokens stored; immediate redirect to `/monitors`. |
| **UAT-03** | `US-02`, `AC-02.1–02.6` | Create, Reload-Persist, View Detail & Edit Monitor | **PASS** | 1,624 ms | Created `"Checkout Gateway"` (`201`), verified across reload, inspected `Healthy` & `0` failures on detail page, edited to `"Checkout Gateway Prod"` (`200`), persisted on reload. |
| **UAT-04** | `US-03`, `AC-03.1–03.6` | Create Channel, Secret Masking, Toggle & Soft-Delete | **PASS** | 2,293 ms | Created Slack channel (`201`); raw secret `"UATSECRET77"` absent from DOM; masked hint `hooks.slack.com/…/77` shown; toggle persisted (`true→false`); soft-delete (`204`) returned to empty state. |
| **UAT-05** | `US-02` | Delete Monitor via Detail Page Confirmation | **PASS** | 781 ms | Confirmed deletion dialog → `DELETE` `204` → redirected to `/monitors` showing `"No monitors yet"`. |
| **UAT-06** | `US-01`, `US-13` | Logout, Invalid/Valid Login & Dashboard Check | **PARTIAL** | 1,087 ms | Logout → `/login`, wrong password alert `"Invalid email or password."`, valid login → `200` → `/dashboard`. **Gap:** `/dashboard` renders placeholder `"You are logged in."` instead of `US-13` operational view. |

**Browser Runtime Diagnostics:** `0` uncaught `pageerror` exceptions, `0` HTTP 5xx responses, and only `1` expected `401` console resource message from the intentional wrong-password test in `UAT-06`.

---

## 6. Non-Functional & Performance Benchmarks

| NFR ID | Target Requirement | Measured / Verified Result | Status |
| --- | --- | --- | --- |
| **NFR1** | Detect failure within 2 min (95/100) | Verified logic: default interval `60s` + threshold `3` = `180s` (requires `check_interval_seconds <= 40` for `< 2m` detection with threshold 3). | **Conditional** |
| **NFR5** | AES-256 at rest, TLS 1.3 in transit | AES-256-GCM module (`crypto.py`) verified; bcrypt passwords verified. TLS 1.3 depends on reverse-proxy deployment; `channels/service.py` discards raw secret instead of encrypting into `secret_ciphertext` yet. | **Partial** |
| **NFR6** | Security & compliance baseline | SSRF guards (`_is_private_host`, `_is_public_target`), RBAC, tenant isolation, and secret masking verified. | **PASS** |
| **NFR9** | Onboarding < 5 min; Dashboard < 3s | Signup API `227.3 ms`; Login API `185.6 ms`; Home page load `1,767 ms`; Monitor create `10.5 ms`; Monitor list `6.0 ms`; Channel create `6.9 ms`. All well under 3s. | **PASS** |
| **NFR11** | Rate-limited, respectful outbound checks | `APIMonitor/1.0` `User-Agent`, minimum `10s` interval, and binary exponential backoff (`60→120→240…`, cap `86400s`) verified. | **PASS** |
| **NFR16–18** | Agile/SCRUM, GitHub traceability, Slack | Verified via `SPRINTS.md`, `DECISIONS.md` (`D-001`–`D-016`), `USER_STORIES.md`, and Conventional Commit Git history across team members. | **PASS** |

---

## 7. Defects & Gaps Identified

### Confirmed Defects

| Defect ID | Severity | Component | Description & Impact |
| --- | --- | --- | --- |
| **DEF-04** | **High** | `frontend/src/app/components/ConfirmDialog.css` (`L12`) | `.confirm-dialog { display: flex; }` unconditionally overrides the browser's `dialog:not([open]) { display: none; }` rule. As observed during live UAT on Monitors, Monitor Detail, and Notification Channels pages, the `"Delete monitor?"` / `"Delete channel?"` modal panel renders visibly behind page cards even when `open={false}`. **Fix:** Move `display: flex;` under `.confirm-dialog[open]` or return `null` when `!open`. |
| **DEF-01** | **Medium** | `backend/app/main.py` (`L35–46`) vs `frontend/src/lib/channelsApi.ts` (`L44–70`) | `main.py` overrides `RequestValidationError` to return `{"error": {"code": "VALIDATION_ERROR", ...}}`, contradicting `docs/design/API.md` (`{"detail": ...}`). Unlike `monitorsApi.ts`, `channelsApi.ts` only parses `detail`, so live `422` validation errors on channel forms fail to populate `fieldErrors` and fall back to `"Request failed."`. |
| **DEF-02** | **Medium** | `backend/app/auth/router.py` (`L171–176`) & `frontend/src/app/hooks/useCurrentRole.ts` | `GET /api/v1/auth/me` does not include the `team: { id, name, role }` payload proposed in `API.md`. `useCurrentRole()` is hardcoded to `"admin"`, so `read_only` users still see edit/create/delete UI controls (though backend RBAC rejects requests with `403`). |
| **DEF-03** | **Low** | `backend/app/modules/monitors/router.py` (`L128`) | `DELETE /api/v1/monitors/{id}` uses `require_monitor_write` (`admin` + `operator`), whereas `docs/design/API.md` (`L165`) specifies `Role: admin` only. |

---

## 8. Acceptance Traceability Matrix (All 24 Active User Stories)

> Note: `US-23` / `NFR13` was formally removed per Architecture Decision `D-014` (`docs/planning/DECISIONS.md`).

| Story ID | Title | Priority (`MoSCoW`) | Sprint Scope (`SPRINTS.md`) | Acceptance Status | Verification Basis & Gaps |
| --- | --- | --- | --- | --- | --- |
| **US-01** | User Account Onboarding | Must Have | Sprint 2 | **ACCEPTED** | `ST-02`, `UAT-02`, `UAT-06`, 10 integration tests |
| **US-02** | Register and Configure an API Endpoint | Must Have | Sprint 2 | **ACCEPTED** | `ST-03`, `ST-06`, `UAT-03`, `UAT-05`, `DEF-04` visual note |
| **US-03** | Configure Notification Details | Must Have | Sprint 3 | **ACCEPTED (with DEF-01)** | `ST-04`, `UAT-04`, 7 integration tests; secret vault encryption deferred |
| **US-05** | Schedule Continuous Background Health Checks | Must Have | Sprint 2 | **PARTIAL** | `ST-09` scheduler logic passed; live Celery Beat/Worker over Redis not run |
| **US-06** | Detect API Health Failures | Must Have | Sprint 2 | **ACCEPTED** | `ST-10`, `test_checker.py` |
| **US-08** | Record Health-Check Results and Response Time | Must Have | Sprint 3 | **NOT ACCEPTED (Incomplete)** | `CheckResult` & DB schema exist; result persistence & `GET /monitors/{id}/results` missing |
| **US-09** | Create an Incident Only After Confirmed Failure | Must Have | Sprint 3 | **PARTIAL** | `ST-09` backend threshold service passed; PG concurrency integration test blocked |
| **US-10** | Manage Incident State and Avoid Duplicate Alerts | Must Have | Sprint 3 | **NOT ACCEPTED (Incomplete)** | Unique open-incident index exists; recovery resolution & `/incidents` APIs missing |
| **US-11** | Send Incident Alerts Through Configured Channels | Must Have | Sprint 3 | **NOT ACCEPTED (Incomplete)** | `dispatch_notification` Celery task is a stub; no Slack/Discord/Email/Webhook sender |
| **US-13** | View Overall API Health Dashboard | Must Have | Sprint 4 | **NOT ACCEPTED (Incomplete)** | `UAT-06`: `/dashboard` is a placeholder; `GET /dashboard` returns `404` |
| **US-16** | Respect Target API Rate Limits and Use Backoff | Must Have | Sprint 2 | **ACCEPTED** | `ST-09`, `test_backoff.py`, `test_backoff_review.py` |
| **US-17** | Protect Stored Monitoring and Configuration Data | Must Have | Sprint 1 | **PARTIAL** | `ST-08` AES-256-GCM, bcrypt, SSRF passed; channel vault persistence pending |
| **US-19** | Securely Manage Team Access Through RBAC | Must Have | Sprint 4 | **PARTIAL** | `ST-05` backend RBAC passed; `/team/members` endpoints (`404`) & `DEF-02`/`DEF-03` pending |
| **US-21** | Deploy and Maintain Within Hosting Constraints | Must Have | Sprint 1 | **PARTIAL** | `docker-compose.yml` validated (`exit 0`); live Compose boot blocked by stopped daemon |
| **US-25** | Agile Delivery, GitHub & Requirement Decisions | Must Have | Continuous | **ACCEPTED** | `USER_STORIES.md`, `SPRINTS.md`, `DECISIONS.md`, Git history |
| **US-04** | Configure Endpoint Maintenance Window | Should Have | Deferred | **DEFERRED** | Out of 8-week MVP scope (`SPRINTS.md` §5) |
| **US-07** | Validate Response Body & JSONPath Content | Should Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |
| **US-12** | Retry Failed Notification Delivery | Should Have | Deferred | **DEFERRED** | Celery task stub only; out of 8-week MVP scope |
| **US-14** | View Uptime and Historical Performance | Should Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |
| **US-18** | Maintain Tamper-Proof Operational Audit Logs | Should Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |
| **US-22** | Scale Monitoring Resources as Usage Grows | Should Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |
| **US-24** | Preserve Long-Term Data Through Rollups | Should Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |
| **US-15** | Generate Monthly Uptime Reports | Could Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |
| **US-20** | Monitor APIs From Multiple Geographic Regions | Could Have | Deferred | **DEFERRED** | Out of 8-week MVP scope |

---

## 9. Recommendations Before Release

1. **Fix `ConfirmDialog.css` (`DEF-04`) immediately:** Scope `display: flex;` to `.confirm-dialog[open]` (or render `null` when `!open`) so closed confirmation dialogs do not bleed through behind tables and detail cards.
2. **Align 422 Validation Error Shape (`DEF-01`):** Either remove the custom `RequestValidationError` handler in `backend/app/main.py` to match `API.md` (`{"detail": ...}`) or add `error.details` parsing to `frontend/src/lib/channelsApi.ts`.
3. **Complete Remaining Sprint 3 & Sprint 4 Must-Have Deliverables:**
   - Persist `health_check_results` and expose `GET /monitors/{id}/results` (`US-08`).
   - Implement incident resolution, alert delivery recording, and real Slack/Discord/Email/Webhook dispatch (`US-10`, `US-11`).
   - Implement `GET /dashboard`, `GET /incidents`, `/team/members`, and extend `GET /auth/me` with `team.role` so `useCurrentRole()` works without stubbing (`US-13`, `US-19`, `DEF-02`).
   - Restrict `DELETE /monitors/{id}` to `admin` if enforcing the `API.md` RBAC matrix (`DEF-03`).
4. **Run Containerized CI Verification:** Start Docker Desktop and execute `docker compose up -d --build --wait` plus `uv run alembic upgrade head` and `uv run pytest tests/integration -v` against PostgreSQL 16 + Redis 7 to verify `test_incidents_integration.py` and `test_migration_contract.py`.
