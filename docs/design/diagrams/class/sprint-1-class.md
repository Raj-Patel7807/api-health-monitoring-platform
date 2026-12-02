# Sprint 1 — Class Diagram (Safe Foundation)

```mermaid
classDiagram
    class FastAPIApp {
        <<boundary>>
        +title = "PulseWatch": String
        +version = "0.1.0": String
        +lifespan(_: FastAPI): AsyncGenerator
        +add_request_id(request: Request): Response
    }

    class DatabaseSession {
        <<module>>
        +create_engine(): Engine
        +sessionmaker(): Session
        +get_db(): AsyncGenerator
    }

    class HealthRouter {
        <<boundary>>
        +health(): Dict~String, String~
    }

    class CryptoModule {
        <<module>>
        +KEY_SIZE_BYTES = 32: int
        +NONCE_SIZE_BYTES = 12: int
        +validate_encryption_key(): void
        +generate_key(): String
        +encrypt(plaintext: String, key: String, aad: bytes): String
        +decrypt(token: String, key: String, aad: bytes): String
    }

    class Base {
        <<DeclarativeBase>>
        +metadata: MetaData
    }

    class Settings {
        <<config>>
        +PROJECT_NAME: String
        +DATABASE_URL: String
        +REDIS_URL: String
        +ENCRYPTION_KEY: String
        +ENVIRONMENT: String
        +get_database_url(): String
    }

    class CryptoError {
        <<exception>>
    }

    class EncryptionConfigError {
        <<exception>>
    }

    class DecryptionError {
        <<exception>>
    }

    FastAPIApp ..> DatabaseSession : configures pool
    FastAPIApp "1" --> "1" HealthRouter : mounts /health
    FastAPIApp ..> CryptoModule : validates key on startup
    FastAPIApp "1" --> "1" Settings : loads
    DatabaseSession "1" --> "1" Base : binds ORM metadata
    DatabaseSession ..> Settings : reads DATABASE_URL
    CryptoModule ..> Settings : reads ENCRYPTION_KEY
    CryptoModule ..> CryptoError : raises
    CryptoError <|-- EncryptionConfigError
    CryptoError <|-- DecryptionError
```
