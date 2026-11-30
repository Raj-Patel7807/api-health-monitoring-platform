import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
    DEFAULT_FORM_VALUES,
    changedFields,
    toFormValues,
    toPayload,
    type MonitorFormValues,
    type MonitorPayload,
} from "../../lib/monitors";
import {
    createMonitor,
    getMonitor,
    updateMonitor,
    ApiError,
} from "../../lib/monitorsApi";
import { MonitorForm } from "../components/MonitorForm";
import { ErrorNotice, LoadingRows } from "../components/PageFeedback";
import "./monitors.css";

export function MonitorFormPage() {
    const { monitorId } = useParams<{ monitorId?: string }>();
    const isEditMode = Boolean(monitorId);
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const {
        data: monitor,
        isLoading,
        isError,
        error,
        refetch,
    } = useQuery({
        queryKey: ["monitor", monitorId],
        queryFn: () => getMonitor(monitorId!),
        enabled: isEditMode,
    });

    const createMutation = useMutation({
        mutationFn: (payload: MonitorPayload) => createMonitor(payload),
    });

    const updateMutation = useMutation({
        mutationFn: ({
            id,
            payload,
        }: {
            id: string;
            payload: Partial<MonitorPayload>;
        }) => updateMonitor(id, payload),
    });

    useEffect(() => {
        if (error instanceof ApiError && error.status === 401) {
            navigate("/login", { replace: true });
        }
    }, [error, navigate]);

    async function handleCreate(values: MonitorFormValues) {
        try {
            await createMutation.mutateAsync(toPayload(values));
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ["monitors"] }),
                queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
            ]);
            navigate("/monitors", { state: { saveNotice: "Monitor added." } });
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
                navigate("/login", { replace: true });
                return;
            }
            throw err;
        }
    }

    async function handleEdit(values: MonitorFormValues) {
        if (!monitor || !monitorId) {
            return;
        }
        const changed = changedFields(toFormValues(monitor), values);
        if (Object.keys(changed).length === 0) {
            navigate("/monitors");
            return;
        }
        try {
            await updateMutation.mutateAsync({
                id: monitorId,
                payload: changed,
            });
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ["monitors"] }),
                queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
            ]);
            await queryClient.invalidateQueries({
                queryKey: ["monitor", monitorId],
            });
            navigate("/monitors", {
                state: { saveNotice: "Monitor changes saved." },
            });
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
                navigate("/login", { replace: true });
                return;
            }
            throw err;
        }
    }

    const missing = error instanceof ApiError && error.status === 404;
    const editingUnavailable = isEditMode && (!monitor || missing);
    return (
        <main className="monitors-page monitors-page--form">
            <Link to="/monitors" className="monitors-back-link">
                Back to monitors
            </Link>
            <div className="monitors-card monitors-card--form">
                <h1>{isEditMode ? "Edit monitor" : "Add monitor"}</h1>
                {editingUnavailable && isLoading && (
                    <LoadingRows label="Loading monitor…" />
                )}
                {isEditMode && isError && (
                    <ErrorNotice
                        title={
                            missing
                                ? "Monitor not found."
                                : "Could not load monitor"
                        }
                        description={
                            missing
                                ? "This monitor may have been deleted."
                                : monitor
                                  ? "Showing the last successful snapshot."
                                  : error.message
                        }
                        error={error}
                        onRetry={missing ? undefined : () => void refetch()}
                    />
                )}
                {!editingUnavailable && (
                    <MonitorForm
                        key={monitor?.id ?? "new"}
                        initialValues={
                            monitor
                                ? toFormValues(monitor)
                                : DEFAULT_FORM_VALUES
                        }
                        submitLabel={
                            isEditMode ? "Save changes" : "Create monitor"
                        }
                        submittingLabel={isEditMode ? "Saving…" : "Creating…"}
                        onSubmit={isEditMode ? handleEdit : handleCreate}
                        cancelTo="/monitors"
                    />
                )}
            </div>
        </main>
    );
}
