// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import {
  computeCardAdvice,
  deriveCardRoles,
  emptyPlanPreferences,
  type CardAdvice,
  type CardAdviceInput,
  type CardRoles,
  type CatalogueEntryLike,
  type ForeignState,
} from "@lavega/core";
import { CardVerdictBlock } from "./CardAdvice";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* Synthetic catalogue and spend only. */
let root: Root | null = null;
let el: HTMLElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});
const cv = (value: number) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
});
const card = (id: string, fee: number): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: { ...cv(fee), period: "jaar" },
      fxFeePct: cv(0),
      pointsPerEuro: cv(0),
      cashbackPct: cv(0),
    },
  }) as CatalogueEntryLike;
const advise = (heldFee: number, over: Partial<CardAdviceInput> = {}): CardAdvice =>
  computeCardAdvice({
    spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
    catalogue: [card("held", heldFee), card("best", 0)],
    heldIds: ["held"],
    hasOtherCard: false,
    cardBalances: [],
    cardRepayment: null,
    rewards: [],
    preferences: emptyPlanPreferences(),
    rates: [],
    buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
    asOf: "2026-10-27",
    ...over,
  });
const NOFOREIGN: ForeignState = { kind: "unknown", reason: "main-rate" };
const withForeign = (a: CardAdvice, annual = 300_000, excluded = 0): CardAdvice => ({
  ...a,
  spend: { ...a.spend, annualForeignCents: annual, excludedForeignCount: excluded },
});
const rolesOf = (
  a: CardAdvice,
  foreign: ForeignState = NOFOREIGN,
  cardInUseId: string | null = "held",
): CardRoles =>
  deriveCardRoles({ advice: a, foreign, cardInUseId, switchTargetFxConditional: false });
const advice = (
  name: string,
  pct: number,
  conditional = false,
  saving: number | null = null,
): ForeignState => ({
  kind: "advice",
  value: {
    cheapest: { name, pct, conditional },
    main: { name: "ICS", pct: 2, conditional: false },
    unknownCount: 0,
    statedCount: 0,
    blocker: null,
    saving: saving === null ? null : { annualCents: saving },
    spendOnDearer: false,
    mainAmongMeasured: false,
  },
});

const mount = (a: CardAdvice, roles: CardRoles | undefined, locale: "nl" | "en" = "nl") => {
  document.cookie = `lavega_locale=${locale}`;
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<CardVerdictBlock advice={a} {...(roles ? { roles } : {})} />));
  return el;
};
const t = (c: ParentNode, id: string) =>
  c.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.textContent ?? null;
const has = (c: ParentNode, id: string) => c.querySelector(`[data-testid="${id}"]`) !== null;

test("a keep names the card to pay with, NL and EN", () => {
  const a = advise(49);
  expect(t(mount(a, rolesOf(a, NOFOREIGN, "best")), "plan-card-role-pay")).toBe("Betaal met HELD");
  act(() => root!.unmount());
  el!.remove();
  expect(t(mount(a, rolesOf(a, NOFOREIGN, "best"), "en"), "plan-card-role-pay")).toBe(
    "Pay with HELD",
  );
});

test("a keep says 'keep paying' only when the baseline is the card in use; false and null say 'pay with'", () => {
  const a = advise(49);
  expect(t(mount(a, rolesOf(a, NOFOREIGN, "held")), "plan-card-role-pay")).toBe(
    "Blijf betalen met HELD",
  );
  act(() => root!.unmount());
  el!.remove();
  expect(t(mount(a, rolesOf(a, NOFOREIGN, "held"), "en"), "plan-card-role-pay")).toBe(
    "Keep paying with HELD",
  );
  for (const inUse of ["best", null]) {
    act(() => root!.unmount());
    el!.remove();
    expect(t(mount(a, rolesOf(a, NOFOREIGN, inUse)), "plan-card-role-pay")).toBe("Betaal met HELD");
  }
});

test("a keep resting on a point's value names the card and carries the point-value flag, NL and EN", () => {
  const a: CardAdvice = {
    ...advise(49),
    verdict: { kind: "keep", gainCents: 6000, referenceOnly: true },
  };
  const c = mount(a, rolesOf(a));
  expect(t(c, "plan-card-role-pay")).toContain("Blijf betalen met HELD");
  expect(t(c, "plan-card-role-pay-caveat")).toContain("kan veranderen met je puntwaarde");
  expect(has(c, "plan-card-role-pay-flag")).toBe(false);
  act(() => root!.unmount());
  el!.remove();
  const en = mount(a, rolesOf(a), "en");
  expect(t(en, "plan-card-role-pay")).toContain("Keep paying with HELD");
  expect(t(en, "plan-card-role-pay-caveat")).toContain("may change with your point value");
});

