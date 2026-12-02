# Sprint 3 — Sequence Diagram (Result Persistence, Incident Threshold & Alert Dispatch)

```mermaid
sequenceDiagram
    autonumber
    participant Worker as Celery Worker <<control>>
    participant Recorder as ResultsRecorder <<service>>
    participant IncSvc as IncidentService <<service>>
    participant DB as PostgreSQL <<database>>
    participant Dispatcher as AlertDispatcher <<service>>
    participant Crypto as CryptoModule <<module>>
    participant Provider as Slack / Discord API <<external>>

    Worker->>Recorder: record_check_result(session, check_result)
    Recorder->>DB: INSERT INTO health_check_results
    DB-->>Recorder: HealthCheckResult
    Recorder-->>Worker: saved

    Worker->>IncSvc: process_incident_state_transition(session, monitor_id, is_healthy=false)
    IncSvc->>DB: SELECT failure_threshold, consecutive_failures FROM monitors
    DB-->>IncSvc: threshold = 3, consecutive_failures = 3

    alt consecutive_failures < failure_threshold
        IncSvc-->>Worker: null (no incident opened)
    else consecutive_failures >= failure_threshold AND no open incident
        IncSvc->>DB: INSERT INTO incidents (monitor_id, status='open', started_at=NOW())
        DB-->>IncSvc: Incident (incident_id)
        IncSvc->>Dispatcher: enqueue_alert_dispatch(incident_id, event_type="opened")
        Dispatcher->>DB: pick_channels(monitor_id, team_id)
        DB-->>Dispatcher: [NotificationChannel]

        loop for each enabled channel
            Dispatcher->>DB: INSERT INTO alert_deliveries (incident_id, channel_id, event_type='opened', status='pending')
            DB-->>Dispatcher: AlertDelivery claimed
            Dispatcher->>Crypto: decrypt(channel.secret_ref)
            Crypto-->>Dispatcher: webhook_url
            Dispatcher->>Provider: POST alert payload
            Provider-->>Dispatcher: 200 OK
            Dispatcher->>DB: UPDATE alert_deliveries SET status='sent'
            DB-->>Dispatcher: updated
        end
        IncSvc-->>Worker: Incident opened
    end
```
