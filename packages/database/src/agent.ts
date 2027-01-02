import { createHash, createHmac, randomInt, randomUUID } from "node:crypto";
import type { QueryResultRow } from "@neondatabase/serverless";
import {
  encryptBlob,
  encryptionKey,
  isUniqueViolation,
  tryDecryptBlob,
  withTenant,
  withTenantStatement,
  type Database,
} from "./index.js";

/*
 * Instinct agent storage (ADR 0014, migration 0039). Free text and payloads are
 * sealed with encryptBlob (ADR 0007) before they reach Neon; the plain columns
 * are only what a query has to filter on. Transactions, balances and IBANs are
 * never stored here.
 *
 * Every repository is bound to one user. That includes `purgeOlderThan`: the
 * nightly job calls it once per tenant, so no statement in this file crosses
 * users.
 */

export type AgentChannel = "feed" | "push" | "email" | "whatsapp";
export type AgentSettings = {
  enabled: boolean;
  channels: AgentChannel[];
  sendHour: number;
  locale: "nl" | "en";
  email: string | null;
  consentVersion: string;
  consentedAt: string | null;
};
export type AgentState = {
  lastSentDate: string | null;
  sentKeys: { key: string; date: string }[];
  lastTipDate: string | null;
  expiryRemindedFor: string | null;
  expiryPausedNoted: boolean;
};
/** Same shape as `Rule` in @lavega/core, which this package does not depend on. */
export type AgentRule = { id: string; match: string; category: string };
export type AgentMirror = {
  rules: AgentRule[];
  dueDates: { kind: "vat" | "other"; label: string; date: string }[];
  cardOffer: { name: string; yearlyGainCents: number; computedAt: string } | null;
  /** Hashed account keys of the business accounts; see core's `AgentMirror`. */
  businessAccounts?: string[];
};

export type AgentEventType =
  | "message"
  | "approval_request"
  | "approval_response"
  | "action"
  | "action_result"
  | "error";
export type AgentEvent = {
  id: string;
  channel: AgentChannel;
  type: AgentEventType;
  body: { text: string; meta?: Record<string, string | number> };
  createdAt: string;
};

export type UserMemory = {
  id: string;
  kind: "preference" | "goal" | "context";
  text: string;
  createdAt: string;
};
export type SaveMemoryResult =
  | { status: "saved"; memory: UserMemory }
  | { status: "duplicate" | "full" | "skipped" };
export const MEMORY_LIMIT = 30;

/** How long a stored bank read may be used. */
export const BANK_COPY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** One bank connection's last read; `fetchedAt` is when that read started. */
export type BankCopyRow<T> = { sessionId: string; payload: T; fetchedAt: string };

export type ChatEvent = { id: string; role: "user" | "assistant"; content: string };
/** Rows opened for one history read: far above a day's questions and answers. */
const CHAT_SCAN_ROWS = 100;

export const EVENT_RETENTION_DAYS = 90;
/** How long an entry in the sent-keys list may suppress a repeat. The same 30
 *  days as `REPEAT_WINDOW_DAYS` in @lavega/core, which this package does not
 *  depend on; keep the two in step. The daily sweep prunes entries past it. */
export const SENT_KEYS_RETENTION_DAYS = 30;

/** A stored blob exists but cannot be opened (key rotated or data damaged).
 *  Reads throw this instead of answering "empty", and partial writes refuse to
 *  overwrite it: the ciphertext may still be openable with a restored key. */
export class UnreadableAgentDataError extends Error {
  constructor(what: string) {
    super(`Stored agent ${what} cannot be read with the current LAVEGA_ENCRYPTION_KEY`);
    this.name = "UnreadableAgentDataError";
  }
}

const DAY = "YYYY-MM-DD";

const EMPTY_STATE: AgentState = {
  lastSentDate: null,
  sentKeys: [],
  lastTipDate: null,
  expiryRemindedFor: null,
  expiryPausedNoted: false,
};

const iso = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : String(value);

/**
 * The stored form of an event's dedupe key.
 *
 * `agent_events.dedupe_key` is a clear-text column, so it must never hold a
 * merchant name or an amount. The key is HMAC-SHA256 (hex) of the caller's
 * parts under `AGENT_DEDUPE_HMAC_KEY` (32 bytes, 64 hex characters), so equal
 * parts collide and nothing can be read back from the column.
 */
export function agentDedupeKey(parts: readonly string[]): string {
  return createHmac("sha256", dedupeSecret()).update(JSON.stringify(parts)).digest("hex");
}

function dedupeSecret(): Buffer {
  const secret = process.env.AGENT_DEDUPE_HMAC_KEY;
  if (!secret || !/^[0-9a-f]{64}$/i.test(secret))
    throw new Error("AGENT_DEDUPE_HMAC_KEY is required (32 bytes, 64 hex characters)");
  return Buffer.from(secret, "hex");
}

/**
 * The agent needs the dedupe HMAC key and the encryption key. Messages name the
 * variable and never its value. This is a check, not a boot hook: the cron calls
 * it at the start of every run and each agent route calls it on every request, so a
 * missing key fails that request or run closed.
 */
export function assertAgentConfig(): void {
  dedupeSecret();
  encryptionKey();
}

/*
 * WhatsApp link (migration 0041). The phone number is personal data: it is
 * sealed with encryptBlob, and `phoneHash` (HMAC under AGENT_PHONE_HMAC_KEY) is
 * the only lookup key. Nothing here logs or returns a code, hash or number
 * beyond what the caller asked for.
 */
function phoneSecret(): Buffer {
  const secret = process.env.AGENT_PHONE_HMAC_KEY;
  if (!secret || !/^[0-9a-f]{64}$/i.test(secret))
    throw new Error("AGENT_PHONE_HMAC_KEY is required (32 bytes, 64 hex characters)");
  return Buffer.from(secret, "hex");
}

/** Boot check for the WhatsApp channel: fails closed, never names a value. */
export function assertWhatsappConfig(): void {
  phoneSecret();
}

