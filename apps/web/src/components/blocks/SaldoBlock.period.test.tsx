// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Account, Tx } from "@lavega/core";
import ChartSlot from "./ChartSlot";
import { forecast } from "./fixtures";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = "2026-08-16";
const ACCOUNT: Account = {
  key: "A",
  iban: "NL02ABNA0123456789",
  name: "Betaal",
  bank: "ABN AMRO",
  entity: "Prive",
  currency: "EUR",
  balance: 2_000,
  type: "Betaalrekening",
};
const tx = (id: string, date: string, amount: number): Tx => ({
  id,
  accountKey: "A",
  date,
  amount,
  currency: "EUR",
  counterparty: "x",
  description: "",
  category: "",
  manual: false,
});
// 7 days ago the position was 1.500 (+500 landed 3 days ago); 30 days ago it was
// 1.000 (+500 more landed 20 days ago); history reaches back 40 days.
const TXS = [tx("a", "2026-08-13", 500), tx("b", "2026-07-27", 500), tx("c", "2026-07-07", 0)];

let root: Root | null = null;
let container: HTMLElement | null = null;
beforeEach(() => {
  document.cookie = "lavega_locale=nl";
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  localStorage.clear();
  vi.restoreAllMocks();
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

function mount(accounts: Account[], onNavigate = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <ChartSlot
        saldo={{
          accounts,
          txs: TXS,
          scheduledFlows: [],
          asOf: ASOF,
          onNavigate,
          fxHistory: {},
          mode: "separate",
        }}
        cashflow={{ forecast, bufferCents: 500_000, onNavigate: () => {} }}
      />,
    ),
  );
  return onNavigate;
}
const select = () =>
  container!.querySelector<HTMLSelectElement>('select[aria-label="Periode totale positie"]')!;
const pill = () => container!.querySelector('[data-testid="delta-pill"]')?.textContent ?? null;
function choose(value: string) {
  act(() => {
    select().value = value;
    select().dispatchEvent(new Event("change", { bubbles: true }));
  });
}

test("the period defaults to 1 maand and offers the five Statistiek presets, no custom range", () => {
  mount([ACCOUNT]);
  expect(select().value).toBe("1m");
  expect(Array.from(select().options).map((o) => o.textContent)).toEqual([
    "1 week",
    "1 maand",
    "3 maanden",
    "6 maanden",
    "12 maanden",
  ]);
});

test("the % change follows the chosen period and is stored", () => {
  mount([ACCOUNT]);
  // 2.000 now against 1.000 thirty days ago.
  expect(pill()).toContain("100%");
  choose("1w");
  // against 1.500 seven days ago.
  expect(pill()).toContain("33%");
  expect(localStorage.getItem("lavega.homePeriod")).toBe("1w");
  // History is 40 days: three months back is unknown, so no percentage at all.
  choose("3m");
  expect(pill()).toBeNull();
  // ... and a short note says why instead of a blank.
  expect(container!.querySelector('[data-testid="short-history"]')?.textContent).toBe(
    "Pas 40 dagen",
  );
  choose("1m");
  expect(container!.querySelector('[data-testid="short-history"]')).toBeNull();
});

test("a stored period is honoured on mount; garbage gives 1 maand", () => {
  localStorage.setItem("lavega.homePeriod", "1w");
  mount([ACCOUNT]);
  expect(select().value).toBe("1w");
  act(() => root!.unmount());
  container!.remove();
  localStorage.setItem("lavega.homePeriod", "bogus");
  mount([ACCOUNT]);
  expect(select().value).toBe("1m");
});

test("the card shows neither comparison rows nor per-account lines", () => {
  mount([ACCOUNT]);
  const text = container!.textContent ?? "";
  expect(text).not.toContain("Vorige week");
  expect(text).not.toContain("Vorige maand");
  expect(text).not.toContain("rekening");
});

test("the period control hides on Cashflow, the switch stays", () => {
  mount([ACCOUNT]);
  const cashflow = Array.from(
    container!.querySelectorAll<HTMLInputElement>("input[type=radio]"),
  ).find((r) => r.closest("label")?.textContent?.trim() === "Cashflow")!;
  act(() => cashflow.click());
  expect(select()).toBeNull();
  expect(container!.querySelectorAll("input[type=radio]").length).toBe(2);
});

test("no flag when nothing is missing; a missing saldo gives one flag that goes to Rekeningen", () => {
  const nav = mount([ACCOUNT]);
  expect(container!.querySelector('[data-testid="issue-flag"]')).toBeNull();
  act(() => root!.unmount());
  container!.remove();

  const onNavigate = mount([
    ACCOUNT,
    { ...ACCOUNT, key: "B", name: "Spaar", bank: "Knab", balance: null },
  ]);
  const flag = container!.querySelector<HTMLButtonElement>('[data-testid="issue-flag"]')!;
  expect(flag.textContent).toBe("Ontbreekt");
  expect(flag.getAttribute("aria-label")).toContain("1 rekening nog zonder saldo (Knab)");
  expect(flag.getAttribute("aria-label")).toContain("niet meegeteld");
  act(() => flag.click());
  expect(onNavigate).toHaveBeenCalledWith("accounts");
  expect(nav).not.toHaveBeenCalled();
  // One flag, and the explanatory sentence is not printed as a line.
  expect(container!.querySelectorAll('[data-testid="issue-flag"]').length).toBe(1);
  expect(container!.textContent).not.toContain("nog zonder saldo");
});

test("with a graph the amount is said once: by the graph readout, not by a second figure above it", () => {
  mount([ACCOUNT]);
  expect(container!.querySelector(".lv-chart-readout-value")?.textContent).toContain("2.000");
  expect(container!.querySelector(".module-figure-value")).toBeNull();
});
