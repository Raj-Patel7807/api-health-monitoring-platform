# PulseWatch — Object Design Document (Group 21)

**Course:** IT314: Software Engineering (Autumn 2026–27)  
**Group:** Group 21 (Group Leader: Priyansh Soneji | Author: Jiya Patel | Instructor: Prof. Saurabh Tiwari)  
**Repository:** `Raj-Patel7807/api-health-monitoring-platform` (`main` branch snapshot)

---

## 01 Design Overview

PulseWatch is a multi-tenant API health monitoring, threshold incident tracking, encrypted alerting, and advisory AI diagnosis platform.

### Purpose and Scope
This Object Design Document refines the analysis model into implementation-oriented objects, interfaces, reusable components, and Docker deployment relationships grounded directly in the current `main` branch source code.

### Object Design Methodology

| Lecture Activity | Application in PulseWatch |
| :--- | :--- |
| **Application vs. solution domain** | Identify `Team`, `User`, `TeamMembership`, `Monitor`, `HealthCheckResult`, `Incident`, `NotificationChannel`, `AlertDelivery`, and `AIAnalysis`; add solution objects for RBAC, SSRF probing, exponential backoff, dispatch, AES-256-GCM encryption, Celery workers, and React UI. |
| **Reuse and component selection** | Reuse FastAPI, SQLAlchemy 2.0, Pydantic v2, Celery, Redis, PostgreSQL/pgvector, `cryptography` AESGCM, and React 18; identify `AlertSender` and `BaseAIProvider` inheritance, factory selectors, post-commit hooks, and adapter boundaries. |
| **Interface specification** | Define persisted attributes, module operations, REST/Celery subsystem contracts, preconditions, postconditions, and sanitized exceptions. |
| **Model restructuring** | Separate React SPA presentation, FastAPI routers, team/RBAC guards, async/sync service modules, ORM entities, and Celery worker queues. |
| **Model optimization** | Apply PostgreSQL monthly range partitioning, partial indexes, `FOR UPDATE SKIP LOCKED` polling, binary exponential backoff, bounded excerpt decoding, and route prefetching. |

### Design Boundaries
- **Included:** JWT + Google OAuth2 authentication, email verification and password reset, multi-team RBAC (`admin`, `operator`, `read_only`), monitor CRUD + Markdown/Gemini endpoint import, SSRF-guarded HTTP/TLS probing with exponential backoff, deterministic threshold incident state machine, AES-256-GCM Slack/Gmail alerting, advisory AI root-cause diagnosis, and dashboard metrics.
- **Explicit Boundaries:** Monitoring and incident state transitions remain **100% deterministic** (AI output is advisory only); RBAC uses `TeamMembership.role` attribute rather than `User` subclasses; only `slack` and `email` alert channels are active in the current dispatcher/schema (PostgreSQL `channel_type` retains historical values).

---

## 02 Application Domain Model

Core ORM entities capture tenants, team roles, configured API endpoints, partitioned check history, and deterministic incidents.

```mermaid
classDiagram
    class Team {
        +UUID id
        +str name
        +datetime? deleted_at
        +datetime created_at
        +datetime updated_at
    }

    class User {
        +UUID id
        +str email
        +str full_name
        +str? password_hash
        +int password_version
        +str? google_id
        +bool is_email_verified
        +bool is_active
    }

    class TeamMembership {
        +UUID id
        +UUID team_id
        +UUID user_id
        +TeamRole role
        +datetime created_at
    }

    class Monitor {
        +UUID id
        +UUID team_id
        +str name
        +str url
        +HttpMethod method
        +bool enabled
        +int check_interval_seconds
        +int current_interval_seconds
        +int timeout_seconds
        +int failure_threshold
        +int recovery_threshold
        +int consecutive_failures
        +int consecutive_successes
        +datetime? backoff_until
        +int expected_status_code
        +UUID? pending_check_id
        +datetime? next_check_at
        +datetime? deleted_at
    }

    class HealthCheckResult {
        +UUID id
        +UUID monitor_id
        +datetime checked_at
        +str status
        +int? http_status_code
        +int? response_time_ms
        +bool timeout
        +bool connection_error
        +bool ssl_error
        +str? error_message
        +str? response_body_excerpt
    }

    class Incident {
        +UUID id
        +UUID monitor_id
        +IncidentStatus status
        +datetime opened_at
        +datetime? resolved_at
        +int failure_count
        +int recovery_count
    }

    Team "1" *-- "0..*" TeamMembership : memberships
    User "1" *-- "0..*" TeamMembership : memberships
    Team "1" ..> "0..*" Monitor : logical FK (team_id)
    Monitor "1" *-- "0..*" HealthCheckResult : results
    Monitor "1" *-- "0..*" Incident : incidents
```

