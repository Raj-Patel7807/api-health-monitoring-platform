"""Unit tests covering remaining branches in app.main and app.core."""

import json
import runpy
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.exceptions import RequestValidationError
from starlette.requests import Request

from app.core.config import get_settings
from app.core.crypto import DecryptionError, generate_key
from app.main import lifespan, unhandled_error_handler, validation_error_handler


def _make_request() -> Request:
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/test",
        "headers": [],
        "query_string": b"",
    }
    return Request(scope)


@pytest.mark.asyncio
async def test_lifespan_validates_secrets_and_registers_hooks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENCRYPTION_KEY", generate_key())
    monkeypatch.setenv("JWT_SECRET_KEY", "x" * 32)
    monkeypatch.setenv("ENVIRONMENT", "development")

    get_settings.cache_clear()
    try:
        with patch("app.modules.alerts.hooks.register_b5_hooks") as mock_register:
            async with lifespan(SimpleNamespace()):  # type: ignore[arg-type]
                mock_register.assert_called_once_with()
    finally:
        get_settings.cache_clear()


@pytest.mark.asyncio
async def test_validation_error_handler_redacts_sensitive_fields() -> None:
    exc = RequestValidationError(
        errors=[
            {
                "loc": ("body", "password"),
                "msg": "bad password",
                "type": "value_error",
                "input": "super-secret-password",
                "ctx": {"error": ValueError("secret")},
            },
            {
                "loc": ("body", "token"),
                "msg": "missing input field",
                "type": "value_error",
            },
            {
                "loc": ("body",),
                "msg": "bad object",
                "type": "model_type",
                "input": {
                    "password": "hidden",
                    "api_token": "hidden-token",
                    "name": "visible",
                },
            },
            {
                "loc": ("body", "name"),
                "msg": "too short",
                "type": "string_too_short",
                "input": "x",
            },
        ]
    )
    response = await validation_error_handler(_make_request(), exc)
    assert response.status_code == 422
    payload = json.loads(bytes(response.body))
    details = payload["error"]["details"]
    assert details[0]["input"] == "[REDACTED]"
    assert "input" not in details[1]
    assert details[2]["input"] == {
        "password": "[REDACTED]",
        "api_token": "[REDACTED]",
        "name": "visible",
    }
    assert details[3]["input"] == "x"


@pytest.mark.asyncio
async def test_unhandled_error_handler_returns_500() -> None:
    response = await unhandled_error_handler(_make_request(), RuntimeError("unexpected boom"))
    assert response.status_code == 500
    payload = json.loads(bytes(response.body))
    assert payload == {
        "error": {"code": "INTERNAL_ERROR", "message": "Internal server error.", "details": {}}
    }


def test_crypto_main_entrypoint_prints_valid_key(capsys: pytest.CaptureFixture[str]) -> None:
    runpy.run_module("app.core.crypto", run_name="__main__")
    captured = capsys.readouterr()
    key = captured.out.strip()
    assert len(key) >= 40
    assert DecryptionError.__name__ == "DecryptionError"
