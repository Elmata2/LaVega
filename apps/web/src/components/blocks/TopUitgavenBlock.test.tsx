// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Account, OwnAccounts, PeriodComparison, Rule, Tx } from "@lavega/core";
import { categoryComparisonForWindow, ownAccounts } from "@lavega/core";
import { formatEuro } from "../../format.js";
import { TopUitgavenBlock, TopUitgavenView } from "./TopUitgavenBlock";
import { own, rules, txs } from "./fixtures";
import { newestTxDate, presetWindow } from "./statistics";

/* The block renders core's verdict on whether two months may be compared at
 * all: `coverage.comparable` (do both months cover the same accounts?) and
 * `current.partial` (is the newest month still filling up?). These tests pin
 * what the block does with each answer — above all the answer that used to be
 * printed as a confident percentage. */

const block = (list: Tx[]) =>
  renderToStaticMarkup(
    <TopUitgavenBlock txs={list} rules={rules} own={own} onSelectCategory={() => {}} />,
  );

/** The comparison the block itself builds for the default period (1 maand). */
const compare = (list: Tx[], o: OwnAccounts = own, r: Rule[] = rules): PeriodComparison =>
  categoryComparisonForWindow(list, r, o, presetWindow("1m", newestTxDate(list)!));

const view = (comparison: PeriodComparison) =>
  renderToStaticMarkup(<TopUitgavenView comparison={comparison} onSelectCategory={() => {}} />);

test("TopUitgavenBlock ranks the latest month's categories with share and delta", () => {
  const html = block(txs);
  expect(html).toContain("Top uitgaven");
  // August: Inkoop € 1.100 (81%) and Energie € 250 (19%), biggest first.
  expect(html.indexOf("Inkoop")).toBeLessThan(html.indexOf("Energie"));
  expect(html).toContain(formatEuro(1_100));
  expect(html).toContain(formatEuro(250));
  expect(html).toContain("81%");
  expect(html).toContain("19%");
  // Inkoop was € 1.880 in July on the same account, so it fell; Energie is new.
  expect(html).toContain("cat-delta down");
  expect(html).toContain("nieuw");
  expect(html).toContain("13 jul – 11 aug 2026 · aandeel &amp; Δ t.o.v. 13 jun – 12 jul 2026");
  // The "vs. gem." button is gone with the chat widget it depended on: a
  // visible control that does nothing is worse than no control.
  expect(html).not.toContain("vs. gem.");
});

/* The review's ~€24.000: an account imported for the newest month only. Core
 * refuses to compare it, and the block has to say so instead of printing the
 * rise. */
const AMEX: Account = {
  key: "AMEX1",
  iban: "",
  name: "Amex",
  bank: "Amex",
  entity: "Holding BV",
  currency: "EUR",
  balance: null,
};

const augustOnlyCard: Tx[] = [
  {
    id: "a1",
    accountKey: "AMEX1",
    date: "2026-08-02",
    amount: -24_000,
    currency: "EUR",
    counterparty: "Leverancier",
    description: "Groot",
    category: "Inkoop",
    manual: true,
  },
  {
    id: "a2",
    accountKey: "AMEX1",
    date: "2026-08-09",
    amount: -400,
    currency: "EUR",
    counterparty: "Restaurant",
    description: "Diner",
    category: "",
    manual: false,
  },
];

test("an account that only covers the newest month is named, never silently added to the delta", () => {
  const html = block([...txs, ...augustOnlyCard]);
  const cmp = compare([...txs, ...augustOnlyCard]);
  // Core keeps the comparison alive on the accounts that DO cover both months,
  // and hands over what it left out.
  expect(cmp.coverage.comparable).toBe(true);
  expect(cmp.coverage.excludedAccountKeys).toEqual(["AMEX1"]);
  expect(cmp.coverage.excludedOut.current).toBeCloseTo(24_400, 6);
  // So the block still shows a delta — for the compared accounts only — and
  // states what stands outside it.
  expect(html).toContain("blijft buiten de vergelijking");
  expect(html).toContain(formatEuro(24_400));
  // The excluded card's spend is not in the ranked rows.
  expect(html).not.toContain(formatEuro(24_000));
});

