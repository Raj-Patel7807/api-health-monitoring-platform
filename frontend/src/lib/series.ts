export type Point = { x: number; y: number };

/** Largest Triangle Three Buckets keeps local extremes and the first/last observations. */
export function downsample(points: Point[], limit: number): Point[] {
    if (points.length <= limit || limit < 3) return points;
    const width = (points.length - 2) / (limit - 2);
    const sampled = [points[0]];
    let index = 0;
    for (let i = 0; i < limit - 2; i++) {
        const start = Math.floor((i + 1) * width) + 1;
        const end = Math.min(points.length, Math.floor((i + 2) * width) + 1);
        const average = points.slice(start, end);
        const sum = average.reduce(
            (value, point) => ({ x: value.x + point.x, y: value.y + point.y }),
            { x: 0, y: 0 },
        );
        const mean = { x: sum.x / average.length, y: sum.y / average.length };
        const anchor = points[index];
        let largest = -1;
        const from = Math.floor(i * width) + 1;
        for (let j = from; j < start; j++) {
            const candidate = points[j];
            const size = Math.abs(
                (anchor.x - mean.x) * (candidate.y - anchor.y) -
                    (anchor.x - candidate.x) * (mean.y - anchor.y),
            );
            if (size > largest) {
                largest = size;
                index = j;
            }
        }
        sampled.push(points[index]);
    }
    sampled.push(points[points.length - 1]);
    return sampled;
}
