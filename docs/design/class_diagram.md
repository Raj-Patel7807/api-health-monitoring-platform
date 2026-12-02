# Overall System Class Diagram — PulseWatch (`api-health-monitoring-platform`)

**Course:** IT314: Software Engineering (Autumn 2026–27)  
**Repository:** [Raj-Patel7807/api-health-monitoring-platform](https://github.com/Raj-Patel7807/api-health-monitoring-platform)

Contains all **40 UML classes/modules** organized by architectural layer with full visibility modifiers, types, operations, stereotypes, and multiplicities.

```plantuml
@startuml
title PulseWatch — Overall System Class Diagram (40 Classes)

skinparam dpi 200
skinparam defaultFontSize 14
skinparam classAttributeIconSize 0
skinparam shadowing false
skinparam roundcorner 8
skinparam nodesep 40
skinparam ranksep 50
skinparam packageStyle rectangle

' =============================================================================
' API / BOUNDARY & INFRASTRUCTURE
' =============================================================================
package "API Boundary & Core Infrastructure" #F8FAFC {
  class FastAPIApp <<boundary>> {
    + title : String = "PulseWatch"
    + version : String = "0.1.0"
    + lifespan(_ : FastAPI) : AsyncGenerator
    + add_request_id(request : Request) : Response
  }

  class HealthRouter <<boundary>> {
    + health() : Dict<String, String>
  }

  class AuthRouter <<boundary>> {
    + signup(data : SignupRequest) : SignupResponse
    + login(data : LoginRequest) : TokenResponse
    + refresh(data : RefreshRequest) : TokenResponse
    + me(user : User) : UserResponse
  }

  class Settings <<config>> {
    + PROJECT_NAME : String
    + DATABASE_URL : String
    + REDIS_URL : String
    + ENCRYPTION_KEY : String
    + ENVIRONMENT : String
    + get_database_url() : String
  }

  class CryptoModule <<module>> {
    + KEY_SIZE_BYTES : int = 32
    + NONCE_SIZE_BYTES : int = 12
    + validate_encryption_key() : void
    + generate_key() : String
    + encrypt(plaintext : String, key : String, aad : bytes) : String
    + decrypt(token : String, key : String, aad : bytes) : String
  }

  class CryptoError <<exception>> {
    + message : String
  }

  class EncryptionConfigError <<exception>>
  class DecryptionError <<exception>>

  class DatabaseSession <<module>> {
    + create_engine() : Engine
    + sessionmaker() : Session
    + get_db() : AsyncGenerator
  }

  class Base <<DeclarativeBase>> {
    + metadata : MetaData
  }
}

' =============================================================================
' IDENTITY, TEAMS & RBAC
' =============================================================================
package "Identity, Teams & RBAC" #EFF6FF {
  enum TeamRole <<enumeration>> {
    admin
    operator
    read_only
  }

  class User <<entity>> {
    + id : UUID
    + email : String
    + full_name : String
    + password_hash : String
    + is_active : Boolean
    + created_at : DateTime
  }

  class Team <<entity>> {
    + id : UUID
    + name : String
    + created_at : DateTime
    + deleted_at : DateTime
  }

  class TeamMembership <<entity>> {
    + id : UUID
    + user_id : UUID
    + team_id : UUID
    + role : TeamRole
    + created_at : DateTime
  }

  class TeamContext <<dataclass>> {
    + user : User
    + team : Team
    + role : TeamRole
  }

  class RBACDependency <<control>> {
    + get_team_context(current_user : User, db : AsyncSession) : TeamContext
    + require_role(allowed_roles : List<TeamRole>) : Callable
  }

  class TeamService <<service>> {
    + list_team_members(db : AsyncSession, team_id : UUID) : List<TeamMemberResponse>
    + add_team_member(db : AsyncSession, team_id : UUID, email : str, role : TeamRole) : TeamMemberResponse
    + update_member_role(db : AsyncSession, team_id : UUID, user_id : UUID, new_role : TeamRole) : TeamMemberResponse
    - prevent_last_admin_demotion(db : AsyncSession, team_id : UUID, user_id : UUID) : void
  }
}

' =============================================================================
' MONITORING & SCHEDULING
' =============================================================================
package "Monitoring & Scheduling" #F0FDF4 {
  enum HttpMethod <<enumeration>> {
    GET
    POST
    PUT
    PATCH
    DELETE
    HEAD
    OPTIONS
  }

  class Monitor <<entity>> {
    + id : UUID
    + team_id : UUID
    + name : String
    + url : String
    + method : HttpMethod
    + enabled : Boolean
    + check_interval_seconds : Integer
    + timeout_seconds : Integer
    + expected_status_code : Integer
    + failure_threshold : Integer
    + consecutive_failures : Integer
    + consecutive_successes : Integer
    + backoff_until : DateTime
    + next_check_at : DateTime
  }

  class MonitorService <<service>> {
    + create_monitor(db : Session, data : MonitorCreate) : Monitor
    + list_monitors(db : Session, team_id : UUID) : List<Monitor>
    + get_monitor(db : Session, monitor_id : UUID) : Monitor
    + update_monitor(db : Session, monitor_id : UUID, data : MonitorUpdate) : Monitor
  }

  class MonitorScheduler <<control>> {
    + enqueue_due_monitors(db : Session) : Integer
  }

  class BackoffHandler <<module>> {
    + DEFAULT_USER_AGENT : String
    + calculate_backoff(retry_after : int, attempt : int) : int
    + update_monitor_backoff(monitor : Monitor, retry_after : int) : void
  }

  class HttpChecker <<control>> {
    + execute_check(url : str, method : str, timeout : int) : CheckResult
  }

  class CheckResult <<dataclass>> {
    + monitor_id : String
    + status : String
    + http_status_code : Integer
    + response_time_ms : Integer
    + timeout : Boolean
    + connection_error : Boolean
    + ssl_error : Boolean
    + error_message : String
  }
}

' =============================================================================
' RESULTS, INCIDENTS & ALERTING
' =============================================================================
package "Results, Incidents & Alerting" #FFF7ED {
  class HealthCheckResult <<entity>> {
    + id : UUID
    + checked_at : DateTime
    + monitor_id : UUID
    + status : String
    + http_status_code : Integer
    + response_time_ms : Integer
    + timeout : Boolean
    + connection_error : Boolean
    + ssl_error : Boolean
    + error_message : String
  }

  class ResultsRecorder <<service>> {
    + record_check_result(session : Session, result : CheckResult) : HealthCheckResult
  }

  enum ChannelType <<enumeration>> {
    slack
    discord
    email
    webhook
  }

  class NotificationChannel <<entity>> {
    + id : UUID
    + team_id : UUID
    + monitor_id : UUID
    + type : ChannelType
    + name : String
    + is_enabled : Boolean
    + configuration : Dict
    + secret_ref : String
    + secret_display_hint : String
    + deleted_at : DateTime
  }

  class ChannelService <<service>> {
    + create_channel(db : AsyncSession, team_id : UUID, data : ChannelCreateRequest) : NotificationChannel
  }

  enum IncidentStatus <<enumeration>> {
    open
    resolved
  }

  class Incident <<entity>> {
    + id : UUID
    + monitor_id : UUID
    + status : IncidentStatus
    + started_at : DateTime
    + resolved_at : DateTime
    + failure_count : Integer
  }

  enum DeliveryEventType <<enumeration>> {
    opened
    resolved
  }

  enum DeliveryStatus <<enumeration>> {
    pending
    sent
    failed
  }

  class AlertDelivery <<entity>> {
    + id : UUID
    + incident_id : UUID
    + notification_channel_id : UUID
    + event_type : DeliveryEventType
    + status : DeliveryStatus
    + error_message : String
    + created_at : DateTime
  }

  class IncidentService <<service>> {
    + process_incident_state_transition(session : Session, monitor_id : UUID, is_healthy : Boolean) : Incident
  }

  class AlertDispatcher <<service>> {
    + pick_channels(session : Session, monitor_id : UUID, team_id : UUID) : List<NotificationChannel>
    + create_delivery_rows(session : Session, incident_id : UUID, channels : List) : List<AlertDelivery>
    + dispatch_delivery(delivery_id : UUID) : void
  }
}

' =============================================================================
' DASHBOARD & ANALYTICS
' =============================================================================
package "Dashboard & Analytics" #FEFCE8 {
  class DashboardService <<service>> {
    + DEFAULT_FRESHNESS_HOURS : int = 24
    + get_dashboard(db : AsyncSession, team_id : UUID, freshness_window : timedelta) : DashboardResponse
    + get_monitor_health(db : AsyncSession, monitor_id : UUID) : String
    - derive_monitor_status(last_checked_at : DateTime, open_incident_id : UUID) : String
  }

  class DashboardResponse <<schema>> {
    + summary : DashboardSummary
    + monitors : List<DashboardMonitorItem>
  }

  class DashboardSummary <<schema>> {
    + total_monitors : Integer
    + healthy_monitors : Integer
    + failing_monitors : Integer
    + unknown_monitors : Integer
    + open_incidents : Integer
  }

  class DashboardMonitorItem <<schema>> {
    + id : UUID
    + name : String
    + status : String
    + latest_response_time_ms : Integer
  }
}

' =============================================================================
' RELATIONSHIPS
' =============================================================================
' Core & Boundary
FastAPIApp "1" --> "1" Settings : reads
FastAPIApp "1" --> "1" HealthRouter : mounts
FastAPIApp ..> AuthRouter : routes
FastAPIApp ..> CryptoModule
FastAPIApp ..> DatabaseSession
CryptoModule ..> Settings : reads
CryptoModule ..> CryptoError : raises
CryptoError <|-- EncryptionConfigError
CryptoError <|-- DecryptionError
DatabaseSession ..> Settings : reads
DatabaseSession "1" --> "1" Base : binds

' ORM Base Inheritance
Base <|-- User
Base <|-- Team
Base <|-- TeamMembership
Base <|-- Monitor
Base <|-- HealthCheckResult
Base <|-- NotificationChannel
Base <|-- Incident
Base <|-- AlertDelivery

' Identity & RBAC
AuthRouter ..> User
AuthRouter ..> Team
User "1..*" -- "1..*" Team : belongs to
User "1" -- "0..*" TeamMembership
Team "1" -- "0..*" TeamMembership
TeamMembership "1" --> "1" TeamRole
TeamContext "1" --> "1" TeamRole
TeamContext --> User
TeamContext --> Team
RBACDependency ..> TeamMembership
RBACDependency ..> TeamContext : returns
TeamService ..> TeamMembership

' Monitoring & Scheduling
Team "1" *-- "0..*" Monitor : owns
Monitor "1" --> "1" HttpMethod
MonitorService ..> Monitor
MonitorScheduler ..> Monitor
MonitorScheduler ..> HttpChecker
HttpChecker ..> BackoffHandler
BackoffHandler ..> Monitor
HttpChecker ..> CheckResult : produces

' Results, Incidents & Alerting
ResultsRecorder ..> CheckResult : consumes
ResultsRecorder ..> HealthCheckResult : persists
Monitor "1" *-- "0..*" HealthCheckResult : records
Monitor "1" *-- "0..*" Incident : triggers
Team "1" *-- "0..*" NotificationChannel : owns
NotificationChannel "1" --> "1" ChannelType
NotificationChannel "1" --> "0..*" AlertDelivery
ChannelService ..> NotificationChannel
ChannelService ..> CryptoModule : encrypts secrets
Incident "1" --> "1" IncidentStatus
Incident "1" *-- "0..*" AlertDelivery
AlertDelivery "1" --> "1" DeliveryEventType
AlertDelivery "1" --> "1" DeliveryStatus
IncidentService ..> Incident
IncidentService ..> HealthCheckResult
IncidentService ..> AlertDispatcher
AlertDispatcher ..> NotificationChannel
AlertDispatcher ..> AlertDelivery
AlertDispatcher ..> CryptoModule : decrypts secrets

' Dashboard
DashboardService ..> Monitor
DashboardService ..> Incident
DashboardService ..> HealthCheckResult
DashboardService ..> DashboardResponse : returns
DashboardResponse "1" *-- "1" DashboardSummary
DashboardResponse "1" *-- "0..*" DashboardMonitorItem
@enduml
```
