import { isSettlementLeg } from "../advisor/scopePersonal.js";
import { CREDIT_CARD_PAYMENT_CATEGORY } from "../categories.js";
import { addDays, daysInMonth, shiftMonth } from "../dates.js";
import type { Account, Rule, Tx } from "../model.js";
import { categorize, type OwnAccounts } from "../views.js";

/** The bank settlement counts as this card's payment from this many days before
 *  the payment day. */
const AUTO_PAID_LEAD_DAYS = 7;

export type CardPaymentStatus =
  | { kind: "no-day" }
  | { kind: "not-due"; dueOn: string }
  | { kind: "nothing-owed"; month: string }
  | { kind: "due"; month: string; dueOn: string }
  | { kind: "paid"; month: string; paidOn: string; source: "answer" | "bank" }
  | { kind: "snoozed"; month: string; until: string };

/** The payment day in a `YYYY-MM` month; a day past the month's end is its last day. */
export function dueDateIn(month: string, day: number): string {
  return `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, "0")}`;
}

/** Where one credit card stands this cycle. The current cycle is the most recent
 *  payment day on or before `asOf`, so one status per card and a new month
 *  replaces the old notice. Pure: no clock, no I/O.
 *
 *  `rules` and `own` categorise settlement rows the way the rest of the app does;
 *  a stored category wins, so both may be left out. */
export function cardPaymentStatus(i: {
  account: Account;
  /** Held credit cards, for the lone-settlement rule. */
  creditCardCount: number;
  txs: readonly Tx[];
  asOf: string;
  rules?: Rule[];
  own?: OwnAccounts;
}): CardPaymentStatus {
  const { account, asOf } = i;
  const day = account.paymentDueDay;
  if (day === undefined || !Number.isInteger(day) || day < 1 || day > 31) return { kind: "no-day" };

  const thisMonth = asOf.slice(0, 7);
  const thisDue = dueDateIn(thisMonth, day);
  const month = thisDue <= asOf ? thisMonth : shiftMonth(thisMonth, -1);
  const dueOn = month === thisMonth ? thisDue : dueDateIn(month, day);

  // A card first seen after this cycle's day was never asked about it.
  let firstSeen: string | null = account.linkedAt ?? null;
  for (const t of i.txs) {
    if (t.accountKey === account.key && (firstSeen === null || t.date < firstSeen))
      firstSeen = t.date;
  }
  if (firstSeen !== null && dueOn < firstSeen) return { kind: "not-due", dueOn: thisDue };

  const answer = account.paymentAnswers?.[month];
  if (answer?.paidOn !== undefined) {
    return { kind: "paid", month, paidOn: answer.paidOn, source: "answer" };
  }

  const from = addDays(dueOn, -AUTO_PAID_LEAD_DAYS);
  const rules = i.rules ?? [];
  const legs = i.txs.filter((t) => t.accountKey === account.key && t.amount > 0);
  const paid = i.txs
    .filter(
      (t) =>
        t.accountKey !== account.key &&
        t.amount < 0 &&
        t.date >= from &&
        t.date <= asOf &&
        categorize(t, rules, i.own) === CREDIT_CARD_PAYMENT_CATEGORY &&
        (i.creditCardCount === 1 || legs.some((l) => isSettlementLeg(t, l))),
    )
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (paid !== undefined) return { kind: "paid", month, paidOn: paid.date, source: "bank" };

  if (answer?.snoozedUntil !== undefined && answer.snoozedUntil > asOf) {
    return { kind: "snoozed", month, until: answer.snoozedUntil };
  }
  // Only an exact zero is "nothing owed". Some banks report a card's balance as positive
  // available credit, so a positive figure proves nothing and the owner is asked.
  if (account.balance === 0) return { kind: "nothing-owed", month };
  return { kind: "due", month, dueOn };
}
