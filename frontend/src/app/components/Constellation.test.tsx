import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import type { DashboardMonitorRow } from "../../lib/dashboard";
import { Constellation } from "./Constellation";

it("keeps the picker and check details in sync with filtering, selection, and recovery", () => {
    const healthy: DashboardMonitorRow = {
        id: "catalog",
        name: "Catalog API",
        url: "https://example.test/catalog",
        health: "healthy",
        paused: false,
        lastCheckedAt: "2026-11-30T12:00:00Z",
        lastResponseTimeMs: 42,
        openIncidentId: null,
    };
    const failing: DashboardMonitorRow = {
        ...healthy,
        id: "checkout",
        name: "Checkout API",
        health: "failing",
        lastResponseTimeMs: null,
        openIncidentId: "checkout-incident",
    };
    const paused: DashboardMonitorRow = {
        ...failing,
        id: "search",
        name: "Search API",
        paused: true,
        openIncidentId: null,
    };
    const { rerender } = render(
        <MemoryRouter>
            <Constellation rows={[healthy, failing, paused]} />
        </MemoryRouter>,
    );
    const constellation = screen.getByRole("region", {
        name: "API constellation",
    });
    const picker = within(constellation).getByLabelText(
        "Endpoint in constellation",
    );
    expect(picker).toHaveValue("checkout");
    expect(
        within(constellation).getByRole("link", {
            name: "Open incident for Checkout API from constellation",
        }),
    ).toHaveAttribute("href", "/incidents/checkout-incident");

    fireEvent.change(picker, { target: { value: "catalog" } });
    expect(within(constellation).getByText("42 ms")).toBeVisible();
    expect(
        within(constellation).getByRole("link", {
            name: "Open Catalog API from constellation",
        }),
    ).toHaveAttribute("href", "/monitors/catalog");

    fireEvent.click(
        within(constellation).getByRole("button", { name: "Failing 1" }),
    );
    expect(within(picker).getAllByRole("option")).toHaveLength(1);
    expect(picker).toHaveValue("checkout");

    rerender(
        <MemoryRouter>
            <Constellation
                rows={[healthy, { ...failing, health: "healthy" }, paused]}
            />
        </MemoryRouter>,
    );
    expect(within(constellation).getByRole("status")).toHaveTextContent(
        "No failing endpoints",
    );
    fireEvent.click(
        within(constellation).getByRole("button", { name: "All 3" }),
    );
    expect(
        within(constellation).getByLabelText("Endpoint in constellation"),
    ).toHaveValue("catalog");
});
