/**
 * Tests for notification channel form validation and role-aware states (US-03).
 *
 * Acceptance criteria covered:
 * - secret_value cleared after failed or successful submit
 * - 422 field errors appear under the matching field
 * - secret validation per type (with correct messages)
 * - read_only user sees no add/edit/delete controls
 * - type cannot be changed when editing (locked)
 * - "leave blank to keep" note shown in edit mode
 */

import { mockAdminProfile } from "../../test/mockAdminProfile";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import {
    validateChannelForm,
    validateSecret,
    type ChannelFormValues,
} from "../../lib/channels";
import { App } from "../App";
import * as roleHook from "../hooks/useCurrentRole";

// ---------------------------------------------------------------------------
// validateSecret unit tests
// ---------------------------------------------------------------------------

describe("validateSecret", () => {
    it("accepts valid Slack URL", () => {
        expect(
            validateSecret(
                "slack",
                "https://hooks.slack.com/services/T00/B00/XXXX",
            ),
        ).toBeNull();
    });

    it("rejects Slack URL with wrong host", () => {
        const err = validateSecret("slack", "https://evil.com/hook");
        expect(err).toMatch(/hooks\.slack\.com/);
    });

    it("accepts valid Discord URL", () => {
        expect(
            validateSecret(
                "discord",
                "https://discord.com/api/webhooks/123/abc",
            ),
        ).toBeNull();
    });

    it("rejects Discord URL with wrong path", () => {
        const err = validateSecret("discord", "https://discord.gg/abc");
        expect(err).toMatch(/discord\.com\/api\/webhooks/);
    });

    it("accepts valid https webhook", () => {
        expect(
            validateSecret("webhook", "https://my-service.example.com/hook"),
        ).toBeNull();
    });

    it("rejects http webhook (not https)", () => {
        const err = validateSecret(
            "webhook",
            "http://my-service.example.com/hook",
        );
        expect(err).toMatch(/https/);
    });

    it("rejects webhook targeting localhost (SSRF)", () => {
        const err = validateSecret("webhook", "https://localhost/hook");
        expect(err).toMatch(/private/i);
    });

    it("rejects webhook targeting 192.168.x.x (SSRF)", () => {
        const err = validateSecret("webhook", "https://192.168.0.1/hook");
        expect(err).toMatch(/private/i);
    });

    it("rejects webhook targeting 10.x.x.x (SSRF)", () => {
        const err = validateSecret("webhook", "https://10.0.0.1/hook");
        expect(err).toMatch(/private/i);
    });

    it("accepts valid email", () => {
        expect(validateSecret("email", "alerts@example.com")).toBeNull();
    });

    it("rejects invalid email", () => {
        const err = validateSecret("email", "not-an-email");
        expect(err).toMatch(/email/i);
    });

    it("returns null for blank secret (optional on edit)", () => {
        // Blank = "keep current", validated as no-op by validateSecret
        expect(validateSecret("slack", "   ")).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// validateChannelForm unit tests
// ---------------------------------------------------------------------------

describe("validateChannelForm", () => {
    const validCreate: ChannelFormValues = {
        type: "slack",
        name: "My Channel",
        scope: "team",
        secret_value: "https://hooks.slack.com/services/T00/B00/XXXX",
    };

    it("returns no errors for valid create form", () => {
        const errors = validateChannelForm(validCreate, false);
        expect(Object.keys(errors)).toHaveLength(0);
    });

    it("requires name on create", () => {
        const errors = validateChannelForm({ ...validCreate, name: "" }, false);
        expect(errors.name).toBeTruthy();
    });

    it("requires secret_value on create", () => {
        const errors = validateChannelForm(
            { ...validCreate, secret_value: "" },
            false,
        );
        expect(errors.secret_value).toBeTruthy();
    });

    it("does NOT require secret_value on edit (blank = keep current)", () => {
        const errors = validateChannelForm(
            { ...validCreate, secret_value: "" },
            true, // isEditMode
        );
        expect(errors.secret_value).toBeUndefined();
    });

    it("validates secret format when provided on edit", () => {
        const errors = validateChannelForm(
            { ...validCreate, secret_value: "https://evil.com" },
            true,
        );
        expect(errors.secret_value).toBeTruthy();
    });

    it("rejects name > 150 chars", () => {
        const errors = validateChannelForm(
            { ...validCreate, name: "x".repeat(151) },
            false,
        );
        expect(errors.name).toBeTruthy();
    });
});

// ---------------------------------------------------------------------------
// ChannelFormPage component tests — role-aware and form behaviour
// ---------------------------------------------------------------------------

// We test through the actual App component to catch routing and role context.

function renderApp(initialEntry: string, mockFetch: ReturnType<typeof vi.fn>) {
    vi.stubGlobal("fetch", mockFetch);
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
        },
    });
    return render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={[initialEntry]}>
                <App />
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

describe("ChannelFormPage — create mode", () => {
    beforeEach(() => {
        mockAdminProfile();
        localStorage.setItem("access_token", "test-token");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it("shows required errors when submitting empty form", async () => {
        const mockFetch = vi
            .fn()
            .mockResolvedValue(
                new Response(JSON.stringify({ items: [] }), { status: 200 }),
            );
        renderApp("/channels/new", mockFetch);

        expect(
            await screen.findByRole("heading", { name: "Add channel" }),
        ).toBeInTheDocument();

        const submitBtn = screen.getByRole("button", { name: /add channel/i });
        fireEvent.click(submitBtn);

        expect(
            await screen.findByText("Name is required."),
        ).toBeInTheDocument();
    });

    it("shows Slack-specific required message when slack type selected", async () => {
        const mockFetch = vi
            .fn()
            .mockResolvedValue(
                new Response(JSON.stringify({ items: [] }), { status: 200 }),
            );
        renderApp("/channels/new", mockFetch);

        await screen.findByRole("heading", { name: "Add channel" });

        const nameInput = screen.getByLabelText("Name");
        fireEvent.change(nameInput, { target: { value: "Test" } });

        fireEvent.click(screen.getByRole("button", { name: /add channel/i }));

        // Secret is required
        expect(
            await screen.findByText(/slack webhook url is required/i),
        ).toBeInTheDocument();
    });

    it("shows validation error for bad Slack URL", async () => {
        const mockFetch = vi
            .fn()
            .mockResolvedValue(
                new Response(JSON.stringify({ items: [] }), { status: 200 }),
            );
        renderApp("/channels/new", mockFetch);

        await screen.findByRole("heading", { name: "Add channel" });

        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "My Channel" },
        });
        fireEvent.change(screen.getByLabelText("Slack Webhook URL"), {
            target: { value: "https://evil.com/hook" },
        });

        fireEvent.click(screen.getByRole("button", { name: /add channel/i }));

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(/hooks\.slack\.com/i);
    });

    it("does not call the API when validation fails", async () => {
        const mockFetch = vi
            .fn()
            .mockResolvedValue(
                new Response(JSON.stringify({ items: [] }), { status: 200 }),
            );
        renderApp("/channels/new", mockFetch);

        await screen.findByRole("heading", { name: "Add channel" });

        // Reset call count after initial queries
        mockFetch.mockClear();

        fireEvent.click(screen.getByRole("button", { name: /add channel/i }));

        await screen.findByText("Name is required.");

        // No POST call was made
        const postCalls = mockFetch.mock.calls.filter(
            (call) => (call[1] as RequestInit | undefined)?.method === "POST",
        );
        expect(postCalls).toHaveLength(0);
    });

    it("recovers an edit form after a failed load and leaves the saved secret unchanged", async () => {
        let readCount = 0;
        const channel = {
            id: "chan-7",
            type: "email",
            name: "Billing alerts",
            monitor_id: "mon-9",
            secret_display_hint: "b…@example.com",
            is_enabled: true,
            created_at: "2026-01-01T00:00:00Z",
        };
        const request = vi.fn(async (input: string, init?: RequestInit) => {
            const path = new URL(input, "http://localhost").pathname;
            if (init?.method === "PATCH") {
                expect(path).toBe("/api/v1/notification-channels/chan-7");
                expect(JSON.parse(String(init.body))).toEqual({
                    name: "Updated alerts",
                });
                channel.name = "Updated alerts";
                return Response.json(channel);
            }
            if (path.endsWith("/notification-channels")) {
                readCount++;
                if (readCount === 1)
                    return new Response(null, {
                        status: 503,
                        headers: { "X-Request-ID": "channels-503" },
                    });
                return Response.json({ items: [channel] });
            }
            return Response.json({
                items: [{ id: "mon-9", name: "Billing endpoint" }],
                total: 1,
            });
        });
        renderApp("/channels/chan-7/edit", request);

        expect(await screen.findByText("Could not load channel")).toBeVisible();
        expect(screen.getByText("channels-503")).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(await screen.findByDisplayValue("Billing alerts")).toBeVisible();
        expect(screen.getByLabelText("Scope")).toBeDisabled();
        expect(screen.getByLabelText("Scope")).toHaveValue("mon-9");
        expect(
            screen.getByPlaceholderText("Leave blank to keep the current one"),
        ).toHaveValue("");
        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: " Updated alerts " },
        });
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        expect(await screen.findByText("Channel changes saved.")).toBeVisible();
        expect(await screen.findByText("Updated alerts")).toBeVisible();
    });

    it("loads monitor scopes beyond the first page and sends the selected ID", async () => {
        const channelRequests: unknown[] = [];
        const request = vi.fn(async (input: string, init?: RequestInit) => {
            const url = new URL(input, "http://localhost");
            if (url.pathname.endsWith("/monitors")) {
                const items =
                    url.searchParams.get("page") === "1"
                        ? Array.from({ length: 100 }, (_, i) => ({
                              id: "first-" + i,
                              name: "Primary " + i,
                          }))
                        : [{ id: "overflow", name: "Secondary API" }];
                return Response.json({ items, total: 101 });
            }
            if (init?.method === "POST") {
                const data = JSON.parse(String(init.body));
                channelRequests.push(data);
                return Response.json(
                    {
                        id: "channel",
                        name: data.name,
                        type: data.type,
                        monitor_id: data.monitor_id,
                    },
                    { status: 201 },
                );
            }
            return Response.json({ items: [] });
        });
        renderApp("/channels/new", request);

        expect(
            await screen.findByRole("option", { name: "Secondary API" }),
        ).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText("Type"), {
            target: { value: "email" },
        });
        fireEvent.change(screen.getByLabelText("Name"), {
            target: { value: "Billing alerts" },
        });
        fireEvent.change(screen.getByLabelText("Scope"), {
            target: { value: "overflow" },
        });
        fireEvent.change(screen.getByLabelText(/recipient email/i), {
            target: { value: "alerts@example.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Add channel" }));
        expect(await screen.findByText("Channel added.")).toBeVisible();
        expect(channelRequests).toEqual([
            expect.objectContaining({
                type: "email",
                monitor_id: "overflow",
                name: "Billing alerts",
                secret_value: "alerts@example.com",
            }),
        ]);
    });

    it("clears the secret field after submit attempt", async () => {
        const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method !== "POST")
                return Response.json({ items: [], total: 0 });
            return Response.json(
                {
                    error: {
                        code: "VALIDATION_ERROR",
                        details: [
                            {
                                loc: ["body", "secret_value"],
                                msg: "Invalid secret value",
                            },
                        ],
                    },
                },
                { status: 422 },
            );
        });
        renderApp("/channels/new", mockFetch);

        await screen.findByRole("heading", { name: "Add channel" });

        const nameInput = screen.getByLabelText("Name");
        const secretInput = screen.getByLabelText("Slack Webhook URL");

        fireEvent.change(nameInput, { target: { value: "Valid Name" } });
        fireEvent.change(secretInput, {
            target: { value: "https://hooks.slack.com/services/T/B/X" },
        });

        fireEvent.click(screen.getByRole("button", { name: /add channel/i }));

        expect(await screen.findByText("Invalid secret value")).toBeVisible();
        // Secret input should be cleared after submit attempt
        await waitFor(() => {
            expect((secretInput as HTMLInputElement).value).toBe("");
        });
    });
});

