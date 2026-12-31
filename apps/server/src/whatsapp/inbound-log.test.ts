import { createHmac, randomUUID } from "node:crypto";
import { Hono } from "hono";
import {
  createAgentRepository,
  recentWhatsappInbound,
  recordWhatsappInbound,
  type Database,
} from "@lavega/database";
import { migratedTestDatabase } from "@lavega/database/testing";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { createRateLimiter } from "../agent/rateLimit.js";
import { registerInstinctRoutes } from "../instinct-routes.js";
import { isOwnerEmail } from "../owner.js";
import { WhatsAppSendError, type WhatsAppClient } from "./client.js";
import { handleUnlinked } from "./linking.js";
import {
  errorKind,
  MAX_BODY_BYTES,
  RECORD_TIMEOUT_MS,
  registerWhatsappWebhook,
  whatsappWebhookDependencies,
  type ReportOutcome,
  type WebhookDeps,
} from "./webhook.js";

/* Owner diagnostics (migration 0046): every inbound POST records one outcome word. */

const SECRET = "app-secret";
const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
const payload = (messages: unknown[]) =>
  JSON.stringify({ entry: [{ changes: [{ value: { messages } }] }] });
const textMsg = (id: string, body: string, from = "31612345678") => ({
  id,
  from,
  timestamp: "1700000000",
  type: "text",
  text: { body },
});

process.env.AGENT_PHONE_HMAC_KEY = "44".repeat(32);

/* ---- Part 1: each branch of the handler, with fakes ---- */

const repo = {
  appendEvent: vi.fn(),
  touchInbound: vi.fn(),
  getLink: vi.fn(),
  unlink: vi.fn(),
};
const record = vi.fn<NonNullable<WebhookDeps["record"]>>(async () => undefined);
const deps = {
  appSecret: vi.fn<() => string | undefined>(),
  verifyToken: vi.fn<() => string | undefined>(),
  lookup: vi.fn<WebhookDeps["lookup"]>(),
  repository: vi.fn(() => repo as never),
  unlinked: vi.fn<WebhookDeps["unlinked"]>(),
  record,
  onLinked: undefined as WebhookDeps["onLinked"],
};
const fakeApp = new Hono();
registerWhatsappWebhook(fakeApp, deps as WebhookDeps);
const post = (body: string, signature: string | null) =>
  fakeApp.request("/api/whatsapp/webhook", {
    method: "POST",
    headers: signature === null ? {} : { "x-hub-signature-256": signature },
    body,
  });
const outcomes = () => record.mock.calls.map((c) => [c[0], c[1]]);

beforeEach(() => {
  vi.clearAllMocks();
  record.mockImplementation(async () => undefined);
  deps.appSecret.mockReturnValue(SECRET);
  deps.lookup.mockResolvedValue("user-1");
  deps.unlinked.mockResolvedValue("ignored");
  repo.getLink.mockResolvedValue(null);
  repo.appendEvent.mockResolvedValue("stored");
});

test("no secret configured: 401 and no_secret", async () => {
  deps.appSecret.mockReturnValue(undefined);
  expect((await post("{}", null)).status).toBe(401);
  expect(outcomes()).toEqual([["no_secret", undefined]]);
});

test("body over the cap: 413 and body_too_large", async () => {
  const res = await post("x".repeat(MAX_BODY_BYTES + 1), null);
  expect(res.status).toBe(413);
  expect(outcomes()).toEqual([["body_too_large", undefined]]);
});

test("bad or missing signature: 401 and bad_signature", async () => {
  const body = payload([textMsg("w1", "hallo")]);
  expect((await post(body, "sha256=00")).status).toBe(401);
  expect(outcomes()).toEqual([["bad_signature", undefined]]);
  expect(deps.lookup).not.toHaveBeenCalled();
});

test("signed but not JSON: 200 and invalid_json", async () => {
  expect((await post("not json", sign("not json"))).status).toBe(200);
  expect(outcomes()).toEqual([["invalid_json", undefined]]);
});

