import type { ButtonHTMLAttributes, ReactNode } from "react";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
    children: ReactNode;
    pending?: boolean;
    pendingLabel?: string;
    success?: boolean;
    failed?: boolean;
};
export function SuccessMark() {
    return (
        <svg
            className="action-check"
            viewBox="0 0 20 20"
            width="18"
            height="18"
            fill="none"
            aria-hidden="true"
        >
            <path
                d="M4 10.5 8 14.5 16 6"
                pathLength="1"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}
export function ActionButton({
    children,
    pending = false,
    pendingLabel = "Working…",
    success = false,
    failed = false,
    disabled,
    className = "",
    type = "button",
    ...props
}: Props) {
    const state = pending
        ? "pending"
        : success
          ? "success"
          : failed
            ? "error"
            : "idle";
    return (
        <button
            {...props}
            type={type}
            className={className + " async-action"}
            disabled={disabled || pending}
            aria-busy={pending}
            data-action-state={state}
        >
            <span className="async-indicator" aria-hidden="true">
                {pending ? (
                    <i className="action-spinner" />
                ) : success ? (
                    <SuccessMark />
                ) : null}
            </span>
            <span className="async-text">
                <span>{pending ? pendingLabel : children}</span>
                <span
                    className="reserve"
                    aria-hidden="true"
                    data-reserve={typeof children === "string" ? children : ""}
                />
                <span
                    className="reserve"
                    aria-hidden="true"
                    data-reserve={pendingLabel}
                />
            </span>
        </button>
    );
}
