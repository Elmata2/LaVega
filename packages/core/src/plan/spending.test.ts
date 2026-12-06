import { describe, expect, test } from "vitest";
import { mkAccount, mkTx } from "../advisor/testkit.js";
import { MIN_HISTORY_PERIODS } from "../spendPercentile.js";
import { buildFactSheet } from "./factsheet.js";
import { budgetPeriodFromLimits } from "../budget.js";
import { emptyPlanPreferences } from "./preferences.js";
import { SPENDING_CALC_IDS, computeSpending, spendHistory } from "./spending.js";
import { AS_OF, planInput } from "./testkit.js";
import type { PlanInput } from "./types.js";
import { ownAccounts } from "../views.js";
import type { Tx } from "../model.js";

const ALL = ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
const ACC = (o = {}) => mkAccount("A1", { balance: 0, balanceDate: "2026-10-20", ...o });

/** Salary on day 2 and one spend per month; `amounts` is oldest-first, one per month. */
function history(amounts: number[], cat = "Boodschappen", key = "A1"): Tx[] {
  const months = ALL.slice(ALL.length - amounts.length);
  return months.flatMap((m, k) => [
    mkTx("Employer", `${m}-02`, 3000, { accountKey: key, category: "Salaris" }),
    mkTx("Shop", `${m}-15`, -amounts[k]!, { accountKey: key, category: cat }),
  ]);
}
const run = (txs: Tx[], over: Partial<PlanInput> = {}) =>
  computeSpending(planInput({ accounts: [ACC()], txs, ...over }));
const hist = (txs: Tx[], over = {}) => {
  const accounts = [ACC()];
  return spendHistory({
    txs,
    accounts,
    entityProfiles: [],
    rules: [],
    own: ownAccounts(accounts),
    asOf: AS_OF,
    mode: "separate",
    fxHistory: {},
    movedCategories: new Set(),
    ...over,
  });
};

describe("spendHistory", () => {
  test("full months only, newest unbroken run, asOf's own month dropped", () => {
    const txs = [
      ...history([100, 100, 100]),
      mkTx("Shop", "2026-10-03", -50, { category: "Boodschappen" }),
    ];
    const h = hist(txs);
    expect(h.months).toEqual(["2026-07", "2026-08", "2026-09"]);
    expect(h.byCategory.get("Boodschappen")!.get("2026-09")).toBe(10_000);
    expect(h.byCategory.get("Boodschappen")!.has("2026-10")).toBe(false);
  });

  test("personal scope only, moved categories dropped, incoming ignored", () => {
    const biz = mkAccount("B1", { entity: "BV1", balance: 0, balanceDate: "2026-10-20" });
    const personal = ACC();
    const txs = [
      ...history([100, 100, 100]),
      ...history([999, 999, 999], "Boodschappen", "B1"),
      mkTx("Own", "2026-09-10", -777, { category: "Eigen overboeking" }),
    ];
    const h = spendHistory({
      txs,
      accounts: [personal, biz],
      entityProfiles: [{ entity: "BV1", scope: "business" }],
      rules: [],
      own: ownAccounts([personal, biz]),
      asOf: AS_OF,
      mode: "separate",
      fxHistory: {},
      movedCategories: new Set(["Eigen overboeking"]),
    });
    expect(h.byCategory.get("Boodschappen")!.get("2026-09")).toBe(10_000);
    expect(h.byCategory.has("Eigen overboeking")).toBe(false);
    expect(h.byCategory.has("Salaris")).toBe(false);
  });

  test("foreign rows: separate mode excludes and counts; convert without a rate excludes, with a rate converts", () => {
    const usd = (d: string) => mkTx("Shop", d, -110, { currency: "USD", category: "Reizen" });
    const txs = [...history([100, 100, 100]), usd("2026-09-12"), usd("2026-08-12")];
    const sep = hist(txs);
    expect(sep.excludedForeignCount).toBe(2);
    expect(sep.byCategory.has("Reizen")).toBe(false);
    const noRate = hist(txs, { mode: "convert" });
    expect(noRate.excludedForeignCount).toBe(2);
    const rated = hist(txs, {
      mode: "convert",
      fxHistory: { USD: { "2026-09-12": 1.1, "2026-08-12": 1.1 } },
    });
    expect(rated.excludedForeignCount).toBe(0);
    expect(rated.byCategory.get("Reizen")!.get("2026-09")).toBe(10_000);
  });

  test("foreignCents totals the converted foreign rows that were kept, and only those", () => {
    const usd = (d: string) => mkTx("Shop", d, -110, { currency: "USD", category: "Reizen" });
    const txs = [...history([100, 100, 100]), usd("2026-09-12"), usd("2026-08-12")];
    expect(hist(txs).foreignCents).toBe(0);
    const rated = hist(txs, {
      mode: "convert",
      fxHistory: { USD: { "2026-09-12": 1.1, "2026-08-12": 1.1 } },
    });
    expect(rated.foreignCents).toBe(20_000);
    const skipped = hist(txs, {
      mode: "convert",
      fxHistory: { USD: { "2026-09-12": 1.1, "2026-08-12": 1.1 } },
      skip: (t: Tx) => t.currency === "USD",
    });
    expect(skipped.foreignCents).toBe(0);
  });

  test("accountKeys filters to those accounts; windowMonths keeps the newest", () => {
    const a1 = ACC();
    const a2 = mkAccount("C2", { balance: 0, balanceDate: "2026-10-20" });
    const txs = [
      ...history([100, 100, 100, 100]),
      ...history([500, 500, 500, 500], "Reizen", "C2"),
    ];
    const base = {
      txs,
      accounts: [a1, a2],
      entityProfiles: [],
      rules: [],
      own: ownAccounts([a1, a2]),
      asOf: AS_OF,
      mode: "separate" as const,
      fxHistory: {},
      movedCategories: new Set<string>(),
    };
    const only = spendHistory({ ...base, accountKeys: new Set(["C2"]) });
    expect([...only.byCategory.keys()]).toEqual(["Reizen"]);
    const two = spendHistory({ ...base, windowMonths: 2 });
    expect(two.months).toEqual(["2026-08", "2026-09"]);
  });
});

