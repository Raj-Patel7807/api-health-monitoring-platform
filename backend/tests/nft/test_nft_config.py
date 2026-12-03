"""Configuration Non-Functional Tests using Pytest (Phase 5)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from httpx import AsyncClient

from app.core.config import Settings, get_settings
from app.core.crypto import EncryptionConfigError, validate_encryption_key

_REPO_ROOT = Path(__file__).resolve().parents[3]


def test_nft_cfg_01_env_example_consistency_and_no_secrets() -> None:
    """NFT-CFG-01: .env.example declares all Settings fields with blank secret placeholders."""
    env_example = _REPO_ROOT / "backend" / ".env.example"
    assert env_example.exists()

    declared: dict[str, str] = {}
    for raw in env_example.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        declared[k.strip()] = v.strip()

    expected = {name.upper() for name in Settings.model_fields}
    missing = expected - set(declared)
    assert not missing, f"Missing keys in backend/.env.example: {sorted(missing)}"

    for secret_key in (
        "ENCRYPTION_KEY",
        "JWT_SECRET_KEY",
        "GEMINI_API_KEY",
        "LLM_API_KEY",
        "GOOGLE_CLIENT_SECRET",
        "GMAIL_CLIENT_SECRET",
        "GMAIL_REFRESH_TOKEN",
    ):
        assert declared[secret_key] == "", f"{secret_key} must remain blank in .env.example"


def test_nft_cfg_02_safe_defaults_and_invalid_secret_rejection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """NFT-CFG-02: Verify safe defaults and rejection of missing/weak/shared secrets."""
    defaults = Settings(_env_file=None)  # type: ignore[call-arg]
    assert defaults.llm_enabled is False
    assert defaults.jwt_algorithm == "HS256"
    assert defaults.access_token_expire_minutes == 15
    assert defaults.refresh_token_expire_days == 7
    assert defaults.cors_origin_list == ["http://localhost:5173"]

    custom_cors = Settings(_env_file=None, cors_origins="http://a.test, https://b.test ")  # type: ignore[call-arg]
    assert custom_cors.cors_origin_list == ["http://a.test", "https://b.test"]

    with pytest.raises(EncryptionConfigError):
        Settings(_env_file=None, jwt_secret_key="short", encryption_key="x" * 44).signing_key()  # type: ignore[call-arg]

    same = "A" * 44
    with pytest.raises(EncryptionConfigError):
        Settings(_env_file=None, jwt_secret_key=same, encryption_key=same).signing_key()  # type: ignore[call-arg]

    get_settings.cache_clear()
    monkeypatch.setenv("ENCRYPTION_KEY", "invalid-base64-key")
    with pytest.raises(EncryptionConfigError):
        validate_encryption_key()
    get_settings.cache_clear()


def test_nft_cfg_03_docker_compose_and_vercel_static_validation() -> None:
    """NFT-CFG-03: Static validation of docker-compose.yml services and vercel.json rewrites."""
    compose_text = (_REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    for service in ("postgres:", "redis:", "backend:", "worker:", "beat:", "frontend:"):
        assert service in compose_text, f"Missing service {service}"
    assert "healthcheck:" in compose_text
    assert "http://127.0.0.1:8000/health" in compose_text

    vercel_cfg = json.loads((_REPO_ROOT / "vercel.json").read_text(encoding="utf-8"))
    assert vercel_cfg["services"]["web"]["buildCommand"] == "VITE_API_BASE_URL='' npm run build"
    rewrites = {
        (
            r["source"],
            r["destination"].get("service")
            if isinstance(r["destination"], dict)
            else r["destination"],
        )
        for r in vercel_cfg["rewrites"]
    }
    assert ("/api/:path*", "api") in rewrites
    assert ("/health", "api") in rewrites


@pytest.mark.asyncio
async def test_nft_cfg_04_health_liveness_independent_of_services(
    nft_client: AsyncClient,
) -> None:
    """NFT-CFG-04: /health reports liveness without requiring DB, Redis, or LLM."""
    resp = await nft_client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}
