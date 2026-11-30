import { render, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GoogleSignInButton } from "./GoogleSignInButton";

afterEach(() => {
    vi.unstubAllEnvs();
    delete window.google;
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
    render(<GoogleSignInButton onSuccess={vi.fn()} onError={report} />);
    fireEvent.error(document.getElementById("google-identity-client")!);
    expect(report).toHaveBeenCalledWith(
        expect.stringMatching(/sign in with email/i),
    );
});
