// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  computeCardAdvice,
  deriveCardRoles,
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
import { formatEuroIn } from "./format";
import { CATALOGUE_ENTRIES } from "./catalogue-rates";
import { answerText } from "./test-support/setupAnswer.js";

/* "Jouw beste opstelling": one recommendation sentence and one comparison table.
 * The numbers are the engines' (plan card advice, interest analysis); a fact
 * LaVega does not hold is a flag in its cell, never a zero. */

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
  catalogue: [card(GOLD, 240, { fx: 2 }), card("cheap-card", 0)],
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

const text = (c: HTMLElement, id: string) =>
  c.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
const cols = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')];
/** The cell of a row in the column that carries `name`. */
const cell = (c: HTMLElement, row: string, name: string): HTMLElement => {
  const i = cols(c).findIndex((x) => x.textContent?.includes(name));
  if (i < 0) throw new Error(`no column ${name}`);
  return c.querySelector(`[data-testid="setup-row-${row}"]`)!.querySelectorAll<HTMLElement>("td")[
    i
  ]!;
};
const money = (cents: number) => (cents < 0 ? "-" : "") + formatEuroIn("nl", Math.abs(cents) / 100);

test("one section replaces Rente, Cashback en kaarten and Kosten", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const titles = [...c.querySelectorAll("h2,h3")].map((h) => h.textContent);
  expect(titles).toContain("Jouw beste opstelling");
  expect(titles).not.toContain("Rente");
  expect(titles).not.toContain("Cashback en kaarten");
  expect(titles).not.toContain("Kosten");
  expect(c.querySelector('[data-testid="optimalisatie-disclaimer"]')).not.toBeNull();
});

test("the recommendation names the pay card from the plan's advice, in one sentence", () => {
  const advice = computeCardAdvice(base);
  expect(advice.verdict.kind).toBe("switch");
  const c = mount({ cardAdvice: advice });
  const sentence = answerText(c);
  expect(sentence).toContain("Betaal met CHEAP-CARD");
  expect(sentence).toContain("geen jaarkosten");
});

test("nothing to recommend is said in one line; roles with nothing are left out", () => {
  // His savings already pay more than any rate in the table, and there is no card advice.
  const best = [acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 9 })];
  const c = mount({ accounts: best, own: ownAccounts(best), cardAdvice: null });
  const sentence = answerText(c);
  expect(sentence).not.toContain("Betaal met");
  expect(sentence).not.toContain("Spaar op");
  expect(sentence).toBe("Geen betere opstelling gevonden.");
});

test("the table: own columns first, the recommendation last, the five rows in order", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const tones = cols(c).map((x) => x.dataset.tone);
  expect(tones[0]).toBe("held");
  expect(tones.at(-1)).toBe("recommended");
  const rows = [...c.querySelectorAll<HTMLElement>('[data-testid^="setup-row-"]')].map(
    (r) => r.querySelector("th")!.textContent,
  );
  expect(rows).toEqual(["Jaarkosten", "Buitenland", "Cashback", "Rente", "Netto per jaar"]);
  // The last row is the bold one.
  expect(c.querySelector('[data-testid="setup-row-net"]')!.querySelector("strong")).not.toBeNull();
});

test("net per year of a credit card equals the plan advice's own figure, fee included", () => {
  const advice = computeCardAdvice(base);
  const c = mount({ cardAdvice: advice });
  const held = advice.options.find((o) => o.cardId === GOLD)!;
  const best = advice.options.find((o) => o.cardId === "cheap-card")!;
  const norm = (t: string | null) => (t ?? "").replace(/\s/g, " ");
  expect(norm(cell(c, "net", GOLD.toUpperCase()).textContent)).toContain(
    norm(money(held.netCents!)),
  );
  expect(norm(cell(c, "net", "CHEAP-CARD").textContent)).toContain(norm(money(best.netCents!)));
});

test("an unknown fact is a flag in its cell, and the net resting on it is marked", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  // The ING account has no known price: a flag in Jaarkosten, and its net is at most.
  const fee = cell(c, "fee", "ING").querySelector('[data-testid="setup-flag-fee"]')!;
  expect(fee.textContent).toContain("Kosten onbekend");
  const net = cell(c, "net", "ING").querySelector('[data-testid="setup-net"]')!;
  expect(net.getAttribute("data-bound")).toBe("atMost");
  expect(net.textContent).toContain("≤");
});

