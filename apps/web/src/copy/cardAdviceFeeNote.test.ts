import { expect, test } from "vitest";
import type { FeeNote } from "@lavega/core";
import { computeCardAdvice, emptyPlanPreferences } from "@lavega/core";
import { CATALOGUE_ENTRIES } from "../catalogue-rates";
import { cardAdviceCopy } from "./cardAdvice";
import { optimiseCopy } from "./optimise";
import { planFmt } from "./plan/shared";
import type { PlanFmt } from "./plan/shared.js";

const f = { eurExact: (c: number) => `EUR ${(c / 100).toFixed(2)}` } as unknown as PlanFmt;
const note = (o: Partial<Extract<FeeNote, { kind: "package" }>> = {}): FeeNote => ({
  kind: "package",
  name: "ANWB-lidmaatschap",
  packageId: "anwb-lidmaatschap",
  yearlyCents: 1_775,
  asOf: "2026-01-01",
  sourceUrl: null,
  applied: true,
  membership: true,
  forRate: false,
  alternative: null,
  seenPlan: null,
  packageSource: null,
  ...o,
});

test("a membership note says membership, not package, in Dutch and English", () => {
  for (const locale of ["nl", "en"] as const) {
    for (const applied of [true, false]) {
      const t = cardAdviceCopy[locale].feeNoteLine(note({ applied }), 0, f);
      expect(t, `${locale} ${applied}`).toContain(
        locale === "nl" ? "ANWB-lidmaatschap" : "ANWB membership",
      );
      expect(t, `${locale} ${applied}`).toContain("EUR 17.75");
      expect(t, `${locale} ${applied}`).not.toMatch(/pakket|package/i);
    }
  }
});

test("the English membership note reads as English", () => {
  for (const applied of [true, false]) {
    const t = cardAdviceCopy.en.feeNoteLine(note({ applied }), 0, f);
    expect(t).toContain("needs an ANWB membership");
    expect(t).not.toMatch(/lidmaatschap/i);
  }
});

test("a bank package note still says package", () => {
  const t = cardAdviceCopy.nl.feeNoteLine(
    note({ name: "Rabo Standaard", membership: false }),
    0,
    f,
  );
  expect(t).toMatch(/pakket Rabo Standaard/);
});

test("a plan the card's rate needs: neutral about plans the engine cannot see, and the free way in is named", () => {
  const free = { name: "bunq Free", limitCents: 100_000, overPct: 1.5 };
  const rate = (applied: boolean, seenPlan: "paid" | "free" | null) =>
    note({
      name: "bunq Core",
      membership: false,
      forRate: true,
      alternative: free,
      yearlyCents: 4_788,
      applied,
      seenPlan,
      packageSource: applied ? null : "account",
    });
  const f2 = {
    eurExact: (c: number) => `EUR ${(c / 100).toFixed(2)}`,
    eur: (c: number) => `EUR ${Math.round(c / 100)}`,
    points: (pp: number) => `PCT(${pp})`,
  } as unknown as PlanFmt;
  for (const locale of ["nl", "en"] as const) {
    const line = (n: FeeNote) => cardAdviceCopy[locale].feeNoteLine(n, 0, f2);
    // No plan seen: price added, subtract-if-you-pay hint, Free named as the way in.
    const none = line(rate(true, null));
    expect(none, locale).toContain("bunq Core");
    expect(none, locale).toContain("EUR 47.88");
    expect(none, locale).toContain("bunq Free");
    expect(none, locale).toContain("EUR 1000");
    expect(none, locale).toContain("PCT(1.5)");
    expect(none, locale).toMatch(locale === "nl" ? /trek dat bedrag er dan af/ : /subtract/);
    expect(none, locale).not.toMatch(/hoort bij|comes with/);
    // A paid plan seen: no plan price is named or added, since it may be Pro or Elite.
    const paid = line(rate(false, "paid"));
    expect(paid, locale).not.toContain("EUR 47.88");
    expect(paid, locale).not.toMatch(/subtract|trek dat bedrag/);
    expect(paid, locale).toMatch(locale === "nl" ? /rekeningen/ : /accounts/);
    // Free seen: he is on Free; no subtract hint, no Free offered as an alternative.
    const onFree = line(rate(true, "free"));
    expect(onFree, locale).not.toMatch(/subtract|trek dat bedrag/);
    expect(onFree, locale).toContain("bunq Free");
    expect(onFree, locale).toContain("EUR 1000");
    expect(onFree, locale).toContain("PCT(1.5)");
    expect(onFree, locale).toContain("EUR 47.88");
    expect(onFree, locale).not.toMatch(/goedkoper uit|that is cheaper/);
    expect(onFree, locale).toMatch(locale === "nl" ? /je zit op/i : /you are on/i);
  }
});