- **Semantics:** A `User` belongs to one or more `Team`s through `TeamMembership`, which carries `TeamRole` (`admin` | `operator` | `read_only`). A `Team` owns zero or more `Monitor`s (`team_id` logical FK enforced in service queries via `TeamContext`). Every `HealthCheckResult` and `Incident` belongs to one `Monitor` via cascading foreign keys.

---

## 03 Supporting Domain Model

Encrypted notification targets, idempotent delivery records, and advisory AI diagnoses extend the core monitoring graph.

```mermaid
classDiagram
    class Team {
        +UUID id
        +str name
    }

    class Monitor {
        +UUID id
        +UUID team_id
        +str name
    }

    class Incident {
        +UUID id
        +UUID monitor_id
        +str status
        +int failure_count
    }

    class NotificationChannel {
        +UUID id
        +UUID team_id
        +UUID? monitor_id
        +ChannelType type
        +str name
        +bool is_enabled
        +dict configuration
        +str? secret_ref
        +str? secret_display_hint
        +datetime? deleted_at
        +encrypted_secret() str?
    }

    class AlertDelivery {
        +UUID id
        +UUID incident_id
        +UUID notification_channel_id
        +DeliveryEventType event_type
        +DeliveryStatus status
        +int attempt_count
        +datetime? attempt_started_at
        +datetime? sent_at
        +str? error_message
    }

    class AIAnalysis {
        +UUID id
        +UUID incident_id
        +str status
        +str summary
        +str? root_cause
        +list suggested_actions
        +list investigation_steps
        +list prevention_steps
        +str model
        +str? error_message
    }

    Team "1" ..> "0..*" NotificationChannel : logical FK (team_id)
    Monitor "0..1" ..> "0..*" NotificationChannel : optional override (monitor_id)
    Incident "1" *-- "0..*" AlertDelivery : deliveries
    NotificationChannel "1" --> "0..*" AlertDelivery : target deliveries
    Incident "1" *-- "0..1" AIAnalysis : advisory diagnosis
```

| Additional Schema Table (`backend/database/schema.sql`) | Design Responsibility & Status |
| :--- | :--- |
| `health_check_daily_rollups` | Daily monitor uptime and p95 latency rollups defined in PostgreSQL schema for historical reporting. |
| `monitor_assertions` / `maintenance_windows` | Schema-level tables supporting custom response rules and scheduled silence windows. |
| `audit_entries` / `reports` / `embeddings` | PostgreSQL audit trail, generated report metadata, and `pgvector` (`vector_cosine_ops`) table reserved for schema continuity. |

---

## 04 Solution Objects: Backend

Backend design organizes HTTP authorization, SSRF validation, scheduling, backoff calculation, incident transitions, and persistence.

