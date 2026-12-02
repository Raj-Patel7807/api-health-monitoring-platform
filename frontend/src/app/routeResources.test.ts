import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { warmRoute } from "./routeResources";

afterEach(() => vi.unstubAllGlobals());
it("prefetches the correct monitor page and detail under the active session", async () => {
    const fetch = vi.fn(async () =>
        Response.json({ items: [], total: 0, id: "item" }),
    );
    vi.stubGlobal("fetch", fetch);
    const client = new QueryClient();
    const run = (path: string) =>
        warmRoute(
            new URL(path, "https://example.test"),
            client,
            "current",
            () => "current",
        );
    await run("/monitors?page=4");
    expect(client.getQueryData(["monitors", { page: 4 }])).toMatchObject({
        total: 0,
    });
    expect(String(fetch.mock.calls.flat()[0])).toContain("page=4");
    await run("/monitors/item");
    expect(client.getQueryData(["monitor", "item"])).toMatchObject({
        id: "item",
    });
    client.clear();
});
it("does not load protected data for a guest or a session that changed during navigation", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const client = new QueryClient();
    for (const path of ["/dashboard", "/monitors", "/monitors/item"]) {
        const url = new URL(path, "https://example.test");
        await warmRoute(url, client, null, () => null);
        await warmRoute(url, client, "previous", () => "next");
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(client.getQueryCache().getAll()).toHaveLength(0);
});