describe("coverage and staleness", () => {
  const A2 = (o = {}) => mkAccount("A2", { balance: 0, balanceDate: "2026-04-30", ...o });
  const longHistory = ALL.flatMap((m) => [
    mkTx("Employer", `${m}-02`, 3000, { category: "Salaris" }),
    mkTx("Shop", `${m}-15`, -100, { category: "Boodschappen" }),
  ]);
  const stoppedA2 = [
    mkTx("Shop", "2026-03-10", -50, { accountKey: "A2", category: "Boodschappen" }),
    mkTx("Shop", "2026-04-10", -50, { accountKey: "A2", category: "Boodschappen" }),
  ];

  test("a current account that stopped in April blocks September: not-enough-data, missing names it", () => {
    const r = computeSpending(
      planInput({ accounts: [ACC(), A2()], txs: [...longHistory, ...stoppedA2] }),
    );
    expect(r.status).toBe("not-enough-data");
    expect(r.statusReason.key).toBe("data-stale");
    expect(r.missing).toEqual([{ kind: "account-stale", action: "connect-bank", ref: "A2" }]);
    expect(r.headline).toBeNull();
    expect(r.facts).toEqual([]);
    expect(r.figures.lastMonth).toBe("2026-04");
    expect(r.figures.firstMonth).toBe("2026-04");
  });

  test("the same stopped account as a savings account does not count", () => {
    const sav = A2({ type: "Spaarrekening" });
    const r = computeSpending(
      planInput({ accounts: [ACC(), sav], txs: [...longHistory, ...stoppedA2] }),
    );
    expect(r.figures.lastMonth).toBe("2026-09");
    expect(r.figures.firstMonth).toBe("2026-03");
    expect(r.status).toBe("on-track");
    expect(r.flat["spend_last_month"]).toEqual({ unit: "date", value: "2026-09-30" });
    expect(r.flat["spend_first_month"]).toEqual({ unit: "date", value: "2026-03-01" });
  });

  test("fresh data: lastMonth is the month before asOf", () => {
    const r = run(history([1, 2, 3, 4, 5, 6, 7].map((x) => x * 100)));
    expect(r.figures.firstMonth).toBe("2026-03");
    expect(r.figures.lastMonth).toBe("2026-09");
  });

  test("foreign rows excluded are counted in figures, flat and calc", () => {
    const usd = mkTx("Shop", "2026-09-12", -110, { currency: "USD", category: "Reizen" });
    const r = run([...history([100, 100, 100, 100, 100, 100, 100]), usd]);
    expect(r.figures.excludedForeignCount).toBe(1);
    expect(r.flat["spend_foreign_excluded"]).toEqual({ unit: "count", value: 1 });
    expect(r.calc.find((c) => c.id === "spend-months")!.inputs["foreign_excluded"]).toEqual({
      unit: "count",
      value: 1,
    });
  });
});

