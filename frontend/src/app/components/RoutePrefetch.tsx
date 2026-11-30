import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getSessionId } from "../../lib/auth";
import { warmRoute } from "../routeResources";

export function RoutePrefetch() {
    const client = useQueryClient();
    useEffect(() => {
        let scheduled: ReturnType<typeof setTimeout> | undefined;
        const prefetch = (event: Event) => {
            if (!(event.target instanceof Element)) return;
            const link = event.target.closest<HTMLAnchorElement>("a[href]");
            if (
                !link ||
                link.download ||
                link.target === "_blank" ||
                link.getAttribute("aria-current") === "page"
            )
                return;
            const url = new URL(link.href);
            if (
                url.origin !== location.origin ||
                url.pathname === location.pathname
            )
                return;
            clearTimeout(scheduled);
            const load = () =>
                void warmRoute(url, client, getSessionId(), getSessionId).catch(
                    () => undefined,
                );
            if (event.type === "focusin") load();
            else
                scheduled = setTimeout(() => {
                    if (link.matches(":hover")) load();
                }, 85);
        };
        document.addEventListener("pointerover", prefetch, { passive: true });
        document.addEventListener("focusin", prefetch);
        return () => {
            clearTimeout(scheduled);
            document.removeEventListener("pointerover", prefetch);
            document.removeEventListener("focusin", prefetch);
        };
    }, [client]);
    return null;
}
