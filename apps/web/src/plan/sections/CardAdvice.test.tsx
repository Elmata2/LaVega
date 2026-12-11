// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  makeRewardsBalance,
  type CardAdvice,
  type CardAdviceInput,
  type CatalogueEntryLike,
} from "@lavega/core";
import { cardAdviceCopy } from "../../copy/cardAdvice";
import catalogueFile from "../../../../../docs/catalog/catalog.json";
import CardAdviceBlock, { CardVerdictBlock } from "./CardAdvice";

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
const mount = (
  advice: CardAdvice,
  onIdentify?: (accountKey: string, cardId: string) => Promise<void> | void,
  packages?: { picked: readonly string[]; onSave: (ids: string[]) => Promise<void> },
): HTMLElement => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <>
        <CardVerdictBlock
          advice={advice}
          {...(onIdentify === undefined ? {} : { onIdentify })}
          {...(packages === undefined ? {} : { packages })}
        />
        <CardAdviceBlock
          advice={advice}
          {...(onIdentify === undefined ? {} : { onIdentify })}
          {...(packages === undefined ? {} : { packages })}
        />
      </>,
    ),
  );
  return el;
};
const q = (c: ParentNode, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const qa = (c: ParentNode, id: string) => [
  ...c.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`),
];

const cv = (value: number, extra: Record<string, unknown> = {}) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
  ...extra,
});
const card = (id: string, fee: number, o: { ppe?: number; fx?: number } = {}): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: cv(fee, { period: "jaar" }),
      fxFeePct: cv(o.fx ?? 0),
      pointsPerEuro: cv(o.ppe ?? 0),
      // Measured 0: a missing figure is cashback-unknown and would unrank the card.
      cashbackPct: cv(0),
    },
  }) as CatalogueEntryLike;

const base: CardAdviceInput = {
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [
    card("american-express-gold-card", 240, { ppe: 1 }),
    card("cheap-card", 0),
    card("pricey-card", 400),
    {
      id: "no-fee",
      product: "NO-FEE",
      kind: "creditcard",
      fields: { fxFeePct: cv(0), pointsPerEuro: cv(0), cashbackPct: cv(0) },
    } as CatalogueEntryLike,
  ],
  heldIds: ["american-express-gold-card"],
  hasOtherCard: false,
  cardBalances: [
    { cardId: "american-express-gold-card", balanceCents: 300_000, paysInFull: false, ratePct: 15 },
  ],
  cardRepayment: null,
  rewards: [
    makeRewardsBalance({
      program: "American Express Membership Rewards",
      points: 50_000,
      updatedAt: "2026-10-20",
    }),
  ],
  preferences: emptyPlanPreferences(),
  rates: [
    {
      bank: "Testbank",
      product: "Spaar",
      ratePct: 2,
      freeWithdrawal: true,
      asOf: "2026-10-01",
      sourceUrl: "https://example.test/rente",
    },
  ],
  buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  asOf: "2026-10-27",
};

test("a switch recommendation names the card, the net per year and the euro gain over the current card", () => {
  const c = mount(computeCardAdvice(base));
  const verdict = q(c, "plan-card-verdict")!.textContent!;
  expect(verdict).toContain("anbeveling: CHEAP-CARD");
  // Gold nets 12.000 x 0,3 cent - 240 = -204; the free card nets 0: gain 204.
  expect(verdict).toContain("€204 meer");
  const options = qa(c, "plan-card-option").map((o) => o.textContent!);
  expect(options[0]).toContain("CHEAP-CARD");
  expect(options[0]).toContain("+€204");
  expect(options.some((t) => t.includes("jouw kaart") && t.includes("-€204"))).toBe(true);
});

test("every option opens a 'Zo is het berekend' with the calculation and a dated source link", () => {
  const c = mount(computeCardAdvice(base));
  const how = qa(c, "plan-card-how");
  expect(how.length).toBeGreaterThan(0);
  const gold = qa(c, "plan-card-option").find((o) => o.textContent!.includes("jouw kaart"))!;
  const text = gold.textContent!;
  expect(text).toContain("Zo is het berekend");
  expect(text).toContain("Jaarkosten: €240,00");
  expect(text).toContain("12.000 punten, maal 0,3 cent per punt = €36,00");
  expect(text).toContain("gecontroleerd op 20 aug");
  const link = gold.querySelector<HTMLAnchorElement>("a[href^='https://']")!;
  expect(link.getAttribute("rel")).toContain("noopener");
});

test("cards with missing catalogue values are listed as not comparable with the reason, never ranked", () => {
  const c = mount(computeCardAdvice(base));
  const list = q(c, "plan-card-not-comparable")!;
  expect(list.textContent).toContain("NO-FEE: jaarkosten onbekend");
  expect(qa(c, "plan-card-option").some((o) => o.textContent!.includes("NO-FEE"))).toBe(false);
});

test("a revolving balance shows the yearly interest, the pay-off recommendation and its calculation", () => {
  const c = mount(computeCardAdvice(base));
  const t = q(c, "plan-card-interest")!.textContent!;
  expect(t).toContain("€3.000 staan tegen 15%");
  expect(t).toContain("€450 rente per jaar");
  expect(t).toContain("Aanbeveling: los het hele saldo af met spaargeld");
  expect(t).toContain("Netto €390 per jaar");
  expect(t).toContain("Zo is het berekend");
  expect(t).toContain("Testbank");
});

test("without a rate nothing is estimated and the cost of one percent is shown", () => {
  const advice = computeCardAdvice({
    ...base,
    cardBalances: [
      { cardId: "american-express-gold-card", balanceCents: 300_000, paysInFull: false },
    ],
  });
  const t = q(mount(advice), "plan-card-interest")!.textContent!;
  expect(t).toContain("Elke 1% rente kost daarover €30 per jaar");
  expect(t).toContain("niets geschat");
});

test("points show the indicative value with its source, and the expiry is unknown unless the user gave one", () => {
  const t = q(mount(computeCardAdvice(base)), "plan-card-points")!.textContent!;
  expect(t).toContain("50.000 punten");
  expect(t).toContain("Indicatieve waarde: €150");
  expect(t).toContain("Verloopt: niet bekend");
  expect(t).toContain("50.000 punten maal 0,3 cent per punt");
  expect(t).toContain("21 aug");
});

test("not enough history: one honest line, no numbers invented", () => {
  const c = mount(
    computeCardAdvice({
      ...base,
      spend: { ...base.spend, months: 2 },
      cardBalances: [],
      rewards: [],
    }),
  );
  expect(q(c, "plan-card-verdict")!.textContent).toContain("minder dan 3 volle maanden");
  expect(qa(c, "plan-card-option")).toHaveLength(0);
});

test("English copy renders the same structure", () => {
  document.cookie = "lavega_locale=en";
  const c = mount(computeCardAdvice(base));
  expect(q(c, "plan-card-verdict")!.textContent).toContain("ecommendation is: CHEAP-CARD");
  expect(q(c, "plan-card-interest")!.textContent).toContain(
    "Recommendation: pay off the whole balance",
  );
});

const buf = { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 100_000, targetMonths: 3 };

test("two revolving cards: the savings pot is split, highest rate first, and each card says what it got", () => {
  const advice = computeCardAdvice({
    ...base,
    buffer: buf,
    cardBalances: [
      {
        cardId: "american-express-gold-card",
        balanceCents: 500_000,
        paysInFull: false,
        ratePct: 15,
      },
      { cardId: "cheap-card", balanceCents: 500_000, paysInFull: false, ratePct: 14 },
    ],
  });
  const blocks = qa(mount(advice), "plan-card-interest").map((b) => b.textContent!);
  expect(blocks[0]).toContain("los het hele saldo af");
  expect(blocks[1]).toContain("los €2.000 af");
  expect(blocks[1]).toContain(
    "waarvan €2.000 voor deze kaart overblijft na kaarten met een hogere rente",
  );
  expect(blocks[1]).toContain("Er blijft €3.000 openstaan");
});

test("unknown buffer: says why there is no pay-off advice", () => {
  const advice = computeCardAdvice({
    ...base,
    buffer: { ...buf, fixedCostsMonthlyCents: 0 },
  });
  const t = q(mount(advice), "plan-card-interest")!.textContent!;
  expect(t).toContain("je buffer of je vaste lasten ontbreken");
  expect(t).not.toContain("los het hele saldo af");
});

test("with card debt the pay-off advice comes before the verdict, the note after it", () => {
  const c = mount(computeCardAdvice(base));
  const before = (a: string, b: string) =>
    Boolean(q(c, a)!.compareDocumentPosition(q(c, b)!) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(before("plan-card-interest", "plan-card-verdict")).toBe(true);
  expect(before("plan-card-verdict", "plan-card-interest-ignored")).toBe(true);
});

test("a revolving user is told the comparison leaves out card interest", () => {
  const c = mount(computeCardAdvice(base));
  expect(q(c, "plan-card-interest-ignored")!.textContent).toContain("rente van kaarten zit niet");
});

test.each(["sometimes", "rarely"] as const)(
  "paying the card %s in full shows the interest-ignored alert even with no balance on file",
  (cardRepayment) => {
    const c = mount(computeCardAdvice({ ...base, cardBalances: [], cardRepayment }));
    expect(q(c, "plan-card-interest-ignored")!.textContent).toContain("rente van kaarten zit niet");
  },
);

test("paying the card always in full, with no balance, shows no interest-ignored alert", () => {
  const c = mount(computeCardAdvice({ ...base, cardBalances: [], cardRepayment: "full" }));
  expect(q(c, "plan-card-verdict")).not.toBeNull();
  expect(q(c, "plan-card-interest-ignored")).toBeNull();
});

const unvaluedHeld = () => {
  const cat = [
    { ...card("flying-blue-american-express-gold-card", 198, { ppe: 1 }) },
    card("cheap-card", 0),
  ];
  return computeCardAdvice({
    ...base,
    catalogue: cat,
    heldIds: ["flying-blue-american-express-gold-card"],
    cardBalances: [],
    rewards: [],
  });
};

test("an unvalued held card: no switch, the break-even is named and the flag shows", () => {
  const c = mount(unvaluedHeld());
  const v = q(c, "plan-card-verdict")!.textContent!;
  expect(v).not.toContain("Aanbeveling:");
  // 198 euro a year cheaper without points; 12.000 points a year: 1,65 cent each.
  expect(v).toContain("12.000 punten of miles");
  expect(v).toContain("CHEAP-CARD €198 per jaar goedkoper");
  expect(v).toContain("minder dan 1,65 cent waard, dan loont overstappen zeker");
  expect(v).toContain("De punten van CHEAP-CARD zijn daarbij niet meegeteld");
  expect(q(c, "plan-card-flag-not-valued")!.textContent).toContain("Punten niet gewaardeerd");
});

test("under a break-even verdict no row prints a firm difference with the held unvalued card", () => {
  const c = mount(unvaluedHeld());
  const rows = qa(c, "plan-card-option").map((o) => o.textContent!);
  expect(rows.length).toBeGreaterThan(1);
  for (const r of rows) {
    expect(r).not.toContain("verschil met");
    expect(r).not.toMatch(/\+€/);
  }
});

test("a held card whose points are valued at the reference gets the reference flag in the verdict area even when the held card has the larger points value", () => {
  const cat = [card("american-express-gold-card", 100, { ppe: 1 }), card("cheap-card", 0)];
  const a = computeCardAdvice({
    ...base,
    catalogue: cat,
    heldIds: ["american-express-gold-card"],
    cardBalances: [],
    rewards: [],
  });
  expect(a.verdict.kind).toBe("switch");
  const c = mount(a);
  const area = q(c, "plan-card-verdict-flags")!;
  expect(area.querySelector('[data-testid="plan-card-flag-reference"]')).not.toBeNull();
});

test("a keep whose held net includes reference-valued points carries the reference flag", () => {
  const a = computeCardAdvice({
    ...base,
    catalogue: [card("american-express-blue-card", 0, { ppe: 1 }), card("pricey-card", 50)],
    heldIds: ["american-express-blue-card"],
    cardBalances: [],
    rewards: [],
  });
  expect(a.verdict.kind).toBe("keep");
  const c = mount(a);
  expect(
    q(c, "plan-card-verdict-flags")!.querySelector('[data-testid="plan-card-flag-reference"]'),
  ).not.toBeNull();
});

test("a business card as the baseline shows the business flag once, on its row", () => {
  const cat = [card("american-express-business-gold-card", 270, { ppe: 1 }), card("cheap-card", 0)];
  const a = computeCardAdvice({
    ...base,
    catalogue: cat,
    heldIds: ["american-express-business-gold-card"],
    cardBalances: [],
    rewards: [],
  });
  const c = mount(a);
  expect(a.baseline.kind === "best-held" && a.baseline.cardId).toBe(
    "american-express-business-gold-card",
  );
  expect(qa(c, "plan-card-flag-business")).toHaveLength(1);
  const row = qa(c, "plan-card-option").find((r) =>
    r.querySelector('[data-testid="plan-card-flag-business"]'),
  );
  expect(row).toBeDefined();
  expect(row!.textContent).toContain("Zakelijke kaart");
});

test("English: the break-even sentence and the not-valued flag", () => {
  document.cookie = "lavega_locale=en";
  const c = mount(unvaluedHeld());
  expect(q(c, "plan-card-verdict")!.textContent).toContain(
    "worth less than 1.65 cent to you, switching surely pays",
  );
  expect(q(c, "plan-card-flag-not-valued")!.textContent).toContain("Points not valued");
});

// 17.700 euro a year at 1 point a euro = 17.700 points; the card costs 200 euro, so the break-even
// is 20.000 / 17.700 = 1,12994 cent: the sentence says "less than 1,12", rounded down, so that
// "switching surely pays" stays true (mutation: floor to ceil or round gives 1,13).
const nonTerminating = () =>
  computeCardAdvice({
    ...base,
    spend: { windowCents: 1_770_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: [
      card("flying-blue-american-express-gold-card", 200, { ppe: 1 }),
      card("cheap-card", 0),
    ],
    heldIds: ["flying-blue-american-express-gold-card"],
    cardBalances: [],
    rewards: [],
  });

test("the break-even is rounded down, never up: 1,12994 prints as 1,12 (NL)", () => {
  const v = q(mount(nonTerminating()), "plan-card-verdict")!.textContent!;
  expect(v).toContain("17.700 punten of miles");
  expect(v).toContain("minder dan 1,12 cent waard, dan loont overstappen zeker");
});

test("the break-even is rounded down, never up: 1,12994 prints as 1.12 (EN)", () => {
  document.cookie = "lavega_locale=en";
  const v = q(mount(nonTerminating()), "plan-card-verdict")!.textContent!;
  expect(v).toContain("worth less than 1.12 cent to you, switching surely pays");
});

// Held Gold (fee 240, 1 point a euro), Green (fee 78, 1 point a euro) and Blue (fee 0, 0,5 a euro),
// 18.000 euro a year: Blue is the answer at 0,3 cent (net 2.700); Green earns twice the points and
// overtakes it at 0,3 + (2.700 + 2.400) / 9.000 = 0,8667 cent. The sentence prints only what the
// scan can vouch for, 0,005 cent away from the change: "up to 0,86" and "from 0,88".
const scanned = (own = false) =>
  computeCardAdvice({
    ...base,
    spend: { windowCents: 1_800_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: [
      card("american-express-gold-card", 240, { ppe: 1 }),
      card("american-express-green-card", 78, { ppe: 1 }),
      card("american-express-blue-card", 0, { ppe: 0.5 }),
    ],
    heldIds: ["american-express-gold-card"],
    cardBalances: [],
    rewards: [],
    ...(own
      ? {
          preferences: {
            ...emptyPlanPreferences(),
            redemptionExamples: [
              {
                id: "e1",
                programId: "american express membership rewards",
                pointsSpent: 10_000,
                cashPriceSavedCents: 5_000,
                at: "2026-10-01",
              },
            ],
          },
        }
      : {}),
  });

test("the scan names every card, with a decimal comma, rounded into each stretch (NL)", () => {
  const a = scanned();
  expect(a.pointsScan?.map((s) => s.cardId)).toEqual([
    "american-express-blue-card",
    "american-express-green-card",
  ]);
  const t = q(mount(a), "plan-card-points-scan")!.textContent!;
  expect(t).toContain("Dit hangt af van wat een punt je waard is.");
  expect(t).toContain("Tot 0,86 cent: stap over op AMERICAN-EXPRESS-BLUE-CARD.");
  expect(t).toContain("Van 0,88 tot 3 cent: stap over op AMERICAN-EXPRESS-GREEN-CARD.");
  expect(t).toContain("Extra's zoals lounges en verzekeringen zijn niet meegeteld.");
  expect(t).toContain(
    'LaVega rekent met jouw waarde zodra je je Membership Rewards-saldo bij Punten zet en bij Jouw plan, onder Kaarten en punten, "Je eigen inwisselvoorbeelden" invult.',
  );
  expect(t).not.toMatch(/\d\.\d/);
});

test("the scan names every card, with a decimal point (EN)", () => {
  document.cookie = "lavega_locale=en";
  const t = q(mount(scanned()), "plan-card-points-scan")!.textContent!;
  expect(t).toContain("Up to 0.86 cent: switch to AMERICAN-EXPRESS-BLUE-CARD.");
  expect(t).toContain("From 0.88 to 3 cent: switch to AMERICAN-EXPRESS-GREEN-CARD.");
  expect(t).toContain("Extras such as lounge access and insurance are not counted.");
  expect(t).toContain("once you add your Membership Rewards balance under Points");
});

test("a keep stretch says keep and names the held card (NL)", () => {
  const a = computeCardAdvice({
    ...base,
    spend: { windowCents: 1_800_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: [
      card("american-express-green-card", 78, { ppe: 1 }),
      card("american-express-blue-card", 0, { ppe: 0.5 }),
    ],
    heldIds: ["american-express-green-card"],
    cardBalances: [],
    rewards: [],
  });
  const t = q(mount(a), "plan-card-points-scan")!.textContent!;
  expect(t).toContain("stap over op AMERICAN-EXPRESS-BLUE-CARD");
  expect(t).toContain("houd AMERICAN-EXPRESS-GREEN-CARD");
});

const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
const realAdvice = (held: string[], euro: number, foreignShare: number): CardAdvice =>
  computeCardAdvice({
    ...base,
    spend: {
      windowCents: euro * 100,
      months: 12,
      foreignCents: Math.round(euro * 100 * foreignShare),
      excludedForeignCount: 0,
    },
    catalogue: REAL,
    heldIds: held,
    cardBalances: [],
    rewards: [],
  });

test("with a scan the headline holds at the reference value: blue, 12.000 euro, half foreign (NL)", () => {
  const a = realAdvice(["american-express-blue-card"], 12_000, 0.5);
  expect(a.pointsScan).toBeDefined();
  expect(a.verdict.kind).toBe("switch");
  const v = q(mount(a), "plan-card-verdict")!.textContent!;
  expect(v).toMatch(/^Tegen 0,3 cent per punt is de aanbeveling: /);
  expect(v).toContain("bunq creditcard");
});

test("with a scan the headline holds at the reference value (EN)", () => {
  document.cookie = "lavega_locale=en";
  const a = realAdvice(["american-express-blue-card"], 12_000, 0.5);
  expect(q(mount(a), "plan-card-verdict")!.textContent!).toMatch(
    /^At 0\.3 cent per point the recommendation is: /,
  );
});

test("a keep verdict with a scan is framed too; without a scan the headline is unchanged", () => {
  const keep = realAdvice(["american-express-blue-card"], 18_000, 0);
  expect(keep.verdict.kind).toBe("keep");
  expect(keep.pointsScan).toBeDefined();
  expect(q(mount(keep), "plan-card-verdict")!.textContent!).toMatch(
    /^Tegen 0,3 cent per punt is je kaart /,
  );
  expect(q(mount(keep), "plan-card-verdict")!.textContent!).not.toMatch(/: .*: /);
});

test("a keep verdict with a scan reads as one sentence (EN); without a scan it is unchanged", () => {
  document.cookie = "lavega_locale=en";
  const keep = realAdvice(["american-express-blue-card"], 18_000, 0);
  const v = q(mount(keep), "plan-card-verdict")!.textContent!;
  expect(v).toMatch(/^At 0\.3 cent per point your card /);
  expect(v).not.toMatch(/: .*: /);
  document.body.innerHTML = "";
  const plain = realAdvice(["american-express-gold-card"], 3_000, 0);
  expect(q(mount(plain), "plan-card-verdict")!.textContent!.startsWith("Switch to ")).toBe(true);
});

test("without a scan the headline keeps today's wording", () => {
  const a = realAdvice(["american-express-gold-card"], 3_000, 0);
  expect(a.pointsScan).toBeUndefined();
  const v = q(mount(a), "plan-card-verdict")!.textContent!;
  expect(v.startsWith("Stap over op ")).toBe(true);
  expect(v).not.toContain("cent per punt");
});

test("the scan closes with what it did not look at: above 3 cent (NL, EN)", () => {
  const nlText = q(mount(scanned()), "plan-card-points-scan")!.textContent!;
  expect(nlText).toContain("Boven 3 cent is niet gekeken.");
});

test("the scan closes with what it did not look at: above 3 cent (EN)", () => {
  document.cookie = "lavega_locale=en";
  expect(q(mount(scanned()), "plan-card-points-scan")!.textContent!).toContain(
    "Above 3 cent was not looked at.",
  );
});

test("every held business card has the business flag on its row, not only the baseline (NL, EN)", () => {
  const a = realAdvice(
    ["american-express-blue-card", "american-express-business-gold-card"],
    18_000,
    0,
  );
  const c = mount(a);
  const rows = qa(c, "plan-card-option");
  const bizRow = rows.find((r) => r.textContent!.includes("Business Gold"))!;
  expect(bizRow.querySelector('[data-testid="plan-card-flag-business"]')!.textContent).toContain(
    "Zakelijke kaart",
  );
  const blueRow = rows.find((r) => r.textContent!.includes("Blue Card"))!;
  expect(blueRow.querySelector('[data-testid="plan-card-flag-business"]')).toBeNull();
  expect(qa(c, "plan-card-flag-business")).toHaveLength(1);
});

test("the business flag on a held business card row, in English", () => {
  document.cookie = "lavega_locale=en";
  const a = realAdvice(
    ["american-express-blue-card", "american-express-business-gold-card"],
    18_000,
    0,
  );
  const rows = qa(mount(a), "plan-card-option");
  const bizRow = rows.find((r) => r.textContent!.includes("Business Gold"))!;
  expect(bizRow.querySelector('[data-testid="plan-card-flag-business"]')!.textContent).toContain(
    "Business card",
  );
});

test("no scan, no statement: one answer all the way", () => {
  // 3.000 euro a year: the free card stays the answer at every value up to 3 cent (24.000 / 3.000 = 8).
  const quiet = computeCardAdvice({
    ...base,
    spend: { windowCents: 300_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
  });
  expect(quiet.pointsScan).toBeUndefined();
  expect(q(mount(quiet), "plan-card-points-scan")).toBeNull();
});

test("no scan, no statement: the user's own redemption examples", () => {
  const a = scanned(true);
  expect(a.pointsScan).toBeUndefined();
  expect(q(mount(a), "plan-card-points-scan")).toBeNull();
});

test("points valued at the issuer's reference carry the reference flag, ING points the no-cash flag", () => {
  const c = mount(computeCardAdvice(base));
  const gold = qa(c, "plan-card-option").find((o) =>
    o.textContent!.includes("AMERICAN-EXPRESS-GOLD"),
  )!;
  expect(gold.querySelector('[data-testid="plan-card-flag-reference"]')!.textContent).toContain(
    "Referentiewaarde",
  );
  const cheap = qa(c, "plan-card-option").find((o) => o.textContent!.includes("CHEAP-CARD"))!;
  expect(cheap.querySelector('[data-testid="plan-card-flag-reference"]')).toBeNull();
  const ing = mount(
    computeCardAdvice({
      ...base,
      catalogue: [
        card("ing-creditcard-more", 24),
        card("cheap-card", 0),
        {
          id: "ing-go",
          product: "ING-GO",
          kind: "betaalpakket",
          fields: { accountFee: cv(5, { period: "maand" }) },
        } as CatalogueEntryLike,
      ],
      heldIds: ["ing-creditcard-more"],
      cardBalances: [],
      rewards: [],
    }),
  );
  const row = qa(ing, "plan-card-option").find((o) =>
    o.textContent!.includes("ING-CREDITCARD-MORE"),
  )!;
  expect(row.querySelector('[data-testid="plan-card-flag-no-cash"]')!.textContent).toContain(
    "alleen kortingsbonnen, niet meegeteld",
  );
  expect(row.querySelector('[data-testid="plan-card-flag-no-cash"]')!.tagName).toBe("BUTTON");
});

test("a switch whose gain includes reference-valued points shows the reference flag on the points line", () => {
  const c = mount(switchTo("american-express-test-card"));
  expect(
    q(c, "plan-card-verdict-lines")!.querySelector('[data-testid="plan-card-flag-reference"]'),
  ).not.toBeNull();
});

test("a minimum-spend fee explains itself and shows the source's own words", () => {
  const entry = card("american-express-blue-card", 0);
  (entry.fields as Record<string, { conditions: string | null }>)["accountFee"]!.conditions =
    "Bij een minimale besteding van € 3.000 per jaar. Anders € 35.";
  const c = mount(
    computeCardAdvice({
      ...base,
      catalogue: [entry],
      heldIds: [],
      cardBalances: [],
      rewards: [],
      spend: { windowCents: 120_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
    }),
  );
  const t = q(c, "plan-card-option")!.textContent!;
  expect(t).toContain("Jaarkosten: €35,00");
  expect(t).toContain("vanaf €3.000 per jaar");
  expect(t).toContain("Bij een minimale besteding van € 3.000 per jaar");
});

test("not comparable without any named reason prints no empty parentheses, in NL and EN", () => {
  const advice = {
    ...computeCardAdvice(base),
    state: "ok",
    options: [],
    notComparable: [{ reasons: [] }],
  } as unknown as CardAdvice;
  const fmt = {} as never;
  for (const locale of ["nl", "en"] as const) {
    const text = cardAdviceCopy[locale].noAdvice(advice, fmt);
    expect(text).not.toContain("()");
    expect(text).not.toMatch(/ \.|\s\(\s*\)/);
  }
  expect(cardAdviceCopy.nl.noAdvice(advice, fmt)).toBe(
    "Nog geen kaartadvies: van deze kaarten ontbreken gegevens.",
  );
  expect(cardAdviceCopy.en.noAdvice(advice, fmt)).toBe(
    "No card advice yet: data missing for these cards.",
  );
});

// The spend calculation is one of several "Zo is het berekend" blocks; find it by its foreign-spend sentence.
const spendCalcOf = (c: ParentNode): string =>
  qa(c, "plan-card-how")
    .map((d) => d.textContent!)
    .find((t) => t.includes("Daarvan in een andere valuta"))!;

test("stated basis says so once and does not claim months of transactions", () => {
  const stated = computeCardAdvice({
    ...base,
    spend: { ...base.spend, months: 1, windowCents: 100_000 },
    statedSpend: { annualCents: 1_200_000, foreignShare: 0 },
  });
  expect(stated.basis).toBe("stated");
  const c = mount(stated);
  expect(qa(c, "plan-card-basis-stated")).toHaveLength(1);
  expect(q(c, "plan-card-basis-stated")!.textContent).toBe(
    "Op basis van je antwoorden, niet van je transacties.",
  );
  const calc = spendCalcOf(c);
  expect(calc).toContain(
    "Je opgegeven uitgaven zonder woonlasten: €12.000 per jaar, volgens je antwoorden bij de intake (niet uit je transacties). Niet alles daarvan is met een kaart te betalen, dus dit is een bovengrens.",
  );
  expect(calc).not.toMatch(/Uitgaven die met een kaart te betalen zijn/);
  expect(calc).toContain("Daarvan in een andere valuta");
  expect(calc).not.toMatch(/volle maanden/);
  expect(cardAdviceCopy.en.basisStated).toBe("Based on your answers, not on your transactions.");
  const calcEn = cardAdviceCopy.en.spendCalc(stated, { eur: (n: number) => String(n) } as never);
  expect(calcEn).not.toMatch(/full months/);
  expect(calcEn).toContain("Your stated spending without housing:");
  expect(calcEn).toContain("Not all of it can be paid by card, so this is an upper bound.");
  expect(calcEn).not.toContain("Spending that can be paid by card");
});

test("measured basis says over how many full months, for every count", () => {
  for (const months of [3, 11]) {
    const c = mount(
      computeCardAdvice({
        ...base,
        spend: { ...base.spend, months, windowCents: months * 100_000 },
      }),
    );
    expect(qa(c, "plan-card-basis-measured")).toHaveLength(1);
    expect(q(c, "plan-card-basis-measured")!.textContent).toBe(
      `Gemeten over ${months} volle maanden aan kaartuitgaven.`,
    );
    expect(q(c, "plan-card-basis-stated")).toBeNull();
    // The line names the same months as the calculation printed beside it.
    expect(spendCalcOf(c)).toContain(`${months} volle maanden`);
    act(() => root!.unmount());
    el!.remove();
    root = null;
    el = null;
  }
  expect(cardAdviceCopy.en.basisMeasured(11)).toBe(
    "Measured over 11 full months of card spending.",
  );
});

test("accounts left out: the figure says at least, a short line counts them, no names", () => {
  const c = mount(
    computeCardAdvice({
      ...base,
      spend: { ...base.spend, months: 11, windowCents: 1_100_000, leftOutCount: 2 },
    }),
  );
  // One line: the at-least figure and the count of accounts, not two lines under the verdict.
  expect(q(c, "plan-card-basis-measured")!.textContent).toBe(
    "Ten minste gemeten over 11 volle maanden aan kaartuitgaven. 2 rekeningen niet volledig in dit bedrag.",
  );
  expect(q(c, "plan-card-basis-left-out")).toBeNull();
  expect(spendCalcOf(c)).toContain("dat is ten minste");
  expect(cardAdviceCopy.nl.basisLeftOut(1)).toBe("1 rekening niet volledig in dit bedrag.");
  expect(cardAdviceCopy.nl.basisMeasured(11, 1)).toBe(
    "Ten minste gemeten over 11 volle maanden aan kaartuitgaven.",
  );
  expect(cardAdviceCopy.en.basisMeasured(11, 1)).toBe(
    "Measured at least over 11 full months of card spending.",
  );
  expect(cardAdviceCopy.en.basisLeftOut(2)).toBe("2 accounts not fully in this amount.");
});

test("nothing left out: no at-least wording and no left-out line", () => {
  const c = mount(computeCardAdvice(base));
  expect(q(c, "plan-card-basis-left-out")).toBeNull();
  expect(q(c, "plan-card-basis-measured")!.textContent).not.toContain("Ten minste");
  expect(spendCalcOf(c)).not.toContain("ten minste");
});

test("stated basis shows no measured line", () => {
  const c = mount(
    computeCardAdvice({
      ...base,
      spend: { ...base.spend, months: 1, windowCents: 100_000 },
      statedSpend: { annualCents: 1_200_000, foreignShare: 0 },
    }),
  );
  expect(q(c, "plan-card-basis-measured")).toBeNull();
});

test("history basis shows no stated line and keeps the months wording", () => {
  const c = mount(computeCardAdvice(base));
  expect(q(c, "plan-card-basis-stated")).toBeNull();
  expect(spendCalcOf(c)).toContain("volle maanden");
});

const switchTo = (id: string, extra: Partial<CardAdviceInput> = {}): CardAdvice =>
  computeCardAdvice({
    ...base,
    catalogue: [card("cheap-card", 60), card(id, 0, { ppe: 1 })],
    heldIds: ["cheap-card"],
    cardBalances: [],
    rewards: [],
    ...extra,
  });

test("a switch that rests on points names the points part and the value per point", () => {
  const c = mount(switchTo("american-express-test-card"));
  const lines = q(c, "plan-card-verdict-lines")!.textContent!;
  // 12.000 points a year at the reference 0,3 cent.
  expect(lines).toContain("waarvan €36 aan punten, gerekend tegen 0,3 cent per punt");
});

test("a switch to an American Express card shows the acceptance sentence", () => {
  const c = mount(switchTo("american-express-test-card"));
  expect(q(c, "plan-card-verdict-lines")!.textContent).toContain(
    "American Express wordt niet overal geaccepteerd.",
  );
  // Flying Blue has no point value, so this switch rests on the fee alone.
  const fb = mount(
    switchTo("flying-blue-american-express-test-card", {
      catalogue: [card("pricey-card", 80), card("flying-blue-american-express-test-card", 0)],
      heldIds: ["pricey-card"],
    }),
  );
  expect(q(fb, "plan-card-verdict-lines")!.textContent).toContain("niet overal geaccepteerd");
});

test("a switch with no points part and no Amex card shows no extra verdict lines", () => {
  const c = mount(computeCardAdvice(base));
  expect(q(c, "plan-card-verdict")!.textContent).toContain("anbeveling: CHEAP-CARD");
  expect(q(c, "plan-card-verdict-lines")).toBeNull();
  // The held Gold's points are at the reference rate, so the scan statement stands apart.
  expect(q(c, "plan-card-points-scan")).not.toBeNull();
});

test("English verdict lines", () => {
  document.cookie = "lavega_locale=en";
  const t = q(
    mount(switchTo("american-express-test-card")),
    "plan-card-verdict-lines",
  )!.textContent!;
  expect(t).toContain("of which €36 in points, at 0.3 cent per point");
  expect(t).toContain("American Express is not accepted everywhere.");
});

test("an assumed zero cashback says it is assumed, a measured zero does not", () => {
  const assumed = {
    id: "plain-ing",
    product: "PLAIN-ING",
    issuer: "ING Bank N.V.",
    kind: "creditcard",
    fields: { accountFee: cv(0, { period: "jaar" }), fxFeePct: cv(0), pointsPerEuro: cv(0) },
  } as unknown as CatalogueEntryLike;
  const advice = computeCardAdvice({
    ...base,
    catalogue: [assumed, card("measured-card", 5)],
    heldIds: [],
    cardBalances: [],
    rewards: [],
  });
  const c = mount(advice);
  const opts = qa(c, "plan-card-option").map((o) => o.textContent!);
  const a = opts.find((t) => t.includes("PLAIN-ING"))!;
  const m = opts.find((t) => t.includes("MEASURED-CARD"))!;
  expect(a).toContain("Cashback: 0% (aangenomen: geen bron, gewone Nederlandse kaart)");
  expect(m).not.toContain("aangenomen");
  expect(m).toContain("Cashback: €12.000 maal 0%");
  expect(
    cardAdviceCopy.en.optionCalc(
      advice.options.find((o) => o.cardId === "plain-ing")!,
      advice,
      {
        eur: (v: number) => `€${v / 100}`,
        eurExact: (v: number) => `€${v / 100}`,
        plain: (v: number) => String(v),
        points: (v: number) => `${v}%`,
        count: (v: number) => String(v),
        date: (v: string) => v,
      } as never,
    ),
  ).toContain("Cashback: 0% (assumed: no source, ordinary Dutch card).");
  expect(cardAdviceCopy.nl.caveats.join(" ")).toContain("rekenen we met 0% (aangenomen)");
  expect(cardAdviceCopy.en.caveats.join(" ")).toContain("we use 0% (assumed)");
});

const unidentified = (): CardAdvice =>
  computeCardAdvice({
    ...base,
    heldIds: [],
    unidentifiedCards: [{ accountKey: "CC1", label: "Mijn mystery kaart" }],
  });

test("an unidentified connected card asks which card it is, with its label", () => {
  const c = mount(unidentified(), () => {});
  const ask = q(c, "plan-card-identify")!;
  expect(ask.textContent).toContain("Welke kaart is dit?");
  expect(ask.textContent).toContain("Mijn mystery kaart");
  expect(ask.querySelector("input[type=search]")).not.toBeNull();
});

test("the question is in English when the locale is English", () => {
  document.cookie = "lavega_locale=en";
  const c = mount(unidentified(), () => {});
  expect(q(c, "plan-card-identify")!.textContent).toContain("Which card is this?");
});

test("picking a card calls the account writer with the account key and the card id", () => {
  const calls: [string, string][] = [];
  const c = mount(unidentified(), (key, id) => void calls.push([key, id]));
  const input = q(c, "plan-card-identify")!.querySelector<HTMLInputElement>("input[type=search]")!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, "ING creditcard");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const box = [...c.querySelectorAll<HTMLElement>('[role="checkbox"]')].find(
    (b) => b.textContent === "ING creditcard",
  )!;
  act(() => box.click());
  expect(calls).toEqual([["CC1", "ing-creditcard"]]);
});

test("#369-2: the other-card tile stores the answer other on the account", () => {
  const calls: [string, string][] = [];
  const c = mount(unidentified(), (key, id) => void calls.push([key, id]));
  const input = q(c, "plan-card-identify")!.querySelector<HTMLInputElement>("input[type=search]")!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, "zzzz");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const box = [...c.querySelectorAll<HTMLElement>('[role="checkbox"]')].find(
    (b) => b.textContent === "Een andere kaart",
  )!;
  act(() => box.click());
  expect(calls).toEqual([["CC1", "other"]]);
});

test("#369-2: there is an answer that the account is not a credit card", () => {
  const calls: [string, string][] = [];
  const c = mount(unidentified(), (key, id) => void calls.push([key, id]));
  const btn = [...q(c, "plan-card-identify")!.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent === "Dit is geen creditcard",
  )!;
  act(() => btn.click());
  expect(calls).toEqual([["CC1", "not-credit"]]);
});

test("no question without a writer, and none for a stated other card", () => {
  expect(q(mount(unidentified()), "plan-card-identify")).toBeNull();
  act(() => root!.unmount());
  el!.remove();
  const other = computeCardAdvice({ ...base, heldIds: [], hasOtherCard: true });
  expect(
    q(
      mount(other, () => {}),
      "plan-card-identify",
    ),
  ).toBeNull();
});

const fmtStub = { eur: (v: number) => String(v), plain: String, count: String } as never;
const verdictWith = (n: number, locale: "nl" | "en") =>
  cardAdviceCopy[locale].verdict(
    computeCardAdvice({
      ...base,
      heldIds: [],
      unidentifiedCards: Array.from({ length: n }, (_, i) => ({
        accountKey: `CC${i}`,
        label: `Kaart ${i}`,
      })),
    }),
    fmtStub,
  );

test("unknown-baseline verdict: singular noun takes a singular verb, plural takes plural", () => {
  expect(verdictWith(1, "nl")).toMatch(/^Je huidige kaart is niet te vergelijken: /);
  expect(verdictWith(2, "nl")).toMatch(/^Je huidige kaarten zijn niet te vergelijken: /);
  expect(verdictWith(1, "en")).toMatch(/^Your current card cannot be compared: /);
  expect(verdictWith(2, "en")).toMatch(/^Your current cards cannot be compared: /);
});

// The package question, over the real catalogue and synthetic users (no real account data).
const pkgAdvice = (heldIds: string[], statedPackageIds: string[] = []) =>
  computeCardAdvice({
    ...base,
    catalogue: REAL,
    spend: { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 },
    heldIds,
    statedPackageIds,
  });

test("a package price is in the figures and nothing shows the package: one flag opens the question, and ticking a plan stores it", async () => {
  const saved: string[][] = [];
  const c = mount(pkgAdvice(["bunq-creditcard"]), undefined, {
    picked: [],
    onSave: async (ids) => {
      saved.push(ids);
    },
  });
  const flag = q(c, "plan-card-flag-package");
  expect(flag).not.toBeNull();
  expect(q(c, "plan-card-package-picker")).toBeNull();
  act(() => flag!.click());
  expect(q(c, "plan-card-package-picker")).not.toBeNull();
  const core = q(c, "plan-card-package-bunq-core") as HTMLInputElement;
  await act(async () => core.click());
  expect(saved).toEqual([["bunq-core"]]);
});

// One package card alone (bunq), so the flag's presence depends only on the plan answer.
const bunqOnly = (heldIds: string[], statedPackageIds: string[] = []) =>
  computeCardAdvice({
    ...base,
    catalogue: REAL.filter((e) =>
      ["bunq-creditcard", "bunq-core", "bunq-pro", "bunq-elite"].includes(e.id),
    ),
    spend: { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 },
    heldIds,
    statedPackageIds,
  });

test("the flag is there while the plan is not known, and gone once it is stated or linked", () => {
  const handlers = { picked: [] as string[], onSave: async () => {} };
  expect(q(mount(bunqOnly([])), "plan-card-flag-package")).toBeNull(); // no handler: no flag
  const none = mount(bunqOnly([]), undefined, handlers);
  expect(q(none, "plan-card-flag-package")).not.toBeNull();
  act(() => root!.unmount());
  const stated = mount(bunqOnly([], ["bunq-core"]), undefined, {
    ...handlers,
    picked: ["bunq-core"],
  });
  expect(q(stated, "plan-card-flag-package")).toBeNull();
  act(() => root!.unmount());
  const linked = mount(bunqOnly(["bunq-pro"]), undefined, handlers);
  expect(q(linked, "plan-card-flag-package")).toBeNull();
});

test("no flag without a save handler (a read-only screen) and none when no card carries a package", () => {
  const c = mount(pkgAdvice(["bunq-creditcard"]));
  expect(q(c, "plan-card-flag-package")).toBeNull();
  const plain = computeCardAdvice({ ...base });
  const c2 = mount(plain, undefined, { picked: [], onSave: async () => {} });
  expect(q(c2, "plan-card-flag-package")).toBeNull();
});

test("English: the flag reads in English", () => {
  document.cookie = "lavega_locale=en";
  const c = mount(pkgAdvice(["bunq-creditcard"]), undefined, {
    picked: [],
    onSave: async () => {},
  });
  expect(q(c, "plan-card-flag-package")?.textContent).toBe(
    cardAdviceCopy.en.packagePicker.flag.label,
  );
});
