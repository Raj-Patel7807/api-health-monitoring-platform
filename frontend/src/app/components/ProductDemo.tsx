import { useState } from "react";
import { CheckPlot, type PlotCheck } from "./CheckPlot";

import { sampleEndpoints } from "../sampleEndpoints";

export function ProductDemo() {
    const [index, setIndex] = useState(0);
    const sample = sampleEndpoints[index];
    const checks: PlotCheck[] = sample.latencies.map((ms, i) => ({
        id: sample.path + i,
        checked_at: new Date(Date.UTC(2026, 0, 15, 12, i)).toISOString(),
        response_time_ms: ms,
        status: sample.failed.includes(i) ? "failing" : "healthy",
        http_status_code:
            ms === null ? null : sample.failed.includes(i) ? 503 : 200,
    }));
    return (
        <div className="demo-console">
            <header>
                <span className="console-light" aria-hidden="true" />
                <strong>Monitor explorer</strong>
                <small>Sample workspace</small>
            </header>
            <div className="demo-body">
                <div
                    className="demo-sources"
                    role="group"
                    aria-label="Sample endpoints"
                >
                    {sampleEndpoints.map((m, i) => (
                        <button
                            key={m.name}
                            type="button"
                            onClick={() => setIndex(i)}
                            aria-pressed={i === index}
                        >
                            <span>{m.name}</span>
                            <code>GET {m.path}</code>
                        </button>
                    ))}
                </div>
                <div className="demo-chart">
                    <h3>{sample.name}</h3>
                    <CheckPlot key={sample.name} checks={checks} />
                </div>
            </div>
        </div>
    );
}
