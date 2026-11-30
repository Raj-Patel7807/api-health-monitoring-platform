import { formatLatency, latencyStats } from "../../lib/latency";
import { sampleEndpoints } from "../sampleEndpoints";
import { NetworkTrace } from "./NetworkTrace";

const [checkout, catalog] = sampleEndpoints;
const stats = latencyStats(checkout.latencies);

export function HeroPreview() {
    return (
        <div className="hero-stage">
            <div className="hero-wiring" aria-hidden="true">
                <svg viewBox="0 0 1100 300" preserveAspectRatio="none">
                    <NetworkTrace
                        path="M116 70H140Q157 70 157 87V106Q157 123 174 123H260"
                        delay={0.35}
                    />
                    <NetworkTrace
                        path="M110 224H170Q187 224 187 207V190Q187 173 204 173H260"
                        delay={0.55}
                    />
                    <NetworkTrace
                        path="M840 154H925Q942 154 942 137V114Q942 97 959 97H1000"
                        delay={0.25}
                    />
                </svg>
                <div className="wire-node wire-checkout">
                    <span>Endpoint</span>
                    <code>GET {checkout.path}</code>
                </div>
                <div className="wire-node wire-catalog">
                    <span>Endpoint</span>
                    <code>GET {catalog.path}</code>
                </div>
                <div className="wire-node wire-incident">
                    <span>Incident</span>
                    <code>HTTP 503</code>
                </div>
            </div>
            <section
                className="hero-preview"
                aria-label="Sample monitoring workspace"
            >
                <header className="preview-top">
                    <div className="preview-brand">
                        <span className="preview-mark" aria-hidden="true" />
                        Monitor overview
                    </div>
                    <span className="preview-sample">Sample workspace</span>
                </header>
                <div className="preview-content">
                    <div className="preview-endpoint">
                        <div>
                            <h2>{checkout.name}</h2>
                            <code>GET {checkout.path}</code>
                        </div>
                        <a
                            href="#demo"
                            className="preview-link"
                            aria-label="Open the sample workspace"
                        >
                            Inspect sample <span aria-hidden="true">↗</span>
                        </a>
                    </div>
                    <div className="preview-analysis">
                        <dl>
                            <div>
                                <dt>Median latency</dt>
                                <dd>{formatLatency(stats.median)}</dd>
                            </div>
                            <div>
                                <dt>Passed checks</dt>
                                <dd>
                                    {checkout.latencies.length -
                                        checkout.failed.length}
                                    <small>
                                        {" "}
                                        / {checkout.latencies.length}
                                    </small>
                                </dd>
                            </div>
                        </dl>
                        <div className="preview-chart" aria-hidden="true">
                            <div className="preview-columns">
                                {checkout.latencies.map((value, index) => (
                                    <span
                                        key={index}
                                        data-failed={checkout.failed.includes(
                                            index,
                                        )}
                                        data-untimed={value === null}
                                        style={{
                                            height:
                                                value === null
                                                    ? "9%"
                                                    : `${Math.max(10, (value / (stats.peak ?? 1)) * 100)}%`,
                                        }}
                                    />
                                ))}
                            </div>
                            <div className="preview-axis">
                                <span>Earlier checks</span>
                                <span>Most recent</span>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    );
}