test("a status callback (no messages): 200 and no_message", async () => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "x" }] } }] }] });
  expect((await post(body, sign(body))).status).toBe(200);
  expect(outcomes()).toEqual([["no_message", undefined]]);
});

test("a message Meta sends without usable text/button: message_ignored", async () => {
  const body = payload([{ id: "w2", from: "31612345678", timestamp: "1700000000", type: "image" }]);
  expect((await post(body, sign(body))).status).toBe(200);
  expect(outcomes()).toEqual([["message_ignored", undefined]]);
});

test("an unknown sender's text goes to the unlinked handler with the reporter", async () => {
  deps.lookup.mockResolvedValue(null);
  const body = payload([textMsg("w3", "LV-ABCDEFGH")]);
  await post(body, sign(body));
  const report = deps.unlinked.mock.calls[0]![1]!;
  await report("not_a_code");
  expect(outcomes()).toEqual([["not_a_code", undefined]]);
});

test("an unknown sender's non-text message is message_ignored with the kind only", async () => {
  deps.lookup.mockResolvedValue(null);
  const body = payload([
    {
      id: "w4",
      from: "31612345678",
      timestamp: "1700000000",
      type: "button",
      button: { payload: "x" },
    },
  ]);
  await post(body, sign(body));
  expect(outcomes()).toEqual([["message_ignored", "button"]]);
});

test("a linked sender's text is message_stored; a replay is message_not_stored", async () => {
  const body = payload([textMsg("w5", "wat is mijn saldo")]);
  await post(body, sign(body));
  repo.appendEvent.mockResolvedValue("duplicate");
  await post(body, sign(body));
  expect(outcomes()).toEqual([
    ["message_stored", undefined],
    ["message_not_stored", "duplicate"],
  ]);
});

test("an unapproved button is button_ignored", async () => {
  const body = payload([
    {
      id: "w6",
      from: "31612345678",
      timestamp: "1700000000",
      type: "button",
      button: { payload: "hello" },
    },
  ]);
  await post(body, sign(body));
  expect(outcomes()).toEqual([["button_ignored", undefined]]);
});

test("an idle link past 90 days is link_expired, then the unlinked handler runs", async () => {
  repo.getLink.mockResolvedValue({ linkedAt: "2020-01-01T00:00:00.000Z", lastInboundAt: null });
  const body = payload([textMsg("w7", "hallo")]);
  await post(body, sign(body));
  expect(outcomes()).toEqual([["link_expired", undefined]]);
  expect(deps.unlinked).toHaveBeenCalledTimes(1);
});

test("a database failure: 500, outcome error with the error name only", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  deps.lookup.mockRejectedValue(new TypeError("boom 31612345678 geheim"));
  const body = payload([textMsg("w8", "hallo")]);
  const res = await post(body, sign(body));
  log.mockRestore();
  expect(res.status).toBe(500);
  expect(outcomes()).toEqual([["error", "TypeError"]]);
});

test("a recorder that rejects or throws changes neither status nor body", async () => {
  const body = payload([textMsg("w9", "hallo")]);
  const ok = await post(body, sign(body));
  record.mockRejectedValue(new Error("insert failed"));
  const rejected = await post(body, sign(body));
  record.mockImplementation(() => {
    throw new Error("sync throw");
  });
  const thrown = await post(body, sign(body));
  const bad = await post(body, "sha256=00");
  expect([ok.status, rejected.status, thrown.status, bad.status]).toEqual([200, 200, 200, 401]);
  expect(await rejected.text()).toBe(await ok.text());
});

test("recordWhatsappInbound never throws when the insert fails", async () => {
  const broken = {
    http: { query: vi.fn().mockRejectedValue(new Error("db down")) },
  } as unknown as Database;
  await expect(recordWhatsappInbound(broken, "linked")).resolves.toBeUndefined();
});

/* ---- Part 2: the real database, link handler and route ---- */

let pglite: Awaited<ReturnType<typeof migratedTestDatabase>>["pglite"];
let db: Database;

