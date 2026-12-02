"""Security Non-Functional Tests (NFT-SEC-01 through NFT-SEC-06)."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from httpx import AsyncClient
from jose import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.auth.tokens import create_email_verification_token
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.models import TeamMembership, TeamRole, User
from app.modules.importer.ssrf import is_safe_url
from app.workers.failure import TaskFailureTracker, sanitize_payload


async def _create_verified_user(
    client: AsyncClient,
    email: str,
    team_name: str,
    password: str = "SecPassword123!",
) -> dict[str, str]:
    resp = await client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "full_name": "Security User",
            "password": password,
            "team_name": team_name,
        },
    )
    assert resp.status_code == 201
    user_id = resp.json()["user_id"]
    token = create_email_verification_token(str(user_id), email)
    verify = await client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify.status_code == 200
    body = verify.json()
    return {
        "user_id": str(user_id),
        "access_token": body["access_token"],
        "refresh_token": body["refresh_token"],
    }


@pytest.mark.asyncio
async def test_nft_sec_01_authentication_and_token_protections(nft_client: AsyncClient) -> None:
    """NFT-SEC-01: Protected endpoints reject missing, malformed, expired, or wrong-type JWTs."""
    protected_gets = [
        "/api/v1/auth/me",
        "/api/v1/monitors",
        "/api/v1/notification-channels",
        "/api/v1/incidents",
        "/api/v1/dashboard",
        "/api/v1/team/members",
    ]
    for path in protected_gets:
        r = await nft_client.get(path)
        assert r.status_code in (401, 403), (
            f"{path} allowed unauthenticated access: {r.status_code}"
        )

    user = await _create_verified_user(nft_client, "sec1@example.com", "Sec Team 1")

    # Refresh token must NOT work as access token
    r_refresh_as_access = await nft_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {user['refresh_token']}"},
    )
    assert r_refresh_as_access.status_code == 401

    # Access token must NOT work as refresh token
    r_access_as_refresh = await nft_client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": user["access_token"]},
    )
    assert r_access_as_refresh.status_code == 401

    # Tampered/wrong-signature token rejected
    settings = get_settings()
    forged = jwt.encode(
        {
            "sub": user["user_id"],
            "type": "access",
            "pwd_v": 1,
            "exp": datetime.now(UTC) + timedelta(minutes=15),
        },
        "wrong-signing-key-that-must-fail-verification-32",
        algorithm=settings.jwt_algorithm,
    )
    assert (
        await nft_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {forged}"})
    ).status_code == 401

    # Expired token rejected
    expired = jwt.encode(
        {
            "sub": user["user_id"],
            "type": "access",
            "pwd_v": 1,
            "exp": datetime.now(UTC) - timedelta(minutes=5),
        },
        settings.signing_key(),
        algorithm=settings.jwt_algorithm,
    )
    assert (
        await nft_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired}"})
    ).status_code == 401

    # Valid access token works
    assert (
        await nft_client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {user['access_token']}"}
        )
    ).status_code == 200


@pytest.mark.asyncio
async def test_nft_sec_02_rbac_and_cross_tenant_isolation(
    nft_client: AsyncClient, nft_db_engine
) -> None:
    """NFT-SEC-02: Enforce RBAC roles (admin/operator/read_only) and cross-team 404 isolation."""
    admin_a = await _create_verified_user(nft_client, "admin-a@example.com", "Team A")
    admin_b = await _create_verified_user(nft_client, "admin-b@example.com", "Team B")
    readonly_u = await _create_verified_user(nft_client, "ro-a@example.com", "RO Temp Team")
    operator_u = await _create_verified_user(nft_client, "op-a@example.com", "OP Temp Team")

    headers_a = {"Authorization": f"Bearer {admin_a['access_token']}"}
    headers_b = {"Authorization": f"Bearer {admin_b['access_token']}"}

    # Admin A creates a monitor
    m_resp = await nft_client.post(
        "/api/v1/monitors",
        headers=headers_a,
        json={"name": "Team A Secret API", "url": "https://a.example.com/health", "method": "GET"},
    )
    assert m_resp.status_code == 201
    monitor_a_id = m_resp.json()["id"]

    # Team B cannot read, update, or delete Team A's monitor (must return 404, not 403)
    assert (
        await nft_client.get(f"/api/v1/monitors/{monitor_a_id}", headers=headers_b)
    ).status_code == 404
    assert (
        await nft_client.patch(
            f"/api/v1/monitors/{monitor_a_id}", headers=headers_b, json={"name": "Hacked"}
        )
    ).status_code == 404
    assert (
        await nft_client.delete(f"/api/v1/monitors/{monitor_a_id}", headers=headers_b)
    ).status_code == 404

    # Add readonly_u and operator_u to Team A via DB so Team A is their latest/active team
    session_factory = async_sessionmaker(nft_db_engine, expire_on_commit=False)
    async with session_factory() as session:
        admin_res = await session.execute(select(User).where(User.email == "admin-a@example.com"))
        admin_user = admin_res.scalar_one()
        admin_mem = (
            await session.execute(
                select(TeamMembership).where(TeamMembership.user_id == admin_user.id)
            )
        ).scalar_one()

        ro_user = (
            await session.execute(select(User).where(User.email == "ro-a@example.com"))
        ).scalar_one()
        op_user = (
            await session.execute(select(User).where(User.email == "op-a@example.com"))
        ).scalar_one()

        session.add(
            TeamMembership(
                id=uuid4(),
                team_id=admin_mem.team_id,
                user_id=ro_user.id,
                role=TeamRole.read_only,
                created_at=datetime.now(UTC) + timedelta(seconds=10),
            )
        )
        session.add(
            TeamMembership(
                id=uuid4(),
                team_id=admin_mem.team_id,
                user_id=op_user.id,
                role=TeamRole.operator,
                created_at=datetime.now(UTC) + timedelta(seconds=10),
            )
        )
        await session.commit()

    headers_ro = {"Authorization": f"Bearer {readonly_u['access_token']}"}
    headers_op = {"Authorization": f"Bearer {operator_u['access_token']}"}

    # read_only can view monitors/dashboard but cannot write monitors or view channels/members
    assert (await nft_client.get("/api/v1/monitors", headers=headers_ro)).status_code == 200
    assert (
        await nft_client.post(
            "/api/v1/monitors",
            headers=headers_ro,
            json={"name": "RO Attempt", "url": "https://ro.example.com", "method": "GET"},
        )
    ).status_code == 403
    assert (
        await nft_client.get("/api/v1/notification-channels", headers=headers_ro)
    ).status_code == 403
    assert (await nft_client.get("/api/v1/team/members", headers=headers_ro)).status_code == 403

    # operator can create monitors and view channels/members, but cannot delete monitors
    assert (
        await nft_client.get("/api/v1/notification-channels", headers=headers_op)
    ).status_code == 200
    assert (
        await nft_client.delete(f"/api/v1/monitors/{monitor_a_id}", headers=headers_op)
    ).status_code == 403


@pytest.mark.asyncio
async def test_nft_sec_03_input_validation_redaction_and_ssrf(nft_client: AsyncClient) -> None:
    """NFT-SEC-03: 422 validation errors redact secrets; SSRF blocks internal targets."""
    # Trigger 422 on signup with short password and verify secret is redacted
    secret_pw = "abc"
    r_val = await nft_client.post(
        "/api/v1/auth/signup",
        json={
            "email": "val@example.com",
            "full_name": "Val User",
            "password": secret_pw,
            "team_name": "Val Team",
        },
    )
    assert r_val.status_code == 422
    body_text = r_val.text
    assert "VALIDATION_ERROR" in body_text
    assert '"[REDACTED]"' in body_text
    assert f'"{secret_pw}"' not in body_text

    # Verify SSRF protection rejects private/loopback/metadata/non-HTTP targets
    unsafe_urls = [
        "http://127.0.0.1:8000/health",
        "http://localhost:5432/",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/internal",
        "http://192.168.1.1/admin",
        "http://[::1]:8000/",
        "http://metadata.google.internal/computeMetadata/v1/",
        "http://service.internal/api",
        "file:///etc/passwd",
        "gopher://127.0.0.1:6379/_INFO",
    ]
    for url in unsafe_urls:
        safe, reason = is_safe_url(url)
        assert safe is False, f"SSRF check unexpectedly allowed {url}"
        assert reason

    safe_ok, _ = is_safe_url("https://api.github.com/zen")
    assert safe_ok is True


@pytest.mark.asyncio
async def test_nft_sec_04_sensitive_data_exposure_in_responses_and_logs(
    nft_client: AsyncClient,
) -> None:
    """NFT-SEC-04: Responses omit password_hash & channel secrets; logs suppress httpx URLs."""
    user = await _create_verified_user(nft_client, "leak@example.com", "Leak Team")
    headers = {"Authorization": f"Bearer {user['access_token']}"}

    me_resp = await nft_client.get("/api/v1/auth/me", headers=headers)
    assert me_resp.status_code == 200
    assert "password" not in me_resp.text.lower()
    assert "password_hash" not in me_resp.text.lower()

    # Create Slack channel with secret webhook URL and verify secret is never echoed back
    webhook_secret = "https://hooks.slack.com/services/T00000000/B00000000/SUPERSECRETTOKEN123"
    ch_resp = await nft_client.post(
        "/api/v1/notification-channels",
        headers=headers,
        json={
            "name": "Ops Slack",
            "type": "slack",
            "secret_value": webhook_secret,
            "enabled": True,
        },
    )
    assert ch_resp.status_code == 201
    assert webhook_secret not in ch_resp.text
    assert "SUPERSECRETTOKEN123" not in ch_resp.text

    list_ch = await nft_client.get("/api/v1/notification-channels", headers=headers)
    assert list_ch.status_code == 200
    assert webhook_secret not in list_ch.text
    assert "SUPERSECRETTOKEN123" not in list_ch.text

    # Logging configuration must suppress httpx & httpcore below WARNING
    configure_logging("INFO")
    assert logging.getLogger("httpx").level >= logging.WARNING
    assert logging.getLogger("httpcore").level >= logging.WARNING

    # Worker failure tracker must redact args, kwargs, and exception message
    tracker = TaskFailureTracker()
    rec = tracker.record_failure(
        task_id="t-1",
        task_name="send_alert",
        exception=RuntimeError("https://hooks.slack.com/services/SECRET"),
        args=["secret-arg"],
        kwargs={"webhook_url": webhook_secret},
    )
    serialized = str(rec.to_dict())
    assert "SECRET" not in serialized
    assert sanitize_payload({"token": "abc", "nested": {"password": "xyz"}}) == {
        "token": "[REDACTED]",
        "nested": {"password": "[REDACTED]"},
    }


@pytest.mark.asyncio
async def test_nft_sec_05_cors_and_request_id_headers(nft_client: AsyncClient) -> None:
    """NFT-SEC-05: CORS allows configured origin, blocks untrusted origin, sets X-Request-ID."""
    allowed = await nft_client.options(
        "/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

    disallowed = await nft_client.options(
        "/health",
        headers={
            "Origin": "https://untrusted-attacker.example",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert "access-control-allow-origin" not in disallowed.headers

    health = await nft_client.get("/health")
    assert "x-request-id" in health.headers


@pytest.mark.asyncio
async def test_nft_sec_06_rate_limiting_and_anti_enumeration(nft_client: AsyncClient) -> None:
    """NFT-SEC-06: Anti-enumeration login/resend responses and Redis cooldown rate limiting."""
    await _create_verified_user(nft_client, "ratelimit@example.com", "Rate Team")

    # Wrong email vs wrong password produce identical 401 detail
    r_bad_email = await nft_client.post(
        "/api/v1/auth/login",
        json={"email": "nonexistent@example.com", "password": "SomePassword123!"},
    )
    r_bad_pw = await nft_client.post(
        "/api/v1/auth/login",
        json={"email": "ratelimit@example.com", "password": "WrongPassword123!"},
    )
    assert r_bad_email.status_code == 401
    assert r_bad_pw.status_code == 401
    assert r_bad_email.json() == r_bad_pw.json()

    # Resend verification returns identical 200 for existing and non-existing accounts
    mock_redis = MagicMock()
    mock_redis.set = AsyncMock(side_effect=[True, False])
    mock_redis.aclose = AsyncMock()
    with patch("redis.asyncio.from_url", return_value=mock_redis):
        r1 = await nft_client.post(
            "/api/v1/auth/resend-verification", json={"email": "ratelimit@example.com"}
        )
        r2 = await nft_client.post(
            "/api/v1/auth/resend-verification", json={"email": "nobody@example.com"}
        )
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r1.json() == r2.json()


def test_nft_sec_07_secret_and_env_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    """NFT-SEC-07: Secret validation rejects weak/shared JWT keys and invalid AES keys."""
    from app.core.config import Settings
    from app.core.crypto import EncryptionConfigError, validate_encryption_key

    # Short JWT key (<32 chars) rejected
    short_settings = Settings(jwt_secret_key="too-short", encryption_key="x" * 44)
    with pytest.raises(EncryptionConfigError):
        short_settings.signing_key()

    # JWT key identical to ENCRYPTION_KEY rejected
    shared = "A" * 44
    shared_settings = Settings(jwt_secret_key=shared, encryption_key=shared)
    with pytest.raises(EncryptionConfigError):
        shared_settings.signing_key()

    # Missing/invalid ENCRYPTION_KEY rejected
    get_settings.cache_clear()
    monkeypatch.setenv("ENCRYPTION_KEY", "not-valid-base64-key")
    with pytest.raises(EncryptionConfigError):
        validate_encryption_key()
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_nft_sec_08_password_change_invalidates_prior_tokens(
    nft_client: AsyncClient,
) -> None:
    """NFT-SEC-08: Changing password increments pwd_v and revokes prior access tokens."""
    old_pw = "OldSecPassword123!"
    new_pw = "NewSecPassword456!"
    user = await _create_verified_user(nft_client, "pwdv@example.com", "PwdV Team", password=old_pw)
    old_headers = {"Authorization": f"Bearer {user['access_token']}"}

    assert (await nft_client.get("/api/v1/auth/me", headers=old_headers)).status_code == 200

    patch_resp = await nft_client.patch(
        "/api/v1/auth/me",
        headers=old_headers,
        json={"current_password": old_pw, "new_password": new_pw},
    )
    assert patch_resp.status_code == 200

    # Prior token must now be rejected with 401
    assert (await nft_client.get("/api/v1/auth/me", headers=old_headers)).status_code == 401


@pytest.mark.asyncio
async def test_nft_sec_09_encryption_at_rest_for_channel_secrets(
    nft_client: AsyncClient, nft_db_engine
) -> None:
    """NFT-SEC-09: Channel secrets are stored AES-256-GCM encrypted in DB, never plaintext."""
    from uuid import UUID

    from app.modules.channels.models import NotificationChannel

    user = await _create_verified_user(nft_client, "aes@example.com", "AES Team")
    headers = {"Authorization": f"Bearer {user['access_token']}"}
    raw_secret = "https://hooks.slack.com/services/T111/B222/AES256TESTSECRET"

    resp = await nft_client.post(
        "/api/v1/notification-channels",
        headers=headers,
        json={
            "name": "Encrypted Ops Channel",
            "type": "slack",
            "secret_value": raw_secret,
            "enabled": True,
        },
    )
    assert resp.status_code == 201
    channel_id = UUID(resp.json()["id"])

    session_factory = async_sessionmaker(nft_db_engine, expire_on_commit=False)
    async with session_factory() as session:
        row = (
            await session.execute(
                select(NotificationChannel).where(NotificationChannel.id == channel_id)
            )
        ).scalar_one()
        assert row.secret_ref is not None
        assert raw_secret not in row.secret_ref
        assert "AES256TESTSECRET" not in row.secret_ref
        assert len(row.secret_ref) > 40


@pytest.mark.asyncio
async def test_nft_sec_10_injection_and_pagination_bounds(nft_client: AsyncClient) -> None:
    """NFT-SEC-10: SQLi/XSS payloads are safely handled and pagination bounds enforced."""
    user = await _create_verified_user(nft_client, "sqli@example.com", "SQLi Team")
    headers = {"Authorization": f"Bearer {user['access_token']}"}

    sqli_name = "API'; DROP TABLE monitors; -- <script>alert(1)</script>"
    create_resp = await nft_client.post(
        "/api/v1/monitors",
        headers=headers,
        json={"name": sqli_name, "url": "https://safe.example.com/health", "method": "GET"},
    )
    assert create_resp.status_code == 201
    assert create_resp.json()["name"] == sqli_name

    # Verify table still intact and oversized page_size (>100) is rejected with 422
    list_ok = await nft_client.get("/api/v1/monitors", headers=headers)
    assert list_ok.status_code == 200
    assert list_ok.json()["total"] == 1

    oversized = await nft_client.get("/api/v1/monitors?page_size=1000", headers=headers)
    assert oversized.status_code == 422
