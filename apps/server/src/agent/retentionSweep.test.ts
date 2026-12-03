import { REPEAT_WINDOW_DAYS } from "@lavega/core";
import {
  SENT_KEYS_RETENTION_DAYS,
  createAgentRepository,
  encryptBlob,
  tryDecryptBlob,
  type AgentSettings,
  type Database,
} from "@lavega/database";
import { migratedTestDatabase } from "@lavega/database/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { CONSENT_VERSION } from "../instinctConsent.js";
import {
  defaultRetentionSweepDeps,
  runRetentionSweep,
  type RetentionSweepDeps,
} from "./retentionSweep.js";

/* Issue #417: retention must not depend on the user coming back.
 *
 * These run against the real migrations, as the runtime role, so the SECURITY
 * DEFINER functions in 0045 are what reaches rows of users no request runs as.
 * A user with no settings row, or with the agent switched off, stands for
 * "inactive": nobody will ever sweep their rows through a per-user path. */

const DAY_MS = 86_400_000;
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
const dayDaysAgo = (days: number) => isoDaysAgo(days).slice(0, 10);

let pglite: Awaited<ReturnType<typeof migratedTestDatabase>>["pglite"];
let db: Database;

beforeAll(async () => {
  process.env.LAVEGA_ENCRYPTION_KEY = "44".repeat(32);
  process.env.AGENT_DEDUPE_HMAC_KEY = "55".repeat(32);
  ({ pglite, db } = await migratedTestDatabase());
}, 60_000);

