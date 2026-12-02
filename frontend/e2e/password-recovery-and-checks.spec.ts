/**
 * E2E tests for recent main-branch GUI additions:
 * 1. Password recovery flow (/login -> /forgot-password -> /reset-password#token=...)
 * 2. Monitor detail Recent Checks sample size selector (Last 5/10/20 checks) & refresh
 */

import { expect, test, type Route } from "@playwright/test";

const FAKE_TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" +
    ".eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjk5OTk5OTk5OTl9" +
    ".fake_signature";

test("password recovery flow: forgot password request, invalid token guard, and password reset", async ({
    page,
}) => {
    await page.route("**/api/v1/auth/forgot-password", async (route: Route) => {
        const body = route.request().postDataJSON() as { email?: string };
        expect(body.email).toBe("recover@example.test");
        await route.fulfill({
            status: 200,
            json: {
                message:
                    "If an account exists for that email, we sent a reset link.",
            },
        });
    });

    await page.route("**/api/v1/auth/reset-password", async (route: Route) => {
        const body = route.request().postDataJSON() as {
            token?: string;
            new_password?: string;
            confirm_password?: string;
        };
        expect(body.token).toBe("reset-token-123");
        expect(body.new_password).toBe("new-strong-password");
        expect(body.confirm_password).toBe("new-strong-password");
        await route.fulfill({ status: 204, body: "" });
    });

    await page.goto("/login");
    await page.getByRole("link", { name: /Forgot password/i }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await expect(
        page.getByRole("heading", { name: "Forgot password?" }),
    ).toBeVisible();

    await page.getByLabel("Email").fill("recover@example.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(
        page.getByRole("heading", { name: "Check your inbox" }),
    ).toBeVisible();

    // Missing token guard
    await page.goto("/reset-password");
    await expect(page.getByRole("alert")).toContainText(
        "Open the reset link from your email or request a new one.",
    );

    // Valid token + mismatch validation + successful reset
    await page.goto("/reset-password#token=reset-token-123");
    await expect(
        page.getByRole("heading", { name: "Reset your password" }),
    ).toBeVisible();

    await page
        .getByLabel("New password", { exact: true })
        .fill("new-strong-password");
    await page
        .getByLabel("Confirm password", { exact: true })
        .fill("different-pass");
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(page.getByRole("alert")).toContainText(
        "Passwords do not match.",
    );

    await page
        .getByLabel("Confirm password", { exact: true })
        .fill("new-strong-password");
    await page.getByRole("button", { name: "Reset password" }).click();

    await expect(
        page.getByRole("heading", { name: "Password updated" }),
    ).toBeVisible();
    await expect(
        page.getByText("You can now sign in with your new password."),
    ).toBeVisible();
});

test("monitor detail recent checks sample selector and refresh button fetch updated sample size", async ({
    page,
}) => {
    const requestedPageSizes: string[] = [];
    const now = Date.now();

    await page.route("**/api/v1/**", async (route: Route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace("/api/v1", "");

        if (path === "/auth/me") {
            return route.fulfill({
                json: {
                    id: "user-1",
                    email: "admin@example.test",
                    full_name: "Alex Rivera",
                    team: { id: "team-1", name: "Platform Ops", role: "admin" },
                },
            });
        }
        if (path === "/monitors/mon-1") {
            return route.fulfill({
                json: {
                    id: "mon-1",
                    name: "Orders API",
                    url: "https://api.example.com/orders",
                    method: "GET",
                    enabled: true,
                    health_status: "healthy",
                    check_interval_seconds: 60,
                    timeout_seconds: 10,
                    expected_status_code: 200,
                    created_at: new Date(now - 86_400_000).toISOString(),
                },
            });
        }
        if (path === "/monitors/mon-1/results") {
            const pageSize = url.searchParams.get("page_size") ?? "20";
            requestedPageSizes.push(pageSize);
            const count = Number(pageSize);
            const items = Array.from({ length: count }, (_, idx) => ({
                id: `res-${idx + 1}`,
                checked_at: new Date(now - idx * 60_000).toISOString(),
                http_status_code: 200,
                response_time_ms: 40 + idx,
                status: "healthy",
                response_body_excerpt: "ok",
            }));
            return route.fulfill({
                json: { items, page: 1, page_size: count, total: count },
            });
        }
        return route.fulfill({
            json: { items: [], page: 1, page_size: 20, total: 0 },
        });
    });

    await page.addInitScript((token) => {
        localStorage.setItem("access_token", token);
    }, FAKE_TOKEN);

    await page.goto("/monitors/mon-1");
    await expect(
        page.getByRole("heading", { name: "Recent checks" }),
    ).toBeVisible();

    const sampleSelect = page.getByLabel("Recent check sample");
    await expect(sampleSelect).toHaveValue("20");

    await sampleSelect.selectOption("5");
    await expect.poll(() => requestedPageSizes.includes("5")).toBe(true);

    const beforeRefresh = requestedPageSizes.length;
    await page.getByRole("button", { name: "Refresh latest check" }).click();
    await expect
        .poll(() => requestedPageSizes.length)
        .toBeGreaterThan(beforeRefresh);
});
