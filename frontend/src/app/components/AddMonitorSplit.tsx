import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

export function AddMonitorSplit({ onImport }: { onImport: () => void }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const option = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!open) return;
        option.current?.focus();
        const offMenu = (event: PointerEvent) => {
            if (
                event.target instanceof Node &&
                !root.current?.contains(event.target)
            )
                setOpen(false);
        };
        document.addEventListener("pointerdown", offMenu);
        return () => document.removeEventListener("pointerdown", offMenu);
    }, [open]);
    return (
        <div
            className="split-action"
            ref={root}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
            }}
            onKeyDown={(e) => {
                if (open && e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                    trigger.current?.focus();
                }
            }}
        >
            <Link
                className="monitors-button monitors-button--primary"
                to="/monitors/new"
                data-testid="add-monitor-btn"
            >
                Add monitor
            </Link>
            <button
                ref={trigger}
                type="button"
                aria-label="More ways to add monitors"
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setOpen(true);
                    }
                }}
            >
                <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                >
                    <path
                        d="m4 6 4 4 4-4"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </button>
            {open && (
                <div className="split-options" role="menu">
                    <button
                        type="button"
                        ref={option}
                        role="menuitem"
                        data-testid="import-markdown-btn"
                        onClick={() => {
                            setOpen(false);
                            trigger.current?.focus();
                            onImport();
                        }}
                    >
                        Import from Markdown
                    </button>
                </div>
            )}
        </div>
    );
}