/** HMAC-SHA256 (hex) of an E.164 number; the lookup key for inbound messages. */
export function phoneHash(e164: string): string {
  return createHmac("sha256", phoneSecret()).update(`phone:${e164}`).digest("hex");
}

/** HMAC-SHA256 (hex) of a link code, case and spacing insensitive. */
export function linkCodeHash(code: string): string {
  return createHmac("sha256", phoneSecret())
    .update(`link-code:${code.trim().toUpperCase()}`)
    .digest("hex");
}

/** No I, L, O, 0 or 1: a code read aloud or typed from a phone screen stays unambiguous. */
export const LINK_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** 31^8 is about 8.5e11 codes. With 5 tries per number per 15 minutes and no global cap,
 *  guessing a live code is not feasible; a global cap would let a few hundred hostile
 *  numbers block everyone's linking. */
export const LINK_CODE_LENGTH = 8;
const LINK_CODE_MINUTES = 15;

function newLinkCode(): string {
  let tail = "";
  for (let i = 0; i < LINK_CODE_LENGTH; i++)
    tail += LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)];
  return `LV-${tail}`;
}

export type WhatsappLink = {
  phone: string;
  linkedAt: string;
  lastInboundAt: string | null;
  /** When the user agreed that WhatsApp questions go to the AI provider; null = never. */
  aiConsentAt: string | null;
};

/** A write that lands only while the user still has the agent switched on. */
export type WriteResult = "stored" | "skipped";

export type AgentRepository = {
  getSettings(): Promise<AgentSettings | null>;
  putSettings(s: AgentSettings): Promise<void>;
  getState(): Promise<AgentState>;
  /** True for the first caller of a day only; the claim is the "one message a day" lock. It only
   *  moves forward: a day on or before the stored claim is refused. */
  claimDay(today: string): Promise<boolean>;
  releaseDay(today: string, restoreTo?: string | null): Promise<void>;
  /** "skipped" when the agent is off (or was turned off meanwhile): nothing is written. */
  putState(patch: Partial<AgentState>): Promise<WriteResult>;
  /** True while fewer than `max` fetches were taken today; the count resets on a new day. */
  takeFetchBudget(today: string, max: number): Promise<boolean>;
  getMirror(): Promise<AgentMirror | null>;
  /** "skipped" when the agent is off (or was turned off meanwhile): nothing is written. */
  putMirror(m: AgentMirror): Promise<WriteResult>;
  /** "skipped" when the agent is off (or was turned off meanwhile): nothing is written. */
  putPush(sub: PushSubscriptionJSON): Promise<WriteResult>;
  listPush(): Promise<PushSubscriptionJSON[]>;
  deletePush(endpoint: string): Promise<void>;
  /** A fresh one-time code for linking WhatsApp; replaces any earlier code. Only its HMAC is stored.
   *  Calling it records that the user agreed to AI processing of WhatsApp questions.
   *  "skipped" when the agent is off (or was turned off meanwhile): no code is stored. */
  createLinkCode(): Promise<{ code: string; expiresAt: string } | "skipped">;
  getLink(): Promise<WhatsappLink | null>;
  unlink(): Promise<void>;
  /** Stamp the time of the user's latest inbound WhatsApp message. */
  touchInbound(at: string): Promise<void>;
  /** Oldest first; a row that cannot be opened is left out. */
  listMemories(): Promise<UserMemory[]>;
  /** At most MEMORY_LIMIT rows; the same text (trimmed, any case) is a duplicate. `replaces`
   *  updates that row; an id this user does not have saves a new one. "skipped" = agent off. */
  saveMemory(m: {
    kind: UserMemory["kind"];
    text: string;
    replaces?: string;
  }): Promise<SaveMemoryResult>;
  deleteMemory(id: string): Promise<boolean>;
  deleteAllMemories(): Promise<number>;
  /** Copies read less than 24 hours before `now`; a row that cannot be opened is left out. */
  listBankCopies<T>(now: number): Promise<BankCopyRow<T>[]>;
  /** One row per bank connection, sealed. "skipped", with nothing written, unless the agent is
   *  on with `consentVersion` and WhatsApp is linked with the AI consent. A connection that no
   *  longer exists is left out, and a stored read that started later stays. */
  putBankCopies(
    copies: readonly { sessionId: string; payload: unknown }[],
    fetchedAt: string,
    consentVersion: string,
  ): Promise<WriteResult>;
  deleteBankCopy(sessionId: string): Promise<void>;
  /** Settings, state, mirror, push subscriptions, events, memories, bank copies and WhatsApp
   *  link: the turn-off. */
  deleteAll(): Promise<void>;
  /** `dedupeKey` is hashed here with `agentDedupeKey`; pass the plain key. */
  appendEvent(
    e: Omit<AgentEvent, "createdAt"> & { dedupeKey?: string | readonly string[] },
  ): Promise<"stored" | "duplicate" | "skipped">;
  /** Newest first. `before` is the (createdAt, id) of the last event seen (exclusive). */
  /** The WhatsApp questions and model answers since `sinceIso`, newest `limit`, oldest first.
   *  Fixed notices, errors and buttons are left out. */
  recentChat(sinceIso: string, limit: number): Promise<ChatEvent[]>;
  listEvents(opts: {
    channel?: AgentChannel;
    limit: number;
    before?: { createdAt: string; id: string };
  }): Promise<AgentEvent[]>;
  deleteEvent(id: string): Promise<boolean>;
  deleteConversation(channel: AgentChannel): Promise<number>;
  /** This user's events older than `days` days. Called once per tenant. */
  purgeOlderThan(days: number): Promise<number>;
  /** Drop this user's sent-keys entries older than `days` days (issue #417), so
   *  the list cannot grow for a user who never writes another message. The
   *  sealed blob is opened and re-sealed here; unreadable ciphertext is left
   *  alone for a restored key. Returns the number of entries removed. */
  pruneSentKeys(days: number): Promise<number>;
};

