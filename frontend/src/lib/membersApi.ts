import { validationError } from "./validationError";
import { apiBase } from "./apiBase";
import { withRequestReference } from "./requestReference";
/**
 * API functions for Team Members & RBAC (US-19 / Task F2).
 *
 * Implements:
 * - GET /api/v1/team/members: list members of the current team
 * - POST /api/v1/team/members: add an existing user to the team with a role
 * - PATCH /api/v1/team/members/{user_id}: update a member's role
 */

import { authenticatedFetch } from "./authenticatedFetch";
import type {
    AddMemberPayload,
    MembersListResponse,
    Role,
    TeamMember,
} from "./members";

export class ApiError extends Error {
    readonly status: number;
    readonly code: string | null;
    readonly fieldErrors: Partial<Record<string, string>>;

    constructor(
        message: string,
        status: number,
        code: string | null = null,
        fieldErrors: Partial<Record<string, string>> = {},
    ) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
        this.fieldErrors = fieldErrors;
    }
}

function parseErrorResponse(status: number, data: unknown): ApiError {
    const {
        message: serverMessage,
        code,
        fields: fieldErrors,
    } = validationError(data);
    let message = serverMessage;

    if (!message) {
        if (status === 403) {
            message = "You don't have permission to perform this action.";
        } else if (status === 404) {
            message = "User not found.";
        } else if (status === 409) {
            message = "Cannot complete action due to a conflict.";
        } else if (status >= 500 && status < 600) {
            message = "Something went wrong on our side. Please try again.";
        } else {
            message = "Request failed.";
        }
    }

    return new ApiError(message, status, code, fieldErrors);
}

async function buildApiError(response: Response): Promise<ApiError> {
    let data: unknown = null;
    try {
        const text = await response.text();
        if (text) data = JSON.parse(text);
    } catch {
        data = null;
    }
    return withRequestReference(
        parseErrorResponse(response.status, data),
        response,
    );
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const url = `${apiBase}/api/v1${path}`;
    let response: Response;
    try {
        response = await authenticatedFetch(url, init);
    } catch {
        throw new ApiError(
            "Could not reach the server. Check your connection and try again.",
            0,
        );
    }

    if (!response.ok) {
        throw await buildApiError(response);
    }

    return response.json() as Promise<T>;
}

export async function listMembers(): Promise<MembersListResponse> {
    return request<MembersListResponse>("/team/members");
}

export async function addMember(
    payload: AddMemberPayload,
): Promise<TeamMember> {
    return request<TeamMember>("/team/members", {
        method: "POST",
        body: JSON.stringify(payload),
    });
}

export async function changeMemberRole(
    userId: string,
    role: Role,
): Promise<TeamMember> {
    return request<TeamMember>(`/team/members/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
    });
}
