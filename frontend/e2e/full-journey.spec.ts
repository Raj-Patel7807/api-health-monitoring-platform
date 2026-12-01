/**
 * Full end-to-end GUI journey covering Channels CRUD, Incidents & AI Diagnosis,
 * Alert Deliveries, Profile & Password updates, Workspace Navigation, and 404 handling.
 */

import { expect, test, type Page, type Route } from "@playwright/test";

const FAKE_TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" +
    ".eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjk5OTk5OTk5OTl9" +
    ".fake_signature";

async function setupFullJourneyMocks(page: Page) {
    const monitors = [
        {
            id: "mon-1",
            name: "Checkout API",
            url: "https://api.example.com/checkout",
            method: "GET",
            enabled: true,
            health_status: "failing",
            check_interval_seconds: 60,
            timeout_seconds: 10,
            expected_status_code: 200,
            created_at: "2026-10-01T10:00:00Z",
        },
    ];

    let channels: Array<{
        id: string;
        type: string;
        name: string;
        monitor_id: string | null;
        is_enabled: boolean;
        secret_display_hint: string;
        created_at: string;
    }> = [];

    let userProfile = {
        id: "user-1",
        email: "admin@example.test",
        full_name: "Alex Rivera",
        is_active: true,
        created_at: "2026-09-01T10:00:00Z",
        team: { id: "team-1", name: "Platform Ops", role: "admin" },
    };

    const incidents = [
        {
            id: "inc-open-1",
            monitor_id: "mon-1",
            monitor_name: "Checkout API",
            status: "open",
            opened_at: "2026-10-15T09:00:00Z",
            resolved_at: null,
            failure_count: 4,
            trigger_result_id: "res-1",
        },
        {
            id: "inc-resolved-2",
            monitor_id: "mon-1",
            monitor_name: "Checkout API",
            status: "resolved",
            opened_at: "2026-10-10T08:00:00Z",
            resolved_at: "2026-10-10T08:12:00Z",
            failure_count: 3,
            trigger_result_id: "res-0",
        },
    ];

    let aiRunCount = 0;

    await page.route("**/api/v1/**", async (route: Route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace("/api/v1", "");
        const method = request.method();

        // Auth
        if (path === "/auth/me" && method === "GET") {
            return route.fulfill({ json: userProfile });
        }
        if (path === "/auth/me" && method === "PATCH") {
            const body = request.postDataJSON() as Record<string, string>;
            if (body.full_name)
                userProfile = { ...userProfile, full_name: body.full_name };
            if (body.email) userProfile = { ...userProfile, email: body.email };
            return route.fulfill({ json: userProfile });
        }

        // Dashboard
        if (path === "/dashboard") {
            return route.fulfill({
                json: {
                    summary: { open_incidents: 1 },
                    monitors: [
                        {
                            id: "mon-1",
                            status: "failing",
                            last_checked_at: "2026-10-15T09:05:00Z",
                            last_response_time_ms: null,
                            open_incident_id: "inc-open-1",
                        },
                    ],
                },
            });
        }

        // Monitors
        if (path === "/monitors" && method === "GET") {
            return route.fulfill({
                json: {
                    items: monitors,
                    page: 1,
                    page_size: 20,
                    total: monitors.length,
                },
            });
        }
        if (path === "/monitors/mon-1" && method === "GET") {
            return route.fulfill({ json: monitors[0] });
        }

        // Channels CRUD
        if (path === "/notification-channels" && method === "GET") {
            return route.fulfill({
                json: {
                    items: channels,
                    page: 1,
                    page_size: 20,
                    total: channels.length,
                },
            });
        }
        if (path === "/notification-channels" && method === "POST") {
            const body = request.postDataJSON() as {
                type: string;
                name: string;
                monitor_id?: string | null;
            };
            const created = {
                id: "chan-1",
                type: body.type,
                name: body.name,
                monitor_id: body.monitor_id ?? null,
                is_enabled: true,
                secret_display_hint: "https://hooks.slack.com/•••",
                configuration: {},
                created_at: "2026-10-15T09:10:00Z",
                updated_at: "2026-10-15T09:10:00Z",
            };
            channels = [created];
            return route.fulfill({ status: 201, json: created });
        }
        if (path.startsWith("/notification-channels/") && method === "PATCH") {
            const id = path.split("/").pop();
            const body = request.postDataJSON() as {
                name?: string;
                is_enabled?: boolean;
            };
            channels = channels.map((c) =>
                c.id === id
                    ? {
                          ...c,
                          ...(body.name !== undefined
                              ? { name: body.name }
                              : {}),
                          ...(body.is_enabled !== undefined
                              ? { is_enabled: body.is_enabled }
                              : {}),
                      }
                    : c,
            );
            const updated = channels.find((c) => c.id === id);
            return route.fulfill({ json: updated });
        }
        if (path.startsWith("/notification-channels/") && method === "DELETE") {
            const id = path.split("/").pop();
            channels = channels.filter((c) => c.id !== id);
            return route.fulfill({ status: 204, body: "" });
        }

        // Incidents & AI Analysis & Deliveries
        if (path === "/incidents" && method === "GET") {
            const status = url.searchParams.get("status");
            const filtered =
                status === "open" || status === "resolved"
                    ? incidents.filter((i) => i.status === status)
                    : incidents;
            return route.fulfill({
                json: {
                    items: filtered,
                    page: 1,
                    page_size: 20,
                    total: filtered.length,
                },
            });
        }
        if (path === "/incidents/inc-open-1" && method === "GET") {
            return route.fulfill({
                json: {
                    ...incidents[0],
                    trigger_result: {
                        id: "res-1",
                        checked_at: "2026-10-15T09:00:00Z",
                        http_status_code: 503,
                        response_time_ms: 420,
                        status: "failing",
                        error_message: "Service Unavailable",
                    },
                },
            });
        }
        if (
            path === "/incidents/inc-open-1/alert-deliveries" &&
            method === "GET"
        ) {
            return route.fulfill({
                json: {
                    items: [
                        {
                            id: "del-1",
                            incident_id: "inc-open-1",
                            channel_id: "chan-1",
                            channel_name: "On-call Slack",
                            channel_type: "slack",
                            status: "sent",
                            attempt_count: 1,
                            last_error: null,
                            sent_at: "2026-10-15T09:00:05Z",
                            created_at: "2026-10-15T09:00:01Z",
                        },
                    ],
                    page: 1,
                    page_size: 20,
                    total: 1,
                },
            });
        }
        if (path === "/incidents/inc-open-1/ai-analysis") {
            if (method === "POST") aiRunCount++;
            return route.fulfill({
                json: {
                    id: "ai-1",
                    incident_id: "inc-open-1",
                    status: "completed",
                    summary:
                        aiRunCount > 0
                            ? "Re-analyzed: upstream payment gateway returned 503."
                            : "Checkout API failed with HTTP 503.",
                    root_cause: "Upstream dependency timeout",
                    suggested_actions: ["Check upstream gateway health"],
                    investigation_steps: ["Inspect Checkout API logs"],
                    prevention_steps: ["Add circuit breaker"],
                    model: "gemini-2.5-flash",
                    created_at: "2026-10-15T09:00:10Z",
                },
            });
        }

        // Default fallback
        return route.fulfill({
            json: { items: [], page: 1, page_size: 20, total: 0 },
        });
    });

    await page.addInitScript((token) => {
        localStorage.setItem("access_token", token);
    }, FAKE_TOKEN);
}

