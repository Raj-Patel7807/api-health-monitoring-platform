import { render, screen, fireEvent, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProductDemo } from "./ProductDemo";
import {
    drawConstellation,
    defaultOrientation,
    sceneWidth,
    sceneHeight,
} from "./constellationScene";
import type { DashboardMonitorRow } from "../../lib/dashboard";

it("keeps selectable monitor points in depth order through rotation and filtering", () => {
    const ctx = {
        clearRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        setLineDash: vi.fn(),
        closePath: vi.fn(),
        rect: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const rows: DashboardMonitorRow[] = (
        ["healthy", "failing", "unknown", "healthy"] as const
    ).map((health, i) => ({
        id: String(i),
        name: "Endpoint " + i,
        url: "https://example.test",
        health,
        paused: i === 3,
        lastCheckedAt: null,
        lastResponseTimeMs: null,
        openIncidentId: null,
    }));
    const all = drawConstellation(ctx, rows, defaultOrientation, "0", false);
    expect(all).toHaveLength(4);
    expect(all.map((p) => p.depth)).toEqual(
        all.map((p) => p.depth).sort((a, b) => a - b),
    );
    for (const point of all) {
        expect(point.x).toBeGreaterThan(0);
        expect(point.x).toBeLessThan(sceneWidth);
        expect(point.y).toBeGreaterThan(0);
        expect(point.y).toBeLessThan(sceneHeight);
    }
    expect(ctx.rect).toHaveBeenCalledTimes(1);
    const rotated = drawConstellation(
        ctx,
        rows,
        { yaw: 1, pitch: 0 },
        "1",
        true,
    );
    expect(rotated.map((p) => p.monitor.id)).toEqual(["1"]);
    expect(rotated[0].x).not.toEqual(all.find((p) => p.monitor.id === "1")!.x);
    expect(ctx.globalAlpha).toBe(1);
});

it("switches the sample monitor and reads its previous and next checks", () => {
    render(<ProductDemo />);
    const endpoints = within(
        screen.getByRole("group", { name: "Sample endpoints" }),
    ).getAllByRole("button");
    fireEvent.click(endpoints[1]);
    expect(endpoints[1]).toHaveAttribute("aria-pressed", "true");
    const next = screen.getByRole("button", { name: "Next check" });
    const previous = screen.getByRole("button", { name: "Previous check" });
    expect(next).toBeDisabled();
    fireEvent.click(previous);
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(next).toBeDisabled();
});
