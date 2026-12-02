import { apiBase } from "./apiBase";
import { startSession } from "./auth";
import { authenticatedFetch } from "./authenticatedFetch";

const SIGNUP_PATH = "/api/v1/auth/signup";
const LOGIN_PATH = "/api/v1/auth/login";
const ME_PATH = "/api/v1/auth/me";

export type Role = "admin" | "operator" | "read_only";

export type UserTeam = {
    id: string;
    name: string;
    role: Role;
};

export type UserProfile = {
    id: string;
    email: string;
    full_name: string;
    is_active: boolean;
    created_at: string;
    team?: UserTeam | null;
};

export type UpdateMePayload = {
    full_name?: string;
    email?: string;
    current_password?: string;
    new_password?: string;
};

async function extractErrorMessage(
    response: Response,
    defaultMsg: string,
): Promise<string> {
    if (response.status >= 500)
        return "The sign-in service is temporarily unavailable. Please try again shortly.";
    try {
        const data = (await response.json()) as {
            error?: { message?: string; details?: Array<{ msg?: string }> };
            detail?: string | Array<{ msg?: string }>;
        };
        if (typeof data.detail === "string") {
            return data.detail;
        }
        const details = data.error?.details ?? data.detail;
        if (Array.isArray(details)) {
            const msgs = details.map((d) => d.msg).filter(Boolean);
            if (msgs.length > 0) {
                return msgs.join(", ");
            }
        }
        if (typeof data.error?.message === "string") return data.error.message;
    } catch {
        // Fall back to defaultMsg if parsing fails
    }
    return defaultMsg;
}

async function postJson(path: string, body: unknown): Promise<Response> {
    try {
        return await fetch(`${apiBase}${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
    } catch {
        throw new Error(
            "Could not reach PulseWatch. Check your connection and try again.",
        );
    }
}

const invalidReply =
    "The sign-in service returned an unexpected response. Please try again shortly.";

async function readAuthReply(response: Response) {
    try {
        const data: unknown = await response.json();
        if (data && typeof data === "object" && !Array.isArray(data))
            return data as Record<string, unknown>;
    } catch {
        // A static host can return the homepage for a missing API route.
    }
    throw new Error(invalidReply);
}

function acceptSession(data: Record<string, unknown>) {
    if (
        typeof data.access_token !== "string" ||
        !data.access_token.trim() ||
        (data.refresh_token != null && typeof data.refresh_token !== "string")
    )
        throw new Error(invalidReply);
    startSession(
        data.access_token,
        typeof data.refresh_token === "string" ? data.refresh_token : null,
    );
}

export type SignupResult = {
    message: string;
    email: string;
    is_email_verified: boolean;
};

export async function signup(
    fullName: string,
    email: string,
    password: string,
    teamName?: string,
): Promise<SignupResult> {
    const response = await postJson(SIGNUP_PATH, {
        full_name: fullName,
        email,
        password,
        team_name: teamName,
    });
    if (!response.ok) {
        const message = await extractErrorMessage(
            response,
            "Signup failed. Please check your details.",
        );
        throw new Error(message);
    }
    const data = await readAuthReply(response);
    if ("access_token" in data) acceptSession(data);
    else if (
        typeof data.email !== "string" ||
        typeof data.is_email_verified !== "boolean"
    )
        throw new Error(invalidReply);
    return {
        message:
            typeof data.message === "string"
                ? data.message
                : "Account created. Please check your email to verify your address.",
        email: typeof data.email === "string" ? data.email : email,
        is_email_verified: data.is_email_verified === true,
    };
}

export async function login(email: string, password: string): Promise<void> {
    const response = await postJson(LOGIN_PATH, { email, password });
    if (!response.ok) {
        const message = await extractErrorMessage(
            response,
            "Invalid email or password.",
        );
        throw new Error(message);
    }
    acceptSession(await readAuthReply(response));
}

export async function loginWithGoogle(idToken: string): Promise<void> {
    const response = await postJson("/api/v1/auth/google", {
        id_token: idToken,
    });
    if (!response.ok) {
        const message = await extractErrorMessage(
            response,
            "Google authentication failed.",
        );
        throw new Error(message);
    }
    acceptSession(await readAuthReply(response));
}

export async function verifyEmail(token: string): Promise<void> {
    const response = await postJson("/api/v1/auth/verify-email", { token });
    if (!response.ok) {
        const message = await extractErrorMessage(
            response,
            "Email verification failed or token has expired.",
        );
        throw new Error(message);
    }
    acceptSession(await readAuthReply(response));
}

export async function resendVerification(email: string): Promise<string> {
    const response = await postJson("/api/v1/auth/resend-verification", {
        email,
    });
    if (!response.ok) {
        const message = await extractErrorMessage(
            response,
            "Failed to resend verification email.",
        );
        throw new Error(message);
    }
    const data = (await response.json()) as { message?: string };
    return data.message ?? "Verification email sent.";
}

export async function requestPasswordReset(email: string): Promise<string> {
    const response = await postJson("/api/v1/auth/forgot-password", { email });
    if (!response.ok)
        throw new Error(
            await extractErrorMessage(
                response,
                "Could not request a reset link.",
            ),
        );
    const data = await readAuthReply(response);
    if (typeof data.message !== "string") throw new Error(invalidReply);
    return data.message;
}

export async function resetPassword(
    token: string,
    password: string,
    confirmation: string,
): Promise<void> {
    const response = await postJson("/api/v1/auth/reset-password", {
        token,
        new_password: password,
        confirm_password: confirmation,
    });
    if (!response.ok)
        throw new Error(
            await extractErrorMessage(
                response,
                "Could not reset your password.",
            ),
        );
    if (response.status !== 204) throw new Error(invalidReply);
}

export async function getMe(): Promise<UserProfile> {
    const response = await authenticatedFetch(`${apiBase}${ME_PATH}`, {
        method: "GET",
    });
    if (!response.ok) {
        throw new Error(
            response.status === 401
                ? "Session expired. Please log in again."
                : "Failed to fetch user profile.",
        );
    }
    return (await response.json()) as UserProfile;
}

export async function updateMe(payload: UpdateMePayload): Promise<UserProfile> {
    const response = await authenticatedFetch(`${apiBase}${ME_PATH}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    if (!response.ok) {
        const errorMsg = await extractErrorMessage(
            response,
            response.status === 401
                ? "Session expired. Please log in again."
                : "Failed to update profile.",
        );
        throw new Error(errorMsg);
    }
    return (await response.json()) as UserProfile;
}