test("full GUI journey: channels CRUD, incidents & AI diagnosis, profile & password, and 404", async ({
    page,
}) => {
    await setupFullJourneyMocks(page);

    // 1. Start on dashboard
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // 2. Channels CRUD: empty -> create -> edit -> delete
    await page.getByRole("link", { name: "Channels" }).click();
    await expect(
        page.getByRole("heading", { name: "Notification Channels" }),
    ).toBeVisible();
    await expect(page.getByText("No channels yet")).toBeVisible();

    await page.getByTestId("add-channel-btn").click();
    await expect(page).toHaveURL(/\/channels\/new$/);

    await page.getByLabel("Type").selectOption("slack");
    await page.getByLabel("Name").fill("On-call Slack");
    await page
        .getByLabel("Slack Webhook URL")
        .fill("https://hooks.slack.com/services/T000/B000/XXXX");
    await page.getByRole("button", { name: "Add channel" }).click();

    await expect(page).toHaveURL(/\/channels$/);
    await expect(
        page.getByRole("link", { name: "On-call Slack", exact: true }),
    ).toBeVisible();

    // Edit channel
    await page
        .getByRole("link", { name: "On-call Slack", exact: true })
        .click();
    await expect(page).toHaveURL(/\/channels\/chan-1\/edit$/);
    await page.getByLabel("Name").fill("Primary Slack Alerts");
    await page.getByRole("button", { name: "Save changes" }).click();

    await expect(page).toHaveURL(/\/channels$/);
    await expect(page.getByText("Primary Slack Alerts")).toBeVisible();

    // Delete channel with confirmation dialog
    await page.getByRole("button", { name: /Delete/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Delete/i }).click();
    await expect(page.getByText("No channels yet")).toBeVisible();

    // 3. Incidents list, filtering, detail, AI Diagnosis & Alert Deliveries
    await page.getByRole("link", { name: "Incidents" }).click();
    await expect(
        page.getByRole("heading", { name: "Incidents" }),
    ).toBeVisible();
    await expect(page.getByTestId("incident-row-inc-open-1")).toBeVisible();
    await expect(page.getByTestId("incident-row-inc-resolved-2")).toBeVisible();

    // Filter to resolved only, then back to open
    await page.getByLabel("Filter by status").selectOption("resolved");
    await expect(page.getByTestId("incident-row-inc-open-1")).toHaveCount(0);
    await expect(page.getByTestId("incident-row-inc-resolved-2")).toBeVisible();

    await page.getByLabel("Filter by status").selectOption("open");
    await expect(page.getByTestId("incident-row-inc-open-1")).toBeVisible();

    // Open incident detail
    await page.getByTestId("incident-link-inc-open-1").click();
    await expect(page).toHaveURL(/\/incidents\/inc-open-1$/);

    // Verify AI Incident Diagnosis and re-run analysis
    await expect(
        page.getByRole("heading", { name: "AI Incident Diagnosis" }),
    ).toBeVisible();
    await expect(
        page.getByText("Checkout API failed with HTTP 503."),
    ).toBeVisible();
    await page.getByTestId("regenerate-ai-btn").click();
    await expect(
        page.getByText("Re-analyzed: upstream payment gateway returned 503."),
    ).toBeVisible();

    // Verify Alert Deliveries section
    await expect(
        page.getByRole("heading", { name: "Alert Deliveries" }),
    ).toBeVisible();
    await expect(page.getByTestId("delivery-card-del-1")).toBeVisible();
    await expect(
        page.getByTestId("delivery-card-del-1").getByText("On-call Slack"),
    ).toBeVisible();

    // 4. Profile & Password change
    await page.getByTestId("nav-profile-link").click();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByTestId("profile-name")).toHaveText("Alex Rivera");
    await expect(page.getByTestId("profile-team")).toHaveText("Platform Ops");

    await page.getByLabel("Full Name").fill("Alex Rivera Jr.");
    await page.getByRole("button", { name: "Save Details" }).click();
    await expect(page.getByTestId("profile-name")).toHaveText(
        "Alex Rivera Jr.",
    );

    // Password mismatch validation
    await page.getByLabel("Current Password").fill("old-password-123");
    await page
        .getByLabel("New Password", { exact: true })
        .fill("new-password-123");
    await page.getByLabel("Confirm New Password").fill("different-pass");
    await page.getByRole("button", { name: "Change Password" }).click();
    await expect(page.getByRole("alert")).toBeVisible();

    // Matching password submission
    await page.getByLabel("Confirm New Password").fill("new-password-123");
    await page.getByRole("button", { name: "Change Password" }).click();
    await expect(
        page.getByText("Password changed successfully."),
    ).toBeVisible();

    // 5. Unknown route (404) while logged in
    await page.goto("/this-page-does-not-exist");
    await expect(
        page.getByRole("heading", {
            name: "This page has moved or doesn’t exist.",
        }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Open dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
});