const priorClaimDateByDb = new WeakMap<Database, Map<string, string | null>>();

function priorClaimsFor(db: Database): Map<string, string | null> {
  let map = priorClaimDateByDb.get(db);
  if (!map) {
    map = new Map();
    priorClaimDateByDb.set(db, map);
  }
  return map;
}

export function createAgentRepository(
  db: Database,
  userId: string | undefined | null,
): AgentRepository {
  const ME = "current_setting('app.user_id')";
  const claimMapKey = (today: string) => `${userId ?? ""}:${today}`;
  const clearPriorClaims = () => {
    const map = priorClaimDateByDb.get(db);
    if (!map) return;
    const prefix = `${userId ?? ""}:`;
    for (const key of map.keys()) {
      if (key.startsWith(prefix)) map.delete(key);
    }
  };
  /* The turn-off race: deleteAll can run between a caller's settings read and its write. Writes
   * that would re-create state or events only happen while an enabled settings row exists.
   * FOR SHARE makes a concurrent deleteAll (which removes the settings row first) wait for
   * this statement, or makes this statement see the row gone. */
  const ENABLED = `EXISTS (SELECT 1 FROM personal.agent_settings gs WHERE gs.user_id = ${ME} AND gs.enabled FOR SHARE)`;

  const CREATED_AT = `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const MEMORIES = `SELECT id, kind, text_blob, ${CREATED_AT} AS created_at
    FROM personal.agent_memories WHERE user_id = ${ME}
    ORDER BY personal.agent_memories.created_at, id`;
  const readMemory = (row: QueryResultRow): UserMemory[] => {
    const text = tryDecryptBlob<string>(row.text_blob as Buffer);
    if (!text.readable) return [];
    const kind = row.kind as UserMemory["kind"];
    return [{ id: String(row.id), kind, text: text.value, createdAt: String(row.created_at) }];
  };

  async function readState(client: {
    query: (t: string, p?: unknown[]) => Promise<{ rows: QueryResultRow[] }>;
  }): Promise<AgentState & { sentKeysUnreadable: boolean }> {
    const result = await client.query(
      `SELECT to_char(last_sent_date, '${DAY}') AS last_sent_date, sent_keys_blob,
              to_char(last_tip_date, '${DAY}') AS last_tip_date,
              to_char(expiry_reminded_for, '${DAY}') AS expiry_reminded_for,
              expiry_paused_noted
       FROM personal.agent_state WHERE user_id = ${ME}`,
    );
    const row = result.rows[0];
    if (!row) return { ...EMPTY_STATE, sentKeys: [], sentKeysUnreadable: false };
    const keys = row.sent_keys_blob
      ? tryDecryptBlob<AgentState["sentKeys"]>(row.sent_keys_blob)
      : null;
    return {
      sentKeysUnreadable: keys?.readable === false,
      lastSentDate: (row.last_sent_date as string | null) ?? null,
      sentKeys: keys?.readable ? keys.value : [],
      lastTipDate: (row.last_tip_date as string | null) ?? null,
      expiryRemindedFor: (row.expiry_reminded_for as string | null) ?? null,
      expiryPausedNoted: Boolean(row.expiry_paused_noted),
    };
  }

  return {
    async getSettings() {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT enabled, channels_blob, send_hour, locale, email_blob, consent_text_version,
                  consented_at FROM personal.agent_settings WHERE user_id = ${ME}`,
        );
        const row = result.rows[0];
        if (!row) return null;
        const channels = row.channels_blob
          ? tryDecryptBlob<AgentChannel[]>(row.channels_blob as Buffer)
          : null;
        const email = row.email_blob ? tryDecryptBlob<string>(row.email_blob as Buffer) : null;
        if (channels?.readable === false || email?.readable === false)
          throw new UnreadableAgentDataError("settings");
        return {
          enabled: Boolean(row.enabled),
          channels: channels?.readable ? channels.value : [],
          sendHour: Number(row.send_hour),
          locale: row.locale as "nl" | "en",
          email: email?.readable ? email.value : null,
          consentVersion: String(row.consent_text_version ?? ""),
          consentedAt: row.consented_at ? iso(row.consented_at) : null,
        };
      });
    },
    async putSettings(s) {
      if (!s.enabled) {
        await withTenant(db, userId, async (client) => {
          for (const table of AGENT_TABLES)
            await client.query(`DELETE FROM ${table} WHERE user_id = ${ME}`);
        });
        clearPriorClaims();
        return;
      }
      const channelsBlob = encryptBlob(s.channels);
      const emailBlob = s.email === null ? null : encryptBlob(s.email);
      await withTenantStatement(db, userId, async (client) => {
        await client.query(
          `INSERT INTO personal.agent_settings
             (user_id, enabled, channels_blob, send_hour, locale, email_blob, consent_text_version, consented_at)
           VALUES (${ME}, $1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO UPDATE SET
             enabled = EXCLUDED.enabled, channels_blob = EXCLUDED.channels_blob,
             send_hour = EXCLUDED.send_hour, locale = EXCLUDED.locale,
             email_blob = EXCLUDED.email_blob,
             consent_text_version = EXCLUDED.consent_text_version,
             consented_at = EXCLUDED.consented_at, updated_at = CURRENT_TIMESTAMP`,
          [
            s.enabled,
            channelsBlob,
            s.sendHour,
            s.locale,
            emailBlob,
            s.consentVersion,
            s.consentedAt,
          ],
        );
      });
    },

    async getState() {
      const { sentKeysUnreadable, ...state } = await withTenant(db, userId, (client) =>
        readState(client),
      );
      if (sentKeysUnreadable) throw new UnreadableAgentDataError("state");
      return state;
    },
    async claimDay(today) {
      return withTenant(db, userId, async (client) => {
        await client.query(
          `INSERT INTO personal.agent_state (user_id) SELECT ${ME} WHERE ${ENABLED}
           ON CONFLICT (user_id) DO NOTHING`,
        );
        const prior = await client.query<{ prev: string | null }>(
          `SELECT to_char(last_sent_date, '${DAY}') AS prev
           FROM personal.agent_state WHERE user_id = ${ME} FOR UPDATE`,
        );
        const prev = (prior.rows[0]?.prev as string | null) ?? null;
        const result = await client.query(
          `UPDATE personal.agent_state SET last_sent_date = $1::date
           WHERE user_id = ${ME} AND (last_sent_date IS NULL OR last_sent_date < $1::date)
             AND ${ENABLED}
           RETURNING 1`,
          [today],
        );
        if ((result.rows?.length ?? 0) > 0) {
          priorClaimsFor(db).set(claimMapKey(today), prev);
          return true;
        }
        return false;
      });
    },
    async releaseDay(today, restoreTo) {
      const map = priorClaimsFor(db);
      const key = claimMapKey(today);
      const nextDate = restoreTo !== undefined ? restoreTo : (map.get(key) ?? null);
      await withTenantStatement(db, userId, async (client) => {
        await client.query(
          `UPDATE personal.agent_state SET last_sent_date = $2::date
           WHERE user_id = ${ME} AND last_sent_date = $1::date`,
          [today, nextDate],
        );
      });
      map.delete(key);
    },
    async putState(patch) {
      return withTenant(db, userId, async (client): Promise<WriteResult> => {
        await client.query(
          `INSERT INTO personal.agent_state (user_id) SELECT ${ME} WHERE ${ENABLED}
           ON CONFLICT (user_id) DO NOTHING`,
        );
        const locked = await client.query(
          `SELECT 1 FROM personal.agent_state WHERE user_id = ${ME} AND ${ENABLED} FOR UPDATE`,
        );
        if ((locked.rows?.length ?? 0) === 0) return "skipped";
        const { sentKeysUnreadable, ...current } = await readState(client);
        // A patch that leaves sentKeys alone must not write a blank over ciphertext it cannot open.
        if (sentKeysUnreadable && patch.sentKeys === undefined)
          throw new UnreadableAgentDataError("state");
        const next = { ...current, ...patch };
        await client.query(
          `UPDATE personal.agent_state SET last_sent_date = $1::date, sent_keys_blob = $2,
             last_tip_date = $3::date, expiry_reminded_for = $4::date, expiry_paused_noted = $5
           WHERE user_id = ${ME}`,
          [
            next.lastSentDate,
            encryptBlob(next.sentKeys),
            next.lastTipDate,
            next.expiryRemindedFor,
            next.expiryPausedNoted,
          ],
        );
        return "stored";
      });
    },
    async takeFetchBudget(today, max) {
      if (max < 1) return false;
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query(
          `INSERT INTO personal.eb_daily_reads (user_id, fetches_today, fetches_day)
           SELECT ${ME}, 1, $1::date WHERE ${ENABLED}
           ON CONFLICT (user_id) DO UPDATE SET
             fetches_today = CASE WHEN personal.eb_daily_reads.fetches_day = $1::date
               THEN personal.eb_daily_reads.fetches_today + 1 ELSE 1 END,
             fetches_day = $1::date
           WHERE ${ENABLED}
             AND (personal.eb_daily_reads.fetches_day IS DISTINCT FROM $1::date
                  OR personal.eb_daily_reads.fetches_today < $2)
           RETURNING 1`,
          [today, max],
        );
        return (result.rows?.length ?? 0) > 0;
      });
    },

    async getMirror() {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT payload_blob FROM personal.agent_mirror WHERE user_id = ${ME}`,
        );
        const blob = result.rows[0]?.payload_blob as Buffer | null | undefined;
        if (!blob) return null;
        const payload = tryDecryptBlob<AgentMirror>(blob);
        if (!payload.readable) throw new UnreadableAgentDataError("mirror");
        return payload.value;
      });
    },
    async putMirror(m) {
      const blob = encryptBlob(m);
      return withTenantStatement(db, userId, async (client): Promise<WriteResult> => {
        const result = await client.query(
          `INSERT INTO personal.agent_mirror (user_id, payload_blob)
           SELECT ${ME}, $1 WHERE ${ENABLED}
           ON CONFLICT (user_id) DO UPDATE SET payload_blob = EXCLUDED.payload_blob,
             updated_at = CURRENT_TIMESTAMP
           RETURNING 1`,
          [blob],
        );
        return (result.rows?.length ?? 0) > 0 ? "stored" : "skipped";
      });
    },

    async putPush(sub) {
      const blob = encryptBlob(sub);
      const hash = createHash("sha256").update(String(sub.endpoint)).digest("hex");
      return withTenantStatement(db, userId, async (client): Promise<WriteResult> => {
        // No UPDATE grant on this table: a known endpoint is left as it is. The gate row
        // tells "agent off" (skipped) from "already known" (stored, nothing to do).
        const result = await client.query<QueryResultRow>(
          `WITH gate AS (SELECT 1 AS ok WHERE ${ENABLED}),
                ins AS (
                  INSERT INTO personal.agent_push_subscriptions (user_id, endpoint_hash, subscription_blob)
                  SELECT ${ME}, $1::text, $2::bytea FROM gate
                  ON CONFLICT (user_id, endpoint_hash) DO NOTHING RETURNING 1
                )
           SELECT (SELECT count(*) FROM gate)::int AS enabled`,
          [hash, blob],
        );
        return Number(result.rows[0]?.enabled ?? 0) > 0 ? "stored" : "skipped";
      });
    },
    async listPush() {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT subscription_blob FROM personal.agent_push_subscriptions
           WHERE user_id = ${ME} ORDER BY created_at`,
        );
        return result.rows.flatMap((row) => {
          const sub = tryDecryptBlob<PushSubscriptionJSON>(row.subscription_blob as Buffer);
          return sub.readable ? [sub.value] : [];
        });
      });
    },
    async deletePush(endpoint) {
      const hash = createHash("sha256").update(endpoint).digest("hex");
      await withTenantStatement(db, userId, async (client) => {
        await client.query(
          `DELETE FROM personal.agent_push_subscriptions WHERE user_id = ${ME} AND endpoint_hash = $1`,
          [hash],
        );
      });
    },

    async createLinkCode() {
      const expiryColumn = `to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
      // A code collision with another user's live code is 1 in ~8.5e11; retry rather than fail.
      for (let attempt = 0; ; attempt++) {
        const code = newLinkCode();
        try {
          const row = await withTenant(db, userId, async (client) => {
            // The upsert below replaces this user's earlier code, expired or not. No separate
            // DELETE: it would lock the code table before the settings lock (deleteAll's order is
            // the reverse).
            const result = await client.query<QueryResultRow>(
              `INSERT INTO personal.agent_link_codes (user_id, code_hash, expires_at, ai_consent_at)
               SELECT ${ME}, $1, CURRENT_TIMESTAMP + make_interval(mins => $2::int), CURRENT_TIMESTAMP
               WHERE ${ENABLED}
               ON CONFLICT (user_id) DO UPDATE SET
                 code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
                 ai_consent_at = EXCLUDED.ai_consent_at
               RETURNING ${expiryColumn} AS expires_at`,
              [linkCodeHash(code), LINK_CODE_MINUTES],
            );
            return result.rows[0] ?? null;
          });
          if (!row) return "skipped";
          return { code, expiresAt: String(row.expires_at) };
        } catch (error) {
          if (attempt < 2 && isUniqueViolation(error)) continue;
          throw error;
        }
      }
    },
    async getLink() {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT phone_blob,
                  to_char(ai_consent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ai_consent_at,
                  to_char(linked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS linked_at,
                  to_char(last_inbound_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_inbound_at
           FROM personal.agent_whatsapp WHERE user_id = ${ME}`,
        );
        const row = result.rows[0];
        if (!row) return null;
        const phone = row.phone_blob ? tryDecryptBlob<string>(row.phone_blob as Buffer) : null;
        if (!phone?.readable) throw new UnreadableAgentDataError("WhatsApp link");
        return {
          phone: phone.value,
          linkedAt: String(row.linked_at),
          lastInboundAt: row.last_inbound_at ? String(row.last_inbound_at) : null,
          aiConsentAt: row.ai_consent_at ? String(row.ai_consent_at) : null,
        };
      });
    },
    async unlink() {
      // A pending code goes with the link: it must not re-link within its 15 minutes.
      await withTenant(db, userId, async (client) => {
        await client.query(`DELETE FROM personal.agent_whatsapp WHERE user_id = ${ME}`);
        await client.query(`DELETE FROM personal.agent_link_codes WHERE user_id = ${ME}`);
        await client.query(`DELETE FROM personal.agent_bank_copy WHERE user_id = ${ME}`);
      });
    },
    async touchInbound(at) {
      await withTenantStatement(db, userId, async (client) => {
        await client.query(
          `UPDATE personal.agent_whatsapp SET last_inbound_at = GREATEST(COALESCE(last_inbound_at, $1::timestamptz), $1::timestamptz) WHERE user_id = ${ME}`,
          [at],
        );
      });
    },

    async listMemories() {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(MEMORIES);
        return result.rows.flatMap(readMemory);
      });
    },
    async saveMemory({ kind, text, replaces }) {
      const trimmed = text.trim();
      const blob = encryptBlob(trimmed);
      return withTenant(db, userId, async (client): Promise<SaveMemoryResult> => {
        /* The settings row is the per-user lock: a second save waits here, then reads what
         * the first one committed, so neither the limit nor the duplicate check can race. */
        const on = await client.query(
          `SELECT 1 FROM personal.agent_settings WHERE user_id = ${ME} AND enabled FOR UPDATE`,
        );
        if ((on.rows?.length ?? 0) === 0) return { status: "skipped" };
        const { rows } = await client.query<QueryResultRow>(MEMORIES);
        const old = rows.find((row) => String(row.id) === replaces);
        const same = trimmed.toLowerCase();
        // Texts are sealed, so the comparison happens here, not in SQL.
        if (
          rows
            .filter((row) => row !== old)
            .flatMap(readMemory)
            .some((m) => m.text.toLowerCase() === same)
        )
          return { status: "duplicate" };
        if (old) {
          await client.query(
            `UPDATE personal.agent_memories SET kind = $2, text_blob = $3
             WHERE user_id = ${ME} AND id = $1`,
            [replaces, kind, blob],
          );
          const memory = { id: String(old.id), kind, text: trimmed };
          return { status: "saved", memory: { ...memory, createdAt: String(old.created_at) } };
        }
        // Unreadable rows count too: a restored key must not reveal more than the limit.
        if (rows.length >= MEMORY_LIMIT) return { status: "full" };
        const id = randomUUID();
        const inserted = await client.query<QueryResultRow>(
          `INSERT INTO personal.agent_memories (user_id, id, kind, text_blob)
           VALUES (${ME}, $1, $2, $3)
           RETURNING ${CREATED_AT} AS created_at`,
          [id, kind, blob],
        );
        const createdAt = String(inserted.rows[0]?.created_at);
        return { status: "saved", memory: { id, kind, text: trimmed, createdAt } };
      });
    },
    async deleteMemory(id) {
      return withTenantStatement(db, userId, async (client) => {
        // id::text, so that a malformed id is "not found" instead of a cast error.
        const result = await client.query(
          `DELETE FROM personal.agent_memories WHERE user_id = ${ME} AND id::text = $1 RETURNING 1`,
          [id],
        );
        return (result.rows?.length ?? 0) > 0;
      });
    },
    async deleteAllMemories() {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query(
          `DELETE FROM personal.agent_memories WHERE user_id = ${ME} RETURNING 1`,
        );
        return result.rows?.length ?? 0;
      });
    },

    async listBankCopies<T>(now: number) {
      const oldest = new Date(now - BANK_COPY_MAX_AGE_MS).toISOString();
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT session_id, payload_blob,
                  to_char(fetched_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS fetched_at
           FROM personal.agent_bank_copy WHERE user_id = ${ME} AND fetched_at > $1::timestamptz`,
          [oldest],
        );
        return result.rows.flatMap((row): BankCopyRow<T>[] => {
          const payload = tryDecryptBlob<T>(row.payload_blob as Buffer);
          if (!payload.readable) return [];
          const sessionId = String(row.session_id);
          return [{ sessionId, payload: payload.value, fetchedAt: String(row.fetched_at) }];
        });
      });
    },
    async putBankCopies(copies, fetchedAt, consentVersion) {
      const sealed = copies.map((c) => ({
        sessionId: c.sessionId,
        blob: encryptBlob(c.payload),
      }));
      return withTenant(db, userId, async (client): Promise<WriteResult> => {
        /* Locks in the order of the deleting paths: settings (turn-off), WhatsApp link (unlink),
         * bank links (disconnect), then the copy. Each lock is held until the commit, so a
         * delete that races this write either runs first and is seen here, or waits and then
         * takes the new rows with it. */
        const on = await client.query(
          `SELECT 1 FROM personal.agent_settings
           WHERE user_id = ${ME} AND enabled AND consent_text_version = $1 FOR SHARE`,
          [consentVersion],
        );
        if ((on.rows?.length ?? 0) === 0) return "skipped";
        const linked = await client.query(
          `SELECT 1 FROM personal.agent_whatsapp
           WHERE user_id = ${ME} AND ai_consent_at IS NOT NULL FOR SHARE`,
        );
        if ((linked.rows?.length ?? 0) === 0) return "skipped";
        const sessions = await client.query<QueryResultRow>(
          `SELECT session_id FROM personal.eb_sessions WHERE user_id = ${ME}
           ORDER BY session_id FOR KEY SHARE`,
        );
        const live = new Set(sessions.rows.map((row) => String(row.session_id)));
        for (const { sessionId, blob } of sealed) {
          if (!live.has(sessionId)) continue;
          await client.query(
            `INSERT INTO personal.agent_bank_copy (user_id, session_id, payload_blob, fetched_at)
             VALUES (${ME}, $1, $2, $3::timestamptz)
             ON CONFLICT (user_id, session_id) DO UPDATE SET
               payload_blob = EXCLUDED.payload_blob, fetched_at = EXCLUDED.fetched_at
             WHERE personal.agent_bank_copy.fetched_at < EXCLUDED.fetched_at`,
            [sessionId, blob, fetchedAt],
          );
        }
        return "stored";
      });
    },
    async deleteBankCopy(sessionId) {
      await withTenantStatement(db, userId, async (client) => {
        await client.query(
          `DELETE FROM personal.agent_bank_copy WHERE user_id = ${ME} AND session_id = $1`,
          [sessionId],
        );
      });
    },

    async deleteAll() {
      // Settings go first: a concurrent guarded write (ENABLED) then waits or sees them gone.
      await withTenant(db, userId, async (client) => {
        for (const table of AGENT_TABLES)
          await client.query(`DELETE FROM ${table} WHERE user_id = ${ME}`);
      });
      clearPriorClaims();
    },

    async appendEvent(e) {
      const blob = encryptBlob(e.body);
      const key =
        e.dedupeKey === undefined
          ? null
          : agentDedupeKey(typeof e.dedupeKey === "string" ? [e.dedupeKey] : e.dedupeKey);
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `WITH gate AS (SELECT 1 AS ok WHERE ${ENABLED}),
                ins AS (
                  INSERT INTO personal.agent_events (user_id, id, channel, type, body_blob, dedupe_key)
                  SELECT ${ME}, $1::uuid, $2::text, $3::text, $4::bytea, $5::text FROM gate
                  ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING 1
                )
           SELECT (SELECT count(*) FROM gate)::int AS enabled, (SELECT count(*) FROM ins)::int AS stored`,
          [e.id, e.channel, e.type, blob, key],
        );
        const row = result.rows[0];
        if (Number(row?.enabled ?? 0) === 0) return "skipped";
        return Number(row?.stored ?? 0) > 0 ? "stored" : "duplicate";
      });
    },
    async recentChat(sinceIso, limit) {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT id, body_blob FROM personal.agent_events
           WHERE user_id = ${ME} AND channel = 'whatsapp' AND type = 'message'
             AND created_at >= $1::timestamptz
           ORDER BY created_at DESC, id DESC LIMIT $2`,
          [sinceIso, CHAT_SCAN_ROWS],
        );
        return result.rows
          .flatMap((row): ChatEvent[] => {
            const body = tryDecryptBlob<AgentEvent["body"]>(row.body_blob as Buffer);
            if (!body.readable) return [];
            const { text, meta } = body.value;
            const id = String(row.id);
            if (meta?.direction === "in") return [{ id, role: "user", content: text }];
            if (meta?.direction === "out" && meta.kind === "answer")
              return [{ id, role: "assistant", content: text }];
            return [];
          })
          .slice(0, limit)
          .reverse();
      });
    },
    async listEvents({ channel, limit, before }) {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query<QueryResultRow>(
          `SELECT id, channel, type, body_blob,
                  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
           FROM personal.agent_events
           WHERE user_id = ${ME} AND ($1::text IS NULL OR channel = $1)
             AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
           ORDER BY created_at DESC, id DESC LIMIT $4`,
          [channel ?? null, before?.createdAt ?? null, before?.id ?? null, limit],
        );
        return result.rows.flatMap((row) => {
          const body = tryDecryptBlob<AgentEvent["body"]>(row.body_blob as Buffer);
          if (!body.readable) return [];
          return [
            {
              id: String(row.id),
              channel: row.channel as AgentChannel,
              type: row.type as AgentEventType,
              body: body.value,
              createdAt: String(row.created_at),
            },
          ];
        });
      });
    },
    async deleteEvent(id) {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query(
          `DELETE FROM personal.agent_events WHERE user_id = ${ME} AND id = $1 RETURNING 1`,
          [id],
        );
        return (result.rows?.length ?? 0) > 0;
      });
    },
    async deleteConversation(channel) {
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query(
          `DELETE FROM personal.agent_events WHERE user_id = ${ME} AND channel = $1 RETURNING 1`,
          [channel],
        );
        return result.rows?.length ?? 0;
      });
    },
    async purgeOlderThan(days) {
      if (!Number.isInteger(days) || days < 1)
        throw new Error("purgeOlderThan needs a whole number of days, at least 1");
      return withTenantStatement(db, userId, async (client) => {
        const result = await client.query(
          `DELETE FROM personal.agent_events
           WHERE user_id = ${ME} AND created_at < CURRENT_TIMESTAMP - make_interval(days => $1::int)
           RETURNING 1`,
          [days],
        );
        return result.rows?.length ?? 0;
      });
    },
    async pruneSentKeys(days) {
      if (!Number.isInteger(days) || days < 1)
        throw new Error("pruneSentKeys needs a whole number of days, at least 1");
      return withTenant(db, userId, async (client) => {
        /* No ENABLED gate: this only removes rows, so it is safe to run for a
         * user whose settings are already gone, and FOR UPDATE serialises it
         * against a concurrent putState. */
        const current = await client.query<QueryResultRow>(
          `SELECT sent_keys_blob FROM personal.agent_state WHERE user_id = ${ME} FOR UPDATE`,
        );
        const blob = current.rows[0]?.sent_keys_blob as Buffer | null | undefined;
        if (!blob) return 0;
        const keys = tryDecryptBlob<AgentState["sentKeys"]>(blob);
        // Unreadable ciphertext stays: a restored key may still open it.
        if (!keys.readable) return 0;
        const cutoff = await client.query<QueryResultRow>(
          `SELECT to_char(CURRENT_DATE - $1::int, '${DAY}') AS cutoff`,
          [days],
        );
        const oldest = String(cutoff.rows[0]?.cutoff ?? "");
        const keep = keys.value.filter((k) => typeof k.date === "string" && k.date > oldest);
        if (keep.length === keys.value.length) return 0;
        await client.query(
          `UPDATE personal.agent_state SET sent_keys_blob = $1 WHERE user_id = ${ME}`,
          [encryptBlob(keep)],
        );
        return keys.value.length - keep.length;
      });
    },
  };
}

