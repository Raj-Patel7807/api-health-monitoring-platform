import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { lazy } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTokens, startSession } from "../../lib/auth";
import { prepareRoute, routes, warmRoute } from "../routeResources";
import { useLandingMotion } from "../hooks/useLandingMotion";
import { ActionButton } from "./ActionButton";
import { AddMonitorSplit } from "./AddMonitorSplit";
import { AppNav } from "./AppNav";
import { AuthLayout } from "./AuthLayout";
import { ConfirmDialog } from "./ConfirmDialog";
import { ContentBoundary } from "./ContentBoundary";
import { EvidenceBackLink } from "./EvidenceBackLink";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { HealthStatus } from "./HealthStatus";
import { PublicHeader, ThemePicker } from "./Identity";
import { InteractionEffects } from "./InteractionEffects";
import { LazyDemo } from "./LazyDemo";
import { ErrorNotice } from "./PageFeedback";
import { GuestRoute, ProtectedRoute } from "./ProtectedRoute";
import { RoutePrefetch } from "./RoutePrefetch";
import { TickNumber } from "./TickNumber";
import { ToastContainer, type ToastMessage } from "./Toast";
import { useToast } from "./useToast";

function makeClient() {
    return new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
}

describe("frontend components coverage part 1", () => {
    afterEach(() => {
        clearTokens();
        localStorage.clear();
        document.body.innerHTML = "";
        delete document.documentElement.dataset.theme;
        delete document.documentElement.dataset.themeSwitching;
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it("covers ActionButton states including ReactNode children and disabled", () => {
        const { rerender } = render(
            <ActionButton disabled>
                <span>Complex Label</span>
            </ActionButton>,
        );
        const btn = screen.getByRole("button");
        expect(btn).toBeDisabled();
        expect(btn).toHaveAttribute("data-action-state", "idle");

        rerender(<ActionButton pending>Save</ActionButton>);
        expect(btn).toHaveAttribute("data-action-state", "pending");
        rerender(<ActionButton success>Save</ActionButton>);
        expect(btn).toHaveAttribute("data-action-state", "success");
        rerender(<ActionButton failed>Save</ActionButton>);
        expect(btn).toHaveAttribute("data-action-state", "error");
    });

    it("covers AddMonitorSplit keyboard, blur, outside pointerdown, and menu item click", () => {
        const onImport = vi.fn();
        render(
            <MemoryRouter>
                <div>
                    <button type="button">Outside</button>
                    <AddMonitorSplit onImport={onImport} />
                </div>
            </MemoryRouter>,
        );

        const toggle = screen.getByRole("button", {
            name: "More ways to add monitors",
        });
        fireEvent.keyDown(toggle, { key: "Enter" });
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();

        fireEvent.keyDown(toggle, { key: "ArrowDown" });
        expect(screen.getByRole("menu")).toBeInTheDocument();

        // Escape closes menu
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();

        // Open, pointerDown inside root (keeps open), blur to child inside root (keeps open), blur outside (closes)
        fireEvent.click(toggle);
        fireEvent.pointerDown(toggle);
        expect(screen.getByRole("menu")).toBeInTheDocument();
        fireEvent.blur(toggle, {
            relatedTarget: screen.getByTestId("import-markdown-btn"),
        });
        expect(screen.getByRole("menu")).toBeInTheDocument();
        fireEvent.pointerDown(screen.getByText("Outside"));
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();

        // Open and blur outside
        fireEvent.click(toggle);
        fireEvent.blur(screen.getByRole("menu"), {
            relatedTarget: screen.getByText("Outside"),
        });
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();

        // Open and click menu item
        fireEvent.click(toggle);
        fireEvent.click(screen.getByTestId("import-markdown-btn"));
        expect(onImport).toHaveBeenCalledTimes(1);
    });

    it("covers AppNav drawer mode, read-only hiding, touch swipes, and logout", async () => {
        startSession("tok", "ref");
        vi.stubGlobal(
            "fetch",
            vi.fn(
                async () =>
                    new Response(
                        JSON.stringify({
                            id: "u1",
                            email: "ro@example.com",
                            full_name: "RO",
                            is_active: true,
                            created_at: "2026-01-01T00:00:00Z",
                            team: { id: "t1", name: "T1", role: "read_only" },
                        }),
                        { status: 200 },
                    ),
            ),
        );

        const onNavigate = vi.fn();
        const client = makeClient();
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter initialEntries={["/dashboard"]}>
                    <AppNav onNavigate={onNavigate} />
                    <AppNav drawer onNavigate={onNavigate} />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        // Wait for read_only role to settle and hide write links
        await screen.findAllByText("Dashboard");
        await act(async () => {
            await new Promise((r) => setTimeout(r, 20));
        });
        expect(screen.queryByText("Channels")).not.toBeInTheDocument();

        const mainNav = screen.getByRole("navigation", {
            name: "Main platform navigation",
        });

        // Multi-touch ignored
        fireEvent.touchStart(mainNav, {
            touches: [
                { clientX: 0, clientY: 0 },
                { clientX: 10, clientY: 0 },
            ],
        });
        fireEvent.touchEnd(mainNav, {
            changedTouches: [{ clientX: -100, clientY: 0 }],
        });

        // Short / vertical swipe ignored
        fireEvent.touchStart(mainNav, {
            touches: [{ clientX: 100, clientY: 0 }],
        });
        fireEvent.touchEnd(mainNav, {
            changedTouches: [{ clientX: 80, clientY: 80 }],
        });

        // Swipe left from /dashboard -> /monitors, then swipe right back -> /dashboard
        fireEvent.touchStart(mainNav, {
            touches: [{ clientX: 200, clientY: 10 }],
        });
        fireEvent.touchEnd(mainNav, {
            changedTouches: [{ clientX: 50, clientY: 12 }],
        });
        fireEvent.touchStart(mainNav, {
            touches: [{ clientX: 50, clientY: 10 }],
        });
        fireEvent.touchEnd(mainNav, {
            changedTouches: [{ clientX: 200, clientY: 12 }],
        });

        // Touch cancel resets ref
        fireEvent.touchStart(mainNav, {
            touches: [{ clientX: 200, clientY: 10 }],
        });
        fireEvent.touchCancel(mainNav);
        fireEvent.touchEnd(mainNav, {
            changedTouches: [{ clientX: 50, clientY: 10 }],
        });

        // Logout button clears session and invokes onNavigate
        const logoutBtns = screen.getAllByRole("button", { name: "Log out" });
        fireEvent.click(logoutBtns[0]);
        expect(onNavigate).toHaveBeenCalled();
    });

    it("covers AuthLayout variants and Suspense skeleton", async () => {
        let resolveChild!: (v: { default: () => JSX.Element }) => void;
        const SlowChild = lazy(
            () =>
                new Promise<{ default: () => JSX.Element }>((r) => {
                    resolveChild = r;
                }),
        );

        const client = makeClient();
        const { unmount } = render(
            <QueryClientProvider client={client}>
                <MemoryRouter initialEntries={["/signup"]}>
                    <Routes>
                        <Route element={<AuthLayout />}>
                            <Route path="/signup" element={<SlowChild />} />
                        </Route>
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(
            screen.getByRole("status", { name: "Loading account form" }),
        ).toBeInTheDocument();
        await act(async () => {
            resolveChild({ default: () => <div>Signup Loaded</div> });
        });
        unmount();

        // /verify-email omits emblem and sets data-screen="verify"
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter initialEntries={["/verify-email"]}>
                    <Routes>
                        <Route element={<AuthLayout />}>
                            <Route
                                path="/verify-email"
                                element={<div>Verify View</div>}
                            />
                        </Route>
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(screen.getByText("Verify View")).toBeInTheDocument();
    });

    it("covers ConfirmDialog escape cancel, backdrop click, and isConfirming guard", () => {
        const onConfirm = vi.fn();
        const onCancel = vi.fn();
        const { rerender } = render(
            <ConfirmDialog
                open={true}
                title="Delete?"
                description="Permanent."
                isConfirming={false}
                onConfirm={onConfirm}
                onCancel={onCancel}
            />,
        );
        const dialog = screen.getByRole("dialog");

        // Backdrop click triggers onCancel
        fireEvent.click(dialog);
        expect(onCancel).toHaveBeenCalledTimes(1);

        // Native cancel event triggers onCancel
        fireEvent(dialog, new Event("cancel", { cancelable: true }));
        expect(onCancel).toHaveBeenCalledTimes(2);

        // While confirming, Escape and backdrop do NOT cancel
        rerender(
            <ConfirmDialog
                open={true}
                title="Delete?"
                description="Permanent."
                isConfirming={true}
                onConfirm={onConfirm}
                onCancel={onCancel}
            />,
        );
        fireEvent.click(dialog);
        fireEvent(dialog, new Event("cancel", { cancelable: true }));
        expect(onCancel).toHaveBeenCalledTimes(2);

        // Closing closes native dialog
        rerender(
            <ConfirmDialog
                open={false}
                title="Delete?"
                description="Permanent."
                isConfirming={false}
                onConfirm={onConfirm}
                onCancel={onCancel}
            />,
        );
        expect(dialog).not.toHaveAttribute("open");
    });

    it("covers ContentBoundary widget retry and page reload", () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const reloadMock = vi.fn();
        vi.stubGlobal("location", { ...window.location, reload: reloadMock });

        let shouldThrow = true;
        function Bomb() {
            if (shouldThrow) throw new Error("kaboom");
            return <div>Recovered Panel</div>;
        }

        const { unmount } = render(
            <ContentBoundary widget>
                <Bomb />
            </ContentBoundary>,
        );
        expect(
            screen.getByText("This panel couldn’t load."),
        ).toBeInTheDocument();
        shouldThrow = false;
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(screen.getByText("Recovered Panel")).toBeInTheDocument();
        unmount();

        shouldThrow = true;
        render(
            <ContentBoundary>
                <Bomb />
            </ContentBoundary>,
        );
        expect(
            screen.getByText("This page couldn’t load."),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(reloadMock).toHaveBeenCalledTimes(1);
    });

    it("covers EvidenceBackLink navigation sources", () => {
        render(
            <MemoryRouter
                initialEntries={[
                    {
                        pathname: "/monitors/m1",
                        state: { source: "dashboard" },
                    },
                    {
                        pathname: "/monitors/m2",
                        state: { incidentId: "inc 1" },
                    },
                    {
                        pathname: "/monitors/m3",
                        state: { listSearch: "page=2" },
                    },
                ]}
                initialIndex={0}
            >
                <Routes>
                    <Route
                        path="/monitors/:id"
                        element={<EvidenceBackLink collection="monitors" />}
                    />
                </Routes>
            </MemoryRouter>,
        );

        const dashLink = screen.getByRole("link", {
            name: /Back to dashboard/i,
        });
        expect(dashLink).toHaveAttribute("href", "/dashboard");
        // Ctrl-click keeps anchor navigation; normal left-click triggers navigate(-1)
        fireEvent.click(dashLink, { ctrlKey: true, button: 0 });
        fireEvent.click(dashLink, { button: 0 });

        const { unmount } = render(
            <MemoryRouter
                initialEntries={[
                    {
                        pathname: "/monitors/m2",
                        state: { incidentId: "inc 1" },
                    },
                ]}
            >
                <EvidenceBackLink collection="monitors" />
            </MemoryRouter>,
        );
        expect(
            screen.getByRole("link", { name: /Back to incident/i }),
        ).toHaveAttribute("href", "/incidents/inc%201");
        unmount();

        const { unmount: unmountInc } = render(
            <MemoryRouter
                initialEntries={[
                    {
                        pathname: "/incidents/i1",
                        state: { listSearch: "status=open" },
                    },
                ]}
            >
                <EvidenceBackLink collection="incidents" />
            </MemoryRouter>,
        );
        expect(
            screen.getByRole("link", { name: /Back to incidents/i }),
        ).toHaveAttribute("href", "/incidents?status=open");
        unmountInc();

        render(
            <MemoryRouter initialEntries={["/monitors/m4"]}>
                <EvidenceBackLink collection="monitors" />
            </MemoryRouter>,
        );
        fireEvent.click(
            screen.getByRole("link", { name: /Back to monitors/i }),
            {
                button: 0,
            },
        );
    });

    it("covers GoogleSignInButton configured SDK, script errors, callbacks, and fallback", () => {
        const onSuccess = vi.fn();
        const onError = vi.fn();

        // Fallback mode (signup_with and default continue_with)
        vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");
        const { unmount } = render(
            <>
                <GoogleSignInButton
                    onSuccess={onSuccess}
                    onError={onError}
                    textType="signup_with"
                />
                <GoogleSignInButton onSuccess={onSuccess} onError={onError} />
            </>,
        );
        fireEvent.click(screen.getByText("Sign up with Google"));
        fireEvent.click(screen.getByText("Continue with Google"));
        expect(onError).toHaveBeenCalledWith(
            expect.stringContaining("Google Client ID is not configured"),
        );
        unmount();

        // Script load & unavailable error when window.google not present yet
        vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "google-client-1");
        const { unmount: unmountScript } = render(
            <GoogleSignInButton onSuccess={onSuccess} onError={onError} />,
        );
        const script = document.querySelector<HTMLScriptElement>(
            "#google-identity-client",
        )!;
        expect(script).toBeTruthy();

        // Re-render another button while script tag already exists in <head> + load without google + error
        const { unmount: unmountSecond } = render(
            <GoogleSignInButton onSuccess={onSuccess} onError={onError} />,
        );
        fireEvent(script, new Event("load"));
        fireEvent(script, new Event("error"));
        expect(onError).toHaveBeenCalledWith(
            "Google sign-in is unavailable. You can still sign in with email.",
        );
        unmountSecond();
        unmountScript();

        // Configured SDK immediately present -> initialize + renderButton + callback cases
        let capturedCallback!: (res: { credential: string }) => void;
        const initialize = vi.fn(
            (opts: { callback: (r: { credential: string }) => void }) => {
                capturedCallback = opts.callback;
            },
        );
        const renderButton = vi.fn();
        window.google = {
            accounts: { id: { initialize, renderButton, prompt: vi.fn() } },
        };

        const mounted = render(
            <GoogleSignInButton
                onSuccess={onSuccess}
                onError={onError}
                disabled={false}
            />,
        );
        capturedCallback({ credential: "jwt-123" });
        expect(onSuccess).toHaveBeenCalledWith("jwt-123");
        capturedCallback({ credential: "" });
        expect(onError).toHaveBeenCalledWith(
            "No credential returned from Google.",
        );

        // Disabled suppresses callback
        mounted.rerender(
            <GoogleSignInButton
                onSuccess={onSuccess}
                onError={onError}
                disabled={true}
            />,
        );
        capturedCallback({ credential: "ignored" });
        expect(onSuccess).toHaveBeenCalledTimes(1);
        mounted.unmount();
        // Unmounted guard suppresses callback
        capturedCallback({ credential: "after-unmount" });
        expect(onSuccess).toHaveBeenCalledTimes(1);

        // Initialize throws Error vs string
        window.google.accounts.id.initialize = () => {
            throw new Error("init failed");
        };
        const errMount = render(
            <GoogleSignInButton onSuccess={onSuccess} onError={onError} />,
        );
        expect(onError).toHaveBeenCalledWith("init failed");
        errMount.unmount();

        window.google.accounts.id.initialize = () => {
            throw "non-error-init";
        };
        render(<GoogleSignInButton onSuccess={onSuccess} onError={onError} />);
        expect(onError).toHaveBeenCalledWith(
            "Failed to initialize Google Sign-In.",
        );

        // renderButton Error + non-Error + matchMedia dark fallback + missing ResizeObserver/MutationObserver
        const origResize = window.ResizeObserver;
        const origMutation = window.MutationObserver;
        vi.stubGlobal("ResizeObserver", undefined);
        vi.stubGlobal("MutationObserver", undefined);
        vi.stubGlobal("matchMedia", () => ({
            matches: true,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        }));
        delete document.documentElement.dataset.theme;
        window.google.accounts.id.initialize = vi.fn();
        window.google.accounts.id.renderButton = () => {
            throw new Error("renderButton failed");
        };
        const rErr1 = render(
            <GoogleSignInButton onSuccess={onSuccess} onError={onError} />,
        );
        expect(onError).toHaveBeenCalledWith("renderButton failed");
        rErr1.unmount();

        window.google.accounts.id.renderButton = () => {
            throw "raw render error";
        };
        const rErr2 = render(
            <GoogleSignInButton onSuccess={onSuccess} onError={onError} />,
        );
        expect(onError).toHaveBeenCalledWith(
            "Failed to initialize Google Sign-In.",
        );
        rErr2.unmount();
        vi.stubGlobal("ResizeObserver", origResize);
        vi.stubGlobal("MutationObserver", origMutation);
    });

    it("covers HealthStatus ok/error fallback and Identity ThemePicker / PublicHeader", async () => {
        // 1. Healthy response without explicit status -> "ok" fallback (before fake timers)
        vi.stubGlobal(
            "fetch",
            vi.fn(
                async () => new Response(JSON.stringify({}), { status: 200 }),
            ),
        );
        const okClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        });
        const okView = render(
            <QueryClientProvider client={okClient}>
                <MemoryRouter>
                    <HealthStatus />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(await okView.findByText("ok")).toBeInTheDocument();
        okView.unmount();

        // 2. Failing health + ThemePicker double switch before deferred RAF flushes
        vi.useFakeTimers();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("down", { status: 503 })),
        );
        const client = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        });

        const rafQueue: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            rafQueue.push(cb);
            return rafQueue.length;
        });
        const setItemSpy = vi
            .spyOn(Storage.prototype, "setItem")
            .mockImplementation(() => {
                throw new Error("quota");
            });

        render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <PublicHeader />
                    <ThemePicker />
                    <HealthStatus />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        const select = screen.getByLabelText("Color theme");
        fireEvent.change(select, { target: { value: "light" } });
        fireEvent.change(select, { target: { value: "dark" } });
        while (rafQueue.length > 0) rafQueue.shift()!(0);
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(document.documentElement.dataset.themeSwitching).toBeUndefined();
        expect(setItemSpy).toHaveBeenCalled();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(7000);
        });
        expect(screen.getByText("unavailable")).toBeInTheDocument();
    });

    it("covers InteractionEffects pointer magnet, leave, scroll, and invalid form", () => {
        // Without matchMedia -> early return guard
        vi.stubGlobal("matchMedia", undefined);
        const noMedia = render(<InteractionEffects />);
        noMedia.unmount();

        vi.stubGlobal(
            "matchMedia",
            vi.fn(() => ({ matches: true }) as unknown as MediaQueryList),
        );
        const rafs: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            rafs.push(cb);
            return rafs.length;
        });
        const animateSpy = vi.fn(() => ({ id: "" }));

        render(
            <>
                <InteractionEffects />
                <form>
                    <input name="email" defaultValue="bad" />
                    <button type="submit" className="action-primary">
                        Submit
                    </button>
                    <button type="button" className="action-primary">
                        AltPrimary
                    </button>
                    <button type="button" className="action-primary" disabled>
                        Disabled
                    </button>
                    <button type="button" className="action-primary">
                        ZeroBounds
                    </button>
                </form>
                <div data-testid="plain">Plain</div>
            </>,
        );

        const submitBtn = screen.getByRole("button", { name: "Submit" });
        const altBtn = screen.getByRole("button", { name: "AltPrimary" });
        const disabledBtn = screen.getByRole("button", { name: "Disabled" });
        const zeroBtn = screen.getByRole("button", { name: "ZeroBounds" });
        submitBtn.animate = animateSpy as never;
        submitBtn.getAnimations = () => [];
        submitBtn.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 100, height: 40 }) as DOMRect;
        altBtn.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 100, height: 40 }) as DOMRect;
        zeroBtn.getBoundingClientRect = () =>
            ({ left: 0, top: 0, width: 0, height: 0 }) as DOMRect;

        // Touch event & zero bounds are ignored safely
        fireEvent(
            zeroBtn,
            Object.assign(new MouseEvent("pointermove", { bubbles: true }), {
                pointerType: "touch",
            }),
        );
        fireEvent(
            zeroBtn,
            Object.assign(new MouseEvent("pointermove", { bubbles: true }), {
                pointerType: "mouse",
            }),
        );

        // Two pointermoves before RAF executes, plus RAF flush while active
        fireEvent(
            submitBtn,
            Object.assign(
                new MouseEvent("pointermove", {
                    bubbles: true,
                    clientX: 70,
                    clientY: 20,
                }),
                {
                    pointerType: "mouse",
                },
            ),
        );
        fireEvent(
            submitBtn,
            Object.assign(
                new MouseEvent("pointermove", {
                    bubbles: true,
                    clientX: 80,
                    clientY: 20,
                }),
                {
                    pointerType: "mouse",
                },
            ),
        );
        while (rafs.length > 0) rafs.shift()!(0);
        expect(submitBtn.style.getPropertyValue("--mx")).toBe("70%");

        // Moving onto another primary button while RAF is still queued clears active before RAF runs
        fireEvent(
            altBtn,
            Object.assign(
                new MouseEvent("pointermove", {
                    bubbles: true,
                    clientX: 50,
                    clientY: 20,
                }),
                {
                    pointerType: "mouse",
                },
            ),
        );
        // Move to disabled before RAF runs -> active becomes null so RAF sees active !== target
        fireEvent(
            disabledBtn,
            Object.assign(new MouseEvent("pointermove", { bubbles: true }), {
                pointerType: "mouse",
            }),
        );
        while (rafs.length > 0) rafs.shift()!(0);
        expect(submitBtn.style.getPropertyValue("--mx")).toBe("");

        // Pointer out onto child inside active (stays open) then outside -> clears; pointerout when active is null (ignored)
        fireEvent(
            submitBtn,
            Object.assign(
                new MouseEvent("pointermove", {
                    bubbles: true,
                    clientX: 50,
                    clientY: 20,
                }),
                {
                    pointerType: "mouse",
                },
            ),
        );
        while (rafs.length > 0) rafs.shift()!(0);
        fireEvent(
            submitBtn,
            new MouseEvent("pointerout", {
                bubbles: true,
                relatedTarget: submitBtn,
            }),
        );
        fireEvent(
            submitBtn,
            new MouseEvent("pointerout", {
                bubbles: true,
                relatedTarget: screen.getByTestId("plain"),
            }),
        );
        expect(submitBtn.style.getPropertyValue("--mx")).toBe("");
        fireEvent(
            submitBtn,
            new MouseEvent("pointerout", {
                bubbles: true,
                relatedTarget: screen.getByTestId("plain"),
            }),
        );

        fireEvent(window, new Event("scroll"));
        // Invalid on form triggers animation; repeated invalid when animation already exists skips duplicate; invalid when unsupported or outside form returns early
        fireEvent(
            screen.getByRole("textbox"),
            new Event("invalid", { bubbles: false }),
        );
        expect(animateSpy).toHaveBeenCalledTimes(1);
        submitBtn.getAnimations = () => [
            { id: "invalid-submit" } as unknown as Animation,
        ];
        fireEvent(
            screen.getByRole("textbox"),
            new Event("invalid", { bubbles: false }),
        );
        expect(animateSpy).toHaveBeenCalledTimes(1);
        fireEvent(document, new Event("invalid", { bubbles: false }));
        const outsideInput = document.createElement("input");
        document.body.appendChild(outsideInput);
        fireEvent(outsideInput, new Event("invalid", { bubbles: false }));
    });

    it("covers LazyDemo and useLandingMotion intersection observers and fallbacks", async () => {
        const ioCallbacks: IntersectionObserverCallback[] = [];
        const disconnectSpy = vi.fn();
        const unobserveSpy = vi.fn();

        class MockIO {
            constructor(cb: IntersectionObserverCallback) {
                ioCallbacks.push(cb);
            }
            observe = vi.fn();
            unobserve = unobserveSpy;
            disconnect = disconnectSpy;
        }
        vi.stubGlobal("IntersectionObserver", MockIO);
        vi.stubGlobal(
            "matchMedia",
            vi.fn(() => ({ matches: false }) as unknown as MediaQueryList),
        );

        function MotionBox() {
            const ref = useLandingMotion();
            return (
                <div ref={ref as never}>
                    <span data-reveal data-testid="reveal-item">
                        Reveal
                    </span>
                </div>
            );
        }

        const { unmount } = render(
            <>
                <LazyDemo />
                <MotionBox />
            </>,
        );

        // Trigger non-intersecting first, then intersecting separately so LazyDemo ([entry]) also sees isIntersecting=true
        const item = screen.getByTestId("reveal-item");
        for (const cb of ioCallbacks) {
            await act(async () => {
                cb(
                    [
                        {
                            isIntersecting: false,
                            target: item,
                        } as unknown as IntersectionObserverEntry,
                    ],
                    {} as IntersectionObserver,
                );
                cb(
                    [
                        {
                            isIntersecting: true,
                            target: item,
                        } as unknown as IntersectionObserverEntry,
                    ],
                    {} as IntersectionObserver,
                );
            });
        }
        expect(item).toHaveClass("revealed");
        expect(await screen.findByText("Monitor explorer")).toBeInTheDocument();
        unmount();
        expect(disconnectSpy).toHaveBeenCalled();

        // Fallback when IntersectionObserver is undefined (covers both LazyDemo and useLandingMotion)
        vi.stubGlobal("IntersectionObserver", undefined);
        render(
            <>
                <LazyDemo />
                <MotionBox />
            </>,
        );
        expect(
            (await screen.findAllByText("Monitor explorer")).length,
        ).toBeGreaterThanOrEqual(1);

        // Prefers-reduced-motion early return in useLandingMotion
        vi.stubGlobal(
            "matchMedia",
            vi.fn(() => ({ matches: true }) as unknown as MediaQueryList),
        );
        render(<MotionBox />);
    });

    it("covers ProtectedRoute, GuestRoute, ErrorNotice clipboard copy, and TickNumber", async () => {
        clearTokens();
        render(
            <MemoryRouter initialEntries={["/private"]}>
                <Routes>
                    <Route element={<ProtectedRoute />}>
                        <Route path="/private" element={<div>Secret</div>} />
                    </Route>
                    <Route path="/login" element={<div>Login Gate</div>} />
                </Routes>
            </MemoryRouter>,
        );
        expect(screen.getByText("Login Gate")).toBeInTheDocument();

        startSession("tok", "ref");
        render(
            <MemoryRouter initialEntries={["/private"]}>
                <Routes>
                    <Route element={<ProtectedRoute />}>
                        <Route path="/private" element={<div>Secret</div>} />
                    </Route>
                    <Route path="/login" element={<div>Login Gate 2</div>} />
                </Routes>
            </MemoryRouter>,
        );
        expect(screen.getByText("Secret")).toBeInTheDocument();
        render(
            <MemoryRouter initialEntries={["/guest"]}>
                <Routes>
                    <Route element={<GuestRoute />}>
                        <Route path="/guest" element={<div>Guest</div>} />
                    </Route>
                    <Route path="/dashboard" element={<div>Dash Dest</div>} />
                </Routes>
            </MemoryRouter>,
        );
        expect(screen.getByText("Dash Dest")).toBeInTheDocument();

        const writeText = vi
            .fn()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error("denied"));
        vi.stubGlobal("navigator", {
            ...navigator,
            clipboard: { writeText },
        });
        vi.stubGlobal(
            "matchMedia",
            vi.fn(() => ({ matches: true }) as unknown as MediaQueryList),
        );
        HTMLElement.prototype.animate = vi.fn(
            () => ({ cancel: vi.fn() }) as unknown as Animation,
        );

        const { rerender } = render(
            <>
                <ErrorNotice
                    title="Oops"
                    description="Details"
                    error={{ requestId: "REQ-99" }}
                />
                <TickNumber value={10} />
            </>,
        );

        const copyBtn = screen.getByRole("button", { name: "Copy error ID" });
        await act(async () => {
            fireEvent.click(copyBtn);
        });
        expect(copyBtn).toHaveTextContent("Copied");

        await act(async () => {
            fireEvent.click(copyBtn);
        });
        expect(
            screen.getByText("Select the reference to copy it."),
        ).toBeInTheDocument();

        rerender(
            <>
                <ErrorNotice title="Oops" />
                <TickNumber value={25} />
            </>,
        );
        expect(screen.getByText("25")).toBeInTheDocument();
    });

    it("covers RoutePrefetch, routeResources warmRoute/prepareRoute, Toast, and useToast", async () => {
        vi.useFakeTimers();
        const client = makeClient();
        vi.stubGlobal(
            "fetch",
            vi.fn(
                async () =>
                    new Response(
                        JSON.stringify({
                            items: [],
                            total: 0,
                            monitors: [],
                            summary: { open_incidents: 0 },
                        }),
                        { status: 200 },
                    ),
            ),
        );

        // warmRoute across public, unauth, dashboard, monitors, monitor detail, session switch
        await warmRoute(
            new URL("http://localhost/login"),
            client,
            null,
            () => null,
        );
        await warmRoute(
            new URL("http://localhost/signup"),
            client,
            null,
            () => null,
        );
        await warmRoute(
            new URL("http://localhost/verify-email"),
            client,
            null,
            () => null,
        );
        await warmRoute(
            new URL("http://localhost/forgot-password"),
            client,
            null,
            () => null,
        );
        await warmRoute(
            new URL("http://localhost/reset-password"),
            client,
            null,
            () => null,
        );
        await warmRoute(
            new URL("http://localhost/dashboard"),
            client,
            null,
            () => null,
        );
        await warmRoute(
            new URL("http://localhost/dashboard"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/monitors"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/monitors?page=2"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/monitors/m1"),
            client,
            "s1",
            () => "s2",
        );
        await warmRoute(
            new URL("http://localhost/incidents"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/incidents/i1"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/channels"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/channels/new"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/monitors/new"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/monitors/m-detail-1"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/login"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/monitors?page=abc"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/dashboard"),
            client,
            "s1",
            () => "s2",
        );
        await warmRoute(
            new URL("http://localhost/monitors"),
            client,
            "s1",
            () => "s2",
        );
        await warmRoute(
            new URL("http://localhost/unknown-path"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/members"),
            client,
            "s1",
            () => "s1",
        );
        await warmRoute(
            new URL("http://localhost/profile"),
            client,
            "s1",
            () => "s1",
        );
        prepareRoute("/login", false);
        prepareRoute("/login", true);
        prepareRoute("/dashboard", true);
        prepareRoute("/dashboard", false);
        prepareRoute("/unknown", true);

        const loginRejectSpy = vi
            .spyOn(routes, "login")
            .mockRejectedValueOnce(new Error("chunk-fail"));
        prepareRoute("/login", false);
        const dashRejectSpy = vi
            .spyOn(routes, "dashboard")
            .mockRejectedValueOnce(new Error("dash-chunk-fail"));
        prepareRoute("/dashboard", true);
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        loginRejectSpy.mockRestore();
        dashRejectSpy.mockRestore();

        const origMatches = HTMLAnchorElement.prototype.matches;
        let hoverState = true;
        const matchesSpy = vi
            .spyOn(HTMLAnchorElement.prototype, "matches")
            .mockImplementation(function (
                this: HTMLAnchorElement,
                selector: string,
            ) {
                if (selector === ":hover") return hoverState;
                return origMatches.call(this, selector);
            });

        startSession("t", "r");
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter>
                    <RoutePrefetch />
                    <a href="/monitors">Monitors</a>
                    <a href="/dashboard">DashboardLink</a>
                    <a href="/">{""}SamePath</a>
                    <a href="/monitors" aria-current="page">
                        Current
                    </a>
                    <a href="/external.pdf" download="f.pdf">
                        Download
                    </a>
                    <a href="https://other.example.com/path">External</a>
                </MemoryRouter>
            </QueryClientProvider>,
        );

        const monLink = screen.getByRole("link", { name: "Monitors" });
        const dashPrefetchLink = screen.getByRole("link", {
            name: "DashboardLink",
        });
        fireEvent.focusIn(monLink);
        fireEvent.pointerOver(monLink);
        vi.advanceTimersByTime(100);
        expect(matchesSpy).toHaveBeenCalled();

        // Pointer over with :hover=false and with warmRoute throwing (triggers catch line 29)
        hoverState = false;
        fireEvent.pointerOver(dashPrefetchLink);
        vi.advanceTimersByTime(100);

        const errDashSpy = vi
            .spyOn(routes, "dashboard")
            .mockRejectedValueOnce(new Error("prefetch err"));
        fireEvent.focusIn(dashPrefetchLink);
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        errDashSpy.mockRestore();

        fireEvent.pointerOver(document);
        fireEvent.focusIn(screen.getByRole("link", { name: "SamePath" }));
        fireEvent.focusIn(screen.getByRole("link", { name: "Current" }));
        fireEvent.focusIn(screen.getByRole("link", { name: "Download" }));
        fireEvent.focusIn(screen.getByRole("link", { name: "External" }));

        // Toast + useToast
        vi.useRealTimers();
        function ToastHarness() {
            const { toasts, addToast, dismissToast } = useToast();
            return (
                <>
                    <button
                        type="button"
                        onClick={() => {
                            addToast("One", "info");
                            addToast("Two", "error", {
                                label: "Undo",
                                run: vi.fn(),
                            });
                            addToast("Three", "success");
                            addToast("Four", "info");
                            addToast("Five", "info");
                            addToast("Six", "info");
                        }}
                    >
                        Add Six
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            if (toasts[0]) dismissToast(toasts[0].id);
                        }}
                    >
                        Dismiss First
                    </button>
                    <ToastContainer toasts={toasts} onDismiss={dismissToast} />
                </>
            );
        }

        const dismiss = vi.fn();
        const actionRun = vi.fn();
        const toasts: ToastMessage[] = [
            { id: "1", message: "Saved", variant: "success" },
            {
                id: "2",
                message: "Error occurred",
                variant: "error",
                action: { label: "Retry", run: actionRun },
            },
            { id: "3", message: "FYI", variant: "info" },
        ];
        vi.useFakeTimers();
        render(
            <>
                <ToastHarness />
                <ToastContainer toasts={toasts} onDismiss={dismiss} />
            </>,
        );

        fireEvent.click(screen.getByRole("button", { name: "Add Six" }));
        // Caps at 5 toasts from ToastHarness + 3 external toasts = 8
        expect(screen.getAllByTestId("toast")).toHaveLength(8);
        fireEvent.click(screen.getByRole("button", { name: "Dismiss First" }));
        expect(screen.getAllByTestId("toast")).toHaveLength(7);

        // Auto-dismiss timer triggers onDismiss for Saved/FYI/action after 4500ms
        await act(async () => {
            await vi.advanceTimersByTimeAsync(9500);
        });
        expect(dismiss).toHaveBeenCalledWith("1");
        vi.useRealTimers();

        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        expect(actionRun).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledWith("2");

        const savedToast = screen
            .getByText("Saved")
            .closest("[data-testid='toast']")!;
        // TouchEnd without TouchStart -> early return, vertical swipe -> ignored, horizontal -> dismissed
        fireEvent.touchEnd(savedToast, {
            changedTouches: [{ clientX: 80, clientY: 0 }],
        });
        fireEvent.touchStart(savedToast, {
            touches: [{ clientX: 0, clientY: 0 }],
        });
        fireEvent.touchEnd(savedToast, {
            changedTouches: [{ clientX: 10, clientY: 90 }],
        });
        fireEvent.touchStart(savedToast, {
            touches: [{ clientX: 0, clientY: 0 }],
        });
        fireEvent.touchEnd(savedToast, {
            changedTouches: [{ clientX: 80, clientY: 0 }],
        });
        expect(dismiss).toHaveBeenCalledWith("1");

        const infoToast = screen
            .getByText("FYI")
            .closest("[data-testid='toast']")!;
        fireEvent.touchStart(infoToast, {
            touches: [{ clientX: 0, clientY: 0 }],
        });
        fireEvent.touchCancel(infoToast);
        fireEvent.click(
            infoToast.querySelector(
                "button[aria-label='Dismiss notification']",
            )!,
        );
        expect(dismiss).toHaveBeenCalledWith("3");
    });
});