```mermaid
classDiagram
    class AuthAndRBACBoundary {
        <<boundary>>
        +get_current_user(credentials, db) User
        +get_team_context(user, db, x_team_id, team_id) TeamContext
        +require_roles(allowed_roles) TeamContext
    }

    class TeamContext {
        +User user
        +Team team
        +TeamRole role
    }

    class MonitorsRouterAndService {
        <<module>>
        +create_monitor(db, team_id, data) Monitor
        +list_monitors(db, team_id, ...) list~Monitor~
        +update_monitor(db, monitor, data) Monitor
        +soft_delete_monitor(db, monitor) None
        +create_monitors_batch(db, team_id, items) list~Monitor~
    }

    class MonitorScheduler {
        <<module>>
        +find_and_schedule_due_monitors(session, now, dispatcher) list~str~
    }

    class HealthChecker {
        <<module>>
        +is_public_target(url) bool
        +execute_http_check(url, method, expected_status_code, timeout_seconds, user_agent, monitor_id) CheckResult
        +check_monitor_by_id(monitor_id, db_session, check_id) CheckResult?
    }

    class MonitorBackoff {
        <<module>>
        +calculate_exponential_backoff(base_interval, failures) int
        +apply_failure_backoff(monitor, now) int
        +reset_monitor_backoff(monitor, now) None
        +update_monitor_backoff(monitor, is_healthy) None
    }

    class IncidentsServiceAndHooks {
        <<module>>
        +derive_incident_state(incident, monitor) str
        +process_monitor_failure(session, monitor, consecutive_failures) Incident?
        +process_incident_state_transition(session, monitor, is_healthy) Incident?
        +schedule_incident_resolved_hook(session, incident_id) None
    }

    class ResultsRecorder {
        <<module>>
        +build_result_row(result, monitor_id) HealthCheckResult
        +record_check_result(session, result, monitor_id) HealthCheckResult
    }

    class AlertDispatcher {
        <<module>>
        +pick_channels(session, monitor_id, team_id) list~NotificationChannel~
        +create_delivery_rows(session, incident_id, channels, event_type) list~AlertDelivery~
        +publish_pending_deliveries(session, *filters) None
    }

    AuthAndRBACBoundary ..> TeamContext : produces
    MonitorsRouterAndService ..> AuthAndRBACBoundary : Depends(require_monitor_*)
    MonitorScheduler ..> HealthChecker : schedules run_health_check
    HealthChecker ..> MonitorBackoff : update_monitor_backoff
    HealthChecker ..> IncidentsServiceAndHooks : process_incident_state_transition
    HealthChecker ..> ResultsRecorder : record_check_result
    IncidentsServiceAndHooks ..> MonitorBackoff : reset_monitor_backoff
    IncidentsServiceAndHooks ..> AlertDispatcher : create_delivery_rows
```

| Additional Backend Module | Responsibility |
| :--- | :--- |
| `auth.*` (`router`, `tokens`, `password`, `google`) | HS256 JWT access/refresh tokens (`pwdv` claim validation), bcrypt hashing, Google ID token verification, email verification, and password reset. |
| `modules.channels.service` & `core.crypto` | Create, update, and soft-delete channels with AES-256-GCM `encrypt()` / `decrypt()` and safe `secret_display_hint` masking. |
| `modules.importer.*` (`service`, `parser`, `ssrf`) | Preview and batch-commit monitors from API Markdown documents with `is_safe_url()` SSRF checks. |
| `modules.dashboard.service` & `modules.team.service` | Aggregate fleet uptime/latency summaries and manage team member invitations and role updates. |

---

## 05 Solution Objects: Workers & AI

Abstract sender and AI provider hierarchies decouple Celery task execution from vendor protocols and enable deterministic fallback.