const AGENT_TABLES = [
  "personal.agent_settings",
  "personal.agent_whatsapp",
  "personal.agent_link_codes",
  "personal.agent_events",
  "personal.agent_push_subscriptions",
  "personal.agent_mirror",
  "personal.agent_state",
  "personal.agent_memories",
  "personal.agent_bank_copy",
] as const;

/** A user whose daily message is due, and the local date it belongs to. After midnight inside
 *  a wrapped window (send hour 23, run at 00:30) `day` is the previous date. */
export type DueUser = { userId: string; day: string };

/**
 * Opted-in users whose send time has come and who have not had that day's message.
 * `hour` and `today` are the Amsterdam hour and date of now. The window wraps
 * midnight (migration 0040). Like `listBrokerSyncTenants`, deliberately tenantless:
 * the SECURITY DEFINER function returns user ids and the message day, nothing else.
 */
export async function listAgentDueUsers(
  db: Database,
  hour: number,
  retryHours: number,
  today: string,
): Promise<DueUser[]> {
  const result = await db.http.query(
    `SELECT tenant_id, to_char(message_day, 'YYYY-MM-DD') AS day
     FROM personal.list_agent_due_users($1::int, $2::int, $3::date)`,
    [hour, retryHours, today],
  );
  return result.rows.map((row) => ({ userId: String(row.tenant_id), day: String(row.day) }));
}

