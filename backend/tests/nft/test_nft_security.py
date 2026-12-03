"""Security Non-Functional Tests using Pytest (Phase 3)."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from jose import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.auth.tokens import create_email_verification_token
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.models import TeamMembership, TeamRole, User
from app.modules.channels.models import NotificationChannel
from app.modules.importer.ssrf import is_safe_url


async def _create_verified_user(
    client: AsyncClient,
    email: str,
    team_name: str,
    password: str = "SecPassword123!",
) -> dict[str, str]:
    signup = await client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "full_name": "Security Test User",
            "password": password,
            "team_name": team_name,
        },
    )
    assert signup.status_code == 201
    user_id = signup.json()["user_id"]
    verify_token = create_email_verification_token(str(user_id), email)
    verify = await client.post("/api/v1/auth/verify-email", json={"token": verify_token})
    assert verify.status_code == 200
    tokens = verify.json()
    return {
        "user_id": str(user_id),
        "access_token": tokens["access_token"],
        "refresh_token": tokens["refresh_token"],
    }


@pytest.mark.asyncio
async def test_nft_sec_01_authentication_and_jwt_validation(nft_client: AsyncClient) -> None:
    """NFT-SEC-01: Reject unauthenticated calls, wrong token types, forged and expired JWTs."""
    protected_paths = [
        "/api/v1/auth/me",
        "/api/v1/monitors",
        "/api/v1/notification-channels",
        "/api/v1/incidents",
        "/api/v1/dashboard",
        "/api/v1/team/members",
    ]
    for path in protected_paths:
        resp = await nft_client.get(path)
        assert resp.status_code in (401, 403)

    user = await _create_verified_user(nft_client, "sec01@example.com", "Sec Team 1")

    # Refresh token cannot be used as access token, and vice versa
    assert (
        await nft_client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {user['refresh_token']}"},
        )
    ).status_code == 401
    assert (
        await nft_client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": user["access_token"]},
        )
    ).status_code == 401

    settings = get_settings()
    forged = jwt.encode(
        {
            "sub": user["user_id"],
            "type": "access",
            "pwd_v": 1,
            "exp": datetime.now(UTC) + timedelta(minutes=15),
        },
        "wrong-signing-key-that-must-be-rejected-32",
        algorithm=settings.jwt_algorithm,
    )
    assert (
        await nft_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {forged}"})
    ).status_code == 401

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


@pytest.mark.asyncio
async def test_nft_sec_02_rbac_and_cross_team_isolation(
    nft_client: AsyncClient, nft_db_engine
) -> None:
    """NFT-SEC-02: Enforce RBAC roles (admin/operator/read_only) and cross-team 404 isolation."""
    admin_a = await _create_verified_user(nft_client, "admin-a@example.com", "Team A")
    admin_b = await _create_verified_user(nft_client, "admin-b@example.com", "Team B")
    ro_u = await _create_verified_user(nft_client, "ro-a@example.com", "RO Temp")
    op_u = await _create_verified_user(nft_client, "op-a@example.com", "OP Temp")

    headers_a = {"Authorization": f"Bearer {admin_a['access_token']}"}
    headers_b = {"Authorization": f"Bearer {admin_b['access_token']}"}

    m_resp = await nft_client.post(
        "/api/v1/monitors",
        headers=headers_a,
        json={"name": "Team A API", "url": "https://a.example.com/health", "method": "GET"},
    )
    assert m_resp.status_code == 201
    monitor_id = m_resp.json()["id"]

    # Cross-team access must return 404 (not 403) to prevent resource enumeration
    assert (
        await nft_client.get(f"/api/v1/monitors/{monitor_id}", headers=headers_b)
    ).status_code == 404
    assert (
        await nft_client.patch(
            f"/api/v1/monitors/{monitor_id}", headers=headers_b, json={"name": "Other"}
        )
    ).status_code == 404
    assert (
        await nft_client.delete(f"/api/v1/monitors/{monitor_id}", headers=headers_b)
    ).status_code == 404

    # Assign read_only and operator memberships to Team A as their newest active team
    session_factory = async_sessionmaker(nft_db_engine, expire_on_commit=False)
    async with session_factory() as session:
        admin_user = (
            await session.execute(select(User).where(User.email == "admin-a@example.com"))
        ).scalar_one()
        team_id = (
            await session.execute(
                select(TeamMembership.team_id).where(TeamMembership.user_id == admin_user.id)
            )
        ).scalar_one()
        ro_user = (
            await session.execute(select(User).where(User.email == "ro-a@example.com"))
        ).scalar_one()
        op_user = (
            await session.execute(select(User).where(User.email == "op-a@example.com"))
        ).scalar_one()
        future_ts = datetime.now(UTC) + timedelta(seconds=10)
        session.add(
            TeamMembership(
                id=uuid4(),
                team_id=team_id,
                user_id=ro_user.id,
                role=TeamRole.read_only,
                created_at=future_ts,
            )
        )
        session.add(
            TeamMembership(
                id=uuid4(),
                team_id=team_id,
                user_id=op_user.id,
                role=TeamRole.operator,
                created_at=future_ts,
            )
        )
        await session.commit()

    headers_ro = {"Authorization": f"Bearer {ro_u['access_token']}"}
    headers_op = {"Authorization": f"Bearer {op_u['access_token']}"}

    assert (await nft_client.get("/api/v1/monitors", headers=headers_ro)).status_code == 200
    assert (
        await nft_client.post(
            "/api/v1/monitors",
            headers=headers_ro,
            json={"name": "RO Write", "url": "https://ro.example.com", "method": "GET"},
        )
    ).status_code == 403
    assert (
        await nft_client.get("/api/v1/notification-channels", headers=headers_ro)
    ).status_code == 403
    assert (await nft_client.get("/api/v1/team/members", headers=headers_ro)).status_code == 403

    assert (
        await nft_client.get("/api/v1/notification-channels", headers=headers_op)
    ).status_code == 200
    assert (
        await nft_client.delete(f"/api/v1/monitors/{monitor_id}", headers=headers_op)
    ).status_code == 403


@pytest.mark.asyncio
async def test_nft_sec_03_input_validation_redaction_and_ssrf(nft_client: AsyncClient) -> None:
    """NFT-SEC-03: Validation errors redact secrets; SSRF blocks internal URLs; bounds enforced."""
    short_pw = "abc"
    val_resp = await nft_client.post(
        "/api/v1/auth/signup",
        json={
            "email": "val@example.com",
            "full_name": "Val User",
            "password": short_pw,
            "team_name": "Val Team",
        },
    )
    assert val_resp.status_code == 422
    assert "VALIDATION_ERROR" in val_resp.text
    assert '"[REDACTED]"' in val_resp.text
    assert f'"{short_pw}"' not in val_resp.text

    for unsafe_url in (
        "http://127.0.0.1:8000/health",
        "http://localhost:5432/",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/internal",
        "http://[::1]:8000/",
        "http://service.internal/api",
        "file:///etc/passwd",
        "gopher://127.0.0.1:6379/_INFO",
    ):
        safe, reason = is_safe_url(unsafe_url)
        assert safe is False
        assert reason

    assert is_safe_url("https://api.github.com/zen")[0] is True

    user = await _create_verified_user(nft_client, "bounds@example.com", "Bounds Team")
    headers = {"Authorization": f"Bearer {user['access_token']}"}
    assert (
        await nft_client.get("/api/v1/monitors?page_size=1000", headers=headers)
    ).status_code == 422


@pytest.mark.asyncio
async def test_nft_sec_04_sensitive_data_protection_and_cors(
    nft_client: AsyncClient, nft_db_engine
) -> None:
    """NFT-SEC-04: Omit secrets in responses/DB/logs, enforce CORS, and revoke old tokens."""
    old_pw = "OldSecPassword123!"
    new_pw = "NewSecPassword456!"
    user = await _create_verified_user(
        nft_client, "sec04@example.com", "Sec Team 4", password=old_pw
    )
    headers = {"Authorization": f"Bearer {user['access_token']}"}

    me_resp = await nft_client.get("/api/v1/auth/me", headers=headers)
    assert me_resp.status_code == 200
    assert "password" not in me_resp.text.lower()

    webhook_secret = "https://hooks.slack.com/services/T111/B222/SECRETTOKEN999"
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
    assert "SECRETTOKEN999" not in ch_resp.text

    # Verify secret_ref in DB is AES-256-GCM ciphertext, not plaintext
    channel_id = UUID(ch_resp.json()["id"])
    session_factory = async_sessionmaker(nft_db_engine, expire_on_commit=False)
    async with session_factory() as session:
        row = (
            await session.execute(
                select(NotificationChannel).where(NotificationChannel.id == channel_id)
            )
        ).scalar_one()
        assert row.secret_ref is not None
        assert "SECRETTOKEN999" not in row.secret_ref
        assert len(row.secret_ref) > 40

    # Verify httpx logger suppressed below WARNING so webhook URLs are not logged
    configure_logging("INFO")
    assert logging.getLogger("httpx").level >= logging.WARNING

    # CORS allows configured origin and blocks untrusted origin
    allowed = await nft_client.options(
        "/health",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"
    disallowed = await nft_client.options(
        "/health",
        headers={"Origin": "https://untrusted.example", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in disallowed.headers

    # Password change revokes prior access token immediately
    assert (
        await nft_client.patch(
            "/api/v1/auth/me",
            headers=headers,
            json={"current_password": old_pw, "new_password": new_pw},
        )
    ).status_code == 200
    assert (await nft_client.get("/api/v1/auth/me", headers=headers)).status_code == 401