```mermaid
classDiagram
    class AlertSender {
        <<abstract>>
        +send(channel, message) None*
    }

    class SlackSender {
        +send(channel, message) None
    }

    class EmailSender {
        +send(channel, message) None
    }

    class AlertMessage {
        +str monitor_name
        +str monitor_url
        +str event_type
        +datetime checked_at
        +str? failure_reason
        +str? ai_diagnosis
    }

    class BaseAIProvider {
        <<abstract>>
        +analyze(context) IncidentAnalysisResult*
    }

    class DeterministicRuleAIProvider {
        +analyze(context) IncidentAnalysisResult
    }

    class GeminiAIProvider {
        +str api_key
        +str model
        +DeterministicRuleAIProvider fallback
        +analyze(context) IncidentAnalysisResult
    }

    class CeleryWorkerTasks {
        <<module>>
        +schedule_due_monitors() list~str~
        +run_health_check(monitor_id, check_id) str
        +send_alert_task(delivery_id) str
        +recover_alert_deliveries() None
        +send_verification_email(email, token, full_name) bool
        +send_password_reset_email(email) None
        +analyze_incident(incident_id) str
        +ensure_next_month_partition() str
    }

    class EmailSenderService {
        <<module>>
        +send_email(recipient, subject, body) None
    }

    class MarkdownExtractor {
        <<module>>
        +extract_endpoints_from_markdown(markdown_content, base_url) ExtractionResult
        +parse_api_documentation(content, filename, default_base_url) list
    }

    AlertSender <|-- SlackSender
    AlertSender <|-- EmailSender
    BaseAIProvider <|-- DeterministicRuleAIProvider
    BaseAIProvider <|-- GeminiAIProvider
    GeminiAIProvider *-- DeterministicRuleAIProvider : fallback
    EmailSender ..> EmailSenderService : send_email
    CeleryWorkerTasks ..> AlertSender : get_sender(channel.type)
    CeleryWorkerTasks ..> AlertMessage : builds
    CeleryWorkerTasks ..> BaseAIProvider : sync_generate_ai_analysis
```

- **`AlertSender` Strategy Hierarchy:** `SlackSender` (httpx webhook POST) and `EmailSender` (delegating to `app.services.email_sender.send_email` via Gmail API) decrypt `channel.secret_ref` in memory only at delivery time and sanitize failures via `_sanitize_error()`.
- **`BaseAIProvider` Strategy Hierarchy:** `DeterministicRuleAIProvider` and `GeminiAIProvider` (which aggregates a `DeterministicRuleAIProvider` fallback) produce `IncidentAnalysisResult` without affecting monitoring status.
- **Hooks & Extractor:** `app.modules.alerts.hooks.register_b5_hooks()` wires post-commit incident callbacks in both FastAPI lifespan and Celery `worker_init`; `app.integrations.llm.extractor.extract_endpoints_from_markdown()` parses endpoints via Gemini Flash Lite or `_heuristic_extract()`.

---

## 06 UML Package Diagram

Package dependencies separate browser presentation, REST transport, modular backend domains, shared DB/crypto core, and Celery workers.

```mermaid
flowchart TD
    FE_APP["frontend/src/app\npages, components, hooks"]
    FE_LIB["frontend/src/lib\napi, authenticatedFetch, *Api.ts"]
    BE_API["backend/app/main & api & auth\nrouters, JWT, Google OAuth, CORS"]
    BE_MOD["backend/app/modules/*\nmonitors, incidents, alerts, channels,\nresults, ai, importer, dashboard, team"]
    BE_CORE["backend/app/core\nconfig, crypto, logging"]
    BE_DB["backend/app/db\nbase, models, session"]
    BE_WORK["backend/app/workers\ncelery_app, tasks, signals, failure"]
    BE_SVC["backend/app/services & integrations\nemail_sender & llm.extractor"]
    DB_MIG["backend/alembic & database/schema.sql\nPostgreSQL schema, RLS, partitions"]

    FE_APP --> FE_LIB
    FE_LIB -.->|REST JSON /api/v1| BE_API
    BE_API --> BE_MOD
    BE_API --> BE_CORE
    BE_API --> BE_DB
    BE_MOD --> BE_CORE
    BE_MOD --> BE_DB
    BE_MOD -.->|Celery task dispatch via Redis| BE_WORK
    BE_MOD --> BE_SVC
    BE_WORK --> BE_MOD
    BE_WORK --> BE_CORE
    BE_WORK --> BE_DB
    BE_WORK --> BE_SVC
    BE_DB -.->|schema| DB_MIG
```

