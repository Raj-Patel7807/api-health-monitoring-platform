import { IncidentWeek } from "./IncidentWeek";
import { useState } from "react";
import { Link } from "react-router-dom";
import { formatLatency, latencyStats } from "../../lib/latency";
import type { DashboardMonitorRow } from "../../lib/dashboard";
export function FleetAnalysis({ rows }: { rows: DashboardMonitorRow[] }) {
    const [view, setView] = useState<"activity" | "health" | "latency">(
        "activity",
    );
    const active = rows.filter((r) => !r.paused);
    const stats = latencyStats(active.map((r) => r.lastResponseTimeMs));
    const series = [
        ["Healthy", active.filter((r) => r.health === "healthy").length],
        ["Failing", active.filter((r) => r.health === "failing").length],
        ["Unknown", active.filter((r) => r.health === "unknown").length],
        ["Paused", rows.length - active.length],
    ] as const;
    const slowest = active
        .filter((r) => r.lastResponseTimeMs != null)
        .sort((a, b) => b.lastResponseTimeMs! - a.lastResponseTimeMs!)
        .slice(0, 3);
    return (
        <section className="fleet-analysis" aria-labelledby="fleet-title">
            <header>
                <div>
                    <p className="overline">Fleet analysis</p>
                    <h2 id="fleet-title">
                        {view === "activity"
                            ? "Incident activity · 7 days"
                            : view === "health"
                              ? "Health distribution"
                              : "Slowest endpoints"}
                    </h2>
                </div>
                <div className="switch-track">
                    {(["activity", "health", "latency"] as const).map((v) => (
                        <button
                            type="button"
                            key={v}
                            aria-pressed={view === v}
                            onClick={() => setView(v)}
                        >
                            {v === "activity"
                                ? "Activity"
                                : v === "health"
                                  ? "Health"
                                  : "Latency"}
                        </button>
                    ))}
                </div>
            </header>
            <div className="fleet-body">
                <div className="fleet-visual">
                    {view === "activity" ? (
                        <IncidentWeek />
                    ) : view === "health" ? (
                        <>
                            <div className="fleet-band" aria-hidden="true">
                                {series
                                    .filter(([, n]) => n > 0)
                                    .map(([label, n]) => (
                                        <i
                                            key={label}
                                            data-state={label}
                                            style={{ flex: n }}
                                        />
                                    ))}
                            </div>
                            <div className="fleet-key">
                                {series.map(([label, n]) => (
                                    <span key={label}>
                                        <i data-state={label} />
                                        {label} <b>{n}</b>
                                    </span>
                                ))}
                            </div>
                        </>
                    ) : slowest.length ? (
                        <ol className="speed-rank">
                            {slowest.map((r) => (
                                <li key={r.id}>
                                    <Link
                                        to={"/monitors/" + r.id}
                                        state={{ source: "dashboard" }}
                                    >
                                        {r.name}
                                    </Link>
                                    <i
                                        style={{
                                            width:
                                                Math.max(
                                                    1,
                                                    (100 *
                                                        (r.lastResponseTimeMs ??
                                                            0)) /
                                                        (stats.peak || 1),
                                                ) + "%",
                                        }}
                                    />
                                    <b>{formatLatency(r.lastResponseTimeMs)}</b>
                                </li>
                            ))}
                        </ol>
                    ) : (
                        <p>No active endpoint has a timed response yet.</p>
                    )}
                </div>
                <div className="fleet-metric">
                    <span>Median response</span>
                    <strong>{formatLatency(stats.median)}</strong>
                    <small>
                        Latest timed response from {stats.count} of{" "}
                        {active.length} active endpoints
                    </small>
                </div>
            </div>
        </section>
    );
}
