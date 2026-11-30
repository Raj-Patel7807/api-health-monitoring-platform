import { expect, test } from "@playwright/test";

test("uses real API contracts for the fleet, monitor comparison, and pause undo", async ({
    page,
}) => {
    const checkedAt = new Date(Date.now() - 60_000).toISOString();
    let enabled = true;
    const monitor = {
        id: "pulse-fixture",
        name: "Checkout endpoint",
        url: "https://example.test/health",
        method: "GET",
        enabled,
        expected_status_code: 200,
        check_interval_seconds: 60,
        health_status: "healthy",
        created_at: checkedAt,
    };
    const failing = {
        ...monitor,
        id: "failing-fixture",
        name: "Payments endpoint",
        url: "https://example.test/payments",
        health_status: "failing",
    };
    await page.addInitScript(() =>
        localStorage.setItem("access_token", "pulse-screen-test"),
    );
    await page.route("**/api/v1/**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.replace("/api/v1", "");
        if (path === "/auth/me")
            return route.fulfill({
                json: {
                    id: "u1",
                    team: { id: "t1", name: "Test", role: "operator" },
                },
            });
        if (path === "/dashboard")
            return route.fulfill({
                json: {
                    summary: { open_incidents: 1 },
                    monitors: [
                        {
                            id: failing.id,
                            status: "failing",
                            last_checked_at: checkedAt,
                            last_response_time_ms: null,
                            open_incident_id: "fixture-incident",
                        },
                        ...(enabled
                            ? [
                                  {
                                      id: monitor.id,
                                      status: "healthy",
                                      last_checked_at: checkedAt,
                                      last_response_time_ms: 38,
                                      open_incident_id: null,
                                  },
                              ]
                            : []),
                    ],
                },
            });
        if (path.endsWith("/results")) {
            const end = url.searchParams.get("end_time");
            const stamp = end
                ? new Date(Date.parse(end) - 60_000).toISOString()
                : checkedAt;
            return route.fulfill({
                json: {
                    page: 1,
                    page_size: 20,
                    total: 1,
                    items: [
                        {
                            id: "r1",
                            checked_at: stamp,
                            http_status_code: 200,
                            response_time_ms: 38,
                            status: "healthy",
                            response_body_excerpt: "ok",
                        },
                    ],
                },
            });
        }
        if (path === "/monitors/" + monitor.id) {
            if (request.method() === "PATCH")
                enabled = request.postDataJSON().enabled;
            return route.fulfill({ json: { ...monitor, enabled } });
        }
        return route.fulfill({
            json: {
                items:
                    path === "/monitors"
                        ? [{ ...monitor, enabled }, failing]
                        : [],
                total: path === "/monitors" ? 2 : 0,
                page: 1,
                page_size: 20,
            },
        });
    });
    await page.goto("/dashboard");
    const constellation = page.getByRole("region", {
        name: "API constellation",
    });
    const picker = constellation.getByLabel("Endpoint in constellation");
    await expect(picker).toHaveValue(failing.id);
    const canvas = constellation.locator("canvas");
    const originalView = await canvas.evaluate((element) =>
        element.toDataURL(),
    );
    await constellation
        .getByRole("button", { name: "Rotate constellation right" })
        .click();
    await expect
        .poll(() => canvas.evaluate((element) => element.toDataURL()))
        .not.toBe(originalView);
    await constellation
        .getByRole("button", { name: "Reset constellation view" })
        .click();
    await expect
        .poll(() => canvas.evaluate((element) => element.toDataURL()))
        .toBe(originalView);
    await constellation.getByRole("button", { name: "Failing 1" }).click();
    await expect(picker.locator("option")).toHaveCount(1);
    await expect(
        constellation.getByRole("link", {
            name: "Open incident for Payments endpoint from constellation",
        }),
    ).toHaveAttribute("href", "/incidents/fixture-incident");
    await constellation.getByRole("button", { name: "All 2" }).click();
    await picker.selectOption(monitor.id);
    await expect(constellation).toContainText("38 ms");
    const add = page
        .locator(".dashboard-header-actions")
        .getByRole("link", { name: /Add monitor/ });
    await add.hover();
    await expect(add).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(
        page.getByRole("region", { name: "Fleet pulse" }),
    ).toContainText("38 ms");
    await page
        .getByRole("link", {
            name: "Open Checkout endpoint from constellation",
        })
        .click();
    await page.getByRole("button", { name: "Refresh latest check" }).click();
    await expect(
        page.getByRole("button", { name: "Refresh latest check" }),
    ).toHaveAttribute("data-action-state", "success");
    await page.getByRole("button", { name: "15 minutes" }).click();
    await page.getByRole("button", { name: "Analyze latency" }).click();
    await page
        .getByRole("checkbox", { name: "Compare previous period" })
        .check();
    await expect(
        page.getByRole("region", { name: "Latency analysis" }),
    ).toContainText("Previous 38 ms");
    await page
        .getByRole("navigation", { name: "Main platform navigation" })
        .getByRole("link", { name: "Monitors" })
        .click();
    await page.getByRole("button", { name: "Pause Checkout endpoint" }).click();
    await expect(
        page.getByRole("button", { name: "Resume Checkout endpoint" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(
        page.getByRole("button", { name: "Pause Checkout endpoint" }),
    ).toBeVisible();
    await page
        .getByRole("searchbox", { name: "Filter this page" })
        .fill("Checkout");
    await expect(page).toHaveURL(/q=Checkout/);
    await page
        .getByRole("link", { name: "Checkout endpoint", exact: true })
        .click();
    await page.getByRole("link", { name: /back to monitors/i }).click();
    await expect(
        page.getByRole("searchbox", { name: "Filter this page" }),
    ).toHaveValue("Checkout");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Open workspace menu" }).click();
    await expect(page.getByRole("dialog", { name: "Workspace" })).toBeVisible();
    await page
        .getByRole("navigation", { name: "Workspace menu" })
        .getByRole("link", { name: "Dashboard" })
        .click();
    await expect(page.getByRole("dialog", { name: "Workspace" })).toBeHidden();
    await expect(
        page.getByRole("heading", { name: "Dashboard", exact: true }),
    ).toBeVisible();
});
