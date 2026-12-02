import { ActionButton } from "../components/ActionButton";
/**
 * ChannelFormPage — add / edit notification channel (US-03).
 *
 * Create mode: type selector + scope selector + type-specific secret field.
 * Edit mode:   type is locked (shown as read-only); secret field is empty
 *              with "Leave blank to keep the current one" hint shown.
 *
 * 422 field errors from the API appear under the matching field;
 * other errors appear as a toast (acceptance criterion).
 */

import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
    CHANNEL_TYPES,
    CHANNEL_TYPE_LABELS,
    SECRET_META,
    DEFAULT_FORM_VALUES,
    validateChannelForm,
    toCreatePayload,
    toUpdatePayload,
    type Channel,
    type ChannelFormValues,
    type ChannelField,
} from "../../lib/channels";
import {
    createChannel,
    updateChannel,
    listChannels,
    ApiError,
} from "../../lib/channelsApi";
import { listMonitorInventory } from "../../lib/dashboardApi";
import { ErrorNotice, LoadingRows } from "../components/PageFeedback";
import { ToastContainer } from "../components/Toast";
import { useToast } from "../components/useToast";
import "./monitors.css";
import "./channels.css";

export function ChannelFormPage() {
    const { channelId } = useParams<{ channelId?: string }>();
    const channels = useQuery({
        queryKey: ["channels"],
        queryFn: () => listChannels(),
        enabled: Boolean(channelId),
    });
    const channel = channels.data?.items.find((item) => item.id === channelId);
    if (channelId && !channel) {
        return (
            <main className="monitors-page monitors-page--form">
                <Link to="/channels" className="monitors-back-link">
                    Back to channels
                </Link>
                <div className="monitors-card monitors-card--form">
                    <h1>Edit channel</h1>
                    {channels.isPending ? (
                        <LoadingRows label="Loading channel…" rows={3} />
                    ) : channels.isError ? (
                        <ErrorNotice
                            title="Could not load channel"
                            error={channels.error}
                            onRetry={() => void channels.refetch()}
                        />
                    ) : (
                        <div className="monitors-state-box">
                            <h2>Channel not found</h2>
                            <p>This channel may have been deleted.</p>
                        </div>
                    )}
                </div>
            </main>
        );
    }
    return <ChannelEditor key={channelId ?? "new"} channel={channel} />;
}

