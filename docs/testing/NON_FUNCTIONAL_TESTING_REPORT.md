# PulseWatch — Non-Functional Testing (NFT) Report

**Course:** IT314 — Software Engineering  
**Project:** PulseWatch — Distributed API Health and Incident Monitoring Platform  
**Git Branch:** `sejal/non-functional-testing`  
**Assigned Responsibility:** Non-Functional Testing (NFT)  
**Report Date:** 2026-12-03  

---

## 1. Project and Testing Introduction

**PulseWatch** is a distributed API health and incident monitoring platform built as a modular monolith with a FastAPI backend, a React + TypeScript + Vite frontend, PostgreSQL, Redis, and Celery worker/Beat processes.

This report documents the Non-Functional Testing (NFT) carried out on the `sejal/non-functional-testing` branch across five assigned quality categories: **Performance**, **Security**, **Reliability**, **Configuration**, and **Usability**. All tests were implemented using free, locally executable, open-source tools against safe local test environments without modifying core application functionality or using production credentials.

---

## 2. Testing Objectives and Scope

### Objectives
- Measure local HTTP response times, P95 latency, throughput, and error rate on safe read-only API endpoints under controlled concurrency (`NFR2`, `NFR9`).
- Verify authentication, JWT enforcement, role-based access control (RBAC), cross-team isolation, input validation redaction, SSRF protection, AES-256-GCM secret storage, and CORS rules (`NFR5`, `NFR6`).
- Verify application stability under repeated requests and graceful error handling/recovery under simulated Redis, database, email, and AI provider failures (`NFR1`, `NFR3`).
- Validate environment variable consistency, safe defaults, and deployment configuration (`NFR12`).
- Verify login/signup form usability, keyboard focus, error/empty-state feedback, dashboard navigation, and responsive layout in Chromium (`NFR9`).

### Scope Boundaries
- **In Scope:** Automated Apache JMeter HTTP benchmark (`<= 200` requests, `20` concurrent users), automated Pytest suites (`backend/tests/nft/`), automated Playwright Chromium suite (`frontend/e2e/nft-usability-compat.spec.ts`), and static/unit verification of configuration files.
- **Out of Scope / Blocked Locally:** Live Docker Compose boot (`docker` CLI unavailable), live PostgreSQL (`5432`) and Redis (`6379`) failover, Firefox/WebKit browser execution (binaries not installed), Lighthouse CI, and unrelated testing types (mutation testing, system testing, unit test authoring).

---

## 3. Project Architecture and Test Environment

- **Architecture (`docs/design/ARCHITECTURE.md`):**
  - **Backend:** FastAPI (`app/main.py`) with async SQLAlchemy 2.x, JWT + Google OAuth (`app/auth/`), and modules for monitors, results, incidents, notification channels, dashboard, team RBAC, Markdown/OpenAPI importer, alerts, and AI assistance.
  - **Workers:** Celery worker and Beat scheduler (`app/workers/`) using Redis and PostgreSQL.
  - **Frontend:** React 18 + TypeScript + Vite SPA (`frontend/src/`) built to `dist/` and served locally via `vite preview`.
- **Local Test Environment:**
  - **OS:** Windows (`win32`)
  - **Python:** Python `3.12.13` via `uv 0.11.19`
  - **Node.js / npm:** Node.js `v24.16.0`, `npm 11.13.0`
  - **Java & JMeter:** Eclipse Temurin OpenJDK `21.0.13.1+2-LTS`, Apache JMeter `5.6.3`
  - **Backend Test DB & Mocks:** In-memory `sqlite+aiosqlite:///:memory:` (`StaticPool`), `APP_ENV=test`, ephemeral 32-byte test keys, and `unittest.mock` for Redis/Gmail/Gemini.
  - **Frontend Browser:** Playwright `1.49.1` (Chromium) against `vite preview` with `page.route(...)` API mocks.

---

## 4. Tools Used and Reasons for Selection

