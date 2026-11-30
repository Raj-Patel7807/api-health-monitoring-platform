import { Link } from "react-router-dom";
import { useState } from "react";

export function Brand() {
    return (
        <Link to="/" className="identity" aria-label="PulseWatch home">
            <span className="identity-mark" aria-hidden="true" />
            <span>PulseWatch</span>
        </Link>
    );
}

export function ThemePicker() {
    const [theme, setTheme] = useState(
        () => document.documentElement.dataset.theme || "system",
    );
    return (
        <label className="theme-picker">
            <span aria-hidden="true">◐</span>
            <select
                aria-label="Color theme"
                value={theme}
                onChange={(event) => {
                    const value = event.target.value;
                    const root = document.documentElement;
                    root.dataset.themeSwitching = "";
                    root.dataset.theme = value;
                    setTheme(value);
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            if (root.dataset.theme === value) {
                                delete root.dataset.themeSwitching;
                            }
                        });
                    });
                    try {
                        localStorage.setItem("monitor-theme", value);
                    } catch {
                        /* Keep the selection for this session. */
                    }
                }}
            >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
            </select>
        </label>
    );
}

export function PublicHeader() {
    return (
        <header className="public-header marketing-header">
            <Brand />
            <nav
                className="marketing-section-nav"
                aria-label="Explore PulseWatch"
            >
                <a href="#workflow">How it works</a>
                <a href="#demo">Product demo</a>
                <a href="#capabilities">Capabilities</a>
            </nav>
            <nav className="marketing-account" aria-label="Account">
                <Link to="/login" className="login-link">
                    Log in
                </Link>
                <Link className="action action-ink" to="/signup">
                    Sign up <span aria-hidden="true">↗</span>
                </Link>
            </nav>
        </header>
    );
}
