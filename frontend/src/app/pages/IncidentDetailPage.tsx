import { ErrorNotice, LoadingRows } from "../components/PageFeedback";
import { EvidenceBackLink } from "../components/EvidenceBackLink";
import { getMonitor } from "../../lib/monitorsApi";
import { useEffect } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
    CHANNEL_TYPE_ICONS,
    CHANNEL_TYPE_LABELS,
    formatDateTime,
    formatDuration,
    formatIncidentDuration,
    type AlertDelivery,
    type AlertDeliveryListResponse,
    type IncidentDetail,
} from "../../lib/incidents";
import {
    getIncident,
    getIncidentDeliveries,
    ApiError,
} from "../../lib/incidentsApi";
import {
    fetchIncidentAIAnalysis,
    triggerIncidentAIAnalysis,
} from "../../lib/aiApi";
import "./monitors.css";
import "./MonitorDetailPage.css";
import "./incidents.css";

export function IncidentDetailPage() {
    const listSearch = useLocation().state?.listSearch;
    const listUrl =
        "/incidents" +
        (typeof listSearch === "string" && listSearch ? "?" + listSearch : "");
    const { incidentId } = useParams<{ incidentId: string }>();
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    // Query incident details
    const {
        data: incident,
        isLoading: incidentLoading,
        isError: isIncidentError,
        error: incidentError,
        refetch: refetchIncident,
    } = useQuery({
        queryKey: ["incident", incidentId],
        queryFn: () => getIncident(incidentId!),
        enabled: Boolean(incidentId),
        refetchInterval: (query) => {
            const data = query.state.data as IncidentDetail | undefined;
            // Incident will also check pending deliveries via shouldPoll below
            return data?.status === "open" ? 20_000 : false;
        },
    });
    const { data: affectedMonitor } = useQuery({
        queryKey: ["monitor", incident?.monitor_id],
        queryFn: () => getMonitor(incident!.monitor_id),
        enabled: Boolean(incident?.monitor_id && !incident.monitor_name),
    });

    // Determine if incident is open or if any delivery is pending
    const isIncidentOpen = incident?.status === "open";

    // Query incident alert deliveries
    const {
        data: deliveriesData,
        isLoading: deliveriesLoading,
        isError: isDeliveriesError,
        error: deliveriesError,
        refetch: refetchDeliveries,
    } = useQuery({
        queryKey: ["incident-deliveries", incidentId],
        queryFn: () => getIncidentDeliveries(incidentId!),
        enabled: Boolean(incidentId),
        // Poll deliveries every 20 seconds while incident is open OR any delivery is pending
        refetchInterval: (query) => {
            const delivData = query.state.data as
                AlertDeliveryListResponse | undefined;
            const deliveries = delivData?.items ?? [];
            const hasPending = deliveries.some((d) => d.status === "pending");
            return isIncidentOpen || hasPending ? 20_000 : false;
        },
    });

    const deliveries: AlertDelivery[] = deliveriesData?.items ?? [];
    const hasPendingDelivery = deliveries.some((d) => d.status === "pending");
    const isActivelyPolling = isIncidentOpen || hasPendingDelivery;

    // Query AI Analysis
    const {
        data: aiAnalysis,
        isLoading: aiLoading,
        isError: isAiError,
        refetch: refetchAI,
    } = useQuery({
        queryKey: ["incident-ai", incidentId],
        queryFn: () => fetchIncidentAIAnalysis(incidentId!),
        enabled: Boolean(incidentId),
    });

    const triggerAIMutation = useMutation({
        mutationFn: () => triggerIncidentAIAnalysis(incidentId!),
        onSuccess: (data) => {
            queryClient.setQueryData(["incident-ai", incidentId], data);
        },
    });

    // Handle 401 unauthenticated
    useEffect(() => {
        if (incidentError instanceof ApiError && incidentError.status === 401) {
            navigate("/login", { replace: true });
        }
    }, [incidentError, navigate]);

    // Handle 404 Not Found (or incident from another team)
    const isNotFound =
        incidentError instanceof ApiError && incidentError.status === 404;

    if (isNotFound) {
        return (
            <main className="monitors-page">
                <EvidenceBackLink collection="incidents" />
                <div className="monitors-card">
                    <div className="monitors-state-box" role="alert">
                        <h2>Incident not found</h2>
                        <p>
                            The requested incident does not exist or belongs to
                            another team.
                        </p>
                        <Link
                            to={listUrl}
                            className="monitors-button monitors-button--secondary"
                        >
                            Return to incidents list
                        </Link>
                    </div>
                </div>
            </main>
        );
    }

    if (incidentLoading) {
        return (
            <main className="monitors-page">
                <EvidenceBackLink collection="incidents" />
                <div className="monitors-card">
                    <LoadingRows label="Loading incident details..." />
                </div>
            </main>
        );
    }

    if (!incident) {
        return (
            <main className="monitors-page">
                <EvidenceBackLink collection="incidents" />
                <div className="monitors-card">
                    <ErrorNotice
                        title="Could not load incident"
                        description={
                            incidentError instanceof Error
                                ? incidentError.message
                                : undefined
                        }
                        error={incidentError}
                        onRetry={() => void refetchIncident()}
                    />
                </div>
            </main>
        );
    }

    const monitorName =
        incident.monitor_name ||
        affectedMonitor?.name ||
        incident.monitor_url ||
        incident.monitor_id;
    const isOpen = incident.status === "open";

    return (
        <main className="monitors-page">
            <EvidenceBackLink collection="incidents" />

            {isIncidentError && (
                <p role="alert" className="refresh-warning">
                    Could not refresh this incident.{" "}
                    <button onClick={() => void refetchIncident()}>
                        Retry
                    </button>
                </p>
            )}
            <header className="monitors-header">
                <div className="monitors-header-text">
                    <h1>Incident for {monitorName}</h1>
                    <p className="monitors-subtitle">
                        Incident ID:{" "}
                        <code className="detail-value--mono">
                            {incident.id}
                        </code>
                    </p>
                </div>
                <div className="delivery-card-badges">
                    <span
                        className={`monitors-chip ${
                            isOpen
                                ? "monitors-chip--error"
                                : "monitors-chip--ok"
                        }`}
                        data-testid="incident-status-badge"
                    >
                        {isOpen ? "Open" : "Resolved"}
                    </span>
                    {isActivelyPolling && (
                        <div
                            className="incidents-polling-indicator"
                            title="Refreshing every 20 seconds while incident is open or delivery is pending"
                        >
                            <span
                                className="incidents-polling-dot"
                                aria-hidden="true"
                            />
                            <span>Live</span>
                        </div>
                    )}
                </div>
            </header>

            <div className="monitors-card">
                {/* ── Key Facts Grid ──────────────────────────────────────── */}
                <dl className="detail-grid">
                    <div className="detail-row">
                        <dt className="detail-label">Monitor Name</dt>
                        <dd className="detail-value">
                            <Link
                                to={`/monitors/${incident.monitor_id}`}
                                state={{ incidentId: incident.id }}
                                className="monitors-edit-link"
                            >
                                {monitorName}
                            </Link>
                        </dd>
                    </div>

                    <div className="detail-row">
                        <dt className="detail-label">Endpoint URL</dt>
                        <dd className="detail-value detail-value--mono">
                            {incident.monitor_url}
                        </dd>
                    </div>

                    <div className="detail-row">
                        <dt className="detail-label">Opened At</dt>
                        <dd className="detail-value">
                            {formatDateTime(incident.opened_at)}
                        </dd>
                    </div>

                    <div className="detail-row">
                        <dt className="detail-label">
                            {isOpen ? "Time Open" : "Resolved At / Duration"}
                        </dt>
                        <dd className="detail-value">
                            {isOpen ? (
                                <span className="incidents-duration-open">
                                    {formatIncidentDuration(incident)}
                                </span>
                            ) : (
                                <span>
                                    {formatDateTime(incident.resolved_at)}{" "}
                                    (duration:{" "}
                                    {formatDuration(
                                        incident.opened_at,
                                        incident.resolved_at,
                                    )}
                                    )
                                </span>
                            )}
                        </dd>
                    </div>

                    <div className="detail-row">
                        <dt className="detail-label">Failure Count</dt>
                        <dd className="detail-value">
                            <span className="incidents-failures-badge">
                                {incident.failure_count}
                            </span>
                        </dd>
                    </div>

                    <div className="detail-row">
                        <dt className="detail-label">Recovery Count</dt>
                        <dd className="detail-value">
                            <span className="incidents-recoveries-badge">
                                {incident.recovery_count}
                            </span>
                        </dd>
                    </div>
                </dl>

                <section
                    className="incident-chronology"
                    aria-label="Incident chronology"
                >
                    <h2>Incident chronology</h2>
                    <ol>
                        {[
                            {
                                id: "opened",
                                at: incident.opened_at,
                                label: "Incident opened",
                            },
                            ...deliveries.map((d) => ({
                                id: d.id,
                                at: d.sent_at ?? d.created_at,
                                label:
                                    d.channel_name +
                                    " · " +
                                    d.event_type +
                                    " notification · " +
                                    d.status,
                            })),
                            ...(incident.resolved_at
                                ? [
                                      {
                                          id: "resolved",
                                          at: incident.resolved_at,
                                          label: "Incident resolved",
                                      },
                                  ]
                                : []),
                        ]
                            .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
                            .map((event) => (
                                <li key={event.id}>
                                    <time dateTime={event.at}>
                                        {formatDateTime(event.at)}
                                    </time>
                                    <span>{event.label}</span>
                                </li>
                            ))}
                    </ol>
                </section>
                {/* ── AI Incident Assistance Panel ────────────────────────── */}
                <section
                    className="deliveries-section"
                    style={{ marginBottom: "2rem" }}
                    aria-labelledby="ai-analysis-heading"
                    data-testid="ai-analysis-section"
                >
                    <div
                        className="deliveries-section-header"
                        style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                        }}
                    >
                        <div>
                            <h2
                                id="ai-analysis-heading"
                                className="deliveries-section-title"
                            >
                                AI Incident Diagnosis
                            </h2>
                            <p
                                style={{
                                    fontSize: "0.85rem",
                                    color: "var(--clr-text-secondary)",
                                    margin: 0,
                                }}
                            >
                                Automated advisory root cause analysis and
                                recommended remediation steps.
                            </p>
                        </div>
                        <button
                            type="button"
                            className="monitors-button monitors-button--secondary"
                            onClick={() => triggerAIMutation.mutate()}
                            disabled={triggerAIMutation.isPending || aiLoading}
                            data-testid="regenerate-ai-btn"
                        >
                            {triggerAIMutation.isPending
                                ? "Analyzing..."
                                : "Re-run Analysis"}
                        </button>
                    </div>

                    {aiLoading && (
                        <div role="status" className="monitors-state-box">
                            <span className="spinner" aria-hidden="true" />
                            <p>Generating incident diagnosis...</p>
                        </div>
                    )}

                    {isAiError && (
                        <div role="alert" className="monitors-state-box">
                            <p>
                                AI diagnosis is temporarily unavailable for this
                                incident.
                            </p>
                            <button
                                type="button"
                                className="monitors-button monitors-button--secondary"
                                onClick={() => void refetchAI()}
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {!aiLoading && !isAiError && aiAnalysis && (
                        <div
                            className="ai-analysis-card"
                            style={{
                                background: "rgba(255, 255, 255, 0.02)",
                                border: "1px solid var(--clr-border)",
                                borderRadius: "var(--radius-md)",
                                padding: "1.25rem",
                                marginTop: "1rem",
                            }}
                        >
                            <div
                                style={{
                                    display: "flex",
                                    gap: "0.5rem",
                                    alignItems: "center",
                                    marginBottom: "0.75rem",
                                }}
                            >
                                <span className="monitors-chip monitors-chip--method">
                                    Model: {aiAnalysis.model}
                                </span>
                                <span
                                    className="monitors-chip"
                                    style={{
                                        background: "rgba(59, 130, 246, 0.15)",
                                        color: "#60a5fa",
                                    }}
                                >
                                    Status: {aiAnalysis.status}
                                </span>
                            </div>

                            <div style={{ marginBottom: "1rem" }}>
                                <strong
                                    style={{
                                        display: "block",
                                        color: "var(--clr-text-primary)",
                                        marginBottom: "0.25rem",
                                    }}
                                >
                                    Summary
                                </strong>
                                <p
                                    style={{
                                        margin: 0,
                                        color: "var(--clr-text-secondary)",
                                    }}
                                >
                                    {aiAnalysis.summary}
                                </p>
                            </div>

                            {aiAnalysis.root_cause && (
                                <div style={{ marginBottom: "1rem" }}>
                                    <strong
                                        style={{
                                            display: "block",
                                            color: "var(--clr-text-primary)",
                                            marginBottom: "0.25rem",
                                        }}
                                    >
                                        Probable Root Cause
                                    </strong>
                                    <p
                                        style={{
                                            margin: 0,
                                            color: "var(--clr-text-secondary)",
                                        }}
                                    >
                                        {aiAnalysis.root_cause}
                                    </p>
                                </div>
                            )}

                            {aiAnalysis.suggested_actions &&
                                aiAnalysis.suggested_actions.length > 0 && (
                                    <div style={{ marginBottom: "1rem" }}>
                                        <strong
                                            style={{
                                                display: "block",
                                                color: "var(--clr-text-primary)",
                                                marginBottom: "0.25rem",
                                            }}
                                        >
                                            Suggested Remediation
                                        </strong>
                                        <ul
                                            style={{
                                                margin: 0,
                                                paddingLeft: "1.25rem",
                                                color: "var(--clr-text-secondary)",
                                            }}
                                        >
                                            {aiAnalysis.suggested_actions.map(
                                                (act, i) => (
                                                    <li key={i}>{act}</li>
                                                ),
                                            )}
                                        </ul>
                                    </div>
                                )}

                            {aiAnalysis.investigation_steps &&
                                aiAnalysis.investigation_steps.length > 0 && (
                                    <div style={{ marginBottom: "1rem" }}>
                                        <strong
                                            style={{
                                                display: "block",
                                                color: "var(--clr-text-primary)",
                                                marginBottom: "0.25rem",
                                            }}
                                        >
                                            Investigation Steps
                                        </strong>
                                        <ul
                                            style={{
                                                margin: 0,
                                                paddingLeft: "1.25rem",
                                                color: "var(--clr-text-secondary)",
                                            }}
                                        >
                                            {aiAnalysis.investigation_steps.map(
                                                (step, i) => (
                                                    <li key={i}>{step}</li>
                                                ),
                                            )}
                                        </ul>
                                    </div>
                                )}

                            {aiAnalysis.prevention_steps &&
                                aiAnalysis.prevention_steps.length > 0 && (
                                    <div>
                                        <strong
                                            style={{
                                                display: "block",
                                                color: "var(--clr-text-primary)",
                                                marginBottom: "0.25rem",
                                            }}
                                        >
                                            Prevention Steps
                                        </strong>
                                        <ul
                                            style={{
                                                margin: 0,
                                                paddingLeft: "1.25rem",
                                                color: "var(--clr-text-secondary)",
                                            }}
                                        >
                                            {aiAnalysis.prevention_steps.map(
                                                (prev, i) => (
                                                    <li key={i}>{prev}</li>
                                                ),
                                            )}
                                        </ul>
                                    </div>
                                )}

                            <p
                                style={{
                                    marginTop: "1rem",
                                    fontSize: "0.75rem",
                                    color: "var(--clr-text-muted, #94a3b8)",
                                    borderTop: "1px solid var(--clr-border)",
                                    paddingTop: "0.5rem",
                                    fontStyle: "italic",
                                }}
                            >
                                Note: AI assistance is advisory. Monitoring
                                data, response codes, and incident status above
                                are strictly deterministic.
                            </p>
                        </div>
                    )}
                </section>

                {/* ── Alert Deliveries Panel ──────────────────────────────── */}
                <section
                    className="deliveries-section"
                    aria-labelledby="deliveries-heading"
                >
                    <div className="deliveries-section-header">
                        <h2
                            id="deliveries-heading"
                            className="deliveries-section-title"
                        >
                            Alert Deliveries
                        </h2>
                    </div>

                    {deliveriesLoading && (
                        <div
                            role="status"
                            className="monitors-state-box"
                            aria-live="polite"
                        >
                            <span className="spinner" aria-hidden="true" />
                            <p>Loading alert deliveries...</p>
                        </div>
                    )}

                    {isDeliveriesError && (
                        <div role="alert" className="monitors-state-box">
                            <p>
                                {deliveriesError instanceof Error
                                    ? deliveriesError.message
                                    : "Could not load alert deliveries."}
                            </p>
                            <button
                                type="button"
                                className="monitors-button monitors-button--secondary"
                                onClick={() => void refetchDeliveries()}
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {!deliveriesLoading &&
                        !isDeliveriesError &&
                        deliveries.length === 0 && (
                            <div className="monitors-state-box">
                                <p>
                                    No alert deliveries recorded for this
                                    incident.
                                </p>
                            </div>
                        )}

                    {!deliveriesLoading &&
                        !isDeliveriesError &&
                        deliveries.length > 0 && (
                            <div
                                className="deliveries-list"
                                data-testid="deliveries-list"
                            >
                                {deliveries.map((delivery) => {
                                    const typeIcon =
                                        CHANNEL_TYPE_ICONS[
                                            delivery.channel_type
                                        ] ?? "📣";
                                    const typeLabel =
                                        CHANNEL_TYPE_LABELS[
                                            delivery.channel_type
                                        ] ?? delivery.channel_type;

                                    return (
                                        <article
                                            key={delivery.id}
                                            className="delivery-card"
                                            data-testid={`delivery-card-${delivery.id}`}
                                        >
                                            <div className="delivery-card-top">
                                                <div className="delivery-card-channel">
                                                    <span aria-hidden="true">
                                                        {typeIcon}
                                                    </span>
                                                    <span>
                                                        {delivery.channel_name}
                                                    </span>
                                                    <span className="monitors-chip monitors-chip--method">
                                                        {typeLabel}
                                                    </span>
                                                </div>

                                                <div className="delivery-card-badges">
                                                    <span className="monitors-chip monitors-chip--method">
                                                        Event:{" "}
                                                        {delivery.event_type}
                                                    </span>
                                                    <span
                                                        className={`delivery-badge delivery-badge--${delivery.status}`}
                                                        data-testid={`delivery-status-${delivery.status}`}
                                                    >
                                                        {delivery.status}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="delivery-card-meta">
                                                <div className="delivery-card-meta-item">
                                                    <span>Attempts:</span>
                                                    <strong>
                                                        {delivery.attempt_count}
                                                    </strong>
                                                </div>
                                                <div className="delivery-card-meta-item">
                                                    <span>Sent At:</span>
                                                    <strong>
                                                        {delivery.sent_at
                                                            ? formatDateTime(
                                                                  delivery.sent_at,
                                                              )
                                                            : "—"}
                                                    </strong>
                                                </div>
                                            </div>

                                            {/* Error message for failed delivery */}
                                            {delivery.status === "failed" &&
                                                delivery.error_message && (
                                                    <div
                                                        className="delivery-error-box"
                                                        role="alert"
                                                        data-testid="delivery-error-box"
                                                    >
                                                        <span className="delivery-error-label">
                                                            Delivery Error
                                                        </span>
                                                        <span className="delivery-error-text">
                                                            {
                                                                delivery.error_message
                                                            }
                                                        </span>
                                                    </div>
                                                )}
                                        </article>
                                    );
                                })}
                            </div>
                        )}
                </section>
            </div>
        </main>
    );
}
