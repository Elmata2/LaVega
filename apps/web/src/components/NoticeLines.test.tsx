// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import NoticeLines from "./NoticeLines";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("a refreshed bank is good news, also next to a bank that failed", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const refreshed = {
    kind: "bank-refreshed",
    aspsp: "Revolut",
    accounts: 0,
    txs: 3,
    at: 1_798_900_000_000,
  } as const;
  act(() => root.render(<NoticeLines notices={[refreshed]} tone="problem" />));
  expect(container.querySelector('[role="status"]')!.textContent).toContain("Revolut");
  expect(container.querySelector('[data-status-icon="success"]')).not.toBeNull();
  expect(container.querySelector('[role="alert"]')).toBeNull();

  const failed = { kind: "bank-refresh-failed", aspsp: "ING", reason: "unknown" } as const;
  act(() => root.render(<NoticeLines notices={[refreshed, failed]} tone="problem" />));
  expect(container.querySelector('[role="status"]')!.textContent).not.toContain("ING");
  expect(container.querySelector('[role="alert"]')!.textContent).toContain("ING");
  act(() => root.unmount());
});
