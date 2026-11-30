import { afterEach, expect, it, vi } from "vitest";
import { listMembers } from "./membersApi";
import { listChannels } from "./channelsApi";

afterEach(() => vi.unstubAllGlobals());
for (const [resource, list] of [
    ["members", listMembers],
    ["channels", listChannels],
] as const) {
    it.each(["platform", "legacy"])(
        "maps %s field errors for " + resource,
        async (shape) => {
            const details = [
                {
                    loc: ["body", "name"],
                    msg: "Value error, Name is required.",
                },
                { loc: ["body", "name"], msg: "Duplicate reason" },
                null,
            ];
            const data =
                shape === "platform"
                    ? {
                          error: {
                              code: "VALIDATION_ERROR",
                              message: "Request data is invalid.",
                              details,
                          },
                      }
                    : { detail: details };
            vi.stubGlobal(
                "fetch",
                vi.fn(async () =>
                    Response.json(data, {
                        status: 422,
                        headers: { "X-Request-ID": "request-123" },
                    }),
                ),
            );
            await expect(list()).rejects.toMatchObject({
                status: 422,
                requestId: "request-123",
                code: shape === "platform" ? "VALIDATION_ERROR" : null,
                fieldErrors: { name: "Name is required." },
            });
        },
    );
    it.each([403, 404, 500])(
        "shows a usable fallback on a %i response for " + resource,
        async (status) => {
            vi.stubGlobal(
                "fetch",
                vi.fn(async () => new Response("Upstream error", { status })),
            );
            await expect(list()).rejects.toMatchObject({
                status,
                message: expect.stringMatching(
                    /permission|not found|try again/i,
                ),
            });
        },
    );
    it("reports connectivity failures for " + resource, async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockRejectedValue(new TypeError("network")),
        );
        await expect(list()).rejects.toMatchObject({
            status: 0,
            message: expect.stringMatching(/connection/),
        });
    });
}
