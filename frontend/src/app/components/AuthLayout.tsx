import { Suspense } from "react";
import "../pages/auth.css";
import { Outlet, Link, useLocation } from "react-router-dom";
import { Brand, ThemePicker } from "./Identity";
import { NetworkTrace } from "./NetworkTrace";

function AuthFormSkeleton({ signup }: { signup: boolean }) {
    return (
        <section
            className="auth-page auth-pending"
            role="status"
            aria-label="Loading account form"
        >
            <div className="auth-card">
                <div
                    className="pulse-skeleton auth-skeleton"
                    aria-hidden="true"
                >
                    <span className="auth-skeleton-heading" />
                    <span className="auth-skeleton-intro" />
                    {Array.from({ length: signup ? 4 : 2 }, (_, i) => (
                        <div key={i}>
                            <span className="auth-skeleton-label" />
                            <span className="auth-skeleton-field" />
                        </div>
                    ))}
                    <span className="auth-skeleton-submit" />
                </div>
            </div>
        </section>
    );
}

export function AuthLayout() {
    const { pathname } = useLocation();
    const signup = pathname === "/signup";
    return (
        <div className="auth-layout">
            <header className="public-header">
                <Brand />
                <nav>
                    <ThemePicker />
                    <Link className="login-link" to="/">
                        Back to home <span aria-hidden="true">↗</span>
                    </Link>
                </nav>
            </header>
            <svg
                key={pathname}
                className="auth-orbits"
                viewBox="0 0 1000 520"
                aria-hidden="true"
            >
                <NetworkTrace
                    path="M28 406C181 6 819 6 972 406"
                    waypoints={[
                        [28, 406],
                        [972, 406],
                    ]}
                />
                <NetworkTrace
                    path="M78 463C224 104 776 104 922 463"
                    waypoints={[
                        [78, 463],
                        [922, 463],
                    ]}
                    delay={0.38}
                />
                <NetworkTrace
                    path="M140 514C284 210 716 210 860 514"
                    delay={0.6}
                />
            </svg>
            <div className="auth-stage">
                <div
                    className="auth-deck"
                    data-screen={
                        signup
                            ? "signup"
                            : pathname === "/verify-email"
                              ? "verify"
                              : "login"
                    }
                    data-google={Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID)}
                >
                    {pathname !== "/verify-email" && (
                        <span className="auth-emblem" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none">
                                <path
                                    d={
                                        signup
                                            ? "M12 5v14M5 12h14"
                                            : "M10 7l5 5-5 5m5-5H3m11-8h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"
                                    }
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                        </span>
                    )}
                    <Suspense fallback={<AuthFormSkeleton signup={signup} />}>
                        <Outlet />
                    </Suspense>
                </div>
            </div>
        </div>
    );
}
