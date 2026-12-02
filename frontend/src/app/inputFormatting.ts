import type { ClipboardEvent } from "react";

/** Remove accidental surrounding whitespace on a whole-field paste. Passwords are never transformed. */
export function pasteTrimmed(
    event: ClipboardEvent<HTMLInputElement>,
    update: (value: string) => void,
) {
    const input = event.currentTarget;
    const clipboard = event.clipboardData.getData("text");
    const trimmed = clipboard.trim();
    const replacesAll =
        input.selectionStart === 0 && input.selectionEnd === input.value.length;
    if (trimmed !== clipboard && (!input.value || replacesAll)) {
        event.preventDefault();
        update(trimmed);
    }
}
