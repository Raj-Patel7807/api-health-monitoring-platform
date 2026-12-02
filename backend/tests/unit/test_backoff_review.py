"""Regression tests for recovery scheduling and short monitor intervals (PR #44)."""

from datetime import UTC, datetime, timedelta

from app.modules.monitors.backoff import (
    MAX_BACKOFF_INTERVAL_SECONDS,
    apply_failure_backoff,
    calculate_exponential_backoff,
    reset_monitor_backoff,
    update_monitor_backoff,
)
from app.modules.monitors.models import Monitor


def test_short_interval_uses_user_setting_instead_of_sixty_seconds() -> None:
    monitor = Monitor(check_interval_seconds=5, consecutive_failures=1)
    now = datetime(2026, 10, 14, 12, 0, tzinfo=UTC)

    assert apply_failure_backoff(monitor, now=now) == 10
    assert monitor.current_interval_seconds == 10
    assert monitor.backoff_until == now + timedelta(seconds=10)


def test_recovery_replaces_old_backoff_schedule() -> None:
    now = datetime(2026, 10, 14, 12, 0, tzinfo=UTC)
    monitor = Monitor(
        check_interval_seconds=60,
        current_interval_seconds=480,
        next_check_at=now + timedelta(seconds=480),
        backoff_until=now + timedelta(seconds=480),
    )

    reset_monitor_backoff(monitor, now=now)

    assert monitor.current_interval_seconds == 60
    assert monitor.backoff_until is None
    assert monitor.next_check_at == now + timedelta(seconds=60)


def test_healthy_update_propagates_recovery_time() -> None:
    now = datetime(2026, 10, 14, 12, 0, tzinfo=UTC)
    monitor = Monitor(
        check_interval_seconds=30,
        current_interval_seconds=240,
        next_check_at=now + timedelta(seconds=240),
        backoff_until=now + timedelta(seconds=240),
    )

    update_monitor_backoff(monitor, is_healthy=True, now=now)

    assert monitor.current_interval_seconds == 30
    assert monitor.backoff_until is None
    assert monitor.next_check_at == now + timedelta(seconds=30)


def test_backoff_caps_exact_24h_and_max_exponent() -> None:
    assert MAX_BACKOFF_INTERVAL_SECONDS == 86400
    assert calculate_exponential_backoff(60, 20) == 86400
    # Exponent is capped at 20 even when max_interval_seconds allows higher values.
    assert calculate_exponential_backoff(1, 25, max_interval_seconds=10_000_000) == 2**20


def test_reset_monitor_backoff_preserves_existing_schedule_when_already_healthy() -> None:
    now = datetime(2026, 10, 14, 12, 0, tzinfo=UTC)
    existing_next = now + timedelta(seconds=17)
    monitor = Monitor(
        check_interval_seconds=60,
        current_interval_seconds=60,
        next_check_at=existing_next,
        backoff_until=None,
    )

    reset_monitor_backoff(monitor, now=now)

    assert monitor.next_check_at == existing_next
    assert monitor.current_interval_seconds == 60
    assert monitor.backoff_until is None


def test_reset_monitor_backoff_triggers_on_each_recovery_condition_independently() -> None:
    now = datetime(2026, 10, 14, 12, 0, tzinfo=UTC)
    stale_next = now + timedelta(seconds=300)

    # 1. Only next_check_at is None
    m_missing_next = Monitor(
        check_interval_seconds=45,
        current_interval_seconds=45,
        next_check_at=None,
        backoff_until=None,
    )
    reset_monitor_backoff(m_missing_next, now=now)
    assert m_missing_next.next_check_at == now + timedelta(seconds=45)

    # 2. Only current_interval_seconds differs from check_interval_seconds
    m_diff_interval = Monitor(
        check_interval_seconds=45,
        current_interval_seconds=180,
        next_check_at=stale_next,
        backoff_until=None,
    )
    reset_monitor_backoff(m_diff_interval, now=now)
    assert m_diff_interval.next_check_at == now + timedelta(seconds=45)
    assert m_diff_interval.current_interval_seconds == 45

    # 3. Only backoff_until is set
    m_with_backoff = Monitor(
        check_interval_seconds=45,
        current_interval_seconds=45,
        next_check_at=stale_next,
        backoff_until=now + timedelta(seconds=90),
    )
    reset_monitor_backoff(m_with_backoff, now=now)
    assert m_with_backoff.next_check_at == now + timedelta(seconds=45)
    assert m_with_backoff.backoff_until is None