function ChannelEditor({ channel }: { channel?: Channel }) {
    const isEditMode = Boolean(channel);
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { toasts, addToast, dismissToast } = useToast();
    const monitorInventory = useQuery({
        queryKey: ["monitors", "inventory"],
        queryFn: listMonitorInventory,
        enabled: !channel || Boolean(channel.monitor_id),
    });
    const monitors = monitorInventory.data ?? [];
    const [initial] = useState<ChannelFormValues>(() =>
        channel
            ? {
                  type: channel.type,
                  name: channel.name,
                  scope: channel.monitor_id ?? "team",
                  secret_value: "",
              }
            : DEFAULT_FORM_VALUES,
    );
    const [values, setValues] = useState(initial);
    const [fieldErrors, setFieldErrors] = useState<
        Partial<Record<ChannelField, string>>
    >({});
    const saving = useRef(false);
    const [isSubmitting, setSubmitting] = useState(false);
    const [saveFailed, setSaveFailed] = useState(false);

    function handleChange(field: ChannelField, value: string) {
        setValues((prev) => ({ ...prev, [field]: value }));
        if (fieldErrors[field]) {
            setFieldErrors((prev) => {
                const next = { ...prev };
                delete next[field];
                return next;
            });
        }
    }

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (saving.current) return;
        setSaveFailed(false);
        const errors = validateChannelForm(values, isEditMode);
        setFieldErrors(errors);
        if (Object.keys(errors).length > 0) return;

        saving.current = true;
        setSubmitting(true);
        try {
            // Submit sensitive values directly to avoid retaining them in a mutation cache.
            if (channel)
                await updateChannel(
                    channel.id,
                    toUpdatePayload(values, initial),
                );
            else await createChannel(toCreatePayload(values));
            await queryClient.invalidateQueries({ queryKey: ["channels"] });
            navigate("/channels", {
                state: {
                    saveNotice: channel
                        ? "Channel changes saved."
                        : "Channel added.",
                },
            });
        } catch (err) {
            setSaveFailed(true);
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    navigate("/login", { replace: true });
                    return;
                }
                // 422 field errors go under the matching field
                if (
                    err.status === 422 &&
                    Object.keys(err.fieldErrors).length > 0
                ) {
                    const mapped: Partial<Record<ChannelField, string>> = {};
                    for (const [k, v] of Object.entries(err.fieldErrors)) {
                        if (
                            k === "secret_value" ||
                            k === "name" ||
                            k === "type" ||
                            k === "scope" ||
                            k === "monitor_id"
                        ) {
                            mapped[k === "monitor_id" ? "scope" : k] = v;
                        }
                    }
                    if (Object.keys(mapped).length > 0) {
                        setFieldErrors(mapped);
                        return;
                    }
                }
                // Other errors → toast
                addToast(err.message, "error");
            } else {
                addToast("Something went wrong. Please try again.", "error");
            }
        } finally {
            // Acceptance criterion: secret field is cleared after a successful or failed submit
            setValues((prev) => ({ ...prev, secret_value: "" }));
            saving.current = false;
            setSubmitting(false);
        }
    }

    const meta = SECRET_META[values.type];

    return (
        <>
            <main className="monitors-page monitors-page--form">
                <Link to="/channels" className="monitors-back-link">
                    Back to channels
                </Link>
                <div className="monitors-card monitors-card--form">
                    <h1>{isEditMode ? "Edit channel" : "Add channel"}</h1>

                    <form
                        onSubmit={(e) => void handleSubmit(e)}
                        noValidate
                        aria-label={
                            isEditMode
                                ? "Edit notification channel"
                                : "Add notification channel"
                        }
                    >
                        {/* ── Type (locked on edit) ── */}
                        <div className="form-field">
                            <label
                                htmlFor="channel-type"
                                className="form-label"
                            >
                                Type
                            </label>
                            {isEditMode ? (
                                <div className="channel-type-locked">
                                    {CHANNEL_TYPE_LABELS[values.type] ??
                                        values.type}
                                    <span className="channel-type-locked-note">
                                        Type cannot be changed after creation.
                                    </span>
                                </div>
                            ) : (
                                <select
                                    id="channel-type"
                                    className="form-input form-select"
                                    value={values.type}
                                    disabled={isSubmitting}
                                    aria-invalid={Boolean(fieldErrors.type)}
                                    aria-describedby={
                                        fieldErrors.type
                                            ? "channel-type-error"
                                            : undefined
                                    }
                                    onChange={(e) =>
                                        handleChange("type", e.target.value)
                                    }
                                >
                                    {CHANNEL_TYPES.map((t) => (
                                        <option key={t} value={t}>
                                            {CHANNEL_TYPE_LABELS[t]}
                                        </option>
                                    ))}
                                </select>
                            )}
                            {fieldErrors.type && (
                                <p
                                    id="channel-type-error"
                                    className="form-field-error"
                                    role="alert"
                                >
                                    {fieldErrors.type}
                                </p>
                            )}
                        </div>

                        {/* ── Name ── */}
                        <div className="form-field">
                            <label
                                htmlFor="channel-name"
                                className="form-label"
                            >
                                Name
                            </label>
                            <input
                                id="channel-name"
                                type="text"
                                className="form-input"
                                value={values.name}
                                maxLength={150}
                                disabled={isSubmitting}
                                aria-invalid={Boolean(fieldErrors.name)}
                                aria-describedby={
                                    fieldErrors.name
                                        ? "channel-name-error"
                                        : undefined
                                }
                                onChange={(e) =>
                                    handleChange("name", e.target.value)
                                }
                            />
                            {fieldErrors.name && (
                                <p
                                    id="channel-name-error"
                                    className="form-field-error"
                                    role="alert"
                                >
                                    {fieldErrors.name}
                                </p>
                            )}
                        </div>

                        {/* ── Scope ── */}
                        <div className="form-field">
                            <label
                                htmlFor="channel-scope"
                                className="form-label"
                            >
                                Scope
                            </label>
                            <select
                                id="channel-scope"
                                className="form-input form-select"
                                value={values.scope}
                                disabled={isSubmitting || isEditMode}
                                aria-invalid={Boolean(fieldErrors.scope)}
                                aria-describedby={
                                    fieldErrors.scope
                                        ? "channel-scope-error"
                                        : undefined
                                }
                                onChange={(e) =>
                                    handleChange("scope", e.target.value)
                                }
                            >
                                <option value="team">Team-wide</option>
                                {isEditMode &&
                                    values.scope !== "team" &&
                                    !monitors.some(
                                        (monitor) =>
                                            monitor.id === values.scope,
                                    ) && (
                                        <option value={values.scope}>
                                            Assigned monitor
                                        </option>
                                    )}
                                {monitors.map((m) => (
                                    <option key={m.id} value={m.id}>
                                        {m.name}
                                    </option>
                                ))}
                            </select>
                            {isEditMode && (
                                <p className="form-field-hint">
                                    Scope cannot be changed after creation.
                                </p>
                            )}
                            {!isEditMode && monitorInventory.isPending && (
                                <p className="form-field-hint" role="status">
                                    Loading monitors…
                                </p>
                            )}
                            {!isEditMode && monitorInventory.isError && (
                                <p className="form-field-hint">
                                    Monitor scopes are unavailable.{" "}
                                    <button
                                        className="link-button"
                                        type="button"
                                        onClick={() =>
                                            void monitorInventory.refetch()
                                        }
                                    >
                                        Retry
                                    </button>
                                </p>
                            )}
                            {fieldErrors.scope && (
                                <p
                                    id="channel-scope-error"
                                    className="form-field-error"
                                    role="alert"
                                >
                                    {fieldErrors.scope}
                                </p>
                            )}
                        </div>

                        {/* ── Secret field (type-specific) ── */}
                        <div className="form-field">
                            <label
                                htmlFor="channel-secret"
                                className="form-label"
                            >
                                {meta.label}
                            </label>

                            {isEditMode && channel?.secret_display_hint && (
                                <p className="channel-secret-hint">
                                    Current:{" "}
                                    <code>{channel.secret_display_hint}</code>
                                </p>
                            )}

                            <input
                                id="channel-secret"
                                type="password"
                                className="form-input"
                                value={values.secret_value}
                                placeholder={
                                    isEditMode
                                        ? "Leave blank to keep the current one"
                                        : meta.placeholder
                                }
                                disabled={isSubmitting}
                                autoComplete="off"
                                aria-invalid={Boolean(fieldErrors.secret_value)}
                                aria-describedby={[
                                    "channel-secret-hint",
                                    fieldErrors.secret_value
                                        ? "channel-secret-error"
                                        : "",
                                ]
                                    .filter(Boolean)
                                    .join(" ")}
                                onChange={(e) =>
                                    handleChange("secret_value", e.target.value)
                                }
                            />
                            <p
                                id="channel-secret-hint"
                                className="form-field-hint"
                            >
                                {isEditMode
                                    ? "Leave blank to keep the current one."
                                    : meta.hint}
                            </p>
                            {fieldErrors.secret_value && (
                                <p
                                    id="channel-secret-error"
                                    className="form-field-error"
                                    role="alert"
                                >
                                    {fieldErrors.secret_value}
                                </p>
                            )}
                        </div>

                        {/* ── Actions ── */}
                        <div className="form-actions">
                            <Link
                                to="/channels"
                                className="monitors-button monitors-button--secondary"
                            >
                                Cancel
                            </Link>
                            <ActionButton
                                type="submit"
                                className="monitors-button monitors-button--primary"
                                pending={isSubmitting}
                                pendingLabel={
                                    isEditMode ? "Saving…" : "Adding…"
                                }
                                failed={
                                    saveFailed ||
                                    Object.keys(fieldErrors).length > 0
                                }
                            >
                                {isEditMode ? "Save changes" : "Add channel"}
                            </ActionButton>
                        </div>
                    </form>
                </div>
            </main>

            <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </>
    );
}
