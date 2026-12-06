import { expect, test } from "vitest";
import { AdvisorProfile, emptyProfileStore, type AdvisorProfileStore } from "../advisor/profile.js";
import { planProfileOf } from "./profileView.js";

const storeWith = (
  extra: ConstructorParameters<typeof AdvisorProfile>[0],
): AdvisorProfileStore => ({
  ...emptyProfileStore("2026-10-24"),
  current: new AdvisorProfile(extra),
});

const base = { removed: [], intake: { blocksDone: 2, step0: null } } as const;

test("planProfileOf(null) is the empty profile with intakeBlocksDone 0 and no NaN", () => {
  const p = planProfileOf(null);
  expect(p.intakeBlocksDone).toBe(0);
  expect(p.goals).toEqual([]);
  expect(p.fixedCostsMonthlyCents).toBeNull();
  expect(p.tolerance).toBeNull();
  expect(p.profileHash).toBe(planProfileOf(emptyProfileStore()).profileHash);
  expect(JSON.stringify(p)).not.toMatch(/NaN|null,null,NaN/);
  for (const v of Object.values(p)) expect(Number.isNaN(v)).toBe(false);
});

const goal = {
  id: "g1",
  purpose: "Auto",
  kind: "general" as const,
  targetCents: 1_000_000,
  targetDate: "2028-01-01",
  priority: "important" as const,
  accountRefs: [],
};

test("goal 'since' and start are the Field.at and typed balance; a goal anchor overrides both", () => {
  const store = storeWith({
    ...base,
    goals: [{ value: goal, source: "stated", at: "2026-09-15" }],
  });
  expect(planProfileOf(store).goals[0]).toMatchObject({
    goal,
    since: "2026-09-15",
  });
  expect(
    planProfileOf(store, { g1: { at: "2026-01-01", startCents: 25_000 } }).goals[0],
  ).toMatchObject({ since: "2026-01-01", startCents: 25_000 });
});

test("maps the profile fields and hashes the profile", () => {
  const store = storeWith({
    ...base,
    housing: {
      value: { kind: "rent", monthlyCents: 120_000 },
      source: "confirmed",
      at: "2026-10-01",
    },
    fixedCosts: [
      {
        value: { id: "f1", label: "Zorg", monthlyCents: 15_000 },
        source: "stated",
        at: "2026-10-01",
      },
    ],
    buffer: { value: { months: 4 }, source: "stated", at: "2026-10-01" },
    savings: {
      value: { totalCents: 500_000 },
      source: "stated",
      at: "2026-10-01",
    },
    statedRanges: {
      value: { income: { lowCents: 200_000, highCents: 300_000 } },
      source: "stated",
      at: "2026-10-01",
    },
    risk: { answers: {}, scaleId: "s", at: "2026-10-01", score: 3 },
  });
  const p = planProfileOf(store);
  expect(p).toMatchObject({
    housingMonthlyCents: 120_000,
    fixedCostsMonthlyCents: 135_000,
    bufferTargetMonths: 4,
    savingsStatedCents: 500_000,
    incomeStatedRange: { lowCents: 200_000, highCents: 300_000 },
    spendStatedRange: null,
    tolerance: 3,
    intakeBlocksDone: 2,
  });
  const q = planProfileOf(storeWith({ ...base, removed: ["x"] }));
  expect(q.profileHash).not.toBe(p.profileHash);
  expect(planProfileOf(store).profileHash).toBe(p.profileHash);
});

test("profileUpdatedAt is the store's updatedAt; null store or the epoch gives null", () => {
  expect(planProfileOf(null).profileUpdatedAt).toBeNull();
  expect(planProfileOf(emptyProfileStore()).profileUpdatedAt).toBeNull();
  expect(planProfileOf(storeWith(base)).profileUpdatedAt).toBe("2026-10-24");
});

test("work kinds and the VAT answer reach the plan profile; absent means empty and null", () => {
  expect(planProfileOf(null).workKinds).toEqual([]);
  expect(planProfileOf(null).chargesVat).toBeNull();
  const p = planProfileOf(
    storeWith({
      ...base,
      work: { value: ["employed", "freelance"], source: "stated", at: "2026-10-24" },
      chargesVat: { value: true, source: "stated", at: "2026-10-24" },
    }),
  );
  expect(p.workKinds).toEqual(["employed", "freelance"]);
  expect(p.chargesVat).toBe(true);
});

test("the plan sees the stated credit cards and their balances; none stated gives empty lists", () => {
  expect(planProfileOf(null)).toMatchObject({ statedCardIds: [], cardBalances: [] });
  const store = storeWith({
    ...base,
    statedCards: {
      value: ["american-express-gold-card", "other"],
      source: "stated",
      at: "2026-10-27",
    },
    cardBalances: {
      value: [
        {
          cardId: "american-express-gold-card",
          balanceCents: 250_000,
          paysInFull: false,
          ratePct: 14.9,
        },
      ],
      source: "stated",
      at: "2026-10-27",
    },
  });
  expect(planProfileOf(store)).toMatchObject({
    statedCardIds: ["american-express-gold-card", "other"],
    cardBalances: [
      {
        cardId: "american-express-gold-card",
        balanceCents: 250_000,
        paysInFull: false,
        ratePct: 14.9,
      },
    ],
  });
});

test("planProfileOf exposes the new fields and they change profileHash", () => {
  const stated = { source: "stated" as const, at: "2026-10-24" };
  const empty = planProfileOf(storeWith({ ...base }));
  expect(empty).toMatchObject({
    moneySharing: null,
    birthYear: null,
    incomeRegularity: null,
    cardRepayment: null,
    spendMix: [],
    foreignSpend: null,
    priorities: [],
    pointsGoal: null,
  });
  const fields = {
    household: { value: { kind: "together" as const, moneySharing: "mixed" as const }, ...stated },
    birthYear: { value: 1990, ...stated },
    incomeRegularity: { value: "varies" as const, ...stated },
    cardRepayment: { value: "sometimes" as const, ...stated },
    spendMix: { value: ["travel" as const, "fuel" as const], ...stated },
    foreignSpend: { value: "often" as const, ...stated },
    priorities: { value: ["save-more" as const], ...stated },
    pointsGoal: { value: "cashback" as const, ...stated },
  };
  const full = planProfileOf(storeWith({ ...base, ...fields }));
  expect(full).toMatchObject({
    moneySharing: "mixed",
    birthYear: 1990,
    incomeRegularity: "varies",
    cardRepayment: "sometimes",
    spendMix: ["travel", "fuel"],
    foreignSpend: "often",
    priorities: ["save-more"],
    pointsGoal: "cashback",
  });
  expect(full.profileHash).not.toBe(empty.profileHash);
  for (const [k, v] of Object.entries(fields)) {
    const one = planProfileOf(storeWith({ ...base, [k]: v }));
    expect(one.profileHash, k).not.toBe(empty.profileHash);
  }
});

test("statedPackageIds: the picked packages, then the stated debit-card rows; both change profileHash", () => {
  const stated = { source: "stated" as const, at: "2026-12-05" };
  const none = planProfileOf(storeWith({ ...base }));
  expect(none.statedPackageIds).toEqual([]);
  const both = planProfileOf(
    storeWith({
      ...base,
      statedPackages: { value: ["ing-go"], ...stated },
      statedDebitCards: { value: ["bunq-core-betaalpas", "other"], ...stated },
    }),
  );
  expect(both.statedPackageIds).toEqual(["ing-go", "bunq-core-betaalpas", "other"]);
  expect(both.profileHash).not.toBe(none.profileHash);
});
