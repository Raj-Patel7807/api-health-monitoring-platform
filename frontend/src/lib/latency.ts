/** Statistics over timed checks only. P95 uses the nearest-rank convention. */
export function latencyStats(readings: (number | null)[]) {
    const values = readings
        .filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0)
        .sort((a, b) => a - b);
    const count = values.length;
    if (!count) return { count, median: null, p95: null, peak: null };
    const mid = Math.floor(count / 2);
    return {
        count,
        median: count % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2,
        p95: values[Math.ceil(count * 0.95) - 1],
        peak: values[count - 1],
    };
}
export const formatLatency = (value: number | null) =>
    value === null
        ? "—"
        : value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + " ms";
