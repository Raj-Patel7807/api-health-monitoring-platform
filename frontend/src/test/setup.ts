import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// Lazy route chunks can suspend independently of the mocked network requests.
configure({ asyncUtilTimeout: 4000 });

// Canvas rendering is covered in Chromium. jsdom has no 2D drawing implementation.
Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: () => null,
});

if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
        this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function () {
        this.removeAttribute("open");
    };
}
