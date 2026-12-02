import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HistoricalAnalytics } from "./HistoricalAnalytics";
import { getMonitorResults } from "../../lib/monitorsApi";
vi.mock("../../lib/monitorsApi", () => ({ getMonitorResults: vi.fn() }));
afterEach(() => vi.resetAllMocks());

function show(compare = false) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    render(
        <QueryClientProvider client={client}>
            <HistoricalAnalytics
                monitorId="test"
                range="custom"
                from="2026-11-28T00:00:00Z"
                to="2026-11-29T00:00:00Z"
                status=""
                compare={compare}
            />
        </QueryClientProvider>,
    );
}
it("compares sampled latency, bounds pagination and ignores duplicate checks", async () => {
    vi.mocked(getMonitorResults).mockImplementation(async (_id, params) => {
        const timestamp = new Date(
            Date.parse(params!.start_time!) + 3600000,
        ).toISOString();
        const page = params!.page ?? 1;
        return {
            total: 405,
            page,
            page_size: 100,
            items: [
                {
                    id: "same",
                    monitor_id: "test",
                    checked_at: timestamp,
                    status: "healthy",
                    http_status_code: 200,
                    response_time_ms: 38,
                    error_message: null,
                    response_body_excerpt: null,
                    connection_error: false,
                    ssl_error: false,
                    timeout: false,
                },
            ],
        };
    });
    show(true);
    expect(await screen.findAllByText("Previous 38 ms")).toHaveLength(3);
    expect(screen.getByText(/^1 of 405 matching checks/)).toHaveTextContent(
        "Most recent sample",
    );
    expect(getMonitorResults).toHaveBeenCalledTimes(6);
    const intervals = within(
        screen.getByRole("group", { name: "Latency time buckets" }),
    ).getAllByRole("button");
    expect(intervals).toHaveLength(12);
    fireEvent.click(intervals[0]);
    expect(intervals[0]).toHaveAttribute("aria-pressed", "true");
    fireEvent.focus(intervals[2]);
    expect(intervals[2]).toHaveAttribute("aria-pressed", "true");
});
it("recovers from a failed fetch to an honest empty chart", async () => {
    vi.mocked(getMonitorResults)
        .mockRejectedValueOnce(new Error("Unavailable"))
        .mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100 });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));
    expect(
        await screen.findByText(/No latency measurements were recorded/),
    ).toBeVisible();
});