describe("computeSpending", () => {
  test("5 months: not-enough-data, totals present, percentile null with te-weinig-geschiedenis", () => {
    const r = run(history([100, 100, 100, 100, 100]));
    expect(r.figures.months).toBe(5);
    expect(r.status).toBe("not-enough-data");
    expect(r.statusReason.key).toBe("history-short-6m");
    expect(r.missing).toEqual([{ kind: "history-6m", action: "connect-bank" }]);
    const row = r.figures.rows[0]!;
    expect(row.lastMonthCents).toBe(10_000);
    expect(row.percentile).toBeNull();
    expect(row.percentileReason).toBe("te-weinig-geschiedenis");
    expect(r.headline).toEqual({ unit: "cents", value: 10_000 });
  });

  test(`${MIN_HISTORY_PERIODS} months is still not-enough-data: percentiles need ${MIN_HISTORY_PERIODS + 1}`, () => {
    const r = run(history([100, 200, 300, 400, 500, 600]));
    expect(r.figures.months).toBe(6);
    expect(r.status).toBe("not-enough-data");
    expect(r.statusReason.key).toBe("history-short-6m");
    expect(r.figures.rows[0]!.percentile).toBeNull();
    expect(r.figures.rows[0]!.percentileReason).toBe("te-weinig-geschiedenis");
  });

  test("7 months: on-track and the percentile comes from categorySpendPercentiles (highest of 6 earlier -> 6/6)", () => {
    const r = run(history([100, 200, 300, 400, 500, 600, 700]));
    const row = r.figures.rows[0]!;
    expect(row.percentile).toBe(1);
    expect(r.status).toBe("on-track");
    expect(row.percentileReason).toBeNull();
    expect(r.calc.map((c) => c.id)).toContain("spend-percentile");
  });

  test("last month, 3-month average, 12-month median over only the months present, trend6", () => {
    const r = run(history([100, 100, 100, 100, 100, 200, 400]));
    const row = r.figures.rows[0]!;
    expect(row.lastMonthCents).toBe(40_000);
    expect(row.avg3Cents).toBe(Math.round((10_000 + 20_000 + 40_000) / 3));
    expect(row.median12Cents).toBe(10_000);
    expect(row.trend6).toEqual([10_000, 10_000, 10_000, 10_000, 20_000, 40_000]);
    const months = r.calc.find((c) => c.id === "spend-months")!;
    expect(months.inputs["categories_in_facts"]).toEqual({ unit: "count", value: 1 });
    const step = r.calc.find((c) => c.id === "spend-median")!;
    expect(step.inputs["months_used"]).toEqual({ unit: "count", value: 7 });
  });

  test("limit 400: 420 then 410 -> overLimitMonths 2 -> attention; 420 then 390 -> 0", () => {
    const prefs = emptyPlanPreferences();
    (prefs.categoryLimits as Mut)["Boodschappen"] = { cents: 40_000, at: "2026-10-01" };
    const base = [300, 300, 300, 300, 300];
    const over = run(history([...base, 420, 410]), { preferences: prefs });
    expect(over.figures.rows[0]!.overLimitMonths).toBe(2);
    expect(over.figures.rows[0]!.limitCents).toBe(40_000);
    expect(over.status).toBe("attention");
    expect(over.statusReason.key).toBe("over-limit");
    expect(over.statusReason.params).toEqual({ months: 2 });
    // six months over: the headline carries the same run the row shows
    const long = run(history([300, 420, 410, 430, 440, 450, 460]), { preferences: prefs });
    expect(long.figures.rows[0]!.overLimitMonths).toBe(6);
    expect(long.statusReason.params).toEqual({ months: 6 });
    const ok = run(history([...base, 420, 390]), { preferences: prefs });
    expect(ok.figures.rows[0]!.overLimitMonths).toBe(0);
    expect(ok.status).toBe("on-track");
    expect(ok.statusReason.key).toBe("within-limits");
  });

  test("short history keeps not-enough-data even when a limit is exceeded", () => {
    const prefs = emptyPlanPreferences();
    (prefs.categoryLimits as Mut)["Boodschappen"] = { cents: 100, at: "2026-10-01" };
    const r = run(history([500, 500, 500]), { preferences: prefs });
    expect(r.status).toBe("not-enough-data");
    expect(r.figures.rows[0]!.overLimitMonths).toBe(3);
  });

  test("no limits and 6+ months -> on-track no-limits; benchmark null; link constant", () => {
    const r = run(history([1, 2, 3, 4, 5, 6, 7].map((x) => x * 100)));
    expect(r.statusReason.key).toBe("no-limits");
    expect(r.figures.externalBenchmark).toBeNull();
    expect(r.figures.budgetAdviceLink).toBe("nibud-persoonlijk-budgetadvies");
  });

  test("no data: months 0, headline null, not-enough-data", () => {
    const r = computeSpending(planInput());
    expect(r.figures.months).toBe(0);
    expect(r.headline).toBeNull();
    expect(r.status).toBe("not-enough-data");
  });

  test("every output is an integer cent; calc ids are declared", () => {
    const r = run(history([101, 203, 307, 401, 509, 601, 703]));
    for (const row of r.figures.rows) {
      for (const v of [row.lastMonthCents, row.avg3Cents, row.median12Cents!, ...row.trend6])
        expect(Number.isInteger(v)).toBe(true);
    }
    for (const c of r.calc) expect(SPENDING_CALC_IDS).toContain(c.id);
  });

  test("fact ids: category names are hashed and the whole set passes buildFactSheet", () => {
    const prefs = emptyPlanPreferences();
    (prefs.categoryLimits as Mut)["Boodschappen & Zo"] = { cents: 20_000, at: "2026-10-01" };
    const r = run(
      history(
        [100, 200, 300, 400, 500, 600, 700].map((x) => x * 100),
        "Boodschappen & Zo",
      ),
      {
        preferences: prefs,
      },
    );
    expect(r.facts.length).toBeGreaterThanOrEqual(4);
    expect(r.facts.some((f) => /boodschappen|zo/i.test(f.factId))).toBe(false);
    expect(() => buildFactSheet(r.facts, { locale: "nl", asOf: AS_OF })).not.toThrow();
    const kinds = new Set(r.facts.map((f) => f.factId.split(":")[0]));
    expect(kinds).toEqual(
      new Set(["spend_last_month", "spend_median12", "spend_trend", "spend_over_limit"]),
    );
    const over = r.facts.find((f) => f.factId.startsWith("spend_over_limit"))!;
    expect(over.polarity).toBe("negative");
    expect(over.mustMention).toBe(false);
    const trend = r.facts.find((f) => f.factId.startsWith("spend_trend"))!;
    expect(trend.trend?.direction).toBe("up");
  });
});

