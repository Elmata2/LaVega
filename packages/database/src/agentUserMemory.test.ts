import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import {
  createAgentRepository,
  eraseUserData,
  type AgentSettings,
  type Database,
} from "./index.js";
import { migratedTestDatabase } from "./testing.js";

/* What LaVega remembers about a user (migration 0047), on the real migrations as
 * `lavega_runtime`, so forced RLS applies as in production. */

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

const settings: AgentSettings = {
  enabled: true,
  channels: ["feed"],
  sendHour: 7,
  locale: "nl",
  email: null,
  consentVersion: "v",
  consentedAt: "2027-01-01T08:00:00.000Z",
};
const repo = (user = "a") => createAgentRepository(db, user);

async function raw<T>(sql: string): Promise<T[]> {
  await pglite.exec("RESET ROLE;");
  try {
    return (await pglite.query<T & object>(sql)).rows as T[];
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
}
const rowCount = async (user = "a") =>
  (await raw(`SELECT 1 FROM personal.agent_memories WHERE user_id = '${user}'`)).length;

beforeEach(async () => {
  await raw("DELETE FROM personal.agent_memories");
  await raw("DELETE FROM personal.agent_settings");
  await raw("DELETE FROM personal.agent_whatsapp");
  for (const user of ["a", "b"]) await repo(user).putSettings(settings);
});

const save = (text: string, user = "a") => repo(user).saveMemory({ kind: "preference", text });
const saved = async (text: string, user = "a") => {
  const result = await save(text, user);
  if (result.status !== "saved") throw new Error(result.status);
  return result.memory;
};
const texts = async (user = "a") => (await repo(user).listMemories()).map((m) => m.text);
async function fill(n: number) {
  for (let i = 0; i < n; i++) await saved(`wens ${String.fromCharCode(65 + i)}`);
}

test("saves trimmed text sealed and lists oldest first", async () => {
  const first = await saved("  antwoord kort ");
  await repo().saveMemory({ kind: "goal", text: "minder uit eten" });
  const list = await repo().listMemories();
  expect(list[0]).toEqual(first);
  expect(list.map((m) => [m.kind, m.text])).toEqual([
    ["preference", "antwoord kort"],
    ["goal", "minder uit eten"],
  ]);
  expect(Date.parse(first.createdAt)).not.toBeNaN();
  const [row] = await raw<{ text_blob: Uint8Array }>(
    "SELECT text_blob FROM personal.agent_memories LIMIT 1",
  );
  expect(Buffer.from(row!.text_blob).toString("latin1")).not.toMatch(/antwoord|uit eten/);
});

test("the same text, trimmed and in any case, is a duplicate; per user", async () => {
  await saved("Antwoord kort");
  expect(await save("  antwoord KORT ")).toEqual({ status: "duplicate" });
  expect((await save("Antwoord kort", "b")).status).toBe("saved");
  expect(await rowCount()).toBe(1);
});

test("replaces updates that row and keeps its place", async () => {
  const first = await saved("spaart voor een auto");
  await saved("antwoord kort");
  const result = await repo().saveMemory({
    kind: "goal",
    text: "spaart voor een verbouwing",
    replaces: first.id,
  });
  expect(result).toEqual({
    status: "saved",
    memory: { ...first, kind: "goal", text: "spaart voor een verbouwing" },
  });
  expect(await texts()).toEqual(["spaart voor een verbouwing", "antwoord kort"]);
});

test("replaces may change only the case of its own row, but not copy another row", async () => {
  const first = await saved("antwoord kort");
  await saved("minder uit eten");
  const replace = (text: string) =>
    repo().saveMemory({ kind: "preference", text, replaces: first.id });
  expect((await replace("Antwoord kort")).status).toBe("saved");
  expect(await replace("Minder uit eten")).toEqual({ status: "duplicate" });
  expect(await texts()).toEqual(["Antwoord kort", "minder uit eten"]);
});

test("replaces with an id that is not this user's saves a new row and leaves theirs", async () => {
  const theirs = await saved("van b", "b");
  for (const replaces of [theirs.id, "not-a-uuid"]) {
    const result = await repo().saveMemory({ kind: "context", text: replaces, replaces });
    expect(result.status).toBe("saved");
  }
  expect(await texts("b")).toEqual(["van b"]);
  expect(await rowCount()).toBe(2);
});

test("the 31st item is refused, a replace at 30 is not", async () => {
  await fill(30);
  expect(await save("nog een")).toEqual({ status: "full" });
  const [oldest] = await repo().listMemories();
  const result = await repo().saveMemory({
    kind: "preference",
    text: "nieuw",
    replaces: oldest!.id,
  });
  expect(result.status).toBe("saved");
  expect(await rowCount()).toBe(30);
});

test("two saves at the same time at 29 items give one saved and one full", async () => {
  await fill(29);
  const results = await Promise.all([save("links"), save("rechts")]);
  expect(results.map((r) => r.status).sort()).toEqual(["full", "saved"]);
  expect(await rowCount()).toBe(30);
});

/* PGlite has one connection, so the test above runs the two saves one after the
 * other and cannot fail on a missing lock. This one pins what makes it safe on
 * Neon: one transaction whose first read locks the settings row. */
test("saveMemory locks the settings row before it reads the memories", async () => {
  const statements: string[] = [];
  const spy: Database = {
    ...db,
    connect: async () => {
      const client = await db.connect();
      return new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "query")
            return (text: string, params?: unknown[]) => (
              statements.push(String(text)),
              target.query(text, params)
            );
          return Reflect.get(target, prop, receiver);
        },
      });
    },
  } as Database;
  await createAgentRepository(spy, "a").saveMemory({ kind: "goal", text: "x" });
  expect(statements[0]).toBe("BEGIN");
  expect(statements[2]).toMatch(/FROM personal\.agent_settings .*enabled FOR UPDATE/s);
  expect(statements.findIndex((s) => /agent_memories/.test(s))).toBeGreaterThan(2);
  expect(statements.at(-1)).toBe("COMMIT");
});

