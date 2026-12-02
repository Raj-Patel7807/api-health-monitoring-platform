import { matchPath } from "react-router-dom";
import type { QueryClient } from "@tanstack/react-query";

async function prefetchData(
    route: string,
    id: string | undefined,
    params: URLSearchParams,
    client: QueryClient,
    stillCurrent: () => boolean,
) {
    if (route === "dashboard") {
        const api = await import("../lib/dashboardApi");
        if (stillCurrent())
            await client.prefetchQuery({
                queryKey: ["dashboard"],
                queryFn: api.getDashboardData,
            });
    } else if (route === "monitors" || route === "monitor") {
        const api = await import("../lib/monitorsApi");
        if (!stillCurrent()) return;
        if (id) {
            await client.prefetchQuery({
                queryKey: ["monitor", id],
                queryFn: () => api.getMonitor(id),
            });
            return;
        }
        const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
        await client.prefetchQuery({
            queryKey: ["monitors", { page }],
            queryFn: () => api.listMonitors(page, 20),
        });
    }
}

export const routes = {
    login: () =>
        import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })),
    signup: () =>
        import("./pages/SignupPage").then((m) => ({ default: m.SignupPage })),
    recovery: () => import("./pages/PasswordRecoveryPage"),
    verify: () =>
        import("./pages/VerifyEmailPage").then((m) => ({
            default: m.VerifyEmailPage,
        })),
    workspace: () =>
        import("./components/WorkspaceLayout").then((m) => ({
            default: m.WorkspaceLayout,
        })),
    dashboard: () =>
        import("./pages/DashboardPage").then((m) => ({
            default: m.DashboardPage,
        })),
    monitors: () =>
        import("./pages/MonitorsPage").then((m) => ({
            default: m.MonitorsPage,
        })),
    monitor: () =>
        import("./pages/MonitorDetailPage").then((m) => ({
            default: m.MonitorDetailPage,
        })),
    monitorForm: () =>
        import("./pages/MonitorFormPage").then((m) => ({
            default: m.MonitorFormPage,
        })),
    incidents: () =>
        import("./pages/IncidentsPage").then((m) => ({
            default: m.IncidentsPage,
        })),
    incident: () =>
        import("./pages/IncidentDetailPage").then((m) => ({
            default: m.IncidentDetailPage,
        })),
    channels: () =>
        import("./pages/ChannelsPage").then((m) => ({
            default: m.ChannelsPage,
        })),
    channelForm: () =>
        import("./pages/ChannelFormPage").then((m) => ({
            default: m.ChannelFormPage,
        })),
    members: () =>
        import("./pages/MembersPage").then((m) => ({ default: m.MembersPage })),
    profile: () =>
        import("./pages/ProfilePage").then((m) => ({ default: m.ProfilePage })),
};

const entries = [
    ["/login", "login"],
    ["/forgot-password", "recovery"],
    ["/reset-password", "recovery"],
    ["/signup", "signup"],
    ["/verify-email", "verify"],
    ["/dashboard", "dashboard"],
    ["/monitors", "monitors"],
    ["/monitors/new", "monitorForm"],
    ["/monitors/:id/edit", "monitorForm"],
    ["/monitors/:id", "monitor"],
    ["/incidents", "incidents"],
    ["/incidents/:id", "incident"],
    ["/channels", "channels"],
    ["/channels/new", "channelForm"],
    ["/channels/:id/edit", "channelForm"],
    ["/members", "members"],
    ["/profile", "profile"],
] as const;
const publicRoutes = new Set(["login", "signup", "verify", "recovery"]);

export async function warmRoute(
    url: URL,
    client: QueryClient,
    session: string | null,
    getSession: () => string | null,
) {
    for (const [pattern, route] of entries) {
        const match = matchPath(pattern, url.pathname);
        if (!match) continue;
        if (publicRoutes.has(route)) {
            if (!session) await routes[route]();
            return;
        }
        if (!session) return;
        await Promise.all([
            routes.workspace(),
            routes[route](),
            prefetchData(
                route,
                match.params.id,
                url.searchParams,
                client,
                () => getSession() === session,
            ),
        ]);
        return;
    }
}

export function prepareRoute(pathname: string, authenticated: boolean) {
    const route = entries.find(([pattern]) =>
        matchPath(pattern, pathname),
    )?.[1];
    if (!route) return;
    if (publicRoutes.has(route)) {
        if (!authenticated) void routes[route]().catch(() => undefined);
    } else if (authenticated) {
        void Promise.all([routes.workspace(), routes[route]()]).catch(
            () => undefined,
        );
    }
}
