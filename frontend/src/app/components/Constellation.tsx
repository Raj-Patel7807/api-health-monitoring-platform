import {
    memo,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type PointerEvent,
} from "react";
import { Link } from "react-router-dom";
import type { DashboardMonitorRow } from "../../lib/dashboard";
import { formatLatency } from "../../lib/latency";
import {
    defaultOrientation,
    drawConstellation,
    monitorStatus,
    sceneHeight,
    sceneWidth,
    type ConstellationNode,
} from "./constellationScene";

const statusLabels = {
    healthy: "Healthy",
    failing: "Failing",
    unknown: "Unknown",
    paused: "Paused",
};

const checkTime = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
});

export const Constellation = memo(function Constellation({
    rows,
}: {
    rows: DashboardMonitorRow[];
}) {
    const monitors = useMemo(
        () => [...rows].sort((a, b) => a.id.localeCompare(b.id)),
        [rows],
    );
    const failing = useMemo(
        () =>
            monitors.filter((monitor) => monitorStatus(monitor) === "failing"),
        [monitors],
    );
    const [failingOnly, setFailingOnly] = useState(false);
    const [choice, setChoice] = useState("");
    const visible = failingOnly ? failing : monitors;
    const selected =
        visible.find((monitor) => monitor.id === choice) ??
        failing[0] ??
        visible[0];
    const selectedId = selected?.id;
    const canvas = useRef<HTMLCanvasElement>(null);
    const orientation = useRef({ ...defaultOrientation });
    const frame = useRef(0);
    const nodes = useRef<ConstellationNode[]>([]);
    const drag = useRef<{
        id: number;
        x: number;
        y: number;
        moved: boolean;
    } | null>(null);

    const draw = useCallback(() => {
        const node = canvas.current;
        const ctx = node?.getContext("2d");
        if (!node || !ctx) return;
        ctx.setTransform(
            node.width / sceneWidth,
            0,
            0,
            node.height / sceneHeight,
            0,
            0,
        );
        nodes.current = drawConstellation(
            ctx,
            monitors,
            orientation.current,
            selectedId,
            failingOnly,
        );
    }, [monitors, selectedId, failingOnly]);

    useEffect(() => {
        draw();
        return () => {
            cancelAnimationFrame(frame.current);
            frame.current = 0;
        };
    }, [draw]);

    function redraw() {
        if (frame.current) return;
        frame.current = requestAnimationFrame(() => {
            frame.current = 0;
            draw();
        });
    }

    function rotate(change: number) {
        orientation.current.yaw += change;
        redraw();
    }

    function move(event: PointerEvent<HTMLCanvasElement>) {
        const pointer = drag.current;
        if (!pointer || pointer.id !== event.pointerId) return;
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        if (!pointer.moved && Math.hypot(dx, dy) < 5) return;
        orientation.current.yaw += dx * 0.012;
        orientation.current.pitch = Math.max(
            -1.35,
            Math.min(1.35, orientation.current.pitch + dy * 0.011),
        );
        drag.current = {
            id: pointer.id,
            x: event.clientX,
            y: event.clientY,
            moved: true,
        };
        redraw();
    }

    function choosePoint(event: PointerEvent<HTMLCanvasElement>) {
        const pointer = drag.current;
        if (pointer?.id !== event.pointerId) return;
        drag.current = null;
        if (pointer.moved) return;

        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        let nearest: ConstellationNode | undefined;
        let closest = event.pointerType === "touch" ? 22 : 15;
        for (const point of nodes.current) {
            const distance = Math.hypot(
                (point.x * rect.width) / sceneWidth - x,
                (point.y * rect.height) / sceneHeight - y,
            );
            if (distance <= closest) {
                closest = distance;
                nearest = point;
            }
        }
        if (nearest) setChoice(nearest.monitor.id);
    }

    if (!rows.length) return null;
    const checkedAt = selected?.lastCheckedAt;
    const stamped = checkedAt && Number.isFinite(Date.parse(checkedAt));
    const status = selected ? monitorStatus(selected) : null;
    return (
        <section
            className="constellation"
            aria-labelledby="constellation-heading"
        >
            <header>
                <div>
                    <h2 id="constellation-heading">API constellation</h2>
                    <p>
                        {rows.length}{" "}
                        {rows.length === 1 ? "endpoint" : "endpoints"}
                    </p>
                </div>
                <div
                    className="constellation-rotate"
                    role="group"
                    aria-label="Constellation view"
                >
                    <button
                        type="button"
                        aria-label="Rotate constellation left"
                        onClick={() => rotate(-0.44)}
                    >
                        ↶
                    </button>
                    <button
                        type="button"
                        aria-label="Rotate constellation right"
                        onClick={() => rotate(0.44)}
                    >
                        ↷
                    </button>
                    <button
                        type="button"
                        aria-label="Reset constellation view"
                        onClick={() => {
                            orientation.current = { ...defaultOrientation };
                            redraw();
                        }}
                    >
                        <svg
                            width="15"
                            height="15"
                            viewBox="0 0 18 18"
                            fill="none"
                            aria-hidden="true"
                        >
                            <circle
                                cx="9"
                                cy="9"
                                r="4"
                                stroke="currentColor"
                                strokeWidth="1.4"
                            />
                            <path
                                d="M9 1.5v3m0 9v3M1.5 9h3m9 0h3"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinecap="round"
                            />
                        </svg>
                    </button>
                </div>
            </header>

            <div className="constellation-plot">
                <canvas
                    width={sceneWidth * 2}
                    height={sceneHeight * 2}
                    ref={canvas}
                    aria-hidden="true"
                    onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        drag.current = {
                            id: event.pointerId,
                            x: event.clientX,
                            y: event.clientY,
                            moved: false,
                        };
                    }}
                    onPointerMove={move}
                    onPointerUp={choosePoint}
                    onLostPointerCapture={() => {
                        drag.current = null;
                    }}
                />
            </div>

            <div className="constellation-tools">
                <div
                    role="group"
                    aria-label="Filter endpoints in constellation"
                    className="constellation-filters"
                >
                    <button
                        type="button"
                        aria-pressed={!failingOnly}
                        onClick={() => setFailingOnly(false)}
                    >
                        All <span>{monitors.length}</span>
                    </button>
                    <button
                        type="button"
                        aria-pressed={failingOnly}
                        onClick={() => setFailingOnly(true)}
                    >
                        Failing <span>{failing.length}</span>
                    </button>
                </div>
                <p>Drag to rotate · Select a node</p>
            </div>

            {selected && status ? (
                <>
                    <div className="constellation-readout">
                        <select
                            className="constellation-endpoint"
                            aria-label="Endpoint in constellation"
                            value={selected.id}
                            onChange={(event) => setChoice(event.target.value)}
                        >
                            {visible.map((monitor) => (
                                <option key={monitor.id} value={monitor.id}>
                                    {monitor.name} ·{" "}
                                    {statusLabels[monitorStatus(monitor)]}
                                </option>
                            ))}
                        </select>
                        <Link
                            className="constellation-inspect"
                            to={`/monitors/${selected.id}`}
                            state={{ source: "dashboard" }}
                            aria-label={`Open ${selected.name} from constellation`}
                        >
                            Inspect <span aria-hidden="true">↗</span>
                        </Link>
                    </div>
                    <dl className="constellation-check" aria-live="polite">
                        <div>
                            <dt>Status</dt>
                            <dd data-health={status}>{statusLabels[status]}</dd>
                        </div>
                        <div>
                            <dt>Latest latency</dt>
                            <dd className="constellation-number">
                                {formatLatency(selected.lastResponseTimeMs)}
                            </dd>
                        </div>
                        <div>
                            <dt>Last checked</dt>
                            <dd>
                                {stamped ? (
                                    <time
                                        dateTime={checkedAt}
                                        title={new Date(
                                            checkedAt,
                                        ).toLocaleString()}
                                    >
                                        {checkTime.format(new Date(checkedAt))}
                                    </time>
                                ) : (
                                    "No check yet"
                                )}
                            </dd>
                        </div>
                    </dl>
                    {selected.openIncidentId && (
                        <Link
                            className="constellation-incident"
                            to={`/incidents/${selected.openIncidentId}`}
                            state={{ source: "dashboard" }}
                            aria-label={`Open incident for ${selected.name} from constellation`}
                        >
                            Open incident <span aria-hidden="true">↗</span>
                        </Link>
                    )}
                </>
            ) : (
                <p className="constellation-empty" role="status">
                    No failing endpoints.
                </p>
            )}
        </section>
    );
});
