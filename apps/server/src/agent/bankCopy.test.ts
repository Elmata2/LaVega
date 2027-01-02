import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  createAgentRepository,
  createEbFlowRepository,
  listBankCopyUsers,
  purgeBankCopies,
  type AgentSettings,
  type Database,
} from "@lavega/database";
import { migratedTestDatabase } from "../../../../packages/database/src/testing.js";
import { isPublicApiPath } from "../apiGuard.js";
import { CONSENT_VERSION } from "../instinctConsent.js";
import {
  BANK_COPY_PURGE_HOURS_UTC,
  bankCopyCutoff,
  COPY_SKIP_MS,
  purgeBankCopiesBeside,
  storeBankCopies,
} from "./bankCopy.js";
import {
  refreshBankCopy,
  runBankCopyPurge,
  runBankRefreshCron,
  type BankRefreshCronDeps,
  type RefreshDeps,
} from "./bankRefreshCron.js";
import { runForUser, type InstinctDeps } from "./instinct.js";
import type { BankPart, FetchOutcome } from "./unattendedFetch.js";

const NOW = Date.parse("2026-11-10T11:00:00Z");
const TODAY = "2026-11-10";
const USER = "user-a";
const HOUR = 60 * 60 * 1000;

let pglite: Awaited<ReturnType<typeof migratedTestDatabase>>["pglite"];
let db: Database;
let now: number;
let fetched: number;
let banks: string[];
let during: () => Promise<unknown>;

beforeAll(async () => {
  process.env.LAVEGA_ENCRYPTION_KEY = "22".repeat(32);
  process.env.AGENT_DEDUPE_HMAC_KEY = "33".repeat(32);
  ({ pglite, db } = await migratedTestDatabase());
}, 60_000);

afterAll(async () => {
  await pglite.close();
});

