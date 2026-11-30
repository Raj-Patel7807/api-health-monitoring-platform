import { useEffect, useRef } from "react";

declare global {
    interface Window {
        google?: {
            accounts: {
                id: {
                    initialize: (options: {
                        client_id: string;
                        callback: (response: { credential: string }) => void;
                        auto_select?: boolean;
                    }) => void;
                    renderButton: (
                        parent: HTMLElement | null,
                        options: {
                            theme?: "outline" | "filled_blue" | "filled_black";
                            size?: "large" | "medium" | "small";
                            text?:
                                "signin_with" | "signup_with" | "continue_with";
                            shape?:
                                "rectangular" | "pill" | "circle" | "square";
                            logo_alignment?: "left" | "center";
                            width?: number | string;
                        },
                    ) => void;
                    prompt: () => void;
                };
            };
        };
    }
}

interface GoogleSignInButtonProps {
    onSuccess: (idToken: string) => void;
    onError: (errorMessage: string) => void;
    textType?: "signin_with" | "signup_with" | "continue_with";
    disabled?: boolean;
}

export function GoogleSignInButton({
    onSuccess,
    onError,
    textType = "continue_with",
    disabled = false,
}: GoogleSignInButtonProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as
        string | undefined;

    const callbacks = useRef({ onSuccess, onError, disabled });
    useEffect(() => {
        callbacks.current = { onSuccess, onError, disabled };
        if (containerRef.current) containerRef.current.inert = disabled;
    }, [onSuccess, onError, disabled]);

    useEffect(() => {
        if (!clientId) {
            return;
        }

        const container = containerRef.current;
        let mounted = true;
        const renderGoogleButton = () => {
            if (window.google?.accounts?.id && containerRef.current) {
                try {
                    window.google.accounts.id.initialize({
                        client_id: clientId,
                        callback: (response) => {
                            if (!mounted || callbacks.current.disabled) return;
                            if (response.credential) {
                                callbacks.current.onSuccess(
                                    response.credential,
                                );
                            } else {
                                callbacks.current.onError(
                                    "No credential returned from Google.",
                                );
                            }
                        },
                    });

                    window.google.accounts.id.renderButton(
                        containerRef.current,
                        {
                            theme: "outline",
                            size: "large",
                            text: textType,
                            shape: "rectangular",
                            width: "100%",
                        },
                    );
                } catch (err) {
                    callbacks.current.onError(
                        err instanceof Error
                            ? err.message
                            : "Failed to initialize Google Sign-In.",
                    );
                }
            }
        };

        const existing = document.querySelector<HTMLScriptElement>(
            "#google-identity-client",
        );
        const script = existing ?? document.createElement("script");
        function unavailable() {
            script.remove();
            callbacks.current.onError(
                "Google sign-in is unavailable. You can still sign in with email.",
            );
        }
        if (window.google?.accounts?.id) renderGoogleButton();
        else {
            script.addEventListener("load", renderGoogleButton);
            script.addEventListener("error", unavailable);
            if (!existing) {
                script.id = "google-identity-client";
                script.src = "https://accounts.google.com/gsi/client";
                script.async = true;
                document.head.appendChild(script);
            }
        }
        return () => {
            mounted = false;
            script.removeEventListener("load", renderGoogleButton);
            script.removeEventListener("error", unavailable);
            container?.replaceChildren();
        };
    }, [clientId, textType]);

    return (
        <div className="google-auth-wrapper">
            <div
                ref={containerRef}
                id="google-signin-btn-container"
                className="google-btn-container"
            />
            {/* Fallback button when Google client ID is not configured or in tests */}
            {!clientId && (
                <button
                    type="button"
                    className="google-btn-fallback"
                    disabled={disabled}
                    onClick={() => {
                        onError(
                            "Google Client ID is not configured. Set VITE_GOOGLE_CLIENT_ID in your environment.",
                        );
                    }}
                >
                    <svg
                        className="google-icon"
                        viewBox="0 0 24 24"
                        width="18"
                        height="18"
                        aria-hidden="true"
                    >
                        <path
                            fill="#4285F4"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                            fill="#34A853"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                            fill="#FBBC05"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                        />
                        <path
                            fill="#EA4335"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                        />
                    </svg>
                    <span>
                        {textType === "signup_with"
                            ? "Sign up with Google"
                            : "Continue with Google"}
                    </span>
                </button>
            )}
        </div>
    );
}
