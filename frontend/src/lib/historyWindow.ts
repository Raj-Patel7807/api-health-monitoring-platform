import { MAX_CUSTOM_RANGE_DAYS, type TimeRange } from "./monitors";

const minute = 60_000,
    hour = 60 * minute,
    day = 24 * hour;
export const ranges = [
    { value: "15m", label: "15 minutes" },
    { value: "1h", label: "Last hour" },
    { value: "24h", label: "24 hours" },
    { value: "7d", label: "7 days" },
    { value: "30d", label: "30 days" },
    { value: "custom", label: "Custom" },
] as const;
const durations = {
    "15m": 15 * minute,
    "1h": hour,
    "24h": day,
    "7d": 7 * day,
    "30d": 30 * day,
};

export type HistoryPeriod = { from: number; to: number };
export function windowError(from: string, to: string) {
    if (!from || !to) return null;
    const span = Date.parse(to) - Date.parse(from);
    if (!Number.isFinite(span) || span <= 0)
        return "Choose an end time after the start time.";
    if (span > MAX_CUSTOM_RANGE_DAYS * day)
        return `Custom range cannot exceed ${MAX_CUSTOM_RANGE_DAYS} days.`;
    return null;
}
export function historyWindow(
    range: TimeRange,
    from: string,
    to: string,
    now = Date.now(),
): HistoryPeriod {
    return range === "custom"
        ? { from: Date.parse(from), to: Date.parse(to) }
        : { from: now - durations[range], to: now };
}
export function previousWindow(period: HistoryPeriod): HistoryPeriod {
    return {
        from: period.from - (period.to - period.from) - 1,
        to: period.from - 1,
    };
}
export function windowParams(period: HistoryPeriod) {
    return {
        start_time: new Date(period.from).toISOString(),
        end_time: new Date(period.to).toISOString(),
    };
}
