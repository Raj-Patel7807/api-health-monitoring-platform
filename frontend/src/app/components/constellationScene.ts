import type { DashboardMonitorRow } from "../../lib/dashboard";

type Vector = [x: number, y: number, z: number];
type ProjectedPoint = { x: number; y: number; depth: number };
export type ConstellationNode = ProjectedPoint & {
    monitor: DashboardMonitorRow;
};

export const sceneWidth = 520;
export const sceneHeight = 216;
export const defaultOrientation = { yaw: -0.36, pitch: -0.28 };
export const statusColors = {
    healthy: "#72e7df",
    failing: "#ff9697",
    unknown: "#f5c47a",
    paused: "#b6c2c2",
};

export function monitorStatus(monitor: DashboardMonitorRow) {
    return monitor.paused ? "paused" : monitor.health;
}

const goldenAngle = Math.PI * (3 - Math.sqrt(5));

function circle(at: (angle: number) => Vector) {
    return Array.from({ length: 41 }, (_, i) => at((i * Math.PI) / 20));
}

const grid = [
    ...[-0.56, 0, 0.56].map((y) => {
        const r = Math.sqrt(1 - y * y);
        return circle((angle) => [r * Math.cos(angle), y, r * Math.sin(angle)]);
    }),
    ...[0, Math.PI / 3, (2 * Math.PI) / 3].map((longitude) =>
        circle((angle) => [
            Math.cos(longitude) * Math.cos(angle),
            Math.sin(angle),
            Math.sin(longitude) * Math.cos(angle),
        ]),
    ),
];

export function drawConstellation(
    ctx: CanvasRenderingContext2D,
    monitors: DashboardMonitorRow[],
    orientation: typeof defaultOrientation,
    selectedId: string | undefined,
    failingOnly: boolean,
): ConstellationNode[] {
    const sinYaw = Math.sin(orientation.yaw);
    const cosYaw = Math.cos(orientation.yaw);
    const sinPitch = Math.sin(orientation.pitch);
    const cosPitch = Math.cos(orientation.pitch);
    function project([x, y, z]: Vector): ProjectedPoint {
        const across = x * cosYaw - z * sinYaw;
        const forward = x * sinYaw + z * cosYaw;
        const up = y * cosPitch - forward * sinPitch;
        const depth = y * sinPitch + forward * cosPitch;
        const perspective = 3.8 / (3.8 - depth);
        return {
            x: sceneWidth / 2 + across * 113 * perspective,
            y: sceneHeight / 2 - up * 82 * perspective,
            depth,
        };
    }

    const nodes = monitors
        .map((monitor, i) => {
            const y = 1 - (2 * (i + 0.5)) / monitors.length;
            const r = Math.sqrt(1 - y * y);
            const angle = i * goldenAngle + 0.8;
            return {
                ...project([r * Math.cos(angle), y, r * Math.sin(angle)]),
                monitor,
            };
        })
        .filter(
            ({ monitor }) =>
                !failingOnly || monitorStatus(monitor) === "failing",
        )
        .sort((a, b) => a.depth - b.depth);

    ctx.clearRect(0, 0, sceneWidth, sceneHeight);
    const rings = grid.map((ring) => ring.map(project));
    for (const isFront of [false, true]) {
        ctx.beginPath();
        for (const ring of rings) {
            for (let i = 1; i < ring.length; i++) {
                const from = ring[i - 1];
                const to = ring[i];
                if (from.depth + to.depth >= 0 !== isFront) continue;
                ctx.moveTo(from.x, from.y);
                ctx.lineTo(to.x, to.y);
            }
        }
        ctx.lineWidth = 1;
        ctx.strokeStyle = isFront ? "#c8e8e94a" : "#c8e8e920";
        ctx.stroke();
    }

    const selected = nodes.find(({ monitor }) => monitor.id === selectedId);
    if (selected) {
        ctx.beginPath();
        ctx.moveTo(sceneWidth / 2, sceneHeight / 2);
        ctx.lineTo(selected.x, selected.y);
        ctx.strokeStyle = "#ebffff72";
        ctx.setLineDash([3, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    for (const point of nodes) {
        const active = point === selected;
        const status = monitorStatus(point.monitor);
        const color = statusColors[status];
        const size = active ? 7 : 5 + point.depth * 1.6;
        ctx.globalAlpha = active ? 1 : 0.7 + point.depth * 0.22;
        ctx.beginPath();
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        if (status === "failing") {
            ctx.moveTo(point.x, point.y - size);
            ctx.lineTo(point.x + size, point.y);
            ctx.lineTo(point.x, point.y + size);
            ctx.lineTo(point.x - size, point.y);
            ctx.closePath();
        } else if (status === "paused") {
            ctx.rect(point.x - size, point.y - 2, size * 2, 4);
        } else {
            ctx.arc(point.x, point.y, size, 0, Math.PI * 2);
        }
        if (status === "unknown") ctx.stroke();
        else ctx.fill();
        if (active) {
            ctx.beginPath();
            ctx.arc(point.x, point.y, size + 5, 0, 2 * Math.PI);
            ctx.strokeStyle = "#ffffffd9";
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 1;
    return nodes;
}