---

## 07 UML Component Diagram

Provided and required subsystem interfaces connect internal containers and external SaaS APIs.

```mermaid
flowchart TB
    subgraph Internal["Internal Platform Components"]
        FE["«component»\nReact SPA (Vite)"]
        API["«component»\nFastAPI Backend"]
        REDIS["«component»\nRedis Broker & Result Store"]
        WORKER["«component»\nCelery Worker & Beat"]
        PG["«component»\nPostgreSQL 16 (pgvector)"]

        FE -.->|REST API /api/v1| API
        API -.->|Celery tasks: monitoring, notifications, ai, maintenance| REDIS
        WORKER -.->|Consume & Ack tasks| REDIS
        API -.->|Async SQL / SQLAlchemy| PG
        WORKER -.->|Sync SQL / SQLAlchemy| PG
    end

    subgraph External["External Service Interfaces"]
        GOOG["«external»\nGoogle OAuth2"]
        GMAIL["«external»\nGmail API (OAuth2)"]
        GEMINI["«external»\nGoogle Gemini API"]
        SLACK["«external»\nSlack Incoming Webhooks"]
        TARGETS["«external»\nMonitored HTTP(S) Endpoints"]

        API -.->|Token verify| GOOG
        API -.->|Verification / Reset mail| GMAIL
        API -.->|Markdown extraction| GEMINI
        WORKER -.->|Alert POST| SLACK
        WORKER -.->|Alert email| GMAIL
        WORKER -.->|Incident diagnosis| GEMINI
        WORKER -.->|HTTP(S) health probes| TARGETS
    end
```

---

## 08 UML Deployment Diagram

Runtime container topology is modeled from `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, and `frontend/nginx.conf`.

```mermaid
flowchart TB
    USER["«device»\nUser Device / Web Browser"]

    subgraph DOCKER["«device» Docker Host (docker-compose.yml)"]
        FE["«executionEnvironment» frontend\nnginx:1.27-alpine + React dist\nPort 5173 -> 80"]
        BE["«executionEnvironment» backend\npython:3.12-slim / Uvicorn + FastAPI\nalembic upgrade head | Port 8000"]
        WRK["«executionEnvironment» worker\nCelery Worker (-Q monitoring,notifications,ai,maintenance)\nconcurrency=2, acks_late=True"]
        BEAT["«executionEnvironment» beat\nCelery Beat Scheduler\n10s poll / 30s alert recovery / daily partition"]
        REDIS["«executionEnvironment» redis\nredis:7-alpine\nPort 6379"]
        PG["«executionEnvironment» postgres\npgvector/pgvector:pg16 (api_health)\nPort 5432 + volume postgres_data"]

        FE -->|proxy /api & /health :8000| BE
        BE -->|TCP :5432| PG
        BE -->|TCP :6379| REDIS
        WRK -->|TCP :5432| PG
        WRK -->|TCP :6379| REDIS
        BEAT -->|TCP :6379| REDIS
    end

    EXT_GMAIL["«node» Gmail API & Google OAuth2\nHTTPS"]
    EXT_SLACK["«node» Slack Webhooks\nHTTPS"]
    EXT_GEMINI["«node» Gemini API\nHTTPS"]
    EXT_TARGETS["«node» Monitored Target APIs\nHTTP/HTTPS"]

    USER -->|HTTP :5173| FE
    BE -->|HTTPS| EXT_GMAIL
    BE -->|HTTPS| EXT_GEMINI
    WRK -->|HTTPS| EXT_GMAIL
    WRK -->|HTTPS| EXT_SLACK
    WRK -->|HTTPS| EXT_GEMINI
    WRK -->|HTTP/HTTPS probes| EXT_TARGETS
