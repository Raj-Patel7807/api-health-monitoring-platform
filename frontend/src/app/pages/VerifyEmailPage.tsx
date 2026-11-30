import { SuccessMark } from "../components/ActionButton";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { resendVerification, verifyEmail } from "../../lib/authApi";
import "./auth.css";

export function VerifyEmailPage() {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const token = searchParams.get("token");

    const [status, setStatus] = useState<
        "verifying" | "success" | "error" | "idle"
    >(token ? "verifying" : "idle");
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [resendEmail, setResendEmail] = useState("");
    const [resendStatus, setResendStatus] = useState<string | null>(null);
    const [resending, setResending] = useState(false);
    const [resendFailed, setResendFailed] = useState(false);

    const pending = useRef<{ token: string; request: Promise<void> } | null>(
        null,
    );
    useEffect(() => {
        if (!token) return;

        let isMounted = true;
        if (pending.current?.token !== token)
            pending.current = { token, request: verifyEmail(token) };
        pending.current.request
            .then(() => {
                if (isMounted) {
                    setStatus("success");
                }
            })
            .catch((err) => {
                if (isMounted) {
                    setStatus("error");
                    setErrorMessage(
                        err instanceof Error
                            ? err.message
                            : "Email verification failed or token has expired.",
                    );
                }
            });

        return () => {
            isMounted = false;
        };
    }, [token]);

    async function handleResend(event: FormEvent) {
        event.preventDefault();
        if (!resendEmail.trim() || resending) return;
        setResendFailed(false);
        setResending(true);
        setResendStatus(null);
        try {
            const msg = await resendVerification(resendEmail.trim());
            setResendStatus(msg);
        } catch (err) {
            setResendFailed(true);
            setResendStatus(
                err instanceof Error
                    ? err.message
                    : "Failed to resend verification email.",
            );
        } finally {
            setResending(false);
        }
    }

    return (
        <main className="auth-page">
            <div className="auth-card">
                {status === "verifying" && (
                    <div className="auth-loading-state">
                        <div className="auth-spinner" aria-hidden="true" />
                        <h1>Verifying your email</h1>
                        <p className="auth-sub">
                            Please wait while we confirm your email address…
                        </p>
                    </div>
                )}

                {status === "success" && (
                    <div className="auth-success-state">
                        <div className="auth-success-icon" aria-hidden="true">
                            <SuccessMark />
                        </div>
                        <h1>Email verified!</h1>
                        <p className="auth-sub">
                            Your account is active. You can now access all
                            monitoring features.
                        </p>
                        <button
                            type="button"
                            className="auth-button"
                            onClick={() => navigate("/dashboard")}
                        >
                            Continue to Dashboard
                        </button>
                    </div>
                )}

                {(status === "error" || status === "idle") && (
                    <div>
                        <div className="auth-error-icon" aria-hidden="true">
                            !
                        </div>
                        <h1>Email Verification</h1>
                        {status === "error" && (
                            <p role="alert" className="auth-error">
                                {errorMessage}
                            </p>
                        )}
                        <p className="auth-sub">
                            Need a new verification link? Enter your email
                            address below.
                        </p>
                        <form
                            className="auth-form"
                            onSubmit={(e) => void handleResend(e)}
                        >
                            <div className="auth-field">
                                <label htmlFor="resend-email">Email</label>
                                <input
                                    id="resend-email"
                                    type="email"
                                    autoComplete="email"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    placeholder="you@example.com"
                                    value={resendEmail}
                                    onChange={(e) =>
                                        setResendEmail(e.target.value)
                                    }
                                    required
                                />
                            </div>
                            {resendStatus && (
                                <p
                                    role={resendFailed ? "alert" : "status"}
                                    className={
                                        resendFailed
                                            ? "auth-error"
                                            : "auth-info-message"
                                    }
                                >
                                    {resendStatus}
                                </p>
                            )}
                            <button
                                type="submit"
                                className="auth-button"
                                disabled={resending}
                            >
                                {resending
                                    ? "Sending..."
                                    : "Send Verification Link"}
                            </button>
                        </form>
                        <p className="auth-footer">
                            <Link to="/login">Back to Log in</Link>
                        </p>
                    </div>
                )}
            </div>
        </main>
    );
}
