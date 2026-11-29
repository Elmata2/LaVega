import type { Account } from "@lavega/core";

/** A card fed by a file needs a new statement about once a month. Past this
 *  many days without newer data, the account asks for one. */
export const STATEMENT_STALE_DAYS = 35;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whole days since 1970-01-01 for an ISO day, or null when unreadable. UTC, so
 *  no time zone moves a day. */
function dayNumber(iso: string | null | undefined): number | null {
  const m = DAY.exec(iso ?? "");
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
}

/** True when a file-fed account (Amex, Trading 212 card) has no data newer than
 *  35 days: the newest of its newest transaction and its balance date is too
 *  old, or neither is known. No bank link refreshes these; only a new statement
 *  does. Other accounts: false. */
export function needsNewStatement(
  account: Account,
  latestTx: string | null,
  today: string,
): boolean {
  if (account.source !== "file") return false;
  const now = dayNumber(today);
  const days = [dayNumber(latestTx), dayNumber(account.balanceDate)].filter(
    (d): d is number => d !== null,
  );
  if (now === null || days.length === 0) return true;
  return now - Math.max(...days) > STATEMENT_STALE_DAYS;
}

/** True when `iso` lies more than `days` days before `today`. An unreadable
 *  date or today is not "old": the caller handles unknown separately. */
export function isOlderThan(iso: string, today: string, days: number): boolean {
  const a = dayNumber(iso);
  const b = dayNumber(today);
  return a !== null && b !== null && b - a > days;
}
