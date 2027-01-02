import { addDays, assignTxIds, type Account, type ReadCut, type Tx } from "@lavega/core";
import {
  ebAccountKey,
  mapEbAccount,
  mapEbTransaction,
  pickEbBalance,
  pickEbBalanceDate,
  type EbAccount,
  type EbBalance,
  type EbTransaction,
} from "@lavega/adapters";
import { loadConfig, type EbConfig } from "../config.js";
import { eb } from "../eb-client.js";
import {
  consentExpiresAt,
  fetchSessionItems,
  isConsentRejection,
  type EbSession,
  type PaymentsCut,
} from "../eb-routes.js";

/* The agent's own, UNATTENDED read of the bank. Banks allow only a few of
 * these a day, and a call counts as "user present" only when PSU headers are
 * sent, so nothing here ever sends one: PSU headers are opt-in on the eb client
 * and on `fetchSessionItems`, and this module never passes them.
 *
 * Nothing here writes a transaction anywhere, logs one, or lets a bank payload
 * escape inside an error. A caller may keep the mapped result, sealed, for a
 * WhatsApp user (bankCopy.ts). */

export const UNATTENDED_DAYS = 90;

const compactIban = (iban: string | undefined): string =>
  (iban ?? "").replace(/\s+/g, "").toUpperCase();

/** A transfer to another of the user's own accounts. Decided here because the mapped
 *  transaction drops the counterparty IBAN when the bank also sends a name. Only the
 *  category is set: the fields that make the transaction id stay as the app maps them. */
function markOwnTransfer(
  raw: EbTransaction,
  tx: Omit<Tx, "id">,
  accountIban: string,
  ownIbans: ReadonlySet<string>,
): Omit<Tx, "id"> {
  const other = compactIban((tx.amount < 0 ? raw.creditor_account : raw.debtor_account)?.iban);
  return other !== accountIban && ownIbans.has(other)
    ? { ...tx, category: "Eigen overboeking" }
    : tx;
}

/** What a read that stopped at the page limit is still complete for. The bank chooses the
 *  order, so it is taken from the booked rows; the day the read stopped on may be half read. */
function readCut(accountKey: string, rows: EbTransaction[], cut: PaymentsCut): ReadCut {
  const days = rows
    .filter((t) => (t as { status?: string }).status !== "PDNG")
    .map((t) => mapEbTransaction(t, accountKey, "EUR").date)
    .filter(Boolean);
  /* A period of unknown length is complete from the first payment the bank gave. */
  const start =
    cut.from === "unknown" ? days.reduce((a, b) => (a < b ? a : b), days[0] ?? "") : cut.from;
  if (start === "") return { accountKey, unread: true };
  const from = start === undefined ? {} : { from: start };
  if (!cut.pages) return { accountKey, ...from };
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last || first === last) return { accountKey, unread: true };
  const newestFirst = first > last;
  /* Every row has to follow the order: one that does not means the unread rest can be anywhere. */
  if (days.some((d, i) => i > 0 && (newestFirst ? d > days[i - 1]! : d < days[i - 1]!)))
    return { accountKey, unread: true };
  return newestFirst
    ? { accountKey, from: addDays(last, 1) }
    : { accountKey, ...from, to: addDays(last, -1) };
}

export type BankState = {
  bank: string;
  state: "ok" | "expired" | "refused";
  validUntil?: string;
};

/** What one bank connection returned, mapped. */
export type BankPart = {
  sessionId: string;
  bank: string;
  txs: Tx[];
  accounts: Account[];
  balances: { accountKey: string; cents: number }[];
  /** Accounts of which not every payment was read. */
  cuts: ReadCut[];
};

export type FetchOutcome =
  | {
      status: "ok";
      txs: Tx[];
      accounts: Account[];
      balances: { accountKey: string; cents: number }[];
      /** Earliest consent expiry over the banks that answered, ISO; null if none did. */
      consentExpiresAt: string | null;
      banks: BankState[];
      /** Accounts of which not every payment was read; absent when all were. */
      cuts?: ReadCut[];
      /** The same rows per connection that answered, for the stored copy. */
      parts?: BankPart[];
    }
  | { status: "no-bank" };

