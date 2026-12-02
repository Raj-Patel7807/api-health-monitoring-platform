import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as aiApi from "../../lib/aiApi";
import * as incidentsApi from "../../lib/incidentsApi";
import * as monitorsApi from "../../lib/monitorsApi";
import { clearTokens, startSession } from "../../lib/auth";
import { DashboardPage } from "./DashboardPage";
import { IncidentDetailPage } from "./IncidentDetailPage";
import { IncidentsPage } from "./IncidentsPage";
import { MonitorDetailPage } from "./MonitorDetailPage";
import { MonitorFormPage } from "./MonitorFormPage";
import { MonitorsPage } from "./MonitorsPage";

function makeClient() {
    return new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
}

function jsonResp(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

const sampleMonitor = {
    id: "m1",
    name: "Checkout API",
    url: "https://api.example.com/checkout",
    method: "GET" as const,
    enabled: true,
    health_status: "healthy" as const,
    check_interval_seconds: 30,
    timeout_seconds: 10,
    expected_status_code: 200,
    failure_threshold: 3,
    recovery_threshold: 2,
    consecutive_failures: 0,
    consecutive_successes: 3,
    next_check_at: new Date(Date.now() + 90_000).toISOString(),
    backoff_until: new Date(Date.now() + 7200_000).toISOString(),
    created_at: "2026-01-01T00:00:00Z",
};

describe("frontend pages coverage part 2 (Dashboard + Monitors + Incidents)", () => {
    afterEach(() => {
        clearTokens();
        localStorage.clear();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("covers DashboardPage 401 redirect, retry, table badges, and refresh warning", async () => {
        startSession("t", "r");
        // 1. 401 redirects to /login
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        const { unmount } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/dashboard"]}>
                    <Routes>
                        <Route path="/dashboard" element={<DashboardPage />} />
                        <Route path="/login" element={<div>Login Page</div>} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Login Page");
        unmount();

        // 2. Initial 500 -> Retry -> populated table with paused/failing/unknown + null checks -> refresh warning
        vi.stubGlobal(
            "matchMedia",
            vi.fn(() => ({ matches: true }) as unknown as MediaQueryList),
        );
        HTMLElement.prototype.animate = vi.fn(
            () => ({ cancel: vi.fn() }) as unknown as Animation,
        );
        let dashStep = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "a@b.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                if (url.includes("/monitors")) {
                    return jsonResp({
                        items: [
                            sampleMonitor,
                            {
                                ...sampleMonitor,
                                id: "m2",
                                name: "Billing",
                                enabled: false,
                            },
                        ],
                        total: 2,
                    });
                }
                if (url.includes("/dashboard")) {
                    dashStep++;
                    if (dashStep === 1 || dashStep === 3) {
                        return new Response("err", { status: 500 });
                    }
                    return jsonResp({
                        monitors: [
                            {
                                id: "m1",
                                // Switch from failing (dashStep 2) to healthy (dashStep 4) to animate StatusBadge + cover formatTimestamp catch
                                status: dashStep >= 4 ? "healthy" : "failing",
                                last_checked_at:
                                    dashStep >= 4
                                        ? "not-a-date"
                                        : "2026-01-01T00:00:00Z",
                                last_response_time_ms: 140,
                                open_incident_id: "inc-1",
                            },
                            {
                                id: "m2",
                                status: "unknown",
                                last_checked_at: null,
                                last_response_time_ms: null,
                                open_incident_id: null,
                            },
                        ],
                        summary: { open_incidents: 1 },
                    });
                }
                return jsonResp({
                    items: [],
                    page: 1,
                    page_size: 100,
                    total: 0,
                });
            }),
        );

        const client = makeClient();
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter initialEntries={["/dashboard"]}>
                    <DashboardPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Could not load dashboard");
        fireEvent.click(screen.getByTestId("retry-btn"));
        await screen.findByTestId("monitor-row-m1");
        expect(screen.getByText("Paused")).toBeInTheDocument();
        expect(
            screen.getByLabelText("Last checked: not yet"),
        ).toBeInTheDocument();
        expect(
            screen.getByLabelText("Response time: not available"),
        ).toBeInTheDocument();

        // Trigger background refresh error -> refresh-warning + Retry (wait for dashStep >= 4 settle -> L63, L118)
        await act(async () => {
            await client.invalidateQueries({ queryKey: ["dashboard"] });
        });
        await screen.findByText(/Refresh failed/i);
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await waitFor(() =>
            expect(
                screen.queryByText(/Refresh failed/i),
            ).not.toBeInTheDocument(),
        );
        expect(HTMLElement.prototype.animate).toHaveBeenCalled();

        // Empty read_only dashboard -> hides Add monitor link (L227-228, L396)
        startSession("t-ro", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return jsonResp({
                        id: "u2",
                        email: "ro@b.com",
                        full_name: "RO",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "read_only" },
                    });
                }
                if (url.includes("/monitors"))
                    return jsonResp({ items: [], total: 0 });
                return jsonResp({
                    monitors: [],
                    summary: { open_incidents: 0 },
                });
            }),
        );
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/dashboard"]}>
                    <DashboardPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText(/No monitors yet/i);
    });

    it("covers IncidentsPage filters, empty/clear, pagination, refresh error, and 401", async () => {
        startSession("t", "r");
        let failIncidents = false;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/monitors")) {
                    return jsonResp({ items: [sampleMonitor], total: 1 });
                }
                if (url.includes("/incidents")) {
                    if (failIncidents) {
                        return new Response("err", { status: 500 });
                    }
                    if (url.includes("page=2")) {
                        return jsonResp({
                            items: [
                                {
                                    id: "i3",
                                    monitor_id: "m1",
                                    status: "open",
                                    opened_at: "2026-01-01T11:00:00Z",
                                    resolved_at: null,
                                    failure_count: 1,
                                    recovery_count: 0,
                                },
                            ],
                            page: 2,
                            page_size: 20,
                            total: 40,
                        });
                    }
                    if (
                        url.includes("status=open") ||
                        url.includes("monitor_id=m1")
                    ) {
                        return jsonResp({
                            items: [],
                            page: 1,
                            page_size: 20,
                            total: 0,
                        });
                    }
                    return jsonResp({
                        items: [
                            {
                                id: "i1",
                                monitor_id: "m-unknown",
                                status: "open",
                                opened_at: "2026-01-01T10:00:00Z",
                                resolved_at: null,
                                failure_count: 3,
                                recovery_count: 0,
                            },
                            {
                                id: "i2",
                                monitor_id: "m1",
                                monitor_name: "Named Mon",
                                status: "resolved",
                                opened_at: "2026-01-01T08:00:00Z",
                                resolved_at: "2026-01-01T08:10:00Z",
                                failure_count: 3,
                                recovery_count: 2,
                            },
                        ],
                        page: 1,
                        page_size: 20,
                        total: 40,
                    });
                }
                return jsonResp({});
            }),
        );

        const incClient = makeClient();
        const { unmount } = render(
            <QueryClientProvider client={incClient}>
                <MemoryRouter initialEntries={["/incidents"]}>
                    <IncidentsPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByTestId("incident-row-i1");
        expect(screen.getByText("Live updates")).toBeInTheDocument();

        // Next page -> Previous page (line 391) -> cached refresh error Retry (line 198) -> filter empty -> Clear filters
        fireEvent.click(screen.getByRole("button", { name: "Next page" }));
        await screen.findByTestId("incident-row-i3");
        fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
        await screen.findByTestId("incident-row-i1");

        failIncidents = true;
        await act(async () => {
            await incClient.invalidateQueries({ queryKey: ["incidents"] });
        });
        await screen.findByText(/Refresh failed/i);
        failIncidents = false;
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await screen.findByTestId("incident-row-i1");

        // Non-Error refresh failure fallback (L207)
        const listIncSpy = vi
            .spyOn(incidentsApi, "listIncidents")
            .mockRejectedValueOnce("raw-inc-list-err");
        await act(async () => {
            await incClient.invalidateQueries({ queryKey: ["incidents"] });
        });
        await screen.findByText(/Refresh failed/i);
        listIncSpy.mockRestore();
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await screen.findByTestId("incident-row-i1");

        fireEvent.change(screen.getByLabelText("Filter by status"), {
            target: { value: "open" },
        });
        await screen.findByText(
            "Great news! There are currently no open incidents.",
        );
        fireEvent.change(screen.getByLabelText("Filter by status"), {
            target: { value: "all" },
        });
        await screen.findByTestId("incident-row-i1");

        fireEvent.change(screen.getByLabelText("Filter by monitor"), {
            target: { value: "m1" },
        });
        await screen.findByText("No incidents match your selected filters.");
        fireEvent.click(
            await screen.findByRole("button", { name: "Clear filters" }),
        );
        await screen.findByTestId("incident-row-i1");
        unmount();

        // Empty unfiltered incidents (L221, L223) + invalid ?page=abc (L23) + 401 redirect
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input).includes("/monitors"))
                    return jsonResp({ items: [], total: 0 });
                return jsonResp({
                    items: [],
                    page: 1,
                    page_size: 20,
                    total: 0,
                });
            }),
        );
        const { unmount: uIncEmpty } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/incidents?page=abc"]}>
                    <IncidentsPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("No incidents match your selected filters.");
        expect(
            screen.queryByRole("button", { name: "Clear filters" }),
        ).not.toBeInTheDocument();
        uIncEmpty();

        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/incidents"]}>
                    <Routes>
                        <Route path="/incidents" element={<IncidentsPage />} />
                        <Route path="/login" element={<div>Login Gate</div>} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Login Gate");
    });

    it("covers IncidentDetailPage 404, error/retry, resolved details, AI trigger, and deliveries", async () => {
        startSession("t", "r");

        // 1. 401 redirect + 404 Incident not found
        startSession("t", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        const { unmount: uInc401 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/incidents/unauth"]}>
                    <Routes>
                        <Route
                            path="/incidents/:incidentId"
                            element={<IncidentDetailPage />}
                        />
                        <Route
                            path="/login"
                            element={<div>Incident 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Incident 401 Login");
        uInc401();

        startSession("t", "r");
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("missing", { status: 404 })),
        );
        const { unmount } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/incidents/missing"]}>
                    <Routes>
                        <Route
                            path="/incidents/:incidentId"
                            element={<IncidentDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Incident not found");
        unmount();

        // 2. Non-404 error -> Retry -> Loaded incident (without monitor_name), AI error + Retry + Re-run, failed delivery
        let incReq = 0;
        let aiReq = 0;
        let delivReq = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/monitors/m1")) {
                    return jsonResp(sampleMonitor);
                }
                if (url.includes("/ai-analysis") && init?.method === "POST") {
                    return jsonResp({
                        id: "ai-new",
                        incident_id: "i1",
                        status: "completed",
                        summary: "Re-run summary",
                        root_cause: "DB locked",
                        suggested_actions: ["Restart pool"],
                        investigation_steps: ["Inspect locks"],
                        prevention_steps: ["Add index"],
                        model: "gemini-2.0-flash",
                        created_at: "2026-01-01T00:00:00Z",
                    });
                }
                if (url.includes("/ai-analysis")) {
                    aiReq++;
                    if (aiReq === 1)
                        return new Response("ai err", { status: 500 });
                    return jsonResp({
                        id: "ai-1",
                        incident_id: "i1",
                        status: "completed",
                        summary: "Initial summary",
                        root_cause: "Timeout",
                        suggested_actions: ["Retry"],
                        investigation_steps: ["Check logs"],
                        prevention_steps: ["Set circuit breaker"],
                        model: "deterministic-rules",
                        created_at: "2026-01-01T00:00:00Z",
                    });
                }
                if (url.includes("/alert-deliveries")) {
                    delivReq++;
                    if (delivReq === 1)
                        return new Response("deliv err", { status: 500 });
                    return jsonResp({
                        items: [
                            {
                                id: "d1",
                                incident_id: "i1",
                                notification_channel_id: "c1",
                                channel_name: "Ops Slack",
                                channel_type: "slack",
                                event_type: "opened",
                                status: "failed",
                                attempt_count: 2,
                                sent_at: null,
                                error_message: "Slack HTTP 500",
                                created_at: "2026-01-01T10:01:00Z",
                            },
                            {
                                id: "d2",
                                incident_id: "i1",
                                notification_channel_id: "c2",
                                channel_name: "Webhook",
                                channel_type: "unknown" as never,
                                event_type: "resolved",
                                status: "sent",
                                attempt_count: 1,
                                sent_at: "2026-01-01T10:15:00Z",
                                error_message: null,
                                created_at: "2026-01-01T10:15:00Z",
                            },
                        ],
                    });
                }
                if (url.includes("/incidents/i1")) {
                    incReq++;
                    if (incReq === 1 || incReq === 3)
                        return new Response("inc err", { status: 500 });
                    return jsonResp({
                        id: "i1",
                        monitor_id: "m1",
                        monitor_url: "https://api.example.com/checkout",
                        status: "resolved",
                        opened_at: "2026-01-01T10:00:00Z",
                        resolved_at: "2026-01-01T10:15:00Z",
                        failure_count: 3,
                        recovery_count: 2,
                    });
                }
                return jsonResp({});
            }),
        );

        const incDetClient = makeClient();
        const { unmount: uIncDet } = render(
            <QueryClientProvider client={incDetClient}>
                <MemoryRouter initialEntries={["/incidents/i1"]}>
                    <Routes>
                        <Route
                            path="/incidents/:incidentId"
                            element={<IncidentDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Could not load incident");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText(/Incident for Checkout API/);

        const retryBtns = await screen.findAllByRole("button", {
            name: "Retry",
        });
        for (const btn of retryBtns) fireEvent.click(btn);
        await screen.findByText("Initial summary");
        await screen.findByTestId("delivery-error-box");

        // Trigger refresh error while incident cached -> click Retry (line 189)
        await act(async () => {
            await incDetClient.invalidateQueries({
                queryKey: ["incident", "i1"],
            });
        });
        await screen.findByText(/Could not refresh this incident/i);
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));

        fireEvent.click(screen.getByTestId("regenerate-ai-btn"));
        await screen.findByText("Re-run summary");
        uIncDet();

        // Open incident with non-Error initial load failure (L165), failed monitor fetch (L179), listSearch state (L35), pending AI + Analyzing... (L386/392), empty deliveries (L636), and non-ApiError deliveries (L621)
        let resolveSlowAi!: (v: aiApi.AIAnalysis) => void;
        let resolveTriggerAi!: (v: aiApi.AIAnalysis) => void;
        vi.spyOn(incidentsApi, "getIncident")
            .mockRejectedValueOnce("raw-inc-load-err")
            .mockResolvedValueOnce({
                id: "i-open",
                monitor_id: "m-fallback-id",
                monitor_url: "https://api.example.com/fallback",
                status: "open",
                opened_at: "2026-01-01T10:00:00Z",
                resolved_at: null,
                failure_count: 5,
                recovery_count: 0,
            });
        vi.spyOn(monitorsApi, "getMonitor").mockRejectedValueOnce(
            new Error("no monitor"),
        );
        vi.spyOn(aiApi, "fetchIncidentAIAnalysis").mockImplementationOnce(
            () =>
                new Promise<aiApi.AIAnalysis>((r) => {
                    resolveSlowAi = r;
                }),
        );
        vi.spyOn(aiApi, "triggerIncidentAIAnalysis").mockImplementationOnce(
            () =>
                new Promise<aiApi.AIAnalysis>((r) => {
                    resolveTriggerAi = r;
                }),
        );
        vi.spyOn(incidentsApi, "getIncidentDeliveries")
            .mockRejectedValueOnce("raw-deliv-err")
            .mockResolvedValueOnce({ items: [] });

        const { unmount: uOpenInc } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter
                    initialEntries={[
                        {
                            pathname: "/incidents/i-open",
                            state: { listSearch: "status=open" },
                        },
                    ]}
                >
                    <Routes>
                        <Route
                            path="/incidents/:incidentId"
                            element={<IncidentDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Could not load incident");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText(
            "Incident for https://api.example.com/fallback",
        );
        await screen.findByText("Generating incident diagnosis...");
        await screen.findByText("Could not load alert deliveries.");
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await screen.findByText(/No alert deliveries recorded/i);
        await act(async () => {
            resolveSlowAi({
                id: "ai-pend",
                incident_id: "i-open",
                status: "completed",
                summary: "Done",
                root_cause: null,
                suggested_actions: [],
                investigation_steps: [],
                prevention_steps: [],
                model: "gemini-2.0-flash",
                created_at: "2026-01-01T00:00:00Z",
            });
        });
        fireEvent.click(await screen.findByTestId("regenerate-ai-btn"));
        await screen.findByText("Analyzing...");
        await act(async () => {
            resolveTriggerAi({
                id: "ai-pend-2",
                incident_id: "i-open",
                status: "completed",
                summary: "Done 2",
                root_cause: null,
                suggested_actions: [],
                investigation_steps: [],
                prevention_steps: [],
                model: "gemini-2.0-flash",
                created_at: "2026-01-01T00:00:00Z",
            });
        });
        uOpenInc();
    });

    it("covers MonitorsPage filter/clear, Pause+Undo, Delete, Markdown modal, pagination, 401", async () => {
        startSession("t", "r");
        let failNextMonitorsList = true;
        let delCalls = 0;
        let patchToggleFail = true;
        let batchCalls = 0;
        let page2Empty = false;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "admin@example.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                if (url.includes("/monitors/m1") && init?.method === "PATCH") {
                    if (patchToggleFail) {
                        patchToggleFail = false;
                        return jsonResp({ detail: "Toggle denied" }, 400);
                    }
                    const body = JSON.parse(String(init.body));
                    return jsonResp({
                        ...sampleMonitor,
                        enabled: body.enabled,
                    });
                }
                if (url.includes("/monitors/m3") && init?.method === "PATCH") {
                    const body = JSON.parse(String(init.body));
                    return jsonResp({
                        ...sampleMonitor,
                        id: "m3",
                        name: "Page2 Mon",
                        enabled: body.enabled,
                    });
                }
                if (url.includes("/monitors/m1") && init?.method === "DELETE") {
                    delCalls++;
                    if (delCalls === 1)
                        return jsonResp({ detail: "Delete blocked" }, 400);
                    return new Response(null, { status: 204 });
                }
                if (url.includes("/monitors/m3") && init?.method === "DELETE") {
                    return new Response(null, { status: 204 });
                }
                if (url.includes("/monitors/ai-extract")) {
                    return jsonResp({
                        endpoints: [
                            {
                                name: "Ping",
                                url: "https://api.example.com/ping",
                                method: "GET",
                                expected_status_code: 200,
                                check_interval_seconds: 60,
                                timeout_seconds: 10,
                                failure_threshold: 3,
                                recovery_threshold: 2,
                            },
                        ],
                        total_found: 1,
                        warnings: [],
                        used_llm: false,
                    });
                }
                if (url.includes("/monitors/batch")) {
                    batchCalls++;
                    return jsonResp(
                        { created: [], count: batchCalls === 1 ? 2 : 1 },
                        201,
                    );
                }
                if (url.includes("/monitors")) {
                    if (failNextMonitorsList) {
                        failNextMonitorsList = false;
                        return new Response("fail", { status: 500 });
                    }
                    if (url.includes("page=2")) {
                        return jsonResp({
                            items: page2Empty
                                ? []
                                : [
                                      {
                                          ...sampleMonitor,
                                          id: "m3",
                                          name: "Page2 Mon",
                                          enabled: true,
                                      },
                                  ],
                            page: 2,
                            page_size: 20,
                            total: 40,
                        });
                    }
                    return jsonResp({
                        items: [
                            { ...sampleMonitor, created_at: "bad-iso-date" },
                            {
                                ...sampleMonitor,
                                id: "m2",
                                name: "Search",
                                enabled: false,
                            },
                        ],
                        page: 1,
                        page_size: 20,
                        total: 40,
                    });
                }
                return jsonResp({});
            }),
        );

        const client = makeClient();
        const { unmount: uMonMain } = render(
            <QueryClientProvider client={client}>
                <MemoryRouter
                    initialEntries={[
                        {
                            pathname: "/monitors",
                            state: { saveNotice: "Monitor added." },
                        },
                    ]}
                >
                    <Routes>
                        <Route path="/monitors" element={<MonitorsPage />} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Could not load monitors");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText("Checkout API");

        // Filter mismatch -> Clear filter
        fireEvent.change(screen.getByLabelText("Filter this page"), {
            target: { value: "nomatch-xyz" },
        });
        const clearFilterBtn = await screen.findByRole("button", {
            name: "Clear filter",
        });
        fireEvent.click(clearFilterBtn);

        // Pause monitor -> first error triggers toast (L151-158), double click triggers toggleInFlight (L176), then Undo
        const pauseBtn = await screen.findByRole("button", {
            name: "Pause Checkout API",
        });
        fireEvent.click(pauseBtn);
        await screen.findByText("Toggle denied");

        fireEvent.click(
            screen.getByRole("button", { name: "Pause Checkout API" }),
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Pause Checkout API" }),
        );
        const undoBtn = await screen.findByRole("button", { name: "Undo" });
        fireEvent.click(undoBtn);
        await screen.findByText(/resumed\./i);

        // Delete cancel (line 551) -> failure -> retry delete success
        fireEvent.click(screen.getByTestId("delete-m1"));
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        fireEvent.click(screen.getByTestId("delete-m1"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Delete blocked");

        fireEvent.click(screen.getByTestId("delete-m1"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Monitor deleted successfully.");

        // Open Markdown modal via AddMonitorSplit -> extract -> Confirm & Add (covers MonitorsPage onSuccess count=2 L569)
        fireEvent.click(
            screen.getByRole("button", { name: "More ways to add monitors" }),
        );
        fireEvent.click(screen.getByTestId("import-markdown-btn"));
        expect(
            screen.getByText("Import API Endpoints from Markdown"),
        ).toBeInTheDocument();
        fireEvent.change(
            screen.getByLabelText(/Or Paste Markdown Content Directly/i),
            { target: { value: "### GET /ping" } },
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByRole("button", { name: /Confirm & Add/i });
        fireEvent.click(screen.getByRole("button", { name: /Confirm & Add/i }));
        await screen.findByText(/2 monitors imported successfully!/i);

        // Second import with count=1 -> singular message (L569)
        fireEvent.click(
            screen.getByRole("button", { name: "More ways to add monitors" }),
        );
        fireEvent.click(screen.getByTestId("import-markdown-btn"));
        fireEvent.change(
            screen.getByLabelText(/Or Paste Markdown Content Directly/i),
            { target: { value: "### GET /ping2" } },
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByRole("button", { name: /Confirm & Add/i });
        fireEvent.click(screen.getByRole("button", { name: /Confirm & Add/i }));
        await screen.findByText(/1 monitor imported successfully!/i);

        // Non-Error catches for toggle (L156), delete (L110), and refresh list (L257)
        const updSpy = vi
            .spyOn(monitorsApi, "updateMonitor")
            .mockRejectedValueOnce("raw-tog-err");
        fireEvent.click(
            screen.getByRole("button", { name: "Pause Checkout API" }),
        );
        await screen.findByText("The monitor could not be updated.");
        updSpy.mockRestore();

        const delSpy = vi
            .spyOn(monitorsApi, "deleteMonitor")
            .mockRejectedValueOnce("raw-del-err");
        fireEvent.click(screen.getByTestId("delete-m1"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Could not delete monitor. Please try again.");
        delSpy.mockRestore();

        const listMonSpy = vi
            .spyOn(monitorsApi, "listMonitors")
            .mockRejectedValueOnce("raw-list-err");
        await act(async () => {
            await client.invalidateQueries({ queryKey: ["monitors"] });
        });
        await screen.findByRole("button", { name: "Retry" });
        listMonSpy.mockRestore();
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        await screen.findByText("Checkout API");

        // Pagination Next -> cache page=1 AND undefined page=99 untouched on toggle/delete m3 (L120-121, L131, L193) + missing pendingDeleteMonitor (L85-86)
        client.setQueryData(["monitors", 99], undefined);
        fireEvent.click(screen.getByRole("button", { name: "Next" }));
        await screen.findByText("Page2 Mon");

        fireEvent.click(
            screen.getByRole("button", { name: "Pause Page2 Mon" }),
        );
        await screen.findByText(/paused\./i);

        // Open delete dialog for m3, then refetch page 2 empty so pendingDeleteMonitor becomes null (L85-86), then cancel; then pause/delete via Prev
        fireEvent.click(screen.getByTestId("delete-m3"));
        page2Empty = true;
        await act(async () => {
            await client.invalidateQueries({ queryKey: ["monitors"] });
        });
        await screen.findByText("This monitor will be permanently removed.");
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        page2Empty = false;
        await act(async () => {
            await client.invalidateQueries({ queryKey: ["monitors"] });
        });
        await screen.findByText("Page2 Mon");
        fireEvent.click(screen.getByTestId("delete-m3"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Monitor deleted successfully.");
        fireEvent.click(screen.getByRole("button", { name: "Previous" }));
        await screen.findByText("Checkout API");
        uMonMain();

        // Empty list state (L264) & 401 redirect (L90-91) + invalid ?page=abc (L71)
        startSession("t", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input).includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "a@b.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                return jsonResp({
                    items: [],
                    page: 1,
                    page_size: 20,
                    total: 0,
                });
            }),
        );
        const { unmount: uMonEmpty } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors?page=abc"]}>
                    <MonitorsPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("No monitors yet");
        uMonEmpty();

        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors"]}>
                    <Routes>
                        <Route path="/monitors" element={<MonitorsPage />} />
                        <Route
                            path="/login"
                            element={<div>Monitors 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Monitors 401 Login");
    }, 20000);

    it("covers MonitorFormPage create/edit/no-op/404/401 and MonitorDetailPage flows", async () => {
        startSession("t", "r");

        // 1. MonitorFormPage create -> 401 redirect (including /auth/refresh 401), then 422 (L74) and 201 success (L64-68)
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input).includes("/auth/refresh")) {
                    return new Response("expired", { status: 401 });
                }
                return new Response("unauth", { status: 401 });
            }),
        );
        const { unmount } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/new"]}>
                    <Routes>
                        <Route
                            path="/monitors/new"
                            element={<MonitorFormPage />}
                        />
                        <Route path="/login" element={<div>Login Redir</div>} />
                        <Route
                            path="/monitors"
                            element={<div>Monitors Dest</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "New Mon" },
        });
        fireEvent.change(screen.getByLabelText("URL"), {
            target: { value: "https://new.example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Create monitor" }));
        await screen.findByText("Login Redir");
        unmount();

        startSession("t", "r");
        let createStep = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
                createStep++;
                if (createStep === 1)
                    return jsonResp({ detail: "Name conflict" }, 422);
                return jsonResp(sampleMonitor, 201);
            }),
        );
        const { unmount: uCreateOk } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/new"]}>
                    <Routes>
                        <Route
                            path="/monitors/new"
                            element={<MonitorFormPage />}
                        />
                        <Route
                            path="/monitors"
                            element={<div>Monitors Dest</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "Create Ok" },
        });
        fireEvent.change(screen.getByLabelText("URL"), {
            target: { value: "https://ok.example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Create monitor" }));
        await screen.findByText("Name conflict");
        fireEvent.click(screen.getByRole("button", { name: "Create monitor" }));
        await screen.findByText("Monitors Dest");
        uCreateOk();

        // 2. MonitorFormPage edit: GET 401 -> /login (line 57), GET 404, unchanged no-op, PATCH 401 (lines 103-106), PATCH 422 (line 107), PATCH success
        startSession("t", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        const { unmount: uEdit401 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m-401/edit"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId/edit"
                            element={<MonitorFormPage />}
                        />
                        <Route
                            path="/login"
                            element={<div>Edit GET 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Edit GET 401 Login");
        uEdit401();

        startSession("t", null);
        let getCalls = 0;
        let patchCalls = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
                if (init?.method === "PATCH") {
                    patchCalls++;
                    if (patchCalls === 1)
                        return new Response("unauth", { status: 401 });
                    if (patchCalls === 2) {
                        return jsonResp({ detail: "Bad edit field" }, 422);
                    }
                    return jsonResp(sampleMonitor);
                }
                getCalls++;
                if (getCalls === 1)
                    return new Response("missing", { status: 404 });
                if (getCalls === 2)
                    return new Response("server err", { status: 500 });
                return jsonResp(sampleMonitor);
            }),
        );
        const { unmount: u2 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m1/edit"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId/edit"
                            element={<MonitorFormPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Monitor not found.");
        u2();

        const editRetryClient = makeClient();
        const { unmount: u2Err } = render(
            <QueryClientProvider client={editRetryClient}>
                <MemoryRouter initialEntries={["/monitors/m-retry/edit"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId/edit"
                            element={<MonitorFormPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Could not load monitor");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByLabelText("Name");
        u2Err();

        // Unchanged submit navigates straight to /monitors without PATCH (lines 82-86)
        const { unmount: uNoop } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m1/edit"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId/edit"
                            element={<MonitorFormPage />}
                        />
                        <Route
                            path="/monitors"
                            element={<div>Unchanged Dest</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByLabelText("Name");
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await screen.findByText("Unchanged Dest");
        uNoop();

        // Changed submit -> 401 redirect (lines 103-106)
        const { unmount: uPatch401 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m1/edit"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId/edit"
                            element={<MonitorFormPage />}
                        />
                        <Route
                            path="/login"
                            element={<div>Edit PATCH 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.change(await screen.findByLabelText("Name"), {
            target: { value: "Changed 401" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await screen.findByText("Edit PATCH 401 Login");
        uPatch401();

        startSession("t", "r");
        const formEditClient = makeClient();
        const { unmount: u3 } = render(
            <QueryClientProvider client={formEditClient}>
                <MemoryRouter initialEntries={["/monitors/m1/edit"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId/edit"
                            element={<MonitorFormPage />}
                        />
                        <Route
                            path="/monitors"
                            element={<div>Monitors After Save</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        const nameInput = await screen.findByLabelText("Name");
        // Refresh error in edit mode with non-Error rejection ("Showing the last successful snapshot." -> L134)
        const gmEditSpy = vi
            .spyOn(monitorsApi, "getMonitor")
            .mockRejectedValueOnce("raw-form-refresh");
        await act(async () => {
            await formEditClient.invalidateQueries();
        });
        await screen.findByText(/Showing the last successful snapshot/i);
        gmEditSpy.mockRestore();

        fireEvent.change(nameInput, { target: { value: "Updated Mon" } });
        // 422 throws to form (line 107) -> then 200 succeeds
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await screen.findByText("Bad edit field");
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await screen.findByText("Monitors After Save");
        u3();

        // 3. MonitorDetailPage: 401 redirect (line 113), error/retry -> loaded with <60s & bad created_at -> refresh error Retry (line 256) -> delete
        startSession("t", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        const { unmount: uDet401 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m-det-401"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId"
                            element={<MonitorDetailPage />}
                        />
                        <Route
                            path="/login"
                            element={<div>Detail 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Detail 401 Login");
        uDet401();

        startSession("t", "r");
        let monDetCalls = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "a@b.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                if (url.includes("/results")) {
                    return jsonResp({
                        items: [],
                        page: 1,
                        page_size: 20,
                        total: 0,
                    });
                }
                if (init?.method === "DELETE") {
                    return new Response(null, { status: 204 });
                }
                monDetCalls++;
                if (monDetCalls === 1 || monDetCalls === 3)
                    return new Response("err", { status: 500 });
                return jsonResp({
                    ...sampleMonitor,
                    health_status: "failing",
                    consecutive_failures: 3,
                    consecutive_successes: 0,
                    next_check_at: new Date(Date.now() + 15_000).toISOString(),
                    created_at: "not-a-valid-date",
                });
            }),
        );

        const monDetClient = makeClient();
        const { unmount: uDet1 } = render(
            <QueryClientProvider client={monDetClient}>
                <MemoryRouter initialEntries={["/monitors/m1"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId"
                            element={<MonitorDetailPage />}
                        />
                        <Route
                            path="/monitors"
                            element={<div>Monitors List After Del</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Could not load monitor");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText("Runtime status");
        expect(screen.getByTestId("consecutive-failures")).toHaveTextContent(
            "3",
        );

        // Trigger cached monitor refresh error -> click Retry (line 256)
        await act(async () => {
            await monDetClient.invalidateQueries({
                queryKey: ["monitor", "m1"],
            });
        });
        await screen.findByText(/Could not refresh this monitor/i);
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));

        fireEvent.click(await screen.findByTestId("delete-monitor-btn"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Monitors List After Del");
        uDet1();

        // MonitorDetailPage extra states: 404 (L160-179), non-Error load fail (L168), healthy/unknown/paused + delete error (L127-135)
        vi.spyOn(monitorsApi, "getMonitor")
            .mockRejectedValueOnce(new monitorsApi.ApiError("Not found", 404))
            .mockRejectedValueOnce("raw-mon-err")
            .mockResolvedValueOnce({
                ...sampleMonitor,
                enabled: true,
                health_status: "healthy",
                next_check_at: null,
                backoff_until: null,
                created_at: null as never,
            })
            .mockResolvedValueOnce({
                ...sampleMonitor,
                enabled: true,
                health_status: "unknown",
            })
            .mockResolvedValueOnce({
                ...sampleMonitor,
                enabled: false,
                health_status: "healthy",
                backoff_until: new Date(Date.now() + 180_000).toISOString(),
            });
        vi.spyOn(monitorsApi, "deleteMonitor").mockRejectedValueOnce(
            new monitorsApi.ApiError("Cannot delete", 400),
        );

        const { unmount: uDet404 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter
                    initialEntries={[
                        {
                            pathname: "/monitors/missing",
                            state: { listSearch: "page=2" },
                        },
                    ]}
                >
                    <Routes>
                        <Route
                            path="/monitors/:monitorId"
                            element={<MonitorDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Monitor not found");
        uDet404();

        const { unmount: uDetHealthy } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m-h"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId"
                            element={<MonitorDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Could not load monitor");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(
            (await screen.findAllByText("Healthy")).length,
        ).toBeGreaterThanOrEqual(2);
        uDetHealthy();

        const { unmount: uDetUnk } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m-u"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId"
                            element={<MonitorDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Unknown");
        uDetUnk();

        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/monitors/m-p"]}>
                    <Routes>
                        <Route
                            path="/monitors/:monitorId"
                            element={<MonitorDetailPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Paused");
        fireEvent.click(await screen.findByTestId("delete-monitor-btn"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Cannot delete");

        // Non-Error delete rejection (L132)
        vi.spyOn(monitorsApi, "deleteMonitor").mockRejectedValueOnce(
            "raw-det-del",
        );
        fireEvent.click(await screen.findByTestId("delete-monitor-btn"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Could not delete monitor. Please try again.");
    }, 20000);
});