const admin = async (sql: string) => {
  await pglite.exec("RESET ROLE;");
  try {
    return (await pglite.query<Record<string, unknown>>(sql)).rows;
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
};
const repo = () => createAgentRepository(db, USER);
const settings: AgentSettings = {
  enabled: true,
  channels: ["feed"],
  sendHour: 8,
  locale: "nl",
  email: null,
  consentVersion: CONSENT_VERSION,
  consentedAt: new Date(NOW).toISOString(),
};
const part = (sessionId: string): BankPart => ({
  sessionId,
  bank: sessionId === "s1" ? "ING" : "Rabobank",
  txs: [],
  accounts: [],
  balances: [],
  cuts: [],
});
/** A read in which the banks in `banks` answer and the other ones refuse. */
const fetchOutcome: RefreshDeps["fetchOutcome"] = async (sessions) => {
  fetched += 1;
  await during();
  const ok = sessions.filter((s) => banks.includes(s.sessionId));
  return {
    status: "ok",
    txs: [],
    accounts: [],
    balances: [],
    consentExpiresAt: null,
    banks: sessions.map((s) => ({
      bank: s.payload.aspsp,
      state: banks.includes(s.sessionId) ? ("ok" as const) : ("refused" as const),
    })),
    parts: ok.map((s) => part(s.sessionId)),
  } satisfies FetchOutcome;
};
const fetchSessions = (id: string) => createEbFlowRepository(db).listSessions(id, 200 * 24 * HOUR);
const deps = (): RefreshDeps => ({
  repo: repo(),
  fetchSessions: fetchSessions as RefreshDeps["fetchSessions"],
  fetchOutcome,
  now: () => new Date(now),
});
const refresh = () => refreshBankCopy(deps(), USER);
const copies = () =>
  admin(
    "SELECT session_id, fetched_at FROM personal.agent_bank_copy ORDER BY session_id",
  ) as Promise<{ session_id: string; fetched_at: Date }[]>;
const times = async () =>
  Object.fromEntries((await copies()).map((c) => [c.session_id, c.fetched_at.toISOString()]));
const reads = async () =>
  Number((await admin("SELECT fetches_today FROM personal.eb_daily_reads"))[0]?.fetches_today ?? 0);
const setReads = (n: number) =>
  admin(`INSERT INTO personal.eb_daily_reads VALUES ('${USER}', ${n}, '${TODAY}')`);

beforeEach(async () => {
  now = NOW;
  fetched = 0;
  banks = ["s1", "s2"];
  during = async () => undefined;
  for (const table of [
    "eb_sessions",
    "eb_daily_reads",
    "agent_state",
    "agent_events",
    "agent_whatsapp",
    "agent_settings",
  ])
    await admin(`DELETE FROM personal.${table}`);
  await repo().putSettings(settings);
  await admin(`INSERT INTO personal.agent_whatsapp
    (user_id, phone_hash, phone_blob, ai_consent_at, linked_at, last_inbound_at)
    VALUES ('${USER}', 'h', '\\x01', CURRENT_TIMESTAMP, '2026-11-01', '2026-11-09')`);
  // getLink opens the number: give the row a real sealed one.
  const { encryptBlob } = await import("@lavega/database");
  await admin(
    `UPDATE personal.agent_whatsapp SET phone_blob = '\\x${encryptBlob("+31600000000").toString("hex")}'`,
  );
  for (const [id, aspsp] of [
    ["s1", "ING"],
    ["s2", "Rabobank"],
  ] as const)
    await createEbFlowRepository(db).putSession(USER, id, {
      aspsp,
      accounts: [],
      validUntil: "2027-03-01T00:00:00Z",
    });
});

test("a scheduled read stores one row per bank, dated at the start of the read", async () => {
  during = async () => {
    now += 60_000;
  };
  expect(await refresh()).toBe("read");
  expect(await times()).toEqual({
    s1: new Date(NOW).toISOString(),
    s2: new Date(NOW).toISOString(),
  });
  expect(await reads()).toBe(1);
});

test("a copy of all banks younger than an hour is left alone; one hour old is read again", async () => {
  await refresh();
  now = NOW + COPY_SKIP_MS - 1;
  expect(await refresh()).toBe("fresh");
  expect([fetched, await reads()]).toEqual([1, 1]);
  now = NOW + COPY_SKIP_MS;
  expect(await refresh()).toBe("read");
});

test("a bank without a copy is read even when the other copy is new", async () => {
  banks = ["s1"];
  await refresh();
  expect(await refresh()).toBe("read");
});

test("a bank that refuses keeps its earlier copy", async () => {
  await refresh();
  now = NOW + 5 * HOUR;
  banks = ["s1"];
  expect(await refresh()).toBe("read");
  expect(await times()).toEqual({
    s1: new Date(now).toISOString(),
    s2: new Date(NOW).toISOString(),
  });
});

test.each([
  [2, "read", 3],
  [3, "budget", 3],
])("a scheduled read takes a read only below 3 (count %i)", async (count, result, after) => {
  await setReads(count);
  expect(await refresh()).toBe(result);
  expect(await reads()).toBe(after);
});

test.each([
  ["the agent is off", () => repo().putSettings({ ...settings, enabled: false })],
  ["the consent is old", () => repo().putSettings({ ...settings, consentVersion: "2027-01-v7" })],
  ["WhatsApp is not linked", () => repo().unlink()],
  [
    "the AI consent is missing",
    () => admin("UPDATE personal.agent_whatsapp SET ai_consent_at = NULL"),
  ],
  [
    "the link has expired",
    () =>
      admin(
        "UPDATE personal.agent_whatsapp SET linked_at = '2026-01-01', last_inbound_at = '2026-01-01'",
      ),
  ],
  ["there is no bank", () => admin("DELETE FROM personal.eb_sessions")],
])("no read and no copy when %s", async (_name, change) => {
  await change();
  expect(await refresh()).toBe("skipped");
  expect(fetched).toBe(0);
  expect(await copies()).toEqual([]);
});

test.each([
  ["unlinks WhatsApp", () => repo().unlink()],
  ["turns the agent off", () => repo().putSettings({ ...settings, enabled: false })],
])("a user who %s during the read leaves no row", async (_name, change) => {
  during = change;
  await refresh();
  expect(fetched).toBe(1);
  expect(await copies()).toEqual([]);
});

test("the morning run reads once and fills the copy", async () => {
  now = Date.parse("2026-11-10T07:00:00Z");
  const instinct: InstinctDeps = {
    db,
    now: () => new Date(now),
    fetchSessions: fetchSessions as InstinctDeps["fetchSessions"],
    rates: [],
    send: {
      feed: async () => "sent",
      push: async () => "sent",
      email: async () => "sent",
      whatsapp: async () => "sent",
    },
    fetchOutcome,
  };
  await runForUser(instinct, USER);
  expect(fetched).toBe(1);
  expect(Object.keys(await times())).toEqual(["s1", "s2"]);
  expect(await reads()).toBe(1);
});

test("a failing write costs nobody anything", async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const broken = { ...repo(), putBankCopies: async () => Promise.reject(new Error("db")) };
  await expect(storeBankCopies(broken, [part("s1")], NOW)).resolves.toBeUndefined();
  vi.restoreAllMocks();
});

/* Every run that purges, on time and an hour late: what it keeps is still under 24 hours old at
 * the latest start of the run after the next one, so one failed run breaks no promise. */
test.each([
  [4, 11, "2026-11-09T12:00:00.000Z"],
  [7, 16, "2026-11-09T17:00:00.000Z"],
  [11, 22, "2026-11-09T23:00:00.000Z"],
  [16, 24 + 4, "2026-11-10T05:00:00.000Z"],
  [22, 24 + 7, "2026-11-10T08:00:00.000Z"],
])("the %i:00 run covers a failed next run, up to %i:00", (hour, afterNext, expected) => {
  const at = (minutes: number) => bankCopyCutoff(new Date(Date.UTC(2026, 10, 10, hour, minutes)));
  expect(at(0)).toBe(expected);
  expect(at(59)).toBe(expected);
  expect(Date.UTC(2026, 10, 10, afterNext + 1) - Date.parse(expected)).toBe(24 * HOUR);
});

test("the 16:00 run keeps a copy of the same morning", () => {
  expect(bankCopyCutoff(new Date("2026-11-10T16:59:00Z")) < "2026-11-10T07:00:00.000Z").toBe(true);
});

