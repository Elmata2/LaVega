import { mkAccount, mkTx } from "../../advisor/testkit.js";
import type { CatalogueEntryLike } from "../../catalogRates.js";
import type { Account, Tx } from "../../model.js";
import catalogueFile from "../../../../../docs/catalog/catalog.json";
import { planInput } from "../testkit.js";
import type { HeldCardInput, PlanInput } from "../types.js";
import type { PlanProfile } from "../profileView.js";
import { emptyPlanPreferences } from "../preferences.js";
import { norm } from "../../hash.js";

/* Whole-verdict cases for the one card engine. Each case is a full plan input
 * built on the committed catalogue (docs/catalog/catalog.json), plus what the
 * verdict, the held ids and the Instinct offer must be. This is a TypeScript
 * module, not JSON: the inputs need date and transaction builders.
 * `cardVerdictAgreement.test.ts` runs every case through `computePlan`. */

export const CATALOGUE: readonly CatalogueEntryLike[] = (
  catalogueFile as unknown as { entries: CatalogueEntryLike[] }
).entries;

export type VerdictKind =
  | "switch"
  | "keep"
  | "no-card-worth-it"
  | "unknown-baseline"
  | "no-options"
  | "points-break-even";

export type CardVerdictCase = {
  name: string;
  input: PlanInput;
  expect: {
    verdictKind: VerdictKind;
    bestCardId: string | null;
    gainCents: number | null;
    /** Only for a points-break-even verdict: the yearly cost advantage, without points. */
    costDiffCents?: number;
    /** Only for a keep: the best card by total is ahead by the threshold, on reference points alone. */
    referenceOnly?: true;
    basis: "history" | "stated";
    heldIds: string[];
    offer: { name: string; yearlyGainCents: number } | null;
  };
};

/** The date the Instinct offer is computed on. */
export const TODAY = "2026-10-24";

const FULL_YEAR = [
  "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03",
  "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09",
];
const TWO_MONTHS = ["2026-08", "2026-09"];

const account = (key: string, o: Partial<Account> = {}): Account =>
  mkAccount(key, { balance: 0, balanceDate: "2026-10-20", ...o });

/** One grocery spend of `perMonthCents` per month on the account, plus a salary
 *  line so the month counts as covered. */
const spendOn = (key: string, perMonthCents: number, months: readonly string[]): Tx[] =>
  months.flatMap((m) => [
    mkTx("Start", `${m}-01`, 1, { accountKey: key, category: "Salaris" }),
    mkTx("Shop", `${m}-15`, -perMonthCents / 100, {
      accountKey: key,
      category: "Boodschappen",
    }),
  ]);

/** A held card the way the web layer hands it over: the catalogue id is already
 *  resolved (`buildHeldCards`); the figures come from the catalogue in the engine. */
const held = (accountKey: string, label: string, catalogueId: string | null): HeldCardInput => ({
  accountKey,
  label,
  catalogueId,
  cashback: { tier: "onbekend", reason: "soort-onbekend" },
  fee: null,
  fxFeePct: null,
  pointsPerEuro: null,
  programId: null,
});

const build = (
  over: Omit<Partial<PlanInput>, "profile"> & { profile?: Partial<PlanProfile> },
): PlanInput => planInput({ catalogue: CATALOGUE, ...over });

const creditAccount = (key: string, name: string, bank: string, o: Partial<Account> = {}) =>
  account(key, { name, bank, type: "Creditcard", ...o });


/* Step B of #356: the four kinds of user the engine now treats differently. The
 * consumer-only user (first case above, ICS Mastercard Classic) must see no change. */