afterAll(async () => {
  await pglite.close();
});

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  await pglite.exec(`
    RESET ROLE;
    DELETE FROM personal.eb_sessions;
    DELETE FROM personal.agent_events;
    DELETE FROM personal.agent_state;
    DELETE FROM personal.agent_settings;
    SET ROLE lavega_runtime;
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Run statements as the owner: the runtime role is subject to RLS, and these
 *  rows belong to users no request is running as. */
async function asOwner(statements: string): Promise<void> {
  await pglite.exec("RESET ROLE;");
  try {
    await pglite.exec(statements);
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
}

async function sessionRows(): Promise<string[]> {
  await pglite.exec("RESET ROLE;");
  try {
    const result = await pglite.query<{ session_id: string }>(
      "SELECT session_id FROM personal.eb_sessions ORDER BY session_id",
    );
    return result.rows.map((row) => row.session_id);
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
}

async function eventRows(): Promise<string[]> {
  await pglite.exec("RESET ROLE;");
  try {
    const result = await pglite.query<{ id: string }>(
      "SELECT id::text AS id FROM personal.agent_events ORDER BY id",
    );
    return result.rows.map((row) => row.id);
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
}

function insertSession(id: string, userId: string, createdAt: string, expiresAt?: string): string {
  const expiry = expiresAt === undefined ? "NULL" : `'${expiresAt}'::timestamptz`;
  return `INSERT INTO personal.eb_sessions (session_id, user_id, payload_blob, created_at, expires_at)
    VALUES ('${id}', '${userId}', '\\x00'::bytea, '${createdAt}'::timestamptz, ${expiry});`;
}

function insertEvent(id: string, userId: string, createdAt: string): string {
  return `INSERT INTO personal.agent_events (user_id, id, channel, type, body_blob, created_at)
    VALUES ('${userId}', '${id}'::uuid, 'feed', 'message', '\\x00'::bytea, '${createdAt}'::timestamptz);`;
}

const settings: AgentSettings = {
  enabled: true,
  channels: ["feed"],
  sendHour: 8,
  locale: "nl",
  email: null,
  consentVersion: CONSENT_VERSION,
  consentedAt: "2026-11-01T00:00:00.000Z",
};

test("deletes bank links past their consent end for every user, and keeps the live ones", async () => {
  await asOwner(`
    ${insertSession("sess-expired", "user-a", isoDaysAgo(5), isoDaysAgo(1))}
    ${insertSession("sess-legacy-old", "user-b", isoDaysAgo(181))}
    ${insertSession("sess-legacy-edge", "user-c", isoDaysAgo(179))}
    ${insertSession("sess-legacy-fresh", "user-b", isoDaysAgo(10))}
    ${insertSession("sess-live", "user-c", isoDaysAgo(5), isoDaysAgo(-30))}
    ${insertSession("sess-stated-future", "user-d", isoDaysAgo(200), isoDaysAgo(-10))}
  `);

  const result = await runRetentionSweep(defaultRetentionSweepDeps(db));

  // No settings row, no request, nobody listed: the sweep alone deletes them.
  expect(result.sessions).toBe(2);
  // A stated expiry in the future wins over the 180-day legacy cap: the sweep
  // never deletes a link earlier than its own consent end.
  expect(await sessionRows()).toEqual([
    "sess-legacy-edge",
    "sess-legacy-fresh",
    "sess-live",
    "sess-stated-future",
  ]);
});

test("deletes agent events older than 90 days for users the cron never lists", async () => {
  // user-never has no settings row at all; user-off has the agent switched off.
  await asOwner(`
    INSERT INTO personal.agent_settings (user_id, enabled, consent_text_version, consented_at)
      VALUES ('user-off', false, '${CONSENT_VERSION}', '2026-11-01T00:00:00Z');
    ${insertEvent("00000000-0000-4000-8000-000000000001", "user-never", isoDaysAgo(91))}
    ${insertEvent("00000000-0000-4000-8000-000000000002", "user-never", isoDaysAgo(5))}
    ${insertEvent("00000000-0000-4000-8000-000000000003", "user-off", isoDaysAgo(120))}
    ${insertEvent("00000000-0000-4000-8000-000000000004", "user-never", isoDaysAgo(89))}
  `);

  const result = await runRetentionSweep(defaultRetentionSweepDeps(db));

  expect(result.events).toBe(2);
  expect(await eventRows()).toEqual([
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000004",
  ]);
});

test("prunes the sent-keys list of a user who never writes another message", async () => {
  // user-idle is opted in but has not sent or written anything for weeks.
  await createAgentRepository(db, "user-idle").putSettings(settings);
  await createAgentRepository(db, "user-idle").putState({
    sentKeys: [
      { key: "deadline:vat:BTW:2026-10-01", date: dayDaysAgo(40) },
      { key: "spending:old", date: dayDaysAgo(SENT_KEYS_RETENTION_DAYS) },
      { key: "spending:fresh", date: dayDaysAgo(1) },
    ],
  });

  // user-off has the agent switched off; its state row can only be orphaned
  // leftover, and that is exactly the row nobody would otherwise visit.
  await asOwner(`
    INSERT INTO personal.agent_settings (user_id, enabled, consent_text_version, consented_at)
      VALUES ('user-off', false, '${CONSENT_VERSION}', '2026-11-01T00:00:00Z');
    INSERT INTO personal.agent_state (user_id, sent_keys_blob)
      VALUES ('user-off', '\\x${encryptBlob([{ key: "old", date: dayDaysAgo(45) }]).toString("hex")}'::bytea);
  `);

  // user-fresh has nothing to prune: its blob must not be rewritten.
  await createAgentRepository(db, "user-fresh").putSettings(settings);
  await createAgentRepository(db, "user-fresh").putState({
    sentKeys: [{ key: "spending:new", date: dayDaysAgo(2) }],
  });

  const result = await runRetentionSweep(defaultRetentionSweepDeps(db));

  // Two from user-idle (40 days, and exactly 30 days, which the writer would
  // no longer reuse either) plus the one orphan row of user-off.
  expect(result.sentKeys).toBe(3);
  expect((await createAgentRepository(db, "user-idle").getState()).sentKeys).toEqual([
    { key: "spending:fresh", date: dayDaysAgo(1) },
  ]);
  expect((await createAgentRepository(db, "user-fresh").getState()).sentKeys).toEqual([
    { key: "spending:new", date: dayDaysAgo(2) },
  ]);
  await pglite.exec("RESET ROLE;");
  const orphan = await pglite.query<{ sent_keys_blob: Buffer | null }>(
    "SELECT sent_keys_blob FROM personal.agent_state WHERE user_id = 'user-off'",
  );
  await pglite.exec("SET ROLE lavega_runtime;");
  // Pruned to an empty list, sealed again rather than left as the old blob.
  const sealed = tryDecryptBlob<unknown[]>(orphan.rows[0]!.sent_keys_blob as Buffer);
  expect(sealed.readable && sealed.value).toEqual([]);
});

test("the retention window for sent keys is the same 30 days the message writer uses", () => {
  // A second window that drifted from REPEAT_WINDOW_DAYS would either drop a
  // key that still suppresses a repeat or keep one the policy says is gone.
  expect(SENT_KEYS_RETENTION_DAYS).toBe(REPEAT_WINDOW_DAYS);
});

test("a failing step does not stop the others, and only the error name is logged", async () => {
  const logs: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
  const deps: RetentionSweepDeps = {
    purgeSessions: async () => {
      throw Object.assign(new Error("connection string with a password"), { name: "PgError" });
    },
    purgeEvents: async () => 7,
    listSentKeyUsers: async () => ["user-a", "user-b"],
    pruneSentKeys: async (userId) => {
      if (userId === "user-a")
        throw Object.assign(new Error("row content must not be logged"), { name: "CryptoError" });
      return 2;
    },
  };

  const result = await runRetentionSweep(deps);

  expect(result).toEqual({ sessions: 0, events: 7, sentKeys: 2, failed: 2 });
  expect(logs.join("\n")).toContain("retention.sessions_failed");
  expect(logs.join("\n")).toContain("retention.sent_keys_failed");
  expect(logs.join("\n")).not.toContain("password");
  expect(logs.join("\n")).not.toContain("row content");
});
