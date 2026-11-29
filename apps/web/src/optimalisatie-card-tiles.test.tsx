// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  makeFact,
  ownAccounts,
  TRAVEL_AGENT,
  type Account,
  type CardAdviceInput,
  type CatalogueEntryLike,
  type Tx,
} from "@lavega/core";
import Optimalisatie from "./views/Optimalisatie";
import type { StatedAnswers } from "./plan/optimalisatieStated";

/* The cards of Optimalisatie are columns of the comparison table "Jouw beste
 * opstelling" (one column per product, one row per fact). A figure LaVega holds is printed; a figure it does not hold is a warning
 * flag that goes to the place where it is filled in, and never a zero. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement | null = null;
beforeEach(() => {
  document.cookie = "lavega_locale=nl";
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

const cv = (value: number, extra: Record<string, unknown> = {}) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
  ...extra,
});
const card = (
  id: string,
  fee: number,
  o: { ppe?: number; fx?: number | null; cb?: number } = {},
): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: cv(fee, { period: "jaar" }),
      ...(o.fx === null ? {} : { fxFeePct: cv(o.fx ?? 0) }),
      pointsPerEuro: cv(o.ppe ?? 0),
      cashbackPct: cv(o.cb ?? 0),
    },
  }) as CatalogueEntryLike;

const GOLD = "american-express-gold-card";
const base: CardAdviceInput = {
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [card(GOLD, 240, { ppe: 1, fx: 2 }), card("cheap-card", 0)],
  heldIds: [GOLD],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  asOf: "2026-10-27",
};

const acc = (over: Partial<Account>): Account => ({
  key: "k",
  iban: "",
  name: "Rekening",
  bank: "ING",
  entity: "BV1",
  currency: "EUR",
  balance: 1000,
  ...over,
});
const spend = (key: string, month: number): Tx => ({
  id: key + month,
  accountKey: key,
  date: `2025-${String(month).padStart(2, "0")}-15`,
  amount: -2500,
  currency: "EUR",
  counterparty: "Albert Heijn",
  description: "",
  category: "",
  manual: false,
});
const ACCOUNTS = [acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 1.5 })];
const FACTS = [
  makeFact({
    agent: TRAVEL_AGENT,
    subject: "ING betaalpas",
    key: "cashbackPct",
    value: "0",
    source: "agent",
    updatedAt: "2026-08-18",
  }),
];

type Props = Parameters<typeof Optimalisatie>[0];
const mount = (over: Partial<Props> = {}): HTMLElement => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <Optimalisatie
        txs={Array.from({ length: 12 }, (_, i) => spend("ing", i + 1))}
        accounts={ACCOUNTS}
        rules={[]}
        own={ownAccounts(ACCOUNTS)}
        asOf="2026-01-15"
        entries={[]}
        facts={FACTS}
        onRateCommit={() => {}}
        {...over}
      />,
    ),
  );
  return el;
};
const columns = (c: HTMLElement) => [
  ...c.querySelectorAll<HTMLElement>('[data-testid="setup-col"]'),
];
/** One product of the table: its column header and the cells under it, by row. */
type Col = {
  head: HTMLElement;
  tone: string | undefined;
  cell: (row: string) => HTMLElement;
  /** Header text plus every cell of the column. */
  text: string;
  /** The column's own flags, in the cells. */
  flag: (id: string) => HTMLElement | null;
};
const colAt = (c: HTMLElement, index: number): Col => {
  const head = columns(c)[index]!;
  const cell = (row: string): HTMLElement =>
    c
      .querySelector<HTMLElement>(`[data-testid="setup-row-${row}"]`)!
      .querySelectorAll<HTMLElement>("td")[index]!;
  const rows = ["fee", "fx", "cashback", "rate", "net"];
  return {
    head,
    tone: head.dataset.tone,
    cell,
    text: [head.textContent ?? "", ...rows.map((r) => cell(r).textContent ?? "")].join(" "),
    flag: (id) => {
      for (const r of rows) {
        const f = cell(r).querySelector<HTMLElement>(`[data-testid="${id}"]`);
        if (f) return f;
      }
      return null;
    },
  };
};
const tileOf = (c: HTMLElement, name: string): Col => {
  const i = columns(c).findIndex((x) => x.textContent?.includes(name));
  if (i < 0) throw new Error(`no column for ${name}`);
  return colAt(c, i);
};

