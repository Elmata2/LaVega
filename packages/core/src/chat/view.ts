import type { Account, Rule, ScheduledFlow, Tx } from "../model.js";
import type { Bill, BillOccurrence } from "../bills/model.js";
import type { PlanResult } from "../plan/compute.js";

export type ChatLocale = "nl" | "en";

/** An account of which not every payment was read: the first and last day that it is
 *  complete for, or `unread` when no day is known to be complete. */
export type ReadCut = { accountKey: string; from?: string; to?: string; unread?: boolean };

/** Everything a chat tool may read: the unlocked vault, as loaded in the browser.
 *  Tools never write and never reach past this view. `plan` is null when the
 *  owner has no computed plan. `asOf` is the user's calendar day, never a clock. */
export type VaultView = {
  asOf: string;
  locale: ChatLocale;
  accounts: Account[];
  txs: Tx[];
  rules: Rule[];
  bills: Bill[];
  occurrences: BillOccurrence[];
  flows: ScheduledFlow[];
  plan: PlanResult | null;
  /** Which half of the money the lists above are about ("persoonlijk", "zakelijk" ...),
   *  as the owner has it selected. Echoed in every result so the answer can say so. */
  scope?: string;
  /** The first day the source can hold, for a source with a short history. */
  dataFrom?: string;
  /** Banks that could not be read. Every result names them. */
  missing?: string[];
  /** Every own account, also those outside `scope`: a transfer to one of them is not
   *  spending or income. Absent: `accounts`. */
  ownAccounts?: Account[];
  /** The `subscriptions` tool leaves transfers between own accounts out. The server sets it
   *  for WhatsApp; the browser does not. */
  subscriptionsWithoutOwnTransfers?: boolean;
  /** The source was read up to this day, so the days after the last row are covered. */
  dataTo?: string;
  /** The day after `dataTo`, of which only a first part was read: its payments count, and a
   *  period that holds it is never complete. The server sets it for a read of an earlier day. */
  partlyReadDay?: string;
  /** Every account was read over the whole of `dataFrom` to `dataTo`, so that is the coverage,
   *  also for an account whose first payment is later. The server sets it for WhatsApp. */
  wholeWindowRead?: boolean;
  /** With `wholeWindowRead`: the accounts that were not read over the whole window. */
  cuts?: ReadCut[];
  /** What the balances and totals leave out, said on every balances result. */
  notIncluded?: string;
  /** Set when there is nothing to look at: every tool returns this note and no figures. */
  emptyNote?: string;
};
