import { expect, test } from "@playwright/test";

test("shows the foundation page", async ({ page }) => {
    await page.goto("/");
    await expect(
        page.getByRole("heading", { name: /Know when your APIs need you/i }),
    ).toBeVisible();
});

test("animates the public signal paths and respects reduced motion", async ({
    page,
}) => {
    await page.goto("/");
    const network = page.locator(".hero-network--start");
    const positions = await network.evaluate((element) => {
        const svg = element as unknown as SVGSVGElement;
        const pulse = svg.querySelector<SVGCircleElement>(".network-pulse")!;
        svg.pauseAnimations();
        svg.setCurrentTime(0.8);
        const from = pulse.getCTM()!.e;
        svg.setCurrentTime(2.4);
        return [from, pulse.getCTM()!.e];
    });
    expect(Math.abs(positions[0] - positions[1])).toBeGreaterThan(5);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(network.locator(".network-pulse").first()).toHaveCSS(
        "display",
        "none",
    );
    await expect(network.locator(".network-node").first()).toBeVisible();

    for (const path of ["/login", "/signup"]) {
        await page.goto(path);
        const background = page.locator(".auth-orbits");
        await expect(background.locator(".network-path").first()).toBeVisible();
        await expect(background.locator(".network-pulse").first()).toHaveCSS(
            "display",
            "none",
        );
        const button = page.locator(".auth-button.async-action");
        const centerDifference = await button.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            const text = element
                .querySelector(".async-text")!
                .getBoundingClientRect();
            return Math.abs(
                (bounds.left + bounds.right - text.left - text.right) / 2,
            );
        });
        expect(centerDifference).toBeLessThan(1);
    }
});

test("explores a sample and inspects an untimed failure", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Explore the demo" }).click();
    const demo = page.locator("#demo");
    await demo
        .getByRole("button", { name: /failing, latency unavailable/ })
        .click();
    await expect(demo.locator(".plot-reading")).toContainText(
        "No HTTP response",
    );
    await demo.getByRole("button", { name: /Catalog API/ }).click();
    await expect(demo.locator(".plot-reading")).toContainText("HTTP 200");
    await expect(demo.locator(".signal-stats")).toContainText("35.5 ms");
});

test("fades the landing and sign-in backgrounds while respecting the account theme", async ({
    page,
}) => {
    await page.addInitScript(() =>
        localStorage.setItem("monitor-theme", "light"),
    );
    await page.goto("/");
    const landing = page.locator(".marketing-site");
    await expect(landing).toHaveCSS("background-color", "rgb(25, 27, 28)");
    await expect(landing).toHaveCSS(
        "background-image",
        /linear-gradient\(.*rgb\(25, 27, 28\).*rgb\(44, 47, 48\)/,
    );
    await expect(
        page.getByRole("region", { name: "Sample monitoring workspace" }),
    ).toContainText("Checkout API");

    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(
        page.getByRole("heading", { name: "Welcome back" }),
    ).toBeVisible();
    await expect(page.locator(".auth-deck")).toHaveCSS(
        "background-color",
        "rgb(255, 255, 255)",
    );
    const auth = page.locator(".auth-layout");
    await expect(auth).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(auth).toHaveCSS(
        "background-image",
        /linear-gradient\(.*rgb\(239, 246, 245\)/,
    );
    await page.getByLabel("Color theme").selectOption("dark");
    await expect(page.locator(".auth-deck")).toHaveCSS(
        "background-color",
        "rgb(21, 22, 23)",
    );
    await expect(auth).toHaveCSS("background-color", "rgb(25, 27, 28)");
    await expect(auth).toHaveCSS(
        "background-image",
        /linear-gradient\(.*rgb\(34, 37, 38\).*rgb\(44, 47, 48\)/,
    );
    await expect(page.getByRole("button", { name: "Log in" })).toHaveCSS(
        "color",
        "rgb(19, 22, 23)",
    );
    await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
});
