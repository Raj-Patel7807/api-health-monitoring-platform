import { expect, it } from "vitest";
import { latencyStats } from "./latency";
it("keeps zero latency, excludes missing observations and uses nearest-rank p95", () => {
    expect(latencyStats([null, 0, 100, 10, 20])).toEqual({
        count: 4,
        median: 15,
        p95: 100,
        peak: 100,
    });
    expect(latencyStats([null])).toEqual({
        count: 0,
        median: null,
        p95: null,
        peak: null,
    });
});
