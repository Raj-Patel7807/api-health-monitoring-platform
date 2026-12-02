/**
 * Edge-case GUI tests:
 * 1. Authenticated workspace mobile responsiveness (375x812) & drawer navigation
 * 2. Keyboard-only navigation (skip link, Escape to close dialogs)
 * 3. Server error (500) notice & "Try again" recovery flow
 */

import { expect, test, type Page, type Route } from "@playwright/test";

const FAKE_TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" +
    ".eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjk5OTk5OTk5OTl9" +
    ".fake_signature";

const SAMPLE_MONITOR = {
    id: "mon-edge-1",
    name: "Billing Service",
    url: "https://api.example.com/billing",
    method: "GET",
    enabled: true,
    health_status: "healthy",
    check_interval_seconds: 60,
    timeout_seconds: 10,
    expected_status_code: 200,
    created_at: "2026-10-01T10:00:00Z",
};

async function setupWorkspaceMocks(
    page: Page,
    options: { failMonitors?: () => boolean } = {},
) {
    await page.route("**/api/v1/**", async (route: Route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace("/api/v1", "");

        if (path === "/auth/me") {
            return route.fulfill({
                json: {
                    id: "user-1",
                    email: "admin@example.test",
                    full_name: "Alex Rivera",
                    is_active: true,
                    created_at: "2026-09-01T10:00:00Z",
                    team: { id: "team-1", name: "Platform Ops", role: "admin" },
                },
            });
        }
        if (path === "/dashboard") {
            return route.fulfill({
                json: {
                    summary: { open_incidents: 0 },
                    monitors: [
                        {
                            id: SAMPLE_MONITOR.id,
                            status: "healthy",
                            last_checked_at: "2026-10-15T09:05:00Z",
                            last_response_time_ms: 42,
                            open_incident_id: null,
                        },
                    ],
                },
            });
        }
        if (path === "/monitors" && request.method() === "GET") {
            if (options.failMonitors?.()) {
                return route.fulfill({
                    status: 500,
                    json: { detail: "Internal server error" },
                });
            }
            return route.fulfill({
                json: {
                    items: [SAMPLE_MONITOR],
                    page: 1,
                    page_size: 20,
                    total: 1,
                },
            });
        }

        return route.fulfill({
            json: { items: [], page: 1, page_size: 20, total: 0 },
        });
    });

    await page.addInitScript((token) => {
        localStorage.setItem("access_token", token);
    }, FAKE_TOKEN);
}

test("authenticated workspace pages fit mobile screens and drawer navigates cleanly", async ({
    page,
}) => {
    await setupWorkspaceMocks(page);
    await page.setViewportSize({ width: 375, height: 812 });

    for (const path of [
        "/dashboard",
        "/monitors",
        "/incidents",
        "/channels",
        "/profile",
    ]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const fitsViewport = await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
        );
        expect(fitsViewport).toBe(true);
    }

    // Open mobile drawer, navigate to Incidents, and verify drawer closes
    await page.goto("/dashboard");
    await page.getByRole("button", { name: "Open workspace menu" }).click();
    const drawer = page.getByRole("dialog", { name: "Workspace" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("link", { name: "Incidents" }).click();
    await expect(page).toHaveURL(/\/incidents$/);
    await expect(drawer).toBeHidden();
});

test("supports keyboard skip link and Escape to dismiss confirmation dialogs", async ({
    page,
}) => {
    await setupWorkspaceMocks(page);
    await page.goto("/monitors");
    await expect(page.getByText("Billing Service")).toBeVisible();

    // Verify skip link focuses main workspace content
    const skipLink = page.getByRole("link", {
        name: "Skip to workspace content",
    });
    await skipLink.focus();
    await expect(skipLink).toBeFocused();
    await skipLink.press("Enter");
    await expect(page.locator("#workspace-content")).toBeFocused();

    // Open delete confirmation dialog and dismiss with Escape
    await page.getByRole("button", { name: /Delete/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Billing Service")).toBeVisible();
});

test("shows error notice on 500 failure and recovers when clicking Try again", async ({
    page,
}) => {
    let shouldFail = true;
    await setupWorkspaceMocks(page, { failMonitors: () => shouldFail });
    await page.goto("/monitors");

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(
        alert.getByRole("button", { name: "Try again" }),
    ).toBeVisible();

    shouldFail = false;
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Billing Service")).toBeVisible();
});
