import { useState, type ReactNode } from "react";

export function LoadingRows({
    label = "Loading page…",
    rows = 4,
}: {
    label?: string;
    rows?: number;
}) {
    return (
        <section className="pulse-loading" role="status" aria-label={label}>
            <p>{label}</p>
            <div className="pulse-skeleton" aria-hidden="true">
                {Array.from({ length: rows }, (_, i) => (
                    <span key={i} />
                ))}
            </div>
        </section>
    );
}

export function ErrorNotice({
    title,
    description,
    error,
    onRetry,
    children,
}: {
    title: string;
    description?: string;
    error?: unknown;
    onRetry?: () => void;
    children?: ReactNode;
}) {
    const [localRef] = useState(
        () => "PW-" + Math.random().toString(36).slice(2, 9).toUpperCase(),
    );
    const [copyState, setCopyState] = useState("");
    const requestId =
        typeof error === "object" &&
        error &&
        "requestId" in error &&
        typeof error.requestId === "string"
            ? error.requestId
            : null;
    const reference = requestId || localRef;
    async function copy() {
        try {
            await navigator.clipboard.writeText(reference);
            setCopyState("Copied");
        } catch {
            setCopyState("Select the reference to copy it.");
        }
    }
    return (
        <div className="pulse-notice" role="alert">
            <div>
                <h2>{title}</h2>
                {description && <p>{description}</p>}
            </div>
            <div className="notice-actions">
                {onRetry && (
                    <button
                        type="button"
                        className="monitors-button monitors-button--secondary"
                        onClick={onRetry}
                    >
                        Try again
                    </button>
                )}
                {children}
            </div>
            <div className="notice-reference">
                <code>{reference}</code>
                <button
                    type="button"
                    className="link-button"
                    aria-label="Copy error ID"
                    onClick={() => void copy()}
                >
                    {copyState === "Copied" ? "Copied" : "Copy ID"}
                </button>
                <span className="pulse-sr-only" aria-live="polite">
                    {copyState}
                </span>
            </div>
        </div>
    );
}
