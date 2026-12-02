import { useRef, type TouchEvent } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { clearTokens } from "../../lib/auth";
import { useCurrentRole } from "../hooks/useCurrentRole";

const links = [
    {
        name: "Dashboard",
        to: "/dashboard",
        path: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    },
    { name: "Monitors", to: "/monitors", path: "M2 12h5l3-8 4 16 3-8h5" },
    {
        name: "Incidents",
        to: "/incidents",
        path: "M12 3 2 20h20L12 3z M12 9v5 M12 16v1",
    },
    {
        name: "Channels",
        to: "/channels",
        write: true,
        path: "M4 4h16v12H9l-5 4z",
    },
    {
        name: "Members",
        to: "/members",
        write: true,
        test: "nav-members-link",
        path: "M8 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-2a6 6 0 0 1 12 0v2 M16 5a4 4 0 1 1 0 8 M17 15a6 6 0 0 1 5 6",
    },
    {
        name: "Profile",
        to: "/profile",
        test: "nav-profile-link",
        path: "M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 8 0 0 1 16 0",
    },
];
export function AppNav({
    drawer = false,
    onNavigate,
}: {
    drawer?: boolean;
    onNavigate?: () => void;
}) {
    const { isReadOnly } = useCurrentRole();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const touch = useRef<{ x: number; y: number } | null>(null);
    const primary = links.slice(0, 3);

    function finishSwipe(event: TouchEvent<HTMLElement>) {
        const start = touch.current;
        touch.current = null;
        if (!start || drawer) return;
        const end = event.changedTouches[0];
        const x = end.clientX - start.x;
        const y = end.clientY - start.y;
        if (Math.abs(x) < 56 || Math.abs(x) < Math.abs(y) * 1.5) return;
        const index = primary.findIndex((link) => pathname.startsWith(link.to));
        const next = primary[index + (x < 0 ? 1 : -1)];
        if (index >= 0 && next) void navigate(next.to);
    }

    return (
        <nav
            className="app-nav"
            aria-label={drawer ? "Workspace menu" : "Main platform navigation"}
            onTouchStart={(event) => {
                if (event.touches.length === 1)
                    touch.current = {
                        x: event.touches[0].clientX,
                        y: event.touches[0].clientY,
                    };
            }}
            onTouchEnd={finishSwipe}
            onTouchCancel={() => {
                touch.current = null;
            }}
        >
            {links.map(({ name, to, path, write, test }, i) =>
                write && isReadOnly ? null : (
                    <NavLink
                        key={to}
                        to={to}
                        data-testid={test}
                        data-nav-area={i < 3 ? "core" : "tools"}
                        className={({ isActive }) =>
                            "app-nav-link" +
                            (isActive ? " app-nav-link--active" : "")
                        }
                        onClick={onNavigate}
                    >
                        <svg
                            aria-hidden="true"
                            width="17"
                            height="17"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <path d={path} />
                        </svg>
                        <span>{name}</span>
                    </NavLink>
                ),
            )}
            <button
                type="button"
                className="app-nav-link app-nav-logout"
                data-nav-area="tools"
                onClick={() => {
                    onNavigate?.();
                    clearTokens();
                }}
            >
                Log out
            </button>
        </nav>
    );
}