/**
 * Delete link-attempt rows older than the 15 minute window (migration 0041).
 * Tenantless like `listAgentDueUsers`: the table has no policy or grant for the
 * runtime role, only the SECURITY DEFINER function reaches it. Returns the count.
 */
export async function purgeLinkAttempts(db: Database): Promise<number> {
  const result = await db.http.query("SELECT personal.agent_purge_link_attempts() AS deleted", []);
  return Number(result.rows[0]?.deleted ?? 0);
}

/**
 * Delete agent events older than `days` days for EVERY user (issue #417),
 * including users the daily cron never lists because they turned the agent off
 * or never came back. Tenantless: `agent_events` is FORCE ROW LEVEL SECURITY, so
 * the runtime role reaches every user's rows only through the SECURITY DEFINER
 * function in migration 0045. Returns the number of rows deleted.
 */
export async function purgeAgentEvents(db: Database, days: number): Promise<number> {
  if (!Number.isInteger(days) || days < 1)
    throw new Error("purgeAgentEvents needs a whole number of days, at least 1");
  const result = await db.http.query("SELECT personal.agent_purge_events($1::int) AS deleted", [
    days,
  ]);
  return Number(result.rows[0]?.deleted ?? 0);
}

/**
 * Every user with an `agent_state` row, for the sent-keys prune. Ids only: the
 * state itself is encrypted, so the sweep opens it per user through
 * `pruneSentKeys`. Tenantless for the same RLS reason as the purges above.
 */
