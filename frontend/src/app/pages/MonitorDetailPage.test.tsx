import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import { MonitorDetailPage } from "./MonitorDetailPage";
import { mockAdminProfile } from "../../test/mockAdminProfile";

const testMonitor = {
    id: "checkout",
    name: "Checkout endpoint",
    url: "https://example.com/health",
    method: "GET",
    enabled: false,
    check_interval_seconds: 60,
    expected_status_code: 200,
    health_status: "unknown",
    created_at: "2026-01-01T00:00:00Z",
};

function openMonitor(request: typeof fetch) {
    localStorage.setItem("access_token", "test-token");
    vi.stubGlobal("fetch", request);
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={["/monitors/checkout"]}>
                <Routes>
                    <Route
                        path="/monitors/:monitorId"
                        element={<MonitorDetailPage />}
                    />
                    <Route
                        path="/monitors"
                        element={<h1>Monitor inventory</h1>}
                    />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { client };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
});

it("recovers from an unavailable monitor and allows a confirmed delete to be retried", async () => {
    mockAdminProfile();
    let detailReads = 0,
        deletions = 0;
    openMonitor(
        vi.fn(async (target, init) => {
            if (init?.method === "DELETE") {
                deletions++;
                return deletions === 1
                    ? Response.json(
                          { detail: "Could not remove monitor." },
                          { status: 503 },
                      )
                    : new Response(null, { status: 204 });
            }
            if (String(target).endsWith("/monitors/checkout")) {
                detailReads++;
                return detailReads === 1
                    ? new Response(null, {
                          status: 503,
                          headers: { "X-Request-ID": "monitor-503" },
                      })
                    : Response.json(testMonitor);
            }
            return Response.json({
                items: [],
                total: 0,
                page: 1,
                page_size: 20,
            });
        }),
    );

    expect(await screen.findByText("Could not load monitor")).toBeVisible();
    expect(screen.getByText("monitor-503")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
        await screen.findByRole("heading", { name: testMonitor.name }),
    ).toBeVisible();
    expect(screen.getByText("Paused")).toBeVisible();
    expect(screen.getByText("Not scheduled")).toBeVisible();

    const remove = await screen.findByRole("button", {
        name: "Delete Checkout endpoint",
    });
    const open = () => {
        fireEvent.click(remove);
        return screen.getByRole("dialog", { name: "Delete monitor?" });
    };
    const cancel = within(open()).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(deletions).toBe(0);
    fireEvent.click(
        within(open()).getByRole("button", { name: "Delete monitor" }),
    );
    expect(await screen.findByText("Could not remove monitor.")).toBeVisible();
    expect(remove).toBeVisible();
    fireEvent.click(
        within(open()).getByRole("button", { name: "Delete monitor" }),
    );
    expect(
        await screen.findByRole("heading", { name: "Monitor inventory" }),
    ).toBeVisible();
    expect(deletions).toBe(2);
});

it("makes a missing monitor distinguishable from a retryable outage", async () => {
    mockAdminProfile();
    openMonitor(vi.fn(async () => new Response(null, { status: 404 })));
    expect(await screen.findByText("Monitor not found")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("renders recent checks only once across monitor refresh errors and recovery", async () => {
    mockAdminProfile();
    let detailReads = 0;
    const { client } = openMonitor(
        vi.fn(async (target) => {
            if (String(target).endsWith("/monitors/checkout")) {
                detailReads++;
                return detailReads === 2
                    ? new Response(null, { status: 503 })
                    : Response.json(testMonitor);
            }
            return Response.json({
                items: [],
                total: 0,
                page: 1,
                page_size: 20,
            });
        }),
    );

    expect(
        await screen.findByRole("heading", { name: testMonitor.name }),
    ).toBeVisible();
    expect(
        await screen.findByText("No scheduled checks have finished yet."),
    ).toBeVisible();
    expect(
        screen.getAllByRole("region", { name: "Recent checks" }),
    ).toHaveLength(1);

    await client.invalidateQueries({ queryKey: ["monitor", "checkout"] });
    expect(
        await screen.findByText(/Could not refresh this monitor\./),
    ).toBeVisible();
    expect(
        screen.getAllByRole("region", { name: "Recent checks" }),
    ).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
        expect(
            screen.queryByText(/Could not refresh this monitor\./),
        ).toBeNull();
    });
    expect(
        screen.getAllByRole("region", { name: "Recent checks" }),
    ).toHaveLength(1);
    expect(
        screen.getAllByRole("heading", { name: "Check history" }),
    ).toHaveLength(1);
});
