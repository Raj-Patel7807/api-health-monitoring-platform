# Sprint 3 — Class Diagram (Store, Confirm, and Alert)

```mermaid
classDiagram
    class ResultsRecorder {
        <<service>>
        +record_check_result(session: Session, result: CheckResult): HealthCheckResult
    }

    class IncidentService {
        <<service>>
        +process_incident_state_transition(session: Session, monitor_id: UUID, is_healthy: Boolean): Incident
    }

    class HealthCheckResult {
        <<entity>>
        +id: UUID
        +checked_at: DateTime
        +monitor_id: UUID
        +status: String
        +http_status_code: Integer
        +response_time_ms: Integer
        +timeout: Boolean
        +connection_error: Boolean
        +ssl_error: Boolean
        +error_message: String
    }

    class Incident {
        <<entity>>
        +id: UUID
        +monitor_id: UUID
        +status: IncidentStatus
        +started_at: DateTime
        +resolved_at: DateTime
        +failure_count: Integer
    }

    class AlertDispatcher {
        <<service>>
        +pick_channels(session: Session, monitor_id: UUID, team_id: UUID): List~NotificationChannel~
        +create_delivery_rows(session: Session, incident_id: UUID, channels: List): List~AlertDelivery~
        +dispatch_delivery(delivery_id: UUID): void
    }

    class IncidentStatus {
        <<enumeration>>
        open
        resolved
    }

    class NotificationChannel {
        <<entity>>
        +id: UUID
        +team_id: UUID
        +monitor_id: UUID
        +type: ChannelType
        +name: String
        +is_enabled: Boolean
        +configuration: Dict
        +secret_ref: String
        +secret_display_hint: String
        +deleted_at: DateTime
    }

    class AlertDelivery {
        <<entity>>
        +id: UUID
        +incident_id: UUID
        +notification_channel_id: UUID
        +event_type: DeliveryEventType
        +status: DeliveryStatus
        +error_message: String
        +created_at: DateTime
    }

    class ChannelType {
        <<enumeration>>
        slack
        discord
        email
        webhook
    }

    class DeliveryEventType {
        <<enumeration>>
        opened
        resolved
    }

    class DeliveryStatus {
        <<enumeration>>
        pending
        sent
        failed
    }

    ResultsRecorder ..> HealthCheckResult : persists
    IncidentService ..> HealthCheckResult : evaluates outcome
    IncidentService ..> Incident : opens / resolves
    IncidentService ..> AlertDispatcher : triggers on transition
    Incident "1" --> "1" IncidentStatus : has
    Incident "1" --> "0..*" AlertDelivery : tracks
    AlertDispatcher ..> AlertDelivery : claims & updates
    AlertDispatcher ..> NotificationChannel : queries active
    NotificationChannel "1" --> "0..*" AlertDelivery : delivers via
    NotificationChannel "1" --> "1" ChannelType : has
    AlertDelivery "1" --> "1" DeliveryEventType : has
    AlertDelivery "1" --> "1" DeliveryStatus : has
```