export async function listAgentStateUsers(db: Database): Promise<string[]> {
  const result = await db.http.query("SELECT tenant_id FROM personal.list_agent_state_users()", []);
  return result.rows.map((row) => String(row.tenant_id));
}

/** Delete every user's stored bank reads that started at or before `olderThan`. Tenantless: the
 *  table is FORCE ROW LEVEL SECURITY, so this is the SECURITY DEFINER function of migration 0048. */
export async function purgeBankCopies(db: Database, olderThan: string): Promise<number> {
  const result = await db.http.query(
    "SELECT personal.agent_purge_bank_copies($1::timestamptz) AS deleted",
    [olderThan],
  );
  return Number(result.rows[0]?.deleted ?? 0);
}

/** Users with the agent on and WhatsApp linked with the AI consent. Ids only (migration 0048). */
export async function listBankCopyUsers(db: Database): Promise<string[]> {
  const result = await db.http.query(
    "SELECT tenant_id FROM personal.list_agent_bank_copy_users()",
    [],
  );
  return result.rows.map((row) => String(row.tenant_id));
}

/**
 * The user a phone belongs to, or null. Tenantless on purpose: the webhook only
 * knows a number. The SECURITY DEFINER function from migration 0041 returns one
 * user id and nothing else.
 */
export async function userForPhone(db: Database, hash: string): Promise<string | null> {
  const result = await db.http.query("SELECT personal.agent_user_for_phone($1::text) AS user_id", [
    hash,
  ]);
  const id = result.rows[0]?.user_id;
  return id ? String(id) : null;
}

