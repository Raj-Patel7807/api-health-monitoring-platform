import { ContentBoundary } from "../components/ContentBoundary";
import { LoadingRows, ErrorNotice } from "../components/PageFeedback";
import { TickNumber } from "../components/TickNumber";
import { SetupChecklist } from "../components/SetupChecklist";
import { FleetSnapshot } from "../components/FleetSnapshot";
/**
 * DashboardPage — S4-F1 (US-13)
 *
 * Shows:
 *  - 5 summary cards: total monitors, healthy, failing, unknown, open incidents
 *  - A table of all monitors sorted failing-first with:
 *      • name + URL (links to /monitors/:id)
 *      • status badge (Healthy / Failing / Unknown — color + text label)
 *      • last-checked time in local time with UTC tooltip; "—" when missing
 *      • open incident link to /incidents/:id when applicable
 *  - Loading skeleton, empty state, and error state with retry
 *  - Background refresh every 30 seconds (refetchInterval)
 */

import { lazy, memo, Suspense, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getDashboardData, ApiError } from "../../lib/dashboardApi";
import type {
    DashboardMonitorRow,
    DashboardSummary,
} from "../../lib/dashboardApi";
import type { MonitorHealthStatus } from "../../lib/dashboard";
import { useCurrentRole } from "../hooks/useCurrentRole";
import "./dashboard.css";

const FleetAnalysis = lazy(() =>
    import("../components/FleetAnalysis").then((m) => ({
        default: m.FleetAnalysis,
    })),
);
const Constellation = lazy(() =>
    import("../components/Constellation").then((m) => ({
        default: m.Constellation,
    })),
);

// ── Helpers ─────────────────────────────────────────────────────────────────

function formatLocalTime(
    iso: string | null,
): { local: string; utc: string } | null {
    if (!iso) return null;
    try {
        const date = new Date(iso);
        const local = new Intl.DateTimeFormat(undefined, {
            dateStyle: "short",
            timeStyle: "short",
        }).format(date);
        const utc = new Intl.DateTimeFormat("en-US", {
            timeZone: "UTC",
            dateStyle: "short",
            timeStyle: "short",
        }).format(date);
        return { local, utc };
    } catch {
        return null;
    }
}

// ── Sub-components ───────────────────────────────────────────────────────────

type SummaryCardProps = {
    label: string;
    value: number;
    variant?: "healthy" | "failing" | "incidents" | "default";
};

const SummaryCard = memo(function SummaryCard({
    label,
    value,
    variant = "default",
}: SummaryCardProps) {
    return (
        <div
            className={`dashboard-summary-card${variant !== "default" ? ` dashboard-summary-card--${variant}` : ""}`}
            data-testid={`summary-card-${label.toLowerCase().replace(/\s+/g, "-")}`}
        >
            <p className="dashboard-card-label">
                <span aria-hidden="true" />
                {label}
            </p>
            <p
                className={`dashboard-card-value${variant !== "default" ? ` dashboard-card-value--${variant}` : ""}`}
                aria-label={`${label}: ${value}`}
            >
                <TickNumber value={value} />
            </p>
        </div>
    );
});

type StatusBadgeProps = {
    health: MonitorHealthStatus;
};

const BADGE_LABELS: Record<MonitorHealthStatus, string> = {
    healthy: "Healthy",
    failing: "Failing",
    unknown: "Unknown",
};

function StatusBadge({ health }: StatusBadgeProps) {
    const badge = useRef<HTMLSpanElement>(null);
    const previous = useRef(health);
    useEffect(() => {
        if (
            previous.current !== health &&
            window.matchMedia?.("(prefers-reduced-motion: no-preference)")
                .matches
        ) {
            badge.current?.animate?.(
                [
                    { outline: "2px solid currentColor" },
                    { outline: "2px solid transparent" },
                ],
                { duration: 180 },
            );
        }
        previous.current = health;
    }, [health]);
    return (
        <span
            ref={badge}
            className={`dashboard-badge dashboard-badge--${health}`}
            aria-label={`Status: ${BADGE_LABELS[health]}`}
        >
            <span className="dashboard-badge-dot" aria-hidden="true" />
            {BADGE_LABELS[health]}
        </span>
    );
}

type LastCheckedCellProps = {
    iso: string | null;
};

function LastCheckedCell({ iso }: LastCheckedCellProps) {
    const formatted = formatLocalTime(iso);

    if (!formatted) {
        return (
            <span
                className="dashboard-cell-time-dash"
                aria-label="Last checked: not yet"
            >
                —
            </span>
        );
    }

    return (
        <time
            className="dashboard-cell-time"
            dateTime={iso!}
            title={`UTC: ${formatted.utc}`}
        >
            {formatted.local}
        </time>
    );
}

