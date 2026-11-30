import { describe, expect, it } from "vitest";
import { historyWindow, previousWindow, windowError } from "./historyWindow";
import { downsample } from "./series";

describe("analytics date windows", () => {
    it("uses exact preset durations across calendar boundaries", () => {
        const now = Date.parse("2026-11-29T12:00:00Z");
        expect(historyWindow("15m", "", "", now)).toEqual({
            from: now - 900_000,
            to: now,
        });
        expect(historyWindow("30d", "", "", now)).toEqual({
            from: now - 30 * 86_400_000,
            to: now,
        });
    });
    it("compares a prior equal-duration window without counting a boundary check twice", () => {
        expect(previousWindow({ from: 5001, to: 10001 })).toEqual({
            from: 0,
            to: 5000,
        });
        expect(windowError("2026-11-29T10:00", "2026-11-28T10:00")).toMatch(
            /end time after/,
        );
        expect(windowError("2026-10-01T10:00", "2026-12-01T10:00")).toMatch(
            /31 days/,
        );
    });
});

it("downsamples a dense latency trace while preserving its endpoints and a spike", () => {
    const points = Array.from({ length: 300 }, (_, x) => ({
        x,
        y: x === 140 ? 900 : 60,
    }));
    const sampled = downsample(points, 80);
    expect(sampled).toHaveLength(80);
    expect(sampled[0]).toEqual(points[0]);
    expect(sampled.at(-1)).toEqual(points.at(-1));
    expect(sampled).toContainEqual(points[140]);
});
