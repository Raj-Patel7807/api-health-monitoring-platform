import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
    plugins: [react()],
    test: {
        environment: "jsdom",
        globals: true,
        maxWorkers: 2,
        testTimeout: 15000,
        exclude: ["e2e/**", "node_modules/**", "coverage/**"],
        setupFiles: ["./src/test/setup.ts"],
        coverage: {
            include: ["src/**/*.{ts,tsx}"],
            reportsDirectory: "./coverage/unit",
            provider: "v8",
            thresholds: { lines: 80 },
            reporter: ["text", "json-summary", "html"],
            exclude: [
                "e2e/**",
                "node_modules/**",
                "**/*.test.*",
                "**/*.d.ts",
                "**/*.css",
                "src/mocks/**",
                "src/test/**",
                "dist/**",
            ],
        },
    },
});
