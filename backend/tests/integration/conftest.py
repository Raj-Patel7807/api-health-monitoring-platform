"""Integration test fixtures and configuration.

Provides backwards-compatibility adaptation for integration test helpers across
domain modules (channels, monitors, dashboards, AI, etc.) without modifying
teammate-owned test suites.
"""

from collections.abc import Generator
from unittest.mock import patch

import pytest
from httpx import AsyncClient

from app.auth.tokens import create_email_verification_token


@pytest.fixture(autouse=True)
def _patch_celery_and_register_user(
    request: pytest.FixtureRequest,
    monkeypatch: pytest.MonkeyPatch,
) -> Generator[None, None, None]:
    """Patch Celery email dispatch and adapt _register_user for non-auth integration tests."""
    with patch("app.workers.tasks.send_verification_email.delay"):
        mod = request.module
        if mod and "test_auth_routes" not in mod.__name__:
            orig_register = getattr(mod, "_register_user", None)
            if orig_register is not None:

                async def _verified_register_user(
                    client: AsyncClient,
                    email: str,
                    team_name: str,
                    full_name: str = "Test User",
                    *args,
                    **kwargs,
                ):
                    payload = {
                        "email": email,
                        "full_name": full_name,
                        "password": "password123",
                        "team_name": team_name,
                    }
                    resp = await client.post("/api/v1/auth/signup", json=payload)
                    assert resp.status_code == 201
                    signup_data = resp.json()
                    user_id = signup_data.get("user_id")

                    # Verify email so user receives access tokens and passes authentication
                    token = create_email_verification_token(str(user_id), email)
                    verify_resp = await client.post(
                        "/api/v1/auth/verify-email",
                        json={"token": token},
                    )
                    assert verify_resp.status_code == 200
                    auth_data = verify_resp.json()
                    access_token = auth_data["access_token"]
                    refresh_token = auth_data["refresh_token"]

                    if (
                        "test_channel_routes" in mod.__name__
                        or "test_monitor_routes" in mod.__name__
                        or "test_results_integration" in mod.__name__
                    ):
                        return str(access_token)

                    me_resp = await client.get(
                        "/api/v1/auth/me",
                        headers={"Authorization": f"Bearer {access_token}"},
                    )
                    assert me_resp.status_code == 200
                    user_data = me_resp.json()
                    return {
                        "access_token": access_token,
                        "refresh_token": refresh_token,
                        "user": user_data,
                    }

                monkeypatch.setattr(mod, "_register_user", _verified_register_user)

        yield
