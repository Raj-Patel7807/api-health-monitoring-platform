# Non-Functional Testing (NFT) Report — PulseWatch

**Course:** IT314 — Software Engineering (Autumn 2026–27)  
**Project:** Distributed API Health & Incident Monitoring Platform (**PulseWatch**)  
**Git Branch:** `sejal/non-functional-testing`  
**Testing Scope Owner:** Non-Functional Testing (NFT)  
**Report Date:** 2026-12-02  

---

## 1. Introduction

This document presents the Non-Functional Testing (NFT) plan, execution methodology, automated test suites, measured results, defect classification, and final evaluation for **PulseWatch**, a distributed API health and incident monitoring platform. All tests were executed on the `sejal/non-functional-testing` branch using safe, local, non-production test environments without modifying existing application features.

---

## 2. Testing Objectives

The primary objectives of Non-Functional Testing for PulseWatch are:
1. **Performance:** Measure API endpoint response times (mean, P50, P95, P99), throughput (req/s), error rates under concurrent load, dashboard scaling with increasing monitor records, and frontend bundle/load performance against project budgets (NFR2, NFR9).
2. **Security:** Verify authentication, JWT lifecycle and type enforcement, role-based access control (RBAC), cross-tenant isolation, input validation redaction, SSRF protection, CORS, rate limiting, anti-enumeration, and secret/environment handling (NFR5, NFR6).
3. **Reliability:** Validate graceful degradation and recovery under Redis, database, Gmail/SMTP, and background worker failures, as well as stability across repeated requests (NFR1, NFR3).
4. **Usability:** Verify login, signup, and authenticated dashboard navigation, clear error/success feedback, responsive layout, and basic keyboard accessibility (NFR9).
5. **Compatibility:** Verify frontend rendering and behavior across available browser engines and multiple viewport dimensions.
6. **Configuration & Deployment Reliability:** Audit environment variable parity, Docker Compose and Dockerfile definitions, worker configuration, health checks, and logging/error handling (NFR12).

---

## 3. Project Overview

PulseWatch is a modular monolith consisting of:
- **Backend API:** FastAPI (`app/main.py`) with async SQLAlchemy 2.x (`app/db/session.py`), JWT authentication (`app/auth/`), and domain modules for monitors, check results, incidents, notification channels, dashboard analytics, team RBAC, Markdown/OpenAPI import with SSRF protection, and optional AI incident assistance.
- **Background Workers:** Celery worker and Beat scheduler (`app/workers/celery_app.py`, `app/workers/tasks.py`, `app/workers/failure.py`) using Redis as broker/backend and PostgreSQL for persistence.
- **Frontend Web App:** React 18 + TypeScript + Vite SPA (`frontend/src/`) served via Nginx in Docker or Vercel in production.

---

## 4. Scope of Non-Functional Testing

### In Scope (Automated & Audited)
- All 6 NFT categories: Performance, Security, Reliability, Usability, Compatibility, and Configuration/Deployment Reliability.
- Dedicated, reproducible NFT suites added to the repository:
  - `backend/tests/nft/conftest.py`
  - `backend/tests/nft/test_nft_performance.py`
  - `backend/tests/nft/test_nft_security.py`
  - `backend/tests/nft/test_nft_reliability.py`
  - `backend/tests/nft/test_nft_config.py`
  - `frontend/e2e/nft-usability-compat.spec.ts`
- Verification against existing backend/frontend quality gates (`ruff`, `mypy`, `prettier`, `eslint`, `tsc`, `bundle-budget.mjs`, and Playwright Chromium E2E).

### Out of Scope / Blocked by Local Environment
- Live multi-container Docker Compose boot and `docker compose config` (`docker` CLI is not installed on the local Windows host).
- Live PostgreSQL (`127.0.0.1:5432`) and Redis (`127.0.0.1:6379`) integration/worker failover execution.
- Playwright Firefox and WebKit browser execution (binaries not installed locally).
- Mobile Lighthouse CI (`@lhci/cli`) execution (configured in `.github/workflows/frontend-ci.yml`).
- System testing, mutation testing, unit test authoring, and design documentation (outside assigned NFT responsibility).

---

## 5. Testing Environment and Tools

| Component | Environment / Tool Version |
| :--- | :--- |
| **Operating System** | Windows (`win32`) |
| **Python Runtime & Manager** | Python `3.12.13` (`.venv` managed by `uv 0.11.19`) |
| **Node.js & npm** | Node.js `v24.16.0`, `npm 11.13.0` |
| **Backend Test & QA Tools** | `pytest 8.4.2`, `pytest-asyncio 0.26.0`, `pytest-cov 6.3.0`, `httpx` (`ASGITransport`), `sqlite+aiosqlite:///:memory:`, `ruff`, `mypy` |
| **Frontend Test & QA Tools** | `vitest 5.1.1`, `@vitest/coverage-v8`, `playwright 1.49.1` (Chromium), `vite 6.4.3`, `eslint`, `prettier`, `tsc`, `scripts/bundle-budget.mjs` |
| **Unavailable Services** | Docker CLI, PostgreSQL (`5432`), Redis (`6379`), Playwright `firefox-1543`, Playwright `webkit-2359` |

---

## 6. Testing Methodology

