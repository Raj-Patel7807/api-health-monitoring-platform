import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { getMonitorResults, ApiError } from "../../lib/monitorsApi";
import type {
    CheckResult,
    CheckResultStatus,
    TimeRange,
} from "../../lib/monitors";
import {
    historyWindow,
    ranges,
    windowError,
    windowParams,
} from "../../lib/historyWindow";
import { ContentBoundary } from "./ContentBoundary";
import { LoadingRows } from "./PageFeedback";

const HistoricalAnalytics = lazy(() =>
    import("./HistoricalAnalytics").then((m) => ({
        default: m.HistoricalAnalytics,
    })),
);

/* ── Helpers ─────────────────────────────────────────────────────────────── */

/** Formats an ISO timestamp in the user's local timezone. */
function formatLocalTime(iso: string): string {
    try {
        return new Intl.DateTimeFormat(undefined, {
            dateStyle: "medium",
            timeStyle: "medium",
        }).format(new Date(iso));
    } catch {
        return iso;
    }
}

/** Formats an ISO timestamp as UTC for the tooltip. */
function formatUtcTime(iso: string): string {
    try {
        return new Intl.DateTimeFormat("en-GB", {
            dateStyle: "medium",
            timeStyle: "long",
            timeZone: "UTC",
        }).format(new Date(iso));
    } catch {
        return iso;
    }
}

/* ── Sub-components ──────────────────────────────────────────────────────── */

function StatusBadge({ status }: { status: CheckResultStatus }) {
    const cls =
        status === "healthy"
            ? "ch-badge ch-badge--ok"
            : "ch-badge ch-badge--fail";
    return <span className={cls}>{status}</span>;
}

/** A single expandable row for the response_body_excerpt. */
function ExcerptRow({
    excerpt,
    open,
    onToggle,
}: {
    excerpt: string;
    open: boolean;
    onToggle: () => void;
}) {
    return (
        <tr role="row" className="ch-excerpt-row">
            <td colSpan={5} className="ch-excerpt-cell">
                <button
                    type="button"
                    className="ch-excerpt-toggle"
                    onClick={onToggle}
                    aria-expanded={open}
                >
                    {open
                        ? "▲ Hide response excerpt"
                        : "▼ Show response excerpt"}
                </button>
                {open && <pre className="ch-excerpt-body">{excerpt}</pre>}
            </td>
        </tr>
    );
}

/** One data row in the results table (plus optional excerpt expansion). */
function ResultRow({ result }: { result: CheckResult }) {
    const [excerptOpen, setExcerptOpen] = useState(false);
    const hasExcerpt =
        result.status === "failing" &&
        result.response_body_excerpt != null &&
        result.response_body_excerpt.trim() !== "";

    return (
        <>
            <tr role="row" className="ch-row">
                {/* Timestamp */}
                <td
                    role="cell"
                    data-label="Time"
                    className="ch-cell ch-cell--time"
                >
                    <span
                        title={formatUtcTime(result.checked_at)}
                        className="ch-time"
                    >
                        {formatLocalTime(result.checked_at)}
                    </span>
                </td>

                {/* Status badge */}
                <td role="cell" data-label="Status" className="ch-cell">
                    <StatusBadge status={result.status} />
                </td>

                {/* HTTP status code */}
                <td
                    role="cell"
                    data-label="HTTP"
                    className="ch-cell ch-cell--mono"
                >
                    {result.http_status_code ?? "—"}
                </td>

                {/* Response time */}
                <td
                    role="cell"
                    data-label="Response time"
                    className="ch-cell ch-cell--mono"
                >
                    {result.response_time_ms != null
                        ? `${result.response_time_ms} ms`
                        : "—"}
                </td>

                {/* Error message / expand toggle */}
                <td
                    role="cell"
                    data-label="Error"
                    className="ch-cell ch-cell--error"
                >
                    {hasExcerpt ? (
                        <button
                            type="button"
                            className="ch-expand-btn"
                            onClick={() => setExcerptOpen((o) => !o)}
                            aria-expanded={excerptOpen}
                            title="Toggle response excerpt"
                        >
                            {result.error_message ?? "—"}
                            <span className="ch-expand-icon" aria-hidden>
                                {excerptOpen ? " ▲" : " ▼"}
                            </span>
                        </button>
                    ) : (
                        <span className="ch-error-text">
                            {result.error_message ?? "—"}
                        </span>
                    )}
                </td>
            </tr>

            {/* Excerpt row (only rendered when there is an excerpt) */}
            {hasExcerpt && (
                <ExcerptRow
                    excerpt={result.response_body_excerpt!}
                    open={excerptOpen}
                    onToggle={() => setExcerptOpen((o) => !o)}
                />
            )}
        </>
    );
}

