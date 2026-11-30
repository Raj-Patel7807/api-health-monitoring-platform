import { Link } from "react-router-dom";

const features = [
    {
        name: "Scheduled checks",
        heading: "Set the baseline.",
        text: "Define a request, choose its interval, and specify the HTTP response your service should return.",
    },
    {
        name: "Incident detection",
        heading: "Catch the break.",
        text: "Consecutive failures open an incident. Recovery checks show when the endpoint is healthy again.",
    },
    {
        name: "Alert delivery",
        heading: "Follow the alert.",
        text: "See where a notification went, how many attempts it took, and whether the delivery succeeded.",
    },
];

export function FeatureSequence() {
    return (
        <section id="features" className="landing-section features">
            <div className="landing-heading" data-reveal>
                <p className="overline">Monitoring features</p>
                <h2>Before, during, and after an outage.</h2>
            </div>
            <div className="feature-flow">
                {features.map((f, i) => (
                    <article key={f.name} data-reveal>
                        <div
                            className={"signal-illustration illustration-" + i}
                            aria-hidden="true"
                        >
                            {i === 0 ? (
                                <>
                                    <span>GET</span>
                                    <code>/health</code>
                                    <i />
                                    <b>200</b>
                                </>
                            ) : i === 1 ? (
                                <>
                                    <div className="check-run">
                                        {[0, 0, 0, 1, 1, 1, 0, 0].map(
                                            (v, n) => (
                                                <i key={n} data-failure={v} />
                                            ),
                                        )}
                                    </div>
                                    <span>Threshold crossed</span>
                                </>
                            ) : (
                                <>
                                    <span>Incident</span>
                                    <i />
                                    <b>Team channel</b>
                                </>
                            )}
                        </div>
                        <p className="overline">{f.name}</p>
                        <h3>{f.heading}</h3>
                        <p>{f.text}</p>
                    </article>
                ))}
            </div>
        </section>
    );
}

const capabilities = [
    [
        "Check configuration",
        "Choose the HTTP method, expected status, timeout, and schedule for each endpoint. Pause a monitor while keeping its history.",
    ],
    [
        "Evidence and history",
        "Filter recorded results by time range and status. Inspect response times, HTTP codes, and error details for individual checks.",
    ],
    [
        "Notifications",
        "Send incident alerts through configured channels and inspect pending, sent, or failed deliveries.",
    ],
    [
        "Team access",
        "Admins manage the team. Operators configure monitoring, while read-only members can investigate health and incidents.",
    ],
];
export function Capabilities() {
    return (
        <section id="capabilities" className="landing-section capabilities">
            <div className="landing-heading" data-reveal>
                <p className="overline">Capabilities</p>
                <h2>Inside the workspace.</h2>
                <Link to="/signup" className="action action-primary">
                    Create a workspace <span aria-hidden="true">↗</span>
                </Link>
            </div>
            <div className="cap-list" data-reveal>
                {capabilities.map(([title, body]) => (
                    <details key={title}>
                        <summary>
                            {title}
                            <span aria-hidden="true">+</span>
                        </summary>
                        <p>{body}</p>
                    </details>
                ))}
            </div>
        </section>
    );
}