1. **Non-Production Isolation:** Backend NFTs use `APP_ENV=test`, ephemeral 32-byte test secrets injected via `monkeypatch`, an isolated in-memory `sqlite+aiosqlite` database (`StaticPool`), and mocked Celery/Redis/Gmail transports.
2. **Baseline Verification First:** Existing backend and frontend lint, typecheck, unit/coverage, and build checks were run before and after NFT additions.
3. **Controlled Performance Measurement:** Sequential latency (`n=20` or `n=15`), bcrypt auth latency (`n=5`), scaling (`10`, `50`, `100` monitors), and concurrent load (`100` concurrent coroutines via `asyncio.gather`) were measured with `time.perf_counter()`, reporting mean, P50, P95, P99, max, throughput, and error rate.
4. **Honest Status Classification:** Every test case is strictly classified as `PASS`, `FAIL`, `BLOCKED`, or `NOT EXECUTED`. No blocked test is reported as passing.

---

## 7. Performance Testing

### Acceptance Criteria Rationale
- **Health/Read/CRUD APIs (`P95 < 100–150 ms`):** Interactive dashboard and monitor endpoints should respond well under NFR2's 5-second ceiling so UI navigation feels instantaneous.
- **Dashboard (`P95 < 200–300 ms` up to 100 monitors):** Ensures fleet aggregation remains responsive as teams add monitors.
- **Authentication (`POST /auth/login`, `P95 < 3000 ms`):** bcrypt intentionally introduces ~500–700 ms of CPU work to resist brute-force attacks; threshold ensures usability without weakening hashing.
- **Concurrent Load (`0%` error rate, `P95 < 2000 ms` `/health`, `< 5000 ms` DB routes):** Single-process `ASGITransport` + in-memory SQLite serializes 100 concurrent requests on one event loop; zero errors and bounded tail latency verify stability under burst load.
- **Frontend Load (`< 3000 ms`) & Bundle Budget (`<= 125 KiB` initial, `<= 195 KiB` total gzip):** Directly enforces NFR9 and `docs/engineering/PULSEWATCH_UI.md`.

### Measured Backend API Results (`backend/tests/nft/test_nft_performance.py`)

> **Important Measurement Note (Why `--cov=app` Must Not Be Combined with Load Benchmarks):**  
> During audit, running `tests/nft` with `--cov=app` caused `GET /api/v1/dashboard` (100 concurrent) P95 to reach `5347 ms` (failing the `5000 ms` threshold). Investigation of `app/modules/dashboard/service.py` confirmed **no N+1 query defect** — `get_dashboard()` executes a single O(1) SQL query using `ROW_NUMBER() OVER (PARTITION BY ...)`. Repeated controlled runs of `NFT-PERF-02` proved the cause is **test-environment instrumentation overhead**: `coverage.py` line-tracing adds ~1.8x–2.0x CPU overhead while all 100 `asyncio.gather` coroutines serialize on a single-process `sqlite+aiosqlite` (`StaticPool`) connection. Consequently, performance benchmarks are executed without `--cov` instrumentation, and the `5000 ms` threshold was **not** relaxed.

#### Repeated `NFT-PERF-02` Verification (100 Concurrent Requests per Endpoint)

| Run Condition | `/health` Throughput / P95 | `/monitors` Throughput / P95 | `/dashboard` Throughput / P95 | Errors | Status |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Run 1 (no `--cov`)** | `291.0 req/s` / `316.02 ms` | `70.3 req/s` / `1378.48 ms` | `71.5 req/s` / `1352.85 ms` | 0 / 300 | **PASS** |
| **Run 2 (no `--cov`)** | `297.3 req/s` / `305.01 ms` | `75.4 req/s` / `1291.06 ms` | `66.3 req/s` / `1465.67 ms` | 0 / 300 | **PASS** |
| **Run 3 (no `--cov`, full suite)** | `633.2 req/s` / `131.92 ms` | `86.8 req/s` / `1115.85 ms` | `80.7 req/s` / `1194.94 ms` | 0 / 300 | **PASS** |
| **Run 4 (with `--cov=app`)** | `167.6 req/s` / `550.47 ms` | `39.1 req/s` / `2477.75 ms` | `37.2 req/s` / `2597.24 ms` | 0 / 300 | **PASS** (~1.9x slower) |
| **Audit Observation (loaded CPU + `--cov=app`)** | — | — | `5347 ms` P95 | 0 / 300 | **FAIL** (cov overhead) |

