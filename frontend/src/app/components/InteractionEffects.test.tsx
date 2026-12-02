import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { InteractionEffects } from "./InteractionEffects";
import { AddMonitorSplit } from "./AddMonitorSplit";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});
it("limits pointer movement to four pixels and clears the highlight on leave", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    let next: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
        next = fn;
        return 1;
    });
    const { unmount } = render(
        <>
            <InteractionEffects />
            <button className="action-primary">Save</button>
        </>,
    );
    const button = screen.getByRole("button");
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 100, 50),
    );
    function move(type: string) {
        const event = new MouseEvent("pointermove", {
            bubbles: true,
            clientX: 100,
            clientY: 50,
        });
        Object.defineProperty(event, "pointerType", { value: type });
        button.dispatchEvent(event);
    }
    move("touch");
    expect(next).toBeUndefined();
    move("mouse");
    next!(0);
    const magnitude = Math.hypot(
        ...["--magnet-x", "--magnet-y"].map((name) =>
            parseFloat(button.style.getPropertyValue(name)),
        ),
    );
    expect(magnitude).toBeCloseTo(4);
    expect(button.style.getPropertyValue("--mx")).toBe("100%");
    fireEvent.pointerOut(button, { relatedTarget: document.body });
    expect(button.style.getPropertyValue("--magnet-x")).toBe("");
    expect(button.style.getPropertyValue("--mx")).toBe("");
    unmount();
});
it("animates invalid submission only once and respects reduced motion", () => {
    const media = { matches: true };
    vi.stubGlobal("matchMedia", () => media);
    render(
        <>
            <InteractionEffects />
            <form>
                <input aria-label="Email" required />
                <button type="submit">Send</button>
            </form>
        </>,
    );
    const button = screen.getByRole("button");
    const anim = { id: "" };
    button.animate = vi.fn().mockReturnValue(anim);
    button.getAnimations = vi
        .fn()
        .mockImplementation(() => (anim.id ? [anim] : []));
    const input = screen.getByLabelText("Email");
    fireEvent.invalid(input);
    fireEvent.invalid(input);
    expect(button.animate).toHaveBeenCalledTimes(1);
    media.matches = false;
    anim.id = "";
    fireEvent.invalid(input);
    expect(button.animate).toHaveBeenCalledTimes(1);
});

it("returns keyboard focus to the split-button trigger and dismisses its menu outside", () => {
    const onImport = vi.fn();
    render(
        <MemoryRouter>
            <AddMonitorSplit onImport={onImport} />
        </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", {
        name: "More ways to add monitors",
    });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const option = screen.getByRole("menuitem");
    expect(option).toHaveFocus();
    fireEvent.keyDown(option, { key: "Escape" });
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem"));
    expect(onImport).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
});
