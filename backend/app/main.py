import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.core.config import get_settings
from app.core.crypto import validate_encryption_key
from app.core.logging import configure_logging

settings = get_settings()
configure_logging(settings.log_level)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    """Validate required application secrets and configuration at startup."""
    validate_encryption_key()
    get_settings().signing_key()
    # Register B5 alert dispatch hooks
    from app.modules.alerts.hooks import register_b5_hooks

    register_b5_hooks()
    yield


app = FastAPI(title="PulseWatch", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_request_id(request: Request, call_next: object) -> object:
    request_id = request.headers.get("X-Request-ID", str(uuid4()))
    response = await call_next(request)  # type: ignore[operator]
    response.headers["X-Request-ID"] = request_id
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    # Ensure sensitive inputs (secret_value, passwords, tokens) are never echoed in error bodies
    sanitized_errors = []
    for err in errors:
        cleaned = dict(err)
        # Pydantic may attach a ValueError object that JSONResponse cannot encode.
        cleaned.pop("ctx", None)
        loc = [str(x).lower() for x in err.get("loc", ())]
        if any(part == "secret_value" or "password" in part or "token" in part for part in loc):
            if "input" in cleaned:
                cleaned["input"] = "[REDACTED]"
        elif isinstance(cleaned.get("input"), dict):
            sanitized_input = {}
            for k, v in cleaned["input"].items():
                if any(s in str(k).lower() for s in ("secret", "password", "token")):
                    sanitized_input[k] = "[REDACTED]"
                else:
                    sanitized_input[k] = v
            cleaned["input"] = sanitized_input
        sanitized_errors.append(cleaned)

    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request data is invalid.",
                "details": sanitized_errors,
            }
        },
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(_: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled request error", exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={
            "error": {"code": "INTERNAL_ERROR", "message": "Internal server error.", "details": {}}
        },
    )


app.include_router(router)