type Mut = Record<string, { cents: number; at: string }>;

describe("budget envelopes in the spending section", () => {
  type MutPrefs = { categoryLimits: Record<string, { cents: number; at: string }> };

  test("legacy limits become the first envelope and the existing totals do not move", () => {
    const prefs = emptyPlanPreferences();
    (prefs.categoryLimits as unknown as MutPrefs["categoryLimits"])["Boodschappen"] = {
      cents: 40_000,
      at: "2026-10-02",
    };
    const txs = history([100, 200, 300, 400, 500, 600, 700].map((x) => x * 100));
    const legacy = run(txs, { preferences: prefs });
    const stored = run(txs, {
      preferences: prefs,
      budgetPeriods: [budgetPeriodFromLimits(prefs.categoryLimits)!],
    });
    // Reading the stored lines instead of the legacy limits is the same plan:
    // no existing total, row or status moves because a budget exists.
    expect(stored.flat).toEqual(legacy.flat);
    expect(stored.status).toBe(legacy.status);
    expect(stored.statusReason).toEqual(legacy.statusReason);
    expect(stored.figures.rows).toEqual(legacy.figures.rows);
    expect(stored.figures.budget).toEqual(legacy.figures.budget);
    const b = stored.figures.budget!;
    expect(b.month).toBe("2026-10");
    expect(b.budgetedSpendingCents).toBe(40_000);
    expect(b.allocatedCents).toBe(40_000);
    expect(b.availableToAllocateCents).toBe(0);
    expect(b.topLevel.map((l) => l.category)).toEqual(["Boodschappen"]);
    expect(b.billsReservedCents).toBeNull();
  });

  test("a stored chain reads the current month with the surplus carried in", () => {
    const prefs = emptyPlanPreferences();
    const periods = [
      {
        month: "2026-09",
        currency: "EUR",
        budgetedSpendingCents: 30_000,
        rollover: true,
        billsReservedCents: null,
        lines: [{ category: "Boodschappen", allocationCents: 30_000, rollover: true }],
      },
      {
        month: "2026-10",
        currency: "EUR",
        budgetedSpendingCents: 30_000,
        rollover: true,
        billsReservedCents: null,
        lines: [{ category: "Boodschappen", allocationCents: 30_000, rollover: true }],
      },
    ];
    // 2026-09 spend is 70_000? keep it under the allocation so September carries.
    const txs = [
      ...history([100, 100, 100, 100, 100, 100, 100]),
      mkTx("Shop", "2026-10-09", -120, { category: "Boodschappen" }),
    ];
    const r = run(txs, { preferences: prefs, budgetPeriods: periods });
    const b = r.figures.budget!;
    expect(b.month).toBe("2026-10");
    // September: 10_000 spent of 30_000 -> 20_000 carried into October.
    expect(b.carryInCents).toBe(20_000);
    expect(b.topLevel[0]!.availableCents).toBe(50_000);
    expect(b.topLevel[0]!.actualCents).toBe(12_000);
    expect(b.topLevel[0]!.remainingCents).toBe(38_000);
    expect(b.topLevel[0]!.carryOutCents).toBe(38_000);
  });

  test("grouped children roll up once; an ungrouped category stays top-level", () => {
    const prefs = emptyPlanPreferences();
    const txs = [
      ...history([100, 100, 100, 100, 100, 100, 100], "Boodschappen"),
      mkTx("Train", "2026-10-05", -50, { category: "Vervoer" }),
    ];
    const r = run(txs, {
      preferences: prefs,
      budgetPeriods: [
        {
          month: "2026-10",
          currency: "EUR",
          budgetedSpendingCents: 40_000,
          rollover: true,
          billsReservedCents: null,
          lines: [
            { category: "Boodschappen", allocationCents: 25_000 },
            { category: "Vervoer", allocationCents: 15_000 },
          ],
        },
      ],
      categoryGroups: [{ name: "Huishouden", categories: ["Boodschappen"] }],
    });
    const b = r.figures.budget!;
    expect(b.groups.map((g) => g.name)).toEqual(["Huishouden"]);
    expect(b.topLevel.map((l) => l.category)).toEqual(["Vervoer"]);
    expect(b.groups[0]!.allocationCents).toBe(25_000);
    expect(b.allocatedCents).toBe(40_000);
    // The child carry and the top-level carry are disjoint.
    expect(b.groups[0]!.carryOutCents + b.topLevel.reduce((s, l) => s + l.carryOutCents, 0)).toBe(
      25_000 + (15_000 - 5_000),
    );
  });

  test("stale history shows no budget rather than a partial number", () => {
    const prefs = emptyPlanPreferences();
    (prefs.categoryLimits as unknown as MutPrefs["categoryLimits"])["Boodschappen"] = {
      cents: 40_000,
      at: "2026-10-02",
    };
    const stale = mkAccount("A1", { balance: 0, balanceDate: "2026-09-10" });
    const txs = history([100, 100, 100, 100, 100, 100, 100]);
    const r = computeSpending(planInput({ accounts: [stale], txs, preferences: prefs }));
    expect(r.status).toBe("not-enough-data");
    expect(r.figures.budget).toBeNull();
  });
});