test("the real bunq note, through the real formatter, in both languages", () => {
  const advice = (heldIds: string[]) =>
    computeCardAdvice({
      spend: { windowCents: 600_000, months: 6, foreignCents: 60_000, excludedForeignCount: 0 },
      catalogue: CATALOGUE_ENTRIES,
      heldIds,
      hasOtherCard: false,
      cardBalances: [],
      cardRepayment: null,
      rewards: [],
      preferences: emptyPlanPreferences(),
      rates: [],
      buffer: null,
      asOf: "2026-12-02",
    });
  const noteOf = (heldIds: string[]) =>
    advice(heldIds).options.find((o) => o.cardId === "bunq-creditcard")!.feeNote!;
  for (const locale of ["nl", "en"] as const) {
    const fmt = planFmt(locale);
    const line = (n: FeeNote) => cardAdviceCopy[locale].feeNoteLine(n, 0, fmt);
    const none = line(noteOf([]));
    expect(none, locale).toContain("bunq Core");
    expect(none, locale).toContain("bunq Free");
    expect(none, locale).toMatch(/47[.,]88/);
    expect(none, locale).toMatch(/1[.,]5\s?%/);
    const paid = line(noteOf(["bunq-creditcard", "bunq-pro"]));
    expect(paid, locale).not.toMatch(/47[.,]88/);
    const onFree = line(noteOf(["bunq-creditcard", "bunq-free"]));
    expect(onFree, locale).toContain("bunq Free");
    expect(onFree, locale).toMatch(/47[.,]88/);
  }
});

test("the travel caveat for a rate that needs a plan, NL and EN", () => {
  const c = { kind: "needs-plan", plan: "bunq Core" } as const;
  expect(optimiseCopy.nl.travel.caveat(c)).toBe(
    "Dit tarief geldt zonder jaarlimiet alleen op bunq Core of hoger; de prijs van dat abonnement zit niet in dit bedrag.",
  );
  expect(optimiseCopy.en.travel.caveat(c)).toBe(
    "This rate holds without a yearly limit only on bunq Core or higher; the price of that plan is not in this amount.",
  );
});

test("a price that is not added says where the belief comes from, and never that the user has it as a fact", () => {
  const want = {
    stated: { nl: /opgegeven/, en: /stated/ },
    account: { nl: /rekeningen/, en: /accounts/ },
    card: {
      nl: /Je hebt een kaart die hierbij hoort.*ervan uit/,
      en: /hold a card that comes with it.*assume/,
    },
  } as const;
  for (const membership of [true, false])
    for (const src of ["stated", "account", "card"] as const)
      for (const locale of ["nl", "en"] as const) {
        const t = cardAdviceCopy[locale].feeNoteLine(
          note({ applied: false, membership, packageSource: src }),
          0,
          f,
        );
        expect(t, `${locale} ${src} ${membership}`).toMatch(want[src][locale]);
        expect(t).not.toMatch(/heb je al\b|already have|Je hebt deze kaart|You hold this card/i);
      }
  const plan = (src: "stated" | "account") =>
    cardAdviceCopy.nl.feeNoteLine(
      note({
        name: "bunq Core",
        forRate: true,
        applied: false,
        seenPlan: "paid",
        packageSource: src,
      }),
      0,
      f,
    );
  expect(plan("stated")).toMatch(/opgegeven/);
  expect(plan("account")).toMatch(/rekeningen/);
});

test("a user on another ING package: the note says the price is not known, in both languages", () => {
  const n: FeeNote = { kind: "unknown", why: "other-package-held" };
  expect(cardAdviceCopy.nl.feeNoteLine(n, 0, f)).toMatch(/ander ING-pakket/);
  expect(cardAdviceCopy.en.feeNoteLine(n, 0, f)).toMatch(/another ING package/);
  for (const locale of ["nl", "en"] as const)
    expect(cardAdviceCopy[locale].reasons["other-package-held"].length).toBeGreaterThan(10);
});
