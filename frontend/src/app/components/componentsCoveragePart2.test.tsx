import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTokens, startSession } from "../../lib/auth";
import type { DashboardMonitorRow } from "../../lib/dashboard";
import type { CheckResult } from "../../lib/monitors";
import { CheckHistory } from "./CheckHistory";
import { CheckPlot } from "./CheckPlot";
import { Constellation } from "./Constellation";
import { defaultOrientation, drawConstellation } from "./constellationScene";
import { FleetAnalysis } from "./FleetAnalysis";
import { FleetSnapshot } from "./FleetSnapshot";
import { HistoricalAnalytics } from "./HistoricalAnalytics";
import { ImportMarkdownModal } from "./ImportMarkdownModal";
import { IncidentWeek } from "./IncidentWeek";
import { MonitorForm } from "./MonitorForm";
import { PasswordField } from "./PasswordField";
import { RecentChecks } from "./RecentChecks";
import { SetupChecklist } from "./SetupChecklist";
import { WorkspaceLayout } from "./WorkspaceLayout";
import * as monitorsApi from "../../lib/monitorsApi";
import { ApiError } from "../../lib/monitorsApi";
import { DEFAULT_FORM_VALUES } from "../../lib/monitors";

function makeClient() {
    return new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
}

const origGetContext = HTMLCanvasElement.prototype.getContext;

