import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ContentBoundary } from "./ContentBoundary";

const Demo = lazy(() =>
    import("./ProductDemo").then((m) => ({ default: m.ProductDemo })),
);

export function LazyDemo() {
    const [ready, setReady] = useState(false);
    const container = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const element = container.current;
        if (!element || typeof IntersectionObserver === "undefined") {
            setReady(true);
            return;
        }
        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setReady(true);
                    observer.disconnect();
                }
            },
            { rootMargin: "240px" },
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    return (
        <section id="demo" className="landing-section demo-section">
            <div className="landing-heading" data-reveal>
                <p className="overline">Interactive demo</p>
                <h2>Investigate a response.</h2>
                <p>
                    Choose a sample endpoint and select a check to see its
                    status, HTTP result, and response time.
                </p>
            </div>
            <div ref={container} className="demo-slot">
                {ready && (
                    <ContentBoundary widget>
                        <Suspense
                            fallback={
                                <div className="demo-skeleton" role="status">
                                    Loading sample workspace…
                                </div>
                            }
                        >
                            <Demo />
                        </Suspense>
                    </ContentBoundary>
                )}
            </div>
        </section>
    );
}