// ── Summary skeleton (loading) ───────────────────────────────────────────────

function SummarySkeleton() {
    return (
        <div className="dashboard-skeleton-cards" aria-hidden="true">
            {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="dashboard-skeleton-card" />
            ))}
        </div>
    );
}

// ── Summary cards ────────────────────────────────────────────────────────────

type SummaryCardsProps = { summary: DashboardSummary };

function SummaryCards({ summary }: SummaryCardsProps) {
    return (
        <section
            className="dashboard-summary-grid"
            aria-label="Health summary"
            data-testid="summary-cards"
        >
            <SummaryCard
                label="Total Monitors"
                value={summary.total}
                variant="default"
            />
            <SummaryCard
                label="Healthy"
                value={summary.healthy}
                variant="healthy"
            />
            <SummaryCard
                label="Failing"
                value={summary.failing}
                variant="failing"
            />
            <SummaryCard
                label="Unknown"
                value={summary.unknown}
                variant="default"
            />
            <SummaryCard
                label="Open Incidents"
                value={summary.openIncidents}
                variant="incidents"
            />
        </section>
    );
}

// ── Monitor table ─────────────────────────────────────────────────────────────

type MonitorTableProps = { rows: DashboardMonitorRow[] };

function MonitorTable({ rows }: MonitorTableProps) {
    const { isReadOnly } = useCurrentRole();
    if (rows.length === 0) {
        return (
            <div className="dashboard-state-box" data-testid="empty-state">
                <h2>No monitors yet</h2>
                <p>Start tracking your endpoints to see their health here.</p>
                {!isReadOnly && (
                    <Link
                        to="/monitors/new"
                        className="dashboard-button dashboard-button--primary"
                        data-testid="add-first-monitor-link"
                    >
                        Add your first monitor
                    </Link>
                )}
            </div>
        );
    }

    return (
        <div className="dashboard-table-container">
            <table role="table" data-stack className="dashboard-table">
                <caption className="dashboard-sr-only">
                    Monitor health overview
                </caption>
                <thead role="rowgroup">
                    <tr role="row">
                        <th role="columnheader" scope="col">
                            Monitor
                        </th>
                        <th role="columnheader" scope="col">
                            Status
                        </th>
                        <th role="columnheader" scope="col">
                            Last Checked
                        </th>
                        <th role="columnheader" scope="col">
                            Response
                        </th>
                        <th role="columnheader" scope="col">
                            Incident
                        </th>
                    </tr>
                </thead>
                <tbody role="rowgroup">
                    {rows.map((row) => (
                        <tr
                            role="row"
                            key={row.id}
                            data-testid={`monitor-row-${row.id}`}
                        >
                            {/* Name + URL */}
                            <td role="cell" data-label="Monitor">
                                <div className="dashboard-cell-name">
                                    <Link
                                        to={`/monitors/${row.id}`}
                                        state={{ source: "dashboard" }}
                                        className="dashboard-cell-name-link"
                                        aria-label={`View monitor ${row.name}`}
                                    >
                                        {row.name}
                                    </Link>
                                    <span className="dashboard-cell-url">
                                        {row.url}
                                    </span>
                                </div>
                            </td>

                            {/* Health badge — color + text label (not color-only) */}
                            <td role="cell" data-label="Status">
                                <StatusBadge health={row.health} />
                                {row.paused && (
                                    <small className="paused-note">
                                        Paused
                                    </small>
                                )}
                            </td>

                            {/* Last checked — local time with UTC tooltip; "—" if null */}
                            <td role="cell" data-label="Last checked">
                                <LastCheckedCell iso={row.lastCheckedAt} />
                            </td>

                            {/* Response time */}
                            <td role="cell" data-label="Response">
                                {row.lastResponseTimeMs !== null ? (
                                    <span className="dashboard-cell-rt">
                                        {row.lastResponseTimeMs} ms
                                    </span>
                                ) : (
                                    <span
                                        className="dashboard-cell-time-dash"
                                        aria-label="Response time: not available"
                                    >
                                        —
                                    </span>
                                )}
                            </td>

                            {/* Open incident link */}
                            <td role="cell" data-label="Incident">
                                {row.openIncidentId ? (
                                    <Link
                                        to={`/incidents/${row.openIncidentId}`}
                                        state={{ source: "dashboard" }}
                                        className="dashboard-incident-link"
                                        aria-label={`View open incident for ${row.name}`}
                                    >
                                        Open incident ↗
                                    </Link>
                                ) : (
                                    <span className="dashboard-no-incident">
                                        —
                                    </span>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export function DashboardPage() {
    const navigate = useNavigate();
    const { isReadOnly } = useCurrentRole();

    const { data, dataUpdatedAt, isLoading, isError, error, refetch } =
        useQuery({
            queryKey: ["dashboard"],
            queryFn: getDashboardData,
            // Refresh every 30 seconds in the background without flicker
            refetchInterval: 30_000,
            refetchIntervalInBackground: false,
            // Keep previous data visible during refresh to avoid flicker
            placeholderData: keepPreviousData,
        });

    // Redirect to login on 401
    useEffect(() => {
        if (error instanceof ApiError && error.status === 401) {
            navigate("/login", { replace: true });
        }
    }, [error, navigate]);

    return (
        <main className="dashboard-page">
            {/* Page header */}
            <header className="dashboard-header">
                <div className="dashboard-header-text">
                    <h1>Dashboard</h1>
                    <p className="dashboard-subtitle">
                        Monitor endpoint health and investigate open incidents.
                    </p>
                </div>
                <div className="dashboard-header-actions">
                    <div className="dashboard-refresh-info" aria-live="polite">
                        <span
                            className="dashboard-refresh-dot"
                            data-stale={isError}
                            aria-hidden="true"
                        />
                        {dataUpdatedAt
                            ? "Updated " +
                              new Date(dataUpdatedAt).toLocaleTimeString()
                            : "Refreshes every 30s"}
                    </div>
                    {!isReadOnly && !!data?.rows.length && (
                        <Link
                            to="/monitors/new"
                            className="dashboard-button dashboard-button--primary"
                        >
                            <svg
                                width="15"
                                height="15"
                                viewBox="0 0 16 16"
                                fill="none"
                                aria-hidden="true"
                            >
                                <path
                                    d="M3 8h10M8 3v10"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                />
                            </svg>
                            Add monitor
                        </Link>
                    )}
                </div>
            </header>

            {/* Loading skeleton for summary cards */}
            {isLoading && !data && <SummarySkeleton />}

            {/* Summary cards (shown once data is available; kept during background refresh) */}
            {data && <SummaryCards summary={data.summary} />}

            {isError && data && (
                <p role="alert" className="refresh-warning">
                    Refresh failed. Showing the last successful update.{" "}
                    <button type="button" onClick={() => void refetch()}>
                        Retry
                    </button>
                </p>
            )}
            {isError && !data && (
                <section data-testid="error-state">
                    <ErrorNotice
                        title="Could not load dashboard"
                        description="Refresh to reconnect and load your monitor data."
                        error={error}
                    >
                        <button
                            type="button"
                            className="monitors-button monitors-button--secondary"
                            onClick={() => void refetch()}
                            data-testid="retry-btn"
                        >
                            Try again
                        </button>
                    </ErrorNotice>
                </section>
            )}
            {data && data.rows.length > 0 && (
                <>
                    <div className="dashboard-analysis-grid">
                        <ContentBoundary widget>
                            <Suspense
                                fallback={
                                    <LoadingRows label="Loading fleet analysis…" />
                                }
                            >
                                <FleetAnalysis rows={data.rows} />
                            </Suspense>
                        </ContentBoundary>
                        <ContentBoundary widget>
                            <Suspense
                                fallback={
                                    <LoadingRows label="Loading API constellation…" />
                                }
                            >
                                <Constellation rows={data.rows} />
                            </Suspense>
                        </ContentBoundary>
                    </div>
                    <ContentBoundary widget>
                        <FleetSnapshot rows={data.rows} />
                    </ContentBoundary>
                </>
            )}
            {/* Monitor table */}
            <section
                className="dashboard-monitors-card"
                aria-labelledby="monitors-heading"
            >
                <div className="dashboard-monitors-card-header">
                    <h2 id="monitors-heading">All Monitors</h2>
                    <Link
                        to="/monitors"
                        className="dashboard-monitors-card-link"
                        aria-label="Go to full monitors list"
                    >
                        Manage monitors →
                    </Link>
                </div>

                {/* Loading spinner inside table area */}
                {isLoading && !data && (
                    <div
                        role="status"
                        className="dashboard-state-box"
                        aria-live="polite"
                        data-testid="loading-state"
                    >
                        <div className="pulse-skeleton" aria-hidden="true">
                            <span />
                            <span />
                            <span />
                        </div>
                        <p>Loading monitors…</p>
                    </div>
                )}

                {/* Table — also renders during background refresh keeping previous data */}
                {data && <MonitorTable rows={data.rows} />}
            </section>
            {data && (
                <ContentBoundary widget>
                    <SetupChecklist monitorCount={data.summary.total} />
                </ContentBoundary>
            )}
        </main>
    );
}
