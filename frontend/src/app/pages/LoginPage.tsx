import { PasswordField } from "../components/PasswordField";
import { ActionButton } from "../components/ActionButton";
import { pasteTrimmed } from "../inputFormatting";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { GoogleSignInButton } from "../components/GoogleSignInButton";
import { login, loginWithGoogle, resendVerification } from "../../lib/authApi";
import "./auth.css";

export function LoginPage() {
    const navigate = useNavigate();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [infoMessage, setInfoMessage] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [isUnverified, setIsUnverified] = useState(false);
    const [resending, setResending] = useState(false);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (loading) return;
        setError(null);
        setInfoMessage(null);
        setIsUnverified(false);
        setLoading(true);
        try {
            await login(email.trim(), password);
            navigate("/dashboard");
        } catch (err) {
            const msg =
                err instanceof Error ? err.message : "Something went wrong.";
            setError(msg);
            if (
                msg.toLowerCase().includes("not been verified") ||
                msg.toLowerCase().includes("unverified")
            ) {
                setIsUnverified(true);
            }
        } finally {
            setLoading(false);
        }
    }

    async function handleGoogleSuccess(idToken: string) {
        setError(null);
        setInfoMessage(null);
        setLoading(true);
        try {
            await loginWithGoogle(idToken);
            navigate("/dashboard");
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Google login failed.",
            );
        } finally {
            setLoading(false);
        }
    }

    async function handleResendVerification() {
        if (!email) {
            setError(
                "Please enter your email address above to resend verification.",
            );
            return;
        }
        setResending(true);
        setInfoMessage(null);
        try {
            const msg = await resendVerification(email.trim());
            setInfoMessage(msg);
            setError(null);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Could not resend verification email.",
            );
        } finally {
            setResending(false);
        }
    }

    return (
        <main className="auth-page">
            <div className="auth-card">
                <h1>Welcome back</h1>
                <p className="auth-sub">
                    Sign in to your PulseWatch workspace.
                </p>

                {import.meta.env.VITE_GOOGLE_CLIENT_ID && (
                    <>
                        <div className="auth-oauth-section">
                            <GoogleSignInButton
                                onSuccess={(token) =>
                                    void handleGoogleSuccess(token)
                                }
                                onError={(msg) => setError(msg)}
                                textType="signin_with"
                                disabled={loading}
                            />
                        </div>

                        <div className="auth-divider" role="separator">
                            <span>or continue with email</span>
                        </div>
                    </>
                )}

                <form
                    className="auth-form"
                    onSubmit={(event) => {
                        void handleSubmit(event);
                    }}
                >
                    <div className="auth-field">
                        <label htmlFor="login-email">Email</label>
                        <input
                            id="login-email"
                            type="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            onPaste={(event) => pasteTrimmed(event, setEmail)}
                            placeholder="you@example.com"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            required
                        />
                    </div>
                    <div className="auth-field">
                        <PasswordField
                            id="login-password"
                            value={password}
                            onChange={setPassword}
                            autoComplete="current-password"
                            placeholder="Your password"
                        />
                    </div>

                    <Link
                        className="auth-recovery-link"
                        to="/forgot-password"
                        state={{ email }}
                    >
                        Forgot password?
                    </Link>

                    {error && (
                        <div role="alert" className="auth-error-box">
                            <p className="auth-error">{error}</p>
                            {isUnverified && (
                                <button
                                    type="button"
                                    className="auth-resend-btn"
                                    onClick={() =>
                                        void handleResendVerification()
                                    }
                                    disabled={resending}
                                >
                                    {resending
                                        ? "Sending verification link..."
                                        : "Resend verification email"}
                                </button>
                            )}
                        </div>
                    )}

                    {infoMessage && (
                        <p role="status" className="auth-info-message">
                            {infoMessage}
                        </p>
                    )}

                    <ActionButton
                        type="submit"
                        className="auth-button"
                        pending={loading}
                        failed={Boolean(error)}
                        pendingLabel="Logging in…"
                    >
                        Log in
                    </ActionButton>
                </form>
                <p className="auth-footer">
                    New here? <Link to="/signup">Create an account</Link>
                </p>
            </div>
        </main>
    );
}
