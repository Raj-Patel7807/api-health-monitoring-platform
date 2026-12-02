# Sprint 1 — Sequence Diagram (Application Startup & Health Check)

```mermaid
sequenceDiagram
    autonumber
    actor Dev as CI / Docker Runner
    participant Main as FastAPIApp <<boundary>>
    participant Config as Settings <<config>>
    participant Crypto as CryptoModule <<module>>
    participant DB as PostgreSQL <<database>>

    Dev->>Main: start_application()
    Main->>Config: get_settings()
    Config-->>Main: Settings (DATABASE_URL, ENCRYPTION_KEY)
    Main->>Crypto: validate_encryption_key()
    Crypto->>Crypto: assert_32_byte_base64url()
    Crypto-->>Main: valid
    Main->>DB: ping_connection_pool()
    DB-->>Main: connection OK
    Main-->>Dev: Server ready on :8000

    Dev->>Main: GET /health
    Main-->>Dev: 200 OK {"status": "ok"}
```