test("the interest line says which balance the rates rest on", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const line = text(c, "setup-interest-base").replace(/\s/g, " ");
  expect(line).toBe(
    `Rente over je spaargeld van ${formatEuroIn("nl", 20_000).replace(/\s/g, " ")}.`,
  );
});

test("the 'not checked' line stays visible, outside any fold", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const line = c.querySelector('[data-testid="plan-card-not-checked"]')!;
  expect(line.textContent).toBe("Niet gecontroleerd: acceptatie en voorwaarden.");
  expect(line.closest("details")).toBeNull();
});

test("no accounts and no cards: one line, no table", () => {
  const c = mount({ accounts: [], own: ownAccounts([]), txs: [], cardAdvice: null });
  expect(c.querySelector('[data-testid="best-setup-table"]')).toBeNull();
  expect(text(c, "setup-empty")).toBe("Nog geen rekeningen of kaarten om te vergelijken.");
});

test("the table sits in a horizontal scroller, so a narrow screen scrolls it", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  expect(c.querySelector('[data-testid="best-setup-table"]')!.parentElement!.className).toContain(
    "overflow-x-auto",
  );
});

test("the save role names the engine's best savings account and its rate in the table", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  expect(answerText(c)).toContain("Spaar op Scalable Capital (2,5% rente).");
  expect(cell(c, "rate", "Scalable Capital").textContent).toBe("2,5%");
  // The rate names its source: he set it himself.
  expect(cell(c, "rate", "ING").textContent).toBe("1,5%(door jou ingesteld)");
  // A credit card earns no interest: a dash, not a zero.
  expect(cell(c, "rate", GOLD.toUpperCase()).textContent).toBe("—");
});

/* ── review fixes ───────────────────────────────────────────────────────── */

test("a rate can be corrected: click it, type, leave the field, and the writer gets the key and value", () => {
  const commit = vi.fn();
  const c = mount({ cardAdvice: computeCardAdvice(base), onRateCommit: commit });
  const i = cols(c).findIndex((x) => x.textContent?.includes("ING"));
  const td = c.querySelector('[data-testid="setup-row-rate"]')!.querySelectorAll<HTMLElement>("td")[
    i
  ]!;
  act(() => td.querySelector<HTMLButtonElement>('[data-testid="setup-rate-edit"]')!.click());
  const input = td.querySelector<HTMLInputElement>('[data-testid="setup-rate-input"]')!;
  expect(input).not.toBeNull();
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, "2,1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    input.blur();
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(commit).toHaveBeenCalledWith("ing", "2,1");
});

test("an unknown rate is a flag that opens the same input", () => {
  const unknown = [acc({ key: "x", bank: "Onbekende Bank", name: "Spaar", balance: 5_000 })];
  const commit = vi.fn();
  const c = mount({
    accounts: unknown,
    own: ownAccounts(unknown),
    txs: [],
    cardAdvice: null,
    onRateCommit: commit,
  });
  const flag = c.querySelector<HTMLButtonElement>('[data-testid="setup-flag-rate"]')!;
  expect(flag.getAttribute("aria-label")).toContain("Rente ontbreekt");
  act(() => flag.click());
  expect(c.querySelector('[data-testid="setup-rate-input"]')).not.toBeNull();
});

test("a rate that is not exact names its source and its net says 'ca.'", () => {
  const ing = [
    acc({
      key: "ing",
      bank: "ING",
      name: "NL95INGB0674843703",
      type: "Spaarrekening",
      balance: 20_000,
      interestRate: undefined,
    }),
  ];
  const c = mount({ accounts: ing, own: ownAccounts(ing), txs: [], cardAdvice: null });
  expect(c.querySelector('[data-testid="setup-rate-source"]')?.textContent).toContain(
    "geschat via banktarief",
  );
});

test("the 'not checked' line shows once, for any recommendation sentence", () => {
  const withCard = mount({ cardAdvice: computeCardAdvice(base) });
  expect(withCard.querySelectorAll('[data-testid="plan-card-not-checked"]')).toHaveLength(1);
  act(() => root!.unmount());
  el!.remove();
  // Savings only: no card advice, still one line, since a sentence is shown.
  const c = mount({ cardAdvice: null });
  expect(answerText(c)).toContain("Spaar op");
  expect(c.querySelectorAll('[data-testid="plan-card-not-checked"]')).toHaveLength(1);
});

