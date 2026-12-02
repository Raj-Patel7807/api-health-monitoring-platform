import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as authApi from "../../lib/authApi";
import * as channelsApi from "../../lib/channelsApi";
import * as membersApi from "../../lib/membersApi";
import { clearTokens, startSession } from "../../lib/auth";
import { App } from "../App";
import { ChannelFormPage } from "./ChannelFormPage";
import { ChannelsPage } from "./ChannelsPage";
import { LoginPage } from "./LoginPage";
import { MembersPage } from "./MembersPage";
import PasswordRecoveryPage from "./PasswordRecoveryPage";
import { ProfilePage } from "./ProfilePage";
import { SignupPage } from "./SignupPage";
import { VerifyEmailPage } from "./VerifyEmailPage";

function makeClient() {
    return new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
}

function jsonResp(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

describe("frontend pages coverage part 1 (App + Auth + Channels + Members + Profile)", () => {
    afterEach(() => {
        clearTokens();
        localStorage.clear();
        delete window.google;
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it("covers App MissingPage and WriteAccess states", async () => {
        // 1. MissingPage unauthenticated -> Go to homepage
        clearTokens();
        const { unmount } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/does-not-exist"]}>
                    <App />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(
            await screen.findByRole("link", { name: "Go to homepage" }),
        ).toHaveAttribute("href", "/");
        unmount();

        // 2. MissingPage authenticated -> Open dashboard
        startSession("tok", "ref");
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("err", { status: 500 })),
        );
        const { unmount: u2 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/missing-auth"]}>
                    <App />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(
            await screen.findByRole("link", { name: "Open dashboard" }),
        ).toHaveAttribute("href", "/dashboard");
        u2();

        // 3. WriteAccess error + retry -> read_only restriction
        let meAttempt = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input).includes("/auth/me")) {
                    meAttempt++;
                    // useCurrentRole specifies retry: 1, so fail both initial attempt and retry
                    if (meAttempt <= 2)
                        return new Response("fail", { status: 500 });
                    return jsonResp({
                        id: "u1",
                        email: "ro@example.com",
                        full_name: "Reader",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "read_only" },
                    });
                }
                return jsonResp({ items: [] });
            }),
        );
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels"]}>
                    <App />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(
            await screen.findByText("Couldn’t load your team permissions."),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(
            await screen.findByText(/An admin or operator role is required/i),
        ).toBeInTheDocument();

        // 4. Lazy recovery routes in App
        clearTokens();
        const { unmount: uForgotApp } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/forgot-password"]}>
                    <App />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(
            await screen.findByRole("heading", { name: "Forgot password?" }),
        ).toBeInTheDocument();
        uForgotApp();
    });

    it("covers LoginPage Google OAuth, unverified resend, and errors", async () => {
        vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "client-id-1");
        let googleCb!: (r: { credential: string }) => void;
        window.google = {
            accounts: {
                id: {
                    initialize: (opts) => {
                        googleCb = opts.callback;
                    },
                    renderButton: vi.fn(),
                    prompt: vi.fn(),
                },
            },
        };

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResp({ detail: "Email has not been verified" }, 403),
                )
                .mockResolvedValueOnce(
                    jsonResp({ detail: "Resend error" }, 429),
                )
                .mockResolvedValueOnce(
                    jsonResp({ message: "Verification email resent!" }, 200),
                )
                .mockResolvedValueOnce(
                    jsonResp({ detail: "Google token invalid" }, 401),
                )
                .mockResolvedValueOnce(
                    jsonResp(
                        { access_token: "acc", refresh_token: "ref" },
                        200,
                    ),
                ),
        );

        render(
            <MemoryRouter initialEntries={["/login"]}>
                <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route
                        path="/dashboard"
                        element={<div>Dashboard Reached</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );

        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "alice@example.com" },
        });
        fireEvent.paste(screen.getByLabelText("Email"), {
            clipboardData: { getData: () => "  alice@example.com  " },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
            target: { value: "secret123" },
        });
        fireEvent.submit(
            screen.getByRole("button", { name: "Log in" }).closest("form")!,
        );

        const resendBtn = await screen.findByRole("button", {
            name: "Resend verification email",
        });

        // Empty email guard on resend
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "" },
        });
        fireEvent.click(resendBtn);
        expect(
            screen.getByText(/Please enter your email address/i),
        ).toBeInTheDocument();

        // Resend error then success
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "alice@example.com" },
        });
        fireEvent.click(resendBtn);
        await screen.findByText("Resend error");

        fireEvent.click(resendBtn);
        await screen.findByText("Verification email resent!");

        await act(async () => {
            googleCb({ credential: "" });
        });
        await screen.findByText("No credential returned from Google.");

        await act(async () => {
            googleCb({ credential: "bad-google" });
        });
        await screen.findByText("Google token invalid");

        await act(async () => {
            googleCb({ credential: "ok-google" });
        });
        await screen.findByText("Dashboard Reached");

        // Password login 200 -> /dashboard (L30), "unverified" (L37), double-submit guard (L23), non-Error catches (L33, L55, L79)
        let resolveSlowLogin!: () => void;
        vi.spyOn(authApi, "login")
            .mockRejectedValueOnce("raw-login-err")
            .mockRejectedValueOnce(new Error("Account unverified"))
            .mockImplementationOnce(
                () =>
                    new Promise<void>((r) => {
                        resolveSlowLogin = r;
                    }),
            );
        vi.spyOn(authApi, "resendVerification").mockRejectedValueOnce(
            "raw-resend-err",
        );
        vi.spyOn(authApi, "loginWithGoogle").mockRejectedValueOnce(
            "raw-google-err",
        );

        render(
            <MemoryRouter initialEntries={["/login"]}>
                <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route
                        path="/dashboard"
                        element={<div>Login Password Dash</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        const pwForm2 = screen
            .getByRole("button", { name: "Log in" })
            .closest("form")!;
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "alice@example.com" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
            target: { value: "secret123" },
        });
        fireEvent.submit(pwForm2);
        await screen.findByText("Something went wrong.");

        fireEvent.submit(pwForm2);
        const resend2 = await screen.findByRole("button", {
            name: "Resend verification email",
        });
        fireEvent.click(resend2);
        await screen.findByText("Could not resend verification email.");

        await act(async () => {
            googleCb({ credential: "bad-non-err" });
        });
        await screen.findByText("Google login failed.");

        // Submit twice while pending (L23), then resolve (L30)
        fireEvent.submit(pwForm2);
        fireEvent.submit(pwForm2);
        await act(async () => {
            resolveSlowLogin();
        });
        await screen.findByText("Login Password Dash");
    });

    it("covers SignupPage validation, Google OAuth, immediate token nav, and resend", async () => {
        vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "client-id-1");
        let googleCb!: (r: { credential: string }) => void;
        window.google = {
            accounts: {
                id: {
                    initialize: (opts) => {
                        googleCb = opts.callback;
                    },
                    renderButton: vi.fn(),
                    prompt: vi.fn(),
                },
            },
        };

        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResp(
                        {
                            message: "Verify",
                            email: "new@example.com",
                            is_email_verified: false,
                        },
                        201,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResp({ message: "Sent again!" }, 200),
                )
                .mockResolvedValueOnce(new Response("rate", { status: 500 })),
        );

        const { unmount } = render(
            <MemoryRouter initialEntries={["/signup"]}>
                <Routes>
                    <Route path="/signup" element={<SignupPage />} />
                    <Route
                        path="/monitors"
                        element={<div>Monitors Dest</div>}
                    />
                    <Route
                        path="/dashboard"
                        element={<div>Dashboard Dest</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );

        const form = screen
            .getByRole("button", { name: "Sign up" })
            .closest("form")!;

        // Empty fullName validation
        fireEvent.change(screen.getByLabelText("Full name"), {
            target: { value: "   " },
        });
        fireEvent.submit(form);
        expect(screen.getByText("Enter your full name.")).toBeInTheDocument();

        // Whitespace password validation
        fireEvent.change(screen.getByLabelText("Full name"), {
            target: { value: "Alice" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
            target: { value: "        " },
        });
        fireEvent.submit(form);
        expect(
            screen.getByText(
                "Your password must contain a non-space character.",
            ),
        ).toBeInTheDocument();

        // Submit valid signup -> Verify email card -> Resend success + failure
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "new@example.com" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
            target: { value: "ValidPassword123!" },
        });
        fireEvent.change(screen.getByLabelText("Team name"), {
            target: { value: "Ops Team" },
        });
        fireEvent.submit(form);

        await screen.findByText("Verify your email");
        fireEvent.click(
            screen.getByRole("button", { name: "Resend verification link" }),
        );
        await screen.findByText("Sent again!");
        fireEvent.click(
            screen.getByRole("button", { name: "Resend verification link" }),
        );
        await screen.findByText(/temporarily unavailable/i);
        unmount();

        // Paste email triggers pasteTrimmed (line 198), empty/error handling, Google errors, immediate token nav
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(
                    jsonResp({ detail: "Signup blocked" }, 400),
                )
                .mockResolvedValueOnce(
                    jsonResp(
                        { access_token: "s-acc", refresh_token: "s-ref" },
                        201,
                    ),
                )
                .mockResolvedValueOnce(
                    jsonResp({ detail: "Google signup denied" }, 401),
                )
                .mockResolvedValueOnce(
                    jsonResp(
                        { access_token: "g-acc", refresh_token: "g-ref" },
                        200,
                    ),
                ),
        );
        const { unmount: uSignup2 } = render(
            <MemoryRouter initialEntries={["/signup"]}>
                <Routes>
                    <Route path="/signup" element={<SignupPage />} />
                    <Route
                        path="/dashboard"
                        element={<div>Dash From Google</div>}
                    />
                    <Route
                        path="/monitors"
                        element={<div>Monitors Immediate</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        fireEvent.paste(screen.getByLabelText("Email"), {
            clipboardData: { getData: () => "  fast@example.com  " },
        });
        fireEvent.change(screen.getByLabelText("Full name"), {
            target: { value: "Fast User" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
            target: { value: "ValidPass123!" },
        });
        const form2 = screen
            .getByRole("button", { name: "Sign up" })
            .closest("form")!;
        // First submit fails (line 52), second returns access_token -> /monitors (line 47)
        fireEvent.submit(form2);
        await screen.findByText("Signup blocked");
        fireEvent.submit(form2);
        await screen.findByText("Monitors Immediate");
        uSignup2();

        const { unmount: uSignupGoogle } = render(
            <MemoryRouter initialEntries={["/signup"]}>
                <Routes>
                    <Route path="/signup" element={<SignupPage />} />
                    <Route
                        path="/dashboard"
                        element={<div>Dash From Google</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        await act(async () => {
            googleCb({ credential: "" });
        });
        await screen.findByText("No credential returned from Google.");
        await act(async () => {
            googleCb({ credential: "bad-g-tok" });
        });
        await screen.findByText("Google signup denied");
        await act(async () => {
            googleCb({ credential: "g-id-tok" });
        });
        await screen.findByText("Dash From Google");
        uSignupGoogle();
        clearTokens();

        // SignupPage non-Error catches (L53, L68, L87), double-submit guard (L28), missing result.email fallback (L49)
        let resolveSlowSignup!: (
            r: Awaited<ReturnType<typeof authApi.signup>>,
        ) => void;
        vi.spyOn(authApi, "signup")
            .mockRejectedValueOnce("raw-signup-err")
            .mockImplementationOnce(
                () =>
                    new Promise<Awaited<ReturnType<typeof authApi.signup>>>(
                        (r) => {
                            resolveSlowSignup = r;
                        },
                    ),
            );
        vi.spyOn(authApi, "loginWithGoogle").mockRejectedValueOnce(
            "raw-google-signup-err",
        );
        vi.spyOn(authApi, "resendVerification").mockRejectedValueOnce(
            "raw-resend-signup-err",
        );

        render(
            <MemoryRouter initialEntries={["/signup"]}>
                <Routes>
                    <Route path="/signup" element={<SignupPage />} />
                </Routes>
            </MemoryRouter>,
        );
        const sForm = screen
            .getByRole("button", { name: "Sign up" })
            .closest("form")!;
        fireEvent.change(screen.getByLabelText("Full name"), {
            target: { value: "Bob" },
        });
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "bob@example.com" },
        });
        fireEvent.change(screen.getByLabelText("Password"), {
            target: { value: "ValidPassword123!" },
        });

        await act(async () => {
            googleCb({ credential: "non-err-g" });
        });
        await screen.findByText("Google signup failed.");

        fireEvent.submit(sForm);
        await screen.findByText("Something went wrong.");

        fireEvent.submit(sForm);
        await waitFor(() => expect(resolveSlowSignup).toBeTypeOf("function"));
        fireEvent.submit(sForm);
        await act(async () => {
            resolveSlowSignup({
                message: "ok",
                email: "",
                is_email_verified: false,
            });
        });
        await screen.findByText("Verify your email");
        const resendSBtn = screen.getByRole("button", {
            name: "Resend verification link",
        });
        fireEvent.click(resendSBtn);
        await screen.findByText("Failed to resend verification email.");

        let resolveSlowResend!: (msg: string) => void;
        vi.spyOn(authApi, "resendVerification").mockImplementationOnce(
            () =>
                new Promise<string>((r) => {
                    resolveSlowResend = r;
                }),
        );
        fireEvent.click(resendSBtn);
        await waitFor(() => expect(resolveSlowResend).toBeTypeOf("function"));
        fireEvent.click(resendSBtn);
        await act(async () => {
            resolveSlowResend("Verification link resent!");
        });
        await screen.findByText("Verification link resent!");
    });

    it("covers VerifyEmailPage idle resend and error/success flows", async () => {
        vi.stubGlobal(
            "fetch",
            vi
                .fn()
                .mockResolvedValueOnce(new Response("err", { status: 400 }))
                .mockResolvedValueOnce(jsonResp({ message: "Sent link!" }, 200))
                .mockResolvedValueOnce(new Response("err", { status: 500 }))
                .mockResolvedValueOnce(
                    jsonResp(
                        { access_token: "v-tok", refresh_token: "v-ref" },
                        200,
                    ),
                ),
        );

        const { unmount: uVerify1 } = render(
            <MemoryRouter initialEntries={["/verify-email?token=bad-tok"]}>
                <Routes>
                    <Route path="/verify-email" element={<VerifyEmailPage />} />
                </Routes>
            </MemoryRouter>,
        );

        await screen.findByText(/Email verification failed/i);
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "u@example.com" },
        });
        fireEvent.click(
            screen.getByRole("button", { name: "Send Verification Link" }),
        );
        await screen.findByText("Sent link!");
        fireEvent.click(
            screen.getByRole("button", { name: "Send Verification Link" }),
        );
        await screen.findByText(/temporarily unavailable/i);
        uVerify1();

        // Success flow + click dashboard CTA (L100) + same-token rerender (L29)
        const { rerender: rerenderVerify, unmount: uVerify2 } = render(
            <MemoryRouter initialEntries={["/verify-email?token=good-tok"]}>
                <Routes>
                    <Route path="/verify-email" element={<VerifyEmailPage />} />
                    <Route
                        path="/dashboard"
                        element={<div>Verify Dash Dest</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        rerenderVerify(
            <MemoryRouter initialEntries={["/verify-email?token=good-tok"]}>
                <Routes>
                    <Route path="/verify-email" element={<VerifyEmailPage />} />
                    <Route
                        path="/dashboard"
                        element={<div>Verify Dash Dest</div>}
                    />
                </Routes>
            </MemoryRouter>,
        );
        await screen.findByText(/verified/i);
        fireEvent.click(
            screen.getByRole("button", { name: /Go to Dashboard|Continue/i }),
        );
        await screen.findByText("Verify Dash Dest");
        uVerify2();

        // Non-Error catches (L43, L67) & unmount before settle (!isMounted L33, L38) + idle empty submit (L55)
        vi.spyOn(authApi, "verifyEmail").mockRejectedValueOnce(
            "verify-raw-err",
        );
        vi.spyOn(authApi, "resendVerification").mockRejectedValueOnce(
            "resend-raw-err",
        );
        const { unmount: uVerifyNonErr } = render(
            <MemoryRouter initialEntries={["/verify-email?token=raw-bad"]}>
                <Routes>
                    <Route path="/verify-email" element={<VerifyEmailPage />} />
                </Routes>
            </MemoryRouter>,
        );
        await screen.findByText(
            "Email verification failed or token has expired.",
        );
        fireEvent.change(screen.getByLabelText("Email"), {
            target: { value: "u2@example.com" },
        });
        fireEvent.click(
            screen.getByRole("button", { name: "Send Verification Link" }),
        );
        await screen.findByText("Failed to resend verification email.");
        uVerifyNonErr();

        let resolveEarly!: () => void;
        let rejectEarly!: (e: unknown) => void;
        vi.spyOn(authApi, "verifyEmail")
            .mockImplementationOnce(
                () =>
                    new Promise<void>((r) => {
                        resolveEarly = r;
                    }),
            )
            .mockImplementationOnce(
                () =>
                    new Promise<void>((_, rej) => {
                        rejectEarly = rej;
                    }),
            );
        const mEarly1 = render(
            <MemoryRouter initialEntries={["/verify-email?token=early-1"]}>
                <VerifyEmailPage />
            </MemoryRouter>,
        );
        mEarly1.unmount();
        await act(async () => {
            resolveEarly();
        });
        const mEarly2 = render(
            <MemoryRouter initialEntries={["/verify-email?token=early-2"]}>
                <VerifyEmailPage />
            </MemoryRouter>,
        );
        mEarly2.unmount();
        await act(async () => {
            rejectEarly(new Error("late"));
        });

        render(
            <MemoryRouter initialEntries={["/verify-email"]}>
                <Routes>
                    <Route path="/verify-email" element={<VerifyEmailPage />} />
                </Routes>
            </MemoryRouter>,
        );
        fireEvent.submit(
            screen
                .getByRole("button", { name: "Send Verification Link" })
                .closest("form")!,
        );
    });

    it("covers ChannelsPage list, hints, toggle error/success, delete cancel/error/success, refresh & 401", async () => {
        startSession("t", null);
        // 401 redirect first
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("unauth", { status: 401 })),
        );
        const { unmount: u401 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels"]}>
                    <Routes>
                        <Route path="/channels" element={<ChannelsPage />} />
                        <Route
                            path="/login"
                            element={<div>Channels 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Channels 401 Login");
        u401();

        startSession("t", "r");
        let chCalls = 0;
        let toggleCalls = 0;
        let chDelCalls = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "a@b.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                if (
                    url.includes("/notification-channels/c1") &&
                    init?.method === "PATCH"
                ) {
                    toggleCalls++;
                    if (toggleCalls === 1) {
                        return new Response(
                            JSON.stringify({ detail: "Toggle blocked" }),
                            { status: 400 },
                        );
                    }
                    return jsonResp({ id: "c1", is_enabled: false });
                }
                if (
                    url.includes("/notification-channels/c1") &&
                    init?.method === "DELETE"
                ) {
                    chDelCalls++;
                    if (chDelCalls === 1) {
                        return new Response(
                            JSON.stringify({ detail: "Channel busy" }),
                            { status: 400 },
                        );
                    }
                    return new Response(null, { status: 204 });
                }
                if (url.includes("/notification-channels")) {
                    chCalls++;
                    if (chCalls === 1 || chCalls === 3)
                        return new Response("fail", { status: 500 });
                    return jsonResp({
                        items: [
                            {
                                id: "c1",
                                type: "slack",
                                name: "Team Slack",
                                monitor_id: null,
                                is_enabled: true,
                                secret_display_hint: "hooks.slack.com/…/X1",
                                configuration: {},
                                created_at: "2026-01-01T00:00:00Z",
                                updated_at: "2026-01-01T00:00:00Z",
                            },
                            {
                                id: "c2",
                                type: "custom" as never,
                                name: "No Hint",
                                monitor_id: "m1",
                                is_enabled: false,
                                secret_display_hint: null,
                                configuration: {},
                                created_at: "not-date",
                                updated_at: "2026-01-01T00:00:00Z",
                            },
                        ],
                    });
                }
                return jsonResp({});
            }),
        );

        const chClient = makeClient();
        render(
            <QueryClientProvider client={chClient}>
                <MemoryRouter
                    initialEntries={[
                        {
                            pathname: "/channels",
                            state: { saveNotice: "Channel added." },
                        },
                    ]}
                >
                    <ChannelsPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Could not load channels");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText("Team Slack");
        expect(screen.getByText("—")).toBeInTheDocument();

        // Toggle fails -> then succeeds (line 79 onSuccess)
        fireEvent.click(screen.getByTestId("toggle-c1"));
        await screen.findByText("Toggle blocked");
        fireEvent.click(screen.getByTestId("toggle-c1"));
        // 3rd channels GET fails after invalidation -> cached error notice Retry (line 139)
        await screen.findByText("Couldn’t refresh channels.");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));

        // Delete cancel -> error (line 99-100) -> reopen & confirm
        fireEvent.click(screen.getByTestId("delete-c1"));
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        fireEvent.click(screen.getByTestId("delete-c1"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Channel busy");
        fireEvent.click(screen.getByTestId("delete-c1"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Channel deleted.");

        // Non-ApiError toggle/delete (L85, L103), empty list (L156), non-Error list (L148)
        vi.spyOn(channelsApi, "updateChannel").mockRejectedValueOnce(
            new Error("raw-toggle"),
        );
        fireEvent.click(screen.getByTestId("toggle-c1"));
        await screen.findByText("Could not update channel.");

        vi.spyOn(channelsApi, "deleteChannel").mockRejectedValueOnce(
            new Error("raw-del"),
        );
        fireEvent.click(screen.getByTestId("delete-c1"));
        fireEvent.click(screen.getByTestId("confirm-delete-btn"));
        await screen.findByText("Could not delete channel. Please try again.");

        // Confirm dialog with channel no longer in refreshed items (pendingDeleteChannel -> null, L65)
        fireEvent.click(screen.getByTestId("delete-c1"));
        vi.spyOn(channelsApi, "listChannels").mockResolvedValueOnce({
            items: [],
        });
        await act(async () => {
            await chClient.invalidateQueries({ queryKey: ["channels"] });
        });
        await screen.findByText("This channel will be permanently removed.");
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

        vi.spyOn(channelsApi, "listChannels")
            .mockRejectedValueOnce("non-err-ch-list")
            .mockResolvedValueOnce({ items: [] });
        const emptyChView = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <ChannelsPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await emptyChView.findByText("Could not load channels");
        fireEvent.click(emptyChView.getByRole("button", { name: "Try again" }));
        await emptyChView.findByText("No channels yet");
        emptyChView.unmount();

        // Read-only user sees plain channel name instead of edit link (L238)
        vi.restoreAllMocks();
        startSession("t-ro", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input).includes("/auth/me")) {
                    return jsonResp({
                        id: "u-ro",
                        email: "ro@b.com",
                        full_name: "RO",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "read_only" },
                    });
                }
                return jsonResp({
                    items: [
                        {
                            id: "c-ro",
                            type: "email",
                            name: "ReadOnly Mail",
                            monitor_id: null,
                            is_enabled: true,
                            secret_display_hint: "ro@b.com",
                            configuration: {},
                            created_at: "2026-01-01T00:00:00Z",
                            updated_at: "2026-01-01T00:00:00Z",
                        },
                    ],
                });
            }),
        );
        const roChView = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <ChannelsPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await roChView.findByText("ReadOnly Mail");
        expect(
            roChView.queryByRole("link", { name: "ReadOnly Mail" }),
        ).not.toBeInTheDocument();
        roChView.unmount();
    });

    it("covers ChannelFormPage create/edit modes, 422 field mapping, missing channel, errors", async () => {
        startSession("t", "r");
        // 1. Edit mode: missing channel & API error + Retry -> then loaded channel + Assigned monitor + 422
        let chGetCount = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/monitors")) {
                    return new Response("no monitors", { status: 500 });
                }
                if (
                    url.includes("/notification-channels/ch-missing") ||
                    url.includes("/notification-channels")
                ) {
                    if (init?.method === "PATCH") {
                        return new Response(
                            JSON.stringify({
                                error: {
                                    code: "VALIDATION_ERROR",
                                    message: "Invalid",
                                    details: [
                                        {
                                            loc: ["body", "secret_value"],
                                            msg: "Bad slack host",
                                        },
                                    ],
                                },
                            }),
                            { status: 422 },
                        );
                    }
                    chGetCount++;
                    if (chGetCount === 1)
                        return new Response("server err", { status: 500 });
                    return jsonResp({
                        items: [
                            {
                                id: "ch-1",
                                type: "slack",
                                name: "Prod Hook",
                                monitor_id: "m-deleted",
                                is_enabled: true,
                                secret_display_hint: "hooks.slack.com/…/ok",
                                configuration: {},
                                created_at: "2026-01-01T00:00:00Z",
                                updated_at: "2026-01-01T00:00:00Z",
                            },
                        ],
                    });
                }
                return jsonResp({});
            }),
        );

        const { unmount } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels/ch-missing/edit"]}>
                    <Routes>
                        <Route
                            path="/channels/:channelId/edit"
                            element={<ChannelFormPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Could not load channel");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText("Channel not found");
        unmount();

        // 2. Loaded edit channel with Assigned monitor + 422 server field error
        const { unmount: u2 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels/ch-1/edit"]}>
                    <Routes>
                        <Route
                            path="/channels/:channelId/edit"
                            element={<ChannelFormPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Assigned monitor");
        fireEvent.change(screen.getByLabelText("Slack Webhook URL"), {
            target: { value: "https://hooks.slack.com/services/T1/B1/rotated" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await screen.findByText("Bad slack host");
        u2();

        // 3. Create mode: retry monitor scopes (line 350), validation error, non-422 toast (line 175), 401 redirect (line 150), create 201 navigation
        startSession("t", null);
        let monInvCalls = 0;
        let chPostCalls = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/monitors")) {
                    monInvCalls++;
                    if (monInvCalls === 1)
                        return new Response("fail", { status: 500 });
                    return jsonResp({
                        items: [{ id: "m1", name: "Checkout" }],
                        total: 1,
                    });
                }
                if (
                    url.includes("/notification-channels") &&
                    init?.method === "POST"
                ) {
                    chPostCalls++;
                    if (chPostCalls === 1) {
                        return new Response(
                            JSON.stringify({ detail: "Rate limited" }),
                            { status: 429 },
                        );
                    }
                    if (chPostCalls === 2) {
                        return new Response("unauth", { status: 401 });
                    }
                    return jsonResp({ id: "ch-new" }, 201);
                }
                return jsonResp({});
            }),
        );
        const { unmount: u3 } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels/new"]}>
                    <Routes>
                        <Route
                            path="/channels/new"
                            element={<ChannelFormPage />}
                        />
                        <Route
                            path="/login"
                            element={<div>Channel Login Redir</div>}
                        />
                        <Route
                            path="/channels"
                            element={<div>Channels List Dest</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        const monRetry = await screen.findByRole("button", {
            name: /Retry|Try again/i,
        });
        fireEvent.click(monRetry);
        await screen.findByText("Checkout");

        fireEvent.click(screen.getByRole("button", { name: "Add channel" }));
        expect(screen.getByText("Name is required.")).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText("Type"), {
            target: { value: "email" },
        });
        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "Email Ops" },
        });
        fireEvent.change(screen.getByLabelText("Scope"), {
            target: { value: "m1" },
        });
        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add channel" }));
        await screen.findByText("Rate limited");

        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add channel" }));
        await screen.findByText("Channel Login Redir");
        u3();

        // Non-ApiError create toast (L177), all 422 field keys + unknown key fallthrough (L159-169, L232, L247, L309, L358), double-submit (L121), edit team scope (L95) & matching monitor (L320-321)
        startSession("t", "r");
        let resolveSlowCh!: (
            c: Awaited<ReturnType<typeof channelsApi.createChannel>>,
        ) => void;
        vi.spyOn(channelsApi, "listChannels").mockResolvedValue({
            items: [
                {
                    id: "ch-team",
                    type: "slack",
                    name: "Team Hook",
                    monitor_id: null,
                    is_enabled: true,
                    secret_display_hint: "hooks.slack.com/…/ok",
                    configuration: {},
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                },
                {
                    id: "ch-m1",
                    type: "slack",
                    name: "M1 Hook",
                    monitor_id: "m1",
                    is_enabled: true,
                    secret_display_hint: null,
                    configuration: {},
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                },
            ],
        });
        const { unmount: uEditTeam } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels/ch-team/edit"]}>
                    <Routes>
                        <Route
                            path="/channels/:channelId/edit"
                            element={<ChannelFormPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByDisplayValue("Team Hook");
        uEditTeam();

        const { unmount: uEditMatched } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels/ch-m1/edit"]}>
                    <Routes>
                        <Route
                            path="/channels/:channelId/edit"
                            element={<ChannelFormPage />}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByDisplayValue("M1 Hook");
        uEditMatched();

        vi.spyOn(channelsApi, "createChannel")
            .mockRejectedValueOnce(new Error("non-api create"))
            .mockRejectedValueOnce(
                new channelsApi.ApiError("Fields bad", 422, null, {
                    name: "Name invalid",
                    type: "Type invalid",
                    monitor_id: "Scope invalid",
                } as never),
            )
            .mockRejectedValueOnce(
                new channelsApi.ApiError("Other 422", 422, null, {
                    scope: "Direct scope",
                } as never),
            )
            .mockRejectedValueOnce(
                new channelsApi.ApiError("Unmapped 422", 422, null, {
                    unknown_key: "Ignored",
                } as never),
            )
            .mockImplementationOnce(
                () =>
                    new Promise<
                        Awaited<ReturnType<typeof channelsApi.createChannel>>
                    >((r) => {
                        resolveSlowCh = r;
                    }),
            );

        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/channels/new"]}>
                    <Routes>
                        <Route
                            path="/channels/new"
                            element={<ChannelFormPage />}
                        />
                        <Route
                            path="/channels"
                            element={<div>Channels List Dest</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        fireEvent.change(screen.getByLabelText("Type"), {
            target: { value: "email" },
        });
        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "Email Ops" },
        });
        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        const chFormEl = document.querySelector("form")!;
        fireEvent.submit(chFormEl);
        await screen.findByText("Something went wrong. Please try again.");

        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        fireEvent.submit(chFormEl);
        await screen.findByText("Name invalid");
        expect(screen.getByText("Type invalid")).toBeInTheDocument();
        expect(screen.getByText("Scope invalid")).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        fireEvent.submit(chFormEl);
        await screen.findByText("Direct scope");

        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        fireEvent.submit(chFormEl);
        await screen.findByText("Unmapped 422");

        fireEvent.change(screen.getByLabelText("Recipient Email"), {
            target: { value: "ops@example.com" },
        });
        fireEvent.submit(chFormEl);
        fireEvent.submit(chFormEl);
        await act(async () => {
            resolveSlowCh({
                id: "ch-new",
                type: "email",
                name: "Email Ops",
                monitor_id: null,
                is_enabled: true,
                secret_display_hint: "o…@example.com",
                configuration: {},
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
            });
        });
        await screen.findByText("Channels List Dest");
    });

    it("covers MembersPage admin add/role change/errors and read_only denial", async () => {
        startSession("t", "r");
        // 1. Read-only access denied
        vi.stubGlobal(
            "fetch",
            vi.fn(async () =>
                jsonResp({
                    id: "u1",
                    email: "ro@example.com",
                    full_name: "RO",
                    is_active: true,
                    created_at: "2026-01-01T00:00:00Z",
                    team: { id: "t1", name: "Ops", role: "read_only" },
                }),
            ),
        );
        const { unmount } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/members"]}>
                    <MembersPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Access Denied");
        unmount();

        // 2. Admin flow: 500 error+retry (line 260), 401 redirect (line 46), empty validation, add error + dismiss banner, add success, change role error & success
        startSession("t", null);
        let listMemCalls = 0;
        let addCalls = 0;
        let roleCalls = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = String(input);
                if (url.includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "admin@example.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                if (
                    url.includes("/team/members/u2") &&
                    init?.method === "PATCH"
                ) {
                    roleCalls++;
                    if (roleCalls === 1)
                        return jsonResp({ detail: "Last admin" }, 409);
                    return jsonResp({
                        user_id: "u2",
                        email: "op@b.com",
                        full_name: "Op",
                        role: "read_only",
                    });
                }
                if (url.includes("/team/members") && init?.method === "POST") {
                    addCalls++;
                    if (addCalls === 1)
                        return jsonResp({ detail: "User not found" }, 404);
                    return jsonResp(
                        {
                            user_id: "u3",
                            email: "new@b.com",
                            full_name: "New",
                            role: "admin",
                        },
                        201,
                    );
                }
                listMemCalls++;
                if (listMemCalls === 1)
                    return new Response("fail", { status: 500 });
                return jsonResp({
                    items: [
                        {
                            user_id: "u2",
                            email: "op@b.com",
                            full_name: "",
                            role: "operator",
                        },
                    ],
                });
            }),
        );

        const { unmount: uMem } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/members"]}>
                    <MembersPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Could not load team members");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByText("op@b.com");
        // Empty email submit
        fireEvent.click(screen.getByTestId("add-member-btn"));
        expect(
            screen.getByText("Email address is required."),
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));

        // Add error -> dismiss -> add success
        fireEvent.change(screen.getByLabelText("Email address"), {
            target: { value: "missing@b.com" },
        });
        fireEvent.change(screen.getByLabelText("Assigned role"), {
            target: { value: "admin" },
        });
        fireEvent.click(screen.getByTestId("add-member-btn"));
        await screen.findAllByText("User not found");

        fireEvent.change(screen.getByLabelText("Email address"), {
            target: { value: "new@b.com" },
        });
        fireEvent.click(screen.getByTestId("add-member-btn"));
        await screen.findByText("Member added successfully.");

        // Role change 409 -> then 200
        fireEvent.change(screen.getByTestId("role-select-u2"), {
            target: { value: "admin" },
        });
        await screen.findByText("Last admin");
        fireEvent.change(screen.getByTestId("role-select-u2"), {
            target: { value: "read_only" },
        });
        await screen.findByText("Member role updated successfully.");

        // Non-ApiError add/role catches (L67, L88) + current-user badge & non-empty full_name (L334)
        vi.spyOn(membersApi, "addMember").mockRejectedValueOnce(
            new Error("raw-add"),
        );
        fireEvent.change(screen.getByLabelText("Email address"), {
            target: { value: "err@b.com" },
        });
        fireEvent.click(screen.getByTestId("add-member-btn"));
        await screen.findAllByText("Could not add member. Please try again.");

        vi.spyOn(membersApi, "changeMemberRole").mockRejectedValueOnce(
            new Error("raw-role"),
        );
        fireEvent.change(screen.getByTestId("role-select-u2"), {
            target: { value: "admin" },
        });
        await screen.findAllByText("Could not change role. Please try again.");
        uMem();

        // Empty members list (L265) + current user row (L334)
        startSession("t", null);
        vi.spyOn(membersApi, "listMembers").mockResolvedValueOnce({
            items: [],
        });
        const { unmount: uEmptyMem } = render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/members"]}>
                    <MembersPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("No team members found.");
        uEmptyMem();

        const memListSpy = vi
            .spyOn(membersApi, "listMembers")
            .mockResolvedValueOnce({
                items: [
                    {
                        user_id: "u1",
                        email: "admin@example.com",
                        full_name: "Admin User",
                        role: "read_only",
                    },
                ],
            })
            .mockRejectedValueOnce("raw-mem-refresh");
        const selfMemClient = makeClient();
        const { unmount: uSelfMem } = render(
            <QueryClientProvider client={selfMemClient}>
                <MemoryRouter initialEntries={["/members"]}>
                    <MembersPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Read-only");
        await act(async () => {
            await selfMemClient.invalidateQueries();
        });
        await screen.findByRole("button", { name: "Try again" });
        memListSpy.mockRestore();
        uSelfMem();

        // 3. Members 401 redirect (line 46)
        startSession("t", null);
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                if (String(input).includes("/auth/me")) {
                    return jsonResp({
                        id: "u1",
                        email: "admin@example.com",
                        full_name: "Admin",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: { id: "t1", name: "Ops", role: "admin" },
                    });
                }
                return new Response("unauth", { status: 401 });
            }),
        );
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter initialEntries={["/members"]}>
                    <Routes>
                        <Route path="/members" element={<MembersPage />} />
                        <Route
                            path="/login"
                            element={<div>Members 401 Login</div>}
                        />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Members 401 Login");
    });

    it("covers ProfilePage error/retry, profile validation/update, and password validation/change", async () => {
        startSession("t", "r");
        let meCount = 0;
        let patchCount = 0;
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                if (
                    String(input).includes("/auth/me") &&
                    (!init?.method || init.method === "GET")
                ) {
                    meCount++;
                    if (meCount === 1)
                        return new Response("down", { status: 500 });
                    return jsonResp({
                        id: "u1",
                        email: "alice@example.com",
                        full_name: "Alice",
                        is_active: true,
                        created_at: "2026-01-01T00:00:00Z",
                        team: null,
                    });
                }
                patchCount++;
                if (patchCount === 1 || patchCount === 3) {
                    return jsonResp({ detail: "Patch rejected" }, 400);
                }
                return jsonResp({
                    id: "u1",
                    email: "alice2@example.com",
                    full_name: "Alice Two",
                    is_active: true,
                    created_at: "2026-01-01T00:00:00Z",
                    team: null,
                });
            }),
        );

        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <ProfilePage />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await screen.findByText("Could not load profile.");
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        await screen.findByTestId("profile-name");
        expect(screen.getByTestId("profile-team")).toHaveTextContent("No Team");

        // Profile validation + error + success
        const profileForm = screen.getByTestId("edit-profile-form");
        fireEvent.change(screen.getByLabelText("Full Name"), {
            target: { value: "   " },
        });
        fireEvent.submit(profileForm);
        await screen.findByText("Name and email are required.");

        fireEvent.change(screen.getByLabelText("Email Address"), {
            target: { value: "typed@example.com" },
        });
        fireEvent.paste(screen.getByLabelText("Email Address"), {
            clipboardData: { getData: () => "  alice@example.com  " },
        });
        fireEvent.change(screen.getByLabelText("Full Name"), {
            target: { value: "Alice Two" },
        });
        fireEvent.submit(profileForm);
        await screen.findByText("Patch rejected");

        fireEvent.submit(profileForm);
        await screen.findByText("Profile updated successfully.");

        // Non-Error catches (L62, L84) & double-submit pending guards (L92, L109) + non-Error getMe (L162)
        let resolveSlowProf!: (u: authApi.UserProfile) => void;
        let resolveSlowPw!: (u: authApi.UserProfile) => void;
        vi.spyOn(authApi, "updateMe")
            .mockRejectedValueOnce("raw-prof-err")
            .mockImplementationOnce(
                () =>
                    new Promise<authApi.UserProfile>((r) => {
                        resolveSlowProf = r;
                    }),
            )
            .mockRejectedValueOnce("raw-pw-err")
            .mockImplementationOnce(
                () =>
                    new Promise<authApi.UserProfile>((r) => {
                        resolveSlowPw = r;
                    }),
            );
        fireEvent.submit(profileForm);
        await screen.findByText("Could not update profile. Please try again.");
        fireEvent.submit(profileForm);
        await waitFor(() => expect(resolveSlowProf).toBeTypeOf("function"));
        fireEvent.submit(profileForm);
        await act(async () => {
            resolveSlowProf({
                id: "u1",
                email: "alice2@example.com",
                full_name: "Alice Two",
                is_active: true,
                created_at: "2026-01-01T00:00:00Z",
                team: null,
            });
        });

        // Password validation: missing current -> short new -> mismatch -> API error -> non-Error + pending -> success
        const pwForm = screen.getByTestId("change-password-form");
        fireEvent.submit(pwForm);
        await screen.findAllByText("Current password is required.");

        fireEvent.change(screen.getByLabelText("Current Password"), {
            target: { value: "oldsecret" },
        });
        fireEvent.change(screen.getByLabelText("New Password"), {
            target: { value: "short" },
        });
        fireEvent.submit(pwForm);
        await screen.findAllByText(
            "New password must be at least 8 characters.",
        );

        fireEvent.change(screen.getByLabelText("New Password"), {
            target: { value: "validlongpw123" },
        });
        fireEvent.change(screen.getByLabelText("Confirm New Password"), {
            target: { value: "mismatch12345" },
        });
        fireEvent.submit(pwForm);
        await screen.findAllByText("New passwords do not match.");

        fireEvent.change(screen.getByLabelText("Confirm New Password"), {
            target: { value: "validlongpw123" },
        });
        fireEvent.submit(pwForm);
        await screen.findAllByText(
            "Could not change password. Please try again.",
        );

        fireEvent.submit(pwForm);
        await waitFor(() => expect(resolveSlowPw).toBeTypeOf("function"));
        fireEvent.submit(pwForm);
        await act(async () => {
            resolveSlowPw({
                id: "u1",
                email: "alice2@example.com",
                full_name: "Alice Two",
                is_active: true,
                created_at: "2026-01-01T00:00:00Z",
                team: null,
            });
        });
        await screen.findByText("Password changed successfully.");

        // Non-Error getMe fallback (L162)
        vi.spyOn(authApi, "getMe").mockRejectedValueOnce("raw-me-err");
        render(
            <QueryClientProvider client={makeClient()}>
                <MemoryRouter>
                    <ProfilePage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await screen.findByText("Could not load profile.");
    });

    it("covers PasswordRecoveryPage forgot and reset password flows", async () => {
        let resolveSlowForgot!: (msg: string) => void;
        vi.spyOn(authApi, "requestPasswordReset")
            .mockRejectedValueOnce(new Error("Rate limit"))
            .mockRejectedValueOnce("raw-forgot-err")
            .mockImplementationOnce(
                () =>
                    new Promise<string>((r) => {
                        resolveSlowForgot = r;
                    }),
            );

        // 1. Forgot password with state prefill -> paste -> Error -> non-Error -> pending double-submit -> Inbox
        const { unmount: uForgot } = render(
            <MemoryRouter
                initialEntries={[
                    {
                        pathname: "/forgot-password",
                        state: { email: "pre@b.com" },
                    },
                ]}
            >
                <Routes>
                    <Route
                        path="/forgot-password"
                        element={<PasswordRecoveryPage />}
                    />
                    <Route path="/login" element={<div>Back Login</div>} />
                </Routes>
            </MemoryRouter>,
        );
        const forgotEmail = screen.getByLabelText("Email");
        expect(forgotEmail).toHaveValue("pre@b.com");
        fireEvent.change(forgotEmail, { target: { value: "" } });
        fireEvent.paste(forgotEmail, {
            clipboardData: { getData: () => "  user@example.com  " },
        });
        expect(forgotEmail).toHaveValue("user@example.com");

        const forgotForm = forgotEmail.closest("form")!;
        fireEvent.submit(forgotForm);
        await screen.findByText("Rate limit");

        fireEvent.submit(forgotForm);
        await screen.findByText("Could not request a reset link.");

        fireEvent.submit(forgotForm);
        await waitFor(() => expect(resolveSlowForgot).toBeTypeOf("function"));
        fireEvent.submit(forgotForm);
        await act(async () => {
            resolveSlowForgot("Check your email for reset steps.");
        });
        expect(await screen.findByText("Check your inbox")).toBeInTheDocument();
        expect(
            screen.getByText("Check your email for reset steps."),
        ).toBeInTheDocument();
        uForgot();

        // 2. Reset password without token
        const { unmount: uMissingTok } = render(
            <MemoryRouter initialEntries={["/reset-password"]}>
                <Routes>
                    <Route
                        path="/reset-password"
                        element={<PasswordRecoveryPage />}
                    />
                </Routes>
            </MemoryRouter>,
        );
        expect(
            screen.getByText(/Open the reset link from your email/i),
        ).toBeInTheDocument();
        uMissingTok();

        // 3. Reset password with token -> blank/short/mismatch validation -> Error/non-Error -> pending double submit -> Password updated
        startSession("acc-1", "ref-1");
        let resolveSlowReset!: () => void;
        vi.spyOn(authApi, "resetPassword")
            .mockRejectedValueOnce(new Error("Reset link expired"))
            .mockRejectedValueOnce("raw-reset-err")
            .mockImplementationOnce(
                () =>
                    new Promise<void>((r) => {
                        resolveSlowReset = r;
                    }),
            );

        render(
            <MemoryRouter initialEntries={["/reset-password#token=rst-tok"]}>
                <Routes>
                    <Route
                        path="/reset-password"
                        element={<PasswordRecoveryPage />}
                    />
                </Routes>
            </MemoryRouter>,
        );

        const newPwInput = screen.getByLabelText("New password");
        const confirmPwInput = screen.getByLabelText("Confirm password");
        const resetForm = newPwInput.closest("form")!;

        fireEvent.change(newPwInput, { target: { value: "   " } });
        fireEvent.submit(resetForm);
        await screen.findByText(/Use at least 8 characters/i);

        fireEvent.change(newPwInput, { target: { value: "ValidPass123!" } });
        fireEvent.change(confirmPwInput, { target: { value: "Mismatch123!" } });
        fireEvent.submit(resetForm);
        await screen.findByText("Passwords do not match.");

        fireEvent.change(confirmPwInput, {
            target: { value: "ValidPass123!" },
        });
        fireEvent.submit(resetForm);
        await screen.findByText("Reset link expired");

        fireEvent.submit(resetForm);
        await screen.findByText("Could not reset your password.");

        fireEvent.submit(resetForm);
        await waitFor(() => expect(resolveSlowReset).toBeTypeOf("function"));
        fireEvent.submit(resetForm);
        await act(async () => {
            resolveSlowReset();
        });
        expect(await screen.findByText("Password updated")).toBeInTheDocument();
        expect(
            screen.getByText("You can now sign in with your new password."),
        ).toBeInTheDocument();
    });
});
