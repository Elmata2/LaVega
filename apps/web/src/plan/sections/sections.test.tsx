// @vitest-environment jsdom
import { act, useEffect, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  SECTION_IDS,
  accountFees,
  computeCardAdvice,
  computePlan,
  deriveCardRoles,
  emptyPlanPreferences,
  findAdviceLanguage,
  goalAnchorEventOf,
  goalAnchorsOf,
  mergeEvents,
  planEventOf,
  AdvisorProfile,
  type Account,
  type AdvisorProfileStore,
  type RewardsBalance,
  type CardCriteriaRow,
  type BufferFigures,
  type CardsFigures,
  type DebtFigures,
  type EntityProfile,
  type HeldForeign,
  type MonthFigures,
  type PlanDiff,
  type SpendingFigures,
  type PlanEvent,
  type PlanPreferences,
  type PlanResult,
  type SectionResult,
  type Tx,
  type VaultEvent,
} from "@lavega/core";
import Plan from "../../views/Plan";
import { planShellCopy } from "../../copy/plan";
import { cardsCopy, planFmt } from "../../copy/plan/index.js";
import { CATALOGUE_ENTRIES } from "../../catalogue-rates";
import { yearlyFee } from "../statedCards";
import { buildHeldCards } from "../heldCards";
import ChangeLog from "../ChangeLog";
import { richAccounts, richPlanInput, richStore } from "../richInput";
import type { UsePlan } from "../usePlan";
import BufferSection from "./BufferSection";
import CardsSection from "./CardsSection";
import DebtsSection from "./DebtsSection";
import MonthSection from "./MonthSection";
import SpendingSection from "./SpendingSection";
import type { PlanCtx } from "./types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AS_OF = "2026-10-24";
let root: Root | null = null;
let container: HTMLElement | null = null;
const setLocale = (l: "nl" | "en") => {
  document.cookie = `lavega_locale=${l}`;
};
beforeEach(() => {
  localStorage.clear();
  setLocale("en");
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

function mount(node: React.ReactNode): HTMLElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
  return container;
}
const unmount = () => {
  act(() => root!.unmount());
  container!.remove();
  root = null;
};

const q = (c: ParentNode, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const qa = (c: ParentNode, id: string) => [
  ...c.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`),
];
const openAll = (c: HTMLElement) =>
  act(() => {
    c.querySelectorAll<HTMLButtonElement>("button[aria-expanded='false']").forEach((b) =>
      b.click(),
    );
  });
const typeInto = (el: HTMLElement, value: string) =>
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const click = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
  });
};

type Spy = {
  result: PlanResult;
  prefs: PlanPreferences;
  events: VaultEvent[];
  store: AdvisorProfileStore;
  saved: AdvisorProfileStore[];
  setPreference: ReturnType<typeof vi.fn>;
};

const record = (spy: Spy, now: Pick<Spy, "result" | "prefs" | "events" | "store">): void => {
  Object.assign(spy, now);
};

/** The whole page with in-memory state standing in for the vault: preferences,
 *  events and the profile store change, and the plan is recomputed from them. */
function Harness({
  spy,
  entityProfiles = [],
  accounts = richAccounts(),
  initialPrefs,
  initialEvents,
  mapTxs,
}: {
  spy: Spy;
  initialEvents?: VaultEvent[];
  mapTxs?: (txs: Tx[]) => Tx[];
  entityProfiles?: EntityProfile[];
  accounts?: Account[];
  initialPrefs?: PlanPreferences;
}) {
  const [store, setStore] = useState(spy.store);
  const [prefs, setPrefs] = useState(initialPrefs ?? emptyPlanPreferences());
  const [events, setEvents] = useState<VaultEvent[]>(initialEvents ?? []);
  const planEvents = useMemo(
    () => events.flatMap((e) => planEventOf(e) ?? []) as PlanEvent[],
    [events],
  );
  const result = useMemo(
    () =>
      computePlan(
        richPlanInput(store, {
          preferences: prefs,
          events: planEvents,
          entityProfiles,
          accounts,
          mapTxs,
        }),
      ),
    [store, prefs, planEvents, entityProfiles, accounts, mapTxs],
  );
  useEffect(
    () => record(spy, { result, prefs, events, store }),
    [spy, result, prefs, events, store],
  );
  const plan: UsePlan = {
    result,
    preferences: prefs,
    events,
    changes: { changes: [], statusChanges: [], material: false, baseline: false },
    changesSince: null,
    loaded: true,
    stateError: false,
    writeError: false,
    recompute: async () => {},
    setPreference: async (patch) => {
      spy.setPreference(patch);
      setPrefs((p) => ({ ...p, ...(typeof patch === "function" ? patch(p) : patch) }));
    },
    setLimit: async (category, cents) => {
      const patch = (p: PlanPreferences): Partial<PlanPreferences> => {
        const limits = { ...p.categoryLimits };
        if (cents === null) delete limits[category];
        else limits[category] = { cents, at: AS_OF };
        return { categoryLimits: limits };
      };
      spy.setPreference(patch);
      setPrefs((p) => ({ ...p, ...patch(p) }));
    },
    appendPlanEvent: async (e) => {
      setEvents((ev) => mergeEvents(ev, [e]));
    },
  };
  return (
    <Plan
      plan={plan}
      store={store}
      profileRead={{ kind: "ok", store }}
      asOf={AS_OF}
      accounts={accounts}
      entityProfiles={entityProfiles}
      onSaveProfile={async (next) => {
        spy.saved.push(next);
        setStore(next);
      }}
      onNavigate={vi.fn()}
    />
  );
}

const newSpy = (store = richStore()): Spy => ({
  result: undefined as never,
  prefs: emptyPlanPreferences(),
  events: [],
  store,
  saved: [],
  setPreference: vi.fn(),
});

const cardEl = (c: HTMLElement, id: string) => q(c, `plan-card-${id}`)!;
const headlines = (c: HTMLElement) =>
  SECTION_IDS.map((id) => q(c, `plan-headline-${id}`)!.textContent);

test("seeded fixture: all seven sections render headline and figures; expanded order is figures, assumptions, explanation, how-we-calculated, sources", () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const canonical = [
    "plan-part-figures",
    "plan-part-assumptions",
    "plan-part-explanation",
    "plan-part-howCalculated",
    "plan-part-sources",
  ];
  for (const id of SECTION_IDS) {
    const card = cardEl(c, id);
    expect(q(c, `plan-headline-${id}`)!.textContent!.length).toBeGreaterThan(0);
    expect(q(card, "plan-part-figures")).not.toBeNull();
    const order = [...card.querySelectorAll("[data-testid^='plan-part-']")].map((e) =>
      e.getAttribute("data-testid")!,
    );
    expect(order).toEqual(canonical.filter((k) => order.includes(k)));
  }
  expect(q(cardEl(c, "buffer"), "plan-part-assumptions")).not.toBeNull();
  expect(q(cardEl(c, "debts"), "plan-part-assumptions")).not.toBeNull();
  expect(q(cardEl(c, "goals"), "plan-part-assumptions")).not.toBeNull();
});

const crit = (name: string, fee: number | null): CardCriteriaRow => ({
  cardKey: name.toLowerCase(),
  name,
  held: false,
  annualFee: { cents: fee, known: fee !== null, asOf: "2026-09-01", sourceUrl: null },
  cashbackPct: { value: 1, tier: "measured", asOf: "2026-09-01", sourceUrl: null },
  fxFeePct: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
  pointsPerEuro: { value: null, tier: "unknown", asOf: null, sourceUrl: null },
  earnByCategory: "unknown",
  pointsExpiry: null,
  transferRatio: "unknown",
  insurance: "unknown",
});

function cardsCtx(): { ctx: PlanCtx; result: SectionResult<CardsFigures> } {
  const base = computePlan(richPlanInput(richStore()));
  const result = {
    ...base.sections.cards,
    figures: {
      ...base.sections.cards.figures,
      criteria: [crit("Zeta", 9000), crit("Alpha", 30000), crit("Mid", null)],
    },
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
    asOf: AS_OF,
    accounts: [],
    profile: { store: richStore(), update: vi.fn(async () => true), saveFailed: false },
    onNavigate: vi.fn(),
  };
  return { ctx, result };
}

const rowNames = (c: HTMLElement) =>
  qa(c, "plan-cards-own-row").map((r) => r.querySelector("span")!.textContent!.trim());

test("a section body is one shrinkable column: a wide row cannot stretch the picker tiles past the card", () => {
  const { ctx, result } = cardsCtx();
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const body = q(c, "plan-card-body")!;
  // minmax(0,1fr), not the implicit auto track: an auto track grows to the widest
  // min-content inside it, and every width:100% tile follows.
  expect(body.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
  unmount();
});

test("own cards list: each card once, no ranking, no table; Keep/Review/Cancel start unselected", () => {
  const { ctx, result } = cardsCtx();
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(rowNames(c).sort()).toEqual(["Alpha", "Mid", "Zeta"]);
  // the old sortable table and its sort note are gone
  expect(q(c, "plan-cards-table")).toBeNull();
  expect(q(c, "plan-cards-row")).toBeNull();
  expect(q(c, "plan-cards-sort-annualFee")).toBeNull();
  // The list stays neutral. Ranked recommendations live in their own block (CardAdvice).
  const bad = /highlight|selected|best|beste|winner|recommend|top-pick|bg-accent/i;
  const list = q(c, "plan-cards-own")!;
  for (const el of [list, ...list.querySelectorAll("*")]) {
    expect(el.getAttribute("class") ?? "").not.toMatch(bad);
    expect(el.getAttribute("aria-selected")).toBeNull();
  }
  expect(list.textContent!.toLowerCase()).not.toMatch(/\bbest\b|\bbeste\b/);

  // Keep / Review / Cancel start unselected.
  const spy = newSpy();
  const page = mount(<Harness spy={spy} />);
  openAll(page);
  const buttons = [
    ...qa(page, "plan-sub-decision-keep"),
    ...qa(page, "plan-sub-decision-review"),
    ...qa(page, "plan-sub-decision-cancel"),
  ];
  expect(buttons.length).toBeGreaterThanOrEqual(3);
  for (const b of buttons) expect(b.getAttribute("aria-pressed")).toBe("false");
});

test("editing a category limit and an extra debt payment persists via setPreference and changes the figures", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const spendingBefore = cardEl(c, "spending").textContent;
  const debtsBefore = cardEl(c, "debts").textContent;

  typeInto(q(c, "plan-input-limit-Boodschappen")!, "500");
  await click(q(c, "plan-save-limit-Boodschappen")!);
  expect(spy.prefs.categoryLimits["Boodschappen"]?.cents).toBe(50000);
  expect(spy.setPreference).toHaveBeenCalled();
  expect(cardEl(c, "spending").textContent).not.toBe(spendingBefore);
  const row = spy.result.sections.spending.figures.rows.find((r) => r.category === "Boodschappen")!;
  expect(row.limitCents).toBe(50000);

  typeInto(q(c, "plan-input-debt-extra-d1")!, "100,50");
  await click(q(c, "plan-save-debt-extra-d1")!);
  expect(spy.prefs.extraDebtPayment["d1"]?.cents).toBe(10050);
  expect(spy.result.sections.debts.figures.rows[0]!.withExtra?.extraCents).toBe(10050);
  expect(cardEl(c, "debts").textContent).not.toBe(debtsBefore);
});

test("invalid figures show an inline error and save nothing", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  await act(async () => {});
  const written = spy.setPreference.mock.calls.length;
  for (const bad of ["abc", "-5", "1.234", "99999999999", ""]) {
    typeInto(q(c, "plan-input-debt-extra-d1")!, bad);
    await click(q(c, "plan-save-debt-extra-d1")!);
    expect(q(c, "plan-error-debt-extra-d1")!.textContent!.length).toBeGreaterThan(0);
  }
  expect(spy.setPreference.mock.calls.length).toBe(written);
  expect(spy.prefs.extraDebtPayment).toEqual({});
  typeInto(q(c, "plan-input-buffer-target")!, "100");
  await click(q(c, "plan-save-buffer-target")!);
  expect(q(c, "plan-error-buffer-target")!.textContent!.length).toBeGreaterThan(0);
  expect(spy.saved).toEqual([]);
});

test("inputs are never pre-filled with a default", () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const inputs = [...c.querySelectorAll<HTMLInputElement>("input[type='text']")];
  expect(inputs.length).toBeGreaterThan(4);
  for (const i of inputs) expect(i.value).toBe("");
});

test("buffer target is saved through the profile save path as a stated field", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  typeInto(q(c, "plan-input-buffer-target")!, "4");
  await click(q(c, "plan-save-buffer-target")!);
  expect(spy.saved).toHaveLength(1);
  const field = spy.saved[0]!.current.buffer!;
  expect(field.value.months).toBe(4);
  expect(field.source).toBe("stated");
  expect(spy.result.sections.buffer.figures.targetMonths).toBe(4);
  // an unchanged value is a no-op for the store
  typeInto(q(c, "plan-input-buffer-target")!, "4");
  await click(q(c, "plan-save-buffer-target")!);
  expect(spy.saved).toHaveLength(1);
});

test("'used this month' appends one UsageLog; clicking twice in the same month leaves one logged month", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  expect(spy.result.sections.subscriptions.figures.rows.length).toBeGreaterThan(0);
  const btn = () => q(c, "plan-sub-used")!;
  await click(btn());
  await click(btn());
  const usage = spy.events.filter((e) => e.kind === "usage-log");
  expect(usage).toHaveLength(1);
  expect(usage[0]!["month"]).toBe("2026-10");
  const row = spy.result.sections.subscriptions.figures.rows[0]!;
  expect(row.usage).not.toBe("unknown");
  if (row.usage !== "unknown") expect(row.usage.loggedMonths).toBe(1);
});

test("a decision button appends a decision event and pressing it again clears it", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  await click(q(c, "plan-sub-decision-review")!);
  expect(spy.result.sections.subscriptions.figures.rows[0]!.decision).toBe("review");
  expect(q(c, "plan-sub-decision-review")!.getAttribute("aria-pressed")).toBe("true");
  expect(q(c, "plan-sub-decision-keep")!.getAttribute("aria-pressed")).toBe("false");
  await click(q(c, "plan-sub-decision-review")!);
  expect(spy.result.sections.subscriptions.figures.rows[0]!.decision).toBeNull();
});

test("linking a bank account to a goal moves its balance from buffer savings to goal saved (no double count) after recompute", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const liquidBefore = spy.result.sections.buffer.figures.liquidSavingsCents!;
  expect(spy.result.sections.goals.figures.rows[0]!.savedCents).toBe(0);
  const box = q(c, "plan-goal-link-g1-S1") as HTMLInputElement;
  expect(box.checked).toBe(false);
  await click(box);
  expect(spy.saved).toHaveLength(1);
  const goal = spy.saved[0]!.current.goals![0]!;
  expect(goal.source).toBe("confirmed");
  expect(goal.value.accountRefs).toEqual([{ kind: "bank", id: "S1" }]);
  const g = spy.result.sections.goals.figures.rows.find((r) => r.goalId === "g1")!;
  expect(g.savedCents).toBe(500000);
  expect(spy.result.sections.buffer.figures.liquidSavingsCents).toBe(liquidBefore - 500000);
  await click(q(c, "plan-goal-link-g1-S1")!);
  expect(spy.result.sections.buffer.figures.liquidSavingsCents).toBe(liquidBefore);
});

test("goal edits: saved so far and planned monthly go through the profile save as confirmed edits", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  typeInto(q(c, "plan-input-goal-saved-g1")!, "1200");
  await click(q(c, "plan-save-goal-saved-g1")!);
  typeInto(q(c, "plan-input-goal-monthly-g1")!, "150");
  await click(q(c, "plan-save-goal-monthly-g1")!);
  const goal = spy.store.current.goals![0]!;
  expect(goal.source).toBe("confirmed");
  expect(goal.value.startingBalanceCents).toBe(120000);
  expect(goal.value.plannedMonthlyCents).toBe(15000);
  expect(spy.result.sections.goals.figures.rows[0]!.plannedMonthlyCents).toBe(15000);
});

test("goal anchors: the first one is written once per goal (never over an existing one); a saved-so-far edit adds a new (date, amount) anchor", async () => {
  const spy = newSpy();
  const existing = goalAnchorEventOf({
    goalId: "g1",
    at: "2020-05-05",
    startCents: 1234,
    first: true,
  });
  const c = mount(<Harness spy={spy} initialEvents={[existing]} />);
  await act(async () => {});
  const anchors = () => goalAnchorsOf(spy.events);
  expect(anchors()["g1"]).toEqual({ at: "2020-05-05", startCents: 1234 });
  expect(anchors()["g2"]).toMatchObject({ at: "2026-02-01" });
  const count = () => spy.events.filter((e) => e.kind === "goal-anchor").length;
  expect(count()).toBe(2);
  // an unrelated goal edit (its Field.at moves) adds no anchor
  openAll(c);
  typeInto(q(c, "plan-input-goal-monthly-g2")!, "100");
  await click(q(c, "plan-save-goal-monthly-g2")!);
  expect(count()).toBe(2);
  expect(anchors()["g2"]).toMatchObject({ at: "2026-02-01" });
  // typing the saved-so-far re-anchors both date and amount
  typeInto(q(c, "plan-input-goal-saved-g2")!, "1500");
  await click(q(c, "plan-save-goal-saved-g2")!);
  expect(count()).toBe(3);
  expect(anchors()["g2"]!.startCents).toBe(150000);
  expect(anchors()["g2"]!.at > "2026-02-01").toBe(true);
  expect(spy.result.sections.goals.figures.rows.find((r) => r.goalId === "g2")!.scheduleFrom).toBe(
    anchors()["g2"]!.at.slice(0, 10),
  );
});

test("simpler / more detail switches between template levels; no AI-disclosure element is rendered", () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const goals = cardEl(c, "goals");
  const before = q(goals, "plan-template-explanation")!.textContent!;
  act(() => q(goals, "plan-explain-toggle")!.click());
  const after = q(goals, "plan-template-explanation")!.textContent!;
  expect(after.length).toBeGreaterThan(before.length);
  act(() => q(goals, "plan-explain-toggle")!.click());
  expect(q(goals, "plan-template-explanation")!.textContent).toBe(before);
  expect(c.textContent).not.toMatch(/\bAI\b|\bKI\b|assistant|generated|gegenereerd/i);
});

test("business-entity accounts present: displayed figures equal those without them", () => {
  const withoutSpy = newSpy();
  const without = mount(<Harness spy={withoutSpy} />);
  const base = headlines(without);
  unmount();
  const business = richAccounts().concat([
    {
      key: "B1",
      iban: "",
      name: "Zakelijk",
      bank: "ING",
      entity: "Acme BV",
      currency: "EUR",
      balance: 123456,
      balanceDate: "2026-10-20",
    },
  ]);
  const spy = newSpy();
  const c = mount(
    <Harness
      spy={spy}
      accounts={business}
      entityProfiles={[{ entity: "Acme BV", scope: "business" }]}
    />,
  );
  expect(headlines(c)).toEqual(base);
  openAll(c);
  expect(q(c, "plan-goal-link-g1-B1")).toBeNull();
  expect(q(c, "plan-goal-link-g1-S1")).not.toBeNull();
});

/** The text the advice-language scan reads: the card recommendation block, the link to
 *  the best setup and the footer are left out, since the owner allowed recommendations there (27 Oct 2026). */
const scanText = (c: HTMLElement, locale: "nl" | "en"): string => {
  const clone = c.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll(
      "[data-testid='plan-card-advice'], [data-testid='plan-card-verdictblock'], [data-testid='plan-cards-best-setup-link']",
    )
    .forEach((n) => n.remove());
  let text = clone.textContent ?? "";
  for (const l of [locale]) text = text.replace(planShellCopy[l].footer.notice, "");
  return text;
};

test("copy scan on the rendered seeded fixture in NL and EN: findAdviceLanguage empty, cards open, detail on", () => {
  for (const locale of ["nl", "en"] as const) {
    setLocale(locale);
    const spy = newSpy();
    const c = mount(<Harness spy={spy} />);
    openAll(c);
    act(() => {
      c.querySelectorAll<HTMLElement>("[data-testid='plan-explain-toggle']").forEach((b) =>
        b.click(),
      );
    });
    const text = c.textContent!;
    expect(text.length).toBeGreaterThan(1500);
    expect(findAdviceLanguage(scanText(c, locale), locale)).toEqual([]);
    expect(text).not.toMatch(/gift|schenk|Nibud|SPIVA|AFM/i);
    unmount();
  }
});

const asClass = (
  store: AdvisorProfileStore,
  patch: Record<string, unknown>,
): AdvisorProfileStore => ({
  ...store,
  current: new (store.current.constructor as new (x: unknown) => typeof store.current)({
    ...store.current,
    ...patch,
  }),
});
const evil = "<script>alert(1)</script>";
const hostileTxs = (txs: Tx[]): Tx[] =>
  txs.map((t) => (t.counterparty === "Netflix" ? { ...t, counterparty: evil } : t));

test("<script> in a lender name and a subscription name renders as literal text, in the real section bodies", () => {
  const base = richStore();
  const hostile = asClass(base, {
    debts: [{ ...base.current.debts![0]!, lender: evil }],
  });
  const spy = newSpy(hostile);
  const mapTxs = hostileTxs;
  const c = mount(<Harness spy={spy} mapTxs={mapTxs} />);
  openAll(c);
  expect(
    spy.result.sections.subscriptions.figures.rows.some((r) => r.name.includes("script")),
  ).toBe(true);
  expect(c.querySelector("script")).toBeNull();
  expect(cardEl(c, "debts").textContent).toContain(evil);
  expect(cardEl(c, "subscriptions").textContent).toContain(evil);
  expect(q(c, "plan-input-debt-extra-d1")!.closest("form")!.textContent).toContain(evil);
});

test("goal links: an orphan link to an account that no longer exists can be removed", async () => {
  const store = richStore();
  const goals = [...store.current.goals!];
  goals[0] = {
    ...goals[0]!,
    value: { ...goals[0]!.value, accountRefs: [{ kind: "bank", id: "GONE" }] },
  };
  const edited = asClass(store, { goals });
  const spy = newSpy(edited);
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const orphan = q(c, "plan-goal-link-g1-GONE") as HTMLInputElement;
  expect(orphan.checked).toBe(true);
  await click(orphan);
  expect(spy.store.current.goals![0]!.value.accountRefs).toEqual([]);
});

test("the redemption form exists only once a points balance exists: a held card alone does not show it, a Membership Rewards balance does", () => {
  const { ctx, result } = cardsCtx();
  const none = {
    ...result,
    figures: { ...result.figures, balances: [] },
  } as SectionResult<CardsFigures>;
  const c1 = mount(<CardsSection result={none} ctx={ctx} />);
  openAll(c1);
  expect(q(c1, "plan-input-redeem-program")).toBeNull();
  unmount();
  const mr = {
    ...result,
    figures: {
      ...result.figures,
      balances: [
        {
          programId: "american express membership rewards",
          points: 1000,
          stale: false,
          expiresOn: null,
          valueRange: null,
        },
      ],
    },
  } as SectionResult<CardsFigures>;
  const c2 = mount(<CardsSection result={mr} ctx={ctx} />);
  openAll(c2);
  const select = q(c2, "plan-input-redeem-program") as unknown as HTMLSelectElement;
  expect([...select.options].map((o) => o.value)).toContain("american express membership rewards");
  unmount();
});

test("the card section links to the best setup on Optimise", async () => {
  for (const [l, text] of [
    ["en", "See your best setup"],
    ["nl", "Bekijk je beste opstelling"],
  ] as const) {
    setLocale(l);
    const { ctx, result } = cardsCtx();
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    const link = q(c, "plan-cards-best-setup-link")!;
    expect(link.textContent).toBe(text);
    await click(link);
    expect(ctx.onNavigate).toHaveBeenCalledWith("optimalisatie");
    unmount();
  }
});

test("redemption examples and points expiry: validated, stored through setPreference, removable", async () => {
  const { ctx, result } = cardsCtx();
  const withProgram = {
    ...result,
    figures: {
      ...result.figures,
      balances: [
        { programId: "prog", points: 1000, stale: false, expiresOn: null, valueRange: null },
      ],
    },
  } as SectionResult<CardsFigures>;
  const setPref = vi.fn(async () => {});
  ctx.plan.setPreference = setPref;
  const c = mount(<CardsSection result={withProgram} ctx={ctx} />);
  openAll(c);
  const select = q(c, "plan-input-redeem-program") as unknown as HTMLSelectElement;
  expect(select.value).toBe("");
  // an incomplete or invalid entry stores nothing
  await click(q(c, "plan-save-redeem")!);
  typeInto(q(c, "plan-input-redeem-points")!, "12.5");
  await click(q(c, "plan-save-redeem")!);
  expect(q(c, "plan-error-redeem")!.textContent!.length).toBeGreaterThan(0);
  expect(setPref).not.toHaveBeenCalled();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(
      select,
      "prog",
    );
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  typeInto(q(c, "plan-input-redeem-points")!, "5000");
  typeInto(q(c, "plan-input-redeem-cash")!, "40,50");
  await click(q(c, "plan-save-redeem")!);
  expect(setPref).toHaveBeenCalledTimes(1);
  const patch = (
    setPref.mock.calls[0] as unknown as [(p: PlanPreferences) => Partial<PlanPreferences>]
  )[0];
  const stored = patch(emptyPlanPreferences()).redemptionExamples!;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({
    programId: "prog",
    pointsSpent: 5000,
    cashPriceSavedCents: 4050,
    at: AS_OF,
  });

  typeInto(q(c, "plan-input-expiry-prog")!, "2027-02-30");
  await click(q(c, "plan-save-expiry-prog")!);
  expect(q(c, "plan-error-expiry-prog")!.textContent!.length).toBeGreaterThan(0);
  expect(setPref).toHaveBeenCalledTimes(1);
  typeInto(q(c, "plan-input-expiry-prog")!, "2027-03-01");
  await click(q(c, "plan-save-expiry-prog")!);
  expect(setPref).toHaveBeenCalledTimes(2);
});

test("study template: all four figures are needed, none is pre-filled, then it changes the goals figures", async () => {
  const spy = newSpy();
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  const names = ["monthlyCost", "months", "tuition", "inflation"] as const;
  for (const n of names) expect((q(c, `plan-input-study-${n}`) as HTMLInputElement).value).toBe("");
  typeInto(q(c, "plan-input-study-monthlyCost")!, "900");
  await click(q(c, "plan-save-study")!);
  expect(q(c, "plan-error-study")!.textContent!.length).toBeGreaterThan(0);
  expect(spy.prefs.studyCostAssumptions).toBeNull();
  typeInto(q(c, "plan-input-study-months")!, "48");
  typeInto(q(c, "plan-input-study-tuition")!, "9000");
  typeInto(q(c, "plan-input-study-inflation")!, "2,5");
  await click(q(c, "plan-save-study")!);
  expect(spy.prefs.studyCostAssumptions).toMatchObject({
    monthlyCostCents: 90000,
    months: 48,
    tuitionCents: 900000,
    inflationPct: 2.5,
  });
  expect(spy.result.sections.goals.figures.study?.totalCents).toBe(90000 * 48 + 900000);
  await click(q(c, "plan-clear-study")!);
  expect(spy.prefs.studyCostAssumptions).toBeNull();
});

/* ---- final fix wave, part B ---- */

const richSections = () => computePlan(richPlanInput(richStore())).sections;

test("R6: the debts card shows the user's own savings rate and no free-rate line, in both languages", () => {
  const base = richSections().debts;
  const result: SectionResult<DebtFigures> = {
    ...base,
    figures: { ...base.figures, savingsRatePct: 2.1 },
  };
  for (const locale of ["en", "nl"] as const) {
    setLocale(locale);
    const c = mount(<DebtsSection result={result} ctx={cardsCtx().ctx} />);
    openAll(c);
    expect(c.textContent).toContain(locale === "en" ? "2.1%" : "2,1%");
    expect(c.textContent).not.toMatch(/highest|hoogste|withdraw freely|vrij opneembaar sparen/i);
    expect(c.textContent).not.toMatch(/catalogue|catalogus|vergelijkingsbron|comparison source/i);
    unmount();
  }
});

test("B11: a debt without a rate gets an inline rate input that saves through the profile and then computes its cost; same for a missing balance", async () => {
  const noRate = asClass(richStore(), {
    debts: [
      {
        id: "d1",
        lender: "Lender",
        monthlyCents: 30000,
        balanceCents: 900000,
        source: "derived",
        evidence: ["tx-1"],
        at: "2026-10-01",
      },
    ],
  });
  const spy = newSpy(noRate);
  const c = mount(<Harness spy={spy} />);
  openAll(c);
  expect(q(c, "plan-input-debt-balance-d1")).toBeNull();
  expect((q(c, "plan-input-debt-rate-d1") as HTMLInputElement).value).toBe("");
  expect(spy.result.sections.debts.figures.rows[0]!.interestPerYearCents).toBeNull();
  typeInto(q(c, "plan-input-debt-rate-d1")!, "abc");
  await click(q(c, "plan-save-debt-rate-d1")!);
  expect(q(c, "plan-error-debt-rate-d1")!.textContent!.length).toBeGreaterThan(0);
  expect(spy.saved).toHaveLength(0);
  typeInto(q(c, "plan-input-debt-rate-d1")!, "4,5");
  await click(q(c, "plan-save-debt-rate-d1")!);
  const debt = spy.store.current.debts![0]!;
  expect(debt.ratePct).toBe(4.5);
  expect(debt.source).toBe("confirmed");
  expect(debt.evidence).toEqual(["tx-1"]);
  expect(spy.result.sections.debts.figures.rows[0]!.interestPerYearCents).toBe(40500);
  expect(q(c, "plan-input-debt-rate-d1")).toBeNull();
  unmount();

  const noBalance = asClass(richStore(), {
    debts: [
      {
        id: "d1",
        lender: "Lender",
        monthlyCents: 30000,
        ratePct: 9.5,
        source: "stated",
        at: "2026-10-01",
      },
    ],
  });
  const spy2 = newSpy(noBalance);
  const c2 = mount(<Harness spy={spy2} />);
  openAll(c2);
  expect(q(c2, "plan-input-debt-rate-d1")).toBeNull();
  typeInto(q(c2, "plan-input-debt-balance-d1")!, "5000");
  await click(q(c2, "plan-save-debt-balance-d1")!);
  expect(spy2.store.current.debts![0]!.balanceCents).toBe(500000);
  expect(spy2.result.sections.debts.figures.rows[0]!.interestPerYearCents).toBe(47500);
});

test("B12: points per euro is shown as a plain number, cashback keeps its percent sign", () => {
  const { ctx, result } = cardsCtx();
  const row = {
    ...result.figures.criteria[0]!,
    pointsPerEuro: { value: 1.5, tier: "measured", asOf: "2026-09-01", sourceUrl: null },
  } as CardCriteriaRow;
  const withPoints = { ...result, figures: { ...result.figures, criteria: [row] } };
  const c = mount(<CardsSection result={withPoints} ctx={ctx} />);
  openAll(c);
  const text = q(c, "plan-cards-own-row")!.textContent!;
  expect(text).toContain("Points per euro: 1.5");
  expect(text).not.toContain("1.5%");
  expect(text).toContain("Cashback: 1%");
});

test("B8: the month card has no habits list", () => {
  for (const locale of ["en", "nl"] as const) {
    setLocale(locale);
    const c = mount(<MonthSection result={richSections().month} ctx={cardsCtx().ctx} />);
    openAll(c);
    expect(c.textContent).not.toMatch(/Habits|Gewoontes|pay yourself|jezelf betalen/i);
    unmount();
  }
});

test("B5: the spending reference line renders only from a verified public fact", () => {
  const base = richSections().spending as SectionResult<SpendingFigures>;
  const { ctx } = cardsCtx();
  const fact = {
    id: "spending-reference-budget",
    textKey: "x",
    value: "€400 for groceries",
    source: "Reference source",
    sourceUrl: "https://example.org",
    verifiedOn: "2026-10-01",
    verifiedBy: "owner",
  };
  const without = mount(<SpendingSection result={base} ctx={ctx} />);
  openAll(without);
  expect(without.textContent).not.toMatch(/Reference budget|reference source/i);
  unmount();
  const withFact = mount(<SpendingSection result={base} ctx={{ ...ctx, publicFacts: [fact] }} />);
  openAll(withFact);
  expect(withFact.textContent).toContain("Reference budget: €400 for groceries (Reference source)");
  expect(findAdviceLanguage(withFact.textContent!, "en")).toEqual([]);
});

test("B7/B13: the buffer card shows a worked example, not a 'time to close' row, and the stated-overlap note only when it applies", () => {
  const base = richSections().buffer;
  const fig = (over: Partial<BufferFigures>): SectionResult<BufferFigures> => ({
    ...base,
    figures: {
      ...base.figures,
      gapCents: 270000,
      closeMonths: { low: 4, high: 4 },
      closeRoom: { lowCents: 70000, highCents: 70000 },
      statedOverlapGoalCount: 0,
      ...over,
    },
  });
  const c = mount(<BufferSection result={fig({})} ctx={cardsCtx().ctx} />);
  openAll(c);
  const t = q(c, "plan-part-figures")!.textContent!;
  expect(t).toMatch(
    /Worked example: if €700 each month went to your buffer, the difference would close in 4 months/,
  );
  expect(t).not.toMatch(/Time to close|4 months – 4|4 – 4/);
  expect(t).not.toMatch(/same money/);
  unmount();
  const c2 = mount(
    <BufferSection result={fig({ statedOverlapGoalCount: 1 })} ctx={cardsCtx().ctx} />,
  );
  openAll(c2);
  expect(q(c2, "plan-part-figures")!.textContent).toMatch(/same money/);
  unmount();
  const c3 = mount(
    <BufferSection
      result={fig({ closeMonths: "not-reachable", closeRoom: null })}
      ctx={cardsCtx().ctx}
    />,
  );
  openAll(c3);
  expect(q(c3, "plan-part-figures")!.textContent).not.toMatch(/Worked example/);
});

test("A7/B14: a month section that rests on stale data says so and asks for the account's data", () => {
  const base = richSections().month;
  const stale: SectionResult<MonthFigures> = {
    ...base,
    status: "not-enough-data",
    statusReason: { key: "data-stale" },
    missing: [{ kind: "account-stale", action: "connect-bank", ref: "A1" }],
  };
  for (const locale of ["en", "nl"] as const) {
    setLocale(locale);
    const c = mount(<MonthSection result={stale} ctx={cardsCtx().ctx} />);
    openAll(c);
    expect(c.textContent).toMatch(locale === "en" ? /rest on older months/ : /oudere maanden/);
    expect(c.textContent).toMatch(
      locale === "en" ? /Nothing has been estimated/ : /Er is niets geschat/,
    );
    unmount();
  }
});

test("connect-bank action navigates to the accounts view, where bank linking lives", () => {
  const base = richSections().month;
  const stale: SectionResult<MonthFigures> = {
    ...base,
    status: "not-enough-data",
    statusReason: { key: "data-stale" },
    missing: [{ kind: "account-stale", action: "connect-bank", ref: "A1" }],
  };
  const { ctx } = cardsCtx();
  const c = mount(<MonthSection result={stale} ctx={ctx} />);
  openAll(c);
  act(() => q(c, "plan-missing-action")!.click());
  expect(ctx.onNavigate).toHaveBeenCalledWith("accounts");
  unmount();
});

test("B4: a change in the unshown free-rate figure is not listed in the change log", () => {
  const diff: PlanDiff = {
    baseline: false,
    material: true,
    statusChanges: [],
    changes: [
      {
        section: "debts",
        figureId: "best_free_rate_pct",
        unit: "pct",
        before: 2,
        after: 3,
        reason: { key: "figure-changed" },
      },
      {
        section: "debts",
        figureId: "debt_count",
        unit: "count",
        before: 1,
        after: 2,
        reason: { key: "debt-added" },
      },
    ],
  } as unknown as PlanDiff;
  const c = mount(<ChangeLog diff={diff} since={null} />);
  expect(qa(c, "plan-change")).toHaveLength(1);
  expect(c.textContent).not.toMatch(/Rate on savings you can withdraw freely/);
});

test("B1: the whole rendered page, in both languages, never calls anything investing", () => {
  for (const locale of ["en", "nl"] as const) {
    setLocale(locale);
    const c = mount(<Harness spy={newSpy()} />);
    openAll(c);
    act(() => {
      c.querySelectorAll<HTMLElement>("[data-testid='plan-explain-toggle']").forEach((b) =>
        b.click(),
      );
    });
    expect(c.textContent).not.toMatch(/invest|beleg/i);
    expect(q(c, "plan-headline-goals")).not.toBeNull();
    expect(cardEl(c, "goals").textContent).toContain(locale === "en" ? "Goals" : "Doelen");
    unmount();
  }
});

test("CardsSection lists stated cards when no card account", () => {
  const { ctx, result } = cardsCtx();
  const store = richStore();
  ctx.profile.store = asClass(store, {
    statedCards: { value: ["ing-creditcard", "other"], source: "stated", at: AS_OF },
  });
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const t = q(c, "plan-cards-own")!.textContent!;
  expect(t).toContain("ING creditcard");
  expect(t).toContain("Another card");
  unmount();
});

const currentAccount: Account = {
  key: "ing-pas",
  iban: "",
  name: "Betaalrekening",
  bank: "ING",
  entity: "Prive",
  currency: "EUR",
  balance: null,
};

/** The cards section as the app builds it: a real held-card list from `accounts`. */
function cardsFor(
  accounts: Account[],
  patch: Record<string, unknown>,
  over: Record<string, unknown> = {},
  held: { assumptionOn?: boolean; statedCreditIds?: string[] } = {},
) {
  const store = asClass(richStore(), patch);
  const rich = richPlanInput(store);
  const input = {
    ...rich,
    ...over,
    accounts: [...rich.accounts, ...accounts],
    heldCards: buildHeldCards({
      accounts,
      facts: [],
      entries: CATALOGUE_ENTRIES,
      rewards: [],
      assumptionOn: held.assumptionOn ?? false,
      ...(held.statedCreditIds === undefined ? {} : { statedCreditIds: held.statedCreditIds }),
    }),
  };
  const base = computePlan(input);
  const { ctx } = cardsCtx();
  ctx.accounts = accounts;
  ctx.profile.store = store;
  return { ctx, result: base.sections.cards };
}

const statedPatch = {
  statedCards: { value: ["ing-creditcard"], source: "stated", at: AS_OF },
};

test("rarely paying in full with the only card marked paid in full: warning and interest caveat agree", () => {
  const cv = (value: number, extra: Record<string, unknown> = {}) => ({
    value,
    route: "provider-page",
    sourceUrl: "https://example.test/bron",
    checkedAt: "2026-08-20",
    conditions: null,
    conditionsKnown: true,
    ...extra,
  });
  const card = (id: string, fee: number) => ({
    id,
    product: id,
    kind: "creditcard",
    fields: { accountFee: cv(fee, { period: "jaar" }), fxFeePct: cv(0), pointsPerEuro: cv(0) },
  });
  const { ctx, result } = cardsFor(
    [],
    {
      ...statedPatch,
      cardRepayment: { value: "rarely", source: "stated", at: AS_OF },
      cardBalances: {
        value: [{ cardId: "ing-creditcard", balanceCents: 0, paysInFull: true }],
        source: "stated",
        at: AS_OF,
      },
    },
    {
      catalogue: [
        card("ing-creditcard", 100),
        card("cheap-card", 0),
        // the package price ING Creditcard is sold with is read from its own catalogue row
        { ...card("ing-oranjepakket", 48), kind: "betaalpakket" },
      ],
    },
  );
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(c.textContent).toContain("You do not always pay your card off in full");
  expect(q(c, "plan-card-interest-ignored")).not.toBeNull();
  unmount();
});

test.each([
  ["sometimes", true],
  ["rarely", true],
  ["full", false],
] as const)("card repayment %s: interest warning shown = %s", (cardRepayment, shown) => {
  const { ctx, result } = cardsFor([], {
    ...statedPatch,
    cardRepayment: { value: cardRepayment, source: "stated", at: AS_OF },
  });
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const warning = cardsCopy.en.interest.warning;
  expect(c.textContent!.includes(warning)).toBe(shown);
  unmount();
});

test("M2: a real betaalrekening (no creditcard account) still shows the stated card and no contradicting note", () => {
  const { ctx, result } = cardsFor([currentAccount], statedPatch);
  expect(result.figures.criteria.some((r) => r.held)).toBe(true);
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-cards-own")!.textContent).toContain("ING creditcard");
  expect(c.textContent).not.toContain("No card has been entered");
  expect(c.textContent).not.toContain("is not known, so there is nothing to compare");
  expect(c.textContent).not.toContain("There is no card data");
  expect(c.textContent).toContain("not in your bank data");
  unmount();
});

test("S3: with no bank data at all, the stated list is not followed by 'no card entered'", () => {
  const { ctx, result } = cardsFor([], statedPatch);
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-cards-own")).not.toBeNull();
  expect(c.textContent).not.toContain("No card has been entered");
  expect(c.textContent).not.toContain("There is no card data");
  expect(c.textContent).not.toContain("There are no cards to show");
  unmount();
});

test("M2: a connected credit card account and the same stated card are one row", () => {
  const cc: Account = { ...currentAccount, key: "abn-cc", name: "Creditcard", type: "Creditcard" };
  const { ctx, result } = cardsFor([cc], statedPatch);
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(rowNames(c)).toEqual(["ING creditcard"]);
  expect(q(c, "plan-cards-stated-held")).toBeNull();
  unmount();
});

test("fixed costs are listed under the subscriptions as not counted, in EN and NL", () => {
  const fixed = (name: string, cents: number): Tx[] =>
    ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m, k) => ({
      id: `fx-${name}-${k}`,
      date: `${m}-06`,
      amount: -cents / 100,
      currency: "EUR",
      counterparty: name,
      description: "Incasso",
      accountKey: "A1",
    })) as Tx[];
  const mapTxs = (txs: Tx[]): Tx[] => [
    ...txs,
    ...fixed("Vattenfall Klantenservice", 14500),
    ...fixed("Zilveren Kruis Zorgverzekeringen", 28460),
  ];
  for (const l of ["en", "nl"] as const) {
    setLocale(l);
    const spy = newSpy();
    const c = mount(<Harness spy={spy} mapTxs={mapTxs} />);
    openAll(c);
    const text = cardEl(c, "subscriptions").textContent ?? "";
    const want =
      l === "en"
        ? "2 fixed costs are not counted here: Vattenfall Klantenservice, Zilveren Kruis Zorgverzekeringen. They count in your fixed costs only if you confirmed them in your profile."
        : "2 vaste lasten zijn hier niet meegeteld: Vattenfall Klantenservice, Zilveren Kruis Zorgverzekeringen. Ze tellen alleen mee in je vaste lasten als je ze in je profiel hebt bevestigd.";
    expect(text).toContain(want);
    expect(findAdviceLanguage(want, l)).toEqual([]);
    expect(
      spy.result.sections.subscriptions.figures.rows.some((r) => r.name.includes("Vattenfall")),
    ).toBe(false);
    unmount();
  }
});

const fixedSeries = (name: string, cents: number): Tx[] =>
  ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"].map((m, k) => ({
    id: `fy-${name}-${k}`,
    date: `${m}-06`,
    amount: -cents / 100,
    currency: "EUR",
    counterparty: name,
    description: "Incasso",
    accountKey: "A1",
  })) as Tx[];

test("one fixed cost uses the singular line; with every recurring series a fixed cost the line still shows and no subscription rows remain", () => {
  const onlyFixed = (txs: Tx[]): Tx[] => [
    ...txs.filter((t) => t.category === "Salaris"),
    ...fixedSeries("Vattenfall Klantenservice", 14500),
  ];
  for (const l of ["en", "nl"] as const) {
    setLocale(l);
    const spy = newSpy();
    const c = mount(<Harness spy={spy} mapTxs={onlyFixed} />);
    openAll(c);
    expect(spy.result.sections.subscriptions.figures.rows.map((r) => r.name)).toEqual([]);
    expect(qa(c, "plan-sub-row")).toHaveLength(0);
    const text = cardEl(c, "subscriptions").textContent ?? "";
    const want =
      l === "en"
        ? "1 fixed cost is not counted here: Vattenfall Klantenservice. It counts in your fixed costs only if you confirmed it in your profile."
        : "1 vaste last is hier niet meegeteld: Vattenfall Klantenservice. Die telt alleen mee in je vaste lasten als je die in je profiel hebt bevestigd.";
    expect(text).toContain(want);
    expect(findAdviceLanguage(want, l)).toEqual([]);
    unmount();
  }
});

const unknownCardsPatch = (credit: string[], debit: string[] = []) => ({
  statedCards: { value: credit, source: "stated", at: AS_OF },
  statedDebitCards: { value: debit, source: "stated", at: AS_OF },
});

test("Amex Gold shows its yearly fee, 2,5% and 1 point with dates and sources", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch(["american-express-gold-card"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const row = q(c, "plan-cards-own-row")!;
  expect(row.textContent).toContain("€240.00");
  expect(row.textContent).toContain("€20.00 per month");
  expect(row.textContent).toContain("2.5%");
  expect(row.textContent).toContain("checked on");
  expect(row.querySelectorAll("a[href^='https://www.americanexpress.com']").length).toBe(3);
  // the one total is the header's; the list carries no total of its own
  expect(q(c, "plan-headline-cards")!.textContent).toContain("€240.00 a year in card fees");
  expect(q(c, "plan-cards-stated-total")).toBeNull();
  unmount();
});

test("a field no card has a value for is not shown (debit card without points)", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch([], ["ing-betaalpas"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const row = q(c, "plan-cards-own-row")!;
  expect(row).not.toBeNull();
  expect(row.textContent).not.toContain("Points per euro");
  expect(row.textContent).not.toContain("Points expire");
  unmount();
});

test("a single unknown value shows as unknown while the field is shown for another card", () => {
  const { ctx, result } = cardsFor(
    [],
    unknownCardsPatch(["american-express-gold-card"], ["ing-betaalpas"]),
  );
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const [, debit] = qa(c, "plan-cards-own-row");
  expect(debit!.textContent).toContain("Points per euro: unknown");
  unmount();
});

test("a field unknown for every listed card is not rendered: fee, surcharge, cashback, points", () => {
  // wise-betaalpas has no fee, surcharge or points in the catalogue; a stated card has no cashback
  const wise = CATALOGUE_ENTRIES.find((e) => e.id === "wise-betaalpas")!;
  expect(yearlyFee(wise)).toBeNull();
  const { ctx, result } = cardsFor([], unknownCardsPatch([], ["wise-betaalpas"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const row = q(c, "plan-cards-own-row")!;
  expect(row.textContent).toContain("Wise");
  const t = cardsCopy.en;
  for (const label of [t.stated.fee, t.stated.fx, t.stated.points, t.labels.cashback])
    expect(row.textContent).not.toContain(label);
  unmount();
});

test("an assumed cashback of a connected card says so", () => {
  const cc: Account = { ...currentAccount, key: "ing-cc", name: "Creditcard", type: "Creditcard" };
  const { ctx, result } = cardsFor([cc], unknownCardsPatch([]), {}, { assumptionOn: true });
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const row = q(c, "plan-cards-own-row")!;
  expect(row.textContent).toContain(cardsCopy.en.labels.cashback);
  expect(row.textContent).toContain(cardsCopy.en.tier.assumed);
  unmount();
});

test("no stated cards renders no list", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch([]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-cards-own")).toBeNull();
  unmount();
});

test("a stated card the bank data holds is listed once, with another stated card beside it", () => {
  const cc: Account = { ...currentAccount, key: "ing-cc", name: "Creditcard", type: "Creditcard" };
  const { ctx, result } = cardsFor([cc], unknownCardsPatch(["ing-creditcard", "other"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(rowNames(c)).toEqual(["ING creditcard", "Another card"]);
  unmount();
});

test("the id stated for an account is the row the list and the advice both read", () => {
  const cc: Account = {
    ...currentAccount,
    key: "ing-cc",
    name: "Creditcard",
    type: "Creditcard",
    statedCardId: "ing-creditcard-more",
  };
  const { ctx, result } = cardsFor([cc], unknownCardsPatch([]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const more = CATALOGUE_ENTRIES.find((e) => e.id === "ing-creditcard-more")!;
  expect(rowNames(c)).toEqual([more.product]);
  // one engine row for it, and the list reads that row's figures
  expect(result.figures.criteria).toHaveLength(1);
  const fee = accountFees([more])[0]?.amount.perYearCents;
  if (fee !== undefined)
    expect(q(c, "plan-cards-own-row")!.textContent).toContain(planFmt("en").eurExact(fee));
  unmount();
});

test("a stated 'other' card is one row with a flag, never a bare heading", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch(["other"], ["other"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const rows = qa(c, "plan-cards-own-row");
  expect(rows).toHaveLength(2);
  for (const r of rows) {
    expect(r.querySelector("[data-testid='plan-cards-other-flag']")).not.toBeNull();
    expect(r.querySelector("dl")).toBeNull();
  }
  expect(rows[0]!.textContent).toContain("cannot be compared");
  unmount();
});

test("S1: a stated debit card never gets the credit-card 'not in your bank data' note", () => {
  const revolut: Account = { ...currentAccount, key: "rev", bank: "Revolut", name: "Current" };
  const { ctx, result } = cardsFor(
    [revolut],
    unknownCardsPatch([], ["revolut-standard-betaalpas"]),
  );
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-cards-own")!.textContent).toContain("Revolut Standard");
  // the account has no catalogue row and is the only Revolut account: one row, with the
  // stated card's 1% surcharge instead of "unknown" next to a second row
  expect(rowNames(c)).toEqual(["Revolut Standard betaalpas"]);
  const revolutFx = (
    CATALOGUE_ENTRIES.find((e) => e.id === "revolut-standard-betaalpas")!.fields as Record<
      string,
      { value: number }
    >
  ).fxFeePct!.value;
  expect(q(c, "plan-cards-own-row")!.textContent).toContain(
    `Foreign currency surcharge: ${planFmt("en").points(revolutFx)}`,
  );
  expect(c.textContent).not.toContain("not in your bank data");
  unmount();
});

test("S1: the note shows once", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch(["ing-creditcard"], ["ing-betaalpas"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(c.textContent!.match(/not in your bank data/g)).toHaveLength(1);
  unmount();
});

test("S2: a stated debit card the bank data holds is one row, not two", () => {
  const { ctx, result } = cardsFor(
    [currentAccount],
    unknownCardsPatch([], ["ing-betaalpas", "other"]),
  );
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(rowNames(c)).toEqual(["ING betaalpas", "Another debit card"]);
  unmount();
});

test("the main card is named by its product, as in the list of own cards", () => {
  const { ctx, result } = cardsFor([currentAccount], {
    ...unknownCardsPatch([], ["ing-betaalpas"]),
    mainCardKey: { value: "ing-pas", source: "stated", at: AS_OF },
  });
  expect(result.figures.mainCardSource).toBe("chosen");
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-card-main-line")!.textContent).toContain("Main card: ING betaalpas");
  unmount();
});

test("the header total is the listed known fees and 'not counted' the listed unknowns", () => {
  const { ctx, result } = cardsFor(
    [],
    unknownCardsPatch(["american-express-gold-card", "other", "gone"]),
  );
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-headline-cards")!.textContent).toBe(
    "€240.00 a year in card fees · 2 not counted",
  );
  expect(qa(c, "plan-cards-own-row")).toHaveLength(3);
  unmount();
});

test("unknown stated id renders a flagged fallback", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch(["no-longer-in-catalogue"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-cards-own")!.textContent).toContain("Unknown card");
  expect(q(c, "plan-cards-other-flag")).not.toBeNull();
  expect(c.textContent).not.toContain("no-longer-in-catalogue");
  unmount();
});

test("the cards section has no table, no 'above/below' pointer to a comparison that is not there, no second total", () => {
  const { ctx, result } = cardsFor(
    [],
    unknownCardsPatch(["american-express-gold-card", "other"], ["abn-amro-betaalpas"]),
  );
  for (const l of ["en", "nl"] as const) {
    setLocale(l);
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    const own = q(c, "plan-cards-own")!;
    const text = c.textContent!;
    expect(c.querySelector("table")).toBeNull();
    expect(text).not.toMatch(/hieronder|hierboven|\bbelow\b|\babove\b/i);
    expect(text).not.toMatch(/Daarbovenop|On top of that|Ook opgegeven|Also stated/);
    expect(own.querySelector("h4")!.textContent).toBe(l === "en" ? "Your cards" : "Jouw kaarten");
    expect(q(c, "plan-cards-stated-total")).toBeNull();
    unmount();
  }
  setLocale("en");
});

test("catalogue conditions sit inside a closed details element, with the Dutch text intact", () => {
  const { ctx, result } = cardsFor([], unknownCardsPatch(["american-express-gold-card"]));
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const row = q(c, "plan-cards-own-row")!;
  const details = [...row.querySelectorAll("details")];
  expect(details.length).toBeGreaterThanOrEqual(2);
  for (const d of details) {
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")!.textContent).toContain("conditions");
    expect(d.querySelector("[lang='nl']")).not.toBeNull();
  }
  expect(
    details.some((d) => d.textContent!.includes("Wisselkoersopslag op het omgewisselde")),
  ).toBe(true);
  unmount();
});

test("card details editor: balance goes to the profile, points to the Punten store, and the form reopens filled", async () => {
  const { ctx, result } = cardsCtx();
  const store = richStore();
  const withCard: AdvisorProfileStore = {
    ...store,
    current: new AdvisorProfile({
      ...store.current,
      statedCards: { value: ["american-express-gold-card"], source: "stated", at: AS_OF },
    }),
  };
  const applied: AdvisorProfile[] = [];
  const saveRewards = vi.fn(async (_next: RewardsBalance[]) => {});
  const update = vi.fn(async (change: (p: AdvisorProfile) => AdvisorProfile) => {
    applied.push(change(withCard.current));
    return true;
  });
  const c = mount(
    <CardsSection
      result={result}
      ctx={{
        ...ctx,
        profile: { store: withCard, update, saveFailed: false },
        rewards: [],
        saveRewards,
      }}
    />,
  );
  openAll(c);
  const form = q(c, "plan-card-details")!;
  expect(form.textContent!.match(/Leave a card empty/g)).toHaveLength(1);
  const input = (re: RegExp) =>
    [...form.querySelectorAll<HTMLLabelElement>("label")].find((l) => re.test(l.textContent ?? ""))!
      .control as HTMLInputElement;
  typeInto(input(/Outstanding balance/), "2000");
  await click(
    [...form.querySelectorAll<HTMLButtonElement>("[role='radio']")].find(
      (b) => b.textContent === "No, part of it stays",
    )!,
  );
  typeInto(input(/Interest on the outstanding/), "12");
  typeInto(input(/Points balance/), "9000");
  await click(form.querySelector<HTMLButtonElement>("button[type='submit']")!);
  expect(applied[0]!.cardBalances?.value).toEqual([
    { cardId: "american-express-gold-card", balanceCents: 200_000, paysInFull: false, ratePct: 12 },
  ]);
  expect(saveRewards).toHaveBeenCalledTimes(1);
  expect(saveRewards.mock.calls[0]![0]).toEqual([
    expect.objectContaining({ id: "american express membership rewards", points: 9000 }),
  ]);
  expect(q(c, "plan-card-details-status")!.textContent).toBe("Saved.");
});

test("card details editor without stated credit cards points back to the intake", () => {
  const { ctx, result } = cardsCtx();
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(c.textContent).toContain("Say which credit cards you have in the intake first.");
});

test("lines of a card ranked on the stated spend say they are estimated from the answers", () => {
  const { ctx, result } = cardsFor([], statedPatch);
  const net = {
    cardKey: "stated:ing-creditcard",
    name: "ING creditcard",
    spendCents: 600_000,
    earnedCents: 6000,
    feeShareCents: 0,
    netCents: 4200,
    fxFeeCents: 1800,
    cashbackTier: "measured",
    pointsEarned: null,
    pointsValueRange: null,
    net: { kind: "net", netCents: 4200, costCents: 1800 },
  } as unknown as (typeof result.figures.nets)[number];
  const stated = { ...result, figures: { ...result.figures, nets: [net] } };
  const c = mount(<CardsSection result={stated} ctx={ctx} />);
  openAll(c);
  const text = c.textContent ?? "";
  expect(text).toContain("foreign currency fees");
  expect(text).toContain("(estimated from your answers).");
  expect(text).not.toContain("Without spending on the card, no net value can be calculated");
  // The advice block has its own "Nothing has been estimated"; a stated-spend estimate must not sit next to it elsewhere.
  expect(scanText(c, "en")).not.toContain("Nothing has been estimated");
  unmount();
});

/** Named case 1: two credit cards (one stated, one linked) and three debit cards. */
function ownCardsCase1() {
  const acc = (key: string, bank: string, name: string, type: string, extra = {}): Account => ({
    key,
    iban: "",
    name,
    bank,
    entity: "Prive",
    currency: "EUR",
    balance: null,
    type,
    ...extra,
  });
  return cardsFor(
    [
      acc("a-amex", "American Express", "Business Gold Card", "Creditcard", {
        statedCardId: "american-express-business-gold-card",
      }),
      acc("a-ing", "ING", "Betaalrekening", "Betaalrekening"),
      acc("a-rev", "Revolut", "Betaalrekening", "Betaalrekening"),
      acc("a-t212", "Trading 212", "Card", "Betaalrekening"),
    ],
    {
      statedCards: { value: ["ing-creditcard"], source: "stated", at: AS_OF },
      statedRanges: {
        value: { spend: { lowCents: 300_000, highCents: 500_000 } },
        source: "stated",
        at: AS_OF,
      },
    },
    {},
    { assumptionOn: true, statedCreditIds: ["ing-creditcard"] },
  );
}

test("C2: the own-cards list shows the engine's facts, the header shows the fee total, and the gap lines print once", () => {
  const { ctx, result } = ownCardsCase1();
  // The expected figures come from the catalogue rows, so a weekly refresh does not break this test.
  const entry = (id: string) => CATALOGUE_ENTRIES.find((e) => e.id === id)!;
  const yearlyFee = (id: string) => accountFees([entry(id)])[0]?.amount.perYearCents ?? null;
  const ingFee = yearlyFee("ing-creditcard")!;
  const amexFee = yearlyFee("american-express-business-gold-card")!;
  const crit = result.figures.criteria;
  expect(crit).toHaveLength(5);
  const known = crit.flatMap((r) => (r.annualFee.cents === null ? [] : [r.annualFee.cents]));
  expect(known).toEqual(expect.arrayContaining([ingFee, amexFee]));
  const en = planFmt("en");
  const total = known.reduce((x, y) => x + y, 0);
  const left = crit.length - known.length;
  expect(cardsCopy.en.headline(result.figures, en)).toBe(
    `${en.eurExact(total)} a year in card fees${left > 0 ? ` · ${left} not counted` : ""}`,
  );
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const rows = qa(c, "plan-cards-own-row");
  const ing = rows.find((r) => r.textContent!.startsWith("ING creditcard"))!;
  expect(ing.textContent).toContain(en.eurExact(ingFee));
  expect(ing.textContent).toContain("Cashback: ");
  // a gap is a small flag on the value, a known figure has none
  expect(ing.querySelector("[data-testid='plan-cards-gap-annualFee']")).toBeNull();
  expect(ing.querySelector("[data-testid='plan-cards-gap-cashback']")).toBeNull();
  const revolut = rows.find((r) => r.textContent!.startsWith("Revolut"))!;
  expect(revolut.querySelector("[data-testid='plan-cards-gap-annualFee']")).not.toBeNull();
  expect(revolut.querySelector("[data-testid='plan-cards-gap-cashback']")).not.toBeNull();
  // the header on screen is the list's own total: a card the bank prices inside its package
  // is a known zero, so it leaves the "not counted" count
  const included = qa(c, "plan-cards-fee-included").length;
  expect(included).toBeGreaterThan(0);
  expect(q(c, "plan-headline-cards")!.textContent).toBe(
    cardsCopy.en.headline(
      { ...result.figures, heldFeeYearCents: total, heldFeeNotCounted: left - included },
      en,
    ),
  );
  // one line names every card without a net value; no per-card "cannot be calculated" lines
  const text = c.textContent!;
  expect(text.match(/No net value calculated/g)).toHaveLength(1);
  expect(text).not.toContain("the break-even amount cannot be calculated");
  expect(text).not.toContain("the cashback is unknown, so no net value has been calculated");
  // the calculation sentences are printed once each
  const calc = qa(c, "plan-part-howCalculated")[0]!;
  const li = [...calc.querySelectorAll("li")].map((l) => l.textContent);
  expect(new Set(li).size).toBe(li.length);
  unmount();
});

/** Header total shown: a connected credit card with a known fee plus stated credit cards. */
function headerShownCase(patch: Record<string, unknown>, statedCredit: string[]) {
  const amex: Account = {
    ...currentAccount,
    key: "a-amex",
    bank: "American Express",
    name: "Business Gold Card",
    type: "Creditcard",
    statedCardId: "american-express-business-gold-card",
  };
  const made = cardsFor(
    [amex],
    { statedCards: { value: statedCredit, source: "stated", at: AS_OF }, ...patch },
    {},
    { statedCreditIds: statedCredit },
  );
  expect(made.result.figures.heldFeeYearCents).not.toBeNull();
  return made;
}
const debitPatch = (ids: string[]) => ({
  statedDebitCards: { value: ids, source: "stated", at: AS_OF },
});

test("header total shown, credit cards only: no separate total line anywhere", () => {
  const { ctx, result } = headerShownCase({}, ["ing-creditcard"]);
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-headline-cards")!.textContent).toContain("a year in card fees");
  expect(q(c, "plan-cards-own")).not.toBeNull();
  expect(q(c, "plan-cards-stated-total")).toBeNull();
  unmount();
});

test("header total + stated debit card with a known fee: the header counts it, once", () => {
  const base = headerShownCase({}, ["ing-creditcard"]).result.figures.heldFeeYearCents!;
  const { ctx, result } = headerShownCase(debitPatch(["abn-amro-betaalpas"]), ["ing-creditcard"]);
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  const en = planFmt("en");
  const header = q(c, "plan-headline-cards")!.textContent!;
  const abnFee = yearlyFee(CATALOGUE_ENTRIES.find((e) => e.id === "abn-amro-betaalpas")!)!.value;
  expect(header.startsWith(`${en.eurExact(base + abnFee)} a year in card fees`)).toBe(true);
  expect(c.textContent!.match(/a year in card fees/g)).toHaveLength(1);
  expect(c.textContent).not.toContain("On top of that");
  unmount();
});

test("header total + stated 'other' card: one more card is not counted", () => {
  const baseLeft = headerShownCase({}, ["ing-creditcard"]).result.figures.heldFeeNotCounted;
  const { ctx, result } = headerShownCase(debitPatch(["other"]), ["ing-creditcard"]);
  const c = mount(<CardsSection result={result} ctx={ctx} />);
  openAll(c);
  expect(q(c, "plan-headline-cards")!.textContent).toContain(`${baseLeft + 1} not counted`);
  unmount();
});

describe("one foreign line", () => {
  test("the old held-cards abroad line no longer renders next to the role line", () => {
    const { ctx, result } = cardsCtx();
    const held: HeldForeign = {
      cheapest: { name: "Broker", pct: 0.5, conditional: false },
      main: { name: "Bank", pct: 1.4, conditional: false },
      unknownCount: 1,
      statedCount: 1,
      blocker: { name: "Revolut", pct: null, factPct: null, unnamed: false },
      saving: { annualCents: 2700 },
      spendOnDearer: false,
      mainAmongMeasured: false,
    };
    const c = mount(
      <CardsSection
        result={
          {
            ...result,
            figures: { ...result.figures, heldForeign: held },
          } as SectionResult<CardsFigures>
        }
        ctx={ctx}
      />,
    );
    openAll(c);
    expect(q(c, "plan-held-foreign")).toBeNull();
    unmount();
  });
});

describe("the verdict block opens the cards section", () => {
  const cv = (value: number, extra: Record<string, unknown> = {}) => ({
    value,
    route: "provider-page",
    sourceUrl: "https://example.test/bron",
    checkedAt: "2026-08-20",
    conditions: null,
    conditionsKnown: true,
    ...extra,
  });
  const card = (id: string, fee: number, ppe = 0) => ({
    id,
    product: id,
    kind: "creditcard",
    fields: {
      accountFee: cv(fee, { period: "jaar" }),
      fxFeePct: cv(0),
      pointsPerEuro: cv(ppe),
      cashbackPct: cv(0),
    },
  });
  // The price ING Creditcard is sold with is read from its own catalogue row.
  const PACKAGE = { ...card("ing-oranjepakket", 48), kind: "betaalpakket" };
  const open = (catalogue: unknown[]) => {
    const { ctx, result } = cardsFor([], statedPatch, { catalogue });
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    return c;
  };

  test("it is the first element of the figures part, above the stated cards, with one basis line", () => {
    const c = open([card("ing-creditcard", 100), card("cheap-card", 0), PACKAGE]);
    const figures = q(c, "plan-part-figures")!;
    const first = figures.querySelector(":scope > div")!.firstElementChild!;
    expect(first.getAttribute("data-testid")).toBe("plan-card-verdictblock");
    const stated = q(c, "plan-cards-own")!;
    expect(first.compareDocumentPosition(stated) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q(first as HTMLElement, "plan-card-verdict")!.textContent).toContain(
      "Switch to cheap-card",
    );
    // The basis shows once in the whole section.
    expect(qa(c, "plan-card-basis-stated").length + qa(c, "plan-card-basis-measured").length).toBe(
      1,
    );
    // Under the comparison heading, not above the card facts.
    expect(qa(c, "plan-card-verdict")).toHaveLength(1);
    unmount();
  });

  test("a gain on reference points alone reads as good enough, with the better card as one line", () => {
    const c = open([card("ing-creditcard", 0), card("american-express-blue-card", 0, 2), PACKAGE]);
    const block = q(c, "plan-card-verdictblock")!;
    expect(q(block, "plan-card-verdict")!.textContent).toBe("Your cards are good enough.");
    expect(q(block, "plan-card-verdict-option")!.textContent).toMatch(
      /american-express-blue-card would earn about .* a year more; that depends on what a point is worth to you\./,
    );
    // The collapsed header does not change with the verdict.
    expect(q(c, "plan-headline-cards")).not.toBeNull();
    unmount();
  });
});

describe("the fee cell of a listed card", () => {
  const pas = (o: Partial<Account> = {}): Account => ({
    key: "pas",
    iban: "",
    name: "Mijn pas",
    bank: "Onbekend",
    entity: "Prive",
    currency: "EUR",
    balance: null,
    type: "Betaalrekening",
    ...o,
  });
  const withAccount = (a: Account, saveCardFee?: PlanCtx["saveCardFee"]) => {
    const { ctx, result } = cardsCtx();
    ctx.accounts = [a];
    if (saveCardFee !== undefined) ctx.saveCardFee = saveCardFee;
    const unknown = { ...crit("Mijn pas", null), cardKey: "pas", held: true };
    return {
      ctx,
      result: {
        ...result,
        figures: { ...result.figures, criteria: [unknown] },
      } as SectionResult<CardsFigures>,
    };
  };
  const feeText = (c: HTMLElement) => q(c, "plan-cards-own-row")!.querySelector("dl")!.textContent!;

  test("a card the bank prices inside its package says so and shows no fee or flag", () => {
    setLocale("en");
    const { ctx, result } = withAccount(pas({ statedCardId: "ing-betaalpas" }));
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    expect(q(c, "plan-cards-fee-included")!.textContent).toContain("included in your bank package");
    expect(q(c, "plan-cards-gap-annualFee")).toBeNull();
    expect(feeText(c)).not.toMatch(/€/);
    unmount();
  });

  test("the same in Dutch", () => {
    setLocale("nl");
    const { ctx, result } = withAccount(pas({ statedCardId: "ing-betaalpas" }));
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    expect(q(c, "plan-cards-fee-included")!.textContent).toContain("inbegrepen in je betaalpakket");
    unmount();
  });

  test("an unknown fee is a clickable flag; typing a fee saves it on the account", async () => {
    setLocale("en");
    const save = vi.fn(async () => {});
    const { ctx, result } = withAccount(pas(), save);
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    const flag = q(c, "plan-cards-gap-annualFee")!;
    expect(flag.tagName).toBe("BUTTON");
    expect(flag.textContent).toContain("Fee unknown");
    await click(flag);
    const input = q(c, "plan-cards-fee-input") as HTMLInputElement;
    typeInto(input, "12,50");
    await act(async () => {
      input.blur();
    });
    expect(save).toHaveBeenCalledWith("pas", 1250);
    unmount();
  });

  test("a typed fee shows with the set-by-you marker", () => {
    setLocale("en");
    const { ctx, result } = withAccount(
      pas({ annualFeeCents: 1250 }),
      vi.fn(async () => {}),
    );
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    expect(feeText(c)).toContain("12.50");
    expect(feeText(c)).toContain("entered by you");
    expect(q(c, "plan-cards-gap-annualFee")).toBeNull();
    unmount();
  });

  test("without a writer the unknown fee is a flag that opens its sentence", () => {
    setLocale("en");
    const { ctx, result } = withAccount(pas());
    const c = mount(<CardsSection result={result} ctx={ctx} />);
    openAll(c);
    expect(q(c, "plan-cards-gap-annualFee")!.textContent).toContain("Fee unknown");
    expect(q(c, "plan-cards-fee-input")).toBeNull();
    unmount();
  });
});

describe("CardsSection reference note next to the pay caveat", () => {
  const cv = (value: number, extra: Record<string, unknown> = {}) => ({
    value,
    route: "provider-page" as const,
    sourceUrl: "https://example.test/bron",
    checkedAt: "2026-08-20",
    conditions: null,
    conditionsKnown: true,
    ...extra,
  });
  const entry = (id: string, ppe: number) =>
    ({
      id,
      product: id.toUpperCase(),
      kind: "creditcard",
      fields: {
        accountFee: cv(0, { period: "jaar" }),
        fxFeePct: cv(0),
        pointsPerEuro: cv(ppe),
        cashbackPct: cv(0),
      },
    }) as never;
  const advice = () =>
    computeCardAdvice({
      spend: { windowCents: 1_200_000, months: 12, foreignCents: 0, excludedForeignCount: 0 },
      catalogue: [entry("held-card", 0), entry("american-express-test-card", 2)],
      heldIds: ["held-card"],
      hasOtherCard: false,
      cardBalances: [],
      cardRepayment: null,
      rewards: [],
      preferences: emptyPlanPreferences(),
      rates: [],
      buffer: null,
      asOf: AS_OF,
    });
  const render = (a: ReturnType<typeof advice>) => {
    const { ctx, result } = cardsCtx();
    const roles = deriveCardRoles({
      advice: a,
      foreign: { kind: "unknown", reason: "main-rate" },
      cardInUseId: "held-card",
      switchTargetFxConditional: false,
    });
    const r = {
      ...result,
      figures: { ...result.figures, advice: a, roles },
    } as SectionResult<CardsFigures>;
    const c = mount(<CardsSection result={r} ctx={ctx} />);
    openAll(c);
    return c;
  };

  test("caveat from the reference value: the reference note is hidden", () => {
    const a = advice();
    expect(a.verdict).toMatchObject({ kind: "keep", referenceOnly: true });
    const c = render(a);
    expect(q(c, "plan-card-role-pay-caveat")).not.toBeNull();
    expect(qa(c, "plan-card-flag-reference")).toHaveLength(0);
    unmount();
  });

  test("caveat from pointsNotValued only: the reference note is still shown", () => {
    const base = advice();
    const a = {
      ...base,
      verdict: { ...base.verdict, referenceOnly: false, pointsNotValued: true },
    } as unknown as typeof base;
    const c = render(a);
    expect(q(c, "plan-card-role-pay-caveat")).not.toBeNull();
    expect(qa(c, "plan-card-flag-reference").length).toBeGreaterThan(0);
    unmount();
  });
});