| Category | Tool | License | Reason for Selection |
| :--- | :--- | :--- | :--- |
| **Performance** | **Apache JMeter 5.6.3** (with OpenJDK 21) | Apache-2.0 (Free, OSS) | Industry-standard, free HTTP load generator capable of automated concurrent thread execution and HTML Dashboard statistics (`Avg`, `Median`, `P95`, `Throughput`, `APDEX`). |
| **Security, Reliability, Configuration** | **Pytest 8.4.2** (`pytest-asyncio`, `httpx`, `unittest.mock`) | MIT / BSD (Free, OSS) | Already the project's standard backend test framework; enables deterministic, repeatable local testing against the real FastAPI app without external paid scanners. |
| **Usability** | **Playwright 1.49.1** (Chromium) | Apache-2.0 (Free, OSS) | Already configured in `frontend/`; automates real browser rendering, keyboard navigation, form feedback, and multi-viewport layout checks. |
| **Code Quality** | **Ruff**, **Mypy**, **Prettier**, **ESLint**, **tsc** | MIT / Apache-2.0 | Enforces formatting, linting, and static type safety across all new NFT test files. |

---

## 5. Testing Methodology for All Five Categories

1. **Performance Testing (Automated — Apache JMeter):** Executed [pulsewatch_perf.jmx](file:///d:/Projects/api-health-monitoring-platform/backend/tests/nft/pulsewatch_perf.jmx) against a local `uvicorn` server (`http://127.0.0.1:8011`) with **20 concurrent users**, **2-second ramp-up**, and **5 loops** across two safe, read-only endpoints (`GET /health` and `GET /openapi.json`) totaling **200 requests**. Results were saved to [jmeter_results.jtl](file:///d:/Projects/api-health-monitoring-platform/backend/tests/nft/jmeter_results.jtl) and analyzed via the JMeter HTML Dashboard Statistics table.
2. **Security Testing (Automated — Pytest):** Executed [test_nft_security.py](file:///d:/Projects/api-health-monitoring-platform/backend/tests/nft/test_nft_security.py) against FastAPI (`httpx.AsyncClient`) with isolated in-memory SQLite (`conftest.py`) to verify authentication, JWT validation, RBAC, cross-team isolation, 422 secret redaction, SSRF blocking, AES-256-GCM DB storage, log suppression, CORS, and password-change token revocation.
3. **Reliability Testing (Automated — Pytest):** Executed [test_nft_reliability.py](file:///d:/Projects/api-health-monitoring-platform/backend/tests/nft/test_nft_reliability.py) to verify 100-request sequential stability and simulated outage/recovery behavior for Redis, PostgreSQL (`get_db`), Gmail (`AuthorizedSession`), Gemini AI (`httpx.post`), and bounded `TaskFailureTracker` memory.
4. **Configuration Testing (Automated — Pytest):** Executed [test_nft_config.py](file:///d:/Projects/api-health-monitoring-platform/backend/tests/nft/test_nft_config.py) to validate `.env.example` key parity, blank secret placeholders, safe default `Settings`, rejection of invalid/shared secrets, static `docker-compose.yml` & `vercel.json` structure, and `/health` service independence.
5. **Usability Testing (Automated — Playwright Chromium):** Executed [nft-usability-compat.spec.ts](file:///d:/Projects/api-health-monitoring-platform/frontend/e2e/nft-usability-compat.spec.ts) against the production `vite build` served by `vite preview` to verify login/signup labels, validation/error feedback, keyboard `Tab` focus, `/dashboard` → `/monitors` → `/incidents` navigation, empty states, and zero horizontal overflow across 4 viewport sizes.

*Note on Automated vs. Manual Testing:* All implemented NFT cases above were executed via **automated** scripts (`JMeter`, `Pytest`, `Playwright`). No manual exploratory UI or manual load testing was performed.

---

## 6. Test Case IDs, Descriptions, and Execution Results

### Summary Scorecard

| Category | Total | PASS | FAIL | BLOCKED | NOT EXECUTED |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Performance | 1 | 1 | 0 | 0 | 0 |
| Security | 4 | 4 | 0 | 0 | 0 |
| Reliability | 5 | 4 | 0 | 1 | 0 |
| Configuration | 5 | 4 | 0 | 1 | 0 |
| Usability & Compatibility | 5 | 4 | 0 | 1 | 0 |
| **Total** | **20** | **17** | **0** | **3** | **0** |

### Detailed Test Case Matrix

| ID | Category | Requirement / Objective | Tool / Method | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **NFT-PERF-01** | Performance | Measure local HTTP latency, P95, throughput, and error rate across 200 read-only requests (20 users × 5 loops × 2 endpoints) | Apache JMeter 5.6.3 (Automated) | `0%` errors, low latency, HTTP `200` on `/health` and `/openapi.json` | `200` requests, `0` errors (`0%`), Avg `16.77 ms`, Median `8 ms`, P95 `40.65 ms`, `109.83 req/sec`, APDEX `1.000` | **PASS** |
| **NFT-SEC-01** | Security | Reject unauthenticated calls, wrong JWT types, forged signatures, and expired JWTs | Pytest + `httpx` (Automated) | `401`/`403` on 6 unauth routes; `401` on invalid/expired/swapped JWTs | All 6 unauth routes rejected; wrong-type, forged, and expired tokens returned `401` | **PASS** |
| **NFT-SEC-02** | Security | Enforce RBAC (`admin`, `operator`, `read_only`) and cross-team `404` isolation | Pytest + SQLite (Automated) | Team B gets `404`; `read_only` gets `403` on writes/channels/members; `operator` gets `403` on delete | Exact `404` cross-team and `403` role enforcement observed | **PASS** |
| **NFT-SEC-03** | Security | Redact secrets in 422 errors, block SSRF targets, enforce `page_size <= 100` | Pytest + `is_safe_url` (Automated) | `"[REDACTED]"` in 422; internal/metadata/non-HTTP SSRF URLs blocked; `page_size=1000` returns `422` | Password redacted in 422; 8 unsafe URLs blocked; `api.github.com` allowed; `422` on `page_size=1000` | **PASS** |
| **NFT-SEC-04** | Security | Omit secrets in responses/DB/logs, enforce CORS, revoke old JWTs on password change | Pytest + SQLite (Automated) | No `password_hash` or plaintext `secret_ref`; `httpx` >= `WARNING`; restrictive CORS; `401` after pw change | Ciphertext `secret_ref` (`len > 40`); `httpx` >= `WARNING`; CORS enforced; old JWT rejected (`401`) | **PASS** |
| **NFT-REL-01** | Reliability | Maintain stability over 100 repeated sequential `GET /api/v1/monitors` calls | Pytest + `httpx` (Automated) | `100/100` return `200 OK` (`0%` error rate) | `100/100` succeeded (`0` errors) | **PASS** |
| **NFT-REL-02** | Reliability | Handle Redis outage gracefully (fail-open) and resume cooldown lock on recovery | Pytest + Mocked Redis (Automated) | Fails open (`True`) during outage; cooldown lock resumes (`True` -> `False`) on recovery | Logged warning & returned `200`; cooldown resumed when mocked Redis restored | **PASS** |
| **NFT-REL-03** | Reliability | Handle DB outage cleanly without leaking credentials; recover when DB returns | Pytest + Overridden `get_db` (Automated) | `500 INTERNAL_ERROR` with no DB URI/traceback; `/health` `200`; `/monitors` `200` after restore | Clean `500` without `secretpass`/`postgresql://`; `/health` `200`; recovered to `200` | **PASS** |
| **NFT-REL-04** | Reliability | Handle Gmail outage, Gemini AI fallback, and bounded worker failure tracking | Pytest + Mocks (Automated) | Retryable email error raised; Gemini falls back to rules; `TaskFailureTracker` bounded & redacted | `TemporaryEmailDeliveryError` raised; rule fallback returned actions; 5 newest redacted entries kept | **PASS** |
| **NFT-REL-05** | Reliability | Live multi-container Celery worker/Beat restart and PostgreSQL/Redis failover | Docker Compose stack | Worker & Beat resume scheduled checks after restart | Not executed locally: Docker, PostgreSQL (`5432`), and Redis (`6379`) unavailable | **BLOCKED** |
| **NFT-CFG-01** | Configuration | Verify `backend/.env.example` declares all 24 `Settings` fields with blank secrets | Pytest (Automated) | 100% key parity and all 7 secret placeholders blank | All 24 keys present; all 7 secret keys blank | **PASS** |
| **NFT-CFG-02** | Configuration | Verify safe defaults (`llm_enabled=False`) and rejection of invalid/shared secrets | Pytest (Automated) | Safe defaults loaded; `EncryptionConfigError` raised for weak/shared/invalid keys | Verified defaults, `CORS_ORIGINS` parsing, and `EncryptionConfigError` on all invalid cases | **PASS** |
| **NFT-CFG-03** | Configuration | Static validation of `docker-compose.yml` services and `vercel.json` rewrites | Pytest (Automated) | All 6 services + healthcheck in Compose; `VITE_API_BASE_URL=''` & `/api`, `/health` rewrites in `vercel.json` | All 6 services, healthcheck, buildCommand, and rewrites verified | **PASS** |
| **NFT-CFG-04** | Configuration | Verify `/health` liveness independent of DB, Redis, or LLM | Pytest + `httpx` (Automated) | `200 {"status": "ok"}` | Returned `200 {"status": "ok"}` | **PASS** |
| **NFT-CFG-05** | Configuration | Runtime `docker compose config -q` and container boot verification | `docker compose` CLI | Exit `0` and all 6 containers healthy | Not executed locally: `docker` CLI is not installed | **BLOCKED** |
| **NFT-USAB-01** | Usability | Verify login `<h1>`, keyboard `Tab` focus, labels, and `401` error message | Playwright Chromium (Automated) | Focus moves off `<body>`; labels visible; `"Invalid email or password."` shown | All assertions passed in Chromium | **PASS** |
| **NFT-USAB-02** | Usability | Verify `/dashboard` → `/monitors` → `/incidents` navigation and empty state | Playwright Chromium + `page.route` (Automated) | Routes navigate cleanly and `"no incidents"` empty state renders | All assertions passed in Chromium | **PASS** |
| **NFT-USAB-03** | Usability | Verify responsive layout across `320x568`, `390x844`, `768x1024`, `1280x720` | Playwright Chromium (Automated) | `scrollWidth <= innerWidth` on `/`, `/login`, `/signup` across all 4 viewports | `0` horizontal overflow across all 12 viewport/route checks | **PASS** |
| **NFT-USAB-04** | Usability | Verify signup labels and client-side blank `fullName` validation message | Playwright Chromium (Automated) | Labels visible; `"Enter your full name."` shown on whitespace submission | All assertions passed in Chromium | **PASS** |
| **NFT-COMPAT-01** | Compatibility | Execute frontend usability checks in Firefox and WebKit | Playwright Firefox & WebKit | Tests execute and pass in Firefox and WebKit | Not executed locally: Firefox and WebKit browser binaries are not installed | **BLOCKED** |

---

## 7. Performance Metrics and Interpretation

### Verified Apache JMeter HTML Dashboard Statistics (`200` Requests, `20` Concurrent Users)

| Metric | Verified Dashboard Value | Interpretation |
| :--- | :---: | :--- |
| **Total Requests** | **200** | 20 concurrent users × 5 loops × 2 read-only endpoints (`GET /health`, `GET /openapi.json`). |
| **Errors / Error Rate** | **0 (0%)** | Every request returned HTTP `200` and passed its Response Assertion. |
| **Average Response Time** | **16.77 ms** | Mean time taken by the local FastAPI/Uvicorn server to respond. |
| **Median Response Time** | **8 ms** | 50% of all requests completed in `8 ms` or less. |
| **95th Percentile (P95)** | **40.65 ms** | 95% of all 200 requests completed within `40.65 ms`, well under interactive latency targets. |
| **Throughput** | **109.83 requests/sec** | Calculated by JMeter HTML Dashboard over the `1.82 s` active sample window (`200 / 1.821 s`). |
| **APDEX (T=500ms, F=1500ms)** | **1.000** | All 200 responses fell well within the satisfied latency threshold. |

*(Note: JMeter's live console summariser displayed `98.1/s` using rounded wall-clock runtime `~2s`, whereas the JMeter HTML Dashboard Statistics table reports `109.83 req/sec` over the exact `1.821 s` sample span.)*

---

## 8. Defects Discovered

No defects were discovered within the planned automated NFT test executions (`17/17` executable NFT cases passed with `0` failures).

---

## 9. Blocked Tests and Reasons

| Test ID | Blocked Item | Reason |
| :--- | :--- | :--- |
| **NFT-REL-05** | Live Celery worker/Beat restart & PostgreSQL/Redis failover | Docker, PostgreSQL (`5432`), and Redis (`6379`) are not installed/running on the local Windows machine. |
| **NFT-CFG-05** | Runtime `docker compose config -q` & container boot | `docker` CLI is not installed on the local Windows machine. |
| **NFT-COMPAT-01** | Playwright Firefox & WebKit execution | Only Chromium is installed locally; Firefox and WebKit binaries are not installed. |

---

## 10. Limitations

1. **Performance Scope:** JMeter tested `200` requests across `20` concurrent threads on two read-only endpoints (`GET /health` and `GET /openapi.json`) on a single local `uvicorn` instance. This does **not** prove production scalability, 500 simultaneous real users, or PostgreSQL-backed concurrency.
2. **Simulated vs. Live Infrastructure:** Backend security, reliability, and configuration tests (`backend/tests/nft/`) ran against in-memory `sqlite+aiosqlite` (`StaticPool`) and mocked Redis, Gmail, and Gemini providers. Mocked tests verify application error-handling logic, not live external service behaviour.
3. **Mocked Frontend API:** Playwright usability tests (`frontend/e2e/nft-usability-compat.spec.ts`) ran in Chromium against `vite preview` with `page.route(...)` API mocks rather than a live backend stack.
4. **No Manual Exploratory Testing:** All results in this report come from automated `JMeter`, `Pytest`, and `Playwright` executions; no manual exploratory UI or manual load testing was performed.

---

## 11. Exact Execution Commands & Verification Summary

```powershell
# Backend static checks & NFT suite (12 passed)
cd backend
uv run ruff format --check .
uv run ruff check .
uv run mypy app tests/nft
uv run pytest tests/nft -v

# Baseline backend unit suite (586 passed, 100.00% app coverage)
uv run pytest tests/unit --cov=app --cov-fail-under=80

# Frontend static checks, build & Playwright NFT suite (4 passed)
cd ../frontend
npm run format:check
npm run lint
npm run typecheck
npm run build
npx playwright test e2e/nft-usability-compat.spec.ts --project=chromium --workers=1
```

---

## 12. Final Conclusion

All five assigned Non-Functional Testing categories were addressed on branch `sejal/non-functional-testing` without modifying application source code. Out of **20** documented NFT scenarios, **17 passed** (`1` JMeter performance test of `200` requests at `109.83 req/sec` and `40.65 ms` P95, `12` Pytest security/reliability/configuration tests, and `4` Playwright Chromium usability tests), **0 failed**, and **3 are honestly marked `BLOCKED`** due to unavailable local Docker, PostgreSQL, Redis, Firefox, and WebKit infrastructure.