// re-pinned: tiles with facts -> columns of the setup table with the same facts in their cells
test("the held credit card and the recommended one are columns with their facts", () => {
  const advice = computeCardAdvice(base);
  expect(advice.verdict.kind).toBe("switch");
  const c = mount({ cardAdvice: advice });
  const held = tileOf(c, GOLD.toUpperCase());
  expect(held.tone).toBe("held");
  expect(held.head.textContent).toContain("Jouw kaart");
  expect(c.querySelector('[data-testid="setup-row-fee"]')!.textContent).toContain("Jaarkosten");
  expect(held.cell("fee").textContent).toMatch(/€\s240/);
  expect(c.querySelector('[data-testid="setup-row-fx"]')!.textContent).toContain("Buitenland");
  expect(held.cell("fx").textContent).toContain("2%");
  // re-pinned: "1 per euro" points fact on the tile -> the table has no points row, so it is absent
  expect(held.cell("cashback").textContent).toBe("0%");
  expect(
    c.querySelector('[data-testid="setup-table"], [data-testid="best-setup-table"]')!.textContent,
  ).not.toContain("per euro");
  const best = tileOf(c, "CHEAP-CARD");
  expect(best.tone).toBe("recommended");
  expect(best.head.textContent).toContain("Aanbevolen");
  expect(best.cell("fee").textContent).toContain("gratis");
  // Every fact of the held card is a figure LaVega holds: no flag in its cells.
  for (const r of ["fee", "fx", "cashback"]) {
    expect(held.cell(r).querySelector('[data-testid^="setup-flag"]')).toBeNull();
  }
});

test("a fact LaVega does not hold is a flag, not a zero, and the click opens Rekeningen", () => {
  const advice = computeCardAdvice({
    ...base,
    catalogue: [card(GOLD, 240, { fx: null }), card("cheap-card", 0)],
  });
  const open = vi.fn();
  const c = mount({ cardAdvice: advice, onOpenAccounts: open });
  const held = tileOf(c, GOLD.toUpperCase());
  const flag = held.flag("setup-flag-fx") as HTMLButtonElement;
  expect(flag.tagName).toBe("BUTTON");
  expect(flag.textContent).toContain("Tarief onbekend");
  expect(flag.getAttribute("aria-label")).toContain("niet bekend");
  expect(held.cell("fx").textContent).not.toContain("0");
  act(() => flag.click());
  expect(open).toHaveBeenCalledTimes(1);
});

test("without a place to fix it the flag opens its own sentence instead of going nowhere", () => {
  const advice = computeCardAdvice({
    ...base,
    catalogue: [card(GOLD, 240, { fx: null }), card("cheap-card", 0)],
  });
  const c = mount({ cardAdvice: advice });
  const flag = tileOf(c, GOLD.toUpperCase()).flag("setup-flag-fx")!;
  expect(flag.getAttribute("aria-expanded")).toBe("false");
  act(() => flag.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(flag.getAttribute("aria-expanded")).toBe("true");
  expect(c.querySelector('[data-testid="setup-flag-fx-detail"]')?.textContent ?? "").not.toBe("");
});

test("a connected debit card is a column too: the assumed cashback is marked, the unknown fee is a flag", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const ing = tileOf(c, "ING");
  expect(c.querySelector('[data-testid="setup-row-cashback"]')!.textContent).toContain("Cashback");
  expect(ing.cell("cashback").textContent).toContain("0%");
  expect(ing.flag("setup-flag-fee")).not.toBeNull();
});

