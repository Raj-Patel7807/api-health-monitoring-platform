import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ImportMarkdownModal } from "./ImportMarkdownModal";
import * as monitorsApi from "../../lib/monitorsApi";

vi.mock("../../lib/monitorsApi", async () => {
    const actual = await vi.importActual("../../lib/monitorsApi");
    return {
        ...actual,
        extractMonitorsFromMarkdown: vi.fn(),
        createMonitorsBatch: vi.fn(),
    };
});

describe("ImportMarkdownModal", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("renders nothing when isOpen is false", () => {
        const { container } = render(
            <ImportMarkdownModal
                isOpen={false}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        );
        expect(container.firstChild).toBeNull();
    });

    it("renders step 1 inputs and validates empty extraction", async () => {
        render(
            <ImportMarkdownModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        );

        expect(
            screen.getByText(/Import API Endpoints from Markdown/i),
        ).toBeInTheDocument();
        const extractBtn = screen.getByRole("button", {
            name: /Extract endpoints/i,
        });
        expect(extractBtn).toBeDisabled();

        const textarea = screen.getByPlaceholderText(
            /Paste API documentation here/i,
        );
        fireEvent.change(textarea, { target: { value: "   " } });
        expect(extractBtn).toBeDisabled();
    });

    it("transitions to step 2 after extracting endpoints and allows batch creation", async () => {
        const mockExtract = vi.mocked(monitorsApi.extractMonitorsFromMarkdown);
        mockExtract.mockResolvedValueOnce({
            endpoints: [
                {
                    name: "Health Ping",
                    method: "GET",
                    url: "https://api.example.com/health",
                    expected_status_code: 200,
                    timeout_seconds: 10,
                    check_interval_seconds: 60,
                    failure_threshold: 3,
                    recovery_threshold: 2,
                    description: null,
                },
            ],
            total_found: 1,
            warnings: [],
            used_llm: true,
        });

        const mockBatch = vi.mocked(monitorsApi.createMonitorsBatch);
        mockBatch.mockResolvedValueOnce({
            created: [],
            count: 1,
        });

        const handleSuccess = vi.fn();
        const handleClose = vi.fn();

        render(
            <ImportMarkdownModal
                isOpen={true}
                onClose={handleClose}
                onSuccess={handleSuccess}
            />,
        );

        const textarea = screen.getByPlaceholderText(
            /Paste API documentation here/i,
        );
        fireEvent.change(textarea, {
            target: { value: "### `GET /health`\nReturns 200 OK." },
        });

        const extractBtn = screen.getByRole("button", {
            name: /Extract endpoints/i,
        });
        fireEvent.click(extractBtn);

        await waitFor(() => {
            expect(
                screen.getByText(/Gemini Flash-Lite Agent/i),
            ).toBeInTheDocument();
        });

        expect(screen.getByDisplayValue("Health Ping")).toBeInTheDocument();
        expect(
            screen.getByDisplayValue("https://api.example.com/health"),
        ).toBeInTheDocument();

        const confirmBtn = screen.getByText(/Confirm & Add \(1\) Monitors/i);
        fireEvent.click(confirmBtn);

        await waitFor(() => {
            expect(mockBatch).toHaveBeenCalledTimes(1);
            expect(handleSuccess).toHaveBeenCalledWith(1);
        });
    });
    it("recovers from an empty extraction, imports an edited selection, and retains it after a failed save", async () => {
        const api = vi.mocked(monitorsApi.extractMonitorsFromMarkdown);
        const endpoint = {
            name: "Status",
            method: "GET" as const,
            url: "https://example.com/status",
            expected_status_code: 200,
            timeout_seconds: 10,
            check_interval_seconds: 60,
            failure_threshold: 3,
            recovery_threshold: 2,
            description: null,
        };
        api.mockResolvedValueOnce({
            endpoints: [],
            total_found: 0,
            warnings: [],
            used_llm: false,
        }).mockResolvedValueOnce({
            endpoints: [endpoint, { ...endpoint, name: "Second" }],
            total_found: 2,
            warnings: ["Review the base URL"],
            used_llm: false,
        });
        const batch = vi.mocked(monitorsApi.createMonitorsBatch);
        batch
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({ created: [], count: 1 });
        const success = vi.fn();
        const { container } = render(
            <ImportMarkdownModal
                isOpen
                onClose={vi.fn()}
                onSuccess={success}
            />,
        );
        const file = new File(["### GET /status"], "api.md", {
            type: "text/markdown",
        });
        fireEvent.change(container.querySelector("input[type=file]")!, {
            target: { files: [file] },
        });
        expect(
            await screen.findByDisplayValue("### GET /status"),
        ).toBeVisible();
        const extract = screen.getByRole("button", {
            name: /extract endpoints/i,
        });
        fireEvent.click(extract);
        expect(
            await screen.findByText(/no valid api endpoints/i),
        ).toBeVisible();
        fireEvent.click(extract);
        expect(await screen.findByText("Review the base URL")).toBeVisible();
        fireEvent.click(screen.getByLabelText("Select all endpoints"));
        expect(
            screen.getByRole("button", { name: /confirm & add/i }),
        ).toBeDisabled();
        fireEvent.click(screen.getByLabelText("Select Status"));
        fireEvent.change(screen.getByDisplayValue("Status"), {
            target: { value: "Service status" },
        });
        fireEvent.click(screen.getByRole("button", { name: /confirm & add/i }));
        expect(
            await screen.findByText(/failed to batch create monitors/i),
        ).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: /confirm & add/i }));
        await waitFor(() => expect(success).toHaveBeenCalledWith(1));
        expect(batch).toHaveBeenLastCalledWith([
            expect.objectContaining({
                name: "Service status",
                url: endpoint.url,
            }),
        ]);
    });
});