beforeAll(async () => {
  process.env.LAVEGA_ENCRYPTION_KEY = "22".repeat(32);
  process.env.AGENT_DEDUPE_HMAC_KEY = "33".repeat(32);
  ({ pglite, db } = await migratedTestDatabase());
}, 60_000);
afterAll(async () => {
  await pglite.close();
});

const asSuperuser = async <T>(sql: string): Promise<T[]> => {
  await pglite.exec("RESET ROLE;");
  try {
    return (await pglite.query<T & object>(sql)).rows as T[];
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
};
const clearLog = async () => {
  await asSuperuser("DELETE FROM personal.whatsapp_inbound_events");
  await asSuperuser("DELETE FROM personal.agent_whatsapp");
  await asSuperuser("DELETE FROM personal.agent_link_codes");
  await asSuperuser("DELETE FROM personal.agent_settings");
};

async function realApp(sendText: WhatsAppClient["sendText"]) {
  const real = whatsappWebhookDependencies(() => db);
  const app = new Hono();
  registerWhatsappWebhook(app, {
    ...real,
    appSecret: () => SECRET,
    unlinked: (inbound, report) =>
      handleUnlinked(db, inbound, {
        client: { sendText, markRead: vi.fn(async () => undefined) } as unknown as WhatsAppClient,
        limiter: createRateLimiter(50, 60_000),
        report,
      }),
  });
  return app;
}

test("a real link message records linked and reply_sent and stores nothing personal", async () => {
  await clearLog();
  const user = randomUUID();
  const userRepo = createAgentRepository(db, user);
  await userRepo.putSettings({
    enabled: true,
    channels: ["feed"],
    sendHour: 8,
    locale: "nl",
    email: null,
    consentVersion: "x",
    consentedAt: "2026-11-10T00:00:00.000Z",
  });
  const made = await userRepo.createLinkCode();
  if (made === "skipped") throw new Error("setup");
  const app = await realApp(vi.fn(async () => ({ wamid: "out" })));
  const body = payload([textMsg("wamid.real", made.code, "31698765432")]);
  const res = await app.request("/api/whatsapp/webhook", {
    method: "POST",
    headers: { "x-hub-signature-256": sign(body) },
    body,
  });
  expect(res.status).toBe(200);
  const rows = await asSuperuser<Record<string, unknown>>(
    "SELECT * FROM personal.whatsapp_inbound_events ORDER BY id",
  );
  expect(rows.map((r) => [r.outcome, r.detail])).toEqual([
    ["linked", null],
    ["reply_sent", null],
  ]);
  const dump = JSON.stringify(rows);
  for (const secret of ["31698765432", made.code, made.code.slice(3), user, "wamid", "LV-"])
    expect(dump).not.toContain(secret);
});

test("a failing confirmation records reply_failed with the error name", async () => {
  await clearLog();
  const user = randomUUID();
  const userRepo = createAgentRepository(db, user);
  await userRepo.putSettings({
    enabled: true,
    channels: ["feed"],
    sendHour: 8,
    locale: "nl",
    email: null,
    consentVersion: "x",
    consentedAt: "2026-11-10T00:00:00.000Z",
  });
  const made = await userRepo.createLinkCode();
  if (made === "skipped") throw new Error("setup");
  const app = await realApp(
    vi.fn(async () => {
      throw new RangeError("meta said no 31611111111");
    }),
  );
  const body = payload([textMsg("wamid.fail", made.code, "31611111111")]);
  await app.request("/api/whatsapp/webhook", {
    method: "POST",
    headers: { "x-hub-signature-256": sign(body) },
    body,
  });
  const rows = await asSuperuser<{ outcome: string; detail: string | null }>(
    "SELECT outcome, detail FROM personal.whatsapp_inbound_events ORDER BY id",
  );
  expect(rows.map((r) => [r.outcome, r.detail])).toEqual([
    ["linked", null],
    ["reply_failed", "RangeError"],
  ]);
});

test("a failed Meta send records its status and error code, never the body", async () => {
  await clearLog();
  const user = randomUUID();
  const userRepo = createAgentRepository(db, user);
  await userRepo.putSettings({
    enabled: true,
    channels: ["feed"],
    sendHour: 8,
    locale: "nl",
    email: null,
    consentVersion: "x",
    consentedAt: "2026-11-10T00:00:00.000Z",
  });
  const made = await userRepo.createLinkCode();
  if (made === "skipped") throw new Error("setup");
  const app = await realApp(
    vi.fn(async () => {
      throw new WhatsAppSendError(401, 190, 463, "0a12345f");
    }),
  );
  const body = payload([textMsg("wamid.fail", made.code, "31611111111")]);
  await app.request("/api/whatsapp/webhook", {
    method: "POST",
    headers: { "x-hub-signature-256": sign(body) },
    body,
  });
  const rows = await asSuperuser<{ outcome: string; detail: string | null }>(
    "SELECT outcome, detail FROM personal.whatsapp_inbound_events ORDER BY id",
  );
  expect(rows.map((r) => [r.outcome, r.detail])).toEqual([
    ["linked", null],
    ["reply_failed", "WhatsAppSendError.meta.401.190.s463.k0a12345f"],
  ]);
});

test("link refusals are told apart: not_a_code, unknown, expired, agent_off, throttled, rate_limited", async () => {
  await clearLog();
  await asSuperuser("DELETE FROM personal.agent_link_attempts");
  const report = vi.fn<ReportOutcome>(async () => undefined);
  const client = { sendText: vi.fn() } as unknown as WhatsAppClient;
  const text = (from: string, body: string) => ({
    wamid: randomUUID(),
    from,
    at: Date.now(),
    kind: "text" as const,
    text: body,
  });
  const run = (from: string, body: string, limit = 50) =>
    handleUnlinked(db, text(from, body), {
      client,
      report,
      limiter: createRateLimiter(limit, 60_000),
    });
  const seen = () => report.mock.calls.map((c) => c[0]);

  await run("31600000001", "hallo");
  await run("31600000001", "LV-AAAAAAAA");
  await run("31600000001", "LV-AAAAAAAA", 0);

  const user = randomUUID();
  const userRepo = createAgentRepository(db, user);
  const settings = {
    enabled: true,
    channels: ["feed" as const],
    sendHour: 8,
    locale: "nl" as const,
    email: null,
    consentVersion: "x",
    consentedAt: "2026-11-10T00:00:00.000Z",
  };
  await userRepo.putSettings(settings);
  const expired = await userRepo.createLinkCode();
  if (expired === "skipped") throw new Error("setup");
  await asSuperuser(
    "UPDATE personal.agent_link_codes SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'",
  );
  await run("31600000002", expired.code);

  await asSuperuser("DELETE FROM personal.agent_link_codes");
  const off = await userRepo.createLinkCode();
  if (off === "skipped") throw new Error("setup");
  await asSuperuser("UPDATE personal.agent_settings SET enabled = false");
  await run("31600000003", off.code);

  await asSuperuser("DELETE FROM personal.agent_link_attempts");
  for (let i = 0; i < 5; i++) await run("31600000004", "LV-AAAAAAAA");
  await run("31600000004", "LV-AAAAAAAA");

  expect(seen()).toEqual([
    "not_a_code",
    "unknown_or_used_code",
    "rate_limited",
    "expired_code",
    "agent_off",
    "unknown_or_used_code",
    "unknown_or_used_code",
    "unknown_or_used_code",
    "unknown_or_used_code",
    "unknown_or_used_code",
    "throttled",
  ]);
});

test("a hanging recorder delays the webhook by about one second at most", async () => {
  record.mockImplementation(() => new Promise<void>(() => undefined));
  const started = Date.now();
  const res = await post("{}", null);
  expect(res.status).toBe(401);
  expect(Date.now() - started).toBeLessThan(RECORD_TIMEOUT_MS + 800);
}, 10_000);

test("errorKind adds a SQLSTATE or config category and never message text", () => {
  expect(errorKind(Object.assign(new Error("relation x 31612345678"), { code: "42P01" }))).toBe(
    "Error.db.42P01",
  );
  expect(errorKind(new Error("AGENT_PHONE_HMAC_KEY is missing"))).toBe("Error.config");
  expect(errorKind(new TypeError("hallo 31612345678"))).toBe("TypeError");
});

test("pre-auth outcomes are written once per minute; others are not collapsed", async () => {
  await clearLog();
  for (let i = 0; i < 20; i++) await recordWhatsappInbound(db, "bad_signature");
  await recordWhatsappInbound(db, "no_secret");
  await recordWhatsappInbound(db, "linked");
  await recordWhatsappInbound(db, "linked");
  let rows = await asSuperuser<{ outcome: string }>(
    "SELECT outcome FROM personal.whatsapp_inbound_events ORDER BY id",
  );
  expect(rows.map((r) => r.outcome)).toEqual(["bad_signature", "no_secret", "linked", "linked"]);
  await asSuperuser(
    "UPDATE personal.whatsapp_inbound_events SET at = at - INTERVAL '61 seconds' WHERE outcome = 'bad_signature'",
  );
  await recordWhatsappInbound(db, "bad_signature");
  rows = await asSuperuser("SELECT outcome FROM personal.whatsapp_inbound_events");
  expect(rows.filter((r) => r.outcome === "bad_signature")).toHaveLength(2);
});

test("the table is capped at the newest 500 rows", async () => {
  await clearLog();
  await asSuperuser(
    "INSERT INTO personal.whatsapp_inbound_events (outcome) SELECT 'no_message' FROM generate_series(1, 600)",
  );
  await recordWhatsappInbound(db, "linked");
  const rows = await asSuperuser<{ n: string }>(
    "SELECT count(*)::text AS n FROM personal.whatsapp_inbound_events",
  );
  expect(Number(rows[0]!.n)).toBe(500);
  const newest = await recentWhatsappInbound(db);
  expect(newest[0]!.outcome).toBe("linked");
});

test("rows older than 7 days are pruned on the next insert; younger rows stay", async () => {
  await clearLog();
  await asSuperuser(
    `INSERT INTO personal.whatsapp_inbound_events (at, outcome) VALUES
       (CURRENT_TIMESTAMP - INTERVAL '8 days', 'old'),
       (CURRENT_TIMESTAMP - INTERVAL '6 days', 'recent')`,
  );
  await recordWhatsappInbound(db, "linked");
  const rows = await asSuperuser<{ outcome: string }>(
    "SELECT outcome FROM personal.whatsapp_inbound_events ORDER BY at",
  );
  expect(rows.map((r) => r.outcome)).toEqual(["recent", "linked"]);
});

test("a detail that is not an error name or message type is dropped", async () => {
  await clearLog();
  await recordWhatsappInbound(db, "error", "boom 31612345678 geheim");
  await recordWhatsappInbound(db, "error", "TypeError");
  await recordWhatsappInbound(db, "error", "31612345678");
  const rows = await recentWhatsappInbound(db);
  expect(rows.map((r) => r.detail)).toEqual([null, "TypeError", null]);
});

test("a SQLSTATE or Meta status/code detail is kept even with a long digit run; a long-digit or digits-only name is dropped", async () => {
  await clearLog();
  for (const d of [
    "Error.db.08006",
    "Error.db.53300",
    "Error.db.23505",
    "Error31612345678",
    "31612345678.db.08006",
    "Error.db.0800",
    "WhatsAppSendError.meta.400.131030",
    "WhatsAppSendError.meta.500",
    "WhatsAppSendError.meta.400.31612345678",
    "WhatsAppSendError.meta.4001.190",
    "WhatsAppSendError.meta.400.1234567",
    "WhatsAppSendError.meta.401.190.k01234567",
    "WhatsAppSendError.meta.401.190.s31612345678",
    "WhatsAppSendError.meta.401.190.k012345678",
    `WhatsAppSendError.meta.401.190.k${"EAAsecret".repeat(20)}`,
  ])
    await recordWhatsappInbound(db, "error", d);
  const rows = await recentWhatsappInbound(db);
  expect(rows.map((r) => r.detail).reverse()).toEqual([
    "Error.db.08006",
    "Error.db.53300",
    "Error.db.23505",
    null,
    null,
    null,
    "WhatsAppSendError.meta.400.131030",
    "WhatsAppSendError.meta.500",
    null,
    null,
    null,
    "WhatsAppSendError.meta.401.190.k01234567",
    null,
    null,
    null,
  ]);
});

test("the runtime role cannot read or write the table directly", async () => {
  await expect(pglite.query("SELECT * FROM personal.whatsapp_inbound_events")).rejects.toThrow();
  await expect(
    pglite.query("INSERT INTO personal.whatsapp_inbound_events (outcome) VALUES ('x')"),
  ).rejects.toThrow();
});

/* ---- Part 3: the owner-only route ---- */

const routeApp = new Hono();
registerInstinctRoutes(routeApp, {
  tenantId: async (r) => r.headers.get("x-user"),
  repository: () => {
    throw new Error("not used");
  },
  bankConnected: async () => false,
  sessionEmail: async (r) => r.headers.get("x-email"),
  recentInbound: () => recentWhatsappInbound(db),
});
const get = (user: string | null, email: string | null) =>
  routeApp.request("/api/agent/whatsapp/inbound", {
    headers: {
      ...(user ? { "x-user": user } : {}),
      ...(email ? { "x-email": email } : {}),
    },
  });

test("the route is 401 without a session, 404 for a non-owner, the list for the owner", async () => {
  await clearLog();
  await recordWhatsappInbound(db, "bad_signature");
  await recordWhatsappInbound(db, "linked");
  expect((await get(null, null)).status).toBe(401);
  expect((await get("u1", "someone@example.com")).status).toBe(404);
  expect((await get("u1", null)).status).toBe(404);
  const res = await get("u1", "Alexander.Steunenberg@gmail.com");
  expect(res.status).toBe(200);
  const json = (await res.json()) as { events: { at: string; outcome: string; detail: unknown }[] };
  expect(json.events.map((e) => e.outcome)).toEqual(["linked", "bad_signature"]);
  expect(Object.keys(json.events[0]!).sort()).toEqual(["at", "detail", "outcome"]);
  expect(Number.isNaN(Date.parse(json.events[0]!.at))).toBe(false);
});

test("the route returns at most the newest 50", async () => {
  await clearLog();
  for (let i = 0; i < 55; i++) await recordWhatsappInbound(db, "no_message");
  await recordWhatsappInbound(db, "linked");
  const json = (await (await get("u1", "alexander.steunenberg@gmail.com")).json()) as {
    events: { outcome: string }[];
  };
  expect(json.events).toHaveLength(50);
  expect(json.events[0]!.outcome).toBe("linked");
});

test("the route answers a clean JSON 503 when the log is not set up, 500 otherwise", async () => {
  const mk = (code?: string) => {
    const a = new Hono();
    registerInstinctRoutes(a, {
      tenantId: async () => "u1",
      repository: () => {
        throw new Error("not used");
      },
      bankConnected: async () => false,
      sessionEmail: async () => "alexander.steunenberg@gmail.com",
      recentInbound: async () => {
        throw Object.assign(new Error("secret detail"), { code });
      },
    });
    return a;
  };
  const missing = await mk("42883").request("/api/agent/whatsapp/inbound");
  expect(missing.status).toBe(503);
  const other = await mk().request("/api/agent/whatsapp/inbound");
  expect(other.status).toBe(500);
  expect(JSON.stringify(await other.json())).not.toContain("secret detail");
});

test("isOwnerEmail matches only the owner address", () => {
  expect(isOwnerEmail("alexander.steunenberg@gmail.com")).toBe(true);
  expect(isOwnerEmail("other@example.com")).toBe(false);
  expect(isOwnerEmail(null)).toBe(false);
});