/* ── Main Component ──────────────────────────────────────────────────────── */

export function CheckHistory({ monitorId }: { monitorId: string }) {
    /* ── Filter state ── */
    const [timeRange, setTimeRange] = useState<TimeRange>("24h");
    const [customFrom, setCustomFrom] = useState("");
    const [customTo, setCustomTo] = useState("");
    const [statusFilter, setStatusFilter] = useState<CheckResultStatus | "">(
        "",
    );
    const [page, setPage] = useState(1);

    const [analysis, setAnalysis] = useState(false);
    const [compare, setCompare] = useState(false);
    const isCustom = timeRange === "custom";
    const customRangeError = isCustom
        ? windowError(customFrom, customTo)
        : null;
    const queryEnabled =
        !customRangeError && (!isCustom || Boolean(customFrom && customTo));
    /* ── Query ── */
    const { data, dataUpdatedAt, isLoading, isError, error, refetch } =
        useQuery({
            queryKey: [
                "monitor-results",
                monitorId,
                timeRange,
                customFrom,
                customTo,
                statusFilter,
                page,
            ],
            queryFn: () =>
                getMonitorResults(monitorId, {
                    page,
                    page_size: 20,
                    ...windowParams(
                        historyWindow(timeRange, customFrom, customTo),
                    ),
                    status: statusFilter || undefined,
                }),
            enabled: Boolean(monitorId) && queryEnabled,
        });

    /* ── Filter change helpers (reset pagination to page 1) ── */
    function handleTimeRangeChange(value: TimeRange) {
        setTimeRange(value);
        setPage(1);
    }

    function handleStatusChange(value: CheckResultStatus | "") {
        setStatusFilter(value);
        setPage(1);
    }

    function handleCustomFromChange(value: string) {
        setCustomFrom(value);
        setPage(1);
    }

    function handleCustomToChange(value: string) {
        setCustomTo(value);
        setPage(1);
    }

    /* ── Pagination ── */
    const totalPages = data
        ? Math.max(1, Math.ceil(data.total / (data.page_size || 20)))
        : 1;

    /* ── Render ── */
    return (
        <section
            className="ch-section monitors-card"
            aria-labelledby="check-history-heading"
        >
            {/* ── Section header ── */}
            <div className="ch-header">
                <h2 id="check-history-heading" className="detail-card-title">
                    Check history
                </h2>

                {/* ── Controls row ── */}
                <div className="ch-controls">
                    {/* Time-range selector */}
                    <div
                        className="ch-control-group"
                        role="group"
                        aria-label="Time range"
                    >
                        {ranges.map(({ value, label }) => (
                            <button
                                key={value}
                                type="button"
                                className={`ch-range-btn${timeRange === value ? " ch-range-btn--active" : ""}`}
                                onClick={() => handleTimeRangeChange(value)}
                                aria-pressed={timeRange === value}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    {/* Status filter */}
                    <label className="ch-select-label">
                        <span className="ch-select-text">Status</span>
                        <select
                            className="ch-select"
                            value={statusFilter}
                            onChange={(e) =>
                                handleStatusChange(
                                    e.target.value as CheckResultStatus | "",
                                )
                            }
                        >
                            <option value="">All</option>
                            <option value="healthy">Healthy</option>
                            <option value="failing">Failing</option>
                        </select>
                    </label>
                </div>

                {/* Custom date pickers (only shown when timeRange === "custom") */}
                {isCustom && (
                    <div
                        className="ch-custom-range"
                        role="group"
                        aria-label="Custom date range"
                    >
                        <label className="ch-date-label">
                            <span className="ch-select-text">From</span>
                            <input
                                type="datetime-local"
                                className="ch-date-input"
                                value={customFrom}
                                onChange={(e) =>
                                    handleCustomFromChange(e.target.value)
                                }
                            />
                        </label>
                        <label className="ch-date-label">
                            <span className="ch-select-text">To</span>
                            <input
                                type="datetime-local"
                                className="ch-date-input"
                                value={customTo}
                                onChange={(e) =>
                                    handleCustomToChange(e.target.value)
                                }
                            />
                        </label>
                    </div>
                )}

                {/* Custom range error message */}
                {customRangeError && (
                    <p role="alert" className="ch-range-error">
                        {customRangeError}
                    </p>
                )}
            </div>

            {/* ── Table body states ── */}

            {/* Loading */}
            {isLoading && (
                <div
                    role="status"
                    className="monitors-state-box"
                    aria-live="polite"
                >
                    <span className="spinner" aria-hidden="true" />
                    <p>Loading check history…</p>
                </div>
            )}

            {/* API error (includes 422 for out-of-range) */}
            {isError && data && (
                <p role="alert" className="refresh-warning">
                    Refresh failed. Showing results from{" "}
                    {new Date(dataUpdatedAt).toLocaleTimeString()}.{" "}
                    <button onClick={() => void refetch()}>Retry</button>
                </p>
            )}
            {isError && !data && !isLoading && (
                <div role="alert" className="monitors-state-box ch-error-state">
                    <p className="ch-state-msg">
                        {error instanceof ApiError
                            ? error.message
                            : "Could not load check history."}
                    </p>
                    <button
                        type="button"
                        className="monitors-button monitors-button--secondary"
                        onClick={() => void refetch()}
                    >
                        Try again
                    </button>
                </div>
            )}

            {/* Custom range — waiting for user input */}
            {!isLoading &&
                !isError &&
                isCustom &&
                (!customFrom || !customTo) && (
                    <div className="monitors-state-box ch-empty-state">
                        <p className="ch-state-msg">
                            Select a From and To date above to load results.
                        </p>
                    </div>
                )}

            {queryEnabled && (
                <div className="history-analysis-controls">
                    <button
                        type="button"
                        className="monitors-button monitors-button--secondary"
                        aria-expanded={analysis}
                        onClick={() => setAnalysis(!analysis)}
                    >
                        {analysis ? "Hide latency analysis" : "Analyze latency"}
                    </button>
                    {analysis && (
                        <label>
                            <input
                                type="checkbox"
                                checked={compare}
                                onChange={(e) => setCompare(e.target.checked)}
                            />{" "}
                            Compare previous period
                        </label>
                    )}
                </div>
            )}
            {analysis && queryEnabled && (
                <ContentBoundary key={monitorId} widget>
                    <Suspense
                        fallback={
                            <LoadingRows
                                label="Loading latency analysis…"
                                rows={3}
                            />
                        }
                    >
                        <HistoricalAnalytics
                            monitorId={monitorId}
                            range={timeRange}
                            from={isCustom ? customFrom : ""}
                            to={isCustom ? customTo : ""}
                            status={statusFilter}
                            compare={compare}
                        />
                    </Suspense>
                </ContentBoundary>
            )}
            {/* Results table */}
            {!isLoading && data && (
                <>
                    {data.items.length === 0 ? (
                        /* Empty state */
                        <div
                            className="monitors-state-box ch-empty-state"
                            data-testid="ch-empty"
                        >
                            <p className="ch-state-msg">
                                No checks found for this time range and filter.
                            </p>
                        </div>
                    ) : (
                        <div className="ch-table-wrapper">
                            <table
                                role="table"
                                data-stack
                                className="ch-table"
                                data-testid="ch-table"
                            >
                                <thead role="rowgroup">
                                    <tr role="row" className="ch-head-row">
                                        <th
                                            role="columnheader"
                                            className="ch-th"
                                            scope="col"
                                        >
                                            Time
                                        </th>
                                        <th
                                            role="columnheader"
                                            className="ch-th"
                                            scope="col"
                                        >
                                            Status
                                        </th>
                                        <th
                                            role="columnheader"
                                            className="ch-th"
                                            scope="col"
                                        >
                                            HTTP code
                                        </th>
                                        <th
                                            role="columnheader"
                                            className="ch-th"
                                            scope="col"
                                        >
                                            Response time
                                        </th>
                                        <th
                                            role="columnheader"
                                            className="ch-th"
                                            scope="col"
                                        >
                                            Error
                                        </th>
                                    </tr>
                                </thead>
                                <tbody role="rowgroup">
                                    {data.items.map((result) => (
                                        <ResultRow
                                            key={result.id}
                                            result={result}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {/* Pagination */}
                    {data.total > 0 && (
                        <div
                            className="ch-pagination"
                            role="navigation"
                            aria-label="Check history pagination"
                        >
                            <button
                                type="button"
                                className="monitors-button monitors-button--secondary ch-page-btn"
                                disabled={page <= 1}
                                onClick={() => setPage((p) => p - 1)}
                                aria-label="Previous page"
                            >
                                ← Prev
                            </button>
                            <span className="ch-page-info">
                                Page {page} of {totalPages}
                                <span className="ch-page-total">
                                    {" "}
                                    ({data.total} total)
                                </span>
                            </span>
                            <button
                                type="button"
                                className="monitors-button monitors-button--secondary ch-page-btn"
                                disabled={page >= totalPages}
                                onClick={() => setPage((p) => p + 1)}
                                aria-label="Next page"
                            >
                                Next →
                            </button>
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
