import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RecentChecks } from "./RecentChecks";
import { getMonitorResults } from "../../lib/monitorsApi";
import type { CheckResult } from "../../lib/monitors";

vi.mock("../../lib/monitorsApi", () => ({ getMonitorResults: vi.fn() }));

afterEach(() => {
    vi.resetAllMocks();
});

function makeChecks(count: number): CheckResult[] {
    const base = Date.parse("2026-11-30T12:00:00Z");
    return Array.from({ length: count }, (_, i) => {
        const index = count - i;
        return {
            id: `check-${index}`,
            monitor_id: "mon-1",
            checked_at: new Date(base + index * 60_000).toISOString(),
            status: index % 4 === 0 ? "failing" : "healthy",
            http_status_code: index % 4 === 0 ? 503 : 200,
            response_time_ms: 40 + index * 5,
            timeout: false,
            connection_error: false,
            ssl_error: false,
            error_message: null,
            response_body_excerpt: index === count ? '{"ok":true}' : null,
        };
    });
}

function renderRecentChecks() {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    return render(
        <QueryClientProvider client={client}>
            <RecentChecks monitorId="mon-1" />
        </QueryClientProvider>,
    );
}

it("fetches and updates displayed checks when switching between last 5, 10, and 20 checks", async () => {
    const allChecks = makeChecks(20);
    vi.mocked(getMonitorResults).mockImplementation(async (_id, params) => {
        const pageSize = params?.page_size ?? 20;
        return {
            items: allChecks.slice(0, pageSize),
            page: 1,
            page_size: pageSize,
            total: allChecks.length,
        };
    });

    renderRecentChecks();

    expect(await screen.findByText(/20 recorded checks/)).toBeVisible();
    expect(getMonitorResults).toHaveBeenCalledWith(
        "mon-1",
        expect.objectContaining({
            page_size: 20,
            start_time: expect.any(String),
            end_time: expect.any(String),
        }),
    );

    const plot = screen.getByRole("group", {
        name: "Recorded checks, oldest to newest",
    });
    expect(within(plot).getAllByRole("button")).toHaveLength(20);

    const select = screen.getByRole("combobox", {
        name: "Recent check sample",
    });
    fireEvent.change(select, { target: { value: "5" } });

    expect(await screen.findByText(/5 recorded checks/)).toBeVisible();
    expect(within(plot).getAllByRole("button")).toHaveLength(5);
    await waitFor(() => {
        expect(getMonitorResults).toHaveBeenCalledWith(
            "mon-1",
            expect.objectContaining({ page_size: 5 }),
        );
    });

    fireEvent.change(select, { target: { value: "10" } });

    expect(await screen.findByText(/10 recorded checks/)).toBeVisible();
    expect(within(plot).getAllByRole("button")).toHaveLength(10);
    await waitFor(() => {
        expect(getMonitorResults).toHaveBeenCalledWith(
            "mon-1",
            expect.objectContaining({ page_size: 10 }),
        );
    });

    fireEvent.click(
        screen.getByRole("button", { name: "Refresh latest check" }),
    );
    await waitFor(() => {
        expect(
            screen.getByRole("button", { name: "Refresh latest check" }),
        ).toHaveAttribute("data-action-state", "success");
    });
    expect(vi.mocked(getMonitorResults).mock.calls.at(-1)?.[1]).toEqual(
        expect.objectContaining({ page_size: 10 }),
    );
});

it("shows empty state when no checks exist and avoids bogus timestamps on limit-switch error", async () => {
    vi.mocked(getMonitorResults)
        .mockResolvedValueOnce({
            items: makeChecks(6),
            page: 1,
            page_size: 20,
            total: 6,
        })
        .mockRejectedValueOnce(new Error("Network failure"))
        .mockResolvedValueOnce({
            items: [],
            page: 1,
            page_size: 5,
            total: 0,
        });

    renderRecentChecks();
    expect(await screen.findByText(/6 recorded checks/)).toBeVisible();

    const select = screen.getByRole("combobox", {
        name: "Recent check sample",
    });
    fireEvent.change(select, { target: { value: "5" } });

    expect(
        await screen.findByText("Couldn’t refresh recent checks."),
    ).toBeVisible();
    expect(screen.queryByText(/Showing checks saved at/)).toBeNull();

    fireEvent.click(
        screen.getByRole("button", { name: "Retry latest results" }),
    );
    expect(
        await screen.findByText("No scheduled checks have finished yet."),
    ).toBeVisible();
});