const STEP_B_CASES: CardVerdictCase[] = [
  {
    name: "business card and a consumer card: both compared, one verdict",
    input: build({
      accounts: [
        creditAccount("BIZ", "Business Gold", "American Express"),
        creditAccount("ICS", "ICS Mastercard Classic", "ICS"),
      ],
      txs: [...spendOn("BIZ", 130_000, FULL_YEAR), ...spendOn("ICS", 130_000, FULL_YEAR)],
      heldCards: [
        held("BIZ", "American Express Business Gold Card", "american-express-business-gold-card"),
        held("ICS", "ICS Mastercard Classic", "ics-mastercard-classic"),
      ],
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 5455,
      referenceOnly: true,
      basis: "history",
      heldIds: ["american-express-business-gold-card", "ics-mastercard-classic"],
      // 31.200 euro a year: Green, 31.200 points x 0,3 cent = 9.360 - 7.800 = 1.560 against the
      // ICS card's -3.895, is 5.455 ahead on Membership Rewards points at the reference only; no
      // card's costs alone are EUR 50 ahead: a keep, and no unprompted offer.
      offer: null,
    },
  },
  {
    name: "ING Platinumcard holder: no points figure, still a verdict",
    input: build({
      accounts: [creditAccount("ING", "ING Platinumcard", "ING")],
      txs: spendOn("ING", 100_000, FULL_YEAR),
      heldCards: [held("ING", "ING Platinumcard", "ing-platinumcard")],
    }),
    expect: {
      // Blue -1.800 (1.800 points value - 3.600 fee) against the Platinumcard's -5.220: 3.420,
      // under EUR 50.
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 3420,
      basis: "history",
      heldIds: ["ing-platinumcard"],
      offer: null,
    },
  },
  {
    name: "Flying Blue Gold holder: points not valued, break-even and no offer",
    input: build({
      accounts: [creditAccount("FB", "Flying Blue Gold", "American Express")],
      txs: spendOn("FB", 100_000, FULL_YEAR),
      heldCards: [
        held("FB", "Flying Blue American Express Gold Card", "flying-blue-american-express-gold-card"),
      ],
    }),
    expect: {
      verdictKind: "points-break-even",
      bestCardId: "abn-amro-creditcard",
      gainCents: null,
      // 19.800 minus ABN AMRO's 3.060.
      costDiffCents: 16_740,
      basis: "history",
      heldIds: ["flying-blue-american-express-gold-card"],
      offer: null,
    },
  },
];

export const CARD_VERDICT_CASES: CardVerdictCase[] = [
  {
    name: "ICS Mastercard Classic holder",
    input: build({
      accounts: [creditAccount("ICS", "ICS Mastercard Classic", "ICS")],
      txs: spendOn("ICS", 260_000, FULL_YEAR),
      heldCards: [held("ICS", "ICS Mastercard Classic", "ics-mastercard-classic")],
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      // 31.200 euro a year: Green 9.360 points value - 7.800 fee = 1.560, minus -3.895: 5.455,
      // on reference points only.
      gainCents: 5455,
      referenceOnly: true,
      basis: "history",
      heldIds: ["ics-mastercard-classic"],
      offer: null,
    },
  },
  {
    name: "ING creditcard holder",
    input: build({
      accounts: [creditAccount("ING", "ING creditcard", "ING")],
      txs: spendOn("ING", 100_000, FULL_YEAR),
      heldCards: [held("ING", "ING creditcard", "ing-creditcard")],
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 600,
      basis: "history",
      heldIds: ["ing-creditcard"],
      offer: null,
    },
  },
  {
    name: "American Express Gold holder",
    input: build({
      accounts: [creditAccount("AMEX", "American Express Gold Card", "American Express")],
      txs: spendOn("AMEX", 100_000, FULL_YEAR),
      heldCards: [held("AMEX", "American Express Gold Card", "american-express-gold-card")],
    }),
    expect: {
      verdictKind: "switch",
      bestCardId: "american-express-blue-card",
      gainCents: 18600,
      basis: "history",
      heldIds: ["american-express-gold-card"],
      // 12.000 euro a year: the Green Card earns the same points for 16.200 less, and overtakes
      // Blue above 0,3 + (-1.800 + 4.200) / 6.000 = 0,7 cent a point (under the 3 cent cap): the
      // scan has two answers, so no unprompted offer.
      offer: null,
    },
  },
  {
    name: "American Express Gold holder, 300 a year: one answer up to 3 cent, offer as on master",
    input: build({
      accounts: [creditAccount("AMEX", "American Express Gold Card", "American Express")],
      txs: spendOn("AMEX", 2_500, FULL_YEAR),
      heldCards: [held("AMEX", "American Express Gold Card", "american-express-gold-card")],
    }),
    expect: {
      verdictKind: "switch",
      bestCardId: "abn-amro-creditcard",
      // ABN AMRO -3.060 against Gold's -23.910 (90 points value - 24.000 fee).
      gainCents: 20850,
      basis: "history",
      heldIds: ["american-express-gold-card"],
      // 300 euro a year: Blue passes ABN AMRO only above 1.080 / 300 = 3,6 cent a point, above the
      // 3 cent scan cap: no scan, so the offer goes out as on master.
      offer: { name: "ABN AMRO creditcard", yearlyGainCents: 20850 },
    },
  },
  {
    name: "American Express Gold holder, 18.000 a year: the answer changes with the point value, no offer",
    input: build({
      accounts: [creditAccount("AMEX", "American Express Gold Card", "American Express")],
      txs: spendOn("AMEX", 150_000, FULL_YEAR),
      heldCards: [held("AMEX", "American Express Gold Card", "american-express-gold-card")],
    }),
    expect: {
      verdictKind: "switch",
      bestCardId: "american-express-blue-card",
      gainCents: 17700,
      basis: "history",
      heldIds: ["american-express-gold-card"],
      // 18.000 euro a year: Green overtakes Blue above 0,3 + 1.500 / 9.000 = 0,47 cent a point, under
      // the 3 cent cap: the scan has two answers and there is no unprompted offer.
      offer: null,
    },
  },
  {
    name: "unidentified connected credit card",
    input: build({
      accounts: [creditAccount("MYS", "Mystery Visa", "Onbekende Bank")],
      txs: spendOn("MYS", 100_000, FULL_YEAR),
      heldCards: [held("MYS", "Mystery Visa", null)],
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  {
    name: "file-fed card with statedCardId",
    input: build({
      accounts: [
        creditAccount("FILE", "Kaart import", "Onbekende Bank", {
          statedCardId: "ics-visa-world-card",
        }),
      ],
      txs: spendOn("FILE", 100_000, FULL_YEAR),
      // The web layer resolves the stated id to the catalogue row before the plan.
      heldCards: [held("FILE", "Kaart import", "ics-visa-world-card")],
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 2495,
      basis: "history",
      heldIds: ["ics-visa-world-card"],
      offer: null,
    },
  },
  {
    name: "wizard answer other card, then the connected card was identified",
    input: build({
      accounts: [
        creditAccount("MYS", "Mystery Visa", "Onbekende Bank", {
          statedCardId: "ics-visa-world-card",
        }),
      ],
      txs: spendOn("MYS", 100_000, FULL_YEAR),
      heldCards: [held("MYS", "Mystery Visa", "ics-visa-world-card")],
      profile: { statedCardIds: ["other"] },
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 2495,
      basis: "history",
      heldIds: ["ics-visa-world-card"],
      offer: null,
    },
  },
  {
    name: "wizard other card, only a debit card was identified on an account",
    input: build({
      accounts: [account("DEB", { name: "ING betaalpas", bank: "ING", statedCardId: "ing-betaalpas" })],
      txs: spendOn("DEB", 100_000, FULL_YEAR),
      heldCards: [held("DEB", "ING betaalpas", "ing-betaalpas")],
      profile: { statedCardIds: ["other"] },
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  {
    name: "wizard names a card and other, one other listed card is identified: other stays",
    input: build({
      accounts: [
        creditAccount("MYS", "Mystery Visa", "Onbekende Bank", {
          statedCardId: "ics-visa-world-card",
        }),
      ],
      txs: spendOn("MYS", 100_000, FULL_YEAR),
      heldCards: [held("MYS", "Mystery Visa", "ics-visa-world-card")],
      profile: { statedCardIds: ["ing-creditcard", "other"] },
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: ["ics-visa-world-card", "ing-creditcard"],
      offer: null,
    },
  },
  {
    name: "wizard other card, one connected card identified and another not: stays unknown",
    input: build({
      accounts: [
        creditAccount("MYS", "Mystery Visa", "Onbekende Bank", {
          statedCardId: "ics-visa-world-card",
        }),
        creditAccount("ZZZ", "Zwarte Kaart", "Onbekende Bank"),
      ],
      txs: [...spendOn("MYS", 100_000, FULL_YEAR), ...spendOn("ZZZ", 50_000, FULL_YEAR)],
      heldCards: [
        held("MYS", "Mystery Visa", "ics-visa-world-card"),
        held("ZZZ", "Zwarte Kaart", null),
      ],
      profile: { statedCardIds: ["other"] },
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: ["ics-visa-world-card"],
      offer: null,
    },
  },
  {
    name: "wizard card and other, two listed cards identified: other resolves",
    input: build({
      accounts: [
        creditAccount("M1", "Kaart M1", "Onbekende Bank", { statedCardId: "ing-creditcard" }),
        creditAccount("M2", "Kaart M2", "Onbekende Bank", { statedCardId: "ics-visa-world-card" }),
      ],
      txs: [
        ...spendOn("M1", 50_000, FULL_YEAR),
        ...spendOn("M2", 50_000, FULL_YEAR),
      ],
      heldCards: [
        held("M1", "Kaart M1", "ing-creditcard"),
        held("M2", "Kaart M2", "ics-visa-world-card"),
      ],
      profile: { statedCardIds: ["ing-creditcard", "other"] },
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 600,
      basis: "history",
      heldIds: ["ics-visa-world-card", "ing-creditcard"],
      offer: null,
    },
  },
  {
    name: "wizard card and other, the named card identified on two accounts: other stays",
    input: build({
      accounts: [
        creditAccount("M1", "Kaart M1", "Onbekende Bank", { statedCardId: "ing-creditcard" }),
        creditAccount("M2", "Kaart M2", "Onbekende Bank", { statedCardId: "ing-creditcard" }),
      ],
      txs: [
        ...spendOn("M1", 50_000, FULL_YEAR),
        ...spendOn("M2", 50_000, FULL_YEAR),
      ],
      heldCards: [
        held("M1", "Kaart M1", "ing-creditcard"),
        held("M2", "Kaart M2", "ing-creditcard"),
      ],
      profile: { statedCardIds: ["ing-creditcard", "other"] },
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: ["ing-creditcard"],
      offer: null,
    },
  },
  {
    name: "wizard two cards and other, one named card and one other identified: other stays",
    input: build({
      accounts: [
        creditAccount("M1", "Kaart M1", "Onbekende Bank", { statedCardId: "ing-creditcard" }),
        creditAccount("M2", "Kaart M2", "Onbekende Bank", { statedCardId: "ics-visa-world-card" }),
      ],
      txs: [
        ...spendOn("M1", 50_000, FULL_YEAR),
        ...spendOn("M2", 50_000, FULL_YEAR),
      ],
      heldCards: [
        held("M1", "Kaart M1", "ing-creditcard"),
        held("M2", "Kaart M2", "ics-visa-world-card"),
      ],
      profile: { statedCardIds: ["ing-creditcard", "ics-mastercard-classic", "other"] },
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: ["ics-mastercard-classic", "ics-visa-world-card", "ing-creditcard"],
      offer: null,
    },
  },
  {
    name: "connected card answered as another credit card: still unknown, no question left",
    input: build({
      accounts: [
        creditAccount("MYS", "Mystery Visa", "Onbekende Bank", { statedCardId: "other" }),
      ],
      txs: spendOn("MYS", 100_000, FULL_YEAR),
      heldCards: [held("MYS", "Mystery Visa", null)],
    }),
    expect: {
      verdictKind: "unknown-baseline",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  {
    name: "connected card answered as not a credit card, though its name matched one",
    input: build({
      accounts: [
        creditAccount("DEB", "ING creditcard", "ING", { statedCardId: "not-credit" }),
      ],
      txs: spendOn("DEB", 100_000, FULL_YEAR),
      heldCards: [held("DEB", "ING creditcard", "ing-creditcard")],
    }),
    expect: {
      verdictKind: "no-card-worth-it",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  {
    name: "card debt carried while a switch is otherwise available",
    input: build({
      accounts: [creditAccount("AMEX", "American Express Gold Card", "American Express")],
      txs: spendOn("AMEX", 100_000, FULL_YEAR),
      heldCards: [held("AMEX", "American Express Gold Card", "american-express-gold-card")],
      profile: { cardRepayment: "sometimes" },
    }),
    expect: {
      verdictKind: "switch",
      bestCardId: "american-express-blue-card",
      gainCents: 18600,
      basis: "history",
      heldIds: ["american-express-gold-card"],
      offer: null,
    },
  },
  {
    name: "short history (2 months) with wizard spend answers",
    input: build({
      accounts: [account("CUR")],
      txs: spendOn("CUR", 100_000, TWO_MONTHS),
      profile: {
        statedCardIds: ["ics-mastercard-classic"],
        spendStatedRange: { lowCents: 100_000, highCents: 100_000 },
        foreignSpend: "never",
      },
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 2095,
      basis: "stated",
      heldIds: ["ics-mastercard-classic"],
      offer: null,
    },
  },
  {
    name: "American Express Blue Card holder (nothing better)",
    input: build({
      accounts: [creditAccount("AMEX", "American Express Blue Card", "American Express")],
      txs: spendOn("AMEX", 100_000, FULL_YEAR),
      heldCards: [held("AMEX", "American Express Blue Card", "american-express-blue-card")],
    }),
    expect: {
      verdictKind: "keep",
      bestCardId: null,
      gainCents: 0,
      basis: "history",
      heldIds: ["american-express-blue-card"],
      offer: null,
    },
  },
  {
    name: "no card, domestic spend: the best card wins on reference points only, not worth it",
    input: build({
      accounts: [account("CUR")],
      txs: spendOn("CUR", 500_000, FULL_YEAR),
    }),
    expect: {
      verdictKind: "no-card-worth-it",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  {
    name: "no card, domestic spend, his own point value: a first-card switch, no unprompted offer",
    input: build({
      accounts: [account("CUR")],
      txs: spendOn("CUR", 500_000, FULL_YEAR),
      preferences: {
        ...emptyPlanPreferences(),
        redemptionExamples: [
          {
            id: "e1",
            programId: norm("American Express Membership Rewards"),
            pointsSpent: 10_000,
            cashPriceSavedCents: 10_000,
            at: "2026-10-01",
          },
        ],
      },
    }),
    expect: {
      verdictKind: "switch",
      bestCardId: "american-express-green-card",
      gainCents: 52_200,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  {
    name: "no card, with foreign-currency card spend",
    input: (() => {
      const usd = FULL_YEAR.map((m) =>
        mkTx("Hotel", `${m}-20`, -330, { accountKey: "CUR", currency: "USD", category: "Reizen" }),
      );
      return build({
        accounts: [account("CUR")],
        txs: [...spendOn("CUR", 100_000, FULL_YEAR), ...usd],
        mode: "convert",
        fxHistory: { USD: Object.fromEntries(FULL_YEAR.map((m) => [`${m}-20`, 1.1])) },
      });
    })(),
    expect: {
      verdictKind: "no-card-worth-it",
      bestCardId: null,
      gainCents: null,
      basis: "history",
      heldIds: [],
      offer: null,
    },
  },
  ...STEP_B_CASES,
];
