"""Performance & controlled load tests (NFT-PERF-01 through NFT-PERF-06)."""

from __future__ import annotations

import asyncio
import math
import statistics
import time
from typing import Any

import pytest
from httpx import AsyncClient

from app.auth.tokens import create_email_verification_token


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return ordered[idx]


def _summarize(label: str, latencies_ms: list[float], total_seconds: float, errors: int) -> None:
    rps = len(latencies_ms) / total_seconds if total_seconds > 0 else 0.0
    p50 = _percentile(latencies_ms, 50)
    p95 = _percentile(latencies_ms, 95)
    p99 = _percentile(latencies_ms, 99)
    mean = statistics.mean(latencies_ms) if latencies_ms else 0.0
    print(
        f"\n[NFT-PERF] {label}: n={len(latencies_ms)} errors={errors} "
        f"throughput={rps:.1f} req/s mean={mean:.2f}ms p50={p50:.2f}ms "
        f"p95={p95:.2f}ms p99={p99:.2f}ms max={max(latencies_ms, default=0.0):.2f}ms"
    )


async def _signup_verify_login(client: AsyncClient, idx: int = 1) -> dict[str, Any]:
    email = f"perf-user-{idx}@example.com"
    password = "PerfPassword123!"
    signup_resp = await client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "full_name": f"Perf User {idx}",
            "password": password,
            "team_name": f"Perf Team {idx}",
        },
    )
    assert signup_resp.status_code == 201
    user_id = signup_resp.json()["user_id"]

    token = create_email_verification_token(str(user_id), email)
    verify_resp = await client.post("/api/v1/auth/verify-email", json={"token": token})
    assert verify_resp.status_code == 200
    tokens = verify_resp.json()
    return {
        "email": email,
        "password": password,
        "access_token": tokens["access_token"],
        "refresh_token": tokens["refresh_token"],
    }