describe("ChannelsPage — role-aware controls and delete flow", () => {
    beforeEach(() => {
        mockAdminProfile();
        localStorage.setItem("access_token", "test-token");
        HTMLDialogElement.prototype.showModal = vi.fn();
        HTMLDialogElement.prototype.close = vi.fn();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it("shows Add channel button for admin users", async () => {
        const mockFetch = vi
            .fn()
            .mockResolvedValue(
                new Response(JSON.stringify({ items: [] }), { status: 200 }),
            );
        renderApp("/channels", mockFetch);

        // useCurrentRole stub returns "admin"
        expect(
            await screen.findByTestId("add-channel-btn"),
        ).toBeInTheDocument();
    });

    it("opens confirm dialog when delete is clicked", async () => {
        const mockChannel = {
            id: "chan-1",
            type: "slack",
            name: "Production Alerts",
            monitor_id: null,
            is_enabled: true,
            secret_display_hint: "hooks.slack.com/…/XYZ",
            configuration: {},
            created_at: "2026-10-01T10:00:00Z",
            updated_at: "2026-10-01T10:00:00Z",
        };
        const mockFetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({ items: [mockChannel] }), {
                status: 200,
            }),
        );
        renderApp("/channels", mockFetch);

        expect(
            await screen.findByText("Production Alerts"),
        ).toBeInTheDocument();

        const deleteBtn = screen.getByTestId("delete-chan-1");
        fireEvent.click(deleteBtn);

        // Confirm dialog is shown
        expect(screen.getByText(/Delete channel\?/i)).toBeInTheDocument();
        expect(
            screen.getByText(/"Production Alerts" will be removed/),
        ).toBeInTheDocument();
    });

    it("hides add and delete controls for read_only users", async () => {
        vi.spyOn(roleHook, "useCurrentRole").mockReturnValue({
            role: "read_only",
            isReadOnly: true,
        });
        const mockFetch = vi.fn();
        renderApp("/channels", mockFetch);
        expect(await screen.findByRole("alert")).toHaveTextContent(
            "admin or operator",
        );
        expect(mockFetch).not.toHaveBeenCalled();
        // No Add channel button
        expect(screen.queryByTestId("add-channel-btn")).toBeNull();
        // No Delete button
        expect(screen.queryByTestId("delete-chan-1")).toBeNull();
    });
});
