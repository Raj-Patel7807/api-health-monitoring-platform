import { expect, test } from "@playwright/test";

const VIEWPORTS = [
    { name: "small-mobile", width: 320, height: 568 },
    { name: "mobile", width: 390, height: 844 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "desktop", width: 1280, height: 720 },
];

test("NFT-USAB-01: login form labels, keyboard Tab focus, and 401 error feedback", async ({
    page,
}) => {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.keyboard.press("Tab");
    const activeTag = await page.evaluate(
        () => document.activeElement?.tagName ?? "",
    );
    expect(activeTag).not.toBe("BODY");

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
});

test("NFT-USAB-02: authenticated dashboard navigation and empty incidents state", async ({
    page,
}) => {
    const nowIso = new Date().toISOString();
    await page.addInitScript(() =>
        localStorage.setItem("access_token", "nft-usability-token"),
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
                            name: "Primary API",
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

    await page.goto("/dashboard", { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
        page.getByRole("link", { name: /Primary API/i }).first(),
    ).toBeVisible();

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
    await expect(page.getByText(/no incidents/i).first()).toBeVisible();
});

test("NFT-USAB-03: responsive layout across mobile, tablet, and desktop viewports", async ({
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

test("NFT-USAB-04: signup form labels and client-side validation feedback", async ({
    page,
}) => {
    await page.goto("/signup", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const fullName = page.getByLabel(/full name/i);
    const teamName = page.getByLabel(/team name/i);
    const email = page.getByLabel(/email/i);
    const password = page.getByLabel(/password/i).first();

    await expect(fullName).toBeVisible();
    await expect(teamName).toBeVisible();
    await expect(email).toBeVisible();
    await expect(password).toBeVisible();

    await fullName.fill("   ");
    await teamName.fill("QA Team");
    await email.fill("sejal@example.com");
    await password.fill("ValidPass123!");
    await page.getByRole("button", { name: /create account|sign up/i }).click();

    await expect(page.getByText(/Enter your full name\./i)).toBeVisible();
});