```

---

## 09 Interface Specification

| Operation / Interface | Contract and Observable Result |
| :--- | :--- |
| `get_team_context(current_user: User, db: AsyncSession, x_team_id?: UUID, team_id?: UUID)` | `async -> TeamContext`. Resolves most recently joined active `TeamMembership` (or `X-Team-ID`/`team_id` override); raises HTTP `403` if unauthorized. |
| `find_and_schedule_due_monitors(session: Session, now?: datetime, task_dispatcher?: Callable)` | `-> list[str]`. Selects enabled due monitors using `FOR UPDATE SKIP LOCKED`, advances `next_check_at`, sets `pending_check_id`, and queues check tasks. |
| `check_monitor_by_id(monitor_id: str, db_session?: Session, check_id?: str)` | `-> CheckResult \| None`. Claims `pending_check_id` under row lock, executes HTTP probe, updates atomic counters/backoff/incident state, and records `HealthCheckResult`. |
| `execute_http_check(url, method, expected_status_code, timeout_seconds, user_agent, monitor_id)` | `-> CheckResult`. Runs `is_public_target(url)`, streams HTTP request via `httpx.Client`, captures a 500-char body excerpt on failure, and classifies timeout/SSL/connection failures. |
| `process_incident_state_transition(session: Session, monitor: Monitor, is_healthy: bool)` | `-> Incident \| None`. Opens incident at `failure_threshold`, increments `recovery_count`, resolves & resets backoff at `recovery_threshold`, and schedules post-commit alert hooks. |
| `AlertSender.send(channel: NotificationChannel, message: AlertMessage)` | `abstract -> None`. Decrypts `secret_ref` inside delivery execution; raises sanitized `AlertSendError` on failure. |
| `BaseAIProvider.analyze(context: IncidentAnalysisContext)` | `abstract -> IncidentAnalysisResult`. Returns advisory diagnosis (`summary`, `root_cause`, `suggested_actions`, `investigation_steps`, `prevention_steps`). |
| `create_channel(db: AsyncSession, team_id: UUID, data: ChannelCreateRequest)` | `async -> NotificationChannel`. Validates type-specific secret, builds safe `secret_display_hint`, and AES-256-GCM encrypts into `secret_ref`. |
| `commit_import_service(db: AsyncSession, team_id: UUID, request: ImportCommitRequest)` | `async -> ImportCommitResponse`. Re-validates every candidate URL with `is_safe_url(allow_relative=False)` before inserting batch `Monitor` rows. |
| `encrypt(plaintext: str, *, key?: str, aad?: bytes)` / `decrypt(token: str, ...)` | `-> str`. Encodes/decodes versioned AES-256-GCM base64url payloads; raises `EncryptionConfigError` or `DecryptionError`. |

---

## 10 Subsystem Interface Contracts

| Interface | Provider / Consumer and Contract |
| :--- | :--- |
| `POST /api/v1/auth/signup`, `/login`, `/google`, `/refresh` | FastAPI auth / React SPA. User signup (`201`), credential or Google ID token exchange for HS256 JWT tokens, and session refresh. |
| `POST /api/v1/auth/verify-email`, `/forgot-password`, `/reset-password` | FastAPI auth / React SPA & Gmail. Email verification (`POST`), password reset email (`202`), and `pwdv`-bumping password reset (`204`). |
| `GET / PATCH /api/v1/auth/me` | FastAPI auth / React SPA. Retrieve or update authenticated user profile. |
| `POST / GET /api/v1/monitors`, `PATCH / DELETE /api/v1/monitors/{id}` | FastAPI monitors / SPA (`require_monitor_read`/`write`/`admin`). Team-scoped monitor lifecycle and soft delete (`204`). |
| `GET /api/v1/monitors/{monitor_id}/results` | FastAPI monitors / SPA. Paginated `HealthCheckResult` records filtered by time window and status. |
| `POST /api/v1/monitors/ai-extract`, `/batch` & `/import/preview`, `/commit` | FastAPI monitors & importer / SPA. Markdown/Gemini endpoint extraction and SSRF-validated batch creation (`201`). |
| `GET /api/v1/incidents`, `/incidents/{id}`, `/alert-deliveries`, `/ai-analysis` | FastAPI incidents & ai / SPA. Incident states (`failing`/`recovering`/`resolved`), delivery audit log, and `GET`/`POST` AI analysis. |
| `GET/POST /api/v1/notification-channels`, `PATCH/DELETE /{id}` | FastAPI channels / SPA. Encrypted notification channel CRUD (`slack` / `email`). |
| `GET /api/v1/dashboard`, `GET/POST/PATCH /api/v1/team/members*` | FastAPI dashboard & team / SPA. Fleet uptime/latency summary and RBAC member management. |
| Celery Queues (`monitoring`, `notifications`, `ai`, `maintenance`) | Backend/Beat -> Redis -> Celery Worker (`run_health_check`, `send_alert_task`, `send_verification_email`, `send_password_reset_email`, `analyze_incident`, `schedule_due_monitors`, `recover_alert_deliveries`, `ensure_next_month_partition`). |

---

## 11 Constraints and Exceptions

| Invariant / Precondition | Enforcement and Failure Behavior |
| :--- | :--- |
| **Authentication & session validity** | `get_current_user()` checks JWT `type == "access"`, `User.is_active`, `is_email_verified`, and `pwdv == password_version` -> HTTP `401`. Invalid/expired password reset token -> HTTP `400`. |
| **Multi-tenant team RBAC scoping** | `require_roles()` checks `TeamRole` (`admin`, `operator`, `read_only`) -> HTTP `403`. Cross-team monitor/incident/channel queries -> HTTP `404`. |
| **SSRF & target URL restrictions** | `is_public_target()` and `is_safe_url()` reject private, loopback, link-local, reserved, `.local`/`.internal`, embedded credentials, and non-HTTP schemes -> failing check (`connection_error=True`) or HTTP `400`. |
| **Idempotent check claim & counters** | `check_monitor_by_id()` locks `Monitor` `FOR UPDATE` and validates `pending_check_id`; atomic SQL arithmetic prevents lost counter increments. |
| **Single open incident per monitor** | Partial unique index `ux_incident_one_open_per_monitor` + savepoint `IntegrityError` handling in `process_monitor_failure()`. |
| **Channel type & delivery isolation** | Active channels restricted to `slack` / `email` via `_validate_secret()`; `send_alert_task()` rejects retired channel types, claims `attempt_started_at IS NULL`, and truncates sanitized `AlertSendError` to 500 chars. |
| **Secrets & validation sanitization** | `validate_encryption_key()` enforces 32-byte AES-256 key at startup (`jwt_secret_key != encryption_key`); `RequestValidationError` redacts secret/password/token fields; `_strip_nul()` removes NUL bytes from excerpts. |

**Postcondition for health-check execution:** A committed check persists one `HealthCheckResult` row, updates atomic `Monitor` counters and backoff timestamps, preserves at most one `open` `Incident`, and dispatches alerts strictly after `session.commit()`.

---

## 12 Reuse and Model Optimization

| Reuse / Design Decision | Implementation Evidence & Rationale |
| :--- | :--- |
| **Off-the-shelf framework reuse** | React 18 + Vite + TanStack Query + Zod; FastAPI + Pydantic v2 + SQLAlchemy 2.0; Celery + Redis; PostgreSQL 16 (`pgvector`); `cryptography` AESGCM; `httpx`; Google OAuth2 / Gmail API / Gemini. |
| **Specification inheritance / polymorphism** | `AlertSender` (`SlackSender`, `EmailSender`) and `BaseAIProvider` (`DeterministicRuleAIProvider`, `GeminiAIProvider`). |
| **Factory & graceful fallback delegation** | `get_sender(channel_type)` and `get_ai_provider()`; `EmailSender` delegates to `send_email()`; `GeminiAIProvider` falls back to `DeterministicRuleAIProvider`. |
| **Observer / post-commit event hooks** | `incidents.models` & `incidents.hooks` attach `after_commit` / `after_rollback` session listeners so background workers never observe uncommitted transactions. |
| **Layer separation & DI** | Routers validate schemas and inject `get_db` / `TeamContext`; modules own transactional business logic; workers isolate retryable I/O. |
| **Schema/DTO separation** | Pydantic request/response models and execution dataclasses (`CheckResult`, `AlertMessage`, `IncidentAnalysisContext`) decouple transport from SQLAlchemy entities. |

### Optimization and Code Mapping
- **Time-series partitioning:** `health_check_results` uses PostgreSQL monthly range partitioning maintained by daily Beat task `ensure_next_month_partition`.
- **Scheduler concurrency:** Partial index `idx_monitors_due` + `WITH FOR UPDATE SKIP LOCKED` polling prevents duplicate scheduling.
- **Rate control & bounds:** Exponential backoff `min(base * 2^failures, 86400s)`, 500-char capped response excerpts without unbounded decompression, `@lru_cache` settings & Gmail credentials, and frontend route prefetching.

---

## 13 Operation Decomposition

```mermaid
flowchart TD
    START([Start run_health_check]) --> CLAIM["check_monitor_by_id():\nRow lock FOR UPDATE & claim pending_check_id"]
    CLAIM --> SSRF{"is_public_target(url)\nSSRF & DNS check"}
    SSRF -->|Unsafe / private IP| BLOCK["Record failing CheckResult\n(connection_error=True)"]
    SSRF -->|Public HTTP/HTTPS| PROBE["execute_http_check():\nStream HTTP request & classify status/timeout/SSL"]
    BLOCK --> COUNTERS
    PROBE --> COUNTERS["Atomic SQL Update:\nMonitor.consecutive_failures / consecutive_successes"]
    COUNTERS --> BACKOFF["update_monitor_backoff():\napply_failure_backoff() or reset interval"]
    BACKOFF --> SM{"process_incident_state_transition()"}

    SM -->|Failing >= failure_threshold\nand no open incident| OPEN["Create Incident (status=open)\n+ create_delivery_rows('opened')"]
    OPEN --> HOOK_OPEN["after_commit hooks:\nsend_alert_task + analyze_incident"]

    SM -->|Healthy and\nrecovery_count >= recovery_threshold| RES["Resolve Incident (status=resolved)\n+ reset_monitor_backoff()\n+ create_delivery_rows('resolved')"]
    RES --> HOOK_RES["after_commit hook:\nsend_alert_task"]

    SM -->|Healthy normal or\nintermediate failure| REC
    HOOK_OPEN --> REC
    HOOK_RES --> REC

    REC["record_check_result():\nPersist HealthCheckResult row + session.commit()"] --> DONE([Return CheckResult])