export async function fetchForAgent(
  userSessions: { sessionId: string; payload: EbSession; createdAt: string }[],
  now: number,
  deps: {
    eb?: typeof eb;
    config?: EbConfig;
    signal?: AbortSignal;
    onExpiredSession?: (sessionId: string) => Promise<void> | void;
  } = {},
): Promise<FetchOutcome> {
  if (deps.signal?.aborted) throw deps.signal.reason ?? new DOMException("Aborted", "AbortError");
  if (userSessions.length === 0) return { status: "no-bank" };

  const cfg = deps.config ?? loadConfig();
  const client = deps.eb ?? eb;
  const txs: Tx[] = [];
  const accounts: Account[] = [];
  const balances: { accountKey: string; cents: number }[] = [];
  const banks: BankState[] = [];
  const cuts: ReadCut[] = [];
  const parts: BankPart[] = [];
  let earliestOk = Infinity;
  /* Every connected account, also at a bank that is expired or refuses today. */
  const ownIbans = new Set(
    userSessions
      .flatMap(({ payload }) => payload.accounts as EbAccount[])
      .map((a) => compactIban(a.account_id?.iban))
      .filter(Boolean),
  );

  for (const { sessionId, payload, createdAt } of userSessions) {
    if (deps.signal?.aborted) throw deps.signal.reason ?? new DOMException("Aborted", "AbortError");
    const expiry = consentExpiresAt(payload, createdAt);
    const validUntil = Number.isFinite(expiry) ? new Date(expiry).toISOString() : undefined;
    if (expiry <= now) {
      await deps.onExpiredSession?.(sessionId);
      banks.push({ bank: payload.aspsp, state: "expired", ...(validUntil ? { validUntil } : {}) });
      continue;
    }
    try {
      const cutAccounts = new Map<unknown, PaymentsCut>();
      const items = await fetchSessionItems(cfg, payload, UNATTENDED_DAYS, client, (a, cut) =>
        cutAccounts.set(a, cut),
      );
      const sTxs: Tx[] = [];
      const sAccounts: Account[] = [];
      const sBalances: { accountKey: string; cents: number }[] = [];
      const sCuts: ReadCut[] = [];
      for (const item of items) {
        const raw = item.account as EbAccount;
        const balance = pickEbBalance(item.balances as EbBalance[]);
        const account = mapEbAccount(
          { ...raw, aspsp: payload.aspsp },
          balance,
          pickEbBalanceDate(item.balances as EbBalance[]),
        );
        sAccounts.push(account);
        if (balance !== null) {
          sBalances.push({ accountKey: account.key, cents: Math.round(balance * 100) });
        }
        const key = ebAccountKey(raw);
        const iban = compactIban(raw.account_id?.iban);
        const cut = cutAccounts.get(item.account);
        if (cut) sCuts.push(readCut(key, item.transactions as EbTransaction[], cut));
        sTxs.push(
          ...assignTxIds(
            (item.transactions as EbTransaction[])
              .map((t) =>
                markOwnTransfer(t, mapEbTransaction(t, key, account.currency), iban, ownIbans),
              )
              .filter((t) => t.date !== ""),
          ),
        );
      }
      txs.push(...sTxs);
      accounts.push(...sAccounts);
      balances.push(...sBalances);
      cuts.push(...sCuts);
      parts.push({
        sessionId,
        bank: payload.aspsp,
        txs: sTxs,
        accounts: sAccounts,
        balances: sBalances,
        cuts: sCuts,
      });
      earliestOk = Math.min(earliestOk, expiry);
      banks.push({ bank: payload.aspsp, state: "ok", ...(validUntil ? { validUntil } : {}) });
    } catch (e) {
      const expired = isConsentRejection(e);
      if (expired) await deps.onExpiredSession?.(sessionId);
      banks.push({
        bank: payload.aspsp,
        state: expired ? "expired" : "refused",
        ...(validUntil ? { validUntil } : {}),
      });
    }
  }
  return {
    status: "ok",
    txs,
    accounts,
    balances,
    consentExpiresAt: Number.isFinite(earliestOk) ? new Date(earliestOk).toISOString() : null,
    banks,
    parts,
    ...(cuts.length ? { cuts } : {}),
  };
}
