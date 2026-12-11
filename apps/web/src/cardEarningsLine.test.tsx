// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import {
  emptyPlanPreferences,
  computePlan,
  ownAccounts,
  type Account,
  type CardCriteriaRow,
  type CardNet,
  type CardsFigures,
  type SectionResult,
  type Tx,
} from "@lavega/core";
import CardsSection from "./plan/sections/CardsSection";
import { richPlanInput, richStore } from "./plan/richInput";
import type { PlanCtx } from "./plan/sections/types";
import type { UsePlan } from "./plan/usePlan";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement | null = null;
const setLocale = (l: "nl" | "en") => {
  document.cookie = `lavega_locale=${l}`;
};
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

const MR = "American Express Membership Rewards";
const account = (o: Partial<Account>): Account => ({
  key: "cc",
  iban: "",
  name: "Amex",
  bank: "Onbekend",
  entity: "Prive",
  currency: "EUR",
  balance: 0,
  type: "Creditcard",
  ...o,
});
const spend = (accountKey: string, month: string): Tx => ({
  id: `${accountKey}-${month}`,
  accountKey,
  date: `${month}-10`,
  amount: -400,
  currency: "EUR",
  counterparty: "x",
  description: "x",
  category: "Overig",
  manual: false,
});
const FULL = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

const mount = (a: Account, txs: Tx[]) => {
  const rich = richStore();
  const base = computePlan(richPlanInput(rich));
  const criteria: CardCriteriaRow = {
    cardKey: a.key,
    name: "Amex",
    held: true,
    annualFee: { cents: 27000, known: true, asOf: "2026-11-01", sourceUrl: "https://e.test" },
    cashbackPct: { value: 0, tier: "assumed", asOf: null, sourceUrl: null },
    fxFeePct: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
    pointsPerEuro: { value: 1, tier: "measured", asOf: "2026-11-01", sourceUrl: "https://e.test" },
    earnByCategory: "unknown",
    pointsExpiry: null,
    transferRatio: "unknown",
    insurance: "unknown",
  };
  const net: CardNet = {
    cardKey: a.key,
    name: "Amex",
    programId: MR,
    spendCents: 0,
    earnedCents: null,
    feeShareCents: null,
    cashbackTier: "unknown",
    net: null,
    netCents: null,
    pointsEarned: null,
    pointsValueRange: null,
    inAdvice: true,
  };
  const result = {
    ...base.sections.cards,
    figures: { ...base.sections.cards.figures, criteria: [criteria], nets: [net] },
  } as SectionResult<CardsFigures>;
  const plan: UsePlan = {
    result: base,
    preferences: emptyPlanPreferences(),
    events: [],
    changes: { changes: [], statusChanges: [], material: false, baseline: false },
    changesSince: null,
    loaded: true,
    stateError: false,
    writeError: false,
    recompute: async () => {},
    setPreference: vi.fn(async () => {}),
    setLimit: vi.fn(async () => {}),
    appendPlanEvent: vi.fn(async () => {}),
  };
  const ctx: PlanCtx = {
    plan,
    asOf: "2026-12-11",
    accounts: [a],
    profile: { store: rich, update: vi.fn(async () => true), saveFailed: false },
    onNavigate: vi.fn(),
    cardEarnings: { txs, rules: [], own: ownAccounts([a]) },
  };
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<CardsSection result={result} ctx={ctx} />));
  act(() => {
    el!
      .querySelectorAll<HTMLButtonElement>("button[aria-expanded='false']")
      .forEach((b) => b.click());
  });
  return el;
};
const q = (c: ParentNode, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (t: string | null) => (t ?? "").replace(/\s+/g, " ");

test("a credit card with measured spend shows the earned line and the costs-more verdict (NL)", () => {
  setLocale("nl");
  const c = mount(
    account({}),
    FULL.map((m) => spend("cc", m)),
  );
  const line = text(q(c, "plan-cards-earnings")!.textContent);
  expect(line).toContain("Verdiend op deze kaart: ~4.800 punten per jaar");
  expect(line).toContain("0,3 cent per punt");
  expect(line).toContain("Referentiewaarde");
  expect(text(q(c, "plan-cards-earnings-verdict")!.textContent)).toBe("Kost meer dan hij oplevert");
});

test("EN strings render under the English locale", () => {
  setLocale("en");
  const c = mount(
    account({}),
    FULL.map((m) => spend("cc", m)),
  );
  expect(text(q(c, "plan-cards-earnings")!.textContent)).toContain(
    "Earned on this card: ~4,800 points per year",
  );
  expect(text(q(c, "plan-cards-earnings-verdict")!.textContent)).toBe("Costs more than it earns");
});

test("a debit card row has no earnings line", () => {
  setLocale("nl");
  const c = mount(
    account({ type: "Betaalrekening" }),
    FULL.map((m) => spend("cc", m)),
  );
  expect(q(c, "plan-cards-earnings")).toBeNull();
});

test("too few months is neutral text with no issue flag", () => {
  setLocale("nl");
  const c = mount(
    account({}),
    ["2026-10", "2026-11"].map((m) => spend("cc", m)),
  );
  const line = q(c, "plan-cards-earnings")!;
  expect(line.textContent).toBe("Nog te weinig maanden op deze kaart");
  expect(line.querySelector("button, [role='button'], [data-testid*='flag']")).toBeNull();
  expect(q(c, "plan-cards-earnings-verdict")).toBeNull();
});

test("a card mostly in another currency renders no earnings line", () => {
  setLocale("nl");
  const c = mount(
    account({}),
    FULL.map((m) => ({ ...spend("cc", m), currency: "USD" })),
  );
  expect(q(c, "plan-cards-earnings")).toBeNull();
});