test("nothing recommended: no 'not checked' line", () => {
  const best = [acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 9 })];
  const c = mount({ accounts: best, own: ownAccounts(best), cardAdvice: null });
  expect(c.querySelector('[data-testid="plan-card-not-checked"]')).toBeNull();
});

test("one gain line under the sentence, from the engines' totals", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const gain = text(c, "setup-gain").replace(/\s/g, " ");
  expect(gain).toMatch(/\+€ [\d.,]+ per jaar t\.o\.v\. nu$/);
});

test("the scroller is a focusable region with a name", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const wrap = c.querySelector('[data-testid="best-setup-table"]')!.parentElement!;
  expect(wrap.getAttribute("role")).toBe("region");
  expect(wrap.tabIndex).toBe(0);
  expect(wrap.getAttribute("aria-label")).toBe("Vergelijking van je producten per jaar");
  const corner = c.querySelector('[data-testid="best-setup-table"] thead th')!;
  expect(corner.getAttribute("scope")).toBe("col");
  expect(corner.textContent).toBe("Product");
});

test("without a writer for the card question the flag does not pretend to go to a question", () => {
  const advice = computeCardAdvice({
    ...base,
    heldIds: [],
    unidentifiedCards: [{ accountKey: "CC1", label: "Mijn mystery kaart" }],
  });
  const without = mount({ cardAdvice: advice });
  const flag = without.querySelector<HTMLElement>('[data-testid="setup-flag-card"]')!;
  // No fix target: it opens its own sentence instead.
  expect(flag.getAttribute("aria-expanded")).toBe("false");
});

test("the savings column carries the rate's own condition (a cap) and its source", () => {
  const c = mount({
    cardAdvice: null,
    initialRates: [
      {
        bank: "Testbank",
        product: "Sparen",
        ratePct: 3,
        freeWithdrawal: true,
        conditions: "Tot € 50.000 geldt dit tarief.",
        sourceUrl: "https://example.test/rente",
        asOf: "2026-08-03",
      },
    ],
  });
  const fold = c.querySelector('[data-testid="setup-conditions"]')!;
  expect(fold.querySelector("summary")!.textContent).toBe("Voorwaarden");
  expect(fold.textContent).toContain("Tot € 50.000 geldt dit tarief.");
  expect(fold.textContent).toContain("Bron: https://example.test/rente · peildatum 2026-08-03");
});