test("the purge hours are the hours of the crons that purge", () => {
  const build = readFileSync(
    new URL("../../../../scripts/vercel-build.mjs", import.meta.url),
    "utf8",
  );
  const hours = [
    ...build.matchAll(
      /path: "\/api\/cron\/(?:investing-sync|instinct|bank-refresh|bank-copy-purge)", schedule: "0 (\d+) \* \* \*"/g,
    ),
  ].map((m) => Number(m[1]));
  expect(hours).toEqual([...BANK_COPY_PURGE_HOURS_UTC]);
});

test("the scheduled read's listing and purge work without a tenant", async () => {
  await refresh();
  expect(await listBankCopyUsers(db)).toEqual([USER]);
  expect(await purgeBankCopies(db, new Date(NOW).toISOString())).toBe(2);
});

const SECRET = "cron-secret";
const cronRequest = (token = SECRET) =>
  new Request("https://lavega.test/api/cron/bank-refresh", {
    headers: { authorization: `Bearer ${token}` },
  });
const cronDeps = (over: Partial<BankRefreshCronDeps> = {}): BankRefreshCronDeps => ({
  now: () => new Date(NOW),
  assertConfig: () => undefined,
  purge: async () => 0,
  listUsers: async () => ["a", "b", "c"],
  run: async () => "read",
  budgetMs: 240_000,
  ...over,
});

test("the cron route is public, and refuses a wrong secret before doing anything", async () => {
  process.env.CRON_SECRET = SECRET;
  expect(isPublicApiPath("/api/cron/bank-refresh")).toBe(true);
  const purge = vi.fn(async () => 0);
  const res = await runBankRefreshCron(cronRequest("wrong"), cronDeps({ purge }));
  expect(res.status).toBe(401);
  expect(purge).not.toHaveBeenCalled();
});

test("the purge cron deletes only, and refuses a wrong secret", async () => {
  process.env.CRON_SECRET = SECRET;
  expect(isPublicApiPath("/api/cron/bank-copy-purge")).toBe(true);
  const purge = vi.fn(async () => 2);
  const deps = { now: () => new Date(NOW), purge };
  expect((await runBankCopyPurge(cronRequest("wrong"), deps)).status).toBe(401);
  expect(purge).not.toHaveBeenCalled();
  const res = await runBankCopyPurge(cronRequest(), deps);
  expect(await res.json()).toEqual({ purged: 2 });
  expect(purge).toHaveBeenCalledWith(bankCopyCutoff(new Date(NOW)));
});

test("a missing agent key does not keep old copies", async () => {
  process.env.CRON_SECRET = SECRET;
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const purge = vi.fn(async () => 1);
  const res = await runBankRefreshCron(
    cronRequest(),
    cronDeps({
      purge,
      assertConfig: () => {
        throw new Error("MISTRAL_API_KEY missing");
      },
    }),
  );
  expect(res.status).toBe(503);
  expect(purge).toHaveBeenCalledWith(bankCopyCutoff(new Date(NOW)));
  vi.restoreAllMocks();
});

test("one user's failure does not stop the next, and the logs hold no error text", async () => {
  process.env.CRON_SECRET = SECRET;
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const purge = vi.fn(async () => 1);
  const res = await runBankRefreshCron(
    cronRequest(),
    cronDeps({
      purge,
      run: async (id) => {
        if (id === "b") throw new Error("Bakkerij -12,00");
        return "read";
      },
    }),
  );
  expect(await res.json()).toMatchObject({ users: 3, results: { read: 2 }, failed: 1 });
  expect(purge).toHaveBeenCalledWith(bankCopyCutoff(new Date(NOW)));
  expect(JSON.stringify(log.mock.calls)).not.toContain("Bakkerij");
  vi.restoreAllMocks();
});

test("the time budget stops the run, and old copies go also when the listing fails", async () => {
  process.env.CRON_SECRET = SECRET;
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  let t = NOW;
  const res = await runBankRefreshCron(
    cronRequest(),
    cronDeps({
      now: () => new Date(t),
      run: async () => {
        t += 300_000;
        return "read";
      },
    }),
  );
  expect(await res.json()).toMatchObject({ skipped: 2 });
  const purge = vi.fn(async () => 0);
  const failed = await runBankRefreshCron(
    cronRequest(),
    cronDeps({ purge, listUsers: () => Promise.reject(new Error("db")) }),
  );
  expect(failed.status).toBe(503);
  expect(purge).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});

test("the removal beside another job never throws, also when the database fails", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await expect(purgeBankCopiesBeside(db)).resolves.toBeUndefined();
  const broken = {
    http: { query: () => Promise.reject(new Error("Bakkerij")) },
  } as unknown as Database;
  await expect(purgeBankCopiesBeside(broken)).resolves.toBeUndefined();
  expect(JSON.stringify(log.mock.calls)).toContain("bankcopy.purge_failed");
  expect(JSON.stringify(log.mock.calls)).not.toContain("Bakkerij");
  vi.restoreAllMocks();
});
