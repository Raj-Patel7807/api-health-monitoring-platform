import { lazy, Suspense, useEffect } from "react";
import { getSessionId } from "../lib/auth";
import { prepareRoute, routes } from "./routeResources";
import { RoutePrefetch } from "./components/RoutePrefetch";
import { LoadingRows, ErrorNotice } from "./components/PageFeedback";
import { ContentBoundary } from "./components/ContentBoundary";
import { Brand, ThemePicker } from "./components/Identity";
import { Link, Outlet, Route, Routes, useLocation } from "react-router-dom";

import { useCurrentRole } from "./hooks/useCurrentRole";
import { GuestRoute, ProtectedRoute } from "./components/ProtectedRoute";
import { HomePage } from "./pages/HomePage";
import { AuthLayout } from "./components/AuthLayout";

const LoginPage = lazy(routes.login);
const SignupPage = lazy(routes.signup);
const PasswordRecoveryPage = lazy(routes.recovery);
const VerifyEmailPage = lazy(routes.verify);
const WorkspaceLayout = lazy(routes.workspace);
const DashboardPage = lazy(routes.dashboard);
const MonitorsPage = lazy(routes.monitors);
const MonitorFormPage = lazy(routes.monitorForm);
const MonitorDetailPage = lazy(routes.monitor);
const ChannelsPage = lazy(routes.channels);
const ChannelFormPage = lazy(routes.channelForm);
const IncidentsPage = lazy(routes.incidents);
const IncidentDetailPage = lazy(routes.incident);
const MembersPage = lazy(routes.members);
const ProfilePage = lazy(routes.profile);

function MissingPage() {
    const destination = getSessionId() ? "/dashboard" : "/";
    return (
        <div className="public-site">
            <header className="public-header">
                <Brand />
                <ThemePicker />
            </header>
            <main className="pulse-not-found">
                <p className="overline">404 · Page missing</p>
                <h1>This page has moved or doesn’t exist.</h1>
                <p>Open PulseWatch to continue.</p>
                <Link className="action action-primary" to={destination}>
                    {destination === "/" ? "Go to homepage" : "Open dashboard"}
                </Link>
            </main>
        </div>
    );
}
function WriteAccess() {
    const { isLoading, isReadOnly, isError, error, refetch } = useCurrentRole();
    if (isLoading) return <LoadingRows label="Loading team permissions…" />;
    if (isError)
        return (
            <ErrorNotice
                title="Couldn’t load your team permissions."
                error={error}
                onRetry={refetch}
            />
        );
    if (isReadOnly)
        return (
            <p role="alert">
                An admin or operator role is required.{" "}
                <Link to="/dashboard">Back to dashboard</Link>
            </p>
        );
    return <Outlet />;
}

export function App() {
    const { pathname } = useLocation();
    useEffect(
        () => prepareRoute(pathname, Boolean(getSessionId())),
        [pathname],
    );
    return (
        <>
            <RoutePrefetch />
            <ContentBoundary>
                <Suspense fallback={<LoadingRows />}>
                    <Routes>
                        <Route element={<GuestRoute />}>
                            <Route path="/" element={<HomePage />} />
                            <Route element={<AuthLayout />}>
                                <Route path="/login" element={<LoginPage />} />
                                <Route
                                    path="/signup"
                                    element={<SignupPage />}
                                />
                                <Route
                                    path="/verify-email"
                                    element={<VerifyEmailPage />}
                                />
                            </Route>
                        </Route>
                        <Route element={<AuthLayout />}>
                            <Route
                                path="/forgot-password"
                                element={<PasswordRecoveryPage />}
                            />
                            <Route
                                path="/reset-password"
                                element={<PasswordRecoveryPage />}
                            />
                        </Route>
                        <Route element={<ProtectedRoute />}>
                            <Route element={<WorkspaceLayout />}>
                                <Route
                                    path="/dashboard"
                                    element={<DashboardPage />}
                                />
                                <Route
                                    path="/monitors"
                                    element={<MonitorsPage />}
                                />
                                <Route
                                    path="/monitors/:monitorId"
                                    element={<MonitorDetailPage />}
                                />
                                <Route element={<WriteAccess />}>
                                    <Route
                                        path="/monitors/new"
                                        element={<MonitorFormPage />}
                                    />
                                    <Route
                                        path="/monitors/:monitorId/edit"
                                        element={<MonitorFormPage />}
                                    />
                                    <Route
                                        path="/channels"
                                        element={<ChannelsPage />}
                                    />
                                    <Route
                                        path="/channels/new"
                                        element={<ChannelFormPage />}
                                    />
                                    <Route
                                        path="/channels/:channelId/edit"
                                        element={<ChannelFormPage />}
                                    />
                                </Route>
                                <Route
                                    path="/incidents"
                                    element={<IncidentsPage />}
                                />
                                <Route
                                    path="/incidents/:incidentId"
                                    element={<IncidentDetailPage />}
                                />
                                <Route
                                    path="/members"
                                    element={<MembersPage />}
                                />
                                <Route
                                    path="/profile"
                                    element={<ProfilePage />}
                                />
                            </Route>
                        </Route>
                        <Route path="*" element={<MissingPage />} />
                    </Routes>
                </Suspense>
            </ContentBoundary>
        </>
    );
}