/** Link-code brute-force throttle, enforced in SQL (migration 0041): failures within the window. */
export const LINK_ATTEMPTS_PER_PHONE = 5;
export const LINK_ATTEMPTS_WINDOW_MINUTES = 15;

export type ConsumeLinkCodeResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "invalid" | "phone-taken" };

/**
 * Use a one-time link code for a phone, in one SQL statement (migration 0041).
 * `invalid` covers wrong, used and expired codes alike. `phone-taken` means
 * another account already has that phone; the code is kept.
 */
export async function consumeLinkCode(
  db: Database,
  codeHash: string,
  hash: string,
  phoneBlob: Buffer,
): Promise<ConsumeLinkCodeResult> {
  try {
    const result = await db.http.query(
      "SELECT personal.agent_consume_link_code($1::text, $2::text, $3::bytea) AS user_id",
      [codeHash, hash, phoneBlob],
    );
    const id = result.rows[0]?.user_id;
    return id ? { ok: true, userId: String(id) } : { ok: false, reason: "invalid" };
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: "phone-taken" };
    throw error;
  }
}

/**
 * Outcomes of an inbound WhatsApp webhook POST (migration 0046). A fixed set of
 * words: the table never holds a number, text, code or user id.
 */
export const WHATSAPP_INBOUND_OUTCOMES = [
  "no_secret",
  "body_too_large",
  "bad_signature",
  "invalid_json",
  "no_message",
  "message_ignored",
  "not_a_code",
  "rate_limited",
  "code_rejected",
  "unknown_or_used_code",
  "expired_code",
  "agent_off",
  "throttled",
  "phone_taken",
  "linked",
  "reply_sent",
  "reply_failed",
  "reply_skipped_no_client",
  "link_expired",
  "button_ignored",
  "message_stored",
  "message_not_stored",
  "error",
] as const;
export type WhatsappInboundOutcome = (typeof WHATSAPP_INBOUND_OUTCOMES)[number];

