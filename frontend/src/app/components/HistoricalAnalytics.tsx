import { memo, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getMonitorResults } from "../../lib/monitorsApi";
import type {
    CheckResult,
    CheckResultStatus,
    TimeRange,
} from "../../lib/monitors";
import {
    historyWindow,
    previousWindow,
    windowParams,
    type HistoryPeriod,
} from "../../lib/historyWindow";
import { formatLatency, latencyStats } from "../../lib/latency";
import { downsample, type Point } from "../../lib/series";
import { ErrorNotice, LoadingRows } from "./PageFeedback";

const bucketCount = 12,
    sampleCap = 300;
const quantiles = ["median", "p95", "p99"] as const;
type Quantile = (typeof quantiles)[number];
type Sample = { total: number; rows: CheckResult[]; period: HistoryPeriod };
async function loadSample(
    monitorId: string,
    period: HistoryPeriod,
    status: CheckResultStatus | "",
    signal: AbortSignal,
): Promise<Sample> {
    const params = { ...windowParams(period), status, page_size: 100 };
    const head = await getMonitorResults(
        monitorId,
        { ...params, page: 1 },
        signal,
    );
    const pages = Math.min(Math.ceil(head.total / 100), sampleCap / 100);
    const responses = await Promise.all(
        Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
            getMonitorResults(monitorId, { ...params, page: i + 2 }, signal),
        ),
    );
    const results = new Map(
        [head, ...responses]
            .flatMap((r) => r.items)
            .map((row) => [row.id, row]),
    );
    return {
        total: head.total,
        rows: [...results.values()].sort(
            (a, b) => Date.parse(a.checked_at) - Date.parse(b.checked_at),
        ),
        period,
    };
}

function metrics(rows: CheckResult[]) {
    const timings = rows
        .flatMap((r) =>
            r.response_time_ms !== null ? [r.response_time_ms] : [],
        )
        .sort((a, b) => a - b);
    return {
        ...latencyStats(timings),
        p99: timings.length
            ? timings[Math.ceil(timings.length * 0.99) - 1]
            : null,
        passed: rows.filter((r) => r.status === "healthy").length,
    };
}
function evaluate(sample: Sample) {
    const span = sample.period.to - sample.period.from;
    const windows = Array.from(
        { length: bucketCount },
        () => [] as CheckResult[],
    );
    const timed = [] as Point[];
    for (const row of sample.rows) {
        const elapsed =
            (Date.parse(row.checked_at) - sample.period.from) / span;
        if (elapsed < 0 || elapsed > 1) continue;
        windows[
            Math.min(bucketCount - 1, Math.floor(elapsed * bucketCount))
        ].push(row);
        if (row.response_time_ms !== null)
            timed.push({ x: elapsed, y: row.response_time_ms });
    }
    return {
        summary: metrics(sample.rows),
        bins: windows.map(metrics),
        trace: downsample(timed, 80),
    };
}
const title: Record<Quantile, string> = {
    median: "P50",
    p95: "P95",
    p99: "P99",
};
const coordinate = (index: number) => (index + 0.5) / bucketCount;

function lineFor(points: (Point | null)[], scale: number) {
    let open = false;
    return points
        .map((point) => {
            if (!point) {
                open = false;
                return "";
            }
            const move = open ? "L" : "M";
            open = true;
            return `${move}${point.x * 720} ${170 - (point.y / scale) * 164}`;
        })
        .join(" ");
}

