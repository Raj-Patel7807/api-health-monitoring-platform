# Overall System Sequence Diagram — PulseWatch (`api-health-monitoring-platform`)

**Course:** IT314: Software Engineering (Autumn 2026–27)  
**Repository:** [Raj-Patel7807/api-health-monitoring-platform](https://github.com/Raj-Patel7807/api-health-monitoring-platform)

```plantuml
@startuml
title PulseWatch — Overall System Sequence Diagram

skinparam dpi 200
skinparam defaultFontSize 15
skinparam shadowing false
skinparam sequenceMessageAlign center
skinparam maxMessageSize 220
skinparam ParticipantPadding 14
skinparam BoxPadding 10

autonumber

actor "User / Client" as User
boundary "FastAPIApp &\nAuthRouter" as API
control "RBACDependency" as RBAC
participant "MonitorService /\nChannelService /\nDashboardService" as Svc
participant "CryptoModule" as Crypto
control "MonitorScheduler\n(Celery Beat)" as Sched
control "HttpChecker &\nBackoffHandler" as Checker
entity "Target API" as Target
participant "IncidentService &\nResultsRecorder" as IncSvc
participant "AlertDispatcher &\nAI Worker" as Alert
entity "Notification Provider\n(Slack/Discord/Email/Webhook)" as Provider
database "PostgreSQL &\nRedis" as DB

== 1. Onboarding, Authentication & Configuration ==

alt Email / Password Signup
  User -> API : POST /auth/signup (email, full_name, password, team_name)
  API -> DB : Insert User(is_email_verified=false), Team, TeamMembership(admin)
  API -> Alert : Enqueue send_verification_email (SMTP)
  Alert --> User : Send verification link (?token=...)
  User -> API : POST /auth/verify-email (token)
  API -> DB : Set is_email_verified = true
else Password Login or Google OAuth
  User -> API : POST /auth/login or POST /auth/google
  API -> DB : Verify credentials / Google claims (reject 409 if email conflict)
end
API --> User : 200 OK { access_token (15m), refresh_token (7d) }

User -> API : POST /monitors (or /monitors/import/commit) [Bearer JWT]
API -> RBAC : get_team_context() & require_role(admin, operator)
RBAC -> DB : Lookup active TeamMembership & TeamRole
RBAC --> API : TeamContext(user, team, role)
API -> Svc : MonitorService.create_monitor(db, team_id, data)
Svc -> DB : Insert Monitor (enabled=true, next_check_at=now)
DB --> API : MonitorDetailResponse
API --> User : 201 Created

User -> API : POST /notification-channels (type, secret_value) [Bearer JWT]
API -> RBAC : require_role(admin, operator)
API -> Svc : ChannelService.create_channel(db, team_id, data)
Svc -> Crypto : encrypt(secret_value, ENCRYPTION_KEY) [AES-256-GCM]
Crypto --> Svc : secret_ref (ciphertext) + secret_display_hint
Svc -> DB : Insert NotificationChannel
API --> User : 201 Created

== 2. Scheduled Health Check & Failure Classification ==

loop Every 10s (Celery Beat)
  Sched -> DB : SELECT due monitors FOR UPDATE SKIP LOCKED\n(enabled=true, deleted_at IS NULL, next_check_at & backoff_until <= now)
  Sched -> DB : Update next_check_at + interval, set pending_check_id UUID
  Sched -> Checker : Enqueue run_health_check(monitor_id, check_id) [queue: monitoring]
end

Checker -> DB : SELECT Monitor FOR UPDATE & verify pending_check_id == check_id
opt Valid active token
  Checker -> Checker : Clear pending_check_id & run is_public_target(url) SSRF guard
  alt Target blocked by SSRF guard
    Checker -> Checker : Build CheckResult(status='failing', connection_error=true)
  else Public target URL
    Checker -> Target : execute_check(url, method, timeout, User-Agent)
    Target --> Checker : HTTP status / Timeout / SSL Error / Connection Error
    Checker -> Checker : Build CheckResult (healthy or classified failure + 500B excerpt)
  end

  == 3. Atomic Counters, Backoff, Incident State Machine & Storage ==

  Checker -> DB : Atomic SQL UPDATE monitors RETURNING consecutive_failures, consecutive_successes
  Checker -> Checker : BackoffHandler.update_monitor_backoff(monitor, is_healthy)\n[min(base * 2^failures, 86400s) if >= failure_threshold; else reset]

  Checker -> IncSvc : IncidentService.process_incident_state_transition(session, monitor_id, is_healthy)
  alt Healthy check (is_healthy == true)
    opt Open Incident exists
      IncSvc -> DB : Increment incident.recovery_count
      alt recovery_count >= recovery_threshold
        IncSvc -> DB : Update Incident(status='resolved', resolved_at=now)\nReset monitor counters & backoff
        IncSvc -> Alert : AlertDispatcher.pick_channels() & create_delivery_rows(..., 'resolved')
        IncSvc -> IncSvc : Schedule after_commit resolved hook
      else Still recovering
        note over IncSvc : Incident stays open (derived state = 'recovering')
      end
    end
  else Failing check (is_healthy == false)
    alt Open Incident exists
      IncSvc -> DB : Increment incident.failure_count; reset recovery_count = 0\n(No duplicate alert emitted)
    else consecutive_failures >= failure_threshold
      IncSvc -> DB : Insert Incident(status='open') in savepoint\n(partial unique index ux_incident_one_open_per_monitor)
      IncSvc -> Alert : AlertDispatcher.pick_channels() & create_delivery_rows(..., 'opened')
      IncSvc -> IncSvc : Schedule after_commit opened hook
    else Below failure_threshold
      note over IncSvc : Single/transient failure recorded; no incident created
    end
  end

  Checker -> IncSvc : ResultsRecorder.record_check_result(session, CheckResult)
  IncSvc -> DB : Insert HealthCheckResult into monthly partition & COMMIT

  == 4. Post-Commit Alert Dispatch & Advisory AI Analysis ==

  opt Incident Opened or Resolved (after_commit)
    par Notifications Queue
      Alert -> DB : send_alert_task: atomic claim\n(status='pending' AND attempt_started_at IS NULL -> attempt_count=1)
      opt Claim succeeded
        Alert -> DB : Load Incident, NotificationChannel, latest Result & AIAnalysis
        Alert -> Crypto : decrypt(channel.secret_ref) [in memory only]
        Crypto --> Alert : decrypted webhook / email target
        Alert -> Provider : Send formatted alert (Slack / Discord / Email / Webhook)
        alt Provider succeeds
          Provider --> Alert : 2xx / SMTP OK
          Alert -> DB : Update AlertDelivery(status='sent', sent_at=now)
        else Provider fails (AlertSendError / Exception)
          Provider --> Alert : Error
          Alert -> DB : Sanitize secret/URL & update AlertDelivery(status='failed', error_message)
        end
      end
    else AI Queue (Opened incidents only)
      Alert -> DB : analyze_incident: check if AIAnalysis exists
      Alert -> Alert : Run LLM provider or DeterministicRuleAIProvider fallback
      Alert -> DB : Insert AIAnalysis(status='completed', summary, root_cause)
    end
  end
end

loop Every 30s (Beat Alert Recovery Sweep)
  Sched -> Alert : recover_alert_deliveries()
  Alert -> DB : Mark claimed pending > 5m as 'failed' (no unsafe auto-replay)\nRe-queue unclaimed pending > 30s
end

== 5. Dashboard & Incident Visibility ==

User -> API : GET /dashboard (or GET /incidents/{id}) [Bearer JWT]
API -> RBAC : get_team_context() & require_role(admin, operator, read_only)
RBAC --> API : TeamContext
API -> Svc : DashboardService.get_dashboard(db, team_id, freshness_window=24h)
Svc -> DB : Single window-function SQL query (Monitors + latest Result + open Incident)
DB --> Svc : Aggregated rows
Svc --> API : DashboardResponse(DashboardSummary, List<DashboardMonitorItem>)
API --> User : 200 OK (healthy / failing / unknown)

@enduml
```