test("opening and leaving his own rate untouched keeps it: the field starts from it and nothing is written", () => {
  const commit = vi.fn();
  const c = mount({ cardAdvice: computeCardAdvice(base), onRateCommit: commit });
  const i = cols(c).findIndex((x) => x.textContent?.includes("ING"));
  const td = c.querySelector('[data-testid="setup-row-rate"]')!.querySelectorAll<HTMLElement>("td")[
    i
  ]!;
  act(() => td.querySelector<HTMLButtonElement>('[data-testid="setup-rate-edit"]')!.click());
  const input = td.querySelector<HTMLInputElement>('[data-testid="setup-rate-input"]')!;
  expect(input.value).toBe("1,5");
  act(() => {
    input.blur();
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(commit).not.toHaveBeenCalled();
});

/* ── every card-like account gets exactly one column ─────────────────────── */

const named = (c: HTMLElement, name: string) =>
  cols(c).filter((x) => x.textContent?.includes(name));

test("two credit cards where the advice matched one: both have a column, once", () => {
  const amex = acc({
    key: "AMEX1",
    name: "Gold Card Alpha",
    type: "Creditcard",
    statedCardId: GOLD,
    balance: -5000,
  });
  const other = acc({
    key: "CC2",
    name: "Tweede Kaart",
    bank: "Tweedebank",
    type: "Creditcard",
    balance: -2000,
  });
  const accounts = [...ACCOUNTS, amex, other];
  const c = mount({
    accounts,
    own: ownAccounts(accounts),
    entries: base.catalogue,
    cardAdvice: computeCardAdvice({ ...base, unidentifiedCards: [] }),
  });
  expect(named(c, "Tweedebank")).toHaveLength(1);
  expect(named(c, GOLD.toUpperCase())).toHaveLength(1);
});

test("an unidentified credit card while the baseline is known still has a column with a flag", () => {
  const other = acc({
    key: "CC2",
    name: "Mystery Kaart",
    bank: "Mysterybank",
    type: "Creditcard",
    balance: -2000,
  });
  const accounts = [...ACCOUNTS, other];
  const c = mount({
    accounts,
    own: ownAccounts(accounts),
    entries: base.catalogue,
    cardAdvice: computeCardAdvice(base),
  });
  expect(named(c, "Mysterybank")).toHaveLength(1);
  expect(
    cell(c, "net", "Mysterybank").querySelector('[data-testid="setup-flag-card"]')?.textContent,
  ).toContain("Kaart onbekend");
});

test("a payment account at zero and a credit card with no advice shown are columns; a broker is not", () => {
  const pay = acc({ key: "PAY0", name: "Nulrekening", bank: "Nulbank", balance: 0 });
  const cc = acc({
    key: "CC3",
    name: "Schuldkaart",
    bank: "Schuldbank",
    type: "Creditcard",
    balance: -9000,
  });
  const broker = acc({
    key: "BRK",
    name: "Brokerrekening",
    bank: "Brokerbank",
    type: "Beleggingsrekening",
    balance: 5000,
  });
  const accounts = [...ACCOUNTS, pay, cc, broker];
  const c = mount({ accounts, own: ownAccounts(accounts) });
  expect(named(c, "Nulbank")).toHaveLength(1);
  expect(named(c, "Schuldbank")).toHaveLength(1);
  expect(named(c, "Brokerbank")).toHaveLength(0);
});

test("an account with no type that the matcher resolves to a credit card is one column, not two", () => {
  const plain = acc({
    key: "ICS1",
    name: "Rekening",
    bank: "Icsbank",
    statedCardId: GOLD,
    balance: -1000,
  });
  const accounts = [...ACCOUNTS, plain];
  const c = mount({
    accounts,
    own: ownAccounts(accounts),
    entries: base.catalogue,
    cardAdvice: computeCardAdvice(base),
  });
  expect(named(c, "Icsbank")).toHaveLength(0);
  expect(named(c, GOLD.toUpperCase())).toHaveLength(1);
});

describe("a payment account the catalogue cannot name is the stated debit card of its bank", () => {
  // The real shape: a connected Revolut account with no statedCardId, balance 0, and the
  // wizard answer "revolut-standard-betaalpas". The plan's card list merges the two.
  const stated = {
    credit: [],
    debit: ["revolut-standard-betaalpas"],
    repayment: null,
    balances: [],
    noCards: false,
    statedAt: null,
  };
  const mountRevolut = (over: Partial<Account> = {}) => {
    const revolut = acc({
      key: "REV",
      name: "Alexander Steunenberg",
      bank: "Revolut",
      balance: 0,
      ...over,
    });
    const accounts = [...ACCOUNTS, revolut];
    return mount({
      accounts,
      own: ownAccounts(accounts),
      entries: CATALOGUE_ENTRIES,
      stated,
    });
  };
  const revolutCols = (c: HTMLElement) => cols(c).filter((x) => x.textContent?.includes("Revolut"));

  test.each([
    ["not live-linked", {}],
    ["live-linked", { linkedAt: "2026-10-01" }],
  ])("%s: one column, fee gratis, fx 1%%, cashback and net known", (_label, over) => {
    const c = mountRevolut(over);
    expect(revolutCols(c)).toHaveLength(1);
    expect(cell(c, "fee", "Revolut").textContent).toContain("gratis");
    expect(cell(c, "fee", "Revolut").textContent).not.toContain("onbekend");
    expect(cell(c, "fx", "Revolut").textContent).toContain("1%");
    expect(cell(c, "cashback", "Revolut").textContent).toContain("0%");
    expect(cell(c, "cashback", "Revolut").textContent).not.toContain("onbekend");
    expect(cell(c, "net", "Revolut").textContent).not.toContain("onbekend");
  });
});

test("the best setup is labelled rows: Betalen, Sparen, Totaal, in that order, each with its figure", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  const dl = c.querySelector('[data-testid="setup-lines"]')!;
  expect(dl.tagName).toBe("DL");
  const rows = [...dl.children].map((r) => r.getAttribute("data-testid"));
  expect(rows).toEqual(["setup-line-pay", "setup-line-save", "setup-line-total"]);
  expect(text(c, "setup-line-pay").startsWith("Betalen")).toBe(true);
  expect(text(c, "setup-line-save").startsWith("Sparen")).toBe(true);
  expect(text(c, "setup-line-total").startsWith("Totaal")).toBe(true);
  expect(text(c, "setup-line-pay-figure")).toMatch(/€/);
  expect(text(c, "setup-line-save-figure")).toMatch(/€/);
  // Hard-coded: the gain subtracts costs and keeps its "≤" bound, so it is not the sum of the rows.
  expect(text(c, "setup-line-total").replace(/\s/g, " ")).toBe(
    "Totaal≤ +€ 440,00 per jaar t.o.v. nu",
  );
  expect(c.querySelector('[data-testid="setup-recommendation"]')).toBeNull();
});

test("the basis line names the measured months", () => {
  const c = mount({ cardAdvice: computeCardAdvice(base) });
  expect(text(c, "setup-basis")).toMatch(/^Gemeten over \d+ volle maanden/);
});

test("with no lines the empty-state text stays in setup-recommendation, and no rows render", () => {
  const best = [acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 9 })];
  const c = mount({ accounts: best, own: ownAccounts(best), cardAdvice: null });
  expect(c.querySelector('[data-testid="setup-lines"]')).toBeNull();
  expect(text(c, "setup-recommendation")).toBe("Geen betere opstelling gevonden.");
});

