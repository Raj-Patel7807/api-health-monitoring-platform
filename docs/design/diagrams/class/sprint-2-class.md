# Sprint 2 — Class Diagram (Build the Monitoring Loop)

```mermaid
classDiagram
    class User {
        <<entity>>
        +id: UUID
        +email: String
        +full_name: String
        +password_hash: String
        +is_active: Boolean
        +created_at: DateTime
    }

    class Team {
        <<entity>>
        +id: UUID
        +name: String
        +created_at: DateTime
        +deleted_at: DateTime
    }

    class MonitorService {
        <<service>>
        +create_monitor(db: Session, data: MonitorCreate): Monitor
        +list_monitors(db: Session, team_id: UUID): List~Monitor~
        +get_monitor(db: Session, monitor_id: UUID): Monitor
        +update_monitor(db: Session, monitor_id: UUID, data: MonitorUpdate): Monitor
    }

    class MonitorScheduler {
        <<control>>
        +enqueue_due_monitors(db: Session): Integer
    }

    class Monitor {
        <<entity>>
        +id: UUID
        +team_id: UUID
        +name: String
        +url: String
        +method: HttpMethod
        +enabled: Boolean
        +check_interval_seconds: Integer
        +timeout_seconds: Integer
        +expected_status_code: Integer
        +failure_threshold: Integer
        +consecutive_failures: Integer
        +consecutive_successes: Integer
        +backoff_until: DateTime
        +next_check_at: DateTime
    }

    class HttpChecker {
        <<control>>
        +execute_check(url: str, method: str, timeout: int): CheckResult
    }

    class HttpMethod {
        <<enumeration>>
        GET
        POST
        PUT
        PATCH
        DELETE
        HEAD
        OPTIONS
    }

    class CheckResult {
        <<dataclass>>
        +monitor_id: String
        +status: String
        +http_status_code: Integer
        +response_time_ms: Integer
        +timeout: Boolean
        +connection_error: Boolean
        +ssl_error: Boolean
        +error_message: String
    }

    class BackoffHandler {
        <<module>>
        +calculate_backoff(retry_after: int, attempt: int): int
        +update_monitor_backoff(monitor: Monitor, retry_after: int): void
    }

    User "1..*" --> "1..*" Team : belongs to
    Team "1" --> "0..*" Monitor : owns
    MonitorService ..> Monitor : creates / queries
    MonitorScheduler ..> Monitor : selects due
    MonitorScheduler ..> HttpChecker : dispatches check
    Monitor "1" --> "1" HttpMethod : uses
    HttpChecker ..> CheckResult : returns
    HttpChecker ..> BackoffHandler : delegates 429 backoff
```
