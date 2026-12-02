import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { IncidentWeek } from "./IncidentWeek";
import { listIncidents } from "../../lib/incidentsApi";
import type { Incident } from "../../lib/incidents";
vi.mock("../../lib/incidentsApi", () => ({ listIncidents: vi.fn() }));
it("recovers from an error, counts openings once across pages, and stops at the week boundary", async () => {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    function incident(id: string, daysAgo: number): Incident {
        const when = new Date(today);
        when.setDate(when.getDate() - daysAgo);
        return {
            id,
            monitor_id: "mon",
            status: "open",
            opened_at: when.toISOString(),
            resolved_at: null,
            failure_count: 3,
            recovery_count: 0,
        };
    }
    const items = Array.from({ length: 100 }, (_, i) => incident(String(i), 0));
    const api = vi.mocked(listIncidents);
    api.mockRejectedValueOnce(new Error("Unavailable"))
        .mockResolvedValueOnce({ page: 1, page_size: 100, total: 350, items })
        .mockResolvedValueOnce({
            page: 2,
            page_size: 100,
            total: 350,
            items: [items[99], incident("yesterday", 1), incident("old", 8)],
        });
    render(
        <QueryClientProvider
            client={
                new QueryClient({
                    defaultOptions: { queries: { retry: false } },
                })
            }
        >
            <IncidentWeek />
        </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/100 incidents opened/)).toBeVisible();
    fireEvent.click(
        screen.getByRole("button", { name: /\b1 incident openings$/ }),
    );
    expect(screen.getByText(/1 incident opened/)).toBeVisible();
    expect(api).toHaveBeenCalledTimes(3);
});
