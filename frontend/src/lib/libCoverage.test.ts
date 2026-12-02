import { afterEach, describe, expect, it, vi } from "vitest";
import {
    AIApiError,
    fetchIncidentAIAnalysis,
    triggerIncidentAIAnalysis,
} from "./aiApi";
import { getHealth } from "./api";
import {
    clearTokens,
    getAccessToken,
    getRefreshToken,
    getSessionId,
    saveTokens,
    startSession,
    subscribeSession,
} from "./auth";
import {
    getMe,
    login,
    loginWithGoogle,
    requestPasswordReset,
    resendVerification,
    resetPassword,
    signup,
    updateMe,
    verifyEmail,
} from "./authApi";
import { authenticatedFetch } from "./authenticatedFetch";
import {
    channelFormSchema,
    toCreatePayload,
    toUpdatePayload,
    validateChannelForm,
    validateSecret,
} from "./channels";
import {
    ApiError as ChannelApiError,
    channelHandlers,
    createChannel,
    deleteChannel,
    listChannels,
    updateChannel,
} from "./channelsApi";
import {
    ApiError as DashboardApiError,
    getDashboardData,
    listMonitorInventory,
} from "./dashboardApi";
import {
    historyWindow,
    previousWindow,
    windowError,
    windowParams,
} from "./historyWindow";
import {
    commitImportedMonitors,
    ImporterApiError,
    previewApiDocs,
} from "./importerApi";
import {
    formatDateTime,
    formatDuration,
    formatIncidentDuration,
    sortIncidentsOpenFirst,
} from "./incidents";
import {
    ApiError as IncidentApiError,
    getIncident,
    getIncidentDeliveries,
    incidentHandlers,
    listIncidents,
} from "./incidentsApi";
import {
    addMember,
    changeMemberRole,
    listMembers,
    ApiError as MemberApiError,
} from "./membersApi";
import {
    changedFields,
    DEFAULT_FORM_VALUES,
    toFormValues,
    toPayload,
    validateMonitorForm,
    type Monitor,
} from "./monitors";
import {
    ApiError as MonitorApiError,
    createMonitor,
    createMonitorsBatch,
    deleteMonitor,
    extractMonitorsFromMarkdown,
    getMonitor,
    getMonitorResults,
    listMonitors,
    updateMonitor,
} from "./monitorsApi";

function jsonResponse(
    body: unknown,
    status = 200,
    headers: Record<string, string> = {},
) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
    });
}