function PercentilePlot({
    sample,
    previous,
}: {
    sample: Sample;
    previous: Sample | undefined;
}) {
    const [chosen, setChosen] = useState(bucketCount - 1);
    const current = useMemo(() => evaluate(sample), [sample]);
    const compare = useMemo(
        () => (previous ? evaluate(previous) : null),
        [previous],
    );
    const scale = Math.max(
        1,
        current.summary.peak ?? 0,
        compare?.summary.peak ?? 0,
    );
    const selected = current.bins[chosen];
    const duration = sample.period.to - sample.period.from;
    const start = new Date(
        sample.period.from + (duration * chosen) / bucketCount,
    );
    const end = new Date(
        sample.period.from + (duration * (chosen + 1)) / bucketCount,
    );
    const local = (date: Date) =>
        date.toLocaleString(undefined, {
            dateStyle: "short",
            timeStyle: "short",
        });
    const series = (q: Quantile, bins: ReturnType<typeof evaluate>["bins"]) =>
        bins.map((b, i) =>
            b[q] === null ? null : { x: coordinate(i), y: b[q]! },
        );

    return (
        <>
            <dl className="history-metrics">
                {quantiles.map((q) => (
                    <div key={q}>
                        <dt>{title[q]} latency</dt>
                        <dd>{formatLatency(current.summary[q])}</dd>
                        {compare && (
                            <small>
                                Previous {formatLatency(compare.summary[q])}
                            </small>
                        )}
                    </div>
                ))}
                <div>
                    <dt>Checks passed</dt>
                    <dd>
                        {current.summary.passed} / {sample.rows.length}
                    </dd>
                    {compare && (
                        <small>
                            Previous {compare.summary.passed} /{" "}
                            {previous?.rows.length}
                        </small>
                    )}
                </div>
            </dl>
            <p className="analysis-sample-label">
                {sample.rows.length} of {sample.total} matching checks ·{" "}
                {current.summary.count} timed
                {sample.rows.length < sample.total
                    ? " · Most recent sample"
                    : ""}
            </p>
            {previous && (
                <p className="analysis-sample-label">
                    Previous period · {previous.rows.length} of {previous.total}{" "}
                    matching checks · {compare?.summary.count} timed
                </p>
            )}
            {current.summary.count > 0 || (compare?.summary.count ?? 0) > 0 ? (
                <div className="percentile-chart">
                    <div className="chart-key">
                        <span data-series="median">P50</span>
                        <span data-series="p95">P95</span>
                        <span data-series="p99">P99</span>
                        {compare && (
                            <span data-series="previous">Previous P95</span>
                        )}
                    </div>
                    <div className="chart-layout">
                        <div className="chart-y" aria-hidden="true">
                            {[scale, scale / 2, 0].map((v) => (
                                <span key={v}>{formatLatency(v)}</span>
                            ))}
                        </div>
                        <div className="chart-region">
                            <svg
                                viewBox="0 0 720 170"
                                preserveAspectRatio="none"
                                aria-hidden="true"
                            >
                                {[6, 88, 170].map((y) => (
                                    <path
                                        key={y}
                                        d={`M0 ${y}H720`}
                                        className="chart-grid-line"
                                    />
                                ))}
                                <path
                                    d={lineFor(current.trace, scale)}
                                    className="chart-trace"
                                />
                                {quantiles.map((q) => (
                                    <path
                                        key={q}
                                        d={lineFor(
                                            series(q, current.bins),
                                            scale,
                                        )}
                                        data-series={q}
                                    />
                                ))}
                                {compare && (
                                    <path
                                        d={lineFor(
                                            series("p95", compare.bins),
                                            scale,
                                        )}
                                        data-series="previous"
                                    />
                                )}
                                {quantiles.map((q) =>
                                    series(q, current.bins).map(
                                        (point, i) =>
                                            point && (
                                                <circle
                                                    key={q + i}
                                                    cx={point.x * 720}
                                                    cy={
                                                        170 -
                                                        (point.y / scale) * 164
                                                    }
                                                    r={3}
                                                    data-series={q}
                                                />
                                            ),
                                    ),
                                )}
                            </svg>
                            <div
                                className="chart-trigger-grid"
                                role="group"
                                aria-label="Latency time buckets"
                            >
                                {current.bins.map((b, i) => (
                                    <button
                                        type="button"
                                        key={i}
                                        aria-pressed={chosen === i}
                                        aria-label={
                                            local(
                                                new Date(
                                                    sample.period.from +
                                                        (duration * i) /
                                                            bucketCount,
                                                ),
                                            ) +
                                            " · P95 " +
                                            formatLatency(b.p95)
                                        }
                                        onClick={() => setChosen(i)}
                                        onFocus={() => setChosen(i)}
                                        onPointerEnter={(event) => {
                                            if (event.pointerType === "mouse")
                                                setChosen(i);
                                        }}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>
                    <div className="chart-dates">
                        <time>{local(new Date(sample.period.from))}</time>
                        <time>{local(new Date(sample.period.to))}</time>
                    </div>
                    <p
                        className="analysis-sample-label chart-reading"
                        aria-live="polite"
                    >
                        {local(start)} to {local(end)} ·{" "}
                        {selected.count
                            ? "P95 " + formatLatency(selected.p95)
                            : "No timed checks"}
                        {compare
                            ? " · Previous P95 " +
                              formatLatency(compare.bins[chosen].p95)
                            : ""}
                    </p>
                </div>
            ) : (
                <p className="analysis-sample-label">
                    No latency measurements were recorded in the selected range.
                </p>
            )}
        </>
    );
}

type Props = {
    monitorId: string;
    range: TimeRange;
    from: string;
    to: string;
    status: CheckResultStatus | "";
    compare: boolean;
};
export const HistoricalAnalytics = memo(function HistoricalAnalytics({
    monitorId,
    range,
    from,
    to,
    status,
    compare,
}: Props) {
    const current = useQuery({
        queryKey: ["history-analysis", monitorId, range, from, to, status],
        queryFn: ({ signal }) =>
            loadSample(
                monitorId,
                historyWindow(range, from, to),
                status,
                signal,
            ),
        refetchInterval: 30_000,
    });
    const period = current.data?.period;
    const previous = useQuery({
        queryKey: [
            "history-previous",
            monitorId,
            period?.from,
            period?.to,
            status,
        ],
        queryFn: ({ signal }) =>
            loadSample(monitorId, previousWindow(period!), status, signal),
        enabled: compare && !!period,
    });
    return (
        <section className="history-analysis" aria-label="Latency analysis">
            <header>
                <h2>Latency percentiles</h2>
            </header>
            {current.isError && (
                <ErrorNotice
                    title={
                        current.data
                            ? "Couldn’t refresh latency data."
                            : "Couldn’t load latency data."
                    }
                    error={current.error}
                    onRetry={() => void current.refetch()}
                />
            )}
            {current.data ? (
                <PercentilePlot
                    sample={current.data}
                    previous={compare ? previous.data : undefined}
                />
            ) : (
                current.isPending && (
                    <LoadingRows label="Loading latency analysis…" rows={3} />
                )
            )}
            {compare && previous.isPending && period && (
                <small className="analysis-sample-label">
                    Loading the previous period…
                </small>
            )}
            {compare && previous.isError && (
                <ErrorNotice
                    title="Couldn’t load the previous period."
                    error={previous.error}
                    onRetry={() => void previous.refetch()}
                />
            )}
        </section>
    );
});
