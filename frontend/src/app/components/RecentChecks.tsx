import { ActionButton } from "./ActionButton";
import { ErrorNotice, LoadingRows } from "./PageFeedback";
import { useState } from "react";
import { CheckPlot } from "./CheckPlot";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { historyWindow, windowParams } from "../../lib/historyWindow";
import { getMonitorResults } from "../../lib/monitorsApi";

export function RecentChecks({ monitorId }: { monitorId: string }) {
    const [refreshState, setRefreshState] = useState<
        "idle" | "pending" | "success" | "error"
    >("idle");
    const [showExcerpt, setShowExcerpt] = useState(false);
    const [limit, setLimit] = useState(20);
    const { data, isError, error, dataUpdatedAt, refetch } = useQuery({
        queryKey: ["recent-checks", monitorId, limit],
        queryFn: () =>
            getMonitorResults(monitorId, {
                page_size: limit,
                ...windowParams(historyWindow("30d", "", "")),
            }),
        placeholderData: keepPreviousData,
        refetchInterval: 30_000,
    });
    const checks = [...(data?.items ?? [])]
        .sort((a, b) => Date.parse(a.checked_at) - Date.parse(b.checked_at))
        .slice(-limit);
    return (
        <section aria-label="Recent checks" className="check-sample">
            <header className="recent-head">
                <h2>Recent checks</h2>
                <div className="recent-actions">
                    <ActionButton
                        className="monitors-button monitors-button--secondary"
                        pending={refreshState === "pending"}
                        success={refreshState === "success"}
                        failed={refreshState === "error"}
                        pendingLabel="Refreshing…"
                        onClick={async () => {
                            setRefreshState("pending");
                            const result = await refetch({
                                cancelRefetch: false,
                            });
                            setRefreshState(
                                result.isSuccess ? "success" : "error",
                            );
                        }}
                    >
                        Refresh latest check
                    </ActionButton>
                    <select
                        aria-label="Recent check sample"
                        value={limit}
                        onChange={(e) => setLimit(Number(e.target.value))}
                    >
                        {[5, 10, 20].map((n) => (
                            <option key={n} value={n}>
                                Last {n} checks
                            </option>
                        ))}
                    </select>
                </div>
            </header>
            {isError && (
                <ErrorNotice
                    title="Couldn’t refresh recent checks."
                    description={
                        data && dataUpdatedAt > 0
                            ? "Showing checks saved at " +
                              new Date(dataUpdatedAt).toLocaleTimeString()
                            : undefined
                    }
                    error={error}
                >
                    <button
                        type="button"
                        className="link-button"
                        onClick={() => void refetch()}
                    >
                        Retry latest results
                    </button>
                </ErrorNotice>
            )}
            {checks.length > 0 ? (
                <>
                    <p>
                        {checks.length} recorded{" "}
                        {checks.length === 1 ? "check" : "checks"} · oldest to
                        newest ·{" "}
                        {new Date(checks[0].checked_at).toLocaleString()} –{" "}
                        {new Date(
                            checks[checks.length - 1].checked_at,
                        ).toLocaleString()}
                    </p>
                    <CheckPlot checks={checks} />
                    {checks.at(-1)?.response_body_excerpt && (
                        <details
                            className="latest-excerpt"
                            onToggle={(e) =>
                                setShowExcerpt(e.currentTarget.open)
                            }
                        >
                            <summary>Latest response excerpt</summary>
                            {showExcerpt && (
                                <pre>
                                    {checks.at(-1)?.response_body_excerpt}
                                </pre>
                            )}
                        </details>
                    )}
                </>
            ) : (
                !isError &&
                (data ? (
                    <p>No scheduled checks have finished yet.</p>
                ) : (
                    <LoadingRows label="Loading recent checks…" rows={2} />
                ))
            )}
        </section>
    );
}
