import { useEffect, useRef } from "react";
export function TickNumber({ value }: { value: number }) {
    const target = useRef<HTMLSpanElement>(null);
    const previous = useRef(value);
    useEffect(() => {
        const changed = previous.current !== value;
        previous.current = value;
        if (
            changed &&
            window.matchMedia?.("(prefers-reduced-motion: no-preference)")
                .matches
        ) {
            const animation = target.current?.animate?.(
                [
                    { transform: "translateY(80%)", opacity: 0.25 },
                    { transform: "translateY(0)", opacity: 1 },
                ],
                { duration: 220, easing: "cubic-bezier(.16,.8,.36,1)" },
            );
            return () => animation?.cancel();
        }
    }, [value]);
    return (
        <span className="tick-window">
            <span ref={target}>{value.toLocaleString()}</span>
        </span>
    );
}
