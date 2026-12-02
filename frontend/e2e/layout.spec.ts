import { test, expect } from "@playwright/test";

for (const colorScheme of ["dark", "light"] as const) {
    test(`public and account pages fit small screens in ${colorScheme} mode`, async ({
        page,
    }) => {
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.setViewportSize({ width: 320, height: 700 });
        for (const path of [
            "/",
            "/login",
            "/signup",
            "/verify-email",
            "/missing-page",
        ]) {
            await page.goto(path);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            await expect(page).toHaveTitle("PulseWatch");
            await expect(
                page.getByRole("link", { name: "PulseWatch home" }).first(),
            ).toBeVisible();
            expect(
                await page.evaluate(
                    () =>
                        document.documentElement.scrollWidth <=
                        window.innerWidth,
                ),
            ).toBe(true);
        }
    });
}
