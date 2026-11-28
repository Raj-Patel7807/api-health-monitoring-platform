import { startSession } from "./auth";
import { authenticatedFetch } from "./authenticatedFetch";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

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

type TokenResponse = {
    access_token: string;
    refresh_token?: string;
};

async function extractErrorMessage(
    response: Response,
    defaultMsg: string,
): Promise<string> {
    try {
        const data = (await response.json()) as {
            detail?: string | Array<{ msg?: string }>;
        };
        if (typeof data.detail === "string") {
            return data.detail;
        }
        if (Array.isArray(data.detail) && data.detail.length > 0) {
            const msgs = data.detail.map((d) => d.msg).filter(Boolean);
            if (msgs.length > 0) {
                return msgs.join(", ");
            }
        }
    } catch {
        // Fall back to defaultMsg if parsing fails
    }
    return defaultMsg;
}

async function postJson(path: string, body: unknown): Promise<Response> {
    return fetch(`${apiBaseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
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
    try {
        const data = (await response.json()) as SignupResult & TokenResponse;
        if (data.access_token) {
            startSession(data.access_token, data.refresh_token ?? null);
        }
        return {
            message:
                data.message ??
                "Account created. Please check your email to verify your address.",
            email: data.email ?? email,
            is_email_verified: data.is_email_verified ?? false,
        };
    } catch {
        return {
            message: "Account created. Please verify your email.",
            email,
            is_email_verified: false,
        };
    }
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
    const data = (await response.json()) as TokenResponse;
    startSession(data.access_token, data.refresh_token ?? null);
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
    const data = (await response.json()) as TokenResponse;
    startSession(data.access_token, data.refresh_token ?? null);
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
    const data = (await response.json()) as TokenResponse;
    startSession(data.access_token, data.refresh_token ?? null);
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

export async function getMe(): Promise<UserProfile> {
    const response = await authenticatedFetch(`${apiBaseUrl}${ME_PATH}`, {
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
    const response = await authenticatedFetch(`${apiBaseUrl}${ME_PATH}`, {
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