test("a plain keep and a switch carry no point-value flag", () => {
  for (const a of [advise(49), advise(50)]) {
    expect(has(mount(a, rolesOf(a)), "plan-card-role-pay-caveat")).toBe(false);
    act(() => root!.unmount());
    el!.remove();
  }
});

test("a switch names the new card as the one to pay with, and keeps the gain sentence as detail", () => {
  const a = advise(50);
  const c = mount(a, rolesOf(a));
  expect(t(c, "plan-card-role-pay")).toBe("Betaal met BEST");
  expect(t(c, "plan-card-verdict")).toContain("Stap over op BEST");
});

test("below EUR 50 the line names the held card, not the better one", () => {
  const a = advise(49);
  expect(a.verdict.kind).toBe("keep");
  expect(t(mount(a, rolesOf(a, NOFOREIGN, "best")), "plan-card-role-pay")).toBe("Betaal met HELD");
});

test("a keep with a caveat shows its own flag, not a card name", () => {
  const a = advise(49, { cardRepayment: "rarely" });
  const c = mount(a, rolesOf(a));
  expect(has(c, "plan-card-role-pay")).toBe(false);
  expect(t(c, "plan-card-role-pay-flag")).toContain("Kaartrente");
});

test("no role and no roles prop: no role lines", () => {
  const a = advise(49);
  const c = mount(a, undefined);
  expect(has(c, "plan-card-roles")).toBe(false);
  act(() => root!.unmount());
  el!.remove();
  const none = mount(
    { ...a, verdict: { kind: "no-card-worth-it" } },
    rolesOf({ ...a, verdict: { kind: "no-card-worth-it" } }),
  );
  expect(has(none, "plan-card-roles")).toBe(false);
});

test("abroad: the cheapest known rate, with the NL decimal comma and the EN point", () => {
  const a = withForeign(advise(49));
  expect(t(mount(a, rolesOf(a, advice("ING", 1.4))), "plan-card-role-abroad")).toBe(
    "Betaal in het buitenland met ING, 1,4%",
  );
  act(() => root!.unmount());
  el!.remove();
  expect(t(mount(a, rolesOf(a, advice("ING", 1.4)), "en"), "plan-card-role-abroad")).toBe(
    "Pay abroad with ING, 1.4%",
  );
});

test("abroad: the yearly saving is one clause on the same line, NL and EN; no saving, no clause", () => {
  const a = withForeign(advise(49));
  const nl = mount(a, rolesOf(a, advice("ING", 0.5, false, 3000)));
  expect(t(nl, "plan-card-role-abroad")).toBe(
    "Betaal in het buitenland met ING, 0,5%, ~€30 per jaar minder",
  );
  act(() => root!.unmount());
  el!.remove();
  expect(
    t(mount(a, rolesOf(a, advice("ING", 0.5, false, 3000)), "en"), "plan-card-role-abroad"),
  ).toBe("Pay abroad with ING, 0.5%, ~€30 a year less");
  act(() => root!.unmount());
  el!.remove();
  expect(t(mount(a, rolesOf(a, advice("ING", 0.5))), "plan-card-role-abroad")).not.toContain(
    "minder",
  );
});

test("abroad: one foreign line, never a second one that can name another card", () => {
  const a = withForeign(advise(49));
  const c = mount(a, rolesOf(a, advice("ING", 0.5, false, 3000)));
  expect(c.textContent!.match(/buitenland/gi)).toHaveLength(1);
  expect(has(c, "plan-held-foreign")).toBe(false);
});

test("abroad: no foreign spend, no line and no flag", () => {
  const a = advise(49);
  const c = mount(a, rolesOf(a, advice("ING", 1.4)));
  expect(has(c, "plan-card-role-abroad")).toBe(false);
  expect(has(c, "plan-card-role-abroad-flag")).toBe(false);
});

test("abroad: a surcharge with a limit carries its condition flag", () => {
  const a = withForeign(advise(49));
  const c = mount(a, rolesOf(a, advice("ING", 0, true)));
  expect(has(c, "plan-card-role-abroad")).toBe(true);
  expect(t(c, "plan-card-role-abroad-condition")).toContain("voorwaarden ING");
});

