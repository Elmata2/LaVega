// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  computePlan,
  ownAccounts,
  type Account,
  type CardCriteriaRow,
  type CardsFigures,
  type SectionResult,
  type Tx,
} from "@lavega/core";
import Optimalisatie from "./views/Optimalisatie";
import { CATALOGUE_ENTRIES } from "./catalogue-rates";
import CardsSection from "./plan/sections/CardsSection";
import { richPlanInput, richStore } from "./plan/richInput";
import type { PlanCtx } from "./plan/sections/types";
import type { UsePlan } from "./plan/usePlan";

/* The yearly fee a person types for a card is stored on the account. Optimalisatie and
 * the plan's card list read and write that one field, so a value set on either screen
 * shows on both. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement | null = null;
beforeEach(() => {
  document.cookie = "lavega_locale=en";
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

const account = (o: Partial<Account> = {}): Account => ({
  key: "pas",
  iban: "",
  name: "Mijn pas",
  bank: "Onbekend",
  entity: "Prive",
  currency: "EUR",
  balance: 1000,
  type: "Betaalrekening",
  ...o,
});
const spend = (month: number): Tx => ({
  id: `t${month}`,
  accountKey: "pas",
  date: `2025-${String(month).padStart(2, "0")}-15`,
  amount: -2500,
  currency: "EUR",
  counterparty: "Albert Heijn",
  description: "",
  category: "",
  manual: false,
});

const mountNode = (node: React.ReactNode): HTMLElement => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(node));
  return el;
};
const advice = computeCardAdvice({
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [],
  heldIds: [],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  asOf: "2026-10-27",
});
const mountOptimalisatie = (
  a: Account,
  onSaveCardFee?: (k: string, c: number | undefined) => Promise<void>,
  over: Partial<Parameters<typeof Optimalisatie>[0]> = {},
) =>
  mountNode(
    <Optimalisatie
      txs={Array.from({ length: 12 }, (_, i) => spend(i + 1))}
      accounts={[a]}
      rules={[]}
      own={ownAccounts([a])}
      asOf="2026-01-15"
      entries={CATALOGUE_ENTRIES}
      facts={[]}
      cardAdvice={advice}
      onRateCommit={() => {}}
      {...(onSaveCardFee ? { onSaveCardFee } : {})}
      {...over}
    />,
  );

const mountPlan = (
  a: Account,
  saveCardFee?: PlanCtx["saveCardFee"],
  statedPatch: Record<string, unknown> = {},
  savePaymentDay?: PlanCtx["savePaymentDay"],
) => {
  const rich = richStore();
  const store: typeof rich = {
    ...rich,
    current: new (rich.current.constructor as new (x: unknown) => typeof rich.current)({
      ...rich.current,
      ...Object.fromEntries(
        Object.entries(statedPatch).map(([k, v]) => [
          k,
          { value: v, source: "stated", at: "2026-10-24" },
        ]),
      ),
    }),
  };
  const base = computePlan(richPlanInput(store));
  const criteria: CardCriteriaRow = {
    cardKey: a.key,
    name: "Rekening",
    held: true,
    annualFee: { cents: null, known: false, asOf: null, sourceUrl: null },
    cashbackPct: { value: 0, tier: "assumed", asOf: null, sourceUrl: null },
    fxFeePct: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
    pointsPerEuro: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
    earnByCategory: "unknown",
    pointsExpiry: null,
    transferRatio: "unknown",
    insurance: "unknown",
  };
  const result = {
    ...base.sections.cards,
    figures: { ...base.sections.cards.figures, criteria: [criteria] },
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
    asOf: "2026-10-24",
    accounts: [a],
    profile: { store, update: vi.fn(async () => true), saveFailed: false },
    onNavigate: vi.fn(),
    ...(saveCardFee ? { saveCardFee } : {}),
    ...(savePaymentDay ? { savePaymentDay } : {}),
  };
  const c = mountNode(<CardsSection result={result} ctx={ctx} />);
  act(() => {
    c.querySelectorAll<HTMLButtonElement>("button[aria-expanded='false']").forEach((b) =>
      b.click(),
    );
  });
  return c;
};

const q = (c: ParentNode, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const typeInto = (input: HTMLElement, value: string) =>
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const colIndex = (c: HTMLElement, name: string) => {
  const i = [...c.querySelectorAll('[data-testid="setup-col"]')].findIndex((h) =>
    h.textContent?.includes(name),
  );
  if (i < 0)
    throw new Error(
      `no column ${name}: ${[...c.querySelectorAll('[data-testid="setup-col"]')].map((h) => h.textContent).join(" | ")}`,
    );
  return i;
};
const cellOf = (c: HTMLElement, row: string, name: string) =>
  c.querySelector(`[data-testid="setup-row-${row}"]`)!.querySelectorAll("td")[colIndex(c, name)]!;
const feeCell = (c: HTMLElement, name: string) => cellOf(c, "fee", name);
const planFee = (c: HTMLElement) =>
  q(c, "plan-cards-own-row")!.querySelector("dl")!.firstElementChild!.querySelector("dd")!;
const unmountCurrent = () => {
  act(() => root!.unmount());
  el!.remove();
  root = null;
};
const enter = (input: HTMLElement) =>
  act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
const flat = (t: string | null) => (t ?? "").replace(/\s+/g, "");
const card = (o: Partial<Account> = {}) =>
  account({ type: "Creditcard", name: "Mijn kaart", ...o });

test("Optimalisatie: an unknown card fee is a flag that opens an input and saves under the account", async () => {
  const save = vi.fn(async () => {});
  const c = mountOptimalisatie(card(), save);
  const flag = q(feeCell(c, "Onbekend"), "setup-flag-fee") as HTMLButtonElement;
  expect(flag.tagName).toBe("BUTTON");
  await act(async () => flag.click());
  const input = q(c, "setup-fee-input") as HTMLInputElement;
  typeInto(input, "12,50");
  await act(async () => input.blur());
  expect(save).toHaveBeenCalledWith("pas", 1250);
});

test("a typed card fee reads the same on Optimalisatie and in the plan list", () => {
  const a = card({ annualFeeCents: 1250 });
  const opt = mountOptimalisatie(a, async () => {});
  const optText = flat(feeCell(opt, "Onbekend").textContent);
  expect(optText).toContain("12.50");
  expect(optText).toContain("enteredbyyou");
  unmountCurrent();
  const plan = mountPlan(a, async () => {});
  expect(flat(planFee(plan).textContent)).toBe(optText);
});

test("one writer for both screens: the plan list saves under the same account key", async () => {
  const save = vi.fn(async () => {});
  const plan = mountPlan(card(), save);
  await act(async () => q(plan, "plan-cards-gap-annualFee")!.click());
  const input = q(plan, "plan-cards-fee-input") as HTMLInputElement;
  typeInto(input, "30");
  await act(async () => input.blur());
  expect(save).toHaveBeenCalledWith("pas", 3000);
});

test("an unnamed ING account plus a stated ING debit card: both screens say included, same text and source", () => {
  const a = account({ name: "Rekening", bank: "ING" });
  const stated = {
    credit: [],
    debit: ["ing-betaalpas"],
    repayment: null,
    balances: [],
    noCards: false,
    statedAt: "2026-11-01",
  };
  const opt = mountOptimalisatie(a, async () => {}, { stated });
  const optCell = q(opt, "setup-fee-included")!;
  expect(q(optCell.parentElement!, "setup-flag-fee")).toBeNull();
  expect(q(optCell.parentElement!, "setup-fee-edit")).toBeNull();
  const optHref = optCell.querySelector("a")!.getAttribute("href");
  unmountCurrent();
  const plan = mountPlan(a, async () => {}, { statedDebitCards: ["ing-betaalpas"] });
  const rows = [...plan.querySelectorAll('[data-testid="plan-cards-own-row"]')];
  expect(rows).toHaveLength(1);
  const cell = q(rows[0]!, "plan-cards-fee-included")!;
  expect(q(rows[0]!, "plan-cards-gap-annualFee")).toBeNull();
  expect(flat(cell.textContent)).toBe(flat(optCell.textContent));
  expect(flat(cell.textContent)).toContain("includedinyourbankpackage");
  expect(cell.querySelector("a")!.getAttribute("href")).toBe(optHref);
});

test("an included card ignores a typed fee in the plan", () => {
  const a = account({
    name: "ING betaalpas",
    bank: "ING",
    statedCardId: "ing-betaalpas",
    annualFeeCents: 999,
  });
  const plan = mountPlan(a, async () => {});
  expect(planFee(plan).textContent).not.toContain("9.99");
  expect(q(plan, "plan-cards-fee-included")).not.toBeNull();
});

test("a payment-account column whose card is included says so and that the package price is unknown; net unchanged, no editor", () => {
  const a = account({ name: "ING betaalpas", bank: "ING", statedCardId: "ing-betaalpas" });
  const named = mountOptimalisatie(a, async () => {}, { cardAdvice: null });
  const flag = q(feeCell(named, "ING"), "setup-flag-fee")!;
  expect(flag.textContent).toContain("Card included · package price unknown");
  expect(flag.getAttribute("aria-label")).toContain("package");
  expect(flag.getAttribute("aria-label")).not.toContain("annual fee");
  expect(q(named, "setup-fee-included")).toBeNull();
  expect(q(named, "setup-fee-input")).toBeNull();
  expect(q(named, "setup-fee-edit")).toBeNull();
  const href = q(feeCell(named, "ING"), "setup-card-included")!
    .querySelector("a")!
    .getAttribute("href");
  // The flag says "card included" once; the sub line is only the source link.
  expect(
    q(feeCell(named, "ING"), "setup-card-included")!.querySelector("span.block")!.textContent,
  ).not.toMatch(/card included/i);
  const net = flat(cellOf(named, "net", "ING").textContent);
  unmountCurrent();
  const unnamed = mountOptimalisatie(
    { ...a, statedCardId: undefined, name: "Rekening" },
    async () => {},
    {
      cardAdvice: null,
    },
  );
  expect(flat(cellOf(unnamed, "net", "ING").textContent)).toBe(net);
  unmountCurrent();
  const plan = mountPlan(a, async () => {});
  expect(q(plan, "plan-cards-fee-included")!.querySelector("a")!.getAttribute("href")).toBe(href);
});

test("a payment-account column with an unknown package price keeps its flag and an unknown net", () => {
  const a = account({ name: "Mijn pas", bank: "Onbekend", annualFeeCents: 999 });
  const c = mountOptimalisatie(a, async () => {}, { cardAdvice: null });
  expect(q(feeCell(c, "Onbekend betaalpas"), "setup-flag-fee")).not.toBeNull();
  expect(feeCell(c, "Onbekend betaalpas").textContent).not.toContain("9.99");
  expect(q(c, "setup-fee-input")).toBeNull();
  expect(q(cellOf(c, "net", "Onbekend betaalpas"), "setup-flag-net")).not.toBeNull();
});

test("an invalid amount keeps the editor open with a line saying why; a failed save says so", async () => {
  const save = vi.fn(async () => {
    throw new Error("down");
  });
  const plan = mountPlan(card(), save);
  await act(async () => q(plan, "plan-cards-gap-annualFee")!.click());
  const input = q(plan, "plan-cards-fee-input") as HTMLInputElement;
  for (const bad of ["abc", "-3", "4,555"]) {
    typeInto(input, bad);
    await enter(input);
    expect(q(plan, "plan-cards-fee-input")).not.toBeNull();
    expect(q(plan, "plan-cards-fee-input-error")!.textContent!.length).toBeGreaterThan(0);
  }
  expect(save).not.toHaveBeenCalled();
  expect(plan.textContent).toContain("per year");
  typeInto(input, "10");
  await enter(input);
  expect(save).toHaveBeenCalledWith("pas", 1000);
  expect(q(plan, "plan-cards-fee-input-error")!.textContent).toContain("Saving did not work");
  expect(q(plan, "plan-cards-fee-input")).not.toBeNull();
});

test("a credit card with no payment day shows a flag that saves the day under its account", async () => {
  const saveDay = vi.fn(async () => {});
  const plan = mountPlan(card(), async () => {}, {}, saveDay);
  expect(q(plan, "plan-cards-gap-paymentDay")).not.toBeNull();
  await act(async () => q(plan, "plan-cards-gap-paymentDay")!.click());
  const input = q(plan, "plan-cards-payment-day-input") as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  typeInto(input, "15");
  await enter(input);
  expect(saveDay).toHaveBeenCalledWith("pas", 15);
});

test("a set payment day reads as text and a bad day is refused", async () => {
  const saveDay = vi.fn(async () => {});
  const plan = mountPlan(card({ paymentDueDay: 15 }), async () => {}, {}, saveDay);
  expect(q(plan, "plan-cards-gap-paymentDay")).toBeNull();
  const edit = q(plan, "plan-cards-payment-day-edit")!;
  expect(edit.textContent).toBe("Payment day: the 15th");
  await act(async () => edit.click());
  const input = q(plan, "plan-cards-payment-day-input") as HTMLInputElement;
  typeInto(input, "32");
  await enter(input);
  expect(q(plan, "plan-cards-payment-day-input-error")).not.toBeNull();
  expect(saveDay).not.toHaveBeenCalled();
});

test("a debit card gets no payment day editor", () => {
  const plan = mountPlan(
    account(),
    async () => {},
    {},
    async () => {},
  );
  expect(q(plan, "plan-cards-own-row")).not.toBeNull();
  expect(q(plan, "plan-cards-payment-day")).toBeNull();
  expect(q(plan, "plan-cards-gap-paymentDay")).toBeNull();
});
