export const sampleEndpoints = [
    {
        name: "Checkout API",
        path: "/checkout",
        latencies: [85, 92, 88, 105, 124, 171, 265, null, 244, 131, 101, 96],
        failed: [6, 7, 8],
    },
    {
        name: "Catalog API",
        path: "/catalog",
        latencies: [34, 37, 33, 38, 41, 35, 32, 37, 36, 34, 38, 35],
        failed: [],
    },
    {
        name: "Identity API",
        path: "/session",
        latencies: [68, 72, 79, 74, 69, 81, 78, 104, 127, 160, 202, 238],
        failed: [],
    },
];
