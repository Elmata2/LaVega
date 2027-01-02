import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  BANK_COPY_MAX_AGE_MS,
  createAgentRepository,
  createEbFlowRepository,
  erasePersonalData,
  eraseUserData,
  listBankCopyUsers,
  PERSONAL_RESET_TABLES,
  purgeBankCopies,
  type AgentSettings,
  type Database,
} from "./index.js";
import { USER_DATA_TABLES } from "./erasure.js";
import { migratedTestDatabase } from "./testing.js";

/* The sealed copy of the last bank read (migration 0048), on the real migrations as
 * `lavega_runtime`. PGlite has one connection, so these tests order the racing calls by hand;
 * they do not overlap two transactions. */

const VERSION = "v-now";
const DAY_1 = "2026-11-10T07:00:00.000Z";
const NOW = Date.parse(DAY_1);
const USER = "user-a";

let pglite: PGlite;
let db: Database;

beforeAll(async () => {
  process.env.LAVEGA_ENCRYPTION_KEY = "22".repeat(32);
  process.env.AGENT_PHONE_HMAC_KEY = "44".repeat(32);
  ({ pglite, db } = await migratedTestDatabase());
}, 60_000);

afterAll(async () => {
  await pglite.close();
});

const admin = async <T>(sql: string): Promise<T[]> => {
  await pglite.exec("RESET ROLE;");
  try {
    return (await pglite.query<T>(sql)).rows;
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
};

const repo = (user = USER) => createAgentRepository(db, user);
const flow = () => createEbFlowRepository(db);
const settings = (over: Partial<AgentSettings> = {}): AgentSettings => ({
  enabled: true,
  channels: ["whatsapp"],
  sendHour: 8,
  locale: "nl",
  email: null,
  consentVersion: VERSION,
  consentedAt: DAY_1,
  ...over,
});
const link = (user = USER, ai = "CURRENT_TIMESTAMP") =>
  admin(`INSERT INTO personal.agent_whatsapp (user_id, phone_hash, phone_blob, ai_consent_at)
    VALUES ('${user}', 'ph-${user}', '\\x01', ${ai})`);
const copy = (sessionId: string, name = "Bakkerij Jansen") => ({
  sessionId,
  payload: { txs: [{ counterparty: name, amount: -1234.56 }] },
});
const rows = () =>
  admin<{ session_id: string; payload_blob: Uint8Array }>(
    "SELECT session_id, payload_blob FROM personal.agent_bank_copy ORDER BY session_id",
  );
const ids = async () => (await rows()).map((r) => r.session_id);
const put = (sessions = ["s1"], at = DAY_1, user = USER, name?: string) =>
  repo(user).putBankCopies(
    sessions.map((s) => copy(s, name)),
    at,
    VERSION,
  );

beforeEach(async () => {
  await admin("DELETE FROM personal.eb_sessions");
  await admin("DELETE FROM personal.agent_bank_copy");
  await admin("DELETE FROM personal.agent_whatsapp");
  await admin("DELETE FROM personal.agent_settings");
  await repo().putSettings(settings());
  await link();
  await flow().putSession(USER, "s1", { aspsp: "ING", accounts: [] });
  await flow().putSession(USER, "s2", { aspsp: "Rabobank", accounts: [] });
});

test("a copy is sealed: no name and no amount can be read from the row", async () => {
  expect(await put()).toBe("stored");
  const blob = Buffer.from((await rows())[0]!.payload_blob).toString("latin1");
  expect(blob).not.toMatch(/Bakkerij|Jansen|1234|counterparty|amount/);
  expect(await repo().listBankCopies(NOW)).toEqual([
    { sessionId: "s1", payload: copy("s1").payload, fetchedAt: DAY_1 },
  ]);
});

test("one row per connection, and the read that started last wins", async () => {
  await put(["s1", "s2"], "2026-11-10T07:00:00.000Z", USER, "first");
  await put(["s1"], "2026-11-10T08:00:00.000Z", USER, "newer");
  await put(["s1"], "2026-11-10T07:30:00.000Z", USER, "late and older");
  const stored = await repo().listBankCopies<ReturnType<typeof copy>["payload"]>(NOW);
  expect(stored.map((c) => [c.sessionId, c.payload.txs[0]!.counterparty]).sort()).toEqual([
    ["s1", "newer"],
    ["s2", "first"],
  ]);
});

test("a row is used until it is 24 hours old, and not at that age", async () => {
  await put();
  expect(await repo().listBankCopies(NOW + BANK_COPY_MAX_AGE_MS - 1)).toHaveLength(1);
  expect(await repo().listBankCopies(NOW + BANK_COPY_MAX_AGE_MS)).toEqual([]);
});

test("another user sees nothing, and an unreadable row counts as no copy", async () => {
  await put();
  expect(await repo("user-b").listBankCopies(NOW)).toEqual([]);
  await admin("UPDATE personal.agent_bank_copy SET payload_blob = '\\x0102030405'");
  expect(await repo().listBankCopies(NOW)).toEqual([]);
});

test.each([
  ["the agent was turned off", () => repo().putSettings(settings({ enabled: false }))],
  ["WhatsApp was unlinked", () => repo().unlink()],
  ["the consent is older", () => repo().putSettings(settings({ consentVersion: "v-old" }))],
  [
    "the AI consent is missing",
    () => admin("UPDATE personal.agent_whatsapp SET ai_consent_at = NULL"),
  ],
])("a read that ends after %s leaves no row", async (_name, change) => {
  await change();
  expect(await put()).toBe("skipped");
  expect(await ids()).toEqual([]);
});

test("a read that ends after a bank was disconnected stores only the other bank", async () => {
  await flow().deleteSession(USER, "s1");
  expect(await put(["s1", "s2"])).toBe("stored");
  expect(await ids()).toEqual(["s2"]);
});

test.each([
  ["turning the agent off", () => repo().putSettings(settings({ enabled: false }))],
  ["deleteAll", () => repo().deleteAll()],
  ["unlinking WhatsApp", () => repo().unlink()],
  ["the personal reset", () => erasePersonalData(db, USER)],
  ["erasing the account", () => eraseUserData(db, USER)],
])("%s removes the copies", async (_name, act) => {
  await put(["s1", "s2"]);
  await act();
  expect(await ids()).toEqual([]);
});

test("disconnecting or reconnecting a bank removes that bank's copy only", async () => {
  await put(["s1", "s2"]);
  await flow().deleteSession(USER, "s1");
  expect(await ids()).toEqual(["s2"]);
  await flow().replaceSession(USER, "s3", { aspsp: "Rabobank" }, "Rabobank", 86_400_000);
  expect(await ids()).toEqual([]);
});

test("the daily removal of an ended bank consent takes the copy with it", async () => {
  await put(["s1", "s2"]);
  await admin(
    "UPDATE personal.eb_sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE session_id = 's1'",
  );
  await admin("SELECT personal.eb_purge_expired_sessions()");
  expect(await ids()).toEqual(["s2"]);
});

test("the purge deletes every user's copies up to the given time, without a tenant", async () => {
  await repo("user-b").putSettings(settings());
  await link("user-b");
  await flow().putSession("user-b", "b1", { aspsp: "ING", accounts: [] });
  await put(["s1"], "2026-11-10T07:00:00.000Z");
  await put(["s2"], "2026-11-10T09:00:00.000Z");
  await put(["b1"], "2026-11-10T07:00:00.000Z", "user-b");
  expect(await purgeBankCopies(db, "2026-11-10T07:00:00.000Z")).toBe(2);
  expect(await ids()).toEqual(["s2"]);
});

test("the scheduled reads list only users with the agent on and the AI consent", async () => {
  await repo("user-b").putSettings(settings());
  await link("user-b", "NULL");
  await repo("user-c").putSettings(settings());
  expect(await listBankCopyUsers(db)).toEqual([USER]);
});

test("applying 0048 twice is harmless", async () => {
  const sql = readFileSync(
    new URL("../../../db/migrations/0048_agent_bank_copy.sql", import.meta.url),
    "utf8",
  );
  await pglite.exec("RESET ROLE;");
  await pglite.exec(sql);
  await pglite.exec("SET ROLE lavega_runtime;");
});

test.each([
  ["another number", "ph-new", []],
  ["the same number", `ph-${USER}`, ["s1"]],
])("linking %s keeps only the copies of the same phone", async (_name, phone, kept) => {
  await put();
  await repo().createLinkCode();
  const [code] = await admin<{ code_hash: string }>(
    "SELECT code_hash FROM personal.agent_link_codes",
  );
  await pglite.query("SELECT personal.agent_consume_link_code($1, $2, '\\x02')", [
    code!.code_hash,
    phone,
  ]);
  expect(await ids()).toEqual(kept);
});

/* PGlite cannot overlap two transactions, so the order is checked as a list: a write locks
 * settings, WhatsApp link, bank links, copy (putBankCopies), and no delete may go another way. */
test.each([
  ["the full erase", USER_DATA_TABLES],
  ["the personal reset", PERSONAL_RESET_TABLES],
])("%s deletes the copy after the link tables, in the order a write locks them", (_n, tables) => {
  const at = (name: string) => (tables as readonly string[]).indexOf(`personal.${name}`);
  expect(at("agent_settings")).toBe(0);
  // Deleting a bank link locks its copy through the foreign key, so the WhatsApp link goes first.
  expect(at("eb_sessions")).toBeGreaterThan(at("agent_whatsapp"));
  expect(at("agent_bank_copy")).toBeGreaterThan(at("eb_sessions"));
});

test("0048 gives up on a held lock instead of waiting", () => {
  const sql = readFileSync(
    new URL("../../../db/migrations/0048_agent_bank_copy.sql", import.meta.url),
    "utf8",
  );
  expect(sql).toMatch(/^BEGIN;[\s\S]{0,400}SET LOCAL lock_timeout = '5s';/);
});
