import { StrictMode } from "react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SignupPage } from "./SignupPage";
import PasswordRecoveryPage from "./PasswordRecoveryPage";
import { LoginPage } from "./LoginPage";
import { VerifyEmailPage } from "./VerifyEmailPage";
import { getAccessToken } from "../../lib/auth";

afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
});

function account(path: string) {
    render(
        <StrictMode>
            <MemoryRouter initialEntries={[path]}>
                <Routes>
                    <Route path="/signup" element={<SignupPage />} />
                    <Route path="/verify-email" element={<VerifyEmailPage />} />
                    <Route
                        path="/forgot-password"
                        element={<PasswordRecoveryPage />}
                    />
                    <Route
                        path="/reset-password"
                        element={<PasswordRecoveryPage />}
                    />
                    <Route path="/login" element={<LoginPage />} />
                    <Route
                        path="/dashboard"
                        element={<h1>Workspace overview</h1>}
                    />
                </Routes>
            </MemoryRouter>
        </StrictMode>,
    );
}
function fill(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label, { exact: true }), {
        target: { value },
    });
}
function click(name: string) {
    fireEvent.click(screen.getByRole("button", { name }));
}

it("keeps a new account signed out until verification and recovers from a failed resend", async () => {
    const request = vi
        .fn()
        .mockResolvedValueOnce(
            Response.json(
                { email: "new@example.com", is_email_verified: false },
                { status: 201 },
            ),
        )
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
            Response.json({ message: "A fresh link was sent." }),
        );
    vi.stubGlobal("fetch", request);
    account("/signup");
    fill("Full name", "  ");
    fill("Email", "new@example.com");
    fill("Password", "Password123");
    click("Sign up");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your full name");
    expect(request).not.toHaveBeenCalled();
    fill("Full name", "New member");
    fill("Password", "        ");
    click("Sign up");
    expect(screen.getByRole("alert")).toHaveTextContent("non-space");
    fill("Password", "Password123");
    click("Show password");
    expect(screen.getByLabelText("Password", { exact: true })).toHaveAttribute(
        "type",
        "text",
    );
    click("Hide password");
    click("Sign up");
    expect(
        await screen.findByRole("heading", { name: "Verify your email" }),
    ).toBeVisible();
    expect(getAccessToken()).toBeNull();
    click("Resend verification link");
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "temporarily unavailable",
    );
    click("Resend verification link");
    expect(await screen.findByText("A fresh link was sent.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
});

it("lets an unverified member resend and subsequently log in", async () => {
    vi.stubGlobal(
        "fetch",
        vi
            .fn()
            .mockResolvedValueOnce(
                Response.json(
                    { detail: "Email address has not been verified." },
                    { status: 403 },
                ),
            )
            .mockResolvedValueOnce(
                Response.json({ message: "Check your inbox." }),
            )
            .mockResolvedValueOnce(Response.json({ access_token: "session" })),
    );
    account("/login");
    fill("Email", "reader@example.com");
    fill("Password", "password123");
    click("Log in");
    fireEvent.click(
        await screen.findByRole("button", {
            name: "Resend verification email",
        }),
    );
    expect(await screen.findByText("Check your inbox.")).toBeVisible();
    click("Log in");
    expect(
        await screen.findByRole("heading", { name: "Workspace overview" }),
    ).toBeVisible();
    expect(getAccessToken()).toBe("session");
});

it("uses a verification link once, including under Strict Mode", async () => {
    const request = vi.fn(async () =>
        Response.json({ access_token: "verified" }),
    );
    vi.stubGlobal("fetch", request);
    account("/verify-email?token=signed-token");
    expect(
        await screen.findByRole("heading", { name: "Email verified!" }),
    ).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    click("Continue to Dashboard");
    expect(await screen.findByText("Workspace overview")).toBeVisible();
});

it("allows a new verification link after an expired one", async () => {
    vi.stubGlobal(
        "fetch",
        vi
            .fn()
            .mockResolvedValueOnce(
                Response.json(
                    { detail: "This link expired." },
                    { status: 401 },
                ),
            )
            .mockResolvedValueOnce(
                Response.json({ message: "Check your inbox." }),
            ),
    );
    account("/verify-email?token=expired");
    expect(await screen.findByRole("alert")).toHaveTextContent(
        "This link expired.",
    );
    fill("Email", "reader@example.com");
    click("Send Verification Link");
    expect(await screen.findByText("Check your inbox.")).toBeVisible();
});

it("opens recovery from sign-in and requests a link for the entered email", async () => {
    const request = vi
        .fn()
        .mockResolvedValue(
            Response.json(
                { message: "Check your email for instructions." },
                { status: 202 },
            ),
        );
    vi.stubGlobal("fetch", request);
    account("/login");
    fill("Email", "member@example.com");
    fireEvent.click(screen.getByRole("link", { name: "Forgot password?" }));
    expect(screen.getByLabelText("Email")).toHaveValue("member@example.com");
    click("Send reset link");
    expect(await screen.findByRole("status")).toHaveTextContent(
        "Check your email for instructions.",
    );
    expect(request.mock.calls[0][0]).toContain("/auth/forgot-password");
});

it("requires matching passwords before submitting the emailed token", async () => {
    const request = vi
        .fn()
        .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", request);
    account("/reset-password#token=test-link");
    fill("New password", "new-password");
    fill("Confirm password", "different-password");
    click("Reset password");
    expect(screen.getByRole("alert")).toHaveTextContent(
        "Passwords do not match",
    );
    expect(request).not.toHaveBeenCalled();
    fill("Confirm password", "new-password");
    click("Reset password");
    expect(
        await screen.findByRole("heading", { name: "Password updated" }),
    ).toBeVisible();
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
        token: "test-link",
        new_password: "new-password",
        confirm_password: "new-password",
    });
    fireEvent.click(screen.getByRole("link", { name: "Back to sign in" }));
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

it("offers a new link when a recovery link is missing", () => {
    account("/reset-password");
    expect(
        screen.getByRole("link", { name: "Request another reset link" }),
    ).toHaveAttribute("href", "/forgot-password");
    expect(
        screen.queryByRole("button", { name: "Reset password" }),
    ).not.toBeInTheDocument();
});
