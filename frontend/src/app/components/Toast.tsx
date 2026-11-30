import { SuccessMark } from "./ActionButton";
import { useEffect, useRef, type ReactNode } from "react";
import "./Toast.css";

export type ToastVariant = "success" | "error" | "info";

export type ToastMessage = {
    id: string;
    message: string;
    variant: ToastVariant;
    action?: { label: string; run: () => void };
};

const AUTO_DISMISS_MS = 4000;

const ICONS: Record<ToastVariant, ReactNode> = {
    success: <SuccessMark />,
    error: (
        <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
        >
            <circle
                cx="8"
                cy="8"
                r="7"
                stroke="currentColor"
                strokeWidth="1.5"
            />
            <path
                d="M8 5v3M8 10.5v.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
            />
        </svg>
    ),
    info: (
        <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
        >
            <circle
                cx="8"
                cy="8"
                r="7"
                stroke="currentColor"
                strokeWidth="1.5"
            />
            <path
                d="M8 7v4M8 5.5v.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
            />
        </svg>
    ),
};

type ToastItemProps = {
    toast: ToastMessage;
    onDismiss: (id: string) => void;
};

function ToastItem({ toast, onDismiss }: ToastItemProps) {
    const touch = useRef<{ x: number; y: number } | null>(null);
    useEffect(() => {
        const timer = setTimeout(
            () => onDismiss(toast.id),
            toast.action ? 9000 : AUTO_DISMISS_MS,
        );
        return () => clearTimeout(timer);
    }, [toast, onDismiss]);

    return (
        <div
            role="status"
            aria-live="polite"
            className={`toast toast--${toast.variant}`}
            data-testid="toast"
            onTouchStart={(e) => {
                const { clientX: x, clientY: y } = e.touches[0];
                touch.current = { x, y };
            }}
            onTouchEnd={(e) => {
                const start = touch.current;
                touch.current = null;
                if (!start) return;
                const { clientX: x, clientY: y } = e.changedTouches[0];
                if (
                    Math.abs(x - start.x) > 55 &&
                    Math.abs(x - start.x) > Math.abs(y - start.y) * 1.5
                )
                    onDismiss(toast.id);
            }}
            onTouchCancel={() => {
                touch.current = null;
            }}
        >
            <span className="toast-icon">{ICONS[toast.variant]}</span>
            <span className="toast-message">{toast.message}</span>
            {toast.action && (
                <button
                    type="button"
                    className="link-button"
                    onClick={() => {
                        toast.action?.run();
                        onDismiss(toast.id);
                    }}
                >
                    {toast.action.label}
                </button>
            )}
            <button
                type="button"
                className="toast-close"
                aria-label="Dismiss notification"
                onClick={() => onDismiss(toast.id)}
            >
                ×
            </button>
        </div>
    );
}

type ToastContainerProps = {
    toasts: ToastMessage[];
    onDismiss: (id: string) => void;
};

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
    if (toasts.length === 0) return null;
    return (
        <div className="toast-container" aria-label="Notifications">
            {toasts.map((t) => (
                <ToastItem key={t.id} toast={t} onDismiss={onDismiss} />
            ))}
        </div>
    );
}