@pytest.mark.asyncio
async def test_nft_perf_01_endpoint_latency_benchmarks(nft_client: AsyncClient) -> None:
    """NFT-PERF-01: Measure response times across core API endpoints."""
    # 1. Health endpoint (20 samples)
    health_ms: list[float] = []
    t0 = time.perf_counter()
    for _ in range(20):
        s = time.perf_counter()
        r = await nft_client.get("/health")
        health_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
    _summarize("GET /health (sequential x20)", health_ms, time.perf_counter() - t0, 0)
    assert _percentile(health_ms, 95) < 50.0

    # 2. Signup + verify + login timing
    s = time.perf_counter()
    user = await _signup_verify_login(nft_client, idx=1)
    signup_verify_ms = (time.perf_counter() - s) * 1000
    print(f"\n[NFT-PERF] Signup+Verify single flow: {signup_verify_ms:.2f}ms")

    headers = {"Authorization": f"Bearer {user['access_token']}"}

    login_ms: list[float] = []
    t0 = time.perf_counter()
    for _ in range(5):
        s = time.perf_counter()
        r = await nft_client.post(
            "/api/v1/auth/login",
            json={"email": user["email"], "password": user["password"]},
        )
        login_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
    _summarize("POST /api/v1/auth/login (bcrypt x5)", login_ms, time.perf_counter() - t0, 0)
    assert _percentile(login_ms, 95) < 3000.0

    # 3. Seed 50 monitors to measure list, detail, and dashboard under realistic dataset
    create_ms: list[float] = []
    monitor_ids: list[str] = []
    t0 = time.perf_counter()
    for i in range(50):
        s = time.perf_counter()
        r = await nft_client.post(
            "/api/v1/monitors",
            headers=headers,
            json={
                "name": f"Perf Monitor {i:02d}",
                "url": f"https://api-{i:02d}.example.com/health",
                "method": "GET",
                "check_interval_seconds": 30,
                "timeout_ms": 5000,
                "expected_status_code": 200,
            },
        )
        create_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 201
        monitor_ids.append(r.json()["id"])
    _summarize("POST /api/v1/monitors (x50)", create_ms, time.perf_counter() - t0, 0)
    assert _percentile(create_ms, 95) < 150.0

    # 4. GET /api/v1/auth/me (20 samples)
    me_ms: list[float] = []
    t0 = time.perf_counter()
    for _ in range(20):
        s = time.perf_counter()
        r = await nft_client.get("/api/v1/auth/me", headers=headers)
        me_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
    _summarize("GET /api/v1/auth/me (x20)", me_ms, time.perf_counter() - t0, 0)
    assert _percentile(me_ms, 95) < 100.0

    # 5. GET /api/v1/monitors (paginated over 50 monitors, 20 samples)
    list_ms: list[float] = []
    t0 = time.perf_counter()
    for _ in range(20):
        s = time.perf_counter()
        r = await nft_client.get("/api/v1/monitors?page=1&page_size=20", headers=headers)
        list_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
        assert r.json()["total"] == 50
    _summarize(
        "GET /api/v1/monitors?page=1&page_size=20 (x20)", list_ms, time.perf_counter() - t0, 0
    )
    assert _percentile(list_ms, 95) < 150.0

    # 6. GET /api/v1/monitors/{id} (20 samples)
    detail_ms: list[float] = []
    t0 = time.perf_counter()
    for i in range(20):
        s = time.perf_counter()
        r = await nft_client.get(f"/api/v1/monitors/{monitor_ids[i]}", headers=headers)
        detail_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
    _summarize("GET /api/v1/monitors/{id} (x20)", detail_ms, time.perf_counter() - t0, 0)
    assert _percentile(detail_ms, 95) < 100.0

    # 7. GET /api/v1/dashboard (20 samples across 50 monitors)
    dash_ms: list[float] = []
    t0 = time.perf_counter()
    for _ in range(20):
        s = time.perf_counter()
        r = await nft_client.get("/api/v1/dashboard", headers=headers)
        dash_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
    _summarize("GET /api/v1/dashboard (50 monitors x20)", dash_ms, time.perf_counter() - t0, 0)
    assert _percentile(dash_ms, 95) < 200.0

    # 8. GET /api/v1/incidents (20 samples)
    inc_ms: list[float] = []
    t0 = time.perf_counter()
    for _ in range(20):
        s = time.perf_counter()
        r = await nft_client.get("/api/v1/incidents", headers=headers)
        inc_ms.append((time.perf_counter() - s) * 1000)
        assert r.status_code == 200
    _summarize("GET /api/v1/incidents (x20)", inc_ms, time.perf_counter() - t0, 0)
    assert _percentile(inc_ms, 95) < 100.0


@pytest.mark.asyncio
async def test_nft_perf_02_controlled_concurrent_load(nft_client: AsyncClient) -> None:
    """NFT-PERF-02: Controlled concurrent load test (100 concurrent requests per endpoint)."""
    user = await _signup_verify_login(nft_client, idx=2)
    headers = {"Authorization": f"Bearer {user['access_token']}"}

    for i in range(10):
        r = await nft_client.post(
            "/api/v1/monitors",
            headers=headers,
            json={
                "name": f"Load Monitor {i}",
                "url": f"https://load-{i}.example.com/ping",
                "method": "GET",
            },
        )
        assert r.status_code == 201

    async def _hit(path: str, use_auth: bool = True) -> tuple[float, int]:
        s = time.perf_counter()
        resp = await nft_client.get(path, headers=headers if use_auth else None)
        return (time.perf_counter() - s) * 1000, resp.status_code

    # 100 concurrent /health requests
    t0 = time.perf_counter()
    results_health = await asyncio.gather(*[_hit("/health", use_auth=False) for _ in range(100)])
    dur_health = time.perf_counter() - t0
    lat_health = [x[0] for x in results_health]
    err_health = sum(1 for _, code in results_health if code != 200)
    _summarize("Concurrent GET /health (100 concurrent)", lat_health, dur_health, err_health)
    assert err_health == 0
    assert _percentile(lat_health, 95) < 2000.0

    # 100 concurrent authenticated /api/v1/monitors requests
    t0 = time.perf_counter()
    results_mon = await asyncio.gather(*[_hit("/api/v1/monitors") for _ in range(100)])
    dur_mon = time.perf_counter() - t0
    lat_mon = [x[0] for x in results_mon]
    err_mon = sum(1 for _, code in results_mon if code != 200)
    _summarize("Concurrent GET /api/v1/monitors (100 concurrent)", lat_mon, dur_mon, err_mon)
    assert err_mon == 0
    assert _percentile(lat_mon, 95) < 5000.0

    # 100 concurrent authenticated /api/v1/dashboard requests
    t0 = time.perf_counter()
    results_dash = await asyncio.gather(*[_hit("/api/v1/dashboard") for _ in range(100)])
    dur_dash = time.perf_counter() - t0
    lat_dash = [x[0] for x in results_dash]
    err_dash = sum(1 for _, code in results_dash if code != 200)
    _summarize("Concurrent GET /api/v1/dashboard (100 concurrent)", lat_dash, dur_dash, err_dash)
    assert err_dash == 0
    assert _percentile(lat_dash, 95) < 5000.0


