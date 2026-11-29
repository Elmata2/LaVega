// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import type { PortfolioAlert, PortfolioAlertAgentAction } from "@lavega/core";
import { PortfolioAlertsStrip } from "./PortfolioAlertsStrip.js";
import { setAlertsOwner } from "../lib/alertsResource.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => {
  act(() => {
    for (const root of roots) root.unmount();
    roots.length = 0;
  });
  setAlertsOwner(null);
  localStorage.clear();
  document.body.replaceChildren();
});

const roots: Array<ReturnType<typeof createRoot>> = [];

const alert = (overrides: Partial<PortfolioAlert> & { id: string }): PortfolioAlert => ({
  kind: "concentration_holding",
  severity: "warning",
  symbol: "ASML",
  sector: null,
  title: "ASML is 30.0% of the portfolio",
  detail: "Above the 20.0% single-holding limit.",
  metric: 0.3,
  threshold: 0.2,
  asOf: "2026-01-10",
  action: { kind: "position", symbol: "ASML", label: "View position" },
  ...overrides,
});

function mount(
  alerts: readonly PortfolioAlert[],
  onAgentAction?: (action: PortfolioAlertAgentAction) => void,
) {
  setAlertsOwner("test");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() =>
    root.render(
      <MemoryRouter>
        <PortfolioAlertsStrip alerts={alerts} onAgentAction={onAgentAction} />
      </MemoryRouter>,
    ),
  );
  return { container, root };
}

test("renders nothing without active alerts", () => {
  const { container } = mount([]);
  expect(container.querySelector('[data-portfolio-alerts="strip"]')).toBeNull();
});

test("shows the lead alert, its warning style and a position link", () => {
  const { container } = mount([alert({ id: "concentration_holding:ASML" })]);
  const strip = container.querySelector('[data-portfolio-alerts="strip"]')!;
  expect(strip.className).toContain("border-warning/30");
  expect(strip.textContent).toContain("ASML is 30.0% of the portfolio");
  expect(strip.querySelector('a[href="/positions/ASML"]')?.textContent).toBe("View position");
});

test("info-only alerts use the neutral card style", () => {
  const { container } = mount([
    alert({
      id: "upcoming_earnings:ASML:2026-01-17",
      kind: "upcoming_earnings",
      severity: "info",
      title: "ASML reports earnings on 2026-01-17",
    }),
  ]);
  const strip = container.querySelector('[data-portfolio-alerts="strip"]')!;
  expect(strip.className).toContain("border-border");
  expect(strip.className).not.toContain("border-warning/30");
});

test("multiple alerts expand, and an agent action calls the handler", () => {
  const onAgentAction = vi.fn();
  const { container } = mount(
    [
      alert({ id: "concentration_holding:ASML" }),
      alert({
        id: "concentration_sector:Information Technology",
        kind: "concentration_sector",
        symbol: null,
        sector: "Information Technology",
        title: "Information Technology is 45.0% of the portfolio",
        action: {
          kind: "agent",
          agentId: "charlie_munger",
          symbol: null,
          prompt: "Review the sector concentration.",
          label: "Discuss with Charlie",
        },
      }),
    ],
    onAgentAction,
  );
  const toggle = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "2 alerts",
  )!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  act(() => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const panel = container.querySelector(`#${CSS.escape(toggle.getAttribute("aria-controls")!)}`)!;
  expect(panel.textContent).toContain("Information Technology is 45.0% of the portfolio");
  const agentButton = Array.from(panel.querySelectorAll("button")).find(
    (button) => button.textContent === "Discuss with Charlie",
  )!;
  act(() => agentButton.click());
  expect(onAgentAction).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "agent", agentId: "charlie_munger" }),
  );
});

test("dismissing the last alert removes the strip", () => {
  const { container } = mount([alert({ id: "concentration_holding:ASML" })]);
  const dismiss = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === "Dismiss",
  )!;
  act(() => dismiss.click());
  expect(container.querySelector('[data-portfolio-alerts="strip"]')).toBeNull();
});