describe("frontend components coverage part 2", () => {
    afterEach(() => {
        clearTokens();
        localStorage.clear();
        HTMLCanvasElement.prototype.getContext = origGetContext;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("covers Constellation canvas rendering, pointer drag/select, filters, and scene", () => {
        const mockCtx = {
            setTransform: vi.fn(),
            clearRect: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
            arc: vi.fn(),
            fill: vi.fn(),
            rect: vi.fn(),
            closePath: vi.fn(),
            setLineDash: vi.fn(),
            globalAlpha: 1,
            fillStyle: "",
            strokeStyle: "",
            lineWidth: 1,
        };
        HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx) as never;
        HTMLElement.prototype.setPointerCapture = vi.fn();
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            cb(0);
            return 1;
        });
        vi.stubGlobal("cancelAnimationFrame", vi.fn());

        const rows: DashboardMonitorRow[] = [
            {
                id: "m1",
                name: "Auth API",
                url: "https://auth.example.com",
                paused: false,
                health: "healthy",
                lastCheckedAt: "2026-01-01T12:00:00Z",
                lastResponseTimeMs: 42,
                openIncidentId: null,
            },
            {
                id: "m2",
                name: "Pay API",
                url: "https://pay.example.com",
                paused: false,
                health: "failing",
                lastCheckedAt: "bad-date",
                lastResponseTimeMs: null,
                openIncidentId: "inc-2",
            },
            {
                id: "m3",
                name: "Paused API",
                url: "https://paused.example.com",
                paused: true,
                health: "unknown",
                lastCheckedAt: null,
                lastResponseTimeMs: null,
                openIncidentId: null,
            },
            {
                id: "m4",
                name: "Unknown Active API",
                url: "https://unk.example.com",
                paused: false,
                health: "unknown",
                lastCheckedAt: "2026-01-01T12:05:00Z",
                lastResponseTimeMs: 120,
                openIncidentId: null,
            },
        ];

        // Compute exact projected coordinate of m1 so click hits it directly
        const projected = drawConstellation(
            mockCtx as unknown as CanvasRenderingContext2D,
            rows,
            defaultOrientation,
            "m1",
            false,
        );
        const targetNode = projected.find((n) => n.monitor.id === "m1")!;

        const client = makeClient();
        const { unmount } = render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <Constellation rows={[]} />
                    <Constellation rows={rows} />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        // Controls: rotate left, right, reset, dropdown, filter
        fireEvent.click(
            screen.getByRole("button", { name: "Rotate constellation left" }),
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Rotate constellation right" }),
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Reset constellation view" }),
        );

        const canvas = document.querySelector("canvas")!;
        canvas.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 520, height: 216 }) as DOMRect;

        // Dispatch pointer events with explicit pointerId/isPrimary/pointerType properties
        const firePtr = (
            el: Element,
            type: "pointerdown" | "pointermove" | "pointerup",
            opts: {
                pointerId: number;
                isPrimary?: boolean;
                button?: number;
                pointerType?: string;
                clientX: number;
                clientY: number;
            },
        ) => {
            const ev = new MouseEvent(type, {
                bubbles: true,
                button: opts.button ?? 0,
                clientX: opts.clientX,
                clientY: opts.clientY,
            });
            Object.assign(ev, {
                pointerId: opts.pointerId,
                isPrimary: opts.isPrimary ?? true,
                pointerType: opts.pointerType ?? "mouse",
            });
            fireEvent(el, ev);
        };

        // Short click misses any node when far away, then touch short click selects nearest node
        firePtr(canvas, "pointerdown", {
            pointerId: 10,
            clientX: 1,
            clientY: 1,
        });
        firePtr(canvas, "pointerup", {
            pointerId: 10,
            pointerType: "touch",
            clientX: 1,
            clientY: 1,
        });

        // Short click selects nearest node
        firePtr(canvas, "pointerdown", {
            pointerId: 1,
            clientX: targetNode.x,
            clientY: targetNode.y,
        });
        firePtr(canvas, "pointermove", {
            pointerId: 1,
            clientX: targetNode.x + 1,
            clientY: targetNode.y,
        });
        // Mismatched pointerId during drag is ignored safely
        firePtr(canvas, "pointermove", {
            pointerId: 99,
            clientX: targetNode.x + 2,
            clientY: targetNode.y,
        });
        firePtr(canvas, "pointerup", {
            pointerId: 1,
            pointerType: "mouse",
            clientX: targetNode.x,
            clientY: targetNode.y,
        });
        // pointermove with no active drag pointer returns early
        firePtr(canvas, "pointermove", {
            pointerId: 1,
            clientX: targetNode.x + 5,
            clientY: targetNode.y,
        });

        // Drag rotates and ignores point click
        firePtr(canvas, "pointerdown", {
            pointerId: 2,
            clientX: 100,
            clientY: 100,
        });
        firePtr(canvas, "pointermove", {
            pointerId: 2,
            clientX: 140,
            clientY: 120,
        });
        firePtr(canvas, "pointerup", {
            pointerId: 2,
            pointerType: "touch",
            clientX: 140,
            clientY: 120,
        });
        fireEvent(canvas, new Event("lostpointercapture", { bubbles: true }));

        // Non-primary & mismatched pointerup are ignored safely
        firePtr(canvas, "pointerdown", {
            isPrimary: false,
            pointerId: 3,
            clientX: 10,
            clientY: 10,
        });
        firePtr(canvas, "pointerup", {
            pointerId: 3,
            clientX: 10,
            clientY: 10,
        });

        // Change endpoint dropdown
        fireEvent.change(screen.getByLabelText("Endpoint in constellation"), {
            target: { value: "m1" },
        });
        expect(screen.getByText("42 ms")).toBeInTheDocument();

        // Filter to Failing -> then switch back to All
        fireEvent.click(screen.getByRole("button", { name: /Failing/ }));
        expect(screen.getByText("No check yet")).toBeInTheDocument();
        expect(
            screen.getByRole("link", { name: /Open incident for Pay API/i }),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /All/ }));
        unmount();

        // Failing filter with zero failing rows shows empty status message
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <Constellation rows={[rows[0]]} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.click(screen.getByRole("button", { name: /Failing/ }));
        expect(screen.getByText("No failing endpoints.")).toBeInTheDocument();
    }, 20000);

    it("covers FleetAnalysis, FleetSnapshot, and IncidentWeek", async () => {
        const todayIso = new Date().toISOString();
        const futureIso = new Date(Date.now() + 86400_000).toISOString();
        const oldIso = new Date(Date.now() - 10 * 86400_000).toISOString();
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response("err", { status: 500 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        items: Array.from({ length: 100 }, (_, i) => ({
                            id: i === 0 ? "inc-dup" : `inc-${i}`,
                            monitor_id: "m1",
                            status: "open",
                            opened_at: todayIso,
                            resolved_at: null,
                            failure_count: 3,
                            recovery_count: 0,
                        })),
                        page: 1,
                        page_size: 100,
                        total: 102,
                    }),
                    { status: 200 },
                ),
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        items: [
                            {
                                id: "inc-dup",
                                monitor_id: "m1",
                                status: "resolved",
                                opened_at: oldIso,
                                resolved_at: todayIso,
                                failure_count: 2,
                                recovery_count: 2,
                            },
                            {
                                id: "inc-future",
                                monitor_id: "m1",
                                status: "open",
                                opened_at: futureIso,
                                resolved_at: null,
                                failure_count: 1,
                                recovery_count: 0,
                            },
                            {
                                id: "inc-one-day",
                                monitor_id: "m1",
                                status: "open",
                                opened_at: new Date(
                                    Date.now() - 86400_000,
                                ).toISOString(),
                                resolved_at: null,
                                failure_count: 1,
                                recovery_count: 0,
                            },
                        ],
                        page: 2,
                        page_size: 100,
                        total: 102,
                    }),
                    { status: 200 },
                ),
            )
            .mockResolvedValueOnce(
                new Response("err-refresh", { status: 500 }),
            );
        vi.stubGlobal("fetch", fetchMock);

        const rows: DashboardMonitorRow[] = [
            {
                id: "m1",
                name: "Fast API",
                url: "https://fast.example.com",
                paused: false,
                health: "healthy",
                lastCheckedAt: todayIso,
                lastResponseTimeMs: 40,
                openIncidentId: null,
            },
            {
                id: "m3",
                name: "Slow API",
                url: "https://slow.example.com",
                paused: false,
                health: "healthy",
                lastCheckedAt: oldIso,
                lastResponseTimeMs: 240,
                openIncidentId: null,
            },
            {
                id: "m2",
                name: "Untimed API",
                url: "https://untimed.example.com",
                paused: false,
                health: "unknown",
                lastCheckedAt: null,
                lastResponseTimeMs: null,
                openIncidentId: null,
            },
        ];

        const client = makeClient();
        const { unmount } = render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <FleetAnalysis rows={rows} />
                    <FleetAnalysis rows={[rows[2]]} />
                    <FleetSnapshot rows={rows} />
                    <FleetSnapshot rows={[rows[2]]} />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        // IncidentWeek initially shows error -> retry loads 2 pages
        const retryBtn = await screen.findAllByRole("button", {
            name: "Retry",
        });
        fireEvent.click(retryBtn[0]);
        await screen.findAllByLabelText(/incident openings/i);

        const fireHover = (el: Element, pointerType = "mouse") => {
            const ev = new MouseEvent("pointerover", { bubbles: true });
            Object.assign(ev, { pointerType });
            fireEvent(el, ev);
        };

        // Click, focus, touch-ignore & mouse-enter day bars (including 1 incident opened singular label)
        const dayBtns = screen.getAllByRole("button", {
            name: /incident openings/i,
        });
        fireEvent.click(dayBtns[0]);
        fireEvent.click(dayBtns[dayBtns.length - 2]);
        fireEvent.focus(dayBtns[1]);
        fireHover(dayBtns[2], "touch");
        fireHover(dayBtns[2], "mouse");

        // Switch tabs on FleetAnalysis (Health & Latency, both timed, 0ms-peak, and untimed)
        const healthBtns = screen.getAllByRole("button", { name: "Health" });
        fireEvent.click(healthBtns[0]);
        const latencyBtns = screen.getAllByRole("button", { name: "Latency" });
        fireEvent.click(latencyBtns[0]);
        fireEvent.click(latencyBtns[1]);
        expect(
            screen.getByText("No active endpoint has a timed response yet."),
        ).toBeInTheDocument();

        // FleetSnapshot pulse interactions (mouse + touch ignored) & empty fallback
        const pulseBtn = screen.getByRole("button", {
            name: "Fast API · healthy",
        });
        fireEvent.click(pulseBtn);
        fireEvent.focus(pulseBtn);
        fireHover(pulseBtn, "touch");
        fireHover(pulseBtn, "mouse");
        expect(
            screen.getByText(
                "The fleet pulse appears after the first scheduled checks.",
            ),
        ).toBeInTheDocument();
        unmount();

        // 0ms-latency endpoint covers stats.peak || 1 branch in FleetAnalysis
        const zeroRow: DashboardMonitorRow = {
            ...rows[0],
            id: "m-zero",
            lastResponseTimeMs: 0,
        };
        const zeroView = render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <FleetAnalysis rows={[zeroRow]} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.click(zeroView.getByRole("button", { name: "Latency" }));
        zeroView.unmount();

        // IncidentWeek refresh error banner when cached data exists -> click Retry
        render(
            <QueryClientProvider client={client}>
                <IncidentWeek />
            </QueryClientProvider>,
        );
        const weekRetry = await screen.findByRole("button", { name: "Retry" });
        fireEvent.click(weekRetry);
    }, 20000);

    it("covers CheckPlot, CheckHistory, HistoricalAnalytics, and RecentChecks", async () => {
        const t1 = "2026-01-01T10:00:00Z";
        const t2 = "2026-01-01T10:05:00Z";
        const t3 = "2026-01-01T10:08:00Z";
        const checks: CheckResult[] = [
            {
                id: "c1",
                checked_at: t1,
                status: "failing",
                http_status_code: null,
                response_time_ms: null,
                timeout: true,
                connection_error: false,
                ssl_error: false,
                error_message: "Timeout",
                response_body_excerpt: "Body excerpt line",
            },
            {
                id: "c2",
                checked_at: t2,
                status: "healthy",
                http_status_code: 200,
                response_time_ms: 85,
                timeout: false,
                connection_error: false,
                ssl_error: false,
                error_message: null,
                response_body_excerpt: "OK payload",
            },
            {
                id: "c3",
                checked_at: t3,
                status: "healthy",
                http_status_code: 200,
                response_time_ms: 140,
                timeout: false,
                connection_error: false,
                ssl_error: false,
                error_message: null,
                response_body_excerpt: "Latest c3 payload",
            },
        ];

        render(<CheckPlot checks={[]} />);
        const { unmount: unmountZeroPlot } = render(
            <CheckPlot
                checks={[{ ...checks[1], id: "c-zero", response_time_ms: 0 }]}
            />,
        );
        unmountZeroPlot();
        render(<CheckPlot checks={checks} />);

        const prevBtn = screen.getByRole("button", { name: "Previous check" });
        const nextBtn = screen.getByRole("button", { name: "Next check" });
        fireEvent.click(prevBtn);
        fireEvent.click(prevBtn);
        expect(screen.getByText("No HTTP response")).toBeInTheDocument();
        expect(screen.getByText("Latency unavailable")).toBeInTheDocument();
        fireEvent.click(nextBtn);
        const pt = screen.getByRole("button", { name: /latency unavailable/i });
        fireEvent.click(pt);
        fireEvent.focus(pt);
        const touchHoverEv = new MouseEvent("pointerover", { bubbles: true });
        Object.assign(touchHoverEv, { pointerType: "touch" });
        fireEvent(pt, touchHoverEv);
        const hoverEv = new MouseEvent("pointerover", { bubbles: true });
        Object.assign(hoverEv, { pointerType: "mouse" });
        fireEvent(pt, hoverEv);

        // RecentChecks & CheckHistory + HistoricalAnalytics
        let failMonitorResults = false;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/results")) {
                    if (failMonitorResults) {
                        return new Response("refresh boom", { status: 500 });
                    }
                    if (url.includes("status=failing")) {
                        return new Response(
                            JSON.stringify({ detail: "Bad query" }),
                            { status: 422 },
                        );
                    }
                    return new Response(
                        JSON.stringify({
                            items: checks,
                            page: 1,
                            page_size: 20,
                            total: 40,
                        }),
                        { status: 200 },
                    );
                }
                return new Response("not found", { status: 404 });
            }),
        );

        const client = makeClient();
        const { unmount: unmountHistory } = render(
            <QueryClientProvider client={client}>
                <RecentChecks monitorId="mon-1" />
                <CheckHistory monitorId="mon-1" />
            </QueryClientProvider>,
        );

        await screen.findByText("Timeout");
        // Expand excerpt inside CheckHistory table row AND collapse it (line 173)
        const expandRowBtn = screen.getByRole("button", { name: /Timeout/i });
        fireEvent.click(expandRowBtn);
        fireEvent.click(
            await screen.findByRole("button", {
                name: /Hide response excerpt/i,
            }),
        );

        fireEvent.change(screen.getByLabelText("Recent check sample"), {
            target: { value: "5" },
        });
        const summaryEl = screen.getByText("Latest response excerpt");
        const detailsEl = summaryEl.closest("details")!;
        detailsEl.open = true;
        fireEvent(detailsEl, new Event("toggle"));

        fireEvent.click(
            screen.getByRole("button", { name: "Refresh latest check" }),
        );
        // Wait for Refreshing... -> idle label before triggering failing refresh
        await screen.findByRole("button", { name: "Refresh latest check" });

        // RecentChecks & CheckHistory error while cached data exists -> Retry
        failMonitorResults = true;
        fireEvent.click(
            screen.getByRole("button", { name: "Refresh latest check" }),
        );
        await screen.findByText(/Couldn’t refresh recent checks/i);
        await act(async () => {
            await client.invalidateQueries({ queryKey: ["monitor-results"] });
        });
        const chRetryBtn = await screen.findByRole("button", { name: "Retry" });
        fireEvent.click(chRetryBtn);

        failMonitorResults = false;
        fireEvent.click(
            screen.getByRole("button", { name: "Retry latest results" }),
        );
        await screen.findByRole("button", { name: "Refresh latest check" });

        // Intl.DateTimeFormat throwing fallback in CheckHistory formatLocalTime/formatUtcTime (lines 35, 48)
        const dtfSpy = vi
            .spyOn(Intl, "DateTimeFormat")
            .mockImplementation(() => {
                throw new Error("bad locale");
            });
        const intlView = render(
            <QueryClientProvider client={client}>
                <CheckHistory monitorId="mon-1" />
            </QueryClientProvider>,
        );
        await intlView.findAllByText("2026-01-01T10:00:00Z");
        intlView.unmount();
        dtfSpy.mockRestore();

        // Pagination in CheckHistory (Next -> Prev)
        const nextPageBtn = await screen.findByRole("button", {
            name: "Next page",
        });
        fireEvent.click(nextPageBtn);
        fireEvent.click(
            await screen.findByRole("button", { name: "Previous page" }),
        );

        // Filter status=failing triggers cached refresh warning -> Retry
        fireEvent.change(screen.getByLabelText("Status"), {
            target: { value: "failing" },
        });
        await screen.findByText(/Could not load check history|Bad query/i);
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        fireEvent.change(screen.getByLabelText("Status"), {
            target: { value: "" },
        });

        // CheckHistory: open custom range awaiting dates -> invalid range error (L336) -> valid dates -> Analyze latency + Compare
        fireEvent.click(screen.getByRole("button", { name: "Custom" }));
        expect(
            screen.getByText(
                "Select a From and To date above to load results.",
            ),
        ).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText("From"), {
            target: { value: "2026-01-02T00:00" },
        });
        fireEvent.change(screen.getByLabelText("To"), {
            target: { value: "2026-01-01T00:00" },
        });
        expect(screen.getByRole("alert")).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText("From"), {
            target: { value: "2026-01-01T00:00" },
        });
        fireEvent.change(screen.getByLabelText("To"), {
            target: { value: "2026-01-01T12:00" },
        });

        const analyzeBtn = await screen.findByRole("button", {
            name: "Analyze latency",
        });
        fireEvent.click(analyzeBtn);
        await screen.findByText("Latency percentiles");

        fireEvent.click(screen.getByLabelText("Compare previous period"));
        await screen.findAllByText(/Previous P95/i);

        const bucketBtns = screen.getAllByRole("button", { name: /P95/i });
        fireEvent.click(bucketBtns[0]);
        fireEvent.focus(bucketBtns[1]);
        const bucketTouchHover = new MouseEvent("pointerover", {
            bubbles: true,
        });
        Object.assign(bucketTouchHover, { pointerType: "touch" });
        fireEvent(bucketBtns[2], bucketTouchHover);
        const bucketHover = new MouseEvent("pointerover", { bubbles: true });
        Object.assign(bucketHover, { pointerType: "mouse" });
        fireEvent(bucketBtns[2], bucketHover);

        // Switch back to preset 24h while Analyze latency is open -> covers isCustom=false from/to="" (L428-429)
        fireEvent.click(screen.getByRole("button", { name: "24 hours" }));

        // HistoricalAnalytics: non-ApiError initial failure -> Retry -> empty results -> out-of-range + null latency gaps + background refresh error (L84, L108, L369)
        let haMode = 0;
        vi.spyOn(monitorsApi, "getMonitorResults").mockImplementation(
            async () => {
                haMode++;
                if (haMode === 1) throw new Error("non-api ha fail");
                if (haMode === 2)
                    return { items: [], page: 1, page_size: 100, total: 0 };
                if (haMode >= 4) throw new Error("ha bg refresh err");
                return {
                    items: [
                        {
                            ...checks[0],
                            id: "c-null-err",
                            error_message: null,
                            checked_at: new Date(
                                Date.now() - 3600_000 * 5,
                            ).toISOString(),
                            response_time_ms: null,
                        },
                        {
                            ...checks[1],
                            id: "c-in-range-1",
                            checked_at: new Date(
                                Date.now() - 120_000,
                            ).toISOString(),
                            response_time_ms: 55,
                        },
                        {
                            ...checks[1],
                            id: "c-in-range-null",
                            checked_at: new Date(
                                Date.now() - 90_000,
                            ).toISOString(),
                            response_time_ms: null,
                        },
                        {
                            ...checks[1],
                            id: "c-in-range-2",
                            checked_at: new Date(
                                Date.now() - 60_000,
                            ).toISOString(),
                            response_time_ms: 75,
                        },
                    ],
                    page: 1,
                    page_size: 100,
                    total: 4,
                };
            },
        );
        const haExtraClient = makeClient();
        const haExtraView = render(
            <QueryClientProvider client={haExtraClient}>
                <HistoricalAnalytics
                    monitorId="mon-ha-extra"
                    range="1h"
                    from=""
                    to=""
                    status=""
                    compare={false}
                />
            </QueryClientProvider>,
        );
        const haRetry = await haExtraView.findByRole("button", {
            name: "Try again",
        });
        fireEvent.click(haRetry);
        await haExtraView.findByText(/No timed checks/i);
        await act(async () => {
            await haExtraClient.invalidateQueries();
        });
        expect(
            (await haExtraView.findAllByText("Latency percentiles")).length,
        ).toBeGreaterThanOrEqual(2);
        await act(async () => {
            await haExtraClient.invalidateQueries();
        });
        await haExtraView.findByText(/Couldn’t refresh latency data/i);
        haExtraView.unmount();

        // Single check in RecentChecks (singular "1 recorded check") + failing check with error_message=null & page_size=0 in CheckHistory (L155, L247)
        vi.spyOn(monitorsApi, "getMonitorResults")
            .mockResolvedValueOnce({
                items: [checks[0]],
                page: 1,
                page_size: 5,
                total: 1,
            })
            .mockResolvedValueOnce({
                items: [
                    {
                        ...checks[0],
                        id: "c-fail-null",
                        status: "failing",
                        http_status_code: 502,
                        response_time_ms: 120,
                        error_message: null,
                    },
                ],
                page: 1,
                page_size: 0,
                total: 1,
            });
        const singleRcView = render(
            <QueryClientProvider client={makeClient()}>
                <RecentChecks monitorId="mon-single" />
                <CheckHistory monitorId="mon-null-err" />
            </QueryClientProvider>,
        );
        await singleRcView.findByText(/1 recorded check/i);
        expect(await singleRcView.findByText(/502/)).toBeInTheDocument();
        singleRcView.unmount();
        vi.restoreAllMocks();

        // HistoricalAnalytics previousPeriod error + Retry (without RecentChecks stealing call 1)
        let histCall = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
                histCall++;
                if (histCall === 1) {
                    return new Response(
                        JSON.stringify({
                            items: checks,
                            page: 1,
                            page_size: 100,
                            total: 2,
                        }),
                        { status: 200 },
                    );
                }
                return new Response("err", { status: 500 });
            }),
        );
        const histErrClient = makeClient();
        render(
            <QueryClientProvider client={histErrClient}>
                <HistoricalAnalytics
                    monitorId="mon-err"
                    range="1h"
                    from=""
                    to=""
                    status=""
                    compare={true}
                />
            </QueryClientProvider>,
        );
        await screen.findByText("Couldn’t load the previous period.");
        const tryAgainBtns = screen.getAllByRole("button", {
            name: "Try again",
        });
        for (const btn of tryAgainBtns) fireEvent.click(btn);

        // RecentChecks error + Retry latest results
        render(
            <QueryClientProvider client={makeClient()}>
                <RecentChecks monitorId="mon-err-rc" />
            </QueryClientProvider>,
        );
        const retryRcBtn = await screen.findByRole("button", {
            name: "Retry latest results",
        });
        fireEvent.click(retryRcBtn);
        unmountHistory();
    }, 20000);

    it("covers ImportMarkdownModal, MonitorForm, PasswordField, SetupChecklist, WorkspaceLayout", async () => {
        // 1. ImportMarkdownModal
        const onClose = vi.fn();
        const onSuccess = vi.fn();
        class MockFileReader {
            onload: ((e: { target: { result: string } }) => void) | null = null;
            readAsText() {
                this.onload?.({ target: { result: "### GET /health\n" } });
            }
        }
        vi.stubGlobal("FileReader", MockFileReader);
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                // Extract empty endpoints
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            endpoints: [],
                            total_found: 0,
                            warnings: undefined,
                            used_llm: false,
                        }),
                        { status: 200 },
                    ),
                )
                // Extract ApiError
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ detail: "Extract limit" }), {
                        status: 429,
                    }),
                )
                // Extract success with 2 endpoints, used_llm=true, warning
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            endpoints: [
                                {
                                    name: "Get Health",
                                    url: "https://api.example.com/health",
                                    method: "GET",
                                    expected_status_code: 200,
                                    check_interval_seconds: 60,
                                    timeout_seconds: 10,
                                    failure_threshold: 3,
                                    recovery_threshold: 2,
                                },
                                {
                                    name: "   ",
                                    url: "https://api.example.com/orders",
                                    method: "POST",
                                    expected_status_code: 0,
                                    check_interval_seconds: 0,
                                    timeout_seconds: 0,
                                    failure_threshold: 0,
                                    recovery_threshold: 0,
                                },
                            ],
                            total_found: 2,
                            warnings: ["Relative base assumed."],
                            used_llm: true,
                        }),
                        { status: 200 },
                    ),
                )
                // Second extract after "Back to Markdown" -> regex parser, zero-fallback fields
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            endpoints: [
                                {
                                    name: "Get Health",
                                    url: "https://api.example.com/health",
                                    method: "GET",
                                    expected_status_code: 200,
                                    check_interval_seconds: 60,
                                    timeout_seconds: 10,
                                    failure_threshold: 3,
                                    recovery_threshold: 2,
                                },
                                {
                                    name: "   ",
                                    url: "https://api.example.com/orders",
                                    method: "POST",
                                    expected_status_code: 0,
                                    check_interval_seconds: 0,
                                    timeout_seconds: 0,
                                    failure_threshold: 0,
                                    recovery_threshold: 0,
                                },
                            ],
                            total_found: 2,
                            warnings: undefined,
                            used_llm: false,
                        }),
                        { status: 200 },
                    ),
                )
                // Batch create fails with 422
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ detail: "Batch error" }), {
                        status: 422,
                    }),
                )
                // Batch create succeeds
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ created: [], count: 1 }), {
                        status: 201,
                    }),
                ),
        );

        const { rerender, unmount } = render(
            <ImportMarkdownModal
                isOpen={false}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

        rerender(
            <ImportMarkdownModal
                isOpen={true}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Choose Markdown file" }),
        );
        fireEvent.change(
            screen.getByLabelText(/Or Paste Markdown Content Directly/i),
            {
                target: { value: "### GET /typed" },
            },
        );
        const fileInput =
            document.querySelector<HTMLInputElement>("input[type='file']")!;
        fireEvent.change(fileInput, { target: { files: [] } });
        fireEvent.change(fileInput, {
            target: { files: [new File(["md"], "api.md")] },
        });
        expect(screen.getByText("api.md")).toBeInTheDocument();
        // Header empty touchStart and short swipe on Step 1 before extracting
        const mdHeader = document.querySelector(".import-md-modal-header")!;
        const mdDialog = document.querySelector("dialog.import-md-modal")!;
        fireEvent.touchStart(mdHeader, { touches: [] });
        fireEvent.touchStart(mdHeader, { touches: [{ clientY: 10 }] });
        fireEvent.touchEnd(mdHeader, { changedTouches: [{ clientY: 20 }] });
        // Click panel child stopPropagation (L208)
        fireEvent.click(document.querySelector(".import-md-modal-panel")!);
        expect(mdDialog).toHaveAttribute("open");
        fireEvent.change(
            screen.getByLabelText("Base URL for Relative Routes"),
            {
                target: { value: "https://api.example.com" },
            },
        );

        // Extract -> empty
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByText(/No valid API endpoints/i);
        // Extract -> ApiError
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByText("Extract limit");
        // Extract -> non-ApiError fallback via spy
        vi.spyOn(
            monitorsApi,
            "extractMonitorsFromMarkdown",
        ).mockRejectedValueOnce(new Error("extract non-api err"));
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByText(/Failed to extract endpoints/i);
        // Extract -> Step 2
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByText(/Gemini Flash-Lite Agent/);
        expect(screen.getByText("Relative base assumed.")).toBeInTheDocument();

        // Back to Markdown (line 473) then re-extract with regex parser + edit row inputs
        fireEvent.click(
            screen.getByRole("button", { name: "Back to Markdown" }),
        );
        expect(
            screen.getByRole("button", { name: "Extract endpoints" }),
        ).toBeInTheDocument();
        fireEvent.change(fileInput, { target: { files: [] } });
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        await screen.findByText(/Heuristic Parser/i);
        fireEvent.click(screen.getByLabelText("Select Get Health"));
        fireEvent.click(screen.getByLabelText("Select all endpoints")); // selects all (including blank-name POST)
        fireEvent.click(screen.getByLabelText("Select all endpoints")); // deselects all
        fireEvent.click(screen.getByLabelText("Select all endpoints")); // re-select both so blank-name POST covers L152-159 fallbacks

        const textInputs = screen.getAllByRole("textbox");
        fireEvent.change(textInputs[0], {
            target: { value: "Health Renamed" },
        });
        fireEvent.change(textInputs[1], {
            target: { value: "https://api.example.com/v2" },
        });
        fireEvent.change(screen.getAllByRole("spinbutton")[0], {
            target: { value: "204" },
        });

        // Fail batch import -> then non-ApiError fallback -> then succeed!
        fireEvent.click(screen.getByRole("button", { name: /Confirm & Add/i }));
        await screen.findByText("Batch error");

        vi.spyOn(monitorsApi, "createMonitorsBatch").mockRejectedValueOnce(
            new Error("batch non-api err"),
        );
        fireEvent.click(screen.getByRole("button", { name: /Confirm & Add/i }));
        await screen.findByText(/Failed to batch create monitors/i);

        fireEvent.click(screen.getByRole("button", { name: /Confirm & Add/i }));
        await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(1));

        // Reopen briefly to test backdrop click, isOpen->false close while open (L48), and touchSwipe/touchCancel
        rerender(
            <ImportMarkdownModal
                isOpen={true}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        // Trigger isOpen true -> false cleanup while dialog.open is true (L48)
        rerender(
            <ImportMarkdownModal
                isOpen={false}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        rerender(
            <ImportMarkdownModal
                isOpen={true}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        const modalDialog = document.querySelector("dialog.import-md-modal")!;
        const header = document.querySelector(".import-md-modal-header")!;
        fireEvent.touchStart(header, { touches: [{ clientY: 10 }] });
        fireEvent.touchCancel(header);
        fireEvent.touchStart(header, { touches: [{ clientY: 10 }] });
        fireEvent.touchEnd(header, { changedTouches: [{ clientY: 100 }] });
        fireEvent.click(modalDialog);
        fireEvent(modalDialog, new Event("cancel", { cancelable: true }));
        rerender(
            <ImportMarkdownModal
                isOpen={false}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        expect(onClose).toHaveBeenCalled();

        // Backdrop/cancel while isExtracting=true (L194, L203)
        let resolveSlowExtract!: (
            v: Awaited<
                ReturnType<typeof monitorsApi.extractMonitorsFromMarkdown>
            >,
        ) => void;
        vi.spyOn(
            monitorsApi,
            "extractMonitorsFromMarkdown",
        ).mockImplementationOnce(
            () =>
                new Promise((r) => {
                    resolveSlowExtract = r;
                }),
        );
        rerender(
            <ImportMarkdownModal
                isOpen={true}
                onClose={onClose}
                onSuccess={onSuccess}
            />,
        );
        fireEvent.change(
            screen.getByLabelText(/Or Paste Markdown Content Directly/i),
            {
                target: { value: "### GET /busy" },
            },
        );
        fireEvent.click(
            screen.getByRole("button", { name: "Extract endpoints" }),
        );
        const busyDialog = document.querySelector("dialog.import-md-modal")!;
        fireEvent.click(busyDialog);
        fireEvent(busyDialog, new Event("cancel", { cancelable: true }));
        await act(async () => {
            resolveSlowExtract({
                endpoints: [],
                total_found: 0,
                warnings: [],
                used_llm: false,
            });
        });
        unmount();

        // 2. MonitorForm: invalid submit focuses first error, paste, help+error describedby, ApiError mapped/unmapped/non-ApiError, enabled checkbox
        let resolveSlowSubmit!: () => void;
        const onSubmit = vi
            .fn()
            .mockRejectedValueOnce(
                new ApiError("Bad", 422, null, {
                    url: "Invalid URL",
                    method: "Method unsupported",
                    extra: "General",
                } as never),
            )
            .mockRejectedValueOnce(
                new ApiError("", 422, null, { extra: "" } as never),
            )
            .mockRejectedValueOnce(new Error("generic failure"))
            .mockImplementationOnce(
                () =>
                    new Promise<void>((r) => {
                        resolveSlowSubmit = r;
                    }),
            );

        const { unmount: unmountForm } = render(
            <MemoryRouter>
                <MonitorForm
                    initialValues={{
                        ...DEFAULT_FORM_VALUES,
                        name: "Pre",
                        url: "",
                    }}
                    submitLabel="Save"
                    submittingLabel="Saving..."
                    onSubmit={onSubmit}
                    cancelTo="/monitors"
                />
            </MemoryRouter>,
        );

        // First test all numeric field errors + non-first field focus (L89, L232, L272, L361, L411, L455)
        fireEvent.change(screen.getByLabelText("Expected status code"), {
            target: { value: "999" },
        });
        fireEvent.change(screen.getByLabelText("Check interval (seconds)"), {
            target: { value: "2" },
        });
        fireEvent.change(screen.getByLabelText("Timeout (seconds)"), {
            target: { value: "999" },
        });
        fireEvent.change(screen.getByLabelText("Failure threshold"), {
            target: { value: "0" },
        });
        fireEvent.change(screen.getByLabelText("Recovery threshold"), {
            target: { value: "0" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(
            screen.getByText(/Expected status code must/i),
        ).toBeInTheDocument();

        // Paste onto empty URL covers L188 (pasteTrimmed calls handleChange("url", ...))
        fireEvent.paste(screen.getByLabelText("URL"), {
            clipboardData: { getData: () => "  https://pasted.example.com  " },
        });
        expect(screen.getByLabelText("URL")).toHaveValue(
            "https://pasted.example.com",
        );

        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "API" },
        });
        fireEvent.change(screen.getByLabelText("Expected status code"), {
            target: { value: "201" },
        });
        fireEvent.change(screen.getByLabelText("Check interval (seconds)"), {
            target: { value: "60" },
        });
        fireEvent.click(screen.getByLabelText(/Run scheduled checks/i));
        fireEvent.change(screen.getByLabelText("HTTP method"), {
            target: { value: "POST" },
        });
        fireEvent.change(screen.getByLabelText("Timeout (seconds)"), {
            target: { value: "15" },
        });
        fireEvent.change(screen.getByLabelText("Failure threshold"), {
            target: { value: "4" },
        });
        fireEvent.change(screen.getByLabelText("Recovery threshold"), {
            target: { value: "3" },
        });

        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Save" }));
        });
        expect(screen.getByText("Invalid URL")).toBeInTheDocument();
        expect(screen.getByText("General")).toBeInTheDocument();

        // Second submit -> empty ApiError message clears formError (L111, L122-123)
        fireEvent.change(screen.getByLabelText("URL"), {
            target: { value: "https://b.com" },
        });
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Save" }));
        });

        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Save" }));
        });
        expect(
            screen.getByText("Something went wrong. Please try again."),
        ).toBeInTheDocument();

        // Slow submit -> double submit hits isSubmitting guard (L80)
        const monFormEl = document.querySelector("form.monitors-form")!;
        fireEvent.submit(monFormEl);
        fireEvent.submit(monFormEl);
        await act(async () => {
            resolveSlowSubmit();
        });
        expect(onSubmit).toHaveBeenCalledTimes(4);
        unmountForm();

        // 3. PasswordField: guide + capsLock + change + toggle + blur
        const onPwChange = vi.fn();
        render(
            <PasswordField
                id="pw"
                value="Abc12345!@#$xyz9"
                onChange={onPwChange}
                guide={true}
                autoComplete="new-password"
            />,
        );
        const pwInput = screen.getByLabelText("Password");
        fireEvent.change(pwInput, { target: { value: "UpdatedPass1!" } });
        expect(onPwChange).toHaveBeenCalledWith("UpdatedPass1!");
        fireEvent.keyDown(pwInput, {
            key: "A",
            modifierCapsLock: true,
        });
        expect(screen.getByText("Caps Lock is on.")).toBeInTheDocument();
        fireEvent.blur(pwInput);
        expect(screen.queryByText("Caps Lock is on.")).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Show password" }));
        expect(pwInput).toHaveAttribute("type", "text");

        // 4. SetupChecklist + WorkspaceLayout
        startSession("t", "r");
        let setupFails = true;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return new Response(
                        JSON.stringify({
                            id: "u1",
                            email: "a@b.com",
                            full_name: "Admin",
                            is_active: true,
                            created_at: "2026-01-01T00:00:00Z",
                            team: { id: "team-1", name: "Ops", role: "admin" },
                        }),
                        { status: 200 },
                    );
                }
                if (setupFails) return new Response("err", { status: 500 });
                if (url.includes("/notification-channels")) {
                    return new Response(
                        JSON.stringify({
                            items: [
                                { id: "ch1", is_enabled: false },
                                { id: "ch2", is_enabled: true },
                            ],
                        }),
                        { status: 200 },
                    );
                }
                if (url.includes("/team/members")) {
                    return new Response(
                        JSON.stringify({
                            items: [{ user_id: "u1" }, { user_id: "u2" }],
                        }),
                        { status: 200 },
                    );
                }
                return new Response("err", { status: 500 });
            }),
        );
        Object.defineProperty(window, "scrollY", {
            value: 150,
            configurable: true,
        });
        window.scrollTo = vi.fn();
        const checklistClient = makeClient();
        function DashChild() {
            return (
                <>
                    <SetupChecklist monitorCount={0} />
                    <Link to="/dashboard" state={{ reload: true }} replace>
                        ReplaceSame
                    </Link>
                    <Link to="/other">PushOther</Link>
                </>
            );
        }
        render(
            <QueryClientProvider client={checklistClient}>
                <MemoryRouter initialEntries={["/dashboard"]}>
                    <Routes>
                        <Route element={<WorkspaceLayout />}>
                            <Route path="/dashboard" element={<DashChild />} />
                            <Route
                                path="/other"
                                element={<div>Other Route</div>}
                            />
                        </Route>
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Set up your workspace");
        await screen.findByText("Some setup steps couldn’t load.");
        setupFails = false;
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText("2 of 3 steps complete");

        // Same-path REPLACE navigation (L29) and normal PUSH navigation (L31)
        fireEvent.click(screen.getByRole("link", { name: "ReplaceSame" }));

        // Dismiss checklist -> localStorage throws caught cleanly
        const setSpy = vi
            .spyOn(Storage.prototype, "setItem")
            .mockImplementation(() => {
                throw new Error("denied");
            });
        fireEvent.click(
            screen.getByRole("button", { name: "Dismiss checklist" }),
        );
        expect(setSpy).toHaveBeenCalled();
        expect(
            screen.queryByText("Set up your workspace"),
        ).not.toBeInTheDocument();
        setSpy.mockRestore();

        // Complete checklist returns null (L64) + members-only error retry (L93/94) + operator role (L61) + normal localStorage dismiss (L80)
        const opView = render(
            <QueryClientProvider client={checklistClient}>
                <MemoryRouter>
                    <SetupChecklist monitorCount={1} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        // With monitorCount=1, ch2 enabled, 2 members -> completed === steps.length (returns null)
        expect(
            opView.queryByText("Set up your workspace"),
        ).not.toBeInTheDocument();
        opView.unmount();

        // SetupChecklist channels-only error (members.isError=false on Retry -> L94)
        startSession("t-ch-only", null);
        let chOnlyFail = true;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return new Response(
                        JSON.stringify({
                            id: "u1",
                            email: "a@b.com",
                            full_name: "Admin",
                            is_active: true,
                            created_at: "2026-01-01T00:00:00Z",
                            team: { id: "team-ch", name: "Ops", role: "admin" },
                        }),
                        { status: 200 },
                    );
                }
                if (url.includes("/team/members")) {
                    return new Response(
                        JSON.stringify({ items: [{ user_id: "u1" }] }),
                        { status: 200 },
                    );
                }
                if (chOnlyFail) return new Response("ch err", { status: 500 });
                return new Response(JSON.stringify({ items: [] }), {
                    status: 200,
                });
            }),
        );
        const chOnlyView = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <SetupChecklist monitorCount={0} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await chOnlyView.findByText("Some setup steps couldn’t load.");
        chOnlyFail = false;
        fireEvent.click(chOnlyView.getByRole("button", { name: "Try again" }));
        chOnlyView.unmount();

        // Operator + members error on separate client
        startSession("t-op", null);
        let roleName = "admin";
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return new Response(
                        JSON.stringify({
                            id: "u2",
                            email: "op@b.com",
                            full_name: "Op",
                            is_active: true,
                            created_at: "2026-01-01T00:00:00Z",
                            team: {
                                id: "team-op",
                                name: "Ops",
                                role: roleName,
                            },
                        }),
                        { status: 200 },
                    );
                }
                if (url.includes("/notification-channels")) {
                    return new Response(JSON.stringify({ items: [] }), {
                        status: 200,
                    });
                }
                return new Response("members err", { status: 500 });
            }),
        );
        const memErrView = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <SetupChecklist monitorCount={0} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await memErrView.findByText("Some setup steps couldn’t load.");
        fireEvent.click(memErrView.getByRole("button", { name: "Try again" }));
        fireEvent.click(
            memErrView.getByRole("button", { name: "Dismiss checklist" }),
        );
        memErrView.unmount();

        localStorage.clear();
        roleName = "operator";
        startSession("t-op2", null);
        const opRoleView = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <SetupChecklist monitorCount={0} />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await opRoleView.findByText("0 of 2 steps complete");
        opRoleView.unmount();
        fireEvent.click(screen.getByRole("link", { name: "PushOther" }));
        await screen.findByText("Other Route");

        // WorkspaceLayout drawer open -> inside click, empty touches, short swipe, touchcancel, close event, swipe, backdrop
        fireEvent.scroll(window);
        fireEvent.click(
            screen.getByRole("button", { name: "Open workspace menu" }),
        );
        const drawerDialog = document.querySelector("dialog.pulse-drawer")!;
        expect(drawerDialog).toHaveAttribute("open");
        fireEvent.click(screen.getByRole("heading", { name: "Workspace" }));
        fireEvent.touchStart(drawerDialog, { touches: [] });
        fireEvent.touchStart(drawerDialog, { touches: [{ clientX: 10 }] });
        fireEvent.touchEnd(drawerDialog, { changedTouches: [{ clientX: 25 }] });
        fireEvent.touchStart(drawerDialog, { touches: [{ clientX: 10 }] });
        fireEvent.touchCancel(drawerDialog);
        fireEvent(drawerDialog, new Event("close"));

        fireEvent.click(
            screen.getByRole("button", { name: "Open workspace menu" }),
        );
        fireEvent.touchStart(drawerDialog, { touches: [{ clientX: 10 }] });
        fireEvent.touchEnd(drawerDialog, {
            changedTouches: [{ clientX: 120 }],
        });
        expect(drawerDialog).not.toHaveAttribute("open");

        fireEvent.click(
            screen.getByRole("button", { name: "Open workspace menu" }),
        );
        fireEvent.click(drawerDialog);
        expect(drawerDialog).not.toHaveAttribute("open");
    }, 20000);
});
