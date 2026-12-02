# State Machine Diagrams — PulseWatch (`api-health-monitoring-platform`)

**Course:** IT314: Software Engineering (Autumn 2026–27)  
**Repository:** [Raj-Patel7807/api-health-monitoring-platform](https://github.com/Raj-Patel7807/api-health-monitoring-platform)

---

## 1. State Machine Diagram 1 — Monitor Health & Incident Lifecycle

Models the deterministic monitor availability states (`unknown`, `healthy`, `failing`), threshold gating, exponential backoff, and composite `Open Incident` (`failing` / `recovering`) → `resolved` transitions.

```plantuml
@startuml
title State Machine Diagram 1: Monitor Health & Incident Lifecycle

skinparam dpi 200
skinparam defaultFontSize 16
skinparam shadowing false
skinparam roundcorner 14

[*] --> Unknown : Monitor Created\n(enabled = true, next_check_at = now)

state "Unknown\n(Dashboard: 'unknown')" as Unknown
Unknown : enabled = true, deleted_at IS NULL
Unknown : No open incident & no check in last 24h

state "Healthy\n(Dashboard: 'healthy')" as Healthy
Healthy : consecutive_failures = 0
Healthy : current_interval = check_interval_seconds
Healthy : backoff_until = NULL

state "Pre-Threshold Failing\n(Dashboard: 'healthy')" as PreThreshold
PreThreshold : 1 <= consecutive_failures < failure_threshold
PreThreshold : consecutive_successes = 0
PreThreshold : Keeps base check_interval_seconds (no backoff)

state "Inactive / Soft-Deleted" as Inactive
Inactive : Excluded from scheduler & dashboard
Inactive : Paused -> enabled = false, deleted_at IS NULL
Inactive : Deleted -> enabled = false, deleted_at IS NOT NULL

state "Open Incident (status = 'open' | Dashboard: 'failing')" as OpenIncident {
  state "Failing\n(Derived: 'failing')" as Failing
  Failing : entry / create Incident(status = 'open')
  Failing : entry / enqueue AlertDelivery('opened') & analyze_incident
  Failing : recovery_count = 0
  Failing : do / failing check -> failure_count++, apply exponential backoff

  state "Recovering\n(Derived: 'recovering')" as Recovering
  Recovering : status = 'open'
  Recovering : 0 < recovery_count < recovery_threshold
  Recovering : do / healthy check -> recovery_count++
  Recovering : exit / if failure -> recovery_count = 0, consecutive_successes = 0

  [*] --> Failing
  Failing --> Failing : Failing check / failure_count++, deepen backoff
  Failing --> Recovering : Healthy check [recovery_threshold > 1] / recovery_count = 1
  Recovering --> Recovering : Healthy check [recovery_count < recovery_threshold] / recovery_count++
  Recovering --> Failing : Failing check / failure_count++, reset recovery_count = 0
}

state "Resolved\n(status = 'resolved')" as Resolved
Resolved : entry / set resolved_at = now, status = 'resolved'
Resolved : entry / reset consecutive_failures = 0, consecutive_successes = 0
Resolved : entry / reset_monitor_backoff(), enqueue AlertDelivery('resolved')

Unknown --> Healthy : Healthy check / consecutive_successes++
Unknown --> PreThreshold : Failing check [failure_threshold > 1] / consecutive_failures = 1
Unknown --> OpenIncident : Failing check [failure_threshold == 1]

Healthy --> Unknown : No check result in last 24h
Healthy --> PreThreshold : Failing check [consecutive_failures < failure_threshold]
Healthy --> OpenIncident : Failing check [failure_threshold == 1]

PreThreshold --> Healthy : Healthy check / consecutive_failures = 0
PreThreshold --> PreThreshold : Failing check [consecutive_failures < failure_threshold] / consecutive_failures++
PreThreshold --> OpenIncident : Failing check [consecutive_failures >= failure_threshold]

OpenIncident --> Resolved : Healthy check [recovery_count >= recovery_threshold]
Resolved --> Healthy : Return to normal check cadence

Unknown --> Inactive : PATCH enabled=false or DELETE
Healthy --> Inactive : PATCH enabled=false or DELETE
PreThreshold --> Inactive : PATCH enabled=false or DELETE
OpenIncident --> Inactive : PATCH enabled=false or DELETE
Inactive --> Unknown : PATCH enabled=true [deleted_at IS NULL]
Inactive --> [*] : Soft-deleted permanently (deleted_at IS NOT NULL)
@enduml
```

---

## 2. State Machine Diagram 2 — Alert Delivery, User Account & Advisory AI Lifecycles

Models the lifecycles of `alert_deliveries` (at-most-once provider call + 5-minute stale claim recovery), `users` (email verification & Google OAuth), and `ai_analyses` (advisory AI diagnosis).

```plantuml
@startuml
title State Machine Diagram 2: Alert Delivery, User Account & Advisory AI Lifecycles

skinparam dpi 200
skinparam defaultFontSize 16
skinparam shadowing false
skinparam roundcorner 14

state "A. Alert Delivery State Machine (table: alert_deliveries)" as AlertDeliverySM {
  state "Pending Unclaimed" as PendingUnclaimed
  PendingUnclaimed : status = 'pending'
  PendingUnclaimed : attempt_count = 0, attempt_started_at = NULL
  PendingUnclaimed : Unique per (incident_id, notification_channel_id, event_type)

  state "Claimed / In-Flight" as Claimed
  Claimed : status = 'pending', attempt_count = 1
  Claimed : attempt_started_at = now (committed before external call)
  Claimed : Decrypt secret_ref in memory inside sender only

  state "Sent (Terminal)" as Sent
  Sent : status = 'sent', sent_at = now, error_message = NULL

  state "Failed (Terminal)" as Failed
  Failed : status = 'failed'
  Failed : error_message = sanitized error OR worker timeout note

  [*] --> PendingUnclaimed : Incident opened or resolved
  PendingUnclaimed --> PendingUnclaimed : recover_alert_deliveries() [created_at < now - 30s]\n/ re-publish send_alert_task
  PendingUnclaimed --> Claimed : Atomic UPDATE claim [status='pending' AND attempt_started_at IS NULL]
  Claimed --> Sent : Sender succeeds (Slack / Discord / Email / Webhook)
  Claimed --> Failed : AlertSendError or Exception
  Claimed --> Failed : recover_alert_deliveries() [attempt_started_at < now - 5m]\n/ mark failed (no auto-replay)
  Sent --> [*]
  Failed --> [*]
}

state "B. User Account & Verification State Machine (table: users)" as UserAccountSM {
  state "Unverified Account" as Unverified
  Unverified : is_email_verified = false, is_active = true
  Unverified : POST /auth/login -> 403 Forbidden
  Unverified : POST /auth/resend-verification -> 60s Redis cooldown

  state "Verified & Active Account" as VerifiedActive
  VerifiedActive : is_email_verified = true, is_active = true
  VerifiedActive : Issue/refresh JWTs (15m Access / 7d Refresh)
  VerifiedActive : Access RBAC routes & PATCH /auth/me

  state "Disabled Account" as Disabled
  Disabled : is_active = false
  Disabled : Login / Refresh / Verify -> 403 or 401 rejected

  [*] --> Unverified : POST /auth/signup
  [*] --> VerifiedActive : POST /auth/google [new user, Google email_verified = true]
  Unverified --> VerifiedActive : POST /auth/verify-email [valid signed token]
  Unverified --> Disabled : Deactivate account (is_active = false)
  VerifiedActive --> Disabled : Deactivate account (is_active = false)
}

state "C. Advisory AI Analysis State Machine (table: ai_analyses)" as AIAnalysisSM {
  state "Not Generated" as NotGenerated
  NotGenerated : No AIAnalysis row for incident_id
  NotGenerated : Monitoring & alerting remain deterministic

  state "Completed (Advisory Stored)" as Completed
  Completed : status = 'completed', summary + root_cause
  Completed : model = configured LLM or 'deterministic-rules'
  Completed : Read via GET /incidents/{id}/ai-analysis

  [*] --> NotGenerated : Incident opened
  NotGenerated --> Completed : Async analyze_incident OR GET /incidents/{id}/ai-analysis
  Completed --> Completed : POST /incidents/{id}/ai-analysis [operator+] / force regenerate
}
@enduml
```