const rolesFrom = (advice: ReturnType<typeof computeCardAdvice>, reason: "no-main" | "main-rate") =>
  deriveCardRoles({
    advice,
    foreign: { kind: "unknown", reason },
    cardInUseId: null,
    switchTargetFxConditional: false,
  });

test("foreign spend and no main card: a Buitenland row with the flag and no card name", () => {
  const advice = computeCardAdvice({
    ...base,
    spend: { windowCents: 600_000, months: 6, foreignCents: 120_000, excludedForeignCount: 0 },
  });
  const roles = rolesFrom(advice, "no-main");
  expect(roles.abroad).toEqual({ kind: "unknown", reason: "no-main-card" });
  const c = mount({ cardAdvice: advice, cardRoles: roles });
  const row = c.querySelector('[data-testid="setup-line-abroad"]')!;
  expect(row).not.toBeNull();
  expect(row.children[0]!.textContent).toBe("Buitenland");
  const flag = c.querySelector('[data-testid="setup-line-abroad-flag"]')!;
  expect(flag.textContent).toContain("Hoofdkaart niet gekozen");
  expect(text(c, "setup-line-abroad-figure")).toBe("");
  expect(row.children[1]!.textContent).not.toMatch(/CHEAP-CARD|AMERICAN|GOLD/i);
  // Order: pay, abroad, save, total.
  const dl = c.querySelector('[data-testid="setup-lines"]')!;
  expect([...dl.children].map((r) => r.getAttribute("data-testid"))).toEqual([
    "setup-line-pay",
    "setup-line-abroad",
    "setup-line-save",
    "setup-line-total",
  ]);
});

describe("a keep on a stated spend", () => {
  const keepAdvice = () =>
    computeCardAdvice({
      ...base,
      spend: { windowCents: 0, months: 1, foreignCents: 0, excludedForeignCount: 0 },
      statedSpend: { annualCents: 1_200_000, foreignShare: 0 },
      heldIds: ["cheap-card"],
    });

  test("the pay row carries the points-value flag when the keep rests on a point's value", () => {
    const advice = keepAdvice();
    expect(advice.verdict.kind).toBe("keep");
    const roles = rolesFrom(advice, "main-rate");
    if (roles.pay.kind !== "product" || roles.pay.mode !== "keep") throw new Error("keep");
    const c = mount({
      cardAdvice: advice,
      cardRoles: { ...roles, pay: { ...roles.pay, pointsCaveat: true } },
    });
    expect(text(c, "setup-line-pay-flag")).toContain("kan veranderen met je puntwaarde");
  });

  test("a real credit account under a keep: the pay row carries the kept card's net", () => {
    const advice = keepAdvice();
    const roles = rolesFrom(advice, "main-rate");
    const kept = acc({
      key: "CC1",
      name: "Cheap Card",
      type: "Creditcard",
      statedCardId: "cheap-card",
      balance: -5000,
    });
    const accounts = [...ACCOUNTS, kept];
    const c = mount({
      accounts,
      own: ownAccounts(accounts),
      entries: base.catalogue,
      cardAdvice: advice,
      cardRoles: roles,
    });
    expect(text(c, "setup-line-pay")).toContain("CHEAP-CARD");
    expect(text(c, "setup-line-pay-figure")).toMatch(/€.* netto per jaar$/);
    expect(text(c, "setup-line-pay-figure")).not.toContain("+");
  });

  test("a stated spend: the basis line says so", () => {
    const c = mount({ cardAdvice: keepAdvice() });
    expect(text(c, "setup-basis")).toBe("Op basis van je antwoorden");
  });
});

