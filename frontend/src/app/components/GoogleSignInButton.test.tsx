import {
    act,
    cleanup,
    render,
    fireEvent,
    screen,
    waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GoogleSignInButton } from "./GoogleSignInButton";

afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    delete window.google;
    delete document.documentElement.dataset.theme;
    document.getElementById("google-identity-client")?.remove();
});
it("initializes once when the SDK loads and uses the latest enabled handler", () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client");
    const first = vi.fn(),
        latest = vi.fn(),
        report = vi.fn();
    const { rerender, unmount } = render(
        <GoogleSignInButton onSuccess={first} onError={report} />,
    );
    const sdk = document.getElementById("google-identity-client")!;
    const initialize = vi.fn();
    window.google = {
        accounts: {
            id: { initialize, renderButton: vi.fn(), prompt: vi.fn() },
        },
    };
    fireEvent.load(sdk);
    const callback = initialize.mock.calls[0][0].callback;
    rerender(
        <GoogleSignInButton onSuccess={latest} onError={report} disabled />,
    );
    callback({ credential: "ignored" });
    expect(latest).not.toHaveBeenCalled();
    rerender(<GoogleSignInButton onSuccess={latest} onError={report} />);
    callback({ credential: "new" });
    expect(latest).toHaveBeenCalledWith("new");
    expect(first).not.toHaveBeenCalled();
    callback({});
    expect(report).toHaveBeenCalledWith("No credential returned from Google.");
    expect(initialize).toHaveBeenCalledTimes(1);
    unmount();
    callback({ credential: "late" });
    expect(latest).toHaveBeenCalledTimes(1);
});
it("keeps email login available when Google cannot load", () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client");
    const report = vi.fn();
    const { container } = render(
        <GoogleSignInButton onSuccess={vi.fn()} onError={report} />,
    );
    expect(container.querySelector(".google-btn-skeleton")).toBeInTheDocument();
    fireEvent.error(document.getElementById("google-identity-client")!);
    expect(report).toHaveBeenCalledWith(
        expect.stringMatching(/sign in with email/i),
    );
    expect(
        container.querySelector(".google-btn-skeleton"),
    ).not.toBeInTheDocument();
    expect(container.querySelector(".google-auth-wrapper")).toHaveAttribute(
        "data-status",
        "error",
    );
});

it("renders with clamped pixel width, centers the logo, and updates on resize without reinitializing", () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client");
    let measuredWidth = 520;
    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
        constructor(callback: ResizeObserverCallback) {
            resizeCallback = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
        () =>
            ({
                width: measuredWidth,
                height: 40,
                top: 0,
                left: 0,
                bottom: 40,
                right: measuredWidth,
                x: 0,
                y: 0,
                toJSON: () => ({}),
            }) as DOMRect,
    );

    const initialize = vi.fn();
    const renderButton = vi.fn();
    window.google = {
        accounts: {
            id: { initialize, renderButton, prompt: vi.fn() },
        },
    };

    render(
        <GoogleSignInButton
            onSuccess={vi.fn()}
            onError={vi.fn()}
            textType="signup_with"
        />,
    );

    expect(renderButton).toHaveBeenLastCalledWith(
        expect.any(HTMLDivElement),
        expect.objectContaining({
            width: 400,
            size: "large",
            text: "signup_with",
            shape: "rectangular",
            logo_alignment: "center",
        }),
    );

    measuredWidth = 246;
    act(() => {
        resizeCallback?.([], {} as ResizeObserver);
    });

    expect(renderButton).toHaveBeenLastCalledWith(
        expect.any(HTMLDivElement),
        expect.objectContaining({
            width: 246,
        }),
    );
    expect(initialize).toHaveBeenCalledTimes(1);
});

it("matches dark and light document themes and updates when theme changes", async () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "test-client");
    document.documentElement.dataset.theme = "dark";
    const initialize = vi.fn();
    const renderButton = vi.fn();
    window.google = {
        accounts: {
            id: { initialize, renderButton, prompt: vi.fn() },
        },
    };

    render(<GoogleSignInButton onSuccess={vi.fn()} onError={vi.fn()} />);
    expect(renderButton).toHaveBeenLastCalledWith(
        expect.any(HTMLDivElement),
        expect.objectContaining({ theme: "filled_black" }),
    );

    await act(async () => {
        document.documentElement.dataset.theme = "light";
        await Promise.resolve();
    });

    await waitFor(() => {
        expect(renderButton).toHaveBeenLastCalledWith(
            expect.any(HTMLDivElement),
            expect.objectContaining({ theme: "outline" }),
        );
    });
    expect(initialize).toHaveBeenCalledTimes(1);
});

it("renders full-width fallback button when Google client ID is absent", () => {
    vi.stubEnv("VITE_GOOGLE_CLIENT_ID", "");
    const report = vi.fn();
    render(
        <GoogleSignInButton
            onSuccess={vi.fn()}
            onError={report}
            textType="signup_with"
        />,
    );
    const button = screen.getByRole("button", { name: "Sign up with Google" });
    fireEvent.click(button);
    expect(report).toHaveBeenCalledWith(
        expect.stringMatching(/VITE_GOOGLE_CLIENT_ID/),
    );
});
