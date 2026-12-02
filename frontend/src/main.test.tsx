import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTokens, startSession } from "./lib/auth";

describe("main entrypoint", () => {
    afterEach(() => {
        clearTokens();
        localStorage.clear();
        document.body.innerHTML = "";
        vi.restoreAllMocks();
        vi.resetModules();
    });

    it("mounts the root application and reacts to session changes", async () => {
        const rootEl = document.createElement("div");
        rootEl.id = "root";
        document.body.appendChild(rootEl);

        const renderMock = vi.fn();
        const createRootMock = vi.fn(() => ({ render: renderMock }));

        vi.doMock("react-dom/client", () => ({
            default: { createRoot: createRootMock },
        }));

        vi.resetModules();
        localStorage.clear();
        await import("./main");

        expect(createRootMock).toHaveBeenCalledWith(rootEl);
        expect(renderMock).toHaveBeenCalledTimes(1);

        // First login changes session from null -> id (clears queryClient)
        startSession("access-1", "refresh-1");
        // Re-dispatching without changing login_session takes the unchanged branch
        window.dispatchEvent(new Event("auth-session-changed"));
        // Switching session / clearing changes session id again
        clearTokens();
    });
});
