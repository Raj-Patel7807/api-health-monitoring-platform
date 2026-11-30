import "../analysis.css";
import { Suspense, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";
import { AppNav } from "./AppNav";
import { Brand, ThemePicker } from "./Identity";
import { ContentBoundary } from "./ContentBoundary";
import { LoadingRows } from "./PageFeedback";

export function WorkspaceLayout() {
    const { key, pathname } = useLocation();
    const navigation = useNavigationType();
    const positions = useRef(new Map<string, number>());
    const previousPath = useRef(pathname);
    const dialog = useRef<HTMLDialogElement>(null);
    const touchStart = useRef<number | null>(null);
    const [drawerOpen, setDrawer] = useState(false);
    useLayoutEffect(() => {
        const previous = history.scrollRestoration;
        history.scrollRestoration = "manual";
        return () => {
            history.scrollRestoration = previous;
        };
    }, []);
    useLayoutEffect(() => {
        const samePage = previousPath.current === pathname;
        const top =
            navigation === "POP"
                ? (positions.current.get(key) ?? 0)
                : navigation === "REPLACE" && samePage
                  ? window.scrollY
                  : 0;
        previousPath.current = pathname;
        if (window.scrollY !== top)
            window.scrollTo({ top, behavior: "instant" });
        const save = () => positions.current.set(key, window.scrollY);
        window.addEventListener("scroll", save, { passive: true });
        return () => window.removeEventListener("scroll", save);
    }, [key, navigation, pathname]);

    function closeDrawer() {
        dialog.current?.close();
        setDrawer(false);
    }

    return (
        <div className="workspace">
            <a href="#workspace-content" className="pulse-skip-link">
                Skip to workspace content
            </a>
            <header className="pulse-header">
                <div className="pulse-header-inner">
                    <Brand />
                    <AppNav />
                    <div className="pulse-header-actions">
                        <ThemePicker />
                        <button
                            className="pulse-menu-trigger"
                            type="button"
                            aria-label="Open workspace menu"
                            aria-expanded={drawerOpen}
                            onClick={() => {
                                dialog.current?.showModal();
                                setDrawer(true);
                            }}
                        >
                            <span aria-hidden="true">☰</span>
                        </button>
                    </div>
                </div>
            </header>
            <dialog
                className="pulse-drawer"
                aria-labelledby="drawer-title"
                ref={dialog}
                onClose={() => setDrawer(false)}
                onTouchStart={(event) => {
                    touchStart.current = event.touches[0]?.clientX ?? null;
                }}
                onTouchEnd={(event) => {
                    if (
                        touchStart.current !== null &&
                        event.changedTouches[0].clientX - touchStart.current >
                            70
                    )
                        closeDrawer();
                    touchStart.current = null;
                }}
                onTouchCancel={() => {
                    touchStart.current = null;
                }}
                onClick={(event) => {
                    if (event.target === event.currentTarget) closeDrawer();
                }}
            >
                <div>
                    <header>
                        <h2 id="drawer-title">Workspace</h2>
                        <button
                            type="button"
                            className="pulse-menu-trigger"
                            aria-label="Close workspace menu"
                            onClick={closeDrawer}
                        >
                            ×
                        </button>
                    </header>
                    {drawerOpen && <AppNav drawer onNavigate={closeDrawer} />}
                </div>
            </dialog>
            <div
                className="workspace-body"
                id="workspace-content"
                tabIndex={-1}
            >
                <ContentBoundary key={pathname}>
                    <Suspense fallback={<LoadingRows />}>
                        <Outlet />
                    </Suspense>
                </ContentBoundary>
            </div>
        </div>
    );
}
