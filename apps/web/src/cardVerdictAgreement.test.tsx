// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  AdvisorProfile,
  cardOfferOf,
  emptyPlanSection,
  emptyProfile,
  emptyProfileStore,
  ownAccounts,
  type Account,
  type AdvisorProfileStore,
  marketCashbackOptions,
  type CatalogueEntryLike,
  type PlanResult,
  type Tx,
} from "@lavega/core";
import { formatEuroIn } from "./format";
import catalogueFile from "../../../docs/catalog/catalog.json";
import OptimalisatieRoute from "./plan/OptimalisatieRoute";
import PlanRoute from "./plan/PlanRoute";
import { answerText } from "./test-support/setupAnswer.js";
import type { PlanStorage, UsePlanInput } from "./plan/usePlan";

/* The same plan input is mounted twice, once as "Jouw plan" (Kaarten en punten) and
 * once as Optimalisatie, both through the real routes and the real committed
 * catalogue. The two screens must show the same card, the same euro figure and the
 * same extra blocks, and the Instinct offer (`cardOfferOf` on the plan the route
 * computed) must exist exactly when both show a switch from a held card on history without debt. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = "2026-10-24";
const CATALOGUE = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
/** The best market rate today, read from the catalogue so a refresh of the rate does not break the pins. */
const TOP_PCT = marketCashbackOptions(CATALOGUE)[0]!.cashbackPct;

