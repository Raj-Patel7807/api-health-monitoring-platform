import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { clearTokens } from "../../lib/auth";
import { requestPasswordReset, resetPassword } from "../../lib/authApi";
import { ActionButton } from "../components/ActionButton";
import { PasswordField } from "../components/PasswordField";
import { pasteTrimmed } from "../inputFormatting";
import "./auth.css";

function RecoveryCard({
    title,
    children,
}: {
    title: string;
    children: ReactNode;
}) {
    return (
        <main className="auth-page">
            <div className="auth-card">
                <h1>{title}</h1>
                {children}
                <p className="auth-footer">
                    <Link to="/login">Back to sign in</Link>
                </p>
            </div>
        </main>
    );
}

function ForgotPasswordForm() {
    const { state } = useLocation();
    const [email, setEmail] = useState(
        typeof state?.email === "string" ? state.email : "",
    );
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setError("");
        try {
            setMessage(await requestPasswordReset(email.trim()));
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Could not request a reset link.",
            );
        } finally {
            setPending(false);
        }
    }

    return (
        <RecoveryCard title={message ? "Check your inbox" : "Forgot password?"}>
            {message ? (
                <p role="status" className="auth-info-message">
                    {message}
                </p>
            ) : (
                <>
                    <p className="auth-sub">
                        Enter the email address you use for PulseWatch.
                    </p>
                    <form className="auth-form" onSubmit={submit}>
                        <div className="auth-field">
                            <label htmlFor="recovery-email">Email</label>
                            <input
                                id="recovery-email"
                                type="email"
                                autoComplete="email"
                                required
                                autoCapitalize="none"
                                spellCheck={false}
                                placeholder="you@example.com"
                                value={email}
                                onChange={(event) =>
                                    setEmail(event.target.value)
                                }
                                onPaste={(event) =>
                                    pasteTrimmed(event, setEmail)
                                }
                            />
                        </div>
                        {error && (
                            <p role="alert" className="auth-error">
                                {error}
                            </p>
                        )}
                        <ActionButton
                            type="submit"
                            className="auth-button"
                            pending={pending}
                            pendingLabel="Sending…"
                        >
                            Send reset link
                        </ActionButton>
                    </form>
                </>
            )}
        </RecoveryCard>
    );
}

function ResetPasswordForm() {
    const location = useLocation();
    const navigate = useNavigate();
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending || !token) return;
        if (!password.trim() || Array.from(password).length < 8) {
            setError(
                "Use at least 8 characters, including a non-space character.",
            );
            return;
        }
        if (password !== confirmation) {
            setError("Passwords do not match.");
            return;
        }
        setError("");
        setPending(true);
        try {
            await resetPassword(token, password, confirmation);
            clearTokens();
            setPassword("");
            setConfirmation("");
            navigate("/reset-password", {
                replace: true,
                state: { passwordUpdated: true },
            });
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Could not reset your password.",
            );
        } finally {
            setPending(false);
        }
    }

    if (!token && location.state?.passwordUpdated)
        return (
            <RecoveryCard title="Password updated">
                <p className="auth-info-message" role="status">
                    You can now sign in with your new password.
                </p>
            </RecoveryCard>
        );

    return (
        <RecoveryCard title="Reset your password">
            {token ? (
                <form className="auth-form" onSubmit={submit}>
                    <div className="auth-field">
                        <PasswordField
                            id="reset-password"
                            label="New password"
                            autoComplete="new-password"
                            value={password}
                            onChange={setPassword}
                            guide
                        />
                    </div>
                    <div className="auth-field">
                        <PasswordField
                            id="confirm-password"
                            label="Confirm password"
                            autoComplete="new-password"
                            value={confirmation}
                            onChange={setConfirmation}
                        />
                    </div>
                    {error && (
                        <p role="alert" className="auth-error">
                            {error}
                        </p>
                    )}
                    <ActionButton
                        type="submit"
                        className="auth-button"
                        pending={pending}
                        pendingLabel="Saving…"
                    >
                        Reset password
                    </ActionButton>
                </form>
            ) : (
                <p className="auth-error" role="alert">
                    Open the reset link from your email or request a new one.
                </p>
            )}
            {(!token || error) && (
                <p className="auth-footer">
                    <Link to="/forgot-password">
                        Request another reset link
                    </Link>
                </p>
            )}
        </RecoveryCard>
    );
}

export default function PasswordRecoveryPage() {
    return useLocation().pathname === "/forgot-password" ? (
        <ForgotPasswordForm />
    ) : (
        <ResetPasswordForm />
    );
}