test("abroad: an unknown surcharge and uncounted foreign lines are flags, never a name", () => {
  const a = withForeign(advise(49));
  const unknown = mount(a, rolesOf(a, { kind: "unknown", reason: "main-rate" }));
  expect(has(unknown, "plan-card-role-abroad")).toBe(false);
  expect(t(unknown, "plan-card-role-abroad-flag")).toContain("Opslag");
  act(() => root!.unmount());
  el!.remove();
  act(() => root!.unmount());
  el!.remove();
  // No main card named: its own flag, not "surcharge unknown" (every surcharge may be known).
  const nm = mount(a, rolesOf(a, { kind: "unknown", reason: "no-main" }));
  expect(t(nm, "plan-card-role-abroad-flag")).toContain("Hoofdkaart");
  expect(t(nm, "plan-card-role-abroad-flag")).not.toContain("Opslag");
  act(() => root!.unmount());
  el!.remove();
  const b = withForeign(advise(49), 0, 12);
  const uncounted = mount(b, rolesOf(b, advice("ING", 1.4)));
  expect(has(uncounted, "plan-card-role-abroad")).toBe(false);
  expect(t(uncounted, "plan-card-role-abroad-flag")).toContain("niet meegeteld");
});

test("abroad: a disputed card is named in the flag label", () => {
  const a = withForeign(advise(49));
  const c = mount(
    a,
    rolesOf(a, {
      kind: "unknown",
      reason: "disputed",
      card: { name: "Revolut Metal", pct: 2, factPct: 0.5, unnamed: false },
    }),
  );
  expect(t(c, "plan-card-role-abroad-flag")).toContain("Opslag buitenland onbekend: Revolut Metal");
});

const CARDS = [
  { key: "ING", name: "ING Creditcard" },
  { key: "AMEX", name: "Amex Gold" },
];
const mountMain = (
  roles: CardRoles,
  mainCard: NonNullable<Parameters<typeof CardVerdictBlock>[0]["mainCard"]>,
  locale: "nl" | "en" = "nl",
) => {
  document.cookie = `lavega_locale=${locale}`;
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  const a = withForeign(advise(49));
  act(() => root!.render(<CardVerdictBlock advice={a} roles={roles} mainCard={mainCard} />));
  return el;
};
const click = (c: ParentNode, id: string) =>
  act(() => c.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());

test("main card: the no-main-card flag opens a picker; choosing a card saves its key", () => {
  const a = withForeign(advise(49));
  const saved: string[] = [];
  const c = mountMain(rolesOf(a, { kind: "unknown", reason: "no-main" }), {
    cards: CARDS,
    chosenKey: null,
    onChoose: async (key) => {
      saved.push(key);
    },
  });
  expect(has(c, "plan-card-main-picker")).toBe(false);
  expect(has(c, "plan-card-main-line")).toBe(false);
  click(c, "plan-card-role-abroad-flag");
  expect(t(c, "plan-card-main-option-ING")).toBe("ING Creditcard");
  expect(t(c, "plan-card-main-option-AMEX")).toBe("Amex Gold");
  click(c, "plan-card-main-option-AMEX");
  expect(saved).toEqual(["AMEX"]);
});

test("main card: a chosen card shows a quiet line with a change link, NL and EN", () => {
  const a = withForeign(advise(49));
  const roles = rolesOf(a, advice("Broker", 0.5));
  const mainCard = { cards: CARDS, chosenKey: "ING", onChoose: async () => {} };
  const nl = mountMain(roles, mainCard);
  expect(t(nl, "plan-card-main-line")).toBe("Hoofdkaart: ING Creditcard · wijzig");
  click(nl, "plan-card-main-change");
  expect(has(nl, "plan-card-main-picker")).toBe(true);
  act(() => root!.unmount());
  el!.remove();
  expect(t(mountMain(roles, mainCard, "en"), "plan-card-main-line")).toBe(
    "Main card: ING Creditcard · change",
  );
});

test("main card: a failed save keeps the picker open and says so", async () => {
  const a = withForeign(advise(49));
  const c = mountMain(rolesOf(a, { kind: "unknown", reason: "no-main" }), {
    cards: CARDS,
    chosenKey: null,
    onChoose: () => Promise.reject(new Error("not stored")),
  });
  click(c, "plan-card-role-abroad-flag");
  await act(async () => {
    c.querySelector<HTMLElement>('[data-testid="plan-card-main-option-ING"]')!.click();
  });
  expect(has(c, "plan-card-main-picker")).toBe(true);
  expect(t(c, "plan-card-main-error")).toBe("Niet opgeslagen. Probeer het opnieuw.");
});
