import { useState, type KeyboardEvent } from "react";

type Props = {
    id: string;
    value: string;
    onChange: (value: string) => void;
    label?: string;
    guide?: boolean;
    placeholder?: string;
    autoComplete: "current-password" | "new-password";
};
export function PasswordField({
    id,
    value,
    onChange,
    label = "Password",
    guide = false,
    placeholder,
    autoComplete,
}: Props) {
    const [visible, setVisible] = useState(false);
    const [caps, setCaps] = useState(false);
    const length = Array.from(value).length;
    const hasText = Boolean(value.trim());
    const validLength = length >= 8 && length <= 128;
    const varied = [
        /[a-z]/.test(value),
        /[A-Z]/.test(value),
        /[0-9]/.test(value),
        /[^a-zA-Z0-9\s]/.test(value),
    ].filter(Boolean).length;
    const strength =
        hasText && validLength
            ? Math.min(
                  4,
                  1 +
                      Number(length >= 12) +
                      Number(length >= 16) +
                      Number(varied >= 3),
              )
            : 0;
    function detectCaps(event: KeyboardEvent<HTMLInputElement>) {
        setCaps(event.getModifierState("CapsLock"));
    }
    return (
        <div className="password-field">
            <div className="password-label">
                <label htmlFor={id}>{label}</label>
                <button
                    type="button"
                    className="password-toggle"
                    aria-controls={id}
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                >
                    {visible ? "Hide password" : "Show password"}
                </button>
            </div>
            <input
                id={id}
                type={visible ? "text" : "password"}
                autoComplete={autoComplete}
                autoCapitalize="none"
                spellCheck={false}
                minLength={guide ? 8 : undefined}
                maxLength={128}
                value={value}
                required
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={detectCaps}
                onKeyUp={detectCaps}
                onBlur={() => setCaps(false)}
                placeholder={placeholder}
                aria-describedby={
                    [
                        guide ? id + "-requirements" : "",
                        caps ? id + "-caps" : "",
                    ]
                        .filter(Boolean)
                        .join(" ") || undefined
                }
            />
            {caps && (
                <p id={id + "-caps"} className="caps-notice" role="status">
                    Caps Lock is on.
                </p>
            )}
            {guide && (
                <div className="password-guide" id={id + "-requirements"}>
                    <div className="strength-label">
                        <span>Password strength</span>
                        <meter
                            min={0}
                            max={4}
                            value={strength}
                            aria-label="Password strength"
                        />
                    </div>
                    <ul aria-label="Password requirements">
                        <li data-met={validLength}>
                            <span aria-hidden="true">
                                {validLength ? "✓" : "○"}
                            </span>{" "}
                            8–128 characters
                        </li>
                        <li data-met={hasText}>
                            <span aria-hidden="true">
                                {hasText ? "✓" : "○"}
                            </span>{" "}
                            At least one non-space character
                        </li>
                    </ul>
                </div>
            )}
        </div>
    );
}