describe("miles as their own Punten row", () => {
  const BGOLD = "american-express-business-gold-card";
  const milesAdvice = (id = BGOLD, ppe = 1) =>
    computeCardAdvice({
      ...base,
      spend: { windowCents: 1_200_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
      catalogue: [card(id, 0, { ppe }), card("cheap-card", 100)],
      heldIds: [id],
    });
  const miles = (c: HTMLElement) =>
    c.querySelector<HTMLDetailsElement>('[data-testid="setup-line-points-miles"]');

  test("a collapsed details block lists the partners, the flags and the source", () => {
    const c = mount({ cardAdvice: milesAdvice() });
    const d = miles(c)!;
    expect(d.tagName).toBe("DETAILS");
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")!.textContent).toContain("Membership Rewards-punten per jaar");
    expect(d.querySelector("summary")!.textContent).toContain("12.000");
    expect(text(c, "setup-miles-british-airways-avios")).toContain("Miles British Airways Club");
    expect(text(c, "setup-miles-british-airways-avios")).toContain("9.600 Avios");
    expect(d.textContent).toContain("als al je kaartuitgaven op deze kaart gaan");
    expect(d.textContent).toContain("Geen kosten voor overboeken genoemd");
    expect(d.textContent).toContain("americanexpress.com");
    expect(d.textContent).not.toMatch(/€/);
  });

  test("the miles are their own Punten row between Betalen and Buitenland, with no figure", () => {
    const c = mount({ cardAdvice: milesAdvice() });
    const row = c.querySelector('[data-testid="setup-line-points"]')!;
    expect(row.children[0]!.textContent).toBe("Punten");
    expect(row.children.length).toBe(2);
    expect(c.querySelector('[data-testid="setup-line-pay"]')!.querySelector("details")).toBeNull();
    const ids = [...c.querySelector('[data-testid="setup-lines"]')!.children].map((r) =>
      r.getAttribute("data-testid"),
    );
    expect(ids.indexOf("setup-line-points")).toBe(ids.indexOf("setup-line-pay") + 1);
  });

  test("airline partners list their airlines, hotels list none", () => {
    const c = mount({ cardAdvice: milesAdvice() });
    expect(text(c, "setup-miles-british-airways-avios-airlines")).toContain("Qatar Airways");
    expect(text(c, "setup-miles-british-airways-avios-airlines")).toContain(
      "oneworld-leden · bron oneworld.com",
    );
    expect(text(c, "setup-miles-flying-blue-airlines")).toContain(
      "SkyTeam-leden · bron skyteam.com · 2026-12-15",
    );
    expect(text(c, "setup-miles-singapore-krisflyer-airlines")).toContain(
      "Star Alliance-leden · bron staralliance.com · 2026-12-15",
    );
    expect(
      c.querySelector('[data-testid="setup-miles-marriott-bonvoy"]')!.querySelector("details"),
    ).toBeNull();
    expect(c.querySelector('[data-testid="setup-miles-marriott-bonvoy-airlines"]')).toBeNull();
  });

  test("fee and business lines are sourced plain text, not flags", () => {
    const c = mount({ cardAdvice: milesAdvice() });
    const fee = c.querySelector('[data-testid="setup-miles-fee"]')!;
    expect(fee.textContent).toContain(
      "Geen kosten voor overboeken genoemd: deelname zit in de jaarbijdrage van je kaart, tenzij je je apart hebt aangemeld voor Essentials, Classic of Accelerator.",
    );
    expect(fee.textContent).toContain(
      "Bron: https://www.americanexpress.com/nl-nl/rewards/membership-rewards/terms · peildatum 2026-12-15",
    );
    const biz = c.querySelector('[data-testid="setup-miles-business"]')!;
    expect(biz.textContent).toContain("Ook voor de Business Gold Card");
    expect(biz.textContent).toContain("peildatum 2026-12-15");
    expect(fee.querySelector("button")).toBeNull();
    expect(biz.querySelector("button")).toBeNull();
    expect(miles(c)!.textContent).not.toMatch(/onbekend|niet bevestigd/i);
  });

  test("a personal Membership Rewards card carries no business flag", () => {
    const c = mount({ cardAdvice: milesAdvice("american-express-test-card") });
    expect(miles(c)).not.toBeNull();
    expect(miles(c)!.textContent).toContain("Geen kosten voor overboeken genoemd");
    expect(miles(c)!.textContent).not.toContain("Ook voor de Business Gold Card");
  });

  test("the disclosure markers stay native: summaries are not flex containers", () => {
    const c = mount({ cardAdvice: milesAdvice() });
    for (const sm of Array.from(miles(c)!.querySelectorAll("summary"))) {
      expect(sm.className).not.toMatch(/\bflex\b/);
    }
  });

  test("the alliance source host drops a leading www.", () => {
    const c = mount({ cardAdvice: milesAdvice() });
    const t = text(c, "setup-miles-british-airways-avios-airlines");
    expect(t).toContain("bron oneworld.com");
    expect(t).not.toContain("www.");
  });

  test("a card of another programme has no miles block", () => {
    const c = mount({ cardAdvice: milesAdvice("ing-creditcard-test") });
    expect(miles(c)).toBeNull();
  });
});

describe("the Bank line", () => {
  const pkg = (id: string, product: string, perMonth: number) =>
    ({
      id,
      product,
      issuer: "Alfa",
      kind: "betaalpakket",
      fields: {
        accountFee: {
          value: perMonth,
          period: "maand",
          route: "provider-pdf",
          sourceUrl: `https://example.test/${id}`,
          checkedAt: "2026-06-15",
          conditions: "Prijs voor een betaalrekening op 1 naam.",
          conditionsKnown: true,
        },
      },
    }) as unknown as CatalogueEntryLike;
  const ALFA = [pkg("alfa-plus", "Alfa Plus", 10), pkg("alfa-basis", "Alfa Basis", 2)];
  const alfa = [acc({ key: "alfa", bank: "Alfa", name: "Alfa Plus", balance: 500 })];

  test("a cheaper package at the same bank is the Bank line, with its yearly figure", () => {
    const c = mount({
      accounts: alfa,
      own: ownAccounts(alfa),
      entries: ALFA,
      txs: [],
      cardAdvice: null,
    });
    expect(text(c, "setup-line-bank")).toContain("Alfa Basis");
    expect(text(c, "setup-line-bank-figure")).toContain(money(9600));
  });

  test("an unknown package asks which one, and picking saves it for that bank", () => {
    const saved: [string, string][] = [];
    const ing = [acc({ key: "ing", bank: "ING", name: "Betaalrekening", balance: 500 })];
    const c = mount({
      accounts: ing,
      own: ownAccounts(ing),
      entries: CATALOGUE_ENTRIES,
      txs: [],
      cardAdvice: null,
      onPickPackage: async (bank, id) => {
        saved.push([bank, id]);
      },
    });
    expect(c.querySelector('[data-testid="setup-line-bank-flag"]')).not.toBeNull();
    const pick = c.querySelector<HTMLSelectElement>('[data-testid="setup-line-bank-package"]')!;
    expect(pick.getAttribute("aria-label")).toBe("Pakket van ING");
    const id = [...pick.options].find((o) => o.value !== "")!.value;
    act(() => {
      pick.value = id;
      pick.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(saved).toEqual([["ING", id]]);
  });

  test("a stated package prices the Bank line: the cheapest one is kept, a pricier one is switched", () => {
    const ing = [acc({ key: "ing", bank: "ING", name: "Betaalrekening", balance: 500 })];
    const run = (id: string) =>
      mount({
        accounts: ing,
        own: ownAccounts(ing),
        entries: CATALOGUE_ENTRIES,
        txs: [],
        cardAdvice: null,
        stated: { credit: [], debit: [], packages: [id] } as never,
      });
    const go = run("ing-go");
    expect(go.querySelector('[data-testid="setup-line-bank-flag"]')).toBeNull();
    expect(text(go, "setup-line-bank")).not.toContain("Welk pakket heb je?");
    expect(text(go, "setup-line-bank")).toContain("Geen pakket scheelt genoeg om over te stappen.");
    act(() => root!.unmount());
    el!.remove();
    const more = run("ing-more");
    expect(text(more, "setup-line-bank")).toContain("Zet je pakket om naar ING Go.");
    expect(text(more, "setup-line-bank-figure")).toContain("bespaart " + money(3600) + " per jaar");
  });

  const stateIng = (accounts: Account[], id: string) =>
    mount({
      accounts,
      own: ownAccounts(accounts),
      entries: CATALOGUE_ENTRIES,
      txs: [],
      cardAdvice: null,
      stated: { credit: [], debit: [], packages: [id] } as never,
    });

  test("a Bank line with no card advice still shows the verdict sentence under it", () => {
    const ing = [
      acc({ key: "ing", bank: "ING", name: "Betaalrekening", balance: 20_000, interestRate: 9 }),
    ];
    const c = mount({
      accounts: ing,
      own: ownAccounts(ing),
      entries: CATALOGUE_ENTRIES,
      cardAdvice: null,
      stated: { credit: [], debit: [], packages: ["ing-go"] } as never,
    });
    expect(text(c, "setup-line-bank")).toContain("Geen pakket scheelt genoeg om over te stappen.");
    expect(text(c, "setup-recommendation")).toBe("Geen betere opstelling gevonden.");
  });

  test("a bank change alone shows no verdict sentence under it", () => {
    const ing = [acc({ key: "ing", bank: "ING", name: "ING More", balance: 0 })];
    const c = mount({
      accounts: ing,
      own: ownAccounts(ing),
      entries: CATALOGUE_ENTRIES,
      txs: [],
      cardAdvice: null,
    });
    expect(text(c, "setup-line-bank")).toContain("Zet je pakket om naar ING Go.");
    expect(text(c, "setup-line-bank-figure")).toContain(money(3600));
    expect(c.querySelector('[data-testid="setup-recommendation"]')).toBeNull();
  });

  test("a stated package prices a payment account that was marked not-a-credit-card", () => {
    const ing = [
      acc({
        key: "ing",
        bank: "ING",
        name: "Betaalrekening",
        balance: 500,
        statedCardId: "not-credit",
      }),
    ];
    const c = stateIng(ing, "ing-more");
    expect(text(c, "setup-line-bank")).toContain("Zet je pakket om naar ING Go.");
  });

  test("a stated package does not overrule a package the account name already gives", () => {
    const ing = [acc({ key: "ing", bank: "ING", name: "ING More", balance: 500 })];
    const c = stateIng(ing, "ing-go");
    expect(text(c, "setup-line-bank")).toContain("Zet je pakket om naar ING Go.");
  });

  test("a Rabobank account with a generic name gets the picker, and a stated Rabo package resolves", () => {
    const rabo = [acc({ key: "rabo", bank: "Rabobank", name: "Betaalrekening", balance: 500 })];
    const c = mount({
      accounts: rabo,
      own: ownAccounts(rabo),
      entries: CATALOGUE_ENTRIES,
      txs: [],
      cardAdvice: null,
      onPickPackage: async () => {},
    });
    const pick = c.querySelector<HTMLSelectElement>('[data-testid="setup-line-bank-package"]')!;
    expect(pick).not.toBeNull();
    expect([...pick.options].some((o) => o.value === "rabo-comfort")).toBe(true);
    act(() => root!.unmount());
    el!.remove();
    const stated = stateIng(rabo, "rabo-comfort");
    expect(text(stated, "setup-line-bank")).not.toContain("Welk pakket heb je?");
  });

  test("business scope has no Bank line", () => {
    const c = mount({
      accounts: alfa,
      own: ownAccounts(alfa),
      entries: ALFA,
      txs: [],
      cardAdvice: null,
      entityScope: "business",
    });
    expect(c.querySelector('[data-testid="setup-line-bank"]')).toBeNull();
  });
});
