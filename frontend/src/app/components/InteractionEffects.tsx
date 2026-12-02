import { useEffect } from "react";

const primary =
    ".action-primary,.action-ink,.auth-button,.profile-button,[class*='button--primary']";
const selector = `button${primary.split(",").join(",button")},a${primary.split(",").join(",a")}`;

export function InteractionEffects() {
    useEffect(() => {
        if (!window.matchMedia) return;
        const supported = window.matchMedia(
            "(hover: hover) and (pointer: fine) and (min-width: 800px) and (prefers-reduced-motion: no-preference)",
        );
        let active: HTMLElement | null = null;
        let bounds: DOMRect | null = null;
        let frame = 0;
        function clear() {
            active?.style.removeProperty("--magnet-x");
            active?.style.removeProperty("--magnet-y");
            active?.style.removeProperty("--mx");
            active?.style.removeProperty("--my");
            active = null;
            bounds = null;
        }
        function move(event: PointerEvent) {
            if (
                !supported.matches ||
                event.pointerType !== "mouse" ||
                !(event.target instanceof Element)
            )
                return;
            const target = event.target.closest<HTMLElement>(selector);
            if (!target || target.matches(":disabled")) {
                clear();
                return;
            }
            if (target !== active) {
                clear();
                bounds = target.getBoundingClientRect();
                active = target;
            }
            if (!bounds?.width || !bounds.height || frame) return;
            const { clientX, clientY } = event;
            frame = requestAnimationFrame(() => {
                frame = 0;
                if (active !== target || !bounds) return;
                const x = (clientX - bounds.left) / bounds.width;
                const y = (clientY - bounds.top) / bounds.height;
                const dx = (x - 0.5) * 8,
                    dy = (y - 0.5) * 8;
                const scale = Math.max(1, Math.hypot(dx, dy) / 4);
                target.style.setProperty("--magnet-x", dx / scale + "px");
                target.style.setProperty("--magnet-y", dy / scale + "px");
                target.style.setProperty("--mx", x * 100 + "%");
                target.style.setProperty("--my", y * 100 + "%");
            });
        }
        function leave(event: PointerEvent) {
            if (
                active &&
                event.target instanceof Node &&
                active.contains(event.target) &&
                (!(event.relatedTarget instanceof Node) ||
                    !active.contains(event.relatedTarget))
            )
                clear();
        }
        function invalid(event: Event) {
            if (!(event.target instanceof HTMLElement) || !supported.matches)
                return;
            const button = event.target
                .closest("form")
                ?.querySelector<HTMLButtonElement>("button[type=submit]");
            if (
                button?.animate &&
                !button.getAnimations?.().some((a) => a.id === "invalid-submit")
            ) {
                const animation = button.animate(
                    [
                        { transform: "translateX(0)" },
                        { transform: "translateX(-2px)" },
                        { transform: "translateX(2px)" },
                        { transform: "translateX(0)" },
                    ],
                    { duration: 180 },
                );
                animation.id = "invalid-submit";
            }
        }
        document.addEventListener("pointermove", move, { passive: true });
        document.addEventListener("pointerout", leave, { passive: true });
        document.addEventListener("invalid", invalid, true);
        window.addEventListener("scroll", clear, { passive: true });
        return () => {
            cancelAnimationFrame(frame);
            clear();
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerout", leave);
            document.removeEventListener("invalid", invalid, true);
            window.removeEventListener("scroll", clear);
        };
    }, []);
    return null;
}