test("when NO account covers both months the block says so instead of printing a number", () => {
  // A vault holding one card, imported for August only: nothing to compare
  // July with.
  const only = ownAccounts([AMEX]);
  const html = renderToStaticMarkup(
    <TopUitgavenBlock txs={augustOnlyCard} rules={rules} own={only} onSelectCategory={() => {}} />,
  );
  const cmp = compare(augustOnlyCard, only);
  expect(cmp.coverage.comparable).toBe(false);
  expect(cmp.rows).toEqual([]);

  expect(html).toContain("niet vergelijkbaar");
  expect(html).toContain("geen enkele rekening heeft gegevens in beide periodes");
  // No percentage, no arrow, no "0%" — nothing that could be read as a measured
  // change.
  expect(html).not.toContain("cat-delta");
  expect(html).not.toMatch(/▲|▼/);
  expect(html).not.toContain("Δ t.o.v.");
});

test("a window the data only partly fills is compared AND flagged, with the days named", () => {
  // The fixture's newest transaction is 11 August: a window running to the end
  // of August holds eleven of thirty-one days of data.
  const cmp = categoryComparisonForWindow(txs, rules, own, {
    start: "2026-08-01",
    end: "2026-08-31",
  });
  expect(cmp.current.partial).toBe(true);
  expect(cmp.current.daysObserved).toBe(11);
  expect(cmp.current.daysTotal).toBe(31);
  expect(view(cmp)).toContain("1 aug – 31 aug 2026 telt tot nu toe 11 van 31 dagen");
});

test("history that starts in the middle of the previous period is named, not hidden", () => {
  // Drop everything before 2 July: the previous 30 days (13 Jun - 12 Jul) are
  // then only partly measured, so a delta against them would flatter the rise.
  const late = txs.filter((t) => t.date >= "2026-07-02");
  const cmp = compare(late);
  expect(cmp.previous.partial).toBe(true);
  const html = block(late);
  expect(html).toContain("13 jun – 12 jul 2026 is maar 11 van 30 dagen gemeten");
});

test("the period control offers the Statistieken presets, defaults to 1 maand and re-ranks", () => {
  const html = block(txs);
  expect(html).toContain('aria-label="Periode van de top uitgaven"');
  expect(html).toContain('<option value="1m" selected="">1 maand</option>');
  expect(html).not.toContain("Aangepast");
  // 12 months reaches back to January 2026 and ends at the newest transaction.
  const wide = categoryComparisonForWindow(txs, rules, own, presetWindow("12m", "2026-08-11"));
  expect(wide.window).toEqual({ start: "2025-09-01", end: "2026-08-11" });
  expect(wide.prevWindow.end).toBe("2025-08-31");
});

test("Ongecategoriseerd gets a Categoriseren flag that opens Transacties on the uncategorised rows", () => {
  const unknown: Tx[] = [
    {
      ...txs[2],
      id: "u1",
      accountKey: "A1",
      date: "2026-08-05",
      amount: -300,
      counterparty: "Xyzzy",
      description: "",
      category: "",
    },
    {
      ...txs[2],
      id: "u2",
      accountKey: "A1",
      date: "2026-07-05",
      amount: -100,
      counterparty: "Xyzzy",
      description: "",
      category: "",
    },
  ];
  const cmp = compare(unknown);
  expect(cmp.rows[0]!.category).toBe("onbekend");
  const html = view(cmp);
  expect(html).toContain("Ongecategoriseerd");
  expect(html).toContain('data-testid="issue-flag"');
  expect(html).toContain("Categoriseren");
  // A categorised ranking carries no flag.
  expect(block(txs)).not.toContain("issue-flag");
});

test("a complete month carries no partial-month warning", () => {
  // The newest transaction lands on the last day of July, so core sees a whole
  // month rather than a month still filling up.
  const complete: Tx[] = [
    { ...txs[2], id: "c1", accountKey: "A1", date: "2026-07-31", amount: -100 },
    { ...txs[2], id: "c2", accountKey: "A1", date: "2026-06-30", amount: -80 },
  ];
  const cmp = compare(complete);
  expect(cmp.current.partial).toBe(false);
  const html = view(cmp);
  expect(html).not.toContain("van 31 dagen");
  expect(html).not.toContain("cat-nocompare");
});

test("TopUitgavenBlock renders an empty state with no transactions at all", () => {
  const html = block([]);
  expect(html).toContain("Nog geen uitgaven in deze periode.");
  expect(html).not.toContain("cat-bar");
  expect(html).not.toContain("cat-nocompare");
});

test("the category delta carries a real minus next to its arrow", () => {
  const html = block(txs).replace(/<!-- -->/g, "");
  expect(html).toMatch(/cat-delta down">▼ \u2212\d+%/);
});
