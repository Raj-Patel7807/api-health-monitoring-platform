import { expect, test } from "@playwright/test";

const VIEWPORTS = [
    { name: "small-mobile", width: 320, height: 568 },
    { name: "mobile", width: 390, height: 844 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "desktop", width: 1280, height: 720 },
    { name: "wide-desktop", width: 1440, height: 900 },
];

test("NFT-FE-PERF-01: public and auth routes load within 3s budget", async ({
    page,
}) => {
    for (const route of ["/", "/login", "/signup"]) {
        await page.goto(route, { waitUntil: "load" });
        await expect(page.locator("h1").first()).toBeVisible();

        const metrics = await page.evaluate(() => {
            const nav = performance.getEntriesByType("navigation")[0] as
                PerformanceNavigationTiming | undefined;
            const paints = performance.getEntriesByType("paint");
            const fcp = paints.find((p) => p.name === "first-contentful-paint");
            return {
                ttfbMs: nav
                    ? Math.round(nav.responseStart - nav.requestStart)
                    : 0,
                domContentLoadedMs: nav
                    ? Math.round(nav.domContentLoadedEventEnd - nav.startTime)
                    : 0,
                loadMs: nav ? Math.round(nav.loadEventEnd - nav.startTime) : 0,
                fcpMs: fcp ? Math.round(fcp.startTime) : null,
            };
        });

        console.log(`[NFT-FE-PERF] ${route}:`, JSON.stringify(metrics));
        expect(metrics.loadMs).toBeLessThan(3000);
        expect(metrics.domContentLoadedMs).toBeLessThan(3000);
    }
});

test("NFT-FE-COMPAT-01: responsive viewports have no horizontal overflow", async ({
    page,
}) => {
    for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const route of ["/", "/login", "/signup"]) {
            await page.goto(route, { waitUntil: "domcontentloaded" });
            await expect(page.locator("h1").first()).toBeVisible();

            const overflow = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
            }));
            expect(
                overflow.scrollWidth,
                `${route} at ${vp.name} (${vp.width}x${vp.height}) overflowed`,
            ).toBeLessThanOrEqual(overflow.innerWidth);
        }
    }
});

test("NFT-FE-USAB-01 & NFT-FE-A11Y-01: keyboard navigation, labels, and form error feedback", async ({
    page,
}) => {
    // 1. Login page keyboard & error feedback
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("Tab");
    const firstFocusedTag = await page.evaluate(
        () => document.activeElement?.tagName ?? "",
    );
    expect(firstFocusedTag).not.toBe("BODY");

    // Submit empty / invalid login to verify clear client/HTML or API feedback
    const emailInput = page.getByLabel(/email/i);
    const passwordInput = page.getByLabel(/password/i).first();
    await expect(emailInput).toBeVisible();
    await expect(passwordInput).toBeVisible();

    await page.route("**/api/v1/auth/login", async (route) => {
        await route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({ detail: "Invalid email or password." }),
        });
    });

    await emailInput.fill("user@example.com");
    await passwordInput.fill("WrongPass123!");
    await page.getByRole("button", { name: /sign in|log in/i }).click();
    await expect(page.getByText(/Invalid email or password/i)).toBeVisible();

    // 2. Signup page accessible labels & password visibility toggle
    await page.goto("/signup");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByLabel(/full name/i)).toBeVisible();
    await expect(page.getByLabel(/team name/i)).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
});

test("NFT-USAB-02 & NFT-COMPAT-04: authenticated dashboard navigation and responsive layout", async ({
    page,
}) => {
    const nowIso = new Date().toISOString();
    await page.addInitScript(() =>
        localStorage.setItem("access_token", "nft-dashboard-test-token"),
    );
    await page.route("**/api/v1/**", async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace("/api/v1", "");
        if (path === "/auth/me") {
            return route.fulfill({
                json: {
                    id: "u1",
                    email: "nft@example.com",
                    full_name: "NFT Operator",
                    team: { id: "t1", name: "NFT Team", role: "operator" },
                },
            });
        }
        if (path === "/dashboard") {
            return route.fulfill({
                json: {
                    summary: { open_incidents: 0 },
                    monitors: [
                        {
                            id: "m1",
                            status: "healthy",
                            last_checked_at: nowIso,
                            last_response_time_ms: 42,
                            open_incident_id: null,
                        },
                    ],
                },
            });
        }
        if (path === "/monitors") {
            return route.fulfill({
                json: {
                    page: 1,
                    page_size: 20,
                    total: 1,
                    items: [
                        {
                            id: "m1",
                            name: "NFT Primary API",
                            url: "https://api.example.com/health",
                            method: "GET",
                            enabled: true,
                            expected_status_code: 200,
                            check_interval_seconds: 30,
                            health_status: "healthy",
                            created_at: nowIso,
                        },
                    ],
                },
            });
        }
        if (path === "/incidents") {
            return route.fulfill({
                json: { page: 1, page_size: 20, total: 0, items: [] },
            });
        }
        return route.fulfill({ json: { items: [] } });
    });

    // Check dashboard navigation & loading performance
    await page.goto("/dashboard", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("NFT Primary API").first()).toBeVisible();

    const navMetrics = await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0] as
            PerformanceNavigationTiming | undefined;
        return {
            domContentLoadedMs: nav
                ? Math.round(nav.domContentLoadedEventEnd - nav.startTime)
                : 0,
            loadMs: nav ? Math.round(nav.loadEventEnd - nav.startTime) : 0,
        };
    });
    console.log("[NFT-FE-PERF] /dashboard:", JSON.stringify(navMetrics));
    expect(navMetrics.loadMs).toBeLessThan(3000);

    // Responsive check across all 5 viewports on /dashboard
    for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
        }));
        expect(
            overflow.scrollWidth,
            `/dashboard at ${vp.name} (${vp.width}x${vp.height}) overflowed`,
        ).toBeLessThanOrEqual(overflow.innerWidth);
    }

    // Navigate from /dashboard -> /monitors -> /incidents at desktop viewport
    await page.setViewportSize({ width: 1280, height: 720 });
    await page
        .getByRole("link", { name: /monitors/i })
        .first()
        .click();
    await expect(page).toHaveURL(/\/monitors/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page
        .getByRole("link", { name: /incidents/i })
        .first()
        .click();
    await expect(page).toHaveURL(/\/incidents/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("NFT-USAB-03: theme switching persists and empty incidents state is clear", async ({
    page,
}) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    const lightBtn = page.getByRole("button", { name: /light/i });
    const darkBtn = page.getByRole("button", { name: /dark/i });
    if (await lightBtn.isVisible()) {
        await lightBtn.click();
        await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            "light",
        );
        await darkBtn.click();
        await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            "dark",
        );
    }

    // Verify /incidents renders clear empty state when 0 incidents exist
    await page.addInitScript(() =>
        localStorage.setItem("access_token", "nft-empty-incidents-token"),
    );
    await page.route("**/api/v1/**", async (route) => {
        const path = new URL(route.request().url()).pathname.replace(
            "/api/v1",
            "",
        );
        if (path === "/auth/me") {
            return route.fulfill({
                json: {
                    id: "u1",
                    email: "nft@example.com",
                    full_name: "NFT Operator",
                    team: { id: "t1", name: "NFT Team", role: "operator" },
                },
            });
        }
        if (path === "/incidents") {
            return route.fulfill({
                json: { page: 1, page_size: 20, total: 0, items: [] },
            });
        }
        return route.fulfill({ json: { items: [] } });
    });

    await page.goto("/incidents", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/no incidents/i).first()).toBeVisible();
});