export type WhatsappInboundEvent = { at: string; outcome: string; detail: string | null };

/** Error names and Meta message types only; anything else is dropped, never stored. */
const SAFE_DETAIL = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const hasLongDigitRun = (v: string) => /\d{4}/.test(v);
/** `Name.db.<SQLSTATE>` (exactly 5 chars) and `Name.meta.<HTTP status>[.<Meta error code>]` (3 digits,
 * then at most 6, shorter than any phone number) are exempt from the digit rule; the name is not. After
 * the Meta code: `.s<subcode>` (at most 7 digits) and `.k<8 hex>`, the access token's fingerprint. */
function isSafeDetail(detail: string): boolean {
  const suffix =
    /^(.*)\.(?:db\.[0-9A-Z]{5}|meta\.\d{3}(?:\.\d{1,6}(?:\.s\d{1,7})?(?:\.k[0-9a-f]{8})?)?)$/.exec(
      detail,
    );
  const head = suffix ? suffix[1]! : detail;
  return SAFE_DETAIL.test(head) && !hasLongDigitRun(head);
}

/**
 * Best effort: never throws, so a failed insert cannot change a webhook answer.
 * Old rows (over 7 days) are removed by the same call.
 */
export async function recordWhatsappInbound(
  db: Database,
  outcome: WhatsappInboundOutcome,
  detail?: string | null,
): Promise<void> {
  try {
    await db.http.query("SELECT personal.whatsapp_inbound_record($1::text, $2::text)", [
      outcome,
      detail && isSafeDetail(detail) ? detail : null,
    ]);
  } catch {
    // Diagnostics must never break the webhook.
  }
}

export async function recentWhatsappInbound(db: Database): Promise<WhatsappInboundEvent[]> {
  const result = await db.http.query(
    "SELECT at, outcome, detail FROM personal.whatsapp_inbound_recent()",
  );
  return result.rows.map((r) => ({
    at: r.at instanceof Date ? r.at.toISOString() : new Date(String(r.at)).toISOString(),
    outcome: String(r.outcome),
    detail: r.detail === null || r.detail === undefined ? null : String(r.detail),
  }));
}

export type LinkCodeDiagnosis =
  | "throttled"
  | "expired_code"
  | "agent_off"
  | "unknown_or_used_code"
  | "live_code";

/**
 * Read-only reason a link code would be refused (migration 0046). Call it before
 * consumeLinkCode; null when the diagnosis itself fails. Takes hashes, stores nothing.
 */
export async function diagnoseLinkCode(
  db: Database,
  codeHash: string,
  hash: string,
): Promise<LinkCodeDiagnosis | null> {
  try {
    const result = await db.http.query(
      "SELECT personal.agent_link_code_diagnosis($1::text, $2::text) AS why",
      [codeHash, hash],
    );
    const why = result.rows[0]?.why;
    return why === "throttled" ||
      why === "expired_code" ||
      why === "agent_off" ||
      why === "unknown_or_used_code" ||
      why === "live_code"
      ? why
      : null;
  } catch {
    return null;
  }
}
