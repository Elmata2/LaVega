import {
  accountGroup,
  isSideProduct,
  type AccountCostRow,
  type CostAlternative,
} from "@lavega/core";
import type { PackagePick } from "./bestSetupModel.js";

/** What the Bank line says. A change is a cheaper package at the same bank or a cheaper
 *  bank; a keep means no account has a cheaper option; unknown means a payment account's
 *  price could not be fixed, so the person is asked which package it is. */
export type BankPick =
  | {
      kind: "change";
      scope: "sameBank" | "otherBank";
      fromName: string;
      toProduct: string;
      savingPerYearCents: number;
    }
  | { kind: "keep"; name: string }
  | { kind: "unknown"; bank: string; packagePick?: PackagePick };

/** A held side, statutory or business product gets no advice, so it gives no line either. */
const heldIsSide = (cost: AccountCostRow["cost"]): boolean =>
  cost.kind === "known" &&
  (cost.matchedBy === "product-name" ? [cost.fee] : cost.agreeing).some(isSideProduct);

const currentName = (row: AccountCostRow): string =>
  row.cost.kind === "known" && row.cost.matchedBy === "product-name"
    ? row.cost.fee.product
    : row.account.name;

/** The one bank move across the payment accounts, in the order change, unknown, keep.
 *  On one row a cheaper bank beats a cheaper package: the core only offers it when it is
 *  worth the extra step. */
export function bankPickOf(
  rows: readonly AccountCostRow[],
  packagePickFor: (bank: string) => PackagePick | undefined,
  cardKeys: ReadonlySet<string> = new Set(),
): BankPick | null {
  // A row with no bank name has nothing the person can act on here: it gives no line.
  const own = rows.filter(
    (r) =>
      accountGroup(r.account) === "betaalrekening" &&
      !heldIsSide(r.cost) &&
      !cardKeys.has(r.account.key) &&
      !(r.cost.kind === "unknown" && r.cost.reason === "no-bank"),
  );
  if (own.length === 0) return null;

  let best: { row: AccountCostRow; alt: CostAlternative; scope: "sameBank" | "otherBank" } | null =
    null;
  for (const row of own) {
    const away = row.cheaperElsewhere;
    const alt = away ?? row.cheaperAtProvider;
    if (alt === null) continue;
    if (best === null || alt.savingPerYearCents > best.alt.savingPerYearCents) {
      best = { row, alt, scope: away === null ? "sameBank" : "otherBank" };
    }
  }
  if (best !== null) {
    const { row, alt, scope } = best;
    return {
      kind: "change",
      scope,
      fromName: currentName(row),
      toProduct: alt.fee.product,
      savingPerYearCents: alt.savingPerYearCents,
    };
  }

  // Only a product-unknown row has something to do (the picker). A provider-unknown row is
  // skipped, so it never hides a product-unknown one behind it. A bank that sells no current
  // account here (an untyped card issuer) has nothing to pick, and no picker means no line.
  for (const row of own) {
    if (row.cost.kind !== "unknown" || row.cost.reason !== "product-unknown") continue;
    if (row.candidates.length === 0) continue;
    const bank = row.account.bank.trim();
    const pick = packagePickFor(bank);
    if (pick === undefined) continue;
    return { kind: "unknown", bank, packagePick: pick };
  }
  // Rows that are unknown for any other reason give no line; with no known row left, no pick.
  const known = own.filter((r) => r.cost.kind === "known");
  if (known.length === 0) return null;
  return { kind: "keep", name: currentName(known[0]!) };
}
