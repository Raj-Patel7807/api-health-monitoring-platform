import { useEffect, useRef } from "react";

export function useLandingMotion() {
    const content = useRef<HTMLElement>(null);
    useEffect(() => {
        const root = content.current;
        if (
            !root ||
            !window.matchMedia ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches
        )
            return;
        const observer =
            typeof IntersectionObserver === "undefined"
                ? null
                : new IntersectionObserver(
                      (entries) => {
                          for (const entry of entries) {
                              if (!entry.isIntersecting) continue;
                              entry.target.classList.add("revealed");
                              observer?.unobserve(entry.target);
                          }
                      },
                      { threshold: 0.12 },
                  );
        root.querySelectorAll("[data-reveal]").forEach((element) =>
            observer?.observe(element),
        );

        return () => observer?.disconnect();
    }, []);
    return content;
}
