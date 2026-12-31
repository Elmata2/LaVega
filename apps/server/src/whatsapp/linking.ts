import { randomUUID } from "node:crypto";
import {
  consumeLinkCode,
  diagnoseLinkCode,
  createAgentRepository,
  encryptBlob,
  LINK_CODE_ALPHABET,
  LINK_CODE_LENGTH,
  linkCodeHash,
  phoneHash,
  type Database,
} from "@lavega/database";
import { createRateLimiter, type RateLimiter } from "../agent/rateLimit.js";
import {
  showRead,
  WhatsAppSendError,
  whatsappClientFromEnv,
  type WhatsAppClient,
} from "./client.js";
import { WHATSAPP_COPY } from "./copy.js";
import type { Inbound, ReportOutcome } from "./webhook.js";

/* Linking by code: the user sends the code shown in settings to LaVega's number.
 * This is the only thing an unknown number can do, so it is the only thing that
 * ever gets a reply, and only on success. */

/* The shape of a code is the repository's own alphabet and length, so anything that could
 * not have been issued (a 6-character string, an I or a 0) never spends an attempt. */
const CODE = new RegExp(`^LV-[${LINK_CODE_ALPHABET}]{${LINK_CODE_LENGTH}}$`, "i");
/* Attempts per phone hash, spent before the code is looked at: the 8-char code
 * cannot be brute forced from one number. Over the limit = ignored, no reply. */
export const UNLINKED_ATTEMPTS = 5;
export const UNLINKED_WINDOW_MS = 15 * 60 * 1000;

/* Cheap first filter only. The real, durable throttle is in SQL
 * (agent_consume_link_code, migration 0041): this process forgets on a cold start. */
const sharedLimiter = createRateLimiter(UNLINKED_ATTEMPTS, UNLINKED_WINDOW_MS);
/* Everything else an unknown number sends: ignored, under a looser cap that
 * never touches the code budget, so ordinary chatter cannot lock out linking. */
export const UNLINKED_CHATTER = 60;
const chatterLimiter = createRateLimiter(UNLINKED_CHATTER, UNLINKED_WINDOW_MS);

/** Meta sends the sender as digits only ("wa_id"). */
export const toE164 = (from: string): string => `+${from.replace(/^\+/, "")}`;

export type LinkingDeps = {
  client?: WhatsAppClient | null;
  limiter?: RateLimiter;
  chatterLimiter?: RateLimiter;
  now?: () => number;
  locale?: (userId: string) => Promise<"nl" | "en">;
  /** Diagnostics (migration 0046): outcome words only, never the number, text or code. */
  report?: ReportOutcome;
};

export async function handleUnlinked(
  db: Database,
  inbound: Extract<Inbound, { kind: "text" }>,
  deps: LinkingDeps = {},
): Promise<"linked" | "ignored"> {
  const e164 = toE164(inbound.from);
  const hash = phoneHash(e164);

  const code = inbound.text.trim();
  if (!CODE.test(code)) {
    (deps.chatterLimiter ?? chatterLimiter)(hash);
    await deps.report?.("not_a_code");
    return "ignored";
  }
  if (!(deps.limiter ?? sharedLimiter)(hash)) {
    await deps.report?.("rate_limited");
    return "ignored";
  }

  const codeHash = linkCodeHash(code);
  /* Before the consume: it deletes the code row, and the reason would be lost. */
  const why = deps.report ? await diagnoseLinkCode(db, codeHash, hash) : null;
  const result = await consumeLinkCode(db, codeHash, hash, encryptBlob(e164));
  if (!result.ok) {
    /* A used code and one that never existed look the same (the row is deleted on use). */
    await deps.report?.(
      result.reason === "phone-taken"
        ? "phone_taken"
        : why && why !== "live_code"
          ? why
          : "code_rejected",
    );
    return "ignored";
  }
  await deps.report?.("linked");

  const client = deps.client === undefined ? whatsappClientFromEnv() : deps.client;
  if (!client) await deps.report?.("reply_skipped_no_client");
  if (client) {
    await showRead(client, inbound.wamid, false);
    try {
      const locale = await (deps.locale ?? defaultLocale(db))(result.userId);
      const now = deps.now?.() ?? Date.now();
      /* The user messaged us a moment ago, so the window is open. */
      await client.sendText(inbound.from, WHATSAPP_COPY[locale].linked, inbound.at, now);
      await deps.report?.("reply_sent");
      await createAgentRepository(db, result.userId)
        .appendEvent({
          id: randomUUID(),
          channel: "whatsapp",
          type: "message",
          body: { text: WHATSAPP_COPY[locale].linked, meta: { direction: "out" } },
        })
        .catch(() => undefined);
    } catch (error) {
      // The link stands; a lost confirmation is not worth undoing it.
      await deps.report?.("reply_failed", sendFailureDetail(error));
    }
  }
  return "linked";
}

/* Meta's HTTP status and error code tell a bad token (401, code 190) from a recipient outside
 * the test number's allow-list (code 131030) without the host's logs. The subcode and the token
 * fingerprint tell an expired token from a different one. Never the response body or the token. */
const sendFailureDetail = (error: unknown) =>
  error instanceof WhatsAppSendError
    ? [
        `${error.name}.meta.${error.status}`,
        ...(error.code === undefined ? [] : [error.code]),
        ...(error.code === undefined || error.subcode === undefined ? [] : [`s${error.subcode}`]),
        ...(error.tokenMark === undefined ? [] : [`k${error.tokenMark}`]),
      ].join(".")
    : (error as Error)?.name;

const defaultLocale = (db: Database) => async (userId: string) => {
  try {
    return (await createAgentRepository(db, userId).getSettings())?.locale ?? "nl";
  } catch {
    return "nl" as const;
  }
};

/** `+31612345678` -> `+•••••••••78`; the last two digits only. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `+${"•".repeat(Math.max(digits.length - 2, 0))}${digits.slice(-2)}`;
}
