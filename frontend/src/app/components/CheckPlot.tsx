import { memo, useId, useMemo, useState } from "react";
import { formatLatency, latencyStats } from "../../lib/latency";
import type { CheckResult } from "../../lib/monitors";

export type PlotCheck = Pick<
    CheckResult,
    "id" | "status" | "response_time_ms" | "checked_at" | "http_status_code"
>;

/** Columns represent consecutive recorded checks. Missing timings stay in the sample. */
export const CheckPlot = memo(function CheckPlot({
    checks,
}: {
    checks: PlotCheck[];
}) {
    const [selected, setSelected] = useState<string | null>(null);
    const detailId = useId();
    const point = checks.find((c) => c.id === selected) ?? checks.at(-1);
    const stats = useMemo(
        () => latencyStats(checks.map((c) => c.response_time_ms)),
        [checks],
    );
    if (!point) return null;
    const index = checks.indexOf(point);
    const passed = checks.filter((c) => c.status === "healthy").length;
    return (
        <div className="signal-plot">
            <dl className="signal-stats">
                <div>
                    <dt>Checks passed</dt>
                    <dd>
                        {passed}
                        <small> / {checks.length}</small>
                    </dd>
                </div>
                <div>
                    <dt>Median latency</dt>
                    <dd>{formatLatency(stats.median)}</dd>
                </div>
                <div>
                    <dt>P95 latency</dt>
                    <dd>{formatLatency(stats.p95)}</dd>
                </div>
            </dl>
            <div className="plot-caption">
                <span>Response time</span>
                <span>
                    {stats.count} timed · {checks.length - stats.count} untimed
                </span>
            </div>
            <div className="plot-frame">
                <div className="plot-axis" aria-hidden="true">
                    <span>{formatLatency(stats.peak)}</span>
                    <span>0 ms</span>
                </div>
                <div
                    className="plot-columns check-strip"
                    role="group"
                    aria-label="Recorded checks, oldest to newest"
                >
                    {checks.map((c) => (
                        <button
                            key={c.id}
                            type="button"
                            data-outcome={c.status}
                            data-missing={c.response_time_ms === null}
                            aria-pressed={point.id === c.id}
                            aria-describedby={detailId}
                            aria-label={
                                new Date(c.checked_at).toLocaleString() +
                                ", " +
                                c.status +
                                ", " +
                                (c.response_time_ms === null
                                    ? "latency unavailable"
                                    : formatLatency(c.response_time_ms))
                            }
                            onClick={() => setSelected(c.id)}
                            onFocus={() => setSelected(c.id)}
                            onPointerEnter={(e) => {
                                if (e.pointerType === "mouse")
                                    setSelected(c.id);
                            }}
                        >
                            <i
                                style={{
                                    transform: `scaleY(${c.response_time_ms === null ? 0.05 : Math.max(0.03, c.response_time_ms / (stats.peak || 1))})`,
                                }}
                            />
                        </button>
                    ))}
                </div>
            </div>
            <div className="plot-range">
                <span>
                    {new Date(checks[0].checked_at).toLocaleTimeString()}
                </span>
                <span>Check order</span>
                <span>
                    {new Date(
                        checks[checks.length - 1].checked_at,
                    ).toLocaleTimeString()}
                </span>
            </div>
            <div className="plot-inspector">
                <div className="plot-reading" id={detailId} aria-live="polite">
                    <b data-outcome={point.status}>{point.status}</b>
                    <time dateTime={point.checked_at}>
                        {new Date(point.checked_at).toLocaleString()}
                    </time>
                    <span>
                        {point.http_status_code === null
                            ? "No HTTP response"
                            : "HTTP " + point.http_status_code}
                    </span>
                    <span>
                        {point.response_time_ms === null
                            ? "Latency unavailable"
                            : formatLatency(point.response_time_ms)}
                    </span>
                </div>
                <div className="check-stepper">
                    <button
                        type="button"
                        aria-label="Previous check"
                        disabled={index === 0}
                        onClick={() => setSelected(checks[index - 1].id)}
                    >
                        ←
                    </button>
                    <button
                        type="button"
                        aria-label="Next check"
                        disabled={index === checks.length - 1}
                        onClick={() => setSelected(checks[index + 1].id)}
                    >
                        →
                    </button>
                </div>
            </div>
        </div>
    );
});
