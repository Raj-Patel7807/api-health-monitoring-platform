import { memo, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { DashboardMonitorRow } from "../../lib/dashboard";
import { formatLatency, latencyStats } from "../../lib/latency";

export const FleetSnapshot = memo(function FleetSnapshot({
    rows,
}: {
    rows: DashboardMonitorRow[];
}) {
    const [selected, setSelected] = useState("");
    const { observed, timed, stats } = useMemo(() => {
        const active = rows.filter((r) => !r.paused);
        const observed = active
            .filter((r) => r.lastCheckedAt)
            .sort(
                (a, b) =>
                    Date.parse(b.lastCheckedAt!) - Date.parse(a.lastCheckedAt!),
            );
        const timed = active.map((r) => r.lastResponseTimeMs);
        return {
            observed,
            timed: timed
                .filter((t): t is number => t !== null)
                .sort((a, b) => a - b),
            stats: latencyStats(timed),
        };
    }, [rows]);
    const visible = observed.slice(0, 30).reverse();
    const active = visible.find((r) => r.id === selected) ?? visible.at(-1);
    return (
        <section className="fleet-snapshot" aria-labelledby="snapshot-heading">
            <header>
                <div>
                    <h2 id="snapshot-heading">Fleet pulse</h2>
                    <p>
                        Current health for the {visible.length} most recently
                        checked active endpoints
                    </p>
                </div>
                <span className="sample-chip">
                    {observed.length} with recorded checks
                </span>
            </header>
            {active ? (
                <>
                    <div
                        className="fleet-pulses"
                        role="group"
                        aria-label="Endpoint health"
                    >
                        {visible.map((row) => (
                            <button
                                key={row.id}
                                data-health={row.health}
                                type="button"
                                aria-label={row.name + " · " + row.health}
                                aria-pressed={active.id === row.id}
                                onClick={() => setSelected(row.id)}
                                onFocus={() => setSelected(row.id)}
                                onPointerEnter={(event) => {
                                    if (event.pointerType === "mouse")
                                        setSelected(row.id);
                                }}
                            />
                        ))}
                    </div>
                    <p className="pulse-observation" aria-live="polite">
                        <Link
                            to={"/monitors/" + active.id}
                            state={{ source: "dashboard" }}
                        >
                            {active.name} ↗
                        </Link>
                        <span>{active.health}</span>
                        <time dateTime={active.lastCheckedAt!}>
                            {new Date(active.lastCheckedAt!).toLocaleString()}
                        </time>
                    </p>
                </>
            ) : (
                <p className="pulse-empty">
                    The fleet pulse appears after the first scheduled checks.
                </p>
            )}
            <dl className="snapshot-percentiles">
                <div>
                    <dt>P50 latest response</dt>
                    <dd>{formatLatency(stats.median)}</dd>
                </div>
                <div>
                    <dt>P95 latest response</dt>
                    <dd>{formatLatency(stats.p95)}</dd>
                </div>
                <div>
                    <dt>P99 latest response</dt>
                    <dd>
                        {formatLatency(
                            timed.length
                                ? timed[Math.ceil(timed.length * 0.99) - 1]
                                : null,
                        )}
                    </dd>
                </div>
                <div>
                    <dt>Timed endpoints</dt>
                    <dd>
                        {stats.count}{" "}
                        <small>
                            of {rows.filter((r) => !r.paused).length} active
                        </small>
                    </dd>
                </div>
            </dl>
        </section>
    );
});
