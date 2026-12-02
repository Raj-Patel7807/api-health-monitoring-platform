import type { ClipboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { pasteTrimmed } from "./inputFormatting";

function makePasteEvent(
    text: string,
    value: string,
    selectionStart: number,
    selectionEnd: number,
) {
    const preventDefault = vi.fn();
    const input = {
        value,
        selectionStart,
        selectionEnd,
    } as HTMLInputElement;
    return {
        preventDefault,
        event: {
            currentTarget: input,
            clipboardData: {
                getData: () => text,
            },
            preventDefault,
        } as unknown as ClipboardEvent<HTMLInputElement>,
    };
}

describe("pasteTrimmed", () => {
    it("trims padded text when pasting into an empty field or replacing all", () => {
        const update = vi.fn();
        const emptyCase = makePasteEvent("  user@example.com  ", "", 0, 0);
        pasteTrimmed(emptyCase.event, update);
        expect(emptyCase.preventDefault).toHaveBeenCalledTimes(1);
        expect(update).toHaveBeenCalledWith("user@example.com");

        const replaceAllCase = makePasteEvent(
            "  new@example.com ",
            "old",
            0,
            3,
        );
        pasteTrimmed(replaceAllCase.event, update);
        expect(replaceAllCase.preventDefault).toHaveBeenCalledTimes(1);
        expect(update).toHaveBeenCalledWith("new@example.com");
    });

    it("leaves text untouched for partial selection or already-trimmed text", () => {
        const update = vi.fn();
        const partial = makePasteEvent("  pad  ", "existing", 2, 4);
        pasteTrimmed(partial.event, update);
        expect(partial.preventDefault).not.toHaveBeenCalled();

        const clean = makePasteEvent("clean@example.com", "", 0, 0);
        pasteTrimmed(clean.event, update);
        expect(clean.preventDefault).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });
});
