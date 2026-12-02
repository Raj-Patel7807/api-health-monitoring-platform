import { apiBase } from "./apiBase";
import { withRequestReference } from "./requestReference";
/**
 * API functions for the Dashboard page (US-13 / S4-F1).
 *
 * Join the monitor inventory to the dashboard observations by monitor ID.
 */

import { authenticatedFetch } from "./authenticatedFetch";
import type { DashboardMonitorRow, DashboardSummary } from "./dashboard";
import type { Monitor } from "./monitors";
import type { MonitorHealthStatus } from "./dashboard";

export { type DashboardMonitorRow, type DashboardSummary };

export class ApiError extends Error {
    readonly status: number;
    readonly code: string | null;

    constructor(message: string, status: number, code: string | null = null) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
    }
}

function parseErrorMessage(status: number, data: unknown): string {
    if (data && typeof data === "object") {
        const rec = data as Record<string, unknown>;
        if (rec.error && typeof rec.error === "object") {
            const e = rec.error as Record<string, unknown>;
            if (typeof e.message === "string") return e.message;
        }
        if (typeof rec.detail === "string") return rec.detail;
    }
    if (status >= 500)
        return "Something went wrong on our side. Please try again.";
    if (status === 401) return "Session expired. Please log in again.";
    if (status === 403) return "You don't have permission to view this.";
    return "Request failed.";
}

async function buildApiError(response: Response): Promise<ApiError> {
    let data: unknown = null;
    try {
        const text = await response.text();
        if (text) data = JSON.parse(text);
    } catch {
        data = null;
    }
    return withRequestReference(
        new ApiError(parseErrorMessage(response.status, data), response.status),
        response,
    );
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${apiBase}/api/v1${path}`;
    let response: Response;
    try {
        response = await authenticatedFetch(url, init);
    } catch {
        throw new ApiError(
            "Could not reach the server. Check your connection and try again.",
            0,
        );
    }

    if (!response.ok) throw await buildApiError(response);
    if (response.status === 204) return undefined as T;

    const text = await response.text();
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
}

export type DashboardData = {
    summary: DashboardSummary;
    rows: DashboardMonitorRow[];
};

export async function listMonitorInventory(): Promise<Monitor[]> {
    const pageSize = 100;
    const query = new URLSearchParams();
    query.set("page_size", String(pageSize));
    const items: Monitor[] = [];
    for (let page = 1; ; page++) {
        query.set("page", String(page));
        const result = await request<{ items: Monitor[]; total: number }>(
            `/monitors?${query}`,
            { method: "GET" },
        );
        items.push(...result.items);
        if (result.items.length < pageSize || items.length >= result.total)
            return items;
    }
}

export async function getDashboardData(): Promise<DashboardData> {
    type Observation = {
        id: string;
        status: MonitorHealthStatus;
        last_checked_at: string | null;
        last_response_time_ms: number | null;
        open_incident_id: string | null;
    };
    const [monitors, snapshot] = await Promise.all([
        listMonitorInventory(),
        request<{
            monitors: Observation[];
            summary: { open_incidents: number };
        }>("/dashboard"),
    ]);
    const observations = new Map(snapshot.monitors.map((row) => [row.id, row]));
    const rows: DashboardMonitorRow[] = monitors.map((m) => {
        const observation = observations.get(m.id);
        return {
            id: m.id,
            name: m.name,
            url: m.url,
            paused: !m.enabled,
            health: observation?.status ?? "unknown",
            lastCheckedAt: observation?.last_checked_at ?? null,
            lastResponseTimeMs: observation?.last_response_time_ms ?? null,
            openIncidentId: observation?.open_incident_id ?? null,
        };
    });

    // Sort: failing first, then unknown, then healthy
    rows.sort((a, b) => {
        const rank = { failing: 0, unknown: 1, healthy: 2 };
        return rank[a.health] - rank[b.health];
    });

    // Summary counts
    const summary: DashboardSummary = {
        total: monitors.length,
        healthy: rows.filter((r) => r.health === "healthy").length,
        failing: rows.filter((r) => r.health === "failing").length,
        unknown: rows.filter((r) => r.health === "unknown").length,
        openIncidents: snapshot.summary.open_incidents,
    };

    return { summary, rows };
}
