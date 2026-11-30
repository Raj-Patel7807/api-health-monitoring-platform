import { useSaveNotice } from "../components/useSaveNotice";
import { AddMonitorSplit } from "../components/AddMonitorSplit";
import { ErrorNotice, LoadingRows } from "../components/PageFeedback";
import { useState, useEffect, useRef, useTransition } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
    keepPreviousData,
    useMutation,
    useQuery,
    useQueryClient,
} from "@tanstack/react-query";

import {
    listMonitors,
    deleteMonitor,
    updateMonitor,
    ApiError,
} from "../../lib/monitorsApi";
import type { Monitor, MonitorListResponse } from "../../lib/monitors";
import { useCurrentRole } from "../hooks/useCurrentRole";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ImportMarkdownModal } from "../components/ImportMarkdownModal";
import { ToastContainer } from "../components/Toast";
import { useToast } from "../components/useToast";
import "./monitors.css";

function formatDateTime(isoString: string): string {
    try {
        return new Intl.DateTimeFormat(undefined, {
            dateStyle: "short",
            timeStyle: "short",
        }).format(new Date(isoString));
    } catch {
        return isoString;
    }
}

export function MonitorsPage() {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [searchParams, setSearchParams] = useSearchParams();
    const { toasts, addToast, dismissToast } = useToast();
    useSaveNotice(addToast);

    const currentFilter = searchParams.get("q") ?? "";
    const [filterInput, setFilterInput] = useState(currentFilter);
    const filter = currentFilter.toLowerCase();
    const [, startTransition] = useTransition();
    const toggleInFlight = useRef(false);
    const revisions = useRef(new Map<string, number>());
    useEffect(() => {
        const next = filterInput.trim();
        if (next === currentFilter) return;
        const job = setTimeout(() => {
            const params = new URLSearchParams(searchParams);
            if (next) params.set("q", next);
            else params.delete("q");
            startTransition(() =>
                setSearchParams(params, {
                    replace: true,
                    preventScrollReset: true,
                }),
            );
        }, 150);
        return () => clearTimeout(job);
    }, [filterInput, currentFilter, searchParams, setSearchParams]);
    const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);

    const rawPage = parseInt(searchParams.get("page") ?? "1", 10);
    const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

    const { data, dataUpdatedAt, isLoading, isError, error, refetch } =
        useQuery({
            queryKey: ["monitors", { page }],
            queryFn: () => listMonitors(page, 20),
            placeholderData: keepPreviousData,
        });

    const { isReadOnly, isAdmin } = useCurrentRole();

    // Derived after data is declared
    const pendingDeleteMonitor =
        pendingDeleteId !== null
            ? ((data?.items ?? []).find((m) => m.id === pendingDeleteId) ??
              null)
            : null;

    useEffect(() => {
        if (error instanceof ApiError && error.status === 401) {
            navigate("/login", { replace: true });
        }
    }, [error, navigate]);

    const deleteMutation = useMutation({
        mutationFn: (id: string) => deleteMonitor(id),
        onSuccess: async () => {
            setPendingDeleteId(null);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ["monitors"] }),
                queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
            ]);
            addToast("Monitor deleted successfully.", "success");
        },
        onError: (err) => {
            setPendingDeleteId(null);
            addToast(
                err instanceof ApiError
                    ? err.message
                    : "Could not delete monitor. Please try again.",
                "error",
            );
        },
    });

    function updateCachedMonitor(id: string, changes: Partial<Monitor>) {
        queryClient.setQueriesData<MonitorListResponse>(
            { queryKey: ["monitors"] },
            (current) => {
                if (!current?.items.some((item) => item.id === id))
                    return current;
                return {
                    ...current,
                    items: current.items.map((item) =>
                        item.id === id ? { ...item, ...changes } : item,
                    ),
                };
            },
        );
        queryClient.setQueryData<Monitor>(["monitor", id], (current) =>
            current ? { ...current, ...changes } : undefined,
        );
    }
    const toggleMutation = useMutation({
        mutationFn: ({
            monitor,
            enabled,
        }: {
            monitor: Monitor;
            enabled: boolean;
        }) => updateMonitor(monitor.id, { enabled }),
        onMutate: async ({ monitor, enabled }) => {
            await Promise.all([
                queryClient.cancelQueries({ queryKey: ["monitors"] }),
                queryClient.cancelQueries({
                    queryKey: ["monitor", monitor.id],
                }),
            ]);
            updateCachedMonitor(monitor.id, { enabled });
        },
        onError: (err, { monitor }) => {
            updateCachedMonitor(monitor.id, { enabled: monitor.enabled });
            addToast(
                err instanceof Error
                    ? err.message
                    : "The monitor could not be updated.",
                "error",
            );
        },
        onSuccess: (updated) => {
            updateCachedMonitor(updated.id, updated);
        },
        onSettled: (_data, _error, { monitor }) => {
            void queryClient.invalidateQueries({ queryKey: ["monitors"] });
            void queryClient.invalidateQueries({
                queryKey: ["monitor", monitor.id],
            });
            void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
        },
    });
    async function toggleSchedule(
        monitor: Monitor,
        enabled: boolean,
        undo = false,
    ) {
        if (toggleInFlight.current || isReadOnly) return;
        toggleInFlight.current = true;
        try {
            const updated = await toggleMutation.mutateAsync({
                monitor,
                enabled,
            });
            const revision = (revisions.current.get(monitor.id) ?? 0) + 1;
            revisions.current.set(monitor.id, revision);
            addToast(
                updated.name + (enabled ? " resumed." : " paused."),
                "success",
                undo
                    ? undefined
                    : {
                          label: "Undo",
                          run: () => {
                              if (
                                  revisions.current.get(monitor.id) === revision
                              )
                                  void toggleSchedule(
                                      updated,
                                      monitor.enabled,
                                      true,
                                  );
                          },
                      },
            );
        } catch {
            /* The mutation restores cached status and displays the API error. */
        } finally {
            toggleInFlight.current = false;
        }
    }

    const total = data?.total ?? 0;
    const pageSize = data?.page_size ?? 20;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items: Monitor[] = data?.items ?? [];
    const visibleItems = items.filter(
        (m) => !filter || (m.name + " " + m.url).toLowerCase().includes(filter),
    );
    const isEmpty = !isLoading && !isError && page === 1 && items.length === 0;

    return (
        <>
            <main className="monitors-page">
                <header className="monitors-header">
                    <div className="monitors-header-text">
                        <h1>Monitors</h1>
                        <p className="monitors-subtitle">
                            The endpoints your team keeps an eye on.
                        </p>
                    </div>
                    {!isReadOnly && (
                        <AddMonitorSplit
                            onImport={() => setIsImportModalOpen(true)}
                        />
                    )}
                </header>

                <section className="monitors-card">
                    {isLoading && <LoadingRows label="Loading monitors…" />}
                    {isError && data && (
                        <p className="refresh-warning" role="alert">
                            Refresh failed. Showing results from{" "}
                            {new Date(dataUpdatedAt).toLocaleTimeString()}.{" "}
                            <button
                                type="button"
                                onClick={() => void refetch()}
                            >
                                Retry
                            </button>
                        </p>
                    )}
                    {isError && !data && (
                        <ErrorNotice
                            title="Could not load monitors"
                            description={
                                error instanceof Error
                                    ? error.message
                                    : undefined
                            }
                            error={error}
                            onRetry={() => void refetch()}
                        />
                    )}
                    {isEmpty && (
                        <div className="monitors-state-box">
                            <h2>No monitors yet</h2>
                            <p>
                                Start tracking your endpoints to detect downtime
                                and incidents early.
                            </p>
                            {!isReadOnly && (
                                <Link
                                    to="/monitors/new"
                                    className="monitors-button monitors-button--primary"
                                >
                                    Add your first monitor
                                </Link>
                            )}
                        </div>
                    )}

                    {!isLoading && data && !isEmpty && (
                        <>
                            <label className="page-filter">
                                Filter this page{" "}
                                <input
                                    type="search"
                                    aria-label="Filter this page"
                                    placeholder="Name or URL"
                                    value={filterInput}
                                    onChange={(e) =>
                                        setFilterInput(e.target.value)
                                    }
                                />
                            </label>
                            {filter && !visibleItems.length && (
                                <div className="monitors-state-box">
                                    <h2>No matching endpoints</h2>
                                    <p>Try a different name or URL.</p>
                                    <button
                                        type="button"
                                        className="monitors-button monitors-button--secondary"
                                        onClick={() => setFilterInput("")}
                                    >
                                        Clear filter
                                    </button>
                                </div>
                            )}
                            <div
                                className="monitors-table-container"
                                hidden={visibleItems.length === 0}
                            >
                                <table
                                    role="table"
                                    data-stack
                                    className="monitors-table"
                                >
                                    <caption className="monitors-sr-only">
                                        Monitors
                                    </caption>
                                    <thead role="rowgroup">
                                        <tr role="row">
                                            <th role="columnheader" scope="col">
                                                Name
                                            </th>
                                            <th role="columnheader" scope="col">
                                                Method
                                            </th>
                                            <th role="columnheader" scope="col">
                                                Status
                                            </th>
                                            <th role="columnheader" scope="col">
                                                Interval
                                            </th>
                                            <th role="columnheader" scope="col">
                                                Expected
                                            </th>
                                            <th role="columnheader" scope="col">
                                                Created
                                            </th>
                                            {!isReadOnly && (
                                                <th
                                                    role="columnheader"
                                                    scope="col"
                                                >
                                                    Actions
                                                </th>
                                            )}
                                        </tr>
                                    </thead>
                                    <tbody role="rowgroup">
                                        {visibleItems.map((monitor) => (
                                            <tr role="row" key={monitor.id}>
                                                <td
                                                    role="cell"
                                                    data-label="Endpoint"
                                                >
                                                    <div className="monitors-cell-name">
                                                        <Link
                                                            to={`/monitors/${monitor.id}`}
                                                            state={{
                                                                listSearch:
                                                                    searchParams.toString(),
                                                            }}
                                                        >
                                                            {monitor.name}
                                                        </Link>
                                                        <span className="monitors-url">
                                                            {monitor.url}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td
                                                    role="cell"
                                                    data-label="Method"
                                                >
                                                    <span className="monitors-chip monitors-chip--method">
                                                        {monitor.method}
                                                    </span>
                                                </td>
                                                <td
                                                    role="cell"
                                                    data-label="Status"
                                                >
                                                    <span
                                                        className={`monitors-chip ${
                                                            monitor.enabled
                                                                ? "monitors-chip--ok"
                                                                : "monitors-chip--warning"
                                                        }`}
                                                    >
                                                        {monitor.enabled
                                                            ? "Enabled"
                                                            : "Paused"}
                                                    </span>
                                                </td>
                                                <td
                                                    role="cell"
                                                    data-label="Interval"
                                                >
                                                    Every{" "}
                                                    {
                                                        monitor.check_interval_seconds
                                                    }
                                                    s
                                                </td>
                                                <td
                                                    role="cell"
                                                    data-label="Expected"
                                                >
                                                    {
                                                        monitor.expected_status_code
                                                    }
                                                </td>
                                                <td
                                                    role="cell"
                                                    data-label="Created"
                                                >
                                                    {formatDateTime(
                                                        monitor.created_at,
                                                    )}
                                                </td>
                                                {!isReadOnly && (
                                                    <td
                                                        role="cell"
                                                        data-label="Actions"
                                                    >
                                                        <div className="monitors-actions-cell">
                                                            <Link
                                                                to={`/monitors/${monitor.id}/edit`}
                                                                className="monitors-edit-link"
                                                                aria-label={`Edit ${monitor.name}`}
                                                            >
                                                                Edit
                                                            </Link>
                                                            <button
                                                                type="button"
                                                                className="monitors-edit-link action-link-button"
                                                                onClick={() =>
                                                                    void toggleSchedule(
                                                                        monitor,
                                                                        !monitor.enabled,
                                                                    )
                                                                }
                                                                disabled={
                                                                    toggleMutation.isPending
                                                                }
                                                                aria-label={
                                                                    (monitor.enabled
                                                                        ? "Pause "
                                                                        : "Resume ") +
                                                                    monitor.name
                                                                }
                                                            >
                                                                {monitor.enabled
                                                                    ? "Pause"
                                                                    : "Resume"}
                                                            </button>
                                                            {isAdmin && (
                                                                <button
                                                                    type="button"
                                                                    className="monitors-delete-btn"
                                                                    aria-label={`Delete ${monitor.name}`}
                                                                    onClick={() =>
                                                                        setPendingDeleteId(
                                                                            monitor.id,
                                                                        )
                                                                    }
                                                                    data-testid={`delete-${monitor.id}`}
                                                                >
                                                                    Delete
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <nav
                                aria-label="Pagination"
                                className="monitors-pagination"
                            >
                                <span className="monitors-pagination-info">
                                    Page {page} of {totalPages} · {total}{" "}
                                    monitors
                                </span>
                                <div className="monitors-pagination-actions">
                                    <button
                                        type="button"
                                        className="monitors-button monitors-button--secondary"
                                        disabled={page <= 1}
                                        onClick={() =>
                                            setSearchParams((params) => {
                                                const next =
                                                    new URLSearchParams(params);
                                                next.set(
                                                    "page",
                                                    String(page - 1),
                                                );
                                                return next;
                                            })
                                        }
                                    >
                                        Previous
                                    </button>
                                    <button
                                        type="button"
                                        className="monitors-button monitors-button--secondary"
                                        disabled={page >= totalPages}
                                        onClick={() =>
                                            setSearchParams((params) => {
                                                const next =
                                                    new URLSearchParams(params);
                                                next.set(
                                                    "page",
                                                    String(page + 1),
                                                );
                                                return next;
                                            })
                                        }
                                    >
                                        Next
                                    </button>
                                </div>
                            </nav>
                        </>
                    )}
                </section>
            </main>

            {/* Delete confirmation */}
            <ConfirmDialog
                open={pendingDeleteId !== null}
                title="Delete monitor?"
                description={
                    pendingDeleteMonitor
                        ? `"${pendingDeleteMonitor.name}" and all its history will be permanently removed. This cannot be undone.`
                        : "This monitor will be permanently removed."
                }
                confirmLabel="Delete monitor"
                confirmingLabel="Deleting…"
                isConfirming={deleteMutation.isPending}
                onConfirm={() => {
                    if (pendingDeleteId) {
                        deleteMutation.mutate(pendingDeleteId);
                    }
                }}
                onCancel={() => setPendingDeleteId(null)}
            />

            {/* Toast notifications */}
            <ToastContainer toasts={toasts} onDismiss={dismissToast} />

            {/* AI Markdown Import Modal */}
            <ImportMarkdownModal
                isOpen={isImportModalOpen}
                onClose={() => setIsImportModalOpen(false)}
                onSuccess={(count) => {
                    void queryClient.invalidateQueries({
                        queryKey: ["dashboard"],
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ["monitors"],
                    });
                    addToast(
                        `${count} monitor${count > 1 ? "s" : ""} imported successfully!`,
                        "success",
                    );
                }}
            />
        </>
    );
}
