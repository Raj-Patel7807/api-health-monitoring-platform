import { PasswordField } from "../components/PasswordField";
import { ActionButton, SuccessMark } from "../components/ActionButton";
import { pasteTrimmed } from "../inputFormatting";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { GoogleSignInButton } from "../components/GoogleSignInButton";
import { loginWithGoogle, resendVerification, signup } from "../../lib/authApi";
import { getAccessToken } from "../../lib/auth";
import "./auth.css";

export function SignupPage() {
    const navigate = useNavigate();
    const [fullName, setFullName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [teamName, setTeamName] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [signupSuccessEmail, setSignupSuccessEmail] = useState<string | null>(
        null,
    );
    const [resendStatus, setResendStatus] = useState<string | null>(null);
    const [resending, setResending] = useState(false);

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (loading) return;
        setError(null);
        if (!fullName.trim() || !password.trim()) {
            setError(
                !fullName.trim()
                    ? "Enter your full name."
                    : "Your password must contain a non-space character.",
            );
            return;
        }
        setLoading(true);
        try {
            const result = await signup(
                fullName.trim(),
                email.trim(),
                password,
                teamName.trim() || undefined,
            );
            if (getAccessToken()) {
                navigate("/monitors");
            } else {
                setSignupSuccessEmail(result.email || email);
            }
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Something went wrong.",
            );
        } finally {
            setLoading(false);
        }
    }

    async function handleGoogleSuccess(idToken: string) {
        setError(null);
        setLoading(true);
        try {
            await loginWithGoogle(idToken);
            navigate("/dashboard");
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Google signup failed.",
            );
        } finally {
            setLoading(false);
        }
    }

    async function handleResendEmail() {
        if (!signupSuccessEmail || resending) return;
        setError(null);
        setResending(true);
        setResendStatus(null);
        try {
            const msg = await resendVerification(signupSuccessEmail);
            setResendStatus(msg);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Failed to resend verification email.",
            );
        } finally {
            setResending(false);
        }
    }

    if (signupSuccessEmail) {
        return (
            <main className="auth-page">
                <div className="auth-card">
                    <div className="auth-success-icon" aria-hidden="true">
                        <SuccessMark />
                    </div>
                    <h1>Verify your email</h1>
                    <p className="auth-sub">
                        We sent a verification link to{" "}
                        <strong>{signupSuccessEmail}</strong>.
                    </p>
                    <p className="auth-instruction">
                        Please check your inbox and click the link to activate
                        your account.
                    </p>

                    {error && (
                        <p role="alert" className="auth-error">
                            {error}
                        </p>
                    )}
                    {resendStatus && (
                        <p role="status" className="auth-info-message">
                            {resendStatus}
                        </p>
                    )}

                    <div className="auth-success-actions">
                        <button
                            type="button"
                            className="auth-secondary-btn"
                            onClick={() => void handleResendEmail()}
                            disabled={resending}
                        >
                            {resending
                                ? "Sending..."
                                : "Resend verification link"}
                        </button>
                        <Link to="/login" className="auth-button">
                            Go to Log in
                        </Link>
                    </div>
                </div>
            </main>
        );
    }

    return (
        <main className="auth-page">
            <div className="auth-card">
                <h1>Create your account</h1>
                <p className="auth-sub">
                    Start monitoring your APIs in minutes.
                </p>

                {import.meta.env.VITE_GOOGLE_CLIENT_ID && (
                    <>
                        <div className="auth-oauth-section">
                            <GoogleSignInButton
                                onSuccess={(token) =>
                                    void handleGoogleSuccess(token)
                                }
                                onError={(msg) => setError(msg)}
                                textType="signup_with"
                                disabled={loading}
                            />
                        </div>

                        <div className="auth-divider" role="separator">
                            <span>or register with email</span>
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
                        <label htmlFor="signup-name">Full name</label>
                        <input
                            id="signup-name"
                            type="text"
                            autoComplete="name"
                            maxLength={150}
                            placeholder="Your name"
                            value={fullName}
                            onChange={(event) =>
                                setFullName(event.target.value)
                            }
                            required
                        />
                    </div>
                    <div className="auth-field">
                        <label htmlFor="signup-email">Email</label>
                        <input
                            id="signup-email"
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
                            id="signup-password"
                            value={password}
                            onChange={setPassword}
                            autoComplete="new-password"
                            guide
                            placeholder="At least 8 characters"
                        />
                    </div>
                    <div className="auth-field">
                        <label htmlFor="signup-team">Team name</label>
                        <input
                            id="signup-team"
                            type="text"
                            autoComplete="organization"
                            maxLength={150}
                            placeholder="My Team"
                            value={teamName}
                            onChange={(event) =>
                                setTeamName(event.target.value)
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
                        pending={loading}
                        failed={Boolean(error)}
                        pendingLabel="Creating account…"
                    >
                        Sign up
                    </ActionButton>
                </form>
                <p className="auth-footer">
                    Already have an account? <Link to="/login">Log in</Link>
                </p>
            </div>
        </main>
    );
}
