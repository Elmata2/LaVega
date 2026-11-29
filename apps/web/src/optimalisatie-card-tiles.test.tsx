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

/* The cards of Optimalisatie are tiles in the card art of the Kaarten block on
 * Home. A figure LaVega holds is printed; a figure it does not hold is a warning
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
        busy={false}
        entries={[]}
        facts={FACTS}
        onRateCommit={() => {}}
        {...over}
      />,
    ),
  );
  return el;
};
const tiles = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-testid="card-tile"]')];
const tileOf = (c: HTMLElement, name: string) => {
  const t = tiles(c).find((x) => x.textContent?.includes(name));
  if (!t) throw new Error(`no tile for ${name}`);
  return t;
};

test("the held credit card and the recommended one are tiles with their facts", () => {
  const advice = computeCardAdvice(base);
  expect(advice.verdict.kind).toBe("switch");
  const c = mount({ cardAdvice: advice });
  const held = tileOf(c, GOLD.toUpperCase());
  expect(held.dataset.tone).toBe("held");
  expect(held.textContent).toContain("Jouw kaart");
  expect(held.textContent).toContain("Jaarkosten");
  expect(held.textContent).toContain("€ 240");
  expect(held.textContent).toContain("Buitenland");
  expect(held.textContent).toContain("2%");
  expect(held.textContent).toContain("1 per euro");
  const best = tileOf(c, "CHEAP-CARD");
  expect(best.dataset.tone).toBe("recommended");
  expect(best.textContent).toContain("Aanbevolen");
  expect(best.textContent).toContain("gratis");
  // Everything on the tile is a figure LaVega holds: no flag here.
  expect(held.querySelector('[data-testid^="tile-flag"]')).toBeNull();
});

test("a fact LaVega does not hold is a flag, not a zero, and the click opens Rekeningen", () => {
  const advice = computeCardAdvice({
    ...base,
    catalogue: [card(GOLD, 240, { fx: null }), card("cheap-card", 0)],
  });
  const open = vi.fn();
  const c = mount({ cardAdvice: advice, onOpenAccounts: open });
  const held = tileOf(c, GOLD.toUpperCase());
  const flag = held.querySelector<HTMLButtonElement>('[data-testid="tile-flag-fx"]')!;
  expect(flag.tagName).toBe("BUTTON");
  expect(flag.textContent).toContain("Tarief onbekend");
  expect(flag.getAttribute("aria-label")).toContain("niet bekend");
  expect(held.textContent).not.toContain("Buitenland0");
  act(() => flag.click());
  expect(open).toHaveBeenCalledTimes(1);
});

test("without a place to fix it the flag opens its own sentence instead of going nowhere", () => {
  const advice = computeCardAdvice({
    ...base,
    catalogue: [card(GOLD, 240, { fx: null }), card("cheap-card", 0)],
  });
  const c = mount({ cardAdvice: advice });
  const flag = tileOf(c, GOLD.toUpperCase()).querySelector<HTMLElement>(
    '[data-testid="tile-flag-fx"]',
  )!;
  expect(flag.getAttribute("aria-expanded")).toBe("false");
  act(() => flag.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(flag.getAttribute("aria-expanded")).toBe("true");
  expect(c.querySelector('[data-testid="tile-flag-fx-detail"]')?.textContent ?? "").not.toBe("");
});

test("a connected debit card is a tile too: the assumed cashback is marked, the unknown fee is a flag", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const ing = tileOf(c, "ING");
  expect(ing.textContent).toContain("Cashback");
  expect(ing.textContent).toContain("0%");
  expect(ing.querySelector('[data-testid="tile-flag-fee"]')).not.toBeNull();
});

test("a stated card that is not connected is a dashed tile, once, with the invite flag below", () => {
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
  expect(tiles(c).filter((t) => t.dataset.tone === "placeholder")).toHaveLength(1);
  expect(tile.dataset.tone).toBe("placeholder");
  expect(tile.textContent).toContain("Niet gekoppeld");
  const invite = c.querySelector<HTMLButtonElement>('[data-testid="cashback-stated-invite"]')!;
  expect(invite.tagName).toBe("BUTTON");
  act(() => invite.click());
  expect(open).toHaveBeenCalledTimes(1);
});

test("a connected card LaVega cannot identify is a tile with a flag that goes to the question", () => {
  const advice = computeCardAdvice({
    ...base,
    heldIds: [],
    unidentifiedCards: [{ accountKey: "CC1", label: "Mijn mystery kaart" }],
  });
  const c = mount({ cardAdvice: advice, onSaveStatedCard: async () => {} });
  const tile = tileOf(c, "Mijn mystery kaart");
  const flag = tile.querySelector<HTMLButtonElement>('[data-testid="tile-flag-card"]')!;
  expect(flag.textContent).toContain("Kaart onbekend");
  const ask = c.querySelector<HTMLElement>('[data-testid="plan-card-identify"]')!;
  const focus = vi.spyOn(ask.querySelector<HTMLElement>("input")!, "focus");
  act(() => flag.click());
  expect(focus).toHaveBeenCalled();
});

test("the business half shows no credit-card tiles and no card verdict", () => {
  const c = mount({ entityScope: "business", cardAdvice: computeCardAdvice(base) });
  expect(c.textContent).not.toContain(GOLD.toUpperCase());
  expect(c.querySelector('[data-testid="optimalisatie-card-verdict"]')).toBeNull();
});

test("a connected credit card with plan advice is one tile, not two", () => {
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
  expect(tiles(c).filter((t) => t.textContent?.includes(GOLD.toUpperCase()))).toHaveLength(1);
  expect(tiles(c).filter((t) => /American.Express/i.test(t.textContent ?? ""))).toHaveLength(1);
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