@pytest.mark.asyncio
async def test_nft_perf_03_dashboard_scaling_with_monitor_count(nft_client: AsyncClient) -> None:
    """NFT-PERF-03: Measure dashboard latency scaling across 10, 50, and 100 monitors."""
    user = await _signup_verify_login(nft_client, idx=3)
    headers = {"Authorization": f"Bearer {user['access_token']}"}

    created = 0
    for target_count in (10, 50, 100):
        while created < target_count:
            r = await nft_client.post(
                "/api/v1/monitors",
                headers=headers,
                json={
                    "name": f"Scale Monitor {created:03d}",
                    "url": f"https://scale-{created:03d}.example.com/health",
                    "method": "GET",
                },
            )
            assert r.status_code == 201
            created += 1

        latencies: list[float] = []
        t0 = time.perf_counter()
        for _ in range(15):
            s = time.perf_counter()
            resp = await nft_client.get("/api/v1/dashboard", headers=headers)
            latencies.append((time.perf_counter() - s) * 1000)
            assert resp.status_code == 200
            assert len(resp.json()["monitors"]) == target_count
        _summarize(
            f"GET /api/v1/dashboard ({target_count} monitors x15)",
            latencies,
            time.perf_counter() - t0,
            0,
        )
        assert _percentile(latencies, 95) < 300.0


@pytest.mark.asyncio
async def test_nft_perf_04_check_history_results_query_performance(
    nft_client: AsyncClient, nft_db_engine
) -> None:
    """NFT-PERF-04: Measure GET /monitors/{id}/results with 200 seeded check records (NFR2)."""
    from datetime import UTC, datetime, timedelta
    from uuid import UUID, uuid4

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.modules.results.models import HealthCheckResult

    user = await _signup_verify_login(nft_client, idx=4)
    headers = {"Authorization": f"Bearer {user['access_token']}"}

    create_resp = await nft_client.post(
        "/api/v1/monitors",
        headers=headers,
        json={
            "name": "History Perf API",
            "url": "https://hist.example.com/health",
            "method": "GET",
        },
    )
    assert create_resp.status_code == 201
    monitor_id = create_resp.json()["id"]

    # Seed 200 historical check records over the last 30 days
    base_time = datetime.now(UTC)
    session_factory = async_sessionmaker(nft_db_engine, expire_on_commit=False)
    async with session_factory() as session:
        for i in range(200):
            session.add(
                HealthCheckResult(
                    id=uuid4(),
                    monitor_id=UUID(monitor_id),
                    checked_at=base_time - timedelta(minutes=i * 5),
                    status="healthy" if i % 10 != 0 else "failing",
                    http_status_code=200 if i % 10 != 0 else 503,
                    response_time_ms=45 + (i % 30),
                )
            )
        await session.commit()

    latencies: list[float] = []
    t0 = time.perf_counter()
    for _ in range(20):
        s = time.perf_counter()
        resp = await nft_client.get(
            f"/api/v1/monitors/{monitor_id}/results?page=1&page_size=20",
            headers=headers,
        )
        latencies.append((time.perf_counter() - s) * 1000)
        assert resp.status_code == 200
        assert resp.json()["total"] == 200
    _summarize(
        "GET /api/v1/monitors/{id}/results (200 rows x20)", latencies, time.perf_counter() - t0, 0
    )
    assert _percentile(latencies, 95) < 150.0
