// @vitest-environment jsdom
import { answerEl, answerText } from "./test-support/setupAnswer.js";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Account, CardAdvice, CatalogueEntryLike, CatalogValue, Tx } from "@lavega/core";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  makeFact,
  ownAccounts,
  TRAVEL_AGENT,
} from "@lavega/core";
import Optimalisatie from "./views/Optimalisatie";
import { formatEuroIn } from "./format";
import type { StatedAnswers } from "./plan/optimalisatieStated";

/* Optimalisatie reads the intake wizard's card answers. Connected data always
 * beats them; a stated card is a held row with unknown cashback and never the
 * baseline of a euro gain claim. */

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
const TXS = (key: string) => Array.from({ length: 12 }, (_, i) => spend(key, i + 1));

const field = (value: unknown): CatalogValue =>
  ({
    value,
    route: "provider-page",
    sourceUrl: "https://example.test/x",
    checkedAt: "2026-08-01",
    conditions: null,
    conditionsKnown: true,
  }) as unknown as CatalogValue;

/* A market card of the cashback ranking. Credit cards are no longer ranked here
 * (the plan's verdict covers them), so this one is a plain bank card. */
const MARKET_CARD: CatalogueEntryLike = {
  id: "market-card",
  product: "Marktkaart",
  issuer: "Testbank N.V.",
  kind: "betaalrekening",
  fields: {
    cashbackPct: field(2),
    pointsPerEuro: field(0),
    accountFee: { ...field(0), period: "jaar" } as never,
  },
};
const AMEX: CatalogueEntryLike = {
  id: "american-express-gold-card",
  product: "American Express Gold Card",
  issuer: "American Express",
  kind: "creditcard",
  fields: { accountFee: { ...field(100), period: "jaar" } as never },
};
const INVEST: CatalogueEntryLike = {
  id: "trading-212-beleggingsrekening",
  product: "Trading 212 Beleggingsrekening",
  issuer: "Trading 212",
  kind: "beleggingsrekening",
  fields: {},
};
const ENTRIES = [MARKET_CARD, AMEX, INVEST];

const ING = acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 1.5 });
const SAVINGS = acc({ key: "spaar", bank: "ABN AMRO", name: "Spaarrekening", balance: 50_000 });
const T212 = acc({ key: "t212", bank: "Trading 212", balance: 0 });

const FACTS = [
  makeFact({
    agent: TRAVEL_AGENT,
    subject: "Trading 212 betaalpas",
    key: "cashbackPct",
    value: "1.5",
    source: "agent",
    updatedAt: "2026-08-18",
  }),
  makeFact({
    agent: TRAVEL_AGENT,
    subject: "ING betaalpas",
    key: "cashbackPct",
    value: "0",
    source: "agent",
    updatedAt: "2026-08-18",
  }),
];

const answers = (o: Partial<StatedAnswers> = {}): StatedAnswers => ({
  credit: [AMEX.id],
  debit: [],
  repayment: "full",
  balances: [],
  noCards: false,
  statedAt: "2026-11-01",
  ...o,
});

const render = (props: Partial<Parameters<typeof Optimalisatie>[0]> = {}) => {
  const accounts = props.accounts ?? [ING, T212];
  return renderToStaticMarkup(
    <Optimalisatie
      txs={TXS("ing")}
      accounts={accounts}
      rules={[]}
      own={ownAccounts(accounts)}
      asOf="2026-01-15"
      entries={ENTRIES}
      facts={FACTS}
      onRateCommit={() => {}}
      {...props}
    />,
  );
};

