# Activity Diagrams — PulseWatch (`api-health-monitoring-platform`)

**Course:** IT314: Software Engineering (Autumn 2026–27)  
**Repository:** [Raj-Patel7807/api-health-monitoring-platform](https://github.com/Raj-Patel7807/api-health-monitoring-platform)

---

## 1. Activity Diagram 1 — Distributed Health Check, Incident Evaluation & Alerting Pipeline

Models the asynchronous monitoring loop across **Celery Beat**, **Monitoring Worker** (`monitoring` queue), **PostgreSQL & Incident State Engine**, and **Notification / AI Workers** (`notifications` & `ai` queues).

```plantuml
@startuml
title Activity Diagram 1: Distributed Health Check, Incident Evaluation & Alerting Pipeline

skinparam dpi 200
skinparam defaultFontSize 16
skinparam swimlaneWidth same
skinparam shadowing false
skinparam roundcorner 12

|1. Celery Beat (Scheduler)|
start
fork
  :10s Beat Poll: schedule_due_monitors()
  (enabled = true, deleted_at IS NULL,
  next_check_at <= now, backoff_until <= now);
  :Acquire Row Lock
  (SELECT ... FOR UPDATE SKIP LOCKED);
  :Advance next_check_at + interval
  Assign pending_check_id UUID;
  :Enqueue run_health_check(monitor_id, check_id)
  on queue 'monitoring';

  |2. Monitoring Worker (monitoring)|
  :Consume run_health_check
  Lock Monitor row FOR UPDATE;
  if (pending_check_id == check_id\nand Monitor enabled & not deleted?) then (No)
    :Skip Stale / Deleted Check;
    stop
  else (Yes)
    :Clear pending_check_id
    Load custom User-Agent;
  endif

  if (SSRF Guard: is_public_target(url)?) then (Blocked)
    :Mark status = 'failing'
    connection_error = true;
  else (Public)
    :Execute httpx.Client Probe
    (verify = True, timeout_seconds,
    measure monotonic latency);
    if (HTTP Probe Outcome?) then (Healthy)
      :status = 'healthy'
      Record response_time_ms;
    else (Failing)
      :Classify Failure:
      Wrong Status (+500B excerpt) |
      Timeout | SSL/TLS | ConnError;
    endif
  endif

  |3. PostgreSQL & Incident Engine|
  :Atomic Counter Update (SQL RETURNING)
  Healthy: failures = 0, successes += 1
  Failing: failures += 1, successes = 0;
  :Update Exponential Backoff
  Healthy or < failure_threshold: reset base interval
  >= failure_threshold: min(base * 2^failures, 86400s);

  if (Check Status Healthy?) then (Yes)
    if (Open Incident Exists?) then (Yes)
      :Increment incident.recovery_count;
      if (recovery_count >= recovery_threshold?) then (Yes)
        :Set status = 'resolved', resolved_at = now
        Reset monitor counters & backoff
        Queue AlertDelivery('resolved');
      else (No)
        :Remain open (derived state: 'recovering');
      endif
    else (No)
      :No incident transition;
    endif
  else (No - Failing)
    if (Open Incident Exists?) then (Yes)
      :Increment incident.failure_count
      If recovery_count > 0: reset recovery_count = 0;
    elseif (consecutive_failures >= failure_threshold?) then (Yes)
      :Insert Incident('open') inside savepoint
      (handle concurrent IntegrityError race)
      Queue AlertDelivery('opened');
    else (No - Below threshold)
      :Wait for failure_threshold;
    endif
  endif

  :Insert HealthCheckResult into monthly partition
  & COMMIT transaction;

  if (Incident Opened or Resolved?) then (No)
    :No alert or AI dispatch;
    stop
  else (Yes - after_commit hooks)
    |4. Notification & AI Workers|
    fork
      :send_alert_task(delivery_id)
      Atomic claim: status = 'pending'
      AND attempt_started_at IS NULL;
      if (Claimed Row?) then (No)
        :Skip (already claimed or handled);
      else (Yes)
        :Load Incident, Channel, Result & AIAnalysis
        Decrypt secret_ref in memory inside sender;
        if (Provider Send Succeeds?) then (Yes)
          :Update status = 'sent', sent_at = now;
        else (No)
          :Sanitize URL / secret from error
          Update status = 'failed';
        endif
      endif
    fork again
      :analyze_incident(incident_id)
      (Opened incidents only);
      if (AIAnalysis already exists?) then (No)
        :Run LLM or DeterministicRuleAIProvider
        Persist AIAnalysis(status = 'completed');
      else (Yes)
        :Reuse existing AIAnalysis;
      endif
    end fork
    stop
  endif

fork again
  |1. Celery Beat (Scheduler)|
  :30s Beat Sweep:
  recover_alert_deliveries();
  |4. Notification & AI Workers|
  :Mark stale claimed > 5m as 'failed' (no auto-replay)
  Re-publish unclaimed pending > 30s;
  stop

fork again
  |1. Celery Beat (Scheduler)|
  :Daily Beat Task:
  ensure_next_month_partition();
  |3. PostgreSQL & Incident Engine|
  :Create next month partition for
  health_check_results;
  stop
end fork
@enduml
```

---

## 2. Activity Diagram 2 — User Onboarding, Email Verification, Google OAuth, RBAC & Endpoint Import

Models user registration, email verification, Google OAuth 2.0 login, RBAC enforcement, notification channel encryption, and API documentation import.

```plantuml
@startuml
title Activity Diagram 2: User Onboarding, Email Verification, Google OAuth, RBAC & Endpoint Import

skinparam dpi 200
skinparam defaultFontSize 16
skinparam swimlaneWidth same
skinparam shadowing false
skinparam roundcorner 12

|1. User / React SPA|
start
if (Select Auth Method?) then (Email Signup)
  :Submit email, full_name,
  password, team_name;

  |2. FastAPI API & RBAC|
  :POST /auth/signup
  Check duplicate email (409)
  Create User(is_email_verified = false)
  + Team + Admin TeamMembership;

  |4. PostgreSQL & Redis|
  :Persist User, Team, TeamMembership;

  |3. Celery / LLM Extractor|
  :send_verification_email (queue: notifications)
  Send SMTP link (retry up to 3x / 60s delay);

  |1. User / React SPA|
  :Open email verification link (?token=...);

  |2. FastAPI API & RBAC|
  :POST /auth/verify-email
  Decode signed token & set is_email_verified = true;

  |4. PostgreSQL & Redis|
  :Update User.is_email_verified = true;

else (Login / Google OAuth)
  :Submit email/password OR
  Google OAuth ID token;

  |2. FastAPI API & RBAC|
  :POST /auth/login or POST /auth/google
  Verify password or Google claims
  (409 Conflict if email exists without google_id);

  if (Account Active & Email Verified?) then (No)
    if (Resend Verification?) then (Yes)
      |3. Celery / LLM Extractor|
      :POST /auth/resend-verification;
      |4. PostgreSQL & Redis|
      :SET ratelimit:resend_verification:<email> NX EX 60
      Enqueue verification email if lock acquired;
    endif
    |2. FastAPI API & RBAC|
    :Return 401 / 403 error;
    stop
  else (Yes)
  endif
endif

|2. FastAPI API & RBAC|
:Issue JWT Pair
(15m Access Token + 7d Refresh Token);

|1. User / React SPA|
:Perform Authenticated Workspace Action
(Import API Docs or CRUD Monitor / Channel);

|2. FastAPI API & RBAC|
:Resolve current_user & active team
Check RBAC role (admin / operator / read_only);

if (Role Permitted for Route?) then (No)
  :Return 403 Forbidden;
  stop
else (Yes)
  if (Workspace Action?) then (API Documentation Import)
    :POST /monitors/import/preview
    Parse .md or OpenAPI JSON/YAML (<= 2 MB);

    |3. Celery / LLM Extractor|
    :Optional POST /monitors/ai-extract
    (Gemini Flash Lite or heuristic fallback);

    |1. User / React SPA|
    :Review preview & select valid endpoints;

    |2. FastAPI API & RBAC|
    :POST /monitors/import/commit
    Re-run is_safe_url() SSRF validation;

    |4. PostgreSQL & Redis|
    :Bulk insert Monitor rows
    (next_check_at = now);
  else (Monitor / Channel CRUD)
    |2. FastAPI API & RBAC|
    :Validate payload & encrypt secret_value
    via AES-256-GCM + generate secret_display_hint;

    |4. PostgreSQL & Redis|
    :Persist Monitor or NotificationChannel;
  endif
endif

|1. User / React SPA|
:Workspace Updated;
stop
@enduml
```