// re-pinned: dashed tile -> placeholder column, once; the invite flag is a card flag in the net row
test("a stated card that is not connected is a placeholder column, once, with the invite flag in it", () => {
  const stated: StatedAnswers = {
    credit: [GOLD],
    debit: [],
    repayment: "full",
    balances: [],
    noCards: false,
    statedAt: "2026-11-01",
  };
  const open = vi.fn();
  const c = mount({
    entries: [card(GOLD, 240, { fx: 2 })],
    stated,
    onOpenAccounts: open,
  });
  const tile = tileOf(c, "American Express Gold Card");
  expect(columns(c).filter((t) => t.dataset.tone === "placeholder")).toHaveLength(1);
  expect(tile.tone).toBe("placeholder");
  expect(tile.head.textContent).toContain("Niet gekoppeld");
  const invite = tile.flag("setup-flag-card") as HTMLButtonElement;
  expect(invite.tagName).toBe("BUTTON");
  act(() => invite.click());
  expect(open).toHaveBeenCalledTimes(1);
});

test("a connected card LaVega cannot identify is a column with a flag that goes to the question", () => {
  const advice = computeCardAdvice({
    ...base,
    heldIds: [],
    unidentifiedCards: [{ accountKey: "CC1", label: "Mijn mystery kaart" }],
  });
  const c = mount({ cardAdvice: advice, onSaveStatedCard: async () => {} });
  const tile = tileOf(c, "Mijn mystery kaart");
  const flag = tile.flag("setup-flag-card") as HTMLButtonElement;
  expect(flag.textContent).toContain("Kaart onbekend");
  const ask = c.querySelector<HTMLElement>('[data-testid="plan-card-identify"]')!;
  const focus = vi.spyOn(ask.querySelector<HTMLElement>("input")!, "focus");
  act(() => flag.click());
  expect(focus).toHaveBeenCalled();
});

test("the business half shows no credit-card columns and no card verdict", () => {
  const c = mount({ entityScope: "business", cardAdvice: computeCardAdvice(base) });
  expect(c.textContent).not.toContain(GOLD.toUpperCase());
  expect(c.querySelector('[data-testid="optimalisatie-card-verdict"]')).toBeNull();
});

test("a connected credit card with plan advice is one column, not two", () => {
  const amex = acc({
    key: "AMEX1",
    bank: "American Express",
    name: "American Express Gold Card",
    type: "Creditcard",
    statedCardId: GOLD,
    balance: 0,
  });
  const accounts = [...ACCOUNTS, amex];
  const c = mount({
    accounts,
    own: ownAccounts(accounts),
    cardAdvice: computeCardAdvice(base),
  });
  expect(columns(c).filter((t) => t.textContent?.includes(GOLD.toUpperCase()))).toHaveLength(1);
  expect(columns(c).filter((t) => /American.Express/i.test(t.textContent ?? ""))).toHaveLength(1);
});

test("a switch verdict keeps one visible 'not checked' line", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const line = c.querySelector('[data-testid="plan-card-not-checked"]')!;
  expect(line.textContent).toBe("Niet gecontroleerd: acceptatie en voorwaarden.");
  expect(line.closest("details")).toBeNull();
});

test("a price rise shows its sentence as a visible line, not only on hover", () => {
  const txs = [
    ["n1", "2026-05-08", -15.99],
    ["n2", "2026-06-08", -15.99],
    ["n3", "2026-07-08", -17.99],
    ["n4", "2026-08-08", -17.99],
  ].map(
    ([id, date, amount]) =>
      ({ ...spend("ing", 1), id, date, amount, counterparty: "Netflix" }) as Tx,
  );
  const c = mount({ txs, asOf: "2026-08-16" });
  const line = c.querySelector('[data-testid="sub-change-detail"]')!;
  expect(line.textContent).toContain("Netflix");
  expect(line.textContent).toContain("per maand extra");
});