/* "Jouw beste opstelling": one sentence, one table with a column per product. */
const dom = (html: string): HTMLElement => {
  const box = document.createElement("div");
  box.innerHTML = html;
  return box;
};
const tid = (c: ParentNode, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const sentence = (html: string): string => answerText(dom(html));
const colIndex = (c: ParentNode, name: string): number =>
  [...c.querySelectorAll('[data-testid="setup-col"]')].findIndex((h) =>
    h.textContent!.includes(name),
  );
const colOf = (c: ParentNode, name: string): HTMLElement | null =>
  [...c.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')][colIndex(c, name)] ?? null;
const cellOf = (c: ParentNode, row: string, name: string): HTMLElement | null => {
  const i = colIndex(c, name);
  return i < 0 ? null : (tid(c, `setup-row-${row}`)!.querySelectorAll("td")[i] as HTMLElement);
};
const placeholders = (c: ParentNode) => c.querySelectorAll('[data-tone="placeholder"]');
const money = (cents: number): string =>
  cents < 0 ? `-${formatEuroIn("nl", -cents / 100)}` : formatEuroIn("nl", cents / 100);

// re-pinned: pay sentence 'Betaal met Testbank Marktkaart (2%)' priced on all outflow -> the market offer needs the plan's measured card spend (`cardAdvice`), and this render gets no advice, so the pay sentence names the best held card
test("without the stated prop the page is as before, plus the disclaimer", () => {
  const html = render();
  const box = dom(html);
  expect(placeholders(box)).toHaveLength(0);
  expect(html).toContain('data-testid="optimalisatie-disclaimer"');
  expect(html).toContain("Het is geen financieel advies");
  expect(sentence(html)).toContain("Betaal met Trading 212 (1,5% cashback");
  expect(sentence(html)).not.toContain("Marktkaart");
  expect(cellOf(box, "cashback", "Trading 212 betaalpas")!.textContent).toBe("1,5%");
  expect(cellOf(box, "cashback", "ING betaalpas")!.textContent).toBe("0%");
});

// re-pinned: stated badge, cashback line and invite sentence -> a 'Niet gekoppeld' column with unknown flags and one 'not connected' flag
test("a stated-only card: badge, unknown cashback, no gain figure, an invite line", () => {
  const html = render({
    accounts: [SAVINGS],
    txs: [],
    stated: answers(),
  });
  const box = dom(html);
  expect(tid(box, "stated-badge")).toBeNull();
  const col = colOf(box, "American Express Gold Card")!;
  expect(col.dataset.tone).toBe("placeholder");
  expect(col.textContent).toContain("Niet gekoppeld");
  // The catalogue's own fee is a fact about the card; cashback and net stay unknown flags.
  expect(cellOf(box, "fee", "American Express Gold Card")!.textContent).toContain("100,00");
  expect(
    cellOf(box, "cashback", "American Express Gold Card")!.querySelector(
      '[data-testid="setup-flag-cashback"]',
    ),
  ).not.toBeNull();
  const net = cellOf(box, "net", "American Express Gold Card")!;
  expect(net.querySelector('[data-testid="setup-flag-net"]')).not.toBeNull();
  expect(net.textContent).not.toMatch(/€/);
  expect(tid(box, "cashback-antwoord")).toBeNull();
  expect(html).not.toContain("per jaar meer");
  // The invite sentence is now the card's 'not connected' flag.
  expect(tid(net, "setup-flag-card")!.getAttribute("aria-label")).toContain(
    "Je noemde American Express Gold Card, maar die kaart is niet gekoppeld",
  );
  // re-pinned: the market options still shown without a gain -> no spend means no pay advice and no market card
  expect(sentence(html)).not.toContain("Betaal met");
  expect(html).not.toContain("Marktkaart");
});

// re-pinned: 'beste kaart die LaVega ziet' answer wording and the invite under it -> the pay sentence is built from connected products only; the stated card is a placeholder column with one flag, outside any fold
test("mixed: the comparison is limited to what LaVega sees, and the invite sits under it, outside any fold", () => {
  const html = render({ stated: answers() });
  const box = dom(html);
  const line = sentence(html);
  // re-pinned: market offer in the pay sentence -> no plan advice, so no measured card spend and no market offer
  expect(line).toContain("Betaal met Trading 212");
  expect(line).not.toContain("Marktkaart");
  expect(line).not.toContain("American Express");
  expect(cellOf(box, "cashback", "Trading 212 betaalpas")!.textContent).toBe("1,5%");
  expect(placeholders(box)).toHaveLength(1);
  const invite = box.querySelectorAll('[data-testid="setup-flag-card"]');
  expect(invite).toHaveLength(1);
  expect(invite[0]!.closest("details")).toBeNull();
  expect(
    answerEl(box)!.compareDocumentPosition(invite[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(tid(box, "stated-badge")).toBeNull();
});

// re-pinned: 'op je beste eigen kaart' answer wording -> that wording is gone; without a stated card there is no placeholder column
test("without a stated card the answer keeps its wording", () => {
  const html = render({ stated: answers({ credit: [] }) });
  expect(html).not.toContain("op je beste eigen kaart");
  expect(placeholders(dom(html))).toHaveLength(0);
  expect(sentence(html)).toContain("Betaal met Trading 212");
});

test("once the card is connected it is a normal held row: no badge", () => {
  const amex = acc({
    key: "amex",
    bank: "American Express",
    name: "American Express Gold Card",
    type: "Creditcard",
  });
  const html = render({ accounts: [ING, amex], stated: answers() });
  expect(html).not.toContain('data-testid="stated-badge"');
  expect(html).not.toContain("cashback-stated-invite");
});

test("not a payment card: other and investment accounts are not rows", () => {
  const html = render({
    accounts: [SAVINGS],
    txs: [],
    stated: answers({ credit: ["other", INVEST.id] }),
  });
  expect(html).not.toContain('data-testid="stated-badge"');
  expect(html).not.toContain("Trading 212 Beleggingsrekening");
});

test("the disclaimer is the shell's text, once", () => {
  const html = render({ stated: answers() });
  const matches = html.match(/Het is geen financieel advies/g) ?? [];
  expect(matches).toHaveLength(1);
  expect(html).toContain('data-testid="optimalisatie-disclaimer"');
});

/* The plan's advice for a first credit card, built the way the plan builds it. */
const CREDIT: CatalogueEntryLike = {
  id: "market-credit",
  product: "Marktkaart Credit",
  issuer: "Testbank N.V.",
  kind: "creditcard",
  fields: {
    cashbackPct: field(2),
    pointsPerEuro: field(0),
    fxFeePct: field(0),
    accountFee: { ...field(0), period: "jaar" } as never,
  },
};
const HELD_CREDIT: CatalogueEntryLike = {
  ...CREDIT,
  id: "held-credit",
  product: "Eigen Kaart",
  fields: { ...CREDIT.fields, accountFee: { ...field(240), period: "jaar" } as never },
};
const adviceOf = (
  months: number,
  catalogue: CatalogueEntryLike[] = [CREDIT],
  over: Partial<Parameters<typeof computeCardAdvice>[0]> = {},
): CardAdvice =>
  computeCardAdvice({
    spend: {
      windowCents: months * 100_000,
      months,
      foreignCents: 0,
      excludedForeignCount: 0,
    },
    catalogue,
    heldIds: [],
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: null,
    asOf: "2026-01-15",
    ...over,
  });

// re-pinned: pay-off advice above the verdict sentence and offers beside it -> pay-off advice below the recommendation and table; the plan's card is the pay advice
test("card debt: the plan's pay-off advice leads, the verdict follows and the offer stays visible", () => {
  const advice = adviceOf(6, [CREDIT, HELD_CREDIT], {
    heldIds: [HELD_CREDIT.id],
    cardBalances: [
      { cardId: HELD_CREDIT.id, balanceCents: 300_000, paysInFull: false, ratePct: 15 },
    ],
    cardRepayment: "sometimes",
    buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  });
  expect(advice.ignoresInterest).toBe(true);
  const html = render({ stated: answers({ repayment: "sometimes" }), cardAdvice: advice });
  const box = dom(html);
  const interest = tid(box, "plan-card-interest")!;
  expect(interest).not.toBeNull();
  expect(tid(box, "plan-card-verdict")).toBeNull();
  expect(
    tid(box, "best-setup-table")!.compareDocumentPosition(interest) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(tid(box, "plan-card-interest-ignored")).not.toBeNull();
  expect(html).not.toContain('data-testid="cashback-debt"');
  expect(tid(box, "cashback-antwoord")).toBeNull();
  expect(sentence(html)).toContain("Betaal met Marktkaart Credit");
});

// re-pinned: 'Betaal met Trading 212 in plaats van ING' -> the pay sentence still follows the plan/engines and shows no debt text
test("stated debt answers alone no longer hide anything: the screen follows the plan's advice", () => {
  const html = render({
    stated: answers({
      repayment: "sometimes",
      balances: [{ cardId: AMEX.id, balanceCents: 50_000, paysInFull: false }],
    }),
  });
  expect(html).not.toContain('data-testid="cashback-debt"');
  expect(html).not.toContain("Je gaf aan dat je je creditcard niet altijd volledig aflost.");
  expect(sentence(html)).toContain("Betaal met Trading 212");
  expect(cellOf(dom(html), "cashback", "Trading 212 betaalpas")!.textContent).toBe("1,5%");
});

// re-pinned: the invite sign (cashback-stated-invite) -> the card's 'not connected' flag is the button that opens Rekeningen
test("the invite links to Rekeningen when the app can navigate", () => {
  const html = render({
    accounts: [SAVINGS],
    txs: [],
    stated: answers(),
    onOpenAccounts: () => {},
  });
  const invite = tid(dom(html), "setup-flag-card")!;
  expect(invite).not.toBeNull();
  expect(invite.tagName).toBe("BUTTON");
  expect(tid(dom(html), "cashback-stated-invite")).toBeNull();
});

/* ── G: scope, debit, euro-free ───────────────────────────────────────── */

test("the business half reads none of it: no rows, invite, first-card or debt note", () => {
  const html = render({
    entityScope: "business",
    stated: answers({ repayment: "sometimes", credit: [AMEX.id] }),
  });
  expect(html).not.toContain('data-testid="stated-badge"');
  expect(html).not.toContain("cashback-stated-invite");
  expect(html).not.toContain("cashback-first-card");
  expect(html).not.toContain("cashback-debt");
  const none = render({
    entityScope: "business",
    accounts: [SAVINGS],
    txs: [],
    stated: answers({ credit: [], noCards: true }),
    cardAdvice: adviceOf(6),
  });
  expect(none).not.toContain("plan-card-verdict");
});

// re-pinned: stated badge -> a 'Niet gekoppeld' placeholder column
test("a stated debit card shows a badge, and is gone once a live bank link carries it", () => {
  const ENT = [...ENTRIES, ING_DEBIT];
  const stated = answers({ credit: [], debit: [ING_DEBIT.id] });
  const before = dom(render({ accounts: [SAVINGS], txs: [], entries: ENT, stated }));
  expect(placeholders(before)).toHaveLength(1);
  expect(colOf(before, "ING betaalpas")!.textContent).toContain("Niet gekoppeld");
  const linked = acc({ key: "ing", bank: "ING", name: "Betaalrekening", linkedAt: "2026-11-01" });
  const after = dom(render({ accounts: [SAVINGS, linked], txs: [], entries: ENT, stated }));
  expect(placeholders(after)).toHaveLength(0);
});

/* ── B, C: a first CREDIT card ─────────────────────────────────────────── */

const ING_DEBIT: CatalogueEntryLike = {
  id: "ing-betaalpas",
  product: "ING Betaalpas",
  issuer: "ING",
  kind: "betaalpas",
  fields: {},
};

/** Spend on the 2nd of each of the last `n` months before asOf (2026-01-15),
 *  on an account whose balance date covers to the end of each month. */
const monthsOfSpend = (key: string, n: number): Tx[] =>
  Array.from({ length: n }, (_, i) => {
    const month = 12 - n + 1 + i;
    return { ...spend(key, month), date: `2025-${String(month).padStart(2, "0")}-02` };
  });
const noProvider = (over: Partial<Account> = {}) =>
  acc({
    key: "geen",
    bank: "",
    name: "Betaalrekening",
    type: "Betaalrekening",
    balanceDate: "2026-01-10",
    ...over,
  });
const noCredit = answers({ credit: [], noCards: true });

// re-pinned: the plan's not-enough-data sentence -> that sentence is not on Optimalisatie: no pay advice, no card column
test("no credit card and no spend at all: the plan's not-enough-data line, never 'geen kaart'", () => {
  const html = render({
    accounts: [SAVINGS],
    txs: [],
    stated: noCredit,
    cardAdvice: adviceOf(0),
  });
  expect(tid(dom(html), "plan-card-verdict")).toBeNull();
  expect(html).not.toContain("minder dan 3 volle maanden");
  expect(sentence(html)).not.toContain("Betaal met");
  expect(colIndex(dom(html), "Marktkaart Credit")).toBe(-1);
  expect(html).not.toContain("geen kaart");
  expect(html).not.toContain("even goed of beter");
});

// re-pinned: honest too-little sentence with no euro figure -> no card column and no pay advice (the sentence stays on Jouw plan)
test("two full months: no euro figure and no verdict, an honest too-little line", () => {
  const html = render({
    accounts: [noProvider()],
    txs: monthsOfSpend("geen", 2),
    stated: noCredit,
    cardAdvice: adviceOf(2),
  });
  const box = dom(html);
  expect(tid(box, "plan-card-verdict")).toBeNull();
  expect(html).not.toContain("Voor een jaarcijfer is dat te weinig.");
  expect(html).not.toContain("Marktkaart Credit");
  expect(sentence(html)).not.toContain("Betaal met");
  expect(sentence(html)).not.toMatch(/loont nu niet|kan lonen/);
  // No card is named, so no pay figure; the save row (a bank, not a card) may carry its own.
  expect(tid(dom(html), "setup-line-pay-figure")).toBeNull();
});

// re-pinned: 'Aanbeveling: Marktkaart Credit' sentence with a euro figure -> pay sentence and recommended column, priced with the plan's net of fee
test("three full months: the first credit card is the plan's verdict, priced net of its fee", () => {
  const advice = adviceOf(3);
  expect(advice.verdict.kind).toBe("switch");
  const best = advice.verdict.kind === "switch" ? advice.verdict.best : null!;
  expect(best.netCents).not.toBeNull();
  const html = render({
    accounts: [noProvider()],
    txs: monthsOfSpend("geen", 3),
    stated: noCredit,
    cardAdvice: advice,
  });
  const box = dom(html);
  expect(tid(box, "plan-card-verdict")).toBeNull();
  expect(sentence(html)).toContain("Betaal met Marktkaart Credit");
  expect(colOf(box, "Marktkaart Credit")!.dataset.tone).toBe("recommended");
  expect(cellOf(box, "net", "Marktkaart Credit")!.textContent).toBe(money(best.netCents!));
});

// re-pinned: 'een creditcard nemen loont nu niet' sentence with the threshold -> no card is recommended: no column and no pay advice for it
test("a card that cannot clear the plan's threshold: says so plainly", () => {
  const dear: CatalogueEntryLike = {
    ...CREDIT,
    fields: { ...CREDIT.fields, accountFee: { ...field(900), period: "jaar" } as never },
  };
  const advice = adviceOf(4, [dear]);
  expect(advice.verdict.kind).toBe("no-card-worth-it");
  const html = render({
    accounts: [noProvider()],
    txs: monthsOfSpend("geen", 4),
    stated: noCredit,
    cardAdvice: advice,
  });
  expect(tid(dom(html), "plan-card-verdict")).toBeNull();
  expect(html).not.toContain("een creditcard nemen loont nu niet");
  expect(html).not.toContain("Marktkaart Credit");
  expect(sentence(html)).not.toContain("Betaal met");
});

// re-pinned: the plan's not-enough-data sentence -> not on Optimalisatie; the stated debit card is a placeholder column
test("a debit card only, and 'geen creditcard': the verdict still reads from the plan", () => {
  const html = render({
    accounts: [SAVINGS],
    txs: [],
    entries: [...ENTRIES, ING_DEBIT],
    stated: answers({ credit: [], debit: [ING_DEBIT.id], noCards: true }),
    cardAdvice: adviceOf(1),
  });
  const box = dom(html);
  expect(tid(box, "plan-card-verdict")).toBeNull();
  expect(html).not.toContain("minder dan 3 volle maanden");
  expect(colOf(box, "ING betaalpas")!.dataset.tone).toBe("placeholder");
  expect(sentence(html)).not.toContain("Betaal met");
  expect(html).not.toContain("geen kaart");
});

// re-pinned: 'Aanbeveling: Marktkaart Credit' sentence -> the pay sentence names it
test("a connected current account does not make the generic 'already best' line appear for a first card", () => {
  const html = render({
    accounts: [ING, T212],
    txs: TXS("ing"),
    stated: noCredit,
    cardAdvice: adviceOf(6),
  });
  expect(tid(dom(html), "plan-card-verdict")).toBeNull();
  expect(sentence(html)).toContain("Betaal met Marktkaart Credit");
  expect(html).not.toContain("even goed of beter");
});

test("a connected credit card means the framing does not apply", () => {
  const amex = acc({
    key: "amex",
    bank: "American Express",
    name: "American Express Gold Card",
    type: "Creditcard",
  });
  const html = render({ accounts: [ING, amex], stated: noCredit });
  expect(html).not.toContain("cashback-first-card");
});