test("an unreadable row is left out of the list, still counts, and can be deleted", async () => {
  await fill(30);
  const [first] = await repo().listMemories();
  await raw(
    `UPDATE personal.agent_memories SET text_blob = '\\x0102030405' WHERE id = '${first!.id}'`,
  );
  expect(await repo().listMemories()).toHaveLength(29);
  expect(await save("nog een")).toEqual({ status: "full" });
  expect(await repo().deleteMemory(first!.id)).toBe(true);
});

test("another user's row cannot be read or deleted", async () => {
  const mine = await saved("van a");
  expect(await texts("b")).toEqual([]);
  expect(await repo("b").deleteMemory(mine.id)).toBe(false);
  expect(await repo("b").deleteAllMemories()).toBe(0);
  expect(await texts()).toEqual(["van a"]);
  // RLS itself, without the repository's WHERE clause.
  await pglite.exec("SELECT set_config('app.user_id', 'b', false)");
  expect((await pglite.query("SELECT 1 FROM personal.agent_memories")).rows).toEqual([]);
});

test("delete one and delete all", async () => {
  const one = await saved("een");
  await saved("twee");
  await saved("drie");
  expect(await repo().deleteMemory("not-a-uuid")).toBe(false);
  expect(await repo().deleteMemory(one.id)).toBe(true);
  expect(await repo().deleteMemory(one.id)).toBe(false);
  expect(await repo().deleteAllMemories()).toBe(2);
  expect(await texts()).toEqual([]);
});

test("turning the agent off deletes the rows and a late save writes nothing", async () => {
  await saved("van a");
  await saved("van b", "b");
  await repo().putSettings({ ...settings, enabled: false });
  expect(await rowCount()).toBe(0);
  expect(await save("te laat")).toEqual({ status: "skipped" });
  expect(await rowCount()).toBe(0);
  expect(await texts("b")).toEqual(["van b"]);
});

test("deleteAll deletes the rows", async () => {
  await saved("van a");
  await repo().deleteAll();
  expect(await rowCount()).toBe(0);
});

test("a disabled settings row saves nothing", async () => {
  await raw("UPDATE personal.agent_settings SET enabled = false WHERE user_id = 'a'");
  expect(await save("uit")).toEqual({ status: "skipped" });
});

test("erasure removes this user's rows only", async () => {
  await saved("van a");
  await saved("van b", "b");
  const report = await eraseUserData(db, "a");
  expect(report.map((r) => r.table)).toContain("personal.agent_memories");
  expect(await rowCount()).toBe(0);
  expect(await rowCount("b")).toBe(1);
});

test("unlinking WhatsApp keeps the rows", async () => {
  await repo().createLinkCode();
  await saved("blijft");
  await repo().unlink();
  expect(await texts()).toEqual(["blijft"]);
});

test("applying 0047 twice is harmless and the kind is checked", async () => {
  const sql = readFileSync(
    new URL("../../../db/migrations/0047_agent_memories.sql", import.meta.url),
    "utf8",
  );
  await saved("blijft");
  await pglite.exec("RESET ROLE;");
  await pglite.exec(sql);
  await pglite.exec(sql);
  await expect(
    pglite.query(
      "INSERT INTO personal.agent_memories (user_id, id, kind, text_blob) VALUES ('a', gen_random_uuid(), 'health', '\\x01')",
    ),
  ).rejects.toThrow(/agent_memories_kind_known/);
  await pglite.exec("SET ROLE lavega_runtime;");
  expect(await texts()).toEqual(["blijft"]);
});
