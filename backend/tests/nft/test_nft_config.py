"""Configuration and Deployment Consistency NFTs (NFT-CFG-01 through NFT-CFG-03)."""

from __future__ import annotations

from pathlib import Path

import pytest
from httpx import AsyncClient

from app.core.config import Settings

_REPO_ROOT = Path(__file__).resolve().parents[3]


def test_nft_cfg_01_env_example_parity_and_no_committed_secrets() -> None:
    """NFT-CFG-01: Every Settings field is declared in backend/.env.example without real secrets."""
    env_example = _REPO_ROOT / "backend" / ".env.example"
    assert env_example.exists()

    declared_keys: dict[str, str] = {}
    for raw_line in env_example.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        declared_keys[k.strip()] = v.strip()

    expected_keys = {name.upper() for name in Settings.model_fields}
    missing = expected_keys - set(declared_keys)
    assert not missing, f"Missing keys in backend/.env.example: {sorted(missing)}"

    # Sensitive keys must remain blank in .env.example
    for secret_key in (
        "ENCRYPTION_KEY",
        "JWT_SECRET_KEY",
        "GEMINI_API_KEY",
        "LLM_API_KEY",
        "GOOGLE_CLIENT_SECRET",
        "GMAIL_CLIENT_SECRET",
        "GMAIL_REFRESH_TOKEN",
    ):
        assert declared_keys[secret_key] == "", f"{secret_key} must be blank in .env.example"


def test_nft_cfg_02_docker_compose_services_and_healthchecks() -> None:
    """NFT-CFG-02: Verify docker-compose.yml defines all 6 services and healthchecks."""
    compose_text = (_REPO_ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    for service in ("postgres:", "redis:", "backend:", "worker:", "beat:", "frontend:"):
        assert service in compose_text, f"Missing service {service} in docker-compose.yml"
    assert "healthcheck:" in compose_text
    assert "http://127.0.0.1:8000/health" in compose_text


@pytest.mark.asyncio
async def test_nft_cfg_03_safe_defaults_and_health_liveness(nft_client: AsyncClient) -> None:
    """NFT-CFG-03: Default Settings keep AI disabled and /health reports process liveness."""
    defaults = Settings()
    assert defaults.llm_enabled is False
    assert defaults.jwt_algorithm == "HS256"
    assert defaults.access_token_expire_minutes == 15
    assert defaults.refresh_token_expire_days == 7

    resp = await nft_client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_nft_cfg_05_vercel_same_origin_rewrites_consistent() -> None:
    """NFT-CFG-05: vercel.json routes /api/:path* and /health to FastAPI with same-origin build."""
    import json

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