describe("late-linked accounts", () => {
  const mrange = (from: string, n: number): string[] => {
    const [y, m] = from.split("-").map(Number) as [number, number];
    return Array.from({ length: n }, (_, i) => {
      const t = y * 12 + (m - 1) + i;
      return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
    });
  };
  const spend = (key: string, months: string[], eur: number): Tx[] =>
    months.map((m) => mkTx("Shop", `${m}-02`, -eur, { accountKey: key, category: "Boodschappen" }));
  const acc = (key: string, o = {}) =>
    mkAccount(key, { balance: 0, balanceDate: "2026-10-20", ...o });
  const run = (accounts: ReturnType<typeof acc>[], txs: Tx[], over = {}) =>
    spendHistory({
      txs,
      accounts,
      entityProfiles: [],
      rules: [],
      own: ownAccounts(accounts),
      asOf: AS_OF,
      mode: "separate",
      fxHistory: {},
      movedCategories: new Set(),
      lateAccounts: true,
      ...over,
    });
  const ELEVEN = mrange("2025-11", 11);
  const total = (h: ReturnType<typeof spendHistory>): number =>
    [...h.byCategory.values()].reduce(
      (n, per) => n + [...per.values()].reduce((a, b) => a + b, 0),
      0,
    );

  test("case 1: a card with three weeks of data does not veto eleven months; it is left out", () => {
    const txs = [
      ...spend("A", ELEVEN, 1000),
      mkTx("Shop", "2026-10-05", -100, { accountKey: "B", category: "Boodschappen" }),
    ];
    const h = run([acc("A"), acc("B", { type: "Creditcard" })], txs);
    expect(h.months).toEqual(ELEVEN);
    expect(h.leftOut).toEqual(["B"]);
  });

  test("case 2: a second account with four full months is required, nothing is left out", () => {
    const txs = [...spend("A", ELEVEN, 1000), ...spend("B", mrange("2026-06", 4), 300)];
    const h = run([acc("A"), acc("B")], txs);
    expect(h.months).toEqual(mrange("2026-06", 4));
    expect(h.leftOut).toEqual([]);
  });

  test("case 3: one account, control", () => {
    const h = run([acc("A")], spend("A", ELEVEN, 1000));
    expect(h.months).toEqual(ELEVEN);
    expect(h.leftOut).toEqual([]);
  });

  test("case 4: two accounts with two full months each stay short, nothing left out", () => {
    const m = mrange("2026-08", 2);
    const h = run([acc("A"), acc("B")], [...spend("A", m, 1000), ...spend("B", m, 300)]);
    expect(h.months).toEqual(m);
    expect(h.leftOut).toEqual([]);
  });

  test("case 5: an account that stopped is left out, the recent months are used", () => {
    const txs = [...spend("A", ELEVEN, 1000), ...spend("B", mrange("2026-01", 4), 300)];
    const h = run([acc("A"), acc("B", { balanceDate: "2026-04-30" })], txs);
    expect(h.months).toEqual(ELEVEN);
    expect(h.leftOut).toEqual(["B"]);
    expect(h.staleAccounts).toEqual(["B"]);
    // B's rows inside the window are still summed.
    expect(total(h)).toBe(11 * 100_000 + 4 * 30_000);
  });

  test("a stale main account does not hand the figure to a smaller live one", () => {
    const txs = [
      ...spend("A", mrange("2025-10", 11), 1000),
      ...spend("B", mrange("2026-06", 4), 300),
    ];
    const h = run([acc("A", { balanceDate: "2026-08-25" }), acc("B")], txs);
    expect(h.leftOut).toEqual([]);
    expect(h.months.length).toBeLessThan(3);
  });

  describe("a main account that is not yet synced for the last days of the month", () => {
    const AS_OF_DEC = "2026-12-06";
    const JAN_OCT = mrange("2026-01", 10);
    const main = (last: string) => [
      ...spend("A", JAN_OCT, 1000),
      mkTx("Shop", last, -50, { accountKey: "A", category: "Boodschappen" }),
    ];
    const lateAccounts = [
      mkTx("Shop", "2026-10-05", -100, { accountKey: "B", category: "Boodschappen" }),
      mkTx("Shop", "2026-11-10", -100, { accountKey: "B", category: "Boodschappen" }),
      mkTx("Shop", "2026-12-04", -100, { accountKey: "C", category: "Boodschappen" }),
    ];
    const accs = (last: string) => [
      acc("A", { balanceDate: last }),
      acc("B", { type: "Creditcard", balanceDate: "2026-12-05" }),
      acc("C", { balanceDate: "2026-12-05" }),
    ];
    const at = (last: string, asOf = AS_OF_DEC) =>
      run(accs(last), [...main(last), ...lateAccounts], { asOf });

    test("data five days short of the month end: the measured months stay, late accounts are left out", () => {
      const h = at("2026-11-25");
      expect(h.months).toEqual(JAN_OCT);
      expect(h.leftOut).toEqual(["B", "C"]);
    });

    test("the bound is 14 days before asOf: 14 days stays, 15 days does not", () => {
      expect(at("2026-11-22").months).toEqual(JAN_OCT);
      expect(at("2026-11-21").months.length).toBeLessThan(3);
    });

    test("the bound moves with asOf: the same last day late in the month is stopped, not unsynced", () => {
      const h = at("2026-11-25", "2026-12-28");
      expect(h.months.length).toBeLessThan(3);
      expect(h.leftOut).toEqual([]);
    });

    test("a fully synced main account late in the month still anchors the late accounts", () => {
      const txs = [
        ...spend("A", mrange("2026-01", 11), 1000),
        mkTx("Shop", "2026-11-30", -50, { accountKey: "A", category: "Boodschappen" }),
        ...lateAccounts,
      ];
      const h = run(accs("2026-11-30"), txs, { asOf: "2026-12-20" });
      expect(h.months).toEqual(mrange("2026-01", 11));
      expect(h.leftOut).toEqual(["B", "C"]);
    });

    describe("a left-out account that covers every picked month is not left out", () => {
      // BIG and SMALL share one import window; BIG stopped 21 days ago, SMALL 11.
      const twin = (key: string, last: string) => [
        ...spend(key, JAN_OCT, 1000),
        mkTx("Shop", last, -50, { accountKey: key, category: "Boodschappen" }),
      ];
      const shape = (bigLast: string, smallLast: string) =>
        run(
          [
            acc("BIG", { balanceDate: bigLast }),
            acc("SMALL", { balanceDate: smallLast }),
            acc("B", { type: "Creditcard", balanceDate: "2026-12-05" }),
            acc("C", { balanceDate: "2026-12-05" }),
          ],
          [...twin("BIG", bigLast), ...twin("SMALL", smallLast), ...lateAccounts],
          { asOf: AS_OF_DEC },
        );

      test("the seen shape: BIG covers every picked month, its rows are summed, only the late accounts are left out", () => {
        const h = shape("2026-11-15", "2026-11-25");
        expect(h.months).toEqual(JAN_OCT);
        expect(h.leftOut).toEqual(["B", "C"]);
        // Two accounts of 10 x 1000 euro in the window; BIG's rows are in it.
        expect(total(h)).toBe(2 * 10 * 100_000 + 10_000);
      });

      test("a stopped account that misses the newest picked months stays left out", () => {
        // BIG's data ends in September: it misses October.
        const h = shape("2026-09-30", "2026-11-25");
        expect(h.months).toEqual(JAN_OCT);
        expect(h.leftOut).toEqual(["B", "BIG", "C"]);
      });
    });

    test("a stale account that is not the oldest is still left out, as before", () => {
      const txs = [
        ...spend("A", mrange("2026-01", 11), 1000),
        ...spend("D", mrange("2026-07", 4), 300),
        mkTx("Shop", "2026-11-25", -50, { accountKey: "D", category: "Boodschappen" }),
      ];
      const h = run(
        [acc("A", { balanceDate: "2026-12-05" }), acc("D", { balanceDate: "2026-11-25" })],
        txs,
        {
          asOf: AS_OF_DEC,
        },
      );
      expect(h.months).toEqual(mrange("2026-01", 11));
      expect(h.leftOut).toEqual(["D"]);
    });
  });

  test("an account that ended before the window began is still left out, never silent", () => {
    const txs = [
      ...spend("A", mrange("2024-12", 22), 1000),
      ...spend("B", mrange("2025-02", 4), 300),
    ];
    const h = run([acc("A"), acc("B", { balanceDate: "2025-05-30" })], txs, { windowMonths: 11 });
    expect(h.months).toEqual(ELEVEN);
    expect(h.leftOut).toEqual(["B"]);
  });

  test("three accounts: the largest set that reaches three months is required", () => {
    const txs = [
      ...spend("A", ELEVEN, 1000),
      ...spend("B", mrange("2026-07", 3), 300),
      mkTx("Shop", "2026-10-05", -100, { accountKey: "C", category: "Boodschappen" }),
    ];
    const h = run([acc("A"), acc("B"), acc("C")], txs);
    expect(h.months).toEqual(mrange("2026-07", 3));
    expect(h.leftOut).toEqual(["C"]);
  });

  test("accounts with a shorter history than the minimum are left out, equal first dates stay together", () => {
    const txs = [
      ...spend("A", ELEVEN, 1000),
      ...spend("B", ELEVEN, 300),
      ...spend("C", mrange("2026-09", 1), 100),
    ];
    const h = run([acc("A"), acc("B"), acc("C")], txs);
    expect(h.months).toEqual(ELEVEN);
    expect(h.leftOut).toEqual(["C"]);
  });

  test("a savings account never counts as left out", () => {
    const txs = [
      ...spend("A", ELEVEN, 1000),
      mkTx("Rente", "2026-10-05", -1, { accountKey: "S", category: "Boodschappen" }),
    ];
    const h = run([acc("A"), acc("S", { type: "Spaarrekening" })], txs);
    expect(h.leftOut).toEqual([]);
  });

  test("no non-savings account with data: nothing is left out", () => {
    const h = run([acc("A")], []);
    expect(h.months).toEqual([]);
    expect(h.leftOut).toEqual([]);
  });

  test("accountKeys, windowMonths and includeCurrentMonth keep working with a left-out account", () => {
    const txs = [
      ...spend("A", ELEVEN, 1000),
      mkTx("Shop", "2026-10-05", -100, { accountKey: "B", category: "Boodschappen" }),
    ];
    const accounts = [acc("A"), acc("B")];
    expect(run(accounts, txs, { windowMonths: 3 }).months).toEqual(mrange("2026-07", 3));
    expect(run(accounts, txs, { accountKeys: new Set(["B"]) }).leftOut).toEqual([]);
    const cur = run(accounts, txs, { includeCurrentMonth: true });
    expect(cur.months.at(-1)).toBe("2026-10");
    expect(cur.leftOut).toEqual(["B"]);
  });

  describe("accounts that cannot carry card spend", () => {
    const young = (type: string) => {
      const txs = [
        ...spend("A", ELEVEN, 1000),
        mkTx("Shop", "2026-10-05", -100, { accountKey: "B", category: "Boodschappen" }),
      ];
      return run([acc("A"), acc("B", { type })], txs);
    };
    test.each([
      "Beleggingsrekening",
      "Lening",
      "Woning",
      "Voertuig",
      "Overig bezit",
      "Overige schuld",
    ])("a young %s account is no veto and not left out", (type) => {
      const h = young(type);
      expect(h.months).toEqual(ELEVEN);
      expect(h.leftOut).toEqual([]);
    });
    test.each(["Creditcard", "Betaalrekening", "Overig"])(
      "a young %s account is still left out",
      (type) => {
        const h = young(type);
        expect(h.months).toEqual(ELEVEN);
        expect(h.leftOut).toEqual(["B"]);
      },
    );
    test("with the rule off, a young broker account still vetoes (default unchanged)", () => {
      const txs = [
        ...spend("A", ELEVEN, 1000),
        mkTx("Shop", "2026-10-05", -100, { accountKey: "B", category: "Boodschappen" }),
      ];
      const h = run([acc("A"), acc("B", { type: "Beleggingsrekening" })], txs, {
        lateAccounts: false,
      });
      expect(h.months).toEqual([]);
    });
  });

  test("off by default: one short account still resets the history (spending section unchanged)", () => {
    const txs = [
      ...spend("A", ELEVEN, 1000),
      mkTx("Shop", "2026-10-05", -100, { accountKey: "B", category: "Boodschappen" }),
    ];
    const h = run([acc("A"), acc("B")], txs, { lateAccounts: false });
    expect(h.months).toEqual([]);
    expect(h.leftOut).toEqual([]);
  });
});