```

### Frontend Solution Elements

| Actual React Element / Module | Responsibility |
| :--- | :--- |
| `HomePage` / `LoginPage` / `SignupPage` / `VerifyEmailPage` / `PasswordRecoveryPage` | Public landing, email/Google sign-in, registration, email verification, and password reset UI. |
| `WorkspaceLayout` / `DashboardPage` / `MonitorsPage` / `MonitorDetailPage` / `MonitorFormPage` | Authenticated workspace shell, fleet overview metrics, monitor CRUD, and probe charts (`CheckPlot`, `CheckHistory`). |
| `IncidentsPage` / `IncidentDetailPage` / `ChannelsPage` / `ChannelFormPage` / `MembersPage` / `ProfilePage` | Incident timeline & AI advisory view, encrypted Slack/email channel forms, RBAC member management, and profile settings. |
| `ImportMarkdownModal` / `FleetAnalysis` / `RecentChecks` / `SetupChecklist` | Interactive markdown-to-monitor import wizard, fleet analytics cards, and setup onboarding widgets. |
| `useCurrentRole` / `ProtectedRoute` / `GuestRoute` / `authenticatedFetch` / `*Api.ts` | Client RBAC guards (`WriteAccess`), route prefetching (`routeResources`), JWT refresh wrapper, and Zod validation. |
