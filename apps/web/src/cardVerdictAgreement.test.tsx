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
  type CatalogueEntryLike,
  type PlanResult,
  type Tx,
} from "@lavega/core";
import { formatEuroIn } from "./format";
import catalogueFile from "../../../docs/catalog/catalog.json";
import OptimalisatieRoute from "./plan/OptimalisatieRoute";
import PlanRoute from "./plan/PlanRoute";
import type { PlanStorage, UsePlanInput } from "./plan/usePlan";

/* The same plan input is mounted twice, once as "Jouw plan" (Kaarten en punten) and
 * once as Optimalisatie, both through the real routes and the real committed
 * catalogue. The two screens must show the same card, the same euro figure and the
 * same extra blocks, and the Instinct offer (`cardOfferOf` on the plan the route
 * computed) must exist exactly when both show a switch from a held card on history without debt. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = "2026-10-24";
const CATALOGUE = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;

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
  kind: "switch" | "keep" | "unknown-baseline" | "points-break-even";
  /** The card name the verdict must contain, or null. */
  card: string | null;
  euro: string | null;
  basis: "history" | "stated";
  debt: boolean;
  identify: boolean;
  /** An Instinct offer exists: a switch from a held card, on history, with no card debt. */
  offer: boolean;
};

const CASES: Case[] = [
  {
    name: "a switch: Amex Gold holder at 250 a month, crossover above the cap",
    input: inputOf([GOLD], spendOn("AMEX", FULL_YEAR, 250), storeWith({})),
    kind: "switch",
    card: "American Express Blue Card",
    euro: "236",
    basis: "history",
    debt: false,
    identify: false,
    // 3.000 euro a year: the Green Card beats Blue only above 0,3 + 7.350 / 1.500 = 5,2 cent a
    // point, ABOVE the 3 cent cap: no field, a firm switch, and the offer goes out as on master.
    offer: true,
  },
  {
    name: "a switch: Amex Gold holder, file-fed statedCardId, Green overtakes Blue",
    input: inputOf([GOLD], spendOn("AMEX", FULL_YEAR), storeWith({})),
    kind: "switch",
    card: "American Express Blue Card",
    euro: "222",
    basis: "history",
    debt: false,
    identify: false,
    // 1.000 euro a month = 12.000 a year: the Green Card (same points, 16.200 cheaper) beats Blue
    // above 0,3 + 6.000 / 6.000 = 1,3 cent a point, under the scan cap: the scan has two answers, no offer.
    offer: false,
  },
  {
    name: "a switch: Amex Gold holder at 1.500 a month, alternative under the cap",
    input: inputOf([GOLD], spendOn("AMEX", FULL_YEAR, 1500), storeWith({})),
    kind: "switch",
    card: "American Express Blue Card",
    euro: "213",
    basis: "history",
    debt: false,
    identify: false,
    // 18.000 euro a year: Green beats Blue above 0,3 + 5.100 / 9.000 = 0,87 cent a point, under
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
    euro: "222",
    basis: "history",
    debt: true,
    identify: false,
    offer: false,
  },
  {
    name: "a first card: no card held, a switch, no unprompted offer",
    input: inputOf(
      [account("CUR", { name: "Betaalrekening" })],
      spendOn("CUR", FULL_YEAR, 5000),
      storeWith({}),
    ),
    kind: "switch",
    card: "American Express Green Card",
    euro: "102",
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
    kind: "switch",
    card: "American Express Blue Card",
    euro: "57",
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
    kind: "switch",
    card: "American Express Blue Card",
    euro: "57",
    basis: "history",
    debt: false,
    identify: false,
    // The held Business Gold earns Membership Rewards points at the 0,3 cent reference, so the
    // scan runs (Blue up to 1,3 cent, Green above): no unprompted offer.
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
    kind: "switch",
    card: "American Express Blue Card",
    euro: "70",
    basis: "history",
    debt: false,
    identify: false,
    offer: true,
  },
  {
    name: "Flying Blue Gold holder: points not valued, break-even on both screens, no offer",
    input: inputOf([FLYING_BLUE], spendOn("FB", FULL_YEAR), storeWith({})),
    kind: "points-break-even",
    card: "American Express Blue Card",
    euro: "198",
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
};
const money = (cents: number): string =>
  cents < 0 ? `-${formatEuroIn("nl", -cents / 100)}` : formatEuroIn("nl", cents / 100);

/* What Optimalisatie's "Jouw beste opstelling" shows of the card advice: the
 * recommendation sentence and, per recommended column, its name and net. */
type SetupCol = { name: string; net: string };
type SetupShown = { sentence: string; recommended: SetupCol[]; all: SetupCol[] };
const setupOn = (c: HTMLElement): SetupShown => {
  const heads = [...c.querySelectorAll<HTMLElement>('[data-testid="setup-col"]')];
  const nets = q(c, "setup-row-net")?.querySelectorAll("td") ?? [];
  return {
    sentence: q(c, "setup-recommendation")?.textContent ?? "",
    all: heads.map((h, i) => ({ name: h.textContent ?? "", net: nets[i]?.textContent ?? "" })),
    recommended: heads.flatMap((h, i) =>
      h.dataset.tone === "recommended"
        ? [{ name: h.textContent ?? "", net: nets[i]?.textContent ?? "" }]
        : [],
    ),
  };
};

const shownOn = (c: HTMLElement): Shown => ({
  verdict: q(c, "plan-card-verdict")?.textContent ?? "(missing)",
  lines: q(c, "plan-card-verdict-lines")?.textContent ?? "",
  scan: q(c, "plan-card-points-scan")?.textContent ?? "",
  stated: q(c, "plan-card-basis-stated") !== null,
  identify: qa(c, "plan-card-identify"),
  interest: qa(c, "plan-card-interest"),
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
    const dependsOnPoints = advice.pointsScan !== undefined;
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
      const v = advice.verdict;
      // A gain that rests only on points is not offered as the pay card (it is a
      // 'points only' column); then the sentence may name another card.
      const pointsOnly = v.parts.pointsCents > 0 && v.gainCents - v.parts.pointsCents <= 0;
      const col = setup.all.find((r) => r.name.includes(best.name));
      expect(col).toBeDefined();
      expect(col!.net.startsWith(money(best.netCents!))).toBe(true);
      if (!pointsOnly) {
        expect(setup.sentence).toContain(`Betaal met ${best.name}`);
        expect(setup.recommended.some((r) => r.name.includes(best.name))).toBe(true);
      }
    }
  });
});
