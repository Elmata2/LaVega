// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  computeCardAdvice,
  deriveCardRoles,
  emptyPlanPreferences,
  type CardAdvice,
  type CardAdviceInput,
  type CatalogueEntryLike,
} from "@lavega/core";
import catalogueFile from "../../../../../docs/catalog/catalog.json";
import CardAdviceBlock, { CardVerdictBlock, REDEMPTION_ID, verdictAction } from "./CardAdvice";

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

const MR = "american express membership rewards";
type Props = Parameters<typeof CardVerdictBlock>[0];
const mount = (advice: CardAdvice, extra: Partial<Props> = {}): HTMLElement => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <>
        <CardVerdictBlock advice={advice} {...extra} />
        <CardAdviceBlock advice={advice} {...extra} />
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
const card = (id: string, fee: number, ppe = 0): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: cv(fee, { period: "jaar" }),
      fxFeePct: cv(0),
      pointsPerEuro: cv(ppe),
      cashbackPct: cv(0),
    },
  }) as CatalogueEntryLike;

// EUR 12.000 a year; no foreign spending.
const base: CardAdviceInput = {
  spend: { windowCents: 1_200_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [],
  heldIds: ["held-card"],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: null,
  asOf: "2026-12-07",
};
const advise = (catalogue: CatalogueEntryLike[], extra: Partial<CardAdviceInput> = {}) =>
  computeCardAdvice({ ...base, catalogue, ...extra });

const SWITCH = () => advise([card("held-card", 100), card("cash-card", 0)]);
// 24.000 points a year at the issuer's 0,3 cent: EUR 72, and nothing else.
const REF_ONLY = () => advise([card("held-card", 0), card("american-express-test-card", 0, 2)]);
const SMALL = () => advise([card("held-card", 100), card("cash-card", 70)]);

test("a switch worth making: the card and the yearly gain over the own card, one sentence (NL, EN)", () => {
  expect(q(mount(SWITCH()), "plan-card-verdict")!.textContent).toBe(
    "Stap over op CASH-CARD: ongeveer €100 per jaar meer dan HELD-CARD.",
  );
  document.body.innerHTML = "";
  document.cookie = "lavega_locale=en";
  expect(q(mount(SWITCH()), "plan-card-verdict")!.textContent).toBe(
    "Switch to CASH-CARD: about €100 a year more than HELD-CARD.",
  );
});

test("a gain on reference points alone: good enough, the card as one option line, never as advice (NL, EN)", () => {
  const c = mount(REF_ONLY());
  expect(q(c, "plan-card-verdict")!.textContent).toBe("Je kaarten zijn goed genoeg.");
  expect(q(c, "plan-card-verdict-option")!.textContent).toBe(
    "AMERICAN-EXPRESS-TEST-CARD zou ongeveer €72 per jaar meer opleveren; dat hangt af van wat een punt je waard is.",
  );
  expect(c.textContent).not.toContain("Stap over");
  document.body.innerHTML = "";
  document.cookie = "lavega_locale=en";
  const e = mount(REF_ONLY());
  expect(q(e, "plan-card-verdict")!.textContent).toBe("Your cards are good enough.");
  expect(q(e, "plan-card-verdict-option")!.textContent).toBe(
    "AMERICAN-EXPRESS-TEST-CARD would earn about €72 a year more; that depends on what a point is worth to you.",
  );
});

test("a gain under EUR 50 in costs: good enough, the card as one line that says it is too little", () => {
  const c = mount(SMALL());
  expect(q(c, "plan-card-verdict")!.textContent).toBe("Je kaarten zijn goed genoeg.");
  expect(q(c, "plan-card-verdict-option")!.textContent).toBe(
    "CASH-CARD zou €30 per jaar meer opleveren. Dat is te weinig om over te stappen.",
  );
});

test("the own card is the best: good enough, and no option line", () => {
  const c = mount(advise([card("held-card", 0), card("pricey-card", 90)]));
  expect(q(c, "plan-card-verdict")!.textContent).toBe("Je kaarten zijn goed genoeg.");
  expect(q(c, "plan-card-verdict-option")).toBeNull();
});

test("the other states keep what the engine says, in the same block (no card, unknown card, too little data)", () => {
  const none = mount(advise([card("pricey-card", 90)], { heldIds: [] }));
  expect(q(none, "plan-card-verdict")!.textContent).toContain("Zonder creditcard betaal je niets");
  expect(q(none, "plan-card-verdictblock")!.contains(q(none, "plan-card-verdict"))).toBe(true);
  document.body.innerHTML = "";
  const unknown = mount(advise([card("cash-card", 0)], { heldIds: [], hasOtherCard: true }));
  expect(q(unknown, "plan-card-verdict")!.textContent).toContain("niet te vergelijken");
  document.body.innerHTML = "";
  const short = mount(advise([card("cash-card", 0)], { spend: { ...base.spend, months: 2 } }));
  expect(q(short, "plan-card-verdict")!.textContent).toContain("minder dan 3 volle maanden");
  expect(q(short, "plan-card-verdictblock")!.contains(q(short, "plan-card-verdict"))).toBe(true);
});

test("with a comparison list, no empty 'Aanbeveling' heading above it: the verdict block is the recommendation", () => {
  const c = mount(SMALL());
  expect(q(c, "plan-card-advice")!.textContent).not.toContain("Aanbeveling voor je kaarten");
});

test("the verdict is the first element of the block and appears once on the page", () => {
  const c = mount(SWITCH());
  expect(qa(c, "plan-card-verdict")).toHaveLength(1);
  expect(q(c, "plan-card-verdictblock")!.firstElementChild).toBe(q(c, "plan-card-verdict"));
  expect(q(c, "plan-card-advice")!.contains(q(c, "plan-card-verdict"))).toBe(false);
});

test("the basis is one small line under the sentence: measured, at least (with the accounts left out) and stated", () => {
  const c = mount(SWITCH());
  expect(qa(c, "plan-card-basis-measured")).toHaveLength(1);
  expect(q(c, "plan-card-basis-measured")!.textContent).toBe(
    "Gemeten over 12 volle maanden aan kaartuitgaven.",
  );
  expect(q(c, "plan-card-verdict")!.nextElementSibling).toBe(q(c, "plan-card-basis-measured"));
  document.body.innerHTML = "";
  const left = mount(
    advise([card("held-card", 100), card("cash-card", 0)], {
      spend: { ...base.spend, months: 11, windowCents: 1_100_000, leftOutCount: 2 },
    }),
  );
  expect(qa(left, "plan-card-basis-measured")).toHaveLength(1);
  expect(q(left, "plan-card-basis-measured")!.textContent).toBe(
    "Ten minste gemeten over 11 volle maanden aan kaartuitgaven. 2 rekeningen niet volledig in dit bedrag.",
  );
  expect(q(left, "plan-card-basis-left-out")).toBeNull();
  document.body.innerHTML = "";
  const stated = mount(
    advise([card("held-card", 100), card("cash-card", 0)], {
      spend: { ...base.spend, months: 2 },
      statedSpend: { annualCents: 1_200_000, foreignShare: 0 },
    }),
  );
  expect(qa(stated, "plan-card-basis-stated")).toHaveLength(1);
  expect(q(stated, "plan-card-basis-stated")!.textContent).toBe(
    "Op basis van je antwoorden, niet van je transacties.",
  );
  expect(q(stated, "plan-card-basis-measured")).toBeNull();
});

test("a verdict that rests on a reference point value has one action: enter what a point is worth, scrolling to the form", () => {
  const advice = REF_ONLY();
  const target = document.createElement("div");
  target.id = REDEMPTION_ID;
  const scroll = vi.fn();
  target.scrollIntoView = scroll;
  document.body.append(target);
  const c = mount(advice, { redemptionPrograms: [MR] });
  const flag = q(q(c, "plan-card-verdictblock")!, "plan-card-flag-point-value")!;
  expect(flag.textContent).toBe("Vul in wat een punt je waard is");
  act(() => flag.click());
  expect(scroll).toHaveBeenCalledTimes(1);
  target.remove();
  document.body.innerHTML = "";
  document.cookie = "lavega_locale=en";
  const e = mount(advice, { redemptionPrograms: [MR] });
  expect(q(e, "plan-card-flag-point-value")!.textContent).toBe(
    "Enter what a point is worth to you",
  );
});

test("no form to go to (no points balance), or no reference value in the verdict: no point-value action", () => {
  expect(q(mount(REF_ONLY()), "plan-card-flag-point-value")).toBeNull();
  document.body.innerHTML = "";
  // A plain cost switch: the form is there, but the verdict does not rest on a point value.
  expect(q(mount(SWITCH(), { redemptionPrograms: [MR] }), "plan-card-flag-point-value")).toBeNull();
});

test("one action only: an unknown card asks which card it is, and nothing else", () => {
  const advice = advise([card("cash-card", 0), card("american-express-test-card", 0, 2)], {
    heldIds: [],
    unidentifiedCards: [{ accountKey: "acct-1", label: "Mijn kaart" }],
  });
  const onIdentify = vi.fn();
  expect(verdictAction(advice, { onIdentify, redemptionPrograms: [MR] }, "nl")).toBe(
    "identify-card",
  );
  const c = mount(advice, { onIdentify, redemptionPrograms: [MR] });
  expect(q(q(c, "plan-card-verdictblock")!, "plan-card-identify")).not.toBeNull();
  expect(qa(c, "plan-card-identify")).toHaveLength(1);
  expect(q(c, "plan-card-flag-point-value")).toBeNull();
});

// The package question needs the real catalogue: which rows carry a package price is its data.
const REAL = (catalogueFile as unknown as { entries: CatalogueEntryLike[] }).entries;
const real = (heldIds: string[], euro: number, foreign: number) =>
  computeCardAdvice({
    ...base,
    catalogue: REAL,
    heldIds,
    spend: {
      windowCents: euro * 100,
      months: 12,
      foreignCents: Math.round(euro * 100 * foreign),
      excludedForeignCount: 0,
    },
  });

test("the package question is the action when a package price is in a figure, and is asked once", () => {
  const advice = real(["bunq-creditcard"], 6_000, 0.1);
  const packages = { picked: [], onSave: vi.fn(async () => {}) };
  expect(verdictAction(advice, { packages }, "nl")).toBe("pick-package");
  const c = mount(advice, { packages });
  expect(qa(c, "plan-card-package")).toHaveLength(1);
  expect(q(c, "plan-card-verdictblock")!.contains(q(c, "plan-card-package"))).toBe(true);
});

test("with another action first, the package question stays under the comparison heading, asked once", () => {
  // EUR 26.000: Blue 13.000 points x 0,3 cent = 3.900 - 3.600 = 300, 5.088 ahead of bunq's
  // -4.788 (the plan price), of which only 1.188 in costs.
  const advice = real(["bunq-creditcard"], 26_000, 0);
  expect(advice.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
  const packages = { picked: [], onSave: vi.fn(async () => {}) };
  expect(verdictAction(advice, { packages, redemptionPrograms: [MR] }, "nl")).toBe(
    "enter-point-value",
  );
  const c = mount(advice, { packages, redemptionPrograms: [MR] });
  expect(qa(c, "plan-card-package")).toHaveLength(1);
  expect(q(c, "plan-card-advice")!.contains(q(c, "plan-card-package"))).toBe(true);
});

test("nothing that sat under the old sentence is lost: it follows the comparison heading", () => {
  const advice = advise([card("held-card", 100), card("american-express-test-card", 0, 1)]);
  expect(advice.verdict.kind).toBe("switch");
  const c = mount(advice);
  const heading = [...c.querySelectorAll("h5")].find(
    (h) => h.textContent === "Kaarten naast elkaar, bij jouw uitgaven",
  )!;
  const after = (id: string) =>
    !!(heading.compareDocumentPosition(q(c, id)!) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(after("plan-card-verdict-lines")).toBe(true);
  expect(q(c, "plan-card-verdict-lines")!.textContent).toContain("waarvan €36 aan punten");
  expect(q(c, "plan-card-verdict-lines")!.textContent).toContain("niet overal geaccepteerd");
  expect(q(q(c, "plan-card-verdict-lines")!, "plan-card-flag-reference")).not.toBeNull();
  expect(after("plan-card-ranking")).toBe(true);
});

test("a figure that rests on a reference value carries the Referentiewaarde flag in the block, beside the sentence", () => {
  const advice = advise([card("held-card", 100), card("american-express-test-card", 0, 1)]);
  const flag = q(q(mount(advice), "plan-card-verdictblock")!, "plan-card-flag-reference")!;
  expect(flag.textContent).toBe("Referentiewaarde");
});

test("carried card debt: the interest block and its caveat stay in the top block", () => {
  const advice = advise([card("held-card", 100), card("cash-card", 0)], {
    heldIds: ["held-card"],
    cardBalances: [{ cardId: "held-card", balanceCents: 300_000, paysInFull: false, ratePct: 15 }],
    cardRepayment: "rarely",
  });
  expect(advice.ignoresInterest).toBe(true);
  const block = q(mount(advice), "plan-card-verdictblock")!;
  expect(q(block, "plan-card-interest")).not.toBeNull();
  expect(q(block, "plan-card-interest-ignored")).not.toBeNull();
  expect(
    q(block, "plan-card-interest")!.compareDocumentPosition(q(block, "plan-card-verdict")!) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("carried card debt with nothing better: no flat 'good enough' above the interest line", () => {
  const advice = advise([card("held-card", 100), card("cash-card", 70)], {
    cardBalances: [{ cardId: "held-card", balanceCents: 300_000, paysInFull: false, ratePct: 15 }],
    cardRepayment: "rarely",
  });
  expect(advice.ignoresInterest).toBe(true);
  expect(advice.verdict.kind).toBe("keep");
  const text = q(mount(advice), "plan-card-verdict")!.textContent;
  expect(text).not.toBe("Je kaarten zijn goed genoeg.");
  expect(text).not.toBe("");
});

test("a held card with points nobody values: no flat 'good enough'", () => {
  const advice = advise(
    [card("held-card", 0), card("held-points", 0, 1), card("american-express-test-card", 0, 2)],
    { heldIds: ["held-card", "held-points"] },
  );
  expect(advice.verdict.kind).toBe("keep");
  expect(advice.heldUnvalued).toEqual(["held-points"]);
  const text = q(mount(advice), "plan-card-verdict")!.textContent;
  expect(text).not.toBe("Je kaarten zijn goed genoeg.");
  expect(text).not.toBe("");
});

const rolesFor = (a: CardAdvice) =>
  deriveCardRoles({
    advice: a,
    foreign: { kind: "unknown", reason: "main-rate" },
    cardInUseId: "held-card",
    switchTargetFxConditional: false,
  });

test("the pay caveat is a button that scrolls to the redemption form and focuses its first field", () => {
  const form = document.createElement("div");
  form.id = REDEMPTION_ID;
  const select = document.createElement("select");
  form.append(select);
  const scroll = vi.fn();
  form.scrollIntoView = scroll;
  document.body.append(form);
  const a = REF_ONLY();
  const c = mount(a, { roles: rolesFor(a), redemptionPrograms: [MR] });
  const caveat = q(c, "plan-card-role-pay-caveat")!;
  expect(caveat.tagName).toBe("BUTTON");
  expect(caveat.getAttribute("aria-expanded")).toBeNull();
  act(() => caveat.click());
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(select);
  form.remove();
});

test("without a redemption form the pay caveat keeps its sentence flag and has no fix", () => {
  const a = REF_ONLY();
  const c = mount(a, { roles: rolesFor(a) });
  expect(q(c, "plan-card-role-pay-caveat")!.getAttribute("aria-expanded")).toBe("false");
});

test("reference, no-cash and business are neutral disclosures: no warn style, no icon, click opens the sentence", () => {
  const a = advise([card("american-express-business-gold-card", 0, 2), card("cheap-card", 0)], {
    heldIds: ["american-express-business-gold-card"],
  });
  const c = mount(a);
  const row = qa(c, "plan-card-option")[0]!;
  for (const id of ["plan-card-flag-reference", "plan-card-flag-business"]) {
    const n = q(row, id)!;
    expect(n.tagName).toBe("BUTTON");
    expect(n.querySelector("svg")).toBeNull();
    expect(n.className).not.toContain("warn");
    expect(n.getAttribute("aria-expanded")).toBe("false");
    expect(q(row, `${id}-detail`)).toBeNull();
    act(() => n.click());
    expect(n.getAttribute("aria-expanded")).toBe("true");
    const detail = q(row, `${id}-detail`)!;
    expect(detail.textContent!.length).toBeGreaterThan(n.textContent!.length);
    expect(detail.className).toContain("text-muted");
    act(() => n.click());
    expect(n.getAttribute("aria-expanded")).toBe("false");
  }
  expect(q(row, "plan-card-flag-reference")!.textContent).toBe("Referentiewaarde");
  expect(q(row, "plan-card-flag-business")!.textContent).toBe("Zakelijke kaart");
});

test("hideReference drops the reference note from the comparison list, keeping the other rows", () => {
  const a = advise([card("american-express-test-card", 0, 2), card("cheap-card", 0)], {
    heldIds: ["american-express-test-card"],
  });
  const withNote = mount(a);
  expect(qa(withNote, "plan-card-flag-reference").length).toBeGreaterThan(0);
  act(() => root!.unmount());
  el!.remove();
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<CardAdviceBlock advice={a} hideReference />));
  expect(qa(el, "plan-card-flag-reference")).toHaveLength(0);
  expect(qa(el, "plan-card-option").length).toBeGreaterThan(1);
});
