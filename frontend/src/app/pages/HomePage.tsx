import { LazyDemo } from "../components/LazyDemo";
import { HeroPreview } from "../components/HeroPreview";
import { NetworkTrace } from "../components/NetworkTrace";
import { useLandingMotion } from "../hooks/useLandingMotion";
import { FeatureSequence, Capabilities } from "../components/LandingSections";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Brand, PublicHeader } from "../components/Identity";
import { HealthStatus } from "../components/HealthStatus";

const steps = [
    {
        title: "Endpoint Monitoring",
        line: "Define a healthy response.",
        description:
            "Choose the request method, expected HTTP status, and check interval for each endpoint.",
        term: "Check configuration",
        fields: [
            ["Method", "GET"],
            ["Expected status", "200 OK"],
            ["Check interval", "60 seconds"],
        ],
    },
    {
        title: "Results & Incidents",
        line: "Trace a failure to the check.",
        description:
            "Inspect timestamps, response codes, and latency. Follow a threshold breach through to recovery.",
        term: "Incident lifecycle",
        fields: [
            ["Trigger", "Failure threshold reached"],
            ["Evidence", "Recorded check results"],
            ["Resolution", "Recovery threshold reached"],
        ],
    },
    {
        title: "Alerts & Team Roles",
        line: "Bring the right people in.",
        description:
            "Route incident notifications to your team and inspect delivery outcomes alongside the incident.",
        term: "Notification flow",
        fields: [
            ["Event", "Incident opened or resolved"],
            ["Destination", "Configured team channel"],
            ["Receipt", "Delivery status and attempts"],
        ],
    },
];

export function HomePage() {
    const landing = useLandingMotion();
    const [active, setActive] = useState(0);
    const step = steps[active];
    return (
        <div className="public-site marketing-site">
            <PublicHeader />
            <main ref={landing}>
                <section className="landing-hero" aria-labelledby="home-title">
                    <svg
                        className="hero-network hero-network--start"
                        viewBox="0 0 310 224"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                    >
                        <NetworkTrace
                            path="M15 147H62Q75 147 75 134V100Q75 87 88 87H148Q162 87 162 73V46H206"
                            waypoints={[
                                [15, 147],
                                [75, 110],
                                [206, 46],
                            ]}
                        />
                        <NetworkTrace
                            path="M75 110H121Q133 110 133 122V168Q133 180 145 180H236"
                            waypoints={[[236, 180]]}
                            delay={0.45}
                        />
                    </svg>
                    <svg
                        className="hero-network hero-network--end"
                        viewBox="0 0 310 224"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                    >
                        <NetworkTrace
                            path="M292 61H245Q232 61 232 74V115Q232 128 219 128H165Q152 128 152 141V173H91"
                            waypoints={[
                                [292, 61],
                                [232, 97],
                                [91, 173],
                            ]}
                            delay={0.2}
                        />
                        <NetworkTrace
                            path="M232 97H197Q185 97 185 85V66Q185 54 173 54H127"
                            waypoints={[[127, 54]]}
                            delay={0.55}
                        />
                    </svg>
                    <div className="hero-copy">
                        <h1 id="home-title">
                            Know when your
                            <br />
                            APIs need you.
                        </h1>
                        <p className="hero-description">
                            Monitor your endpoints, spot slow responses, and
                            know when your team needs to act.
                        </p>
                        <div className="landing-actions">
                            <Link
                                to="/signup"
                                className="action action-primary"
                            >
                                Start monitoring{" "}
                                <span aria-hidden="true">↗</span>
                            </Link>
                            <a href="#demo" className="action action-outline">
                                Explore the demo{" "}
                                <span aria-hidden="true">↓</span>
                            </a>
                        </div>
                    </div>
                    <HeroPreview />
                </section>
                <FeatureSequence />
                <section id="workflow" className="workflow">
                    <div className="workflow-heading" data-reveal>
                        <div>
                            <p className="overline">
                                <span className="line-mark" />
                                HOW IT WORKS
                            </p>
                            <h2>From check to recovery.</h2>
                        </div>
                        <p>
                            Set a check, review the evidence, and follow the
                            incident through recovery.
                        </p>
                    </div>
                    <div className="workflow-grid" data-reveal>
                        <div className="step-list">
                            {steps.map((s, i) => (
                                <button
                                    key={s.title}
                                    type="button"
                                    aria-pressed={active === i}
                                    aria-controls="workflow-detail"
                                    onClick={() => setActive(i)}
                                >
                                    <span className="step-number">
                                        0{i + 1}
                                    </span>
                                    {s.title}
                                    <span
                                        aria-hidden="true"
                                        className="step-arrow"
                                    >
                                        ↗
                                    </span>
                                </button>
                            ))}
                        </div>
                        <article
                            id="workflow-detail"
                            className="workflow-detail"
                            aria-live="polite"
                        >
                            <p className="overline">{step.term}</p>
                            <h3>{step.line}</h3>
                            <p>{step.description}</p>
                            <dl>
                                {step.fields.map(([label, value]) => (
                                    <div key={label}>
                                        <dt>{label}</dt>
                                        <dd>{value}</dd>
                                    </div>
                                ))}
                            </dl>
                        </article>
                    </div>
                </section>
                <LazyDemo />
                <Capabilities />
            </main>
            <footer className="product-footer">
                <Brand />
                <HealthStatus />
            </footer>
        </div>
    );
}