let root: Root | null = null;
let container: HTMLElement | null = null;
beforeEach(() => {
  localStorage.clear();
  document.cookie = "lavega_locale=nl";
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

const storage = (): PlanStorage =>
  ({
    getSection: vi.fn(async (name: string) => (name === "plan" ? emptyPlanSection() : [])),
    putSection: vi.fn(async () => {}),
    appendEvents: vi.fn(async () => {}),
  }) as unknown as PlanStorage;

const stated = <T,>(value: T) => ({ value, source: "stated" as const, at: "2026-10-01" });

const storeWith = (
  over: Partial<ConstructorParameters<typeof AdvisorProfile>[0]>,
): AdvisorProfileStore => ({
  ...emptyProfileStore("2026-10-01"),
  current: new AdvisorProfile({
    ...emptyProfile(),
    ...over,
    intake: { blocksDone: 1, step0: null },
  }),
});

const FULL_YEAR = [
  "2025-10",
  "2025-11",
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
];
const TWO_MONTHS = ["2026-08", "2026-09"];

const account = (key: string, o: Partial<Account>): Account => ({
  key,
  iban: "",
  name: key,
  bank: "ING",
  entity: "Prive",
  currency: "EUR",
  balance: 0,
  balanceDate: "2026-10-20",
  ...o,
});
const spendOn = (key: string, months: readonly string[], perMonth = 1000): Tx[] =>
  months.flatMap((m, i) => [
    {
      id: `${key}-in-${i}`,
      accountKey: key,
      date: `${m}-01`,
      amount: 1,
      currency: "EUR",
      counterparty: "Start",
      description: "",
      category: "Salaris",
      manual: false,
    },
    {
      id: `${key}-out-${i}`,
      accountKey: key,
      date: `${m}-15`,
      amount: -perMonth,
      currency: "EUR",
      counterparty: "Shop",
      description: "",
      category: "Boodschappen",
      manual: false,
    },
  ]);

const inputOf = (accounts: Account[], txs: Tx[], store: AdvisorProfileStore): UsePlanInput => ({
  store,
  storage: storage(),
  accounts,
  txs,
  entityProfiles: [],
  rules: [],
  own: ownAccounts(accounts),
  rewards: [],
  facts: [],
  catalogue: CATALOGUE,
  rates: [],
  mode: "separate",
  fxHistory: {},
  asOf: TODAY,
});

const GOLD = account("AMEX", {
  name: "American Express Gold Card",
  bank: "American Express",
  type: "Creditcard",
  statedCardId: "american-express-gold-card",
});
const BLUE = account("AMEX", {
  name: "American Express Blue Card",
  bank: "American Express",
  type: "Creditcard",
  statedCardId: "american-express-blue-card",
});
const MYSTERY = account("MYS", {
  name: "Mystery Visa",
  bank: "Onbekende Bank",
  type: "Creditcard",
});

/* Step B of #356: a business card, an ING card and a Flying Blue card each get the same
 * verdict on both screens. The consumer-only user is the Amex Gold case below. */
const BUSINESS = account("BIZ", {
  name: "American Express Business Gold Card",
  bank: "American Express",
  type: "Creditcard",
  statedCardId: "american-express-business-gold-card",
});
const ICS = account("ICS", {
  name: "ICS Mastercard Classic",
  bank: "ICS",
  type: "Creditcard",
  statedCardId: "ics-mastercard-classic",
});
const CURRENT_ING = account("PAS", { name: "Betaalrekening", bank: "ING" });
const ICS_MAIN = account("MAIN", {
  name: "ICS Mastercard Classic",
  bank: "ICS",
  type: "Creditcard",
  statedCardId: "ics-mastercard-classic",
});
/** USD spend on one account, converted at 1: a foreign line the plan can price. */
const USD_RATES = { USD: Object.fromEntries(FULL_YEAR.map((m) => [`${m}-16`, 1])) };
const usdSpend = (key: string, perYearEur: number): Tx[] =>
  FULL_YEAR.map((m) => ({
    id: `${key}-usd-${m}`,
    accountKey: key,
    date: `${m}-16`,
    amount: -perYearEur / 12,
    currency: "USD",
    counterparty: "Hotel",
    description: "",
    category: "Reizen",
    manual: false,
  }));
const ING_PLATINUM = account("ING", {
  name: "ING Platinumcard",
  bank: "ING",
  type: "Creditcard",
  statedCardId: "ing-platinumcard",
});
const FLYING_BLUE = account("FB", {
  name: "Flying Blue American Express Gold Card",
  bank: "American Express",
  type: "Creditcard",
  statedCardId: "flying-blue-american-express-gold-card",
});

type Case = {
  name: string;
  input: UsePlanInput;
  /** What both screens must show. */
  kind: "switch" | "keep" | "unknown-baseline" | "points-break-even" | "no-card-worth-it";
  /** The card name the verdict must contain, or null. */
  card: string | null;
  euro: string | null;
  basis: "history" | "stated";
  debt: boolean;
  identify: boolean;
  /** An Instinct offer exists: a switch from a held card, on history, with no card debt. */
  offer: boolean;
  /** The abroad role names a card (both screens print it). */
  abroad?: true;
};

const CASES: Case[] = [
  {
    name: "a switch: Amex Gold holder at 25 a month, crossover above the cap",
    input: inputOf([GOLD], spendOn("AMEX", FULL_YEAR, 25), storeWith({})),
    kind: "switch",
    card: "ABN AMRO creditcard",
    euro: "209",
    basis: "history",
    debt: false,
    identify: false,
    // 300 euro a year: ABN AMRO (-30,60) beats Gold (-239,10); Blue passes it only above 3,6 cent
    // a point, ABOVE the 3 cent cap: no field, a firm switch, and the offer goes out as on master.
    offer: true,
  },
  {
    name: "a switch: Amex Gold holder, file-fed statedCardId, Green overtakes Blue",
    input: inputOf([GOLD], spendOn("AMEX", FULL_YEAR), storeWith({})),
    kind: "switch",
    card: "American Express Blue Card",
    euro: "186",
    basis: "history",
    debt: false,
    identify: false,
    // 1.000 euro a month = 12.000 a year: the Green Card (same points, 16.200 cheaper) beats Blue
    // above 0,3 + 2.400 / 6.000 = 0,7 cent a point, under the scan cap: the scan has two answers, no offer.
    offer: false,
  },
  {
    name: "a switch: Amex Gold holder at 1.500 a month, alternative under the cap",
    input: inputOf([GOLD], spendOn("AMEX", FULL_YEAR, 1500), storeWith({})),
    kind: "switch",
    card: "American Express Blue Card",
    euro: "177",
    basis: "history",
    debt: false,
    identify: false,
    // 18.000 euro a year: Green beats Blue above 0,3 + 1.500 / 9.000 = 0,47 cent a point, under
    // the scan cap: the scan has two answers, no unprompted offer.
    offer: false,
  },
  {
    name: "a keep: Amex Blue holder, nothing better",
    input: inputOf([BLUE], spendOn("AMEX", FULL_YEAR), storeWith({})),
    kind: "keep",
    card: null,
    euro: null,
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
  },
  {
    name: "unknown baseline: an unidentified connected card is asked about",
    input: inputOf([MYSTERY], spendOn("MYS", FULL_YEAR), storeWith({})),
    kind: "unknown-baseline",
    card: null,
    euro: null,
    basis: "history",
    debt: false,
    identify: true,
    offer: false,
  },
  {
    name: "card debt: a switch, interest first, no offer",
    input: inputOf(
      [GOLD],
      spendOn("AMEX", FULL_YEAR),
      storeWith({
        cardRepayment: stated("sometimes"),
        statedCards: stated(["american-express-gold-card"]),
        cardBalances: stated([
          {
            cardId: "american-express-gold-card",
            balanceCents: 200_000,
            paysInFull: false,
            ratePct: 15,
          },
        ]),
      }),
    ),
    kind: "switch",
    card: "American Express Blue Card",
    euro: "186",
    basis: "history",
    debt: true,
    identify: false,
    offer: false,
  },
  {
    name: "a first card: no card held, the best card wins on reference points only: not worth it",
    input: inputOf(
      [account("CUR", { name: "Betaalrekening" })],
      spendOn("CUR", FULL_YEAR, 5000),
      storeWith({}),
    ),
    kind: "no-card-worth-it",
    card: null,
    euro: null,
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
  },
  {
    name: "short history (2 months) with wizard answers: stated basis, no offer",
    input: inputOf(
      [account("CUR", { name: "Betaalrekening", bank: "ING" })],
      spendOn("CUR", TWO_MONTHS),
      storeWith({
        statedCards: stated(["ics-mastercard-classic"]),
        statedRanges: stated({ spend: { lowCents: 100_000, highCents: 100_000 } }),
        foreignSpend: stated("never"),
      }),
    ),
    // Blue is ahead by EUR 21, EUR 3 of it in costs: good enough, Blue as the one option line.
    kind: "keep",
    card: "American Express Blue Card",
    euro: "21",
    basis: "stated",
    debt: false,
    identify: false,
    offer: false,
  },
  {
    name: "business card and a consumer card: both compared, one verdict",
    input: inputOf(
      [BUSINESS, ICS],
      [...spendOn("BIZ", FULL_YEAR, 500), ...spendOn("ICS", FULL_YEAR, 500)],
      storeWith({}),
    ),
    // Blue is ahead by EUR 21, EUR 3 of it in costs: good enough, Blue as the one option line.
    kind: "keep",
    card: "American Express Blue Card",
    euro: "21",
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
  },
  {
    name: "business card only: a switch on screen, but never an unprompted offer",
    input: inputOf([BUSINESS], spendOn("BIZ", FULL_YEAR, 1500), storeWith({})),
    kind: "switch",
    card: "American Express Blue Card",
    euro: null,
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
  },
  {
    name: "ING Platinumcard holder: no points figure, still a verdict",
    input: inputOf([ING_PLATINUM], spendOn("ING", FULL_YEAR), storeWith({})),
    // Blue is ahead by EUR 34, under EUR 50: keep, Blue as the one option line.
    kind: "keep",
    card: "American Express Blue Card",
    euro: "34",
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
  },
  {
    name: "ICS Classic is the main card, an ING current account is cheaper abroad: both roles on both screens",
    input: {
      ...inputOf(
        [ICS_MAIN, CURRENT_ING],
        [
          ...spendOn("MAIN", FULL_YEAR, 900),
          ...spendOn("PAS", FULL_YEAR, 10),
          ...usdSpend("MAIN", 3000),
        ],
        storeWith({}),
      ),
      mode: "convert",
      fxHistory: USD_RATES,
    },
    kind: "keep",
    card: null,
    euro: null,
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
    abroad: true,
  },
  {
    name: "Flying Blue Gold holder: points not valued, break-even on both screens, no offer",
    input: inputOf([FLYING_BLUE], spendOn("FB", FULL_YEAR), storeWith({})),
    kind: "points-break-even",
    card: "ABN AMRO creditcard",
    euro: "167",
    basis: "history",
    debt: false,
    identify: false,
    offer: false,
  },
];

async function mount(ui: React.ReactNode): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(ui);
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}
function unmount() {
  act(() => root!.unmount());
  container!.remove();
  root = null;
  container = null;
}

const q = (c: ParentNode, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const qa = (c: ParentNode, id: string) => c.querySelectorAll(`[data-testid="${id}"]`).length;

type Shown = {
  verdict: string;
  lines: string;
  scan: string;
  stated: boolean;
  identify: number;
  interest: number;
  /** The pay-off block comes before the verdict in the DOM. */
  interestFirst: boolean;
  /** The role lines of the verdict block: pay, pay abroad, and the pay flag. */
  rolePay: string | null;
  roleAbroad: string | null;
  rolePayFlags: number;
  rolePayCaveats: number;
};
const money = (cents: number): string =>
  cents < 0 ? `-${formatEuroIn("nl", -cents / 100)}` : formatEuroIn("nl", cents / 100);

/* What Optimalisatie's "Jouw beste opstelling" shows of the card advice: the
 * recommendation sentence and, per recommended column, its name and net. */
type SetupCol = { name: string; net: string };
type SetupShown = {
  sentence: string;
  caveats: number;
  recommended: SetupCol[];
  all: SetupCol[];
};
const setupOn = (c: HTMLElement): SetupShown => {
  const heads = [...c.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')];
  const nets = q(c, "setup-row-net")?.querySelectorAll("td") ?? [];
  return {
    sentence: answerText(c),
    caveats: qa(c, "setup-line-pay-flag"),
    all: heads.map((h, i) => ({ name: h.textContent ?? "", net: nets[i]?.textContent ?? "" })),
    recommended: heads.flatMap((h, i) =>
      h.dataset.tone === "recommended"
        ? [{ name: h.textContent ?? "", net: nets[i]?.textContent ?? "" }]
        : [],
    ),
  };
};

const shownOn = (c: HTMLElement): Shown => ({
  // The sentence and, under it, the one line about a better card: what the top block says.
  verdict:
    q(c, "plan-card-verdict") === null
      ? "(missing)"
      : `${q(c, "plan-card-verdict")!.textContent} ${q(c, "plan-card-verdict-option")?.textContent ?? ""}`.trim(),
  lines: q(c, "plan-card-verdict-lines")?.textContent ?? "",
  scan: q(c, "plan-card-points-scan")?.textContent ?? "",
  stated: q(c, "plan-card-basis-stated") !== null,
  identify: qa(c, "plan-card-identify"),
  interest: qa(c, "plan-card-interest"),
  rolePay: q(c, "plan-card-role-pay")?.textContent ?? null,
  roleAbroad: q(c, "plan-card-role-abroad")?.textContent ?? null,
  rolePayFlags: qa(c, "plan-card-role-pay-flag"),
  rolePayCaveats: qa(c, "plan-card-role-pay-caveat"),
  interestFirst:
    q(c, "plan-card-interest") !== null &&
    q(c, "plan-card-verdict") !== null &&
    Boolean(
      q(c, "plan-card-interest")!.compareDocumentPosition(q(c, "plan-card-verdict")!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
    ),
});

describe("Jouw plan, Optimalisatie and the Instinct offer give one card verdict", () => {
  test.each(CASES.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
    const onSaveStatedCard = vi.fn(async () => {});
    let plan: PlanResult | null = null;

    const planPage = await mount(
      <PlanRoute
        {...c.input}
        profileRead={{ kind: "ok", store: c.input.store! }}
        onRetry={() => {}}
        onSaveProfile={async () => {}}
        onNavigate={() => {}}
        onSaveStatedCard={onSaveStatedCard}
        onComputed={(r) => {
          plan = r;
        }}
      />,
    );
    // The "Kaarten en punten" card starts closed; open it like a reader does.
    await act(async () => {
      q(planPage, "plan-card-cards")!.querySelector("button")!.click();
    });
    const onPlan = shownOn(planPage);
    unmount();

    const optimalisatie = await mount(
      <OptimalisatieRoute
        planInput={c.input}
        profileLoaded
        txs={c.input.txs}
        accounts={c.input.accounts}
        rules={[]}
        own={c.input.own}
        asOf={TODAY}
        facts={[]}
        onSaveStatedCard={onSaveStatedCard}
        onRateCommit={() => {}}
      />,
    );
    const onOpt = shownOn(optimalisatie);
    const setup = setupOn(optimalisatie);
    const tableBeforeInterest =
      q(optimalisatie, "best-setup-table") !== null &&
      q(optimalisatie, "plan-card-interest") !== null &&
      Boolean(
        q(optimalisatie, "best-setup-table")!.compareDocumentPosition(
          q(optimalisatie, "plan-card-interest")!,
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    unmount();

    // re-pinned: one verdict sentence on both screens -> Optimalisatie no longer prints the plan's
    // verdict sentence (it stays on Jouw plan); the agreement is on the card name and net, below.
    expect(onOpt.verdict).toBe("(missing)");
    expect(onOpt.lines).toBe("");
    expect(onOpt.stated).toBe(false);
    // The same extra blocks: the question and the pay-off advice agree.
    expect(onOpt.identify).toBe(onPlan.identify);
    expect(onOpt.interest).toBe(onPlan.interest);
    // re-pinned: pay-off advice first on both screens -> first on Jouw plan; on Optimalisatie it sits below the table
    expect(onPlan.interestFirst).toBe(c.debt);
    expect(tableBeforeInterest).toBe(c.debt);

    // ...and they are the expected ones.
    if (c.card !== null) expect(onPlan.verdict).toContain(c.card);
    if (c.euro !== null) expect(onPlan.verdict).toContain(c.euro);
    if (c.kind === "keep") expect(onPlan.verdict).not.toContain("meer dan");
    expect(onPlan.stated).toBe(c.basis === "stated");
    expect(onPlan.identify > 0).toBe(c.identify);
    expect(onPlan.interest > 0).toBe(c.debt);

    // The plan the route computed: its verdict, and the Instinct offer read from it.
    expect(plan).not.toBeNull();
    const done = plan as unknown as PlanResult;
    const advice = done.sections.cards.figures.advice;
    expect(advice.verdict.kind).toBe(c.kind);
    expect(advice.basis).toBe(c.basis);
    expect(advice.ignoresInterest).toBe(c.debt);

    const offer = cardOfferOf(done, TODAY);
    // An offer exists exactly when the verdict is a switch from a held card
    // (best-held baseline), on history, with no card debt.
    const mayOffer =
      advice.verdict.kind === "switch" &&
      advice.baseline.kind === "best-held" &&
      !/business|corporate/.test(advice.baseline.cardId) &&
      advice.basis === "history" &&
      !advice.ignoresInterest &&
      advice.pointsScan === undefined;
    expect(offer !== null).toBe(mayOffer);
    expect(offer !== null).toBe(c.offer);
    if (offer !== null) {
      expect(onPlan.verdict).toContain(offer.name);
      expect(setup.sentence).toContain(offer.name);
    }

    // The shared roles reach both screens through the real routes: the plan's lines and
    // Optimalisatie's sentences name the same cards, from the plan's own figures.
    const roles = done.sections.cards.figures.roles;
    if (roles.pay.kind === "product") {
      expect(onPlan.rolePay).toContain(roles.pay.name);
      const keepsPaying = roles.pay.mode === "keep" && roles.pay.inUse === true;
      expect(setup.sentence).toContain(
        `${keepsPaying ? "Blijf betalen met" : "Betaal met"} ${roles.pay.name}`,
      );
      const caveat = roles.pay.mode === "keep" && roles.pay.pointsCaveat ? 1 : 0;
      expect(onPlan.rolePayCaveats).toBe(caveat);
      expect(setup.caveats).toBe(caveat);
    } else {
      expect(onPlan.rolePay).toBeNull();
      expect(onPlan.rolePayFlags).toBe(roles.pay.kind === "unknown" ? 1 : 0);
    }
    expect(roles.abroad.kind === "product").toBe(c.abroad === true);
    if (roles.abroad.kind === "product") {
      expect(onPlan.roleAbroad).toContain(roles.abroad.name);
      expect(setup.sentence).toContain(`Betaal in het buitenland met ${roles.abroad.name}`);
    } else {
      expect(onPlan.roleAbroad).toBeNull();
      expect(setup.sentence).not.toContain("in het buitenland");
    }

    // A break-even verdict is not "keep paying" on Optimalisatie either: it names what decides it.
    if (c.kind === "points-break-even") {
      expect(setup.sentence).not.toContain("Blijf betalen");
      expect(setup.sentence).toContain("hangt af van wat je punten waard zijn");
    }
    if (c.kind === "points-break-even" && advice.verdict.kind === "points-break-even") {
      expect(onPlan.verdict).toContain(
        String(Math.floor(advice.verdict.breakEvenCentsPerPoint * 100) / 100).replace(".", ","),
      );
    }

    // The plan's scan finds the answer changing with the value of a point: Optimalisatie states
    // no firm "pay with" and no gain, and the plan prints every card of the scan by name.
    const dependsOnPoints = advice.pointsScan !== undefined && roles.pay.kind !== "product";
    if (dependsOnPoints) {
      expect(setup.sentence).not.toContain("Betaal met");
      expect(setup.sentence).toContain("hangt af van wat je punten waard zijn");
      expect(setup.sentence).not.toContain("per jaar t.o.v. nu");
      expect(setup.sentence).not.toContain("Blijf betalen");
      for (const seg of advice.pointsScan!) expect(onPlan.scan).toContain(seg.cardName);
    }

    // re-pinned: same card and euro figure word for word -> same card name in the sentence, and the
    // recommended column's net is the plan advice's own net for that card.
    if (advice.verdict.kind === "switch" && !dependsOnPoints) {
      const best = advice.verdict.best;
      expect(best.netCents).not.toBeNull();
      const col = setup.all.find((r) => r.name.includes(best.name));
      expect(col).toBeDefined();
      expect(col!.net.startsWith(money(best.netCents!))).toBe(true);
      expect(setup.sentence).toContain(`Betaal met ${best.name}`);
      expect(setup.recommended.some((r) => r.name.includes(best.name))).toBe(true);
    }
  });
});

/* ── C1: one spend basis. The plan's card advice and the Optimalisatie tip price the
 * same card-payable spend, and the tip never gives a second card answer. ─────── */

const ELEVEN_MONTHS = FULL_YEAR.slice(1);
/** A month with 1.000 of card spend, 5.000 of salary and 3.300 that no card can pay:
 *  rent, tax and a transfer to a person. */
const monthWithFixedCosts = (key: string, months: readonly string[], card = 1000): Tx[] =>
  months.flatMap((m, i) => {
    const row = (day: string, amount: number, category: string, name: string): Tx => ({
      id: `${key}-${m}-${day}`,
      accountKey: key,
      date: `${m}-${day}`,
      amount,
      currency: "EUR",
      counterparty: name,
      description: "",
      category,
      manual: false,
    });
    void i;
    return [
      row("01", 5000, "Salaris", "Werkgever"),
      row("02", -1800, "Wonen & energie", "Verhuurder"),
      row("15", -card, "Boodschappen", "Shop"),
      row("20", -500, "Belastingen & overheid", "Belastingdienst"),
      row("25", -1000, "Overboekingen", "Vriend"),
    ];
  });

type Surfaces = {
  plan: PlanResult;
  planBasisKind: string | null;
  planBasisLine: string | null;
  planStatedLine: boolean;
  setup: SetupShown;
  offerColumn: HTMLElement | null;
  netCells: string[];
  marker: string | null;
  /** The offer column's own net cell, and whether it carries a conditions flag. */
  offerNet: string | null;
  offerFlag: boolean;
  /** The offer column's conditions flag opens its own detail (aria-expanded); a fix button has none. */
  offerFlagOpensDetail: boolean;
  gainLine: string | null;
};

async function surfaces(input: UsePlanInput, onOpenAccounts?: () => void): Promise<Surfaces> {
  let plan: PlanResult | null = null;
  const planPage = await mount(
    <PlanRoute
      {...input}
      profileRead={{ kind: "ok", store: input.store! }}
      onRetry={() => {}}
      onSaveProfile={async () => {}}
      onNavigate={() => {}}
      onSaveStatedCard={vi.fn(async () => {})}
      onComputed={(r) => {
        plan = r;
      }}
    />,
  );
  await act(async () => {
    q(planPage, "plan-card-cards")!.querySelector("button")!.click();
  });
  const planBasisLine = q(planPage, "plan-card-basis-measured")?.textContent ?? null;
  const planStatedLine = q(planPage, "plan-card-basis-stated") !== null;
  unmount();
  const page = await mount(
    <OptimalisatieRoute
      planInput={input}
      profileLoaded
      txs={input.txs}
      accounts={input.accounts}
      rules={[]}
      own={input.own}
      asOf={TODAY}
      facts={[]}
      onSaveStatedCard={vi.fn(async () => {})}
      onRateCommit={() => {}}
      {...(onOpenAccounts ? { onOpenAccounts } : {})}
    />,
  );
  const setup = setupOn(page);
  const cols = [...page.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')];
  const offerColumn =
    cols.find((h) => /Obsidian|Crypto|Bleap|Wirex|Gnosis|Zeal/i.test(h.textContent ?? "")) ?? null;
  const offerIdx = offerColumn === null ? -1 : cols.indexOf(offerColumn);
  const netRow = q(page, "setup-row-net");
  const netCells = [...(netRow?.querySelectorAll("td") ?? [])].map((td) => td.textContent ?? "");
  const out: Surfaces = {
    plan: plan as unknown as PlanResult,
    planBasisKind: null,
    planBasisLine,
    planStatedLine,
    setup,
    offerColumn,
    netCells,
    marker: q(page, "setup-marker")?.textContent ?? null,
    gainLine: q(page, "setup-gain")?.textContent ?? null,
    offerNet: offerIdx < 0 ? null : (netCells[offerIdx] ?? null),
    offerFlag:
      offerIdx >= 0 &&
      netRow
        ?.querySelectorAll("td")
        [offerIdx]?.querySelector('[data-testid="setup-flag-net-bound"]') !== null,
    offerFlagOpensDetail:
      offerIdx >= 0 &&
      netRow
        ?.querySelectorAll("td")
        [offerIdx]?.querySelector('[data-testid="setup-flag-net-bound"]')
        ?.hasAttribute("aria-expanded") === true,
  };
  unmount();
  return out;
}

const NO_OFFER = /Obsidian|Crypto\.com|Tot \d/;

describe("one spend basis on Jouw plan and Optimalisatie", () => {
  const stated1500 = (extra: Record<string, unknown> = {}) =>
    storeWith({
      statedCards: stated(["ing-creditcard"]),
      statedRanges: stated({ spend: { lowCents: 150_000, highCents: 150_000 } }),
      foreignSpend: stated("never"),
      ...extra,
    });

  test("case 1: 11 months measured: the plan prices card-payable 12.000, not the 54.000 of all outflow, and the tip gives no second answer", async () => {
    const accounts = [account("CUR", { name: "Betaalrekening" })];
    const s = await surfaces(
      inputOf(accounts, monthWithFixedCosts("CUR", ELEVEN_MONTHS), stated1500()),
    );
    const advice = s.plan.sections.cards.figures.advice;
    expect(advice.basis).toBe("history");
    expect(advice.spend.months).toBe(11);
    expect(advice.spend.annualCents).toBe(1_200_000);
    expect(s.planBasisLine).toBe("Gemeten over 11 volle maanden aan kaartuitgaven.");
    expect(s.planStatedLine).toBe(false);
    // The plan answers "keep" (Amex Blue is ahead on reference points only): the tip repeats that
    // answer, names the held card as an instruction and offers nothing else.
    expect(advice.verdict.kind).toBe("keep");
    // The card is only stated: nothing says he pays with it, so the line is an instruction,
    // never "Blijf betalen" (the shared pay role: inUse is not true).
    // The ING account has no known package, so the Bank line precedes the pay line.
    expect(s.setup.sentence).toBe("Welk pakket heb je? Pakket onbekend Betaal met ING creditcard.");
    expect(s.setup.sentence).not.toMatch(NO_OFFER);
    expect(s.offerColumn).toBeNull();
  });

  test("case 2: 2 months: the plan is stated and says so; the tip has no euro gain from a stated figure", async () => {
    const accounts = [account("CUR", { name: "Betaalrekening" })];
    const s = await surfaces(
      inputOf(accounts, monthWithFixedCosts("CUR", TWO_MONTHS), stated1500()),
    );
    const advice = s.plan.sections.cards.figures.advice;
    expect(advice.basis).toBe("stated");
    expect(s.planStatedLine).toBe(true);
    expect(s.planBasisLine).toBeNull();
    expect(s.setup.sentence).not.toMatch(NO_OFFER);
    expect(s.offerColumn).toBeNull();
  });

  test("case 3: no transactions, stated answers only: same", async () => {
    const accounts = [account("CUR", { name: "Betaalrekening" })];
    const s = await surfaces(inputOf(accounts, [], stated1500()));
    expect(s.plan.sections.cards.figures.advice.basis).toBe("stated");
    expect(s.planStatedLine).toBe(true);
    expect(s.setup.sentence).not.toMatch(NO_OFFER);
    expect(s.offerColumn).toBeNull();
  });

  test("case 5 control: stated card, stated spend, no accounts: the plan is as before and the tip is absent", async () => {
    // EUR 36.000: Green 10.800 points value - 7.800 fee = 3.000, 5.400 ahead of ING's -2.400 on
    // reference points only.
    const range = stated({ spend: { lowCents: 300_000, highCents: 300_000 } });
    const s = await surfaces(inputOf([], [], stated1500({ statedRanges: range })));
    const advice = s.plan.sections.cards.figures.advice;
    expect(advice.basis).toBe("stated");
    expect(advice.spend.annualCents).toBe(3_600_000);
    expect(advice.verdict.kind).toBe("keep");
    // The keep rests on what a point is worth (referenceOnly): the shared pay role is a flag,
    // so both screens name the card with the point-value flag, and never "Blijf betalen" for a
    // stated card.
    expect(advice.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
    expect(s.setup.sentence).toContain("Betaal met ING creditcard.");
    expect(s.setup.sentence).not.toContain("Blijf betalen");
    expect(s.setup.caveats).toBe(1);
    expect(s.planStatedLine).toBe(true);
    expect(s.offerColumn).toBeNull();
    expect(s.setup.sentence).not.toMatch(NO_OFFER);
  });

  test("case 4: a staking-gated card wins on raw cashback; the plan has no card answer, so the tip shows it only as a ceiling on the plan's own base", async () => {
    // An unidentified credit account: the plan cannot name a baseline ("unknown-baseline"),
    // so it has no card answer of its own. The debit account carries the card-payable spend.
    const accounts = [account("CUR", { name: "Betaalrekening" }), MYSTERY];
    const txs = [
      ...monthWithFixedCosts("CUR", ELEVEN_MONTHS),
      ...spendOn("MYS", ELEVEN_MONTHS, 100),
    ];
    const s = await surfaces(inputOf(accounts, txs, storeWith({})));
    const advice = s.plan.sections.cards.figures.advice;
    expect(advice.verdict.kind).toBe("unknown-baseline");
    expect(advice.basis).toBe("history");
    expect(s.offerColumn).not.toBeNull();
    // Never a firm "Betaal met": a gated rate reads "Tot X%".
    expect(s.setup.sentence).toMatch(/Tot \d+(,\d+)?% cashback met/);
    expect(s.setup.sentence).not.toContain("Betaal met");
    // The figure is a ceiling, with its condition one click away and the months it rests on.
    expect(s.offerNet).toMatch(/^≤\s€\s/);
    expect(s.offerFlag).toBe(true);
    // The yearly gain line is a ceiling too, on a plan with no foreign spend to blame it on.
    expect(s.gainLine).toMatch(/^≤\s/);
    expect(s.marker).toBe("Gemeten over 11 volle maanden aan kaartuitgaven.");
    // 5% of the plan's own card-payable spend minus the 100 a month on the credit card: about
    // 12.000 a year, so at most about 600, and nowhere near 5% of the 54.000 of all outflow.
    const euros = Number(/^≤\s€\s([0-9.]+),/.exec(s.offerNet ?? "")?.[1]?.replace(".", ""));
    expect(euros).toBeGreaterThan(400 * (TOP_PCT / 5));
    expect(euros).toBeLessThan(700 * (TOP_PCT / 5));
  });

  test("the conditions flag next to the offer figure is not a button, even where Rekeningen is reachable", async () => {
    const accounts = [account("CUR", { name: "Betaalrekening" }), MYSTERY];
    const txs = [
      ...monthWithFixedCosts("CUR", ELEVEN_MONTHS),
      ...spendOn("MYS", ELEVEN_MONTHS, 100),
    ];
    const s = await surfaces(inputOf(accounts, txs, storeWith({})), () => {});
    expect(s.offerFlag).toBe(true);
    expect(s.offerFlagOpensDetail).toBe(true);
  });
});