| Endpoint / Scenario | Request Count | Concurrency | Errors | Throughput (req/s) | Mean (ms) | P50 (ms) | P95 (ms) | P99 (ms) | Max (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /health` | 20 | 1 | 0 (0%) | 251.2 | 3.98 | 4.01 | 5.16 | 5.40 | 5.40 |
| `Signup + Verify` flow | 1 | 1 | 0 (0%) | — | 664.74 | 664.74 | 664.74 | 664.74 | 664.74 |
| `POST /api/v1/auth/login` (bcrypt) | 5 | 1 | 0 (0%) | 1.8 | 548.14 | 567.25 | 594.61 | 594.61 | 594.61 |
| `POST /api/v1/monitors` | 50 | 1 | 0 (0%) | 67.7 | 14.73 | 12.69 | 24.86 | 37.38 | 37.38 |
| `GET /api/v1/auth/me` | 20 | 1 | 0 (0%) | 141.9 | 7.05 | 5.90 | 8.80 | 23.55 | 23.55 |
| `GET /api/v1/monitors?page=1&page_size=20` | 20 | 1 | 0 (0%) | 78.6 | 12.63 | 11.60 | 13.52 | 30.65 | 30.65 |
| `GET /api/v1/monitors/{id}` | 20 | 1 | 0 (0%) | 76.6 | 13.06 | 10.77 | 16.11 | 34.81 | 34.81 |
| `GET /api/v1/dashboard` (50 monitors) | 20 | 1 | 0 (0%) | 77.6 | 12.88 | 11.18 | 12.91 | 40.26 | 40.26 |
| `GET /api/v1/incidents` | 20 | 1 | 0 (0%) | 86.0 | 11.63 | 10.43 | 11.60 | 32.58 | 32.58 |
| `GET /health` (burst) | 100 | 100 | 0 (0%) | 384.9 | 206.32 | 207.60 | 231.80 | 234.88 | 237.67 |
| `GET /api/v1/monitors` (burst) | 100 | 100 | 0 (0%) | 73.5 | 1284.32 | 1278.86 | 1307.43 | 1308.96 | 1309.99 |
| `GET /api/v1/dashboard` (burst) | 100 | 100 | 0 (0%) | 78.6 | 1195.41 | 1195.52 | 1224.98 | 1228.61 | 1230.99 |
| `GET /api/v1/dashboard` (10 monitors) | 15 | 1 | 0 (0%) | 62.9 | 15.84 | 15.88 | 19.69 | 19.69 | 19.69 |
| `GET /api/v1/dashboard` (50 monitors) | 15 | 1 | 0 (0%) | 45.8 | 21.71 | 16.93 | 89.07 | 89.07 | 89.07 |
| `GET /api/v1/dashboard` (100 monitors) | 15 | 1 | 0 (0%) | 58.3 | 16.97 | 16.80 | 21.89 | 21.89 | 21.89 |
| `GET /api/v1/monitors/{id}/results` (200 rows) | 20 | 1 | 0 (0%) | 54.6 | 18.23 | 14.76 | 27.76 | 31.07 | 31.07 |

### Measured Frontend Performance Results
- **Bundle Budget (`npm run perf:bundle`):**
  - Initial JS + CSS (gzip): **95.3 KiB / 125 KiB** (PASS)
  - All JS + CSS chunks (gzip): **182.5 KiB / 195 KiB** (PASS)
- **Navigation Timing (`e2e/nft-usability-compat.spec.ts` on `vite preview`):**
  - `/`: TTFB `13 ms`, DOMContentLoaded `212 ms`, Load `224 ms` (PASS)
  - `/login`: TTFB `3 ms`, DOMContentLoaded `21 ms`, Load `22 ms` (PASS)
  - `/signup`: TTFB `5 ms`, DOMContentLoaded `20 ms`, Load `21 ms` (PASS)
  - `/dashboard`: DOMContentLoaded `54 ms`, Load `55 ms` (PASS)

**Reproduction Commands:**
```powershell
cd backend
uv run pytest tests/nft/test_nft_performance.py -v -s
cd ../frontend
npm run build
npm run perf:bundle
npx playwright test e2e/nft-usability-compat.spec.ts -g "NFT-FE-PERF-01|NFT-USAB-02" --project=chromium --workers=1
```

---

## 8. Security Testing

Security testing (`backend/tests/nft/test_nft_security.py`) verified:
- **Authentication & JWT Protections (`NFT-SEC-01`, `NFT-SEC-08`):** Unauthenticated calls to 6 protected routes return `401`/`403`; refresh tokens cannot be used as access tokens and vice versa (`401`); forged signatures and expired tokens return `401`; changing a user's password increments `password_version` (`pwd_v`) and immediately invalidates previously issued access tokens (`401`).
- **RBAC & Cross-Tenant Isolation (`NFT-SEC-02`):** Team B receives `404` (preventing resource enumeration) on GET/PATCH/DELETE of Team A monitors; `read_only` receives `403` on monitor creation, notification channels, and team members; `operator` receives `403` on monitor deletion.
- **Input Validation & SSRF (`NFT-SEC-03`):** 422 `VALIDATION_ERROR` responses redact `password` as `"[REDACTED]"`; `is_safe_url()` blocks 10 unsafe targets (`127.0.0.1`, `localhost`, `169.254.169.254`, `10.0.0.1`, `192.168.1.1`, `::1`, `metadata.google.internal`, `.internal`, `file://`, `gopher://`) while allowing public `https://api.github.com/zen`.
- **Sensitive Data Redaction (`NFT-SEC-04`):** `GET /api/v1/auth/me` omits `password_hash`; Slack channel responses omit `secret_value` (`SUPERSECRETTOKEN123`); `configure_logging("INFO")` sets `httpx` and `httpcore` loggers to `>= WARNING`; `TaskFailureTracker` and `sanitize_payload()` redact secrets.
- **CORS, Rate Limiting & Anti-Enumeration (`NFT-SEC-05`, `NFT-SEC-06`):** Allowed origin receives `Access-Control-Allow-Origin`, untrusted origin does not, `X-Request-ID` is present; wrong email vs wrong password return identical `401` JSON; `/auth/resend-verification` returns identical `200` JSON with Redis cooldown active.
- **Secret & Env Validation (`NFT-SEC-07`):** `Settings.signing_key()` rejects `<32`-char keys and `JWT_SECRET_KEY == ENCRYPTION_KEY`; `validate_encryption_key()` rejects invalid AES keys.

**Reproduction Command:**
```powershell
cd backend
uv run pytest tests/nft/test_nft_security.py -v
```

---

## 9. Reliability Testing

Reliability testing (`backend/tests/nft/test_nft_reliability.py`) verified:
- **Tested Failure & Recovery Scenarios:**
  - **Redis Unavailable (`NFT-REL-01`):** `_acquire_resend_cooldown` fails open with a warning log; `/auth/resend-verification` returns `200`; `/health` returns `200`.
  - **Database Unavailable (`NFT-REL-02`):** `OperationalError` in `get_db` yields clean `500 INTERNAL_ERROR` with no DB URI, credentials, or traceback in response body; `/health` remains `200`.
  - **Gmail/SMTP Unavailable (`NFT-REL-03`):** `TransportError` in `AuthorizedSession.post` raises `TemporaryEmailDeliveryError` / `EmailDeliveryError` for Celery retry handling.
  - **Failed Background Tasks (`NFT-REL-04`):** `TaskFailureTracker(max_entries=5)` retains the 5 newest failures with `exception_message == "[REDACTED]"` and redacted `kwargs`.
  - **Repeated Requests Stability (`NFT-REL-05`):** 200 sequential `GET /api/v1/monitors` calls returned `200 OK` (0% errors).
  - **Recovery After Temporary Outage (`NFT-REL-06`):** After simulated Redis and DB outages, restoring the dependencies immediately restored Redis cooldown locking (`True` -> `False`) and `200 OK` monitor responses.
- **Blocked Scenarios:** Live Docker Compose Celery worker/Beat process restart and live PostgreSQL/Redis failover (`NFT-REL-07`) could not be executed locally because Docker, PostgreSQL (`5432`), and Redis (`6379`) are not running.

**Reproduction Command:**
```powershell
cd backend
uv run pytest tests/nft/test_nft_reliability.py -v
```

---

## 10. Usability Testing

Usability was verified using Playwright in Chromium (`frontend/e2e/nft-usability-compat.spec.ts` and existing `frontend/e2e/`):
- **Login & Signup Usability (`NFT-FE-USAB-01`):** Verified `<h1>` headings, accessible `<label>` associations for Full Name, Team Name, Email, and Password, and clear `Invalid email or password.` feedback on mocked `401` login failure.
- **Dashboard Navigation (`NFT-USAB-02`):** Verified authenticated `/dashboard` renders monitor status (`NFT Primary API`) and navigates cleanly to `/monitors` and `/incidents`.
- **Keyboard Accessibility (`NFT-FE-A11Y-01`):** Verified `Tab` key moves focus off `document.body` onto interactive elements; existing `gui-edge-cases.spec.ts` also verified skip link navigation and `Escape` dialog dismissal.

**Reproduction Command:**
```powershell
cd frontend
npx playwright test e2e/nft-usability-compat.spec.ts --project=chromium --workers=1
```

---

## 11. Compatibility Testing

- **Chromium (`NFT-COMPAT-02`):** `14/14` existing E2E specs and `4/4` new NFT Playwright specs passed in Chromium. (`gui-edge-cases.spec.ts` passed `3/3` sequentially after one transient parallel trace-file `ENOENT` under 6 workers.)
- **Responsive Viewports (`NFT-FE-COMPAT-01`, `NFT-COMPAT-04`):** Verified `scrollWidth <= innerWidth` (zero horizontal overflow) across **5 viewports** (`320x568`, `390x844`, `768x1024`, `1280x720`, `1440x900`) on `/`, `/login`, `/signup`, and `/dashboard`.
- **Firefox & WebKit (`NFT-COMPAT-03` — `BLOCKED`):** `npx playwright test e2e/home.spec.ts --project=firefox --project=webkit` failed to launch because `firefox-1543` and `webkit-2359` binaries are not installed locally. To execute later: `npx playwright install --with-deps chromium firefox webkit && npm run test:e2e`.

---

## 12. Configuration and Deployment Checks

Automated checks (`backend/tests/nft/test_nft_config.py`) and static audits of `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, `vercel.json`, `backend/.env.example`, and `docs/engineering/CONFIG.md` verified:
- **Env Parity (`NFT-CFG-01`):** All 24 fields of `Settings` (`app/core/config.py`) are declared in `backend/.env.example` with all 7 secret keys left blank.
- **Compose & Dockerfiles (`NFT-CFG-02`):** All 6 services (`postgres`, `redis`, `backend`, `worker`, `beat`, `frontend`) and healthchecks are defined in `docker-compose.yml`; Nginx reverse-proxies `/api/` and `/health` to `backend:8000`. Runtime `docker compose config -q` is `BLOCKED` locally (`docker` CLI absent).
- **Safe Defaults & Liveness (`NFT-CFG-03`):** `LLM_ENABLED` defaults to `False`; `/health` returns `200 {"status": "ok"}` without DB/Redis dependencies.
- **Investigation of `JWT_SECRET_KEY` on `worker` & `CONFIG.md` Drift:**
  - Confirmed in `backend/app/workers/tasks.py` (lines 310–329): `send_password_reset_email` calls `create_password_reset_token()` -> `get_settings().signing_key()`, which **requires** `JWT_SECRET_KEY`. Because `docker-compose.yml` (lines 48–57) omits `JWT_SECRET_KEY` from `worker`, this is an **actual configuration defect** for password-reset emails in Docker Compose.
  - Confirmed in `docs/engineering/CONFIG.md` (line 46): `LLM_PROVIDER` and `LLM_API_KEY` are listed under "Planned variables" despite already being active in `Settings` and `.env.example` (**documentation inconsistency**).

---

## 13. Detailed Test Case Results

### Summary Table

| Category | Total | PASS | FAIL | BLOCKED | NOT EXECUTED |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Performance | 7 | 6 | 0 | 1 | 0 |
| Security | 10 | 10 | 0 | 0 | 0 |
| Reliability | 8 | 7 | 0 | 1 | 0 |
| Usability & Accessibility | 4 | 4 | 0 | 0 | 0 |
| Compatibility | 3 | 2 | 0 | 1 | 0 |
| Configuration & Deployment | 5 | 4 | 0 | 1 | 0 |
| **Total** | **37** | **33** | **0** | **4** | **0** |

### Full Test Case Matrix

| ID | Category | Objective | Preconditions & Env | Procedure | Expected Result | Actual Result | Acceptance Criteria | Status | Evidence / Reference |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **NFT-PERF-01** | Performance | Measure sequential API latencies | In-memory SQLite, `AsyncClient` | 20x `/health`, signup+verify, 5x login, 50x create monitor, 20x `/me`, `/monitors`, `/monitors/{id}`, `/dashboard`, `/incidents` | 0 errors; fast read/CRUD P95 | 0 errors; read/CRUD P95 `5.16–24.86 ms`; login P95 `594.61 ms` | Read/CRUD P95 `<150 ms`; login `<3000 ms`; 0% errors | **PASS** | `test_nft_performance.py::test_nft_perf_01` |
| **NFT-PERF-02** | Performance | Measure 100-concurrent burst load | 10 seeded monitors, `asyncio.gather` | 100 concurrent GETs on `/health`, `/monitors`, `/dashboard` | 0% errors; bounded tail latency | 0 errors; `384.9`, `73.5`, `78.6 req/s`; P95 `231.8–1307.4 ms` | 0% errors; P95 `<2000 ms` (`/health`), `<5000 ms` (DB) | **PASS** | `test_nft_performance.py::test_nft_perf_02` |
| **NFT-PERF-03** | Performance | Measure dashboard scaling (10/50/100 monitors) | Verified user, `AsyncClient` | Seed 10, 50, 100 monitors; 15x `GET /dashboard` per tier | Stable sub-300 ms P95 across tiers | P95: `19.69 ms` (10), `89.07 ms` (50), `21.89 ms` (100) | 0 errors; P95 `<300 ms` at 100 monitors | **PASS** | `test_nft_performance.py::test_nft_perf_03` |
| **NFT-PERF-04** | Performance | Measure check-history query latency (200 rows) | Monitor + 200 seeded `HealthCheckResult` rows | 20x `GET /monitors/{id}/results?page=1&page_size=20` | Fast paginated lookup (`<150 ms` P95, well under NFR2 5s) | 0 errors; mean `18.23 ms`, P95 `27.76 ms`, P99 `31.07 ms` | 0 errors; P95 `<150 ms` | **PASS** | `test_nft_performance.py::test_nft_perf_04` |
| **NFT-FE-PERF-01** | Performance | Measure frontend route load timing | `vite preview`, Chromium | Navigate to `/`, `/login`, `/signup`, `/dashboard`; read Navigation Timing | Load `<3000 ms` (NFR9) | Load: `224 ms` (`/`), `22 ms` (`/login`), `21 ms` (`/signup`), `55 ms` (`/dashboard`) | `loadMs < 3000` on all tested routes | **PASS** | `nft-usability-compat.spec.ts` |
| **NFT-FE-PERF-02** | Performance | Enforce frontend bundle budgets | `npm run build` | Run `node scripts/bundle-budget.mjs` | Initial <=125 KiB; Total <=195 KiB | Initial `95.3 KiB`; Total `182.5 KiB` | Within both gzipped budgets | **PASS** | `npm run perf:bundle` |
| **NFT-FE-PERF-03** | Performance | Mobile Lighthouse CI audit | `@lhci/cli` + Chrome | Run `lhci collect` & `lhci assert` | Perf >=0.90; CLS <=0.05 | Not run locally (configured in `frontend-ci.yml`) | Median Perf >=0.90, CLS <=0.05 | **BLOCKED** | `.github/workflows/frontend-ci.yml` |
| **NFT-SEC-01** | Security | Enforce auth & JWT type/sig/expiry | Verified user + forged/expired JWTs | Call 6 protected routes unauth; swap refresh/access; send forged & expired JWT | `401`/`403` unauth; `401` invalid JWTs | All 6 unauth rejected; wrong-type/forged/expired returned `401` | Zero unauthenticated or invalid-token bypasses | **PASS** | `test_nft_security.py::test_nft_sec_01` |
| **NFT-SEC-02** | Security | Enforce RBAC & cross-tenant isolation | Team A (`admin`, `operator`, `read_only`) & Team B | Team B accesses Team A monitor; `read_only` writes; `operator` deletes | `404` cross-team; `403` insufficient role | Exact `404` cross-team and `403` role enforcement | Strict tenant isolation & RBAC matrix | **PASS** | `test_nft_security.py::test_nft_sec_02` |
| **NFT-SEC-03** | Security | Validate 422 redaction & SSRF blocking | `AsyncClient`, `is_safe_url()` | Send short password on signup; test 10 unsafe URLs + 1 public URL | Password redacted in 422; 10 SSRF URLs blocked | `"password": "[REDACTED]"` in 422; 10/10 SSRF blocked | No secret echo; no private/metadata SSRF | **PASS** | `test_nft_security.py::test_nft_sec_03` |
| **NFT-SEC-04** | Security | Prevent secret leaks in responses & logs | Verified user + Slack channel | Inspect `/me`, `/notification-channels`, `configure_logging`, `TaskFailureTracker` | No `password_hash` or webhook secrets exposed | Secrets omitted; `httpx`/`httpcore` >= `WARNING` | Zero secret leakage in API or logs | **PASS** | `test_nft_security.py::test_nft_sec_04` |
| **NFT-SEC-05** | Security | Verify CORS & `X-Request-ID` | `CORS_ORIGINS=http://localhost:5173` | `OPTIONS /health` with allowed & untrusted origins; `GET /health` | Allowed origin echoed; untrusted omitted; request ID set | Exact match on allowed, omitted on untrusted, ID present | Restrictive CORS + request tracing | **PASS** | `test_nft_security.py::test_nft_sec_05` |
| **NFT-SEC-06** | Security | Verify rate limit & anti-enumeration | Mocked Redis `SET NX EX` | Compare wrong email vs wrong password 401; resend verification cooldown | Identical 401 & 200 bodies | Identical JSON bodies verified | No account enumeration via status/detail | **PASS** | `test_nft_security.py::test_nft_sec_06` |
| **NFT-SEC-07** | Security | Validate secret & AES key rules | `Settings`, `validate_encryption_key` | Test `<32` char JWT key, shared JWT/AES key, invalid AES key | `EncryptionConfigError` raised | `EncryptionConfigError` raised for all 3 cases | Weak/shared/invalid secrets rejected | **PASS** | `test_nft_security.py::test_nft_sec_07` |
| **NFT-SEC-08** | Security | Verify `pwd_v` token revocation | Verified user | Change password via `PATCH /auth/me`; reuse old access token | Old token returns `401` | Old token returned `401` immediately | Password change revokes prior JWTs | **PASS** | `test_nft_security.py::test_nft_sec_08` |
| **NFT-SEC-09** | Security | Verify AES-256-GCM encryption at rest (NFR5) | Verified user, Slack channel | Create channel via API; inspect `NotificationChannel.secret_ref` in DB | `secret_ref` stores ciphertext, never plaintext | Plaintext webhook absent; ciphertext `len > 40` verified | Zero plaintext secrets in DB | **PASS** | `test_nft_security.py::test_nft_sec_09` |
| **NFT-SEC-10** | Security | Verify SQLi/XSS safety & pagination bounds | Verified user | Submit SQLi/XSS monitor name; request `page_size=1000` | Parameterized persistence (`201`); `page_size>100` returns `422` | Table intact (`200`); `page_size=1000` returned `422` | Safe query parameterization & bounds | **PASS** | `test_nft_security.py::test_nft_sec_10` |
| **NFT-REL-01** | Reliability | Verify Redis-unavailable behavior | Mocked Redis `ConnectionError` | Call `_acquire_resend_cooldown`, `/resend-verification`, `/health` | Fail open with warning; `/health` 200 | Warning logged; `/resend-verification` & `/health` 200 | No 500 outage when Redis is down | **PASS** | `test_nft_reliability.py::test_nft_rel_01` |
| **NFT-REL-02** | Reliability | Verify DB-unavailable error handling | `get_db` raises `OperationalError` | Call authenticated `/monitors` and `/health` | Clean `500 INTERNAL_ERROR`, no URI leak; `/health` 200 | `500` without credentials/traceback; `/health` 200 | Safe error envelope; liveness independent | **PASS** | `test_nft_reliability.py::test_nft_rel_02` |
| **NFT-REL-03** | Reliability | Verify Gmail/SMTP failure handling | Mocked `AuthorizedSession` `TransportError` | Call `send_email()` | Raises retryable `TemporaryEmailDeliveryError` | Raised expected delivery exception | Worker can classify & retry transient errors | **PASS** | `test_nft_reliability.py::test_nft_rel_03` |
| **NFT-REL-04** | Reliability | Verify bounded failed-task tracking | `TaskFailureTracker(max_entries=5)` | Record 12 `TimeoutError` task failures with secret kwargs | Bounded to 5 newest; secrets redacted | Retained `task-11`..`task-7`; `[REDACTED]` | Bounded memory; zero secret retention | **PASS** | `test_nft_reliability.py::test_nft_rel_04` |
| **NFT-REL-05** | Reliability | Verify repeated-request stability | Verified user, `AsyncClient` | 200 sequential `GET /api/v1/monitors` calls | 200/200 return `200 OK` | 200/200 succeeded (0% errors) | 100% success over 200 requests | **PASS** | `test_nft_reliability.py::test_nft_rel_05` |
| **NFT-REL-06** | Reliability | Verify recovery after dependency outage | Mocked Redis/DB outage then restore | Trigger Redis & DB outages, restore, verify normal behavior | Cooldown & `200 OK` resume after recovery | Redis cooldown & `200 OK` restored cleanly | Automatic recovery without process restart | **PASS** | `test_nft_reliability.py::test_nft_rel_06` |
| **NFT-REL-07** | Reliability | Live Celery worker/Beat failover | Docker Compose stack | Start stack, kill/restart worker, verify check resumption | Checks & alerts resume | Docker/Postgres/Redis unavailable locally | Live worker recovery verified | **BLOCKED** | `docker-compose.yml` / `integration-ci.yml` |
| **NFT-REL-08** | Reliability | Verify AI provider outage fallback | `GeminiAIProvider`, mocked `httpx.post` `ConnectError` | Call `provider.analyze(context)` during Gemini outage | Falls back to `DeterministicRuleAIProvider` | Returned non-empty summary, root cause, and actions | AI outage does not crash incident flow | **PASS** | `test_nft_reliability.py::test_nft_rel_08` |
| **NFT-USAB-01** | Usability | Verify login/signup labels & error feedback | `vite preview`, Chromium | Submit mocked 401 login; inspect signup form labels | Clear error banner & labeled inputs | `Invalid email or password.` visible; labels present | Actionable error messages & form labels | **PASS** | `nft-usability-compat.spec.ts` |
| **NFT-USAB-02** | Usability | Verify dashboard navigation & monitor display | Mocked API, Chromium | Load `/dashboard`, verify monitor visible, click to `/monitors` & `/incidents` | Routes render `<h1>` and navigate cleanly | All 3 routes rendered cleanly | Seamless core workspace navigation | **PASS** | `nft-usability-compat.spec.ts` |
| **NFT-USAB-03** | Usability | Verify theme toggle & empty incidents state | `vite preview`, Chromium | Toggle light/dark theme; load `/incidents` with `total: 0` | `data-theme` updates; clear empty state shown | `data-theme` toggled; `"no incidents"` visible | Clear theme feedback & empty states | **PASS** | `nft-usability-compat.spec.ts` |
| **NFT-FE-A11Y-01** | Usability | Verify basic keyboard accessibility | `vite preview`, Chromium | Press `Tab` on `/login`; verify `<h1>` headings & skip-link/Escape | Focus moves off `BODY`; `<h1>` present | Focus moved to interactive control; `<h1>` verified | Keyboard operability & heading structure | **PASS** | `nft-usability-compat.spec.ts` & `gui-edge-cases.spec.ts` |
| **NFT-FE-COMPAT-01** | Compatibility | Verify responsive layout (5 viewports) | `320x568` to `1440x900`, Chromium | Check `scrollWidth <= innerWidth` on `/`, `/login`, `/signup`, `/dashboard` | Zero horizontal overflow on all 20 checks | 0 overflow across all 5 viewports x 4 routes | `scrollWidth <= innerWidth` everywhere | **PASS** | `nft-usability-compat.spec.ts` |
| **NFT-COMPAT-02** | Compatibility | Execute E2E & NFT suites in Chromium | Playwright Chromium | Run existing 14 E2E + 4 NFT specs | All pass | 14/14 existing + 4/4 NFT passed | 100% Chromium pass | **PASS** | `npx playwright test --project=chromium` |
| **NFT-COMPAT-03** | Compatibility | Execute E2E suite in Firefox & WebKit | Playwright Firefox & WebKit | Run `home.spec.ts` on `firefox` & `webkit` | Tests execute and pass | Missing binaries (`firefox-1543`, `webkit-2359`) | Cross-browser pass in CI/local | **BLOCKED** | `npx playwright test --project=firefox --project=webkit` |
| **NFT-CFG-01** | Config | Verify `.env.example` parity & no secrets | `Settings`, `backend/.env.example` | Compare 24 `Settings` fields to `.env.example` | 100% key parity; secret values blank | All 24 keys present; 7 secrets blank | Complete, secret-free `.env.example` | **PASS** | `test_nft_config.py::test_nft_cfg_01` |
| **NFT-CFG-02** | Config | Verify Compose services & healthchecks | `docker-compose.yml` | Inspect 6 services & healthcheck URL | All 6 services + healthcheck present | Verified statically (see Defect #1) | All services & healthchecks defined | **PASS** | `test_nft_config.py::test_nft_cfg_02` |
| **NFT-CFG-03** | Config | Verify safe defaults & `/health` liveness | `Settings()`, `AsyncClient` | Check `llm_enabled=False`, token TTLs, `GET /health` | Safe defaults; `/health` 200 | Verified `llm_enabled=False` & `200 {"status": "ok"}` | Safe out-of-box startup | **PASS** | `test_nft_config.py::test_nft_cfg_03` |
| **NFT-CFG-04** | Config | Validate Compose syntax & container boot | `docker compose` CLI | Run `docker compose config -q` & `up --wait` | Exit 0; all 6 containers healthy | `docker` CLI not installed locally | Validated Compose stack | **BLOCKED** | `.github/workflows/docker-smoke.yml` |
| **NFT-CFG-05** | Config | Verify `vercel.json` same-origin rewrites | `vercel.json` | Check `VITE_API_BASE_URL=''` build & `/api/:path*`, `/health` rewrites | Same-origin build & API rewrites configured | Verified exact buildCommand and rewrite targets | Consistent production SPA/API routing | **PASS** | `test_nft_config.py::test_nft_cfg_05` |

---

## 14. Defects and Observations

| ID | Severity | Finding | Impact | Recommended Action |
| :--- | :---: | :--- | :--- | :--- |
| **NFT-DEF-01** | **High** | `docker-compose.yml` (lines 48–57) omits `JWT_SECRET_KEY` in the `worker` service environment, while `app/workers/tasks.py` (`send_password_reset_email`, line 329) calls `create_password_reset_token()` -> `get_settings().signing_key()`. | Password-reset emails queued in the Docker Compose stack will fail with `EncryptionConfigError: JWT_SECRET_KEY must be at least 32 characters.` | Add `JWT_SECRET_KEY: ${JWT_SECRET_KEY:?...}` to `worker` in `docker-compose.yml` and validate with `docker compose config -q`. |
| **NFT-DEF-02** | **Low** | `docs/engineering/CONFIG.md` (line 46) lists `LLM_PROVIDER` and `LLM_API_KEY` under "Planned variables", though they (plus `LLM_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`) are already active in `app/core/config.py` and `backend/.env.example`. | Minor documentation drift for operators configuring AI assistance. | Move `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `GEMINI_API_KEY`, and `GEMINI_MODEL` into the "Current backend variables" table in `CONFIG.md`. |
| **NFT-OBS-01** | **Informational** | Running all 14 Playwright E2E tests with 6 concurrent workers hit a single transient `ENOENT` in `browserContext.close` on `gui-edge-cases.spec.ts:149`; sequential execution (`--workers=1`) passed `3/3`. | Local Windows parallel trace-writer contention; not an application bug. | Use `--workers=1` (as CI already does via `process.env.CI ? 1 : undefined`) when running full Playwright suites on Windows. |

---

## 15. Blocked and Pending Tests

1. **NFT-FE-PERF-03 (Mobile Lighthouse CI):** Blocked locally; run `npx @lhci/cli@0.15.1 collect && npx @lhci/cli@0.15.1 assert` in CI or with Chrome installed.
2. **NFT-REL-07 (Live Worker/Beat Failover) & NFT-CFG-04 (`docker compose config` / Container Boot):** Blocked locally because Docker, PostgreSQL (`5432`), and Redis (`6379`) are unavailable; run via `Docker Smoke CI` and `Integration CI`.
3. **NFT-COMPAT-03 (Firefox & WebKit):** Blocked locally because `firefox-1543` and `webkit-2359` binaries are missing; run `npx playwright install --with-deps chromium firefox webkit && npm run test:e2e`.

---

## 16. Overall Testing Summary & Code Coverage

### Test Execution Summary (Pass Rate vs. Code Coverage)
*Note: Test pass percentage measures how many executed test cases met their acceptance criteria; code coverage measures the percentage of source statements executed.*

- **Backend NFT Suite (`uv run pytest tests/nft -v -s`):** **25/25 passed (100% pass rate of executed automated tests)** across Performance, Security, Reliability, and Configuration.
- **Frontend NFT Suite (`npx playwright test e2e/nft-usability-compat.spec.ts --project=chromium --workers=1`):** **5/5 passed (100% pass rate)**.
- **Full NFT Matrix (37 documented test cases):** **33 PASS**, **0 FAIL**, **4 BLOCKED** (`89.2%` overall pass rate; `100%` pass rate among the `33` executable test cases).

### Code Coverage Breakdown

| Scope | Command | Statements | Missed | Coverage | Notes |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **NFT Test-File Coverage (`tests/nft/*`, not app code)** | `uv run pytest tests/nft --cov=tests/nft --cov-report=term-missing` | 527 | 1 | **99%** (`99.8%`) | Measures execution of the NFT test suite itself: `conftest.py`, `test_nft_config.py`, `test_nft_reliability.py`, and `test_nft_security.py` at **100%**; `test_nft_performance.py` at **99%** (line 19 empty-list guard). |
| **Backend Application Coverage (NFT tests only)** | `uv run pytest tests/nft --cov=app` | 3097 | — | **51%** | Expected: NFT exercises cross-cutting quality attributes rather than every functional branch of AI, importer, checker, or Celery worker tasks. |
| **Backend Application Coverage (Unit baseline)** | `uv run pytest tests/unit --cov=app --cov-fail-under=90` | 3097 | 285 | **90.80%** | 543 unit tests passed. |
| **Combined Backend Application Coverage (Unit + NFT)** | `uv run pytest tests/unit tests/nft --cov=app --cov-report=term-missing` | 3097 | 273 | **91.19%** | 563 tests passed; NFT exercised +12 additional statements in `app/main.py`, `dashboard`, `auth`, and `email_sender`. Note: 100% overall application code coverage is **not** achieved or claimed. |
| **Frontend Unit/Component Coverage** | `npm run test:coverage` | — | — | **82.57% lines** (`80.50%` stmts) | 34 files, 216 Vitest tests passed. |
| **Frontend NFT Coverage (Playwright)** | `npx playwright test e2e/nft-usability-compat.spec.ts --project=chromium --workers=1` | N/A | N/A | **Not measurable at source-line level** | **Limitation:** Playwright runs against the compiled/minified production Vite bundle (`dist/assets/*.js`) via `vite preview` rather than Vitest/V8 source instrumentation. Adding runtime instrumentation would distort Navigation Timing (`NFT-FE-PERF-01`). |

- **Submission Evidence Guidance:** For final academic PDF/portal submission, capture terminal screenshots of:
  1. `uv run pytest tests/nft -v -s` (showing all 25 backend NFTs passing and latency/throughput metrics).
  2. `uv run pytest tests/nft --cov=tests/nft --cov-report=term-missing` (showing NFT test-file coverage).
  3. `npm run perf:bundle` and `npx playwright test e2e/nft-usability-compat.spec.ts --project=chromium --workers=1` (showing all 5 frontend NFTs passing).
  4. GitHub Actions CI workflow runs (`backend-ci.yml`, `frontend-ci.yml`, `integration-ci.yml`, `docker-smoke.yml`) covering the 4 locally blocked items.

---

## 17. Conclusion

PulseWatch demonstrates strong non-functional readiness across API latency, controlled concurrent load, JWT/RBAC/AES-256/SSRF/CORS security, dependency outage resilience and recovery, bundle budgets, responsive layout, and keyboard accessibility. Out of **37** documented NFT test cases, **33 passed**, **0 failed**, and **4 are honestly marked `BLOCKED`** due to missing local Docker/PostgreSQL/Redis/browser binaries (all 4 are automated in the repository's GitHub Actions workflows). One genuine High-severity Compose configuration defect (`JWT_SECRET_KEY` missing on `worker`) and one Low-severity documentation drift (`CONFIG.md`) were identified and documented for remediation.
