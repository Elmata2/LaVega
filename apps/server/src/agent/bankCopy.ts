import { addDays, amsterdamDay } from "@lavega/core";
import {
  BANK_COPY_MAX_AGE_MS,
  purgeBankCopies,
  runtimeDatabase,
  type AgentRepository,
  type Database,
} from "@lavega/database";
import { CONSENT_VERSION } from "../instinctConsent.js";
import { isWhatsappLinkExpired } from "../whatsapp/channel.js";
import { kindOf } from "./errors.js";
import type { BankPart } from "./unattendedFetch.js";

/* The sealed copy of the last bank read (migration 0048, consent 2027-01-v8). It exists only for
 * a user with the agent on, the current consent, WhatsApp linked and the WhatsApp AI consent.
 * A failure here never costs the caller its answer or message, and logs the error's name only. */

/** A question reads the bank again when the copy is older than this. */
export const COPY_REFRESH_MS = 4 * 60 * 60 * 1000;
/** An answer from data older than this says from what time it is. */
export const COPY_STATE_TIME_MS = 60 * 60 * 1000;
/** A scheduled run leaves a user alone when every bank's copy is younger than this. */
export const COPY_SKIP_MS = 60 * 60 * 1000;

/** The UTC hours of the scheduled reads; the same as the crons in scripts/vercel-build.mjs. */
export const BANK_READ_HOURS_UTC = [7, 11, 16] as const;
/** A Vercel cron may start this much after its hour. */
const CRON_LATE_MS = 60 * 60 * 1000;

/** The UTC hours of the crons that delete old copies: the 04:00 investing sync, the reads, and
 *  22:00, which only deletes. GitHub also calls the investing drain, at no fixed time, and that
 *  deletes too. */
export const BANK_COPY_PURGE_HOURS_UTC = [4, ...BANK_READ_HOURS_UTC, 22] as const;

/** What a run at `now` deletes: copies read at or before this. Rows are only deleted by a run,
 *  and one run can fail, so a row that would pass 24 hours before the run AFTER the next one,
 *  even a late one, goes now. */
export function bankCopyCutoff(now: Date): string {
  const hour = now.getUTCHours();
  const hours = [0, 24].flatMap((day) => BANK_COPY_PURGE_HOURS_UTC.map((h) => h + day));
  const afterNext = hours.filter((h) => h > hour)[1]!;
  const run =
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), afterNext) + CRON_LATE_MS;
  return new Date(run - BANK_COPY_MAX_AGE_MS).toISOString();
}

type CopyRepo = Pick<
  AgentRepository,
  "getSettings" | "getLink" | "putBankCopies" | "deleteBankCopy"
>;

const log = (event: string, error: unknown) =>
  console.log(JSON.stringify({ event: `bankcopy.${event}`, kind: kindOf(error) }));

/** For a job that is not about bank data: never throws, so the job goes on. */
export async function purgeBankCopiesBeside(given?: Database): Promise<void> {
  try {
    const database = given ?? runtimeDatabase();
    if (database) await purgeBankCopies(database, bankCopyCutoff(new Date()));
  } catch (error) {
    log("purge_failed", error);
  }
}

/** Up to which day a read at `readAt` is complete. A read of an earlier day saw only a part of
 *  that day, so the data ends the day before it. A read of today is treated as before. */
export function readDays(
  readAt: number,
  today: string,
): { dataTo: string; partlyReadDay?: string } {
  const day = amsterdamDay(new Date(readAt));
  return day < today ? { dataTo: addDays(day, -1), partlyReadDay: day } : { dataTo: today };
}

/** Whether this user may have a stored copy and scheduled reads. */
export async function keepsBankCopy(
  repo: Pick<AgentRepository, "getSettings" | "getLink">,
  now: number,
): Promise<boolean> {
  const [settings, link] = await Promise.all([repo.getSettings(), repo.getLink()]);
  return (
    settings?.enabled === true &&
    settings.consentVersion === CONSENT_VERSION &&
    link?.aiConsentAt != null &&
    !isWhatsappLinkExpired(link, now)
  );
}

/** `readAt` is the moment the read started. The repository repeats the conditions in the write
 *  itself, so a user who unlinks or turns the agent off during the read leaves no row. */
export async function storeBankCopies(
  repo: CopyRepo,
  parts: readonly BankPart[] | undefined,
  readAt: number,
): Promise<void> {
  if (!parts?.length) return;
  try {
    if (!(await keepsBankCopy(repo, readAt))) return;
    await repo.putBankCopies(
      parts.map((part) => ({ sessionId: part.sessionId, payload: part })),
      new Date(readAt).toISOString(),
      CONSENT_VERSION,
    );
  } catch (error) {
    log("write_failed", error);
  }
}

/** For a connection whose consent has ended but whose row is still there. */
export async function dropBankCopy(repo: CopyRepo, sessionId: string): Promise<void> {
  try {
    await repo.deleteBankCopy(sessionId);
  } catch (error) {
    log("delete_failed", error);
  }
}
