// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import {
  computeCardAdvice,
  emptyPlanPreferences,
  ownAccounts,
  type Account,
  type CardAdviceInput,
  type CatalogueEntryLike,
  type Tx,
} from "@lavega/core";
import Optimalisatie from "./views/Optimalisatie";

/* The fee cell must not carry the catalogue's `conditions` text in any form (title,
 * sr-only span). The text stays reachable: unmodified, behind the "Voorwaarden"
 * fold in the net row, marked lang="nl" because the catalogue text is Dutch. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  el?.remove();
  root = null;
  el = null;
  document.cookie = "lavega_locale=; Max-Age=0; Path=/";
});

const CONDITIONS =
  "Synthetische voorwaarde A. LET OP: tweede zin met € 1,25 en Bron: https://example.test/x.pdf.";

const cv = (value: number, extra: Record<string, unknown> = {}) => ({
  value,
  route: "provider-page" as const,
  sourceUrl: "https://example.test/bron",
  checkedAt: "2026-08-20",
  conditions: null,
  conditionsKnown: true,
  ...extra,
});
const card = (id: string, fee: number, conditions: string | null): CatalogueEntryLike =>
  ({
    id,
    product: id.toUpperCase(),
    kind: "creditcard",
    fields: {
      accountFee: cv(fee, { period: "jaar", conditions }),
      fxFeePct: cv(2),
      pointsPerEuro: cv(0),
      cashbackPct: cv(0),
    },
  }) as CatalogueEntryLike;

const GOLD = "american-express-gold-card";
const base: CardAdviceInput = {
  spend: { windowCents: 600_000, months: 6, foreignCents: 0, excludedForeignCount: 0 },
  catalogue: [card(GOLD, 240, CONDITIONS), card("cheap-card", 0, "Alleen voor nieuwe klanten.")],
  heldIds: [GOLD],
  hasOtherCard: false,
  cardBalances: [],
  cardRepayment: null,
  rewards: [],
  preferences: emptyPlanPreferences(),
  rates: [],
  buffer: { liquidSavingsCents: 1_000_000, fixedCostsMonthlyCents: 200_000, targetMonths: 3 },
  asOf: "2026-10-27",
};
const acc = (over: Partial<Account>): Account => ({
  key: "k",
  iban: "",
  name: "Rekening",
  bank: "ING",
  entity: "BV1",
  currency: "EUR",
  balance: 1000,
  ...over,
});
const spend = (month: number): Tx => ({
  id: "ing" + month,
  accountKey: "ing",
  date: `2025-${String(month).padStart(2, "0")}-15`,
  amount: -2500,
  currency: "EUR",
  counterparty: "Albert Heijn",
  description: "",
  category: "",
  manual: false,
});
const ACCOUNTS = [acc({ key: "ing", bank: "ING", balance: 20_000, interestRate: 1.5 })];

const mount = (locale: "nl" | "en"): HTMLElement => {
  document.cookie = `lavega_locale=${locale}`;
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <Optimalisatie
        txs={Array.from({ length: 12 }, (_, i) => spend(i + 1))}
        accounts={ACCOUNTS}
        rules={[]}
        own={ownAccounts(ACCOUNTS)}
        asOf="2026-01-15"
        entries={[]}
        facts={[]}
        onRateCommit={() => {}}
        cardAdvice={computeCardAdvice(base)}
      />,
    ),
  );
  return el;
};

test.each(["nl", "en"] as const)(
  "%s: the fee row prints no conditions text, in any form",
  (locale) => {
    const c = mount(locale);
    const feeRow = c.querySelector('[data-testid="setup-row-fee"]')!;
    expect(feeRow.querySelectorAll("td").length).toBeGreaterThan(0);
    expect(feeRow.querySelectorAll("span[title]")).toHaveLength(0);
    expect(feeRow.innerHTML).not.toContain("sr-only");
    expect(feeRow.textContent).not.toContain("Synthetische");
  },
);

test.each([
  ["nl", "Voorwaarden"],
  ["en", "Terms"],
] as const)(
  "%s: the card column fold shows the catalogue text unmodified, in Dutch",
  (locale, label) => {
    const c = mount(locale);
    const folds = [...c.querySelectorAll<HTMLElement>('[data-testid="setup-conditions"]')];
    const gold = folds.find((f) => f.textContent?.includes("Synthetische"));
    expect(gold).toBeDefined();
    expect(gold!.tagName).toBe("DETAILS");
    expect(gold!.querySelector("summary")!.textContent).toBe(label);
    const line = gold!.querySelector("p")!;
    expect(line.textContent).toBe(CONDITIONS);
    expect(line.getAttribute("lang")).toBe("nl");
    expect(folds.some((f) => f.textContent?.includes("Alleen voor nieuwe klanten."))).toBe(true);
  },
);

test("a card without conditions text gets no fold", () => {
  document.cookie = "lavega_locale=nl";
  const none = { ...base, catalogue: [card(GOLD, 240, null), card("cheap-card", 0, null)] };
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <Optimalisatie
        txs={Array.from({ length: 12 }, (_, i) => spend(i + 1))}
        accounts={ACCOUNTS}
        rules={[]}
        own={ownAccounts(ACCOUNTS)}
        asOf="2026-01-15"
        entries={[]}
        facts={[]}
        onRateCommit={() => {}}
        cardAdvice={computeCardAdvice(none)}
      />,
    ),
  );
  expect(el.querySelector('[data-testid="setup-conditions"]')).toBeNull();
});

test.each(["nl", "en"] as const)(
  "%s: lang=nl is on the catalogue line of a savings fold only, not on the source note",
  (locale) => {
    document.cookie = `lavega_locale=${locale}`;
    el = document.createElement("div");
    document.body.append(el);
    root = createRoot(el);
    act(() =>
      root!.render(
        <Optimalisatie
          txs={[]}
          accounts={ACCOUNTS}
          rules={[]}
          own={ownAccounts(ACCOUNTS)}
          asOf="2026-01-15"
          entries={[]}
          facts={[]}
          onRateCommit={() => {}}
          cardAdvice={null}
          initialRates={[
            {
              bank: "Testbank",
              product: "Sparen",
              ratePct: 3,
              freeWithdrawal: true,
              conditions: "Synthetische spaarvoorwaarde.",
              sourceUrl: "https://example.test/rente",
              asOf: "2026-08-03",
            },
          ]}
        />,
      ),
    );
    const fold = el.querySelector<HTMLElement>('[data-testid="setup-conditions"]')!;
    expect(fold).not.toBeNull();
    expect(fold.querySelector("summary")!.hasAttribute("lang")).toBe(false);
    const lines = [...fold.querySelectorAll("p")];
    const catalogue = lines.find((p) => p.textContent === "Synthetische spaarvoorwaarde.")!;
    const source = fold.querySelector<HTMLElement>('[data-testid="setup-source-note"]')!;
    expect(source).not.toBeNull();
    expect(catalogue.getAttribute("lang")).toBe("nl");
    expect(source.hasAttribute("lang")).toBe(false);
    expect(source.textContent).toContain(locale === "nl" ? "Bron" : "Source");
  },
);

test("a card whose conditions text is an empty string gets no fold", () => {
  document.cookie = "lavega_locale=nl";
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  act(() =>
    root!.render(
      <Optimalisatie
        txs={Array.from({ length: 12 }, (_, i) => spend(i + 1))}
        accounts={ACCOUNTS}
        rules={[]}
        own={ownAccounts(ACCOUNTS)}
        asOf="2026-01-15"
        entries={[]}
        facts={[]}
        onRateCommit={() => {}}
        cardAdvice={computeCardAdvice({
          ...base,
          catalogue: [card(GOLD, 240, ""), card("cheap-card", 0, "")],
        })}
      />,
    ),
  );
  expect(el.querySelector('[data-testid="setup-conditions"]')).toBeNull();
});