describe("frontend lib modules 100% coverage", () => {
    afterEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("covers api.getHealth success and error", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(jsonResponse({ status: "ok" }, 200))
            .mockResolvedValueOnce(new Response("down", { status: 503 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(getHealth()).resolves.toEqual({ status: "ok" });
        await expect(getHealth()).rejects.toThrow("The API is unavailable.");
    });

    it("covers auth session helpers including randomUUID fallback and storage events", () => {
        clearTokens();
        expect(getSessionId()).toBeNull();

        saveTokens("acc-only", null);
        expect(getAccessToken()).toBe("acc-only");
        expect(getRefreshToken()).toBeNull();
        expect(getSessionId()).toBe("legacy");

        // Exercise fallback when crypto.randomUUID is unavailable
        vi.stubGlobal("crypto", {
            getRandomValues: (arr: Uint32Array) => arr.fill(0xdeadbeef),
        });
        startSession("acc-2", "ref-2");
        expect(getRefreshToken()).toBe("ref-2");
        expect(getSessionId()).toMatch(/^[0-9a-f]{32}$/);

        const listener = vi.fn();
        const unsubscribe = subscribeSession(listener);
        window.dispatchEvent(
            new StorageEvent("storage", { storageArea: sessionStorage }),
        );
        expect(listener).not.toHaveBeenCalled();

        window.dispatchEvent(
            new StorageEvent("storage", { storageArea: localStorage }),
        );
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
        window.dispatchEvent(
            new StorageEvent("storage", { storageArea: localStorage }),
        );
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("covers authenticatedFetch refresh, concurrency, FormData, and 401 cleanup", async () => {
        // 1. Concurrent 401 -> single refresh call via pendingRefreshes, then retry succeeds
        startSession("expired-tok", "ref-concurrent");
        const fetchMock = vi.fn(
            async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.endsWith("/refresh")) {
                    return jsonResponse({ access_token: "fresh-tok" }, 200);
                }
                const auth = new Headers(init?.headers).get("Authorization");
                if (auth === "Bearer expired-tok") {
                    return new Response(null, { status: 401 });
                }
                return jsonResponse({ ok: true }, 200);
            },
        );
        vi.stubGlobal("fetch", fetchMock);

        const [r1, r2] = await Promise.all([
            authenticatedFetch("/api/v1/a", {
                method: "POST",
                body: JSON.stringify({ x: 1 }),
            }),
            authenticatedFetch("/api/v1/b", {
                method: "POST",
                body: new FormData(),
            }),
        ]);
        expect(r1.status).toBe(200);
        expect(r2.status).toBe(200);
        const refreshCalls = fetchMock.mock.calls.filter(([u]) =>
            String(u).endsWith("/refresh"),
        );
        expect(refreshCalls).toHaveLength(1);

        // 2. Refresh returns 401 -> clears tokens and returns cloned 401
        startSession("stale-2", "ref-401");
        vi.stubGlobal(
            "fetch",
            vi.fn(async (u: RequestInfo | URL) =>
                String(u).endsWith("/refresh")
                    ? new Response("unauthorized", { status: 401 })
                    : new Response(null, { status: 401 }),
            ),
        );
        const res401 = await authenticatedFetch("/api/v1/c");
        expect(res401.status).toBe(401);
        expect(getAccessToken()).toBeNull();

        // 3. Refresh missing access_token -> throws incomplete session
        startSession("stale-3", "ref-incomplete");
        vi.stubGlobal(
            "fetch",
            vi.fn(async (u: RequestInfo | URL) =>
                String(u).endsWith("/refresh")
                    ? jsonResponse({ refresh_token: "only" }, 200)
                    : new Response(null, { status: 401 }),
            ),
        );
        await expect(authenticatedFetch("/api/v1/d")).rejects.toThrow(
            "incomplete session",
        );

        // 4. Refresh 401 when no refresh token -> clears tokens directly
        saveTokens("acc-noref", null);
        localStorage.setItem("login_session", "sess-noref");
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(null, { status: 401 })),
        );
        const noRefRes = await authenticatedFetch("/api/v1/e");
        expect(noRefRes.status).toBe(401);
        expect(getAccessToken()).toBeNull();

        // 5. Session invalidated during refresh -> returns 401 synthetic response
        startSession("stale-5", "ref-race");
        vi.stubGlobal(
            "fetch",
            vi.fn(async (u: RequestInfo | URL) => {
                if (String(u).endsWith("/refresh")) {
                    clearTokens();
                    return jsonResponse({ access_token: "ignored" }, 200);
                }
                return new Response(null, { status: 401 });
            }),
        );
        const raceRes = await authenticatedFetch("/api/v1/f");
        expect(raceRes.status).toBe(401);

        // 6. Access token missing but refresh token exists -> refreshes directly, then second 401 clears
        saveTokens("", "ref-only");
        localStorage.setItem("login_session", "sess-ref-only");
        vi.stubGlobal(
            "fetch",
            vi.fn(async (u: RequestInfo | URL) =>
                String(u).endsWith("/refresh")
                    ? jsonResponse(
                          { access_token: "fresh-6", refresh_token: "ref-6" },
                          200,
                      )
                    : new Response(null, { status: 401 }),
            ),
        );
        const afterClear = await authenticatedFetch("/api/v1/g");
        expect(afterClear.status).toBe(401);
        expect(getAccessToken()).toBeNull();

        // 7. Concurrent token rotation during initial 401 skips duplicate refresh (getAccessToken() !== firstToken)
        startSession("tok-old", "ref-rotated");
        vi.stubGlobal(
            "fetch",
            vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
                const auth = new Headers(init?.headers).get("Authorization");
                if (auth === "Bearer tok-old") {
                    saveTokens("tok-rotated", "ref-rotated");
                    return new Response(null, { status: 401 });
                }
                return jsonResponse({ rotated: true }, 200);
            }),
        );
        const rotatedRes = await authenticatedFetch("/api/v1/h");
        expect(rotatedRes.status).toBe(200);

        // 8. Refresh returns 503 (non-401 failure) -> preserves tokens and returns 503 response
        startSession("stale-8", "ref-503");
        vi.stubGlobal(
            "fetch",
            vi.fn(async (u: RequestInfo | URL) =>
                String(u).endsWith("/refresh")
                    ? new Response("down", { status: 503 })
                    : new Response(null, { status: 401 }),
            ),
        );
        const res503 = await authenticatedFetch("/api/v1/i");
        expect(res503.status).toBe(503);
        expect(getAccessToken()).toBe("stale-8");
    });

    it("covers authApi error parsing, validation details, and edge responses", async () => {
        // Network error
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("net")));
        await expect(login("a@b.com", "pw")).rejects.toThrow(
            "Could not reach PulseWatch",
        );

        // Server 500+, string detail, array details, error.message, empty details array, invalid JSON error
        const errors = [
            new Response("err", { status: 503 }),
            jsonResponse({ detail: "Email not verified" }, 403),
            jsonResponse({ error: { details: [{ msg: "Weak pw" }, {}] } }, 422),
            jsonResponse({ error: { message: "Custom error" } }, 400),
            new Response("not-json", { status: 400 }),
            jsonResponse(
                { error: { details: [{ nope: true }], message: 123 } },
                400,
            ),
        ];
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => errors.shift()!),
        );
        await expect(login("a@b.com", "pw")).rejects.toThrow(
            "temporarily unavailable",
        );
        await expect(loginWithGoogle("tok")).rejects.toThrow(
            "Email not verified",
        );
        await expect(
            signup("Alice", "a@b.com", "weak", "Team"),
        ).rejects.toThrow("Weak pw");
        await expect(verifyEmail("tok")).rejects.toThrow("Custom error");
        await expect(resendVerification("a@b.com")).rejects.toThrow(
            "Failed to resend verification email.",
        );
        await expect(login("a@b.com", "pw")).rejects.toThrow(
            "Invalid email or password.",
        );

        // apiBase variants (explicit VITE_API_BASE_URL and non-DEV fallback)
        vi.resetModules();
        vi.stubEnv("VITE_API_BASE_URL", "https://api.example.com///");
        expect((await import("./apiBase")).apiBase).toBe(
            "https://api.example.com",
        );
        vi.resetModules();
        vi.unstubAllEnvs();
        vi.stubEnv("DEV", false);
        expect((await import("./apiBase")).apiBase).toBe("");
        vi.unstubAllEnvs();

        // Invalid JSON/non-object/missing tokens in 200 auth replies
        const badSuccesses = [
            new Response("<html>", { status: 200 }),
            jsonResponse(["not-object"], 200),
            jsonResponse({ access_token: "   " }, 200),
            jsonResponse({ foo: "bar" }, 201),
        ];
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => badSuccesses.shift()!),
        );
        await expect(login("a@b.com", "pw")).rejects.toThrow(
            "unexpected response",
        );
        await expect(login("a@b.com", "pw")).rejects.toThrow(
            "unexpected response",
        );
        await expect(login("a@b.com", "pw")).rejects.toThrow(
            "unexpected response",
        );
        await expect(signup("A", "a@b.com", "password123")).rejects.toThrow(
            "unexpected response",
        );

        // Valid signup with access_token and without access_token + resend + getMe/updateMe errors
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse(
                        {
                            access_token: "tok",
                            email: "a@b.com",
                            is_email_verified: true,
                        },
                        201,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        { email: "b@b.com", is_email_verified: false },
                        201,
                    ),
                )
                .mockResolvedValueOnce(jsonResponse({}, 200))
                .mockResolvedValueOnce(jsonResponse({ id: "u1" }, 200))
                .mockResolvedValueOnce(new Response("", { status: 500 }))
                .mockResolvedValueOnce(new Response("", { status: 401 }))
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Bad current password" }, 400),
                )
                .mockResolvedValueOnce(new Response("", { status: 401 }))
                .mockResolvedValueOnce(
                    jsonResponse({ id: "u1", full_name: "Updated" }, 200),
                ),
        );

        await expect(
            signup("A", "a@b.com", "password123"),
        ).resolves.toMatchObject({
            is_email_verified: true,
        });
        await expect(
            signup("B", "b@b.com", "password123"),
        ).resolves.toMatchObject({
            is_email_verified: false,
        });
        // Also cover 200 acceptSession on loginWithGoogle and verifyEmail
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse(
                        { access_token: "g-tok", refresh_token: "g-ref" },
                        200,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        { access_token: "v-tok", refresh_token: "v-ref" },
                        200,
                    ),
                ),
        );
        await expect(loginWithGoogle("id-tok")).resolves.toBeUndefined();
        await expect(verifyEmail("v-tok")).resolves.toBeUndefined();

        // Clear refresh token so 401 in getMe/updateMe does not trigger /auth/refresh
        startSession("v-tok", null);

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(jsonResponse({}, 200))
                .mockResolvedValueOnce(jsonResponse({ id: "u1" }, 200))
                .mockResolvedValueOnce(new Response("", { status: 500 }))
                .mockResolvedValueOnce(new Response("", { status: 401 }))
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Bad current password" }, 400),
                )
                .mockResolvedValueOnce(new Response("", { status: 401 }))
                .mockResolvedValueOnce(
                    jsonResponse({ id: "u1", full_name: "Updated" }, 200),
                ),
        );
        await expect(resendVerification("b@b.com")).resolves.toBe(
            "Verification email sent.",
        );
        await expect(getMe()).resolves.toEqual({ id: "u1" });
        await expect(getMe()).rejects.toThrow("Failed to fetch user profile.");
        await expect(getMe()).rejects.toThrow("Session expired.");
        await expect(updateMe({ current_password: "wrong" })).rejects.toThrow(
            "Bad current password",
        );
        await expect(updateMe({ full_name: "X" })).rejects.toThrow(
            "Session expired.",
        );
        await expect(updateMe({ full_name: "Updated" })).resolves.toEqual({
            id: "u1",
            full_name: "Updated",
        });

        // Password recovery API helpers (requestPasswordReset & resetPassword)
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Too fast" }, 429),
                )
                .mockResolvedValueOnce(jsonResponse({ message: 123 }, 202))
                .mockResolvedValueOnce(
                    jsonResponse({ message: "Reset sent" }, 202),
                )
                .mockResolvedValueOnce(jsonResponse({ detail: "Expired" }, 400))
                .mockResolvedValueOnce(jsonResponse({}, 200))
                .mockResolvedValueOnce(new Response(null, { status: 204 })),
        );
        await expect(requestPasswordReset("b@b.com")).rejects.toThrow(
            "Too fast",
        );
        await expect(requestPasswordReset("b@b.com")).rejects.toThrow(
            "The sign-in service returned an unexpected response.",
        );
        await expect(requestPasswordReset("b@b.com")).resolves.toBe(
            "Reset sent",
        );
        await expect(
            resetPassword("tok", "secret123", "secret123"),
        ).rejects.toThrow("Expired");
        await expect(
            resetPassword("tok", "secret123", "secret123"),
        ).rejects.toThrow(
            "The sign-in service returned an unexpected response.",
        );
        await expect(
            resetPassword("tok", "secret123", "secret123"),
        ).resolves.toBeUndefined();
    });

    it("covers aiApi and importerApi success and error branches", async () => {
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(jsonResponse({ id: "ai-1" }, 200))
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Not found" }, 404),
                )
                .mockResolvedValueOnce(jsonResponse({}, 404))
                .mockResolvedValueOnce(new Response("oops", { status: 500 }))
                .mockResolvedValueOnce(jsonResponse({ id: "ai-2" }, 200))
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Forbidden" }, 403),
                )
                .mockResolvedValueOnce(jsonResponse({}, 403))
                .mockResolvedValueOnce(new Response("oops", { status: 500 })),
        );

        await expect(fetchIncidentAIAnalysis("inc-1")).resolves.toEqual({
            id: "ai-1",
        });
        await expect(fetchIncidentAIAnalysis("inc-1")).rejects.toThrow(
            AIApiError,
        );
        await expect(fetchIncidentAIAnalysis("inc-1")).rejects.toThrow(
            "Could not fetch AI analysis",
        );
        await expect(fetchIncidentAIAnalysis("inc-1")).rejects.toThrow(
            "Could not fetch AI analysis",
        );
        await expect(triggerIncidentAIAnalysis("inc-1")).resolves.toEqual({
            id: "ai-2",
        });
        await expect(triggerIncidentAIAnalysis("inc-1")).rejects.toThrow(
            "Forbidden",
        );
        await expect(triggerIncidentAIAnalysis("inc-1")).rejects.toThrow(
            "Could not generate AI analysis",
        );
        await expect(triggerIncidentAIAnalysis("inc-1")).rejects.toThrow(
            "Could not generate AI analysis",
        );

        const file = new File(["### GET /ping"], "api.md", {
            type: "text/markdown",
        });
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(jsonResponse({ items: [] }, 200))
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Too large" }, 413),
                )
                .mockResolvedValueOnce(jsonResponse({}, 400))
                .mockResolvedValueOnce(new Response("bad", { status: 500 }))
                .mockResolvedValueOnce(
                    jsonResponse(
                        { imported_count: 1, monitor_ids: ["m1"] },
                        201,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Unsafe URL" }, 400),
                )
                .mockResolvedValueOnce(jsonResponse({}, 400))
                .mockResolvedValueOnce(new Response("bad", { status: 500 })),
        );

        await expect(
            previewApiDocs(file, "https://api.example.com"),
        ).resolves.toEqual({
            items: [],
        });
        await expect(previewApiDocs(file)).rejects.toThrow(ImporterApiError);
        await expect(previewApiDocs(file)).rejects.toThrow("Failed to preview");
        await expect(previewApiDocs(file)).rejects.toThrow("Failed to preview");
        await expect(commitImportedMonitors([])).resolves.toEqual({
            imported_count: 1,
            monitor_ids: ["m1"],
        });
        await expect(
            commitImportedMonitors([], "https://api.example.com"),
        ).rejects.toThrow("Unsafe URL");
        await expect(commitImportedMonitors([])).rejects.toThrow(
            "Failed to import monitors.",
        );
        await expect(commitImportedMonitors([])).rejects.toThrow(
            "Failed to import monitors.",
        );
    });

    it("covers channels.ts and channelsApi.ts", async () => {
        expect(
            channelFormSchema.safeParse({
                type: "fax",
                name: "Bad",
                scope: "team",
                secret_value: "",
            }).success,
        ).toBe(false);
        expect(
            validateSecret("slack", "https://hooks.slack.com/ok"),
        ).toBeNull();
        expect(validateSecret("slack", "https://bad.example.com")).toContain(
            "slack",
        );
        expect(validateSecret("email", "ops@example.com")).toBeNull();
        expect(validateSecret("email", "bad-email")).toContain(
            "valid email address",
        );

        expect(
            validateChannelForm(
                {
                    type: "slack",
                    name: "a".repeat(151),
                    scope: "team",
                    secret_value: "",
                },
                true,
            ),
        ).toMatchObject({ name: "Name must be 150 characters or fewer." });
        expect(
            validateChannelForm(
                {
                    type: "email",
                    name: "Ops",
                    scope: "team",
                    secret_value: "bad-email",
                },
                true,
            ),
        ).toMatchObject({ secret_value: "Must be a valid email address." });

        expect(
            toCreatePayload({
                type: "email",
                name: " Ops ",
                scope: "mon-1",
                secret_value: " ops@example.com ",
            }),
        ).toEqual({
            type: "email",
            name: "Ops",
            monitor_id: "mon-1",
            secret_value: "ops@example.com",
            configuration: {},
        });

        expect(
            toUpdatePayload(
                {
                    type: "email",
                    name: " Same ",
                    scope: "team",
                    secret_value: "",
                },
                {
                    type: "email",
                    name: "Same",
                    scope: "team",
                    secret_value: "",
                },
            ),
        ).toEqual({});
        expect(
            toUpdatePayload(
                {
                    type: "email",
                    name: " New ",
                    scope: "team",
                    secret_value: " a@b.com ",
                },
                { type: "email", name: "Old", scope: "team", secret_value: "" },
            ),
        ).toEqual({ name: "New", secret_value: "a@b.com" });

        expect(channelHandlers()).toEqual([]);

        // channelsApi request/error/204/empty branches
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
        await expect(listChannels()).rejects.toThrow(
            "Could not reach the server",
        );

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(jsonResponse({ items: [] }, 200))
                .mockResolvedValueOnce(jsonResponse({ items: [] }, 200))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(new Response("", { status: 200 }))
                .mockResolvedValueOnce(
                    new Response("bad-json", { status: 403 }),
                )
                .mockResolvedValueOnce(new Response("", { status: 404 }))
                .mockResolvedValueOnce(new Response("", { status: 500 }))
                .mockResolvedValueOnce(new Response("", { status: 400 }))
                .mockResolvedValueOnce(
                    jsonResponse(
                        { error: { code: "BAD", message: "Channel invalid" } },
                        422,
                        { "X-Request-ID": "req-ch" },
                    ),
                ),
        );

        await expect(
            listChannels({ monitorId: "m1", scope: "team" }),
        ).resolves.toEqual({
            items: [],
        });
        await expect(
            updateChannel("ch-1", { name: "Updated" }),
        ).resolves.toEqual({ items: [] });
        await expect(deleteChannel("ch-1")).resolves.toBeUndefined();
        await expect(
            createChannel({
                type: "email",
                name: "Ops",
                monitor_id: null,
                secret_value: "ops@example.com",
            }),
        ).resolves.toBeUndefined();
        await expect(listChannels()).rejects.toThrow(
            "You don't have permission",
        );
        await expect(listChannels()).rejects.toThrow("Channel not found.");
        await expect(listChannels()).rejects.toThrow("Something went wrong");
        await expect(listChannels()).rejects.toThrow("Request failed.");
        await expect(listChannels()).rejects.toBeInstanceOf(ChannelApiError);
    });

    it("covers dashboardApi pagination, errors, and observations", async () => {
        const hundredMonitors = Array.from({ length: 100 }, (_, i) => ({
            id: `m-${i}`,
            name: `Mon ${i}`,
            url: `https://ex.com/${i}`,
            method: "GET",
            enabled: i % 2 === 0,
            check_interval_seconds: 30,
            expected_status_code: 200,
            created_at: "2026-01-01T00:00:00Z",
        }));

        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
        await expect(listMonitorInventory()).rejects.toBeInstanceOf(
            DashboardApiError,
        );

        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes("page=1")) {
                    return jsonResponse({ items: hundredMonitors, total: 101 });
                }
                if (url.includes("page=2")) {
                    return jsonResponse({
                        items: [
                            {
                                ...hundredMonitors[0],
                                id: "m-100",
                                name: "Mon 100",
                                enabled: true,
                            },
                        ],
                        total: 101,
                    });
                }
                return jsonResponse({
                    monitors: [
                        {
                            id: "m-0",
                            status: "healthy",
                            last_checked_at: "2026-01-01T00:01:00Z",
                            last_response_time_ms: 40,
                            open_incident_id: null,
                        },
                        {
                            id: "m-1",
                            status: "failing",
                            last_checked_at: "2026-01-01T00:01:00Z",
                            last_response_time_ms: null,
                            open_incident_id: "inc-1",
                        },
                    ],
                    summary: { open_incidents: 1 },
                });
            }),
        );

        const dash = await getDashboardData();
        expect(dash.summary.total).toBe(101);
        expect(dash.rows[0].health).toBe("failing");

        // Remaining error status & 204/empty branches in dashboardApi (via single-fetch listMonitorInventory)
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Detail msg" }, 400),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ error: { message: "Err msg" } }, 400),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ error: { message: 123 } }, 400),
                )
                .mockResolvedValueOnce(jsonResponse({ detail: 123 }, 400))
                .mockResolvedValueOnce(new Response("bad", { status: 401 }))
                .mockResolvedValueOnce(new Response("", { status: 403 }))
                .mockResolvedValueOnce(new Response("", { status: 500 }))
                .mockResolvedValueOnce(new Response("", { status: 400 }))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(new Response("", { status: 200 })),
        );
        await expect(listMonitorInventory()).rejects.toThrow("Detail msg");
        await expect(listMonitorInventory()).rejects.toThrow("Err msg");
        await expect(listMonitorInventory()).rejects.toThrow("Request failed.");
        await expect(listMonitorInventory()).rejects.toThrow("Request failed.");
        await expect(listMonitorInventory()).rejects.toThrow(
            "Session expired.",
        );
        await expect(listMonitorInventory()).rejects.toThrow("permission");
        await expect(listMonitorInventory()).rejects.toThrow(
            "Something went wrong",
        );
        await expect(listMonitorInventory()).rejects.toThrow("Request failed.");
        await expect(listMonitorInventory()).rejects.toThrow();
        await expect(listMonitorInventory()).rejects.toThrow();
        // Empty observation fallback + paused row sorting
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) =>
                String(input).includes("/dashboard")
                    ? jsonResponse({
                          monitors: [],
                          summary: { open_incidents: 0 },
                      })
                    : jsonResponse({
                          items: [{ ...hundredMonitors[0], enabled: false }],
                          total: 1,
                      }),
            ),
        );
        const pausedDash = await getDashboardData();
        expect(pausedDash.rows[0].paused).toBe(true);
        expect(pausedDash.rows[0].health).toBe("unknown");
    });

    it("covers historyWindow, incidents, and incidentsApi", async () => {
        expect(windowError("", "")).toBeNull();
        expect(windowError("2026-01-02T00:00", "2026-01-01T00:00")).toContain(
            "after",
        );
        expect(windowError("2026-01-01T00:00", "2026-03-01T00:00")).toContain(
            "exceed",
        );
        expect(windowError("2026-01-01T00:00", "2026-01-02T00:00")).toBeNull();

        const period = historyWindow(
            "custom",
            "2026-01-01T00:00:00Z",
            "2026-01-01T01:00:00Z",
        );
        expect(previousWindow(period).to).toBe(period.from - 1);
        expect(
            windowParams(historyWindow("15m", "", "", 900_000)),
        ).toMatchObject({
            start_time: new Date(0).toISOString(),
        });

        expect(formatDateTime(null)).toBe("—");
        expect(formatDateTime("not-an-iso-date")).toBe("not-an-iso-date");
        expect(formatDuration("invalid", null)).toBe("—");
        expect(
            formatDuration("2026-01-02T00:00:00Z", "2026-01-01T00:00:00Z"),
        ).toBe("—");
        expect(
            formatDuration("2026-01-01T00:00:00Z", "2026-01-01T00:00:45Z"),
        ).toBe("45s");
        expect(
            formatDuration("2026-01-01T00:00:00Z", "2026-01-01T00:12:00Z"),
        ).toBe("12m");
        expect(
            formatDuration("2026-01-01T00:00:00Z", "2026-01-01T02:00:00Z"),
        ).toBe("2h");
        expect(
            formatDuration("2026-01-01T00:00:00Z", "2026-01-01T02:15:00Z"),
        ).toBe("2h 15m");
        expect(
            formatDuration("2026-01-01T00:00:00Z", "2026-01-03T00:00:00Z"),
        ).toBe("2d");
        expect(
            formatDuration("2026-01-01T00:00:00Z", "2026-01-03T04:00:00Z"),
        ).toBe("2d 4h");
        expect(
            formatIncidentDuration({ status: "open", opened_at: "bad-date" }),
        ).toBe("Open");
        expect(
            formatIncidentDuration({
                status: "resolved",
                opened_at: "2026-01-01T00:00:00Z",
                resolved_at: "2026-01-01T00:10:00Z",
            }),
        ).toBe("10m");
        expect(
            sortIncidentsOpenFirst([
                {
                    id: "1",
                    monitor_id: "m1",
                    status: "resolved",
                    opened_at: "2026-01-02T00:00:00Z",
                    resolved_at: "2026-01-02T00:05:00Z",
                    failure_count: 3,
                    recovery_count: 2,
                },
                {
                    id: "2",
                    monitor_id: "m1",
                    status: "open",
                    opened_at: "2026-01-01T00:00:00Z",
                    resolved_at: null,
                    failure_count: 3,
                    recovery_count: 0,
                },
                {
                    id: "3",
                    monitor_id: "m1",
                    status: "open",
                    opened_at: "2026-01-03T00:00:00Z",
                    resolved_at: null,
                    failure_count: 3,
                    recovery_count: 0,
                },
            ]).map((i) => i.id),
        ).toEqual(["3", "2", "1"]);

        expect(incidentHandlers()).toEqual({ incidents: [], deliveries: [] });
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
        await expect(listIncidents()).rejects.toBeInstanceOf(IncidentApiError);

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse({
                        items: [],
                        page: 1,
                        page_size: 20,
                        total: 0,
                    }),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ page: 1, page_size: 20, total: 0 }),
                )
                .mockResolvedValueOnce(jsonResponse({ id: "i1" }))
                .mockResolvedValueOnce(jsonResponse({ items: [] }))
                .mockResolvedValueOnce(
                    jsonResponse({ error: { code: "E1", message: 123 } }, 403),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        { error: { message: "Value error, Bad incident" } },
                        400,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        { detail: [{ msg: "Value error, Bad" }] },
                        422,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ detail: [{ nope: true }] }, 422),
                )
                .mockResolvedValueOnce(jsonResponse({ detail: 42 }, 400))
                .mockResolvedValueOnce(jsonResponse({}, 400))
                .mockResolvedValueOnce(jsonResponse({ detail: "Gone" }, 404))
                .mockResolvedValueOnce(new Response("", { status: 404 }))
                .mockResolvedValueOnce(new Response("bad", { status: 500 }))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(new Response("", { status: 200 })),
        );

        await expect(
            listIncidents({ status: "resolved", monitorId: "m1" }),
        ).resolves.toMatchObject({ total: 0 });
        await expect(listIncidents()).resolves.toMatchObject({ items: [] });
        await expect(getIncident("i1")).resolves.toEqual({ id: "i1" });
        await expect(getIncidentDeliveries("i1")).resolves.toEqual({
            items: [],
        });
        await expect(getIncident("i1")).rejects.toThrow("permission");
        await expect(getIncident("i1")).rejects.toThrow("Bad incident");
        await expect(getIncident("i1")).rejects.toThrow("Bad");
        await expect(getIncident("i1")).rejects.toThrow("Request failed.");
        await expect(getIncident("i1")).rejects.toThrow("Request failed.");
        await expect(getIncident("i1")).rejects.toThrow("Request failed.");
        await expect(getIncident("i1")).rejects.toThrow("Gone");
        await expect(getIncident("i1")).rejects.toThrow("Incident not found.");
        await expect(getIncident("i1")).rejects.toThrow("Something went wrong");
        await expect(getIncident("i1")).resolves.toBeUndefined();
        await expect(getIncident("i1")).resolves.toBeUndefined();
    });

    it("covers membersApi, monitors.ts, and monitorsApi", async () => {
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
        await expect(listMembers()).rejects.toBeInstanceOf(MemberApiError);

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(jsonResponse({ items: [] }))
                .mockResolvedValueOnce(jsonResponse({ user_id: "u1" }))
                .mockResolvedValueOnce(
                    jsonResponse({ user_id: "u1", role: "admin" }),
                )
                .mockResolvedValueOnce(new Response("x", { status: 403 }))
                .mockResolvedValueOnce(new Response("", { status: 404 }))
                .mockResolvedValueOnce(new Response("", { status: 409 }))
                .mockResolvedValueOnce(new Response("", { status: 500 }))
                .mockResolvedValueOnce(new Response("", { status: 400 })),
        );
        await expect(listMembers()).resolves.toEqual({ items: [] });
        await expect(
            addMember({ email: "a@b.com", role: "operator" }),
        ).resolves.toBeDefined();
        await expect(changeMemberRole("u1", "admin")).resolves.toBeDefined();
        await expect(listMembers()).rejects.toThrow("permission");
        await expect(listMembers()).rejects.toThrow("User not found.");
        await expect(listMembers()).rejects.toThrow("conflict");
        await expect(listMembers()).rejects.toThrow("Something went wrong");
        await expect(listMembers()).rejects.toThrow("Request failed.");

        // monitors.ts validation & transforms
        const badForm = validateMonitorForm({
            name: "",
            url: "ftp://bad",
            method: "INVALID" as never,
            check_interval_seconds: "abc",
            timeout_seconds: "99",
            expected_status_code: "999",
            failure_threshold: "0",
            recovery_threshold: "0",
            enabled: false,
        });
        expect(badForm.name).toBe("Name is required.");
        expect(badForm.url).toContain("http://");
        expect(badForm.method).toBe("Choose a valid HTTP method.");
        expect(badForm.timeout_seconds).toContain("between 1 and 60");

        expect(validateMonitorForm(DEFAULT_FORM_VALUES)).toMatchObject({
            name: "Name is required.",
            url: "URL is required.",
        });
        expect(
            validateMonitorForm({
                ...DEFAULT_FORM_VALUES,
                name: "API",
                url: "https://example.com",
            }),
        ).toEqual({});

        const mon: Monitor = {
            id: "m1",
            name: "API",
            url: "https://example.com",
            method: "GET",
            enabled: true,
            check_interval_seconds: 30,
            expected_status_code: 200,
            created_at: "2026-01-01T00:00:00Z",
        };
        const initForm = toFormValues(mon);
        expect(toPayload(initForm)).toMatchObject({
            name: "API",
            timeout_seconds: 10,
        });
        expect(changedFields(initForm, initForm)).toEqual({});
        expect(
            changedFields(initForm, {
                name: "API2",
                url: "https://example.com/2",
                method: "POST",
                check_interval_seconds: "60",
                timeout_seconds: "15",
                expected_status_code: "201",
                failure_threshold: "5",
                recovery_threshold: "3",
                enabled: false,
            }),
        ).toEqual({
            name: "API2",
            url: "https://example.com/2",
            method: "POST",
            check_interval_seconds: 60,
            timeout_seconds: 15,
            expected_status_code: 201,
            failure_threshold: 5,
            recovery_threshold: 3,
            enabled: false,
        });

        // monitorsApi all endpoints & error shapes
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("net")));
        await expect(listMonitors()).rejects.toBeInstanceOf(MonitorApiError);

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResponse({
                        items: [],
                        page: 1,
                        page_size: 20,
                        total: 0,
                    }),
                )
                .mockResolvedValueOnce(jsonResponse(mon))
                .mockResolvedValueOnce(jsonResponse(mon))
                .mockResolvedValueOnce(jsonResponse(mon))
                .mockResolvedValueOnce(new Response(null, { status: 204 }))
                .mockResolvedValueOnce(
                    jsonResponse({
                        items: [],
                        page: 1,
                        page_size: 20,
                        total: 0,
                    }),
                )
                .mockResolvedValueOnce(
                    jsonResponse({
                        endpoints: [],
                        total_found: 0,
                        warnings: [],
                        used_llm: false,
                    }),
                )
                .mockResolvedValueOnce(jsonResponse({ created: [], count: 0 }))
                .mockResolvedValueOnce(new Response("", { status: 200 }))
                .mockResolvedValueOnce(
                    jsonResponse(
                        {
                            error: {
                                code: "E_VAL",
                                message: "Value error, Bad",
                                details: [
                                    { loc: ["body", "url"], msg: "Bad url" },
                                ],
                            },
                        },
                        422,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        { error: { details: { name: "Taken" } } },
                        422,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        {
                            detail: [
                                {
                                    loc: ["body", "method"],
                                    msg: "Invalid method",
                                },
                            ],
                        },
                        422,
                    ),
                )
                .mockResolvedValueOnce(new Response("raw", { status: 403 }))
                .mockResolvedValueOnce(new Response("", { status: 404 }))
                .mockResolvedValueOnce(new Response("", { status: 500 }))
                .mockResolvedValueOnce(
                    jsonResponse({ detail: "Direct detail" }, 400),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ error: { details: { name: 123 } } }, 422),
                )
                .mockResolvedValueOnce(
                    jsonResponse({ error: { details: "not-obj" } }, 422),
                )
                .mockResolvedValueOnce(jsonResponse({ detail: 42 }, 422))
                .mockResolvedValueOnce(
                    jsonResponse(
                        {
                            detail: [
                                { loc: [], msg: "Ignored" },
                                { loc: ["body", ""], msg: "Empty" },
                                { loc: ["body", "url"], msg: 123 },
                                { loc: ["body", "url"], msg: "Dup" },
                                null,
                            ],
                        },
                        422,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        {
                            detail: [
                                { loc: ["body", "url"], msg: "First" },
                                { loc: ["body", "url"], msg: "Second" },
                            ],
                        },
                        422,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResponse(
                        {
                            error: {
                                message: 123,
                                details: [
                                    null,
                                    { loc: [] },
                                    { loc: ["body", "name"], msg: "First" },
                                    { loc: ["body", "name"], msg: "Second" },
                                ],
                            },
                        },
                        422,
                    ),
                )
                .mockResolvedValueOnce(jsonResponse({}, 400)),
        );

        await expect(listMonitors()).resolves.toMatchObject({ total: 0 });
        await expect(getMonitor("m1")).resolves.toEqual(mon);
        await expect(createMonitor(toPayload(initForm))).resolves.toEqual(mon);
        await expect(updateMonitor("m1", { name: "B" })).resolves.toEqual(mon);
        await expect(deleteMonitor("m1")).resolves.toBeUndefined();
        await expect(
            getMonitorResults("m1", {
                from: "2026-01-01T00:00:00Z",
                to: "2026-01-02T00:00:00Z",
                status: "healthy",
            }),
        ).resolves.toMatchObject({ total: 0 });
        await expect(
            extractMonitorsFromMarkdown("# API"),
        ).resolves.toMatchObject({ total_found: 0 });
        await expect(createMonitorsBatch([])).resolves.toMatchObject({
            count: 0,
        });
        await expect(getMonitor("m1")).resolves.toBeUndefined();

        await expect(getMonitor("m1")).rejects.toMatchObject({
            fieldErrors: { url: "Bad url" },
        });
        await expect(getMonitor("m1")).rejects.toMatchObject({
            fieldErrors: { name: "Taken" },
        });
        await expect(getMonitor("m1")).rejects.toMatchObject({
            message: "Request data is invalid.",
            fieldErrors: { method: "Invalid method" },
        });
        await expect(getMonitor("m1")).rejects.toThrow("permission");
        await expect(getMonitor("m1")).rejects.toThrow("Monitor not found.");
        await expect(getMonitor("m1")).rejects.toThrow("Something went wrong");
        await expect(getMonitor("m1")).rejects.toThrow("Direct detail");
        await expect(getMonitor("m1")).rejects.toBeInstanceOf(MonitorApiError);
        await expect(getMonitor("m1")).rejects.toBeInstanceOf(MonitorApiError);
        await expect(getMonitor("m1")).rejects.toBeInstanceOf(MonitorApiError);
        await expect(getMonitor("m1")).rejects.toBeInstanceOf(MonitorApiError);
        await expect(getMonitor("m1")).rejects.toBeInstanceOf(MonitorApiError);
        await expect(getMonitor("m1")).rejects.toBeInstanceOf(MonitorApiError);
        await expect(getMonitor("m1")).rejects.toThrow("Request failed.");
    });
});
