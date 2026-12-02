# Sprint 2 — Sequence Diagram (Monitor Registration & Scheduled Check Loop)

```mermaid
sequenceDiagram
    autonumber
    actor Admin as User / Operator
    participant API as MonitorsRouter <<boundary>>
    participant Service as MonitorService <<service>>
    participant DB as PostgreSQL <<database>>
    participant Beat as MonitorScheduler <<control>>
    participant Broker as Redis Broker <<queue>>
    participant Worker as HttpChecker <<control>>
    participant Target as Target API <<external>>

    Admin->>API: POST /api/v1/monitors (url, interval, expected_status)
    API->>Service: create_monitor(db, data)
    Service->>DB: INSERT INTO monitors (enabled=true, next_check_at=NOW())
    DB-->>Service: monitor row
    Service-->>API: Monitor
    API-->>Admin: 201 Created (monitor_id)

    loop every 10s scheduler tick
        Beat->>DB: SELECT due monitors WHERE enabled=true AND next_check_at <= NOW()
        DB-->>Beat: [monitor_ids]
        Beat->>Broker: enqueue run_monitor_check(monitor_id)
    end

    Broker->>Worker: deliver run_monitor_check(monitor_id)
    Worker->>DB: SELECT * FROM monitors WHERE id = monitor_id
    DB-->>Worker: Monitor config

    alt monitor.backoff_until > NOW()
        Worker->>Worker: skip_check()
    else ready for check
        Worker->>Target: HTTP Request (User-Agent: APIMonitor/1.0, timeout)
        alt status == expected_status_code
            Target-->>Worker: 200 OK (latency_ms)
            Worker->>DB: UPDATE monitors SET consecutive_successes += 1, consecutive_failures = 0
            DB-->>Worker: updated
        else status == 429 Too Many Requests
            Target-->>Worker: 429 (Retry-After)
            Worker->>Worker: update_monitor_backoff(retry_after)
            Worker->>DB: UPDATE monitors SET backoff_until = NOW() + backoff
            DB-->>Worker: updated
        else timeout / connection_error / ssl_error / wrong_status
            Target-->>Worker: Exception or Error Status
            Worker->>Worker: classify_failure() -> CheckResult(status="failing")
            Worker->>DB: UPDATE monitors SET consecutive_failures += 1, consecutive_successes = 0
            DB-->>Worker: updated
        end
    end
```
