import { Hono } from "hono";
import { beforeEach, expect, test, vi } from "vitest";
import type { EbConfig } from "./config.js";

/* eb-routes.ts had no test file at all, which is the likeliest reason the
 * unvalidated OAuth `state` survived: the callback created a state, deleted it,
 * and never once read it back. */

const { loadConfigMock, ebMock } = vi.hoisted(() => ({
  loadConfigMock: vi.fn<() => EbConfig>(),
  ebMock: vi.fn(),
}));

vi.mock("./config.js", async () => {
  const actual = await vi.importActual<typeof import("./config.js")>("./config.js");
  return { ...actual, loadConfig: loadConfigMock };
});
vi.mock("./eb-client.js", async () => {
  const actual = await vi.importActual<typeof import("./eb-client.js")>("./eb-client.js");
  return { ...actual, eb: ebMock };
});

const {
  registerEbRoutes,
  PENDING_TTL_MS,
  SESSION_TTL_MS,
  CONSENT_DAYS,
  endUserBankSessions,
  EB_REFRESH_PER_MINUTE,
  INITIAL_SYNC_DAYS,
  REFRESH_SYNC_DAYS,
  DAILY_BANK_FETCH_CAP,
  TIMER_BANK_FETCH_CAP,
  supersededSessions,
  psuHeadersFrom,
  morningReadPending,
} = await import("./eb-routes.js");
import { EnableBankingApiError, EnableBankingTimeoutError } from "./eb-client.js";
import { createRateLimiter } from "./agent/rateLimit.js";
import { amsterdamDay } from "@lavega/core";
import type { EbFlowStore, EbSession, PendingAuth } from "./eb-routes.js";

/* A store that behaves like the Neon one: shared across "instances", one-shot
 * on consume, and scoped per user on read. `signedInAs` stands in for the
 * session, so a test can change who is calling. */
function fakeStore() {
  const pending = new Map<string, PendingAuth>();
  const sessions = new Map<string, { userId: string; payload: EbSession; createdAt: string }>();
  const dailyReads = new Map<string, { day: string; count: number }>();
  const sweepSessionCalls: Array<{ userId: string; ttlMs: number }> = [];
  const store: EbFlowStore = {
    async startAuth(state, entry) {
      pending.set(state, entry);
    },
    async consumeAuth(state) {
      const entry = pending.get(state);
      if (!entry) return null;
      pending.delete(state); // one-shot, exactly like DELETE ... RETURNING
      return entry;
    },
    async sweepAuth() {},
    async sweepSessions(userId, ttlMs) {
      sweepSessionCalls.push({ userId, ttlMs });
      return 0;
    },
    async putSession(userId, sessionId, payload) {
      sessions.set(sessionId, {
        userId,
        payload,
        createdAt: sessions.get(sessionId)?.createdAt ?? new Date().toISOString(),
      });
    },
    async replaceSession(userId, sessionId, payload, aspsp) {
      sessions.set(sessionId, {
        userId,
        payload,
        createdAt: new Date().toISOString(),
      });
      const norm = aspsp.trim().toLowerCase();
      let removed = 0;
      if (norm) {
        for (const [id, entry] of sessions.entries()) {
          if (
            id !== sessionId &&
            entry.userId === userId &&
            entry.payload.aspsp.trim().toLowerCase() === norm
          ) {
            sessions.delete(id);
            removed++;
          }
        }
      }
      return removed;
    },
    async listSessions(userId) {
      /* Gefilterd op userId in JS. DAT BEWIJST DE ECHTE AFSCHERMING NIET — die
       * zit in `user_id = $1` plus RLS op de tabel, en wordt getest in
       * packages/database tegen een echte Postgres. Deze nep-store bestaat om
       * het GEDRAG van de routes te testen, niet de query. */
      return [...sessions.entries()]
        .filter(([, v]) => v.userId === userId)
        .map(([sessionId, v]) => ({ sessionId, payload: v.payload, createdAt: v.createdAt }));
    },
    async getSession(userId, sessionId) {
      const row = sessions.get(sessionId);
      // RLS, in miniature — and the row's own creation day, because the route
      // has to judge a legacy consent by that and not by the write that just
      // happened (putSession keeps created_at on update).
      return row && row.userId === userId
        ? { payload: row.payload, createdAt: row.createdAt }
        : null;
    },
    async deleteSession(userId, sessionId) {
      const row = sessions.get(sessionId);
      if (row?.userId === userId) sessions.delete(sessionId);
    },
    async takeFetchBudget(userId, today, max) {
      if (max < 1) return false;
      const cur = dailyReads.get(userId);
      if (!cur || cur.day !== today) {
        dailyReads.set(userId, { day: today, count: 1 });
        return true;
      }
      if (cur.count >= max) return false;
      cur.count += 1;
      return true;
    },
  };
  return { store, pending, sessions, dailyReads, sweepSessionCalls };
}

let signedInAs: string | null = "user-123";
const { store, pending, sessions, dailyReads, sweepSessionCalls } = fakeStore();
const app = new Hono();
/* Een ruime limiet voor de suite, zodat de VOLGORDE van de tests niet bepaalt
 * of de laatste er nog in past; de limiet zelf heeft zijn eigen test met zijn
 * eigen app hieronder. */
let morningPending: () => Promise<boolean> = async () => false;
registerEbRoutes(app, {
  store,
  tenantId: async () => signedInAs,
  refreshLimit: createRateLimiter(1000, 60_000),
  morningReadPending: () => morningPending(),
});

beforeEach(() => {
  morningPending = async () => false;
  signedInAs = "user-123";
  pending.clear();
  sessions.clear();
  dailyReads.clear();
  sweepSessionCalls.length = 0;
  ebMock.mockReset();
  loadConfigMock.mockReset();
  loadConfigMock.mockReturnValue({
    configured: true,
    applicationId: "app-1",
    privateKey: "key",
    privateKeyFile: null,
    redirectUrl: "http://localhost:8787/api/eb/callback",
    keySource: "env",
    keyShape: { kind: "pem", length: 10 },
  });
});

/** Start a real authorisation and return the `state` the server issued. */
async function issueState(): Promise<string> {
  ebMock.mockResolvedValueOnce({ aspsps: [] }); // consent-maximum lookup
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  const res = await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });
  expect(res.status).toBe(200);
  const sent = ebMock.mock.calls[1]![3] as { state: string };
  return sent.state;
}

test("a callback whose state this server never issued does not exchange the code", async () => {
  const res = await app.request("/api/eb/callback?code=attacker-code&state=never-issued");
  expect(ebMock).not.toHaveBeenCalled();
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("eb_error");
});

/* A5 (2026-10-17): the private-key errors name an ABSOLUTE PATH
 * (`Enable Banking: private key not found at /…/key.pem`), and the raw message
 * used to go straight to the browser. The detail is logged; the caller gets a
 * fixed sentence. */
test("an Enable Banking failure does not leak the private-key filesystem path", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  ebMock.mockRejectedValueOnce(
    new Error("Enable Banking: private key not found at /srv/lavega/secrets/eb-key.pem"),
  );

  const res = await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });

  const body = await res.text();
  expect(res.status).toBe(502);
  expect(body).not.toContain("/srv/lavega/secrets");
  expect(body).not.toContain("eb-key.pem");
  expect(body).toContain("Enable Banking gaf een fout");
  // The operator still gets the real cause, server-side.
  expect(spy.mock.calls.flat().join(" ")).toContain("eb-key.pem");
  spy.mockRestore();
});

test("a failing callback reports a fixed message, never the key path", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const state = await issueState();
  ebMock.mockRejectedValueOnce(new Error("Enable Banking: private key not found at /etc/k.pem"));

  const res = await app.request(`/api/eb/callback?code=real-code&state=${state}`);

  const location = res.headers.get("location") ?? "";
  expect(location).not.toContain("/etc/k.pem");
  expect(decodeURIComponent(location)).toContain("Enable Banking gaf een fout");
  spy.mockRestore();
});

test("a callback with no state at all does not exchange the code", async () => {
  const res = await app.request("/api/eb/callback?code=attacker-code");
  expect(ebMock).not.toHaveBeenCalled();
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("eb_error");
});

test("a callback carrying a state this server issued is exchanged", async () => {
  const state = await issueState();
  ebMock.mockResolvedValueOnce({ session_id: "sess-1", accounts: [], aspsp: { name: "ING" } });
  const res = await app.request(`/api/eb/callback?code=real-code&state=${state}`);
  expect(ebMock).toHaveBeenCalledTimes(3);
  expect(ebMock.mock.calls[2]![2]).toBe("/sessions");
  expect(res.headers.get("location")).toBe("/?eb=sess-1");
});

test("a state is one-shot — replaying the same callback is refused", async () => {
  const state = await issueState();
  ebMock.mockResolvedValueOnce({ session_id: "sess-1", accounts: [], aspsp: { name: "ING" } });
  await app.request(`/api/eb/callback?code=real-code&state=${state}`);
  ebMock.mockClear();

  const replay = await app.request(`/api/eb/callback?code=real-code&state=${state}`);
  expect(ebMock).not.toHaveBeenCalled();
  expect(replay.headers.get("location")).toContain("eb_error");
});

test("an error from the bank still short-circuits before any exchange", async () => {
  const res = await app.request("/api/eb/callback?error=access_denied&error_description=Geweigerd");
  expect(ebMock).not.toHaveBeenCalled();
  expect(res.headers.get("location")).toContain("Geweigerd");
});

/* The reason this store moved out of process memory at all. */

test("the state survives the flow crossing serverless instances", async () => {
  // /auth ran in one function instance; the bank's redirect lands on another.
  // Everything either route knows is in the shared store, never in module scope.
  const state = await issueState();
  // A second registration standing in for a different function instance: same
  // shared store, and deliberately NO session, the way the bank's redirect
  // arrives when the cookie does not survive the cross-site hop.
  const coldInstance = new Hono();
  registerEbRoutes(coldInstance, { store, tenantId: async () => null });

  ebMock.mockResolvedValueOnce({ session_id: "sess-1", accounts: [], aspsp: { name: "ING" } });
  const res = await coldInstance.request(`/api/eb/callback?code=real-code&state=${state}`);

  // No session on this instance, and it still completes — the state carried the
  // identity. Under the old in-memory Map this redirected to eb_error.
  expect(res.headers.get("location")).toBe("/?eb=sess-1");
});

test("the exchanged session belongs to the user who started the flow", async () => {
  const state = await issueState(); // started by user-123
  ebMock.mockResolvedValueOnce({
    session_id: "sess-1",
    accounts: [{ uid: "a1" }],
    aspsp: { name: "ING" },
  });
  await app.request(`/api/eb/callback?code=real-code&state=${state}`);

  expect(sessions.get("sess-1")?.userId).toBe("user-123");
});

test("another signed-in user cannot collect someone else's bank session", async () => {
  const state = await issueState(); // user-123
  ebMock.mockResolvedValueOnce({
    session_id: "sess-1",
    accounts: [{ uid: "a1" }],
    aspsp: { name: "ING" },
  });
  await app.request(`/api/eb/callback?code=real-code&state=${state}`);
  ebMock.mockClear();

  signedInAs = "user-999";
  const res = await app.request("/api/eb/accounts?session_id=sess-1");

  expect(res.status).toBe(404);
  expect(ebMock).not.toHaveBeenCalled(); // no bank call made on their behalf
  // And it is still there for its rightful owner.
  expect(sessions.has("sess-1")).toBe(true);
});

test("starting an authorisation requires being signed in", async () => {
  signedInAs = null;
  const res = await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });
  expect(res.status).toBe(401);
  expect(ebMock).not.toHaveBeenCalled();
});

test("collecting accounts requires being signed in", async () => {
  signedInAs = null;
  const res = await app.request("/api/eb/accounts?session_id=sess-1");
  expect(res.status).toBe(401);
});

test("the TTLs are still finite", () => {
  expect(PENDING_TTL_MS).toBeGreaterThan(0);
  expect(SESSION_TTL_MS).toBeGreaterThan(PENDING_TTL_MS);
});

test("starting an authorisation sweeps that user's own stale eb_sessions", async () => {
  // eb_sessions is RLS-scoped per user (0004_eb_grants.sql, FORCE ROW LEVEL
  // SECURITY) — there is no table-wide sweep for it the way sweepAuth does for
  // eb_pending_auth. Instead it is swept per-tenant here, the one request that
  // already runs as the signed-in user. SESSION_TTL_MS is reused because that
  // is already the freshness window getSession enforces on read — a session
  // this stale is unreachable either way.
  await issueState();
  expect(sweepSessionCalls).toEqual([{ userId: "user-123", ttlMs: SESSION_TTL_MS }]);
});

test("a country that is not two letters never reaches the Enable Banking URL (L2)", async () => {
  for (const country of ["NL&psu_type=business", "N", "nl#", "NLD"]) {
    const list = await app.request(`/api/eb/aspsps?country=${encodeURIComponent(country)}`);
    expect(list.status).toBe(400);
    const start = await app.request("/api/eb/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "ING", country }),
    });
    expect(start.status).toBe(400);
  }
  expect(ebMock).not.toHaveBeenCalled();
});

test("aspsps always asks Enable Banking for personal accounts, whatever the query says", async () => {
  for (const q of ["", "&psu_type=business", "&psu_type=corporate"]) {
    ebMock.mockReset();
    ebMock.mockResolvedValueOnce({ aspsps: [] });
    await app.request(`/api/eb/aspsps?country=NL${q}`);
    expect(ebMock.mock.calls[0]![2]).toBe("/aspsps?country=NL&psu_type=personal");
  }
});

test("auth forces personal even when the body asks for business", async () => {
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL", psuType: "business" }),
  });
  expect(ebMock.mock.calls[0]![2]).toBe("/aspsps?country=NL&psu_type=personal");
  const sent = ebMock.mock.calls[1]![3] as { psu_type: string };
  expect(sent.psu_type).toBe("personal");
});

test("only the Netherlands is accepted: another valid country code gets 400", async () => {
  for (const country of ["BE", "DE", "fr"]) {
    const list = await app.request(`/api/eb/aspsps?country=${country}`);
    expect(list.status).toBe(400);
    const start = await app.request("/api/eb/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "ING", country }),
    });
    expect(start.status).toBe(400);
  }
  expect(ebMock).not.toHaveBeenCalled();
});

test("a missing country means NL", async () => {
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  const res = await app.request("/api/eb/aspsps");
  expect(res.status).toBe(200);
  expect(ebMock.mock.calls[0]![2]).toBe("/aspsps?country=NL&psu_type=personal");
});

test("the consent asked for is 180 days and the row outlives it by one day", async () => {
  expect(CONSENT_DAYS).toBe(180);
  expect(SESSION_TTL_MS).toBe(181 * 86_400_000);
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });
  const sent = ebMock.mock.calls[1]![3] as { access: { valid_until: string } };
  const days = (Date.parse(sent.access.valid_until) - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(179.9);
  expect(days).toBeLessThanOrEqual(180);
});

/* ══════ VERVERSEN ════════════════════════════════════════════════════════════
 *
 * "Enable Banking ververst niet — mijn saldo is van het moment dat ik koppelde."
 * Twee oorzaken, allebei hier: de sessie werd WEGGEGOOID zodra de eerste fetch
 * slaagde ("one-shot: data delivered"), en de rij leefde sowieso maar een uur
 * terwijl de toestemming 180 dagen geldt. Er viel dus niets te verversen MET. */

/** Connect a bank and leave the session standing, as the callback does. */
async function connect(sessionId: string, aspsp: string, validUntil?: string) {
  const state = await issueState();
  ebMock.mockResolvedValueOnce({
    session_id: sessionId,
    accounts: [{ uid: `${sessionId}-acc` }],
    aspsp: { name: aspsp },
  });
  await app.request(`/api/eb/callback?code=real-code&state=${state}`);
  if (validUntil) {
    const row = sessions.get(sessionId)!;
    sessions.set(sessionId, { ...row, payload: { ...row.payload, validUntil } });
  }
  ebMock.mockReset();
}

/** Balances + transactions for one account, as the bank answers them. */
function mockOneAccountFetch(balance: string) {
  ebMock.mockResolvedValueOnce({ balances: [{ amount: balance }] });
  ebMock.mockResolvedValueOnce({ transactions: [] });
}

test("a session survives being read, so the same bank can be read again", async () => {
  await connect("sess-1", "ING");
  mockOneAccountFetch("100");
  const first = await app.request("/api/eb/accounts?session_id=sess-1");
  expect(first.status).toBe(200);
  // DIT is de regressietest: vroeger was de rij hier weg en gaf de tweede
  // lezing 404 "koppel de bank opnieuw".
  expect(sessions.has("sess-1")).toBe(true);
  mockOneAccountFetch("250");
  const second = await app.request("/api/eb/accounts?session_id=sess-1");
  expect(second.status).toBe(200);
  const body = (await second.json()) as { items: Array<{ balances: Array<{ amount: string }> }> };
  expect(body.items[0].balances[0].amount).toBe("250");
});

test("the consent window, not an hour, is what bounds a connection", () => {
  // 180 dagen toestemming; de rij mag daar niet vóór verdwijnen.
  expect(SESSION_TTL_MS).toBeGreaterThan(CONSENT_DAYS * 24 * 60 * 60 * 1000);
});

test("refresh re-reads every live connection the caller has", async () => {
  await connect("sess-1", "ING");
  await connect("sess-2", "bunq");
  mockOneAccountFetch("100");
  mockOneAccountFetch("200");
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { refreshed: Array<{ aspsp: string }>; expired: string[] };
  expect(body.refreshed.map((r) => r.aspsp).sort()).toEqual(["ING", "bunq"]);
  expect(body.expired).toEqual([]);
});

test("an expired consent is NAMED, and never hides the bank that still works", async () => {
  await connect("sess-1", "ING", "2020-01-01T00:00:00.000Z"); // long dead
  await connect("sess-2", "bunq");
  mockOneAccountFetch("200");
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as {
    refreshed: Array<{ aspsp: string }>;
    expired: string[];
  };
  expect(body.expired).toEqual(["ING"]);
  expect(body.refreshed.map((r) => r.aspsp)).toEqual(["bunq"]);
});

test("one bank failing does not take the other down with it", async () => {
  await connect("sess-1", "ING");
  await connect("sess-2", "bunq");
  ebMock.mockRejectedValueOnce(new Error("bank is down"));
  mockOneAccountFetch("200");
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as {
    refreshed: Array<{ aspsp: string }>;
    failed: Array<{ aspsp: string }>;
  };
  expect(body.failed.map((f) => f.aspsp)).toEqual(["ING"]);
  expect(body.refreshed.map((r) => r.aspsp)).toEqual(["bunq"]);
});

test("refresh is scoped to the caller, and never touches another user's bank", async () => {
  await connect("sess-1", "ING");
  signedInAs = "someone-else";
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  expect(await res.json()).toEqual({ refreshed: [], expired: [], failed: [] });
  // Niet alleen een leeg antwoord: de bank is ook niet gebeld.
  expect(ebMock).not.toHaveBeenCalled();
  expect(sessions.has("sess-1")).toBe(true); // en niets van hem is opgeruimd
});

/* ── Wat de securityreview van 22 september blootlegde ───────────────────── */

test("reconnecting the same bank supersedes the old consent instead of stacking", async () => {
  await connect("sess-1", "ING");
  await connect("sess-2", "ING");
  // Eén levende rij per bank: zonder dit belt verversen de bank twee keer voor
  // hetzelfde antwoord, en drie keer na de derde herkoppeling.
  expect([...sessions.keys()]).toEqual(["sess-2"]);
});

test("refresh reads a bank once, and drops a duplicate row left from before supersession", async () => {
  /* Prod, 28 Nov 2026: two ING rows for one user, both from 16 Nov, stored
   * before the callback superseded on reconnect. The newer one refreshed; the
   * older one failed on every press, so the user saw an ING error while the
   * data arrived anyway. */
  await connect("sess-new", "ING");
  const live = sessions.get("sess-new")!;
  sessions.set("sess-old", {
    ...live,
    payload: { ...live.payload, accounts: [{ uid: "sess-old-acc" }] },
    createdAt: new Date(Date.now() - 12 * 86_400_000).toISOString(),
  });
  ebMock.mockResolvedValueOnce({}); // DELETE /sessions/sess-old at Enable Banking
  mockOneAccountFetch("100");
  ebMock.mockRejectedValueOnce(new EnableBankingApiError(400, "Enable Banking 400: session"));
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as {
    refreshed: Array<{ aspsp: string }>;
    failed: unknown[];
    expired: string[];
  };
  expect(body.refreshed.map((r) => r.aspsp)).toEqual(["ING"]);
  expect(body.failed).toEqual([]);
  expect(body.expired).toEqual([]);
  expect(ebMock).toHaveBeenCalledTimes(3); // end old session, then balances + transactions
  expect([...sessions.keys()]).toEqual(["sess-new"]);
});

test("supersededSessions keeps the newest row per bank, ignoring case, and never a nameless one", () => {
  const row = (id: string, aspsp: string, day: number) => ({
    sessionId: id,
    payload: { accounts: [], aspsp },
    createdAt: new Date(Date.UTC(2026, 10, day)).toISOString(),
  });
  const rows = [row("a", "ING", 16), row("b", " ing ", 28), row("c", "bunq", 1), row("d", "", 1)];
  expect(supersededSessions(rows).map((r) => r.sessionId)).toEqual(["a"]);
});

test("a second bank is not superseded by the first — only the same bank is", async () => {
  await connect("sess-1", "ING");
  await connect("sess-2", "bunq");
  expect([...sessions.keys()].sort()).toEqual(["sess-1", "sess-2"]);
});

test("a session stored before validUntil existed expires on its own age, not never", async () => {
  await connect("sess-1", "ING");
  const row = sessions.get("sess-1")!;
  // Zoals elke rij van vóór deze wijziging: geen validUntil, en oud.
  const { validUntil: _dropped, ...withoutExpiry } = row.payload;
  sessions.set("sess-1", {
    ...row,
    payload: withoutExpiry,
    createdAt: new Date(Date.now() - (CONSENT_DAYS + 1) * 86_400_000).toISOString(),
  });
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as { expired: string[] };
  expect(body.expired).toEqual(["ING"]);
  expect(ebMock).not.toHaveBeenCalled(); // en de bank is niet lastiggevallen
});

test("accounts refuses and prunes an expired legacy row that carries no validUntil", async () => {
  /* #418. Post-`expires_at` rows are bounded by it, but every row stored
   * before it has `expires_at IS NULL` AND no `validUntil`, and `/accounts`
   * used to skip the consent check entirely when `validUntil` was absent. Such
   * a row answered forever instead of saying "reconnect". */
  sessions.set("sess-legacy", {
    userId: "user-123",
    createdAt: new Date(Date.now() - (CONSENT_DAYS + 1) * 86_400_000).toISOString(),
    payload: { aspsp: "ING", accounts: [{ uid: "legacy-acc" }] },
  });
  const res = await app.request("/api/eb/accounts?session_id=sess-legacy");
  expect(res.status).toBe(404);
  expect(sessions.has("sess-legacy")).toBe(false);
  expect(ebMock).not.toHaveBeenCalled(); // en de bank is niet lastiggevallen
});

test("accounts still reads a live legacy row, and the read does not push its end date out", async () => {
  const createdAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
  sessions.set("sess-legacy", {
    userId: "user-123",
    createdAt,
    payload: { aspsp: "ING", accounts: [{ uid: "legacy-acc" }] },
  });
  mockOneAccountFetch("100");
  const res = await app.request("/api/eb/accounts?session_id=sess-legacy");
  expect(res.status).toBe(200);
  // De schrijfactie na de lezing laat created_at staan: dat is de dag van de
  // toestemming, niet de dag van de laatste lezing.
  expect(sessions.get("sess-legacy")!.createdAt).toBe(createdAt);

  // Zelfde rij, zelfde payload (met lastSyncedAt), maar de toestemming is nu
  // echt verlopen — de lezing hierboven heeft hem niet verlengd.
  sessions.set("sess-legacy", {
    ...sessions.get("sess-legacy")!,
    createdAt: new Date(Date.now() - (CONSENT_DAYS + 1) * 86_400_000).toISOString(),
  });
  ebMock.mockReset();
  const later = await app.request("/api/eb/accounts?session_id=sess-legacy");
  expect(later.status).toBe(404);
  expect(sessions.has("sess-legacy")).toBe(false);
  expect(ebMock).not.toHaveBeenCalled();
});

test("a bank that rejects our credentials is reported as expired, not as a failure", async () => {
  await connect("sess-1", "ING");
  const refused = Object.assign(new Error("Enable Banking 401: consent revoked"), { status: 401 });
  ebMock.mockRejectedValueOnce(refused);
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as { expired: string[]; failed: unknown[] };
  expect(body.expired).toEqual(["ING"]);
  expect(body.failed).toEqual([]);
});

test("a dead consent is pruned, so it is not retried on every refresh", async () => {
  await connect("sess-1", "ING", "2020-01-01T00:00:00.000Z");
  await app.request("/api/eb/refresh", { method: "POST" });
  expect(sessions.has("sess-1")).toBe(false);
});

test("the bank's own words never reach the browser", async () => {
  await connect("sess-1", "ING");
  // Twee echte gevallen: 400 bytes van de bank, en het pad naar onze sleutel.
  ebMock.mockRejectedValueOnce(
    new EnableBankingApiError(502, "Enable Banking 502: <html>upstream said a lot</html>"),
  );
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const text = await res.text();
  expect(text).not.toMatch(/upstream said a lot|<html>/);
  expect(text).not.toMatch(/\/Users\/|\.pem|BEGIN/);
  expect(JSON.parse(text).failed).toEqual([{ aspsp: "ING", reason: "bank-down" }]);
});

test("refresh is rate limited, because it spends the bank's quota on every press", async () => {
  const strict = new Hono();
  const own = fakeStore();
  registerEbRoutes(strict, {
    store: own.store,
    tenantId: async () => "user-123",
    refreshLimit: createRateLimiter(2, 60_000),
  });
  expect((await strict.request("/api/eb/refresh", { method: "POST" })).status).toBe(200);
  expect((await strict.request("/api/eb/refresh", { method: "POST" })).status).toBe(200);
  const third = await strict.request("/api/eb/refresh", { method: "POST" });
  expect(third.status).toBe(429);
  expect((await third.json()).code).toBe("eb-rate-limited");
  // En de standaardlimiet is een getal dat een mens niet raakt.
  expect(EB_REFRESH_PER_MINUTE).toBeGreaterThanOrEqual(3);
});

/* Consent length: the bank's own maximum, capped at 180 days, else 180. */
const DAY = 86_400_000;
async function authFor(aspsps: unknown[], name = "ING") {
  ebMock.mockResolvedValueOnce({ aspsps });
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  const before = Date.now();
  const res = await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, country: "NL" }),
  });
  expect(res.status).toBe(200);
  const sent = ebMock.mock.calls[1]![3] as {
    state: string;
    access: { valid_until: string };
  };
  return { sent, days: (Date.parse(sent.access.valid_until) - before) / DAY };
}

test("consentDaysFor caps at 180 days and falls back to 180", async () => {
  const { consentDaysFor } = await import("./eb-routes.js");
  expect(consentDaysFor({ maximum_consent_validity: 15_552_000 })).toBe(180);
  expect(consentDaysFor({ maximum_consent_validity: 31_536_000 })).toBe(180);
  expect(consentDaysFor({ maximum_consent_validity: 7_776_000 })).toBe(90);
  expect(consentDaysFor({ maximum_consent_validity: 0 })).toBe(CONSENT_DAYS);
  expect(consentDaysFor({})).toBe(CONSENT_DAYS);
  expect(consentDaysFor(undefined)).toBe(CONSENT_DAYS);
  expect(SESSION_TTL_MS).toBe(181 * DAY);
});

test("auth asks for the bank's stated maximum consent (180 days)", async () => {
  const { days } = await authFor([{ name: "ING", maximum_consent_validity: 15_552_000 }]);
  expect(days).toBeGreaterThan(179.9);
  expect(days).toBeLessThan(180.1);
});

test("auth asks for 180 days when the bank states no maximum", async () => {
  const { days } = await authFor([{ name: "ING" }]);
  expect(days).toBeGreaterThan(179.9);
  expect(days).toBeLessThan(180.1);
});

test("auth still connects, with 180 days, when the bank-list lookup fails", async () => {
  ebMock.mockRejectedValueOnce(new Error("aspsps down"));
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  const res = await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });
  expect(res.status).toBe(200);
  const sent = ebMock.mock.calls[1]![3] as { access: { valid_until: string } };
  expect((Date.parse(sent.access.valid_until) - Date.now()) / DAY).toBeLessThan(180.1);
});

test("the callback stores the validUntil the bank granted", async () => {
  const { sent } = await authFor([{ name: "ING", maximum_consent_validity: 15_552_000 }]);
  ebMock.mockResolvedValueOnce({
    session_id: "sess-180",
    accounts: [],
    aspsp: { name: "ING" },
    access: { valid_until: sent.access.valid_until },
  });
  const res = await app.request(`/api/eb/callback?code=c&state=${sent.state}`);
  expect(res.status).toBe(302);
  expect(sessions.get("sess-180")!.payload.validUntil).toBe(sent.access.valid_until);
});

test("the callback falls back to 180 days when the bank echoes no validity", async () => {
  const state = await issueState();
  ebMock.mockResolvedValueOnce({ session_id: "sess-180", accounts: [], aspsp: { name: "ING" } });
  await app.request(`/api/eb/callback?code=c&state=${state}`);
  const days = (Date.parse(sessions.get("sess-180")!.payload.validUntil!) - Date.now()) / DAY;
  expect(days).toBeGreaterThan(179.9);
  expect(days).toBeLessThan(180.1);
});

test("the callback ignores an echoed validUntil in the past or beyond 180 days", async () => {
  for (const [id, echoed] of [
    ["sess-past", new Date(Date.now() - DAY).toISOString()],
    ["sess-far", new Date(Date.now() + 400 * DAY).toISOString()],
  ] as const) {
    ebMock.mockClear();
    const state = await issueState();
    ebMock.mockResolvedValueOnce({
      session_id: id,
      accounts: [],
      aspsp: { name: "ING" },
      access: { valid_until: echoed },
    });
    await app.request(`/api/eb/callback?code=c&state=${state}`);
    const days = (Date.parse(sessions.get(id)!.payload.validUntil!) - Date.now()) / DAY;
    expect(days).toBeGreaterThan(179.9);
    expect(days).toBeLessThan(180.1);
  }
});

test("the bank-name match for the consent maximum ignores case and spaces", async () => {
  const { days } = await authFor([{ name: " ing ", maximum_consent_validity: 15_552_000 }]);
  expect(days).toBeGreaterThan(179.9);
});

/* ══════ #368: TYPED REASONS, WINDOW, DAILY BUDGET, STRUCTURED LOGS ══════════ */

test("refresh maps 429 + Retry-After to reason 'rate-limited' and logs structured status", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  await connect("sess-1", "ING");
  ebMock.mockRejectedValueOnce(
    new EnableBankingApiError(429, "Enable Banking 429: too many requests", 120_000),
  );

  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as {
    failed: Array<{ aspsp: string; reason: string; retryAfterSeconds?: number }>;
  };
  expect(body.failed).toEqual([{ aspsp: "ING", reason: "rate-limited", retryAfterSeconds: 120 }]);
  expect(spy).toHaveBeenCalledWith(
    "eb refresh failed",
    expect.objectContaining({
      aspsp: "ING",
      status: 429,
      reason: "rate-limited",
      retryAfterMs: 120_000,
    }),
  );
  spy.mockRestore();
});

test("refresh maps 5xx and timeouts to reason 'bank-down' and logs structured status", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  await connect("sess-1", "ING");
  await connect("sess-2", "bunq");
  ebMock.mockRejectedValueOnce(new EnableBankingApiError(503, "Enable Banking 503: maintenance"));
  ebMock.mockRejectedValueOnce(new EnableBankingTimeoutError(15_000, "/accounts/a1/balances"));

  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as { failed: Array<{ aspsp: string; reason: string }> };
  expect(body.failed).toEqual([
    { aspsp: "ING", reason: "bank-down" },
    { aspsp: "bunq", reason: "bank-down" },
  ]);
  expect(spy).toHaveBeenCalledWith(
    "eb refresh failed",
    expect.objectContaining({ aspsp: "ING", status: 503, reason: "bank-down" }),
  );
  expect(spy).toHaveBeenCalledWith(
    "eb refresh failed",
    expect.objectContaining({ aspsp: "bunq", status: null, reason: "bank-down" }),
  );
  spy.mockRestore();
});

test("refresh maps 4xx (non-401/403/429) and generic errors to reason 'unknown'", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  await connect("sess-1", "ING");
  await connect("sess-2", "bunq");
  ebMock.mockRejectedValueOnce(new EnableBankingApiError(400, "Enable Banking 400: bad param"));
  ebMock.mockRejectedValueOnce(new Error("socket hang up"));

  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as { failed: Array<{ aspsp: string; reason: string }> };
  expect(body.failed).toEqual([
    { aspsp: "ING", reason: "unknown", code: "HTTP_400" },
    { aspsp: "bunq", reason: "unknown" },
  ]);
  expect(spy).toHaveBeenCalledWith(
    "eb refresh failed",
    expect.objectContaining({ aspsp: "ING", status: 400, reason: "unknown" }),
  );
  expect(spy).toHaveBeenCalledWith(
    "eb refresh failed",
    expect.objectContaining({ aspsp: "bunq", status: null, reason: "unknown" }),
  );
  spy.mockRestore();
});

test("refresh keeps 403 expired-consent handling intact", async () => {
  await connect("sess-1", "ING");
  ebMock.mockRejectedValueOnce(new EnableBankingApiError(403, "Enable Banking 403: consent gone"));

  const res = await app.request("/api/eb/refresh", { method: "POST" });
  const body = (await res.json()) as { expired: string[]; failed: unknown[] };
  expect(body.expired).toEqual(["ING"]);
  expect(body.failed).toEqual([]);
  expect(sessions.has("sess-1")).toBe(false);
});

test("initial sync reads 365 days; subsequent refreshes read the shorter window (30-45 days)", async () => {
  expect(INITIAL_SYNC_DAYS).toBe(365);
  expect(REFRESH_SYNC_DAYS).toBeGreaterThanOrEqual(30);
  expect(REFRESH_SYNC_DAYS).toBeLessThanOrEqual(45);

  await connect("sess-1", "ING");
  mockOneAccountFetch("100");
  const initialRes = await app.request("/api/eb/accounts?session_id=sess-1");
  expect(initialRes.status).toBe(200);

  const expectedInitialDate = new Date(Date.now() - INITIAL_SYNC_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const initialTxCall = ebMock.mock.calls.find((call) => String(call[2]).includes("/transactions"));
  expect(String(initialTxCall?.[2])).toContain(`date_from=${expectedInitialDate}`);

  ebMock.mockClear();
  mockOneAccountFetch("125");
  const refreshRes = await app.request("/api/eb/refresh", { method: "POST" });
  expect(refreshRes.status).toBe(200);

  const expectedRefreshDate = new Date(Date.now() - REFRESH_SYNC_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const refreshTxCall = ebMock.mock.calls.find((call) => String(call[2]).includes("/transactions"));
  expect(String(refreshTxCall?.[2])).toContain(`date_from=${expectedRefreshDate}`);
});

test("refresh enforces the shared daily read budget and returns rate-limited without calling the bank", async () => {
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  await connect("sess-1", "ING");
  // No body is the open tab's timer: it leaves the morning read its place.
  for (let i = 0; i < TIMER_BANK_FETCH_CAP; i++) {
    mockOneAccountFetch(String(100 + i));
    const res = await app.request("/api/eb/refresh", { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { refreshed: unknown[]; failed: unknown[] };
    expect(body.refreshed).toHaveLength(1);
    expect(body.failed).toEqual([]);
  }

  ebMock.mockClear();
  const blocked = await app.request("/api/eb/refresh", { method: "POST" });
  expect(blocked.status).toBe(200);
  expect(await blocked.json()).toEqual({
    refreshed: [],
    expired: [],
    failed: [{ aspsp: "ING", reason: "rate-limited" }],
  });
  expect(ebMock).not.toHaveBeenCalled();
  expect(spy).toHaveBeenCalledWith(
    "eb refresh failed",
    expect.objectContaining({ aspsp: "ING", status: 429, reason: "rate-limited" }),
  );
  // A person at the screen whose IP is unknown reads in the background, up to the full cap.
  const byUser = () =>
    app.request("/api/eb/refresh", {
      method: "POST",
      body: JSON.stringify({ trigger: "user" }),
    });
  mockOneAccountFetch("104");
  expect(await (await byUser()).json()).toMatchObject({ failed: [] });
  expect(await (await byUser()).json()).toMatchObject({
    failed: [{ aspsp: "ING", reason: "rate-limited" }],
  });
  expect(DAILY_BANK_FETCH_CAP - TIMER_BANK_FETCH_CAP).toBe(1);
  spy.mockRestore();
});

test("callback atomically replaces old sessions for the same bank regardless of casing", async () => {
  const s1 = await issueState();
  ebMock.mockResolvedValueOnce({ session_id: "sess-old", accounts: [], aspsp: { name: "ING" } });
  await app.request(`/api/eb/callback?code=c1&state=${s1}`);
  expect(sessions.has("sess-old")).toBe(true);

  ebMock.mockClear();
  const s2 = await issueState();
  ebMock.mockResolvedValueOnce({ session_id: "sess-new", accounts: [], aspsp: { name: " ing " } });
  const res = await app.request(`/api/eb/callback?code=c2&state=${s2}`);
  expect(res.headers.get("location")).toBe("/?eb=sess-new");
  expect(sessions.has("sess-new")).toBe(true);
  expect(sessions.has("sess-old")).toBe(false);
});

test("accounts prunes expired or 401/403-rejected sessions and returns 404", async () => {
  sessions.set("sess-lapsed", {
    userId: "user-123",
    createdAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    payload: {
      aspsp: "ING",
      accounts: [{ uid: "a1" }],
      validUntil: new Date(Date.now() - 1000).toISOString(),
    },
  });
  const lapsedRes = await app.request("/api/eb/accounts?session_id=sess-lapsed");
  expect(lapsedRes.status).toBe(404);
  expect(sessions.has("sess-lapsed")).toBe(false);
  expect(ebMock).not.toHaveBeenCalled();

  sessions.set("sess-revoked", {
    userId: "user-123",
    createdAt: new Date().toISOString(),
    payload: {
      aspsp: "ING",
      accounts: [{ uid: "a1" }],
      validUntil: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
  ebMock.mockRejectedValueOnce(new EnableBankingApiError(401, "Enable Banking 401: revoked"));
  const revokedRes = await app.request("/api/eb/accounts?session_id=sess-revoked");
  expect(revokedRes.status).toBe(404);
  expect(sessions.has("sess-revoked")).toBe(false);
});

/* ══════ SESSIES BEEINDIGEN BIJ ENABLE BANKING ═══════════════════════════════
 * Facturering telt unieke rekeningen in actieve sessies, dus een sessie die we
 * laten vallen moet ook bij de bank dicht. Best effort. */

const deleteCalls = () => ebMock.mock.calls.filter((call) => call[1] === "DELETE");

test("reconnecting the same bank ends the old session at Enable Banking", async () => {
  await connect("sess-old", "ING");
  await connect("sess-new", "ING");
  expect(sessions.has("sess-old")).toBe(false);
  expect(sessions.has("sess-new")).toBe(true);
  // connect() resets the mock after each callback, so assert on a fresh run.
  ebMock.mockReset();
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  const state = await (async () => {
    const res = await app.request("/api/eb/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "ING", country: "NL" }),
    });
    expect(res.status).toBe(200);
    return (ebMock.mock.calls[1]![3] as { state: string }).state;
  })();
  ebMock.mockResolvedValueOnce({
    session_id: "sess-newer",
    accounts: [{ uid: "a" }],
    aspsp: { name: "ING" },
  });
  ebMock.mockResolvedValue({});
  const res = await app.request(`/api/eb/callback?code=c&state=${state}`);
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("eb=sess-newer");
  expect(deleteCalls().map((c) => c[2])).toEqual(["/sessions/sess-new"]);
});

test("a failing DELETE at Enable Banking does not break the reconnect", async () => {
  await connect("sess-old", "ING");
  ebMock.mockReset();
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });
  const state = (ebMock.mock.calls[1]![3] as { state: string }).state;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  ebMock.mockResolvedValueOnce({
    session_id: "sess-new",
    accounts: [{ uid: "a" }],
    aspsp: { name: "ING" },
  });
  ebMock.mockRejectedValueOnce(Object.assign(new Error("Enable Banking 404"), { status: 404 }));
  const res = await app.request(`/api/eb/callback?code=c&state=${state}`);
  expect(res.headers.get("location")).toContain("eb=sess-new");
  expect(sessions.has("sess-new")).toBe(true);
  expect(sessions.has("sess-old")).toBe(false);
  expect(warn).toHaveBeenCalledWith("eb session end failed", { status: 404 });
  warn.mockRestore();
});

test("refresh ends a superseded duplicate at Enable Banking but not a lapsed consent", async () => {
  await connect("sess-a", "ING");
  await connect("sess-b", "ING", new Date(Date.now() + 86_400_000).toISOString());
  // Put the older row back next to the newer one, as rows stored before the
  // callback kept one row per bank still are.
  sessions.set("sess-a", {
    userId: "user-123",
    payload: { accounts: [{ uid: "a" }], aspsp: "ING" },
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  });
  sessions.set("sess-lapsed", {
    userId: "user-123",
    payload: {
      accounts: [{ uid: "l" }],
      aspsp: "bunq",
      validUntil: new Date(Date.now() - 1000).toISOString(),
    },
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  });
  ebMock.mockImplementation(async (_cfg: unknown, method: string, path: string) =>
    method === "DELETE" ? {} : path.endsWith("/balances") ? { balances: [] } : { transactions: [] },
  );
  const res = await app.request("/api/eb/refresh", { method: "POST" });
  expect(res.status).toBe(200);
  expect(sessions.has("sess-a")).toBe(false);
  expect(sessions.has("sess-lapsed")).toBe(false);
  expect(deleteCalls().map((c) => c[2])).toEqual(["/sessions/sess-a"]);
});

test("a consent the bank already rejected is not ended again", async () => {
  await connect("sess-1", "ING");
  ebMock.mockRejectedValueOnce(Object.assign(new Error("Enable Banking 401"), { status: 401 }));
  const res = await app.request("/api/eb/accounts?session_id=sess-1");
  expect(res.status).toBe(404);
  expect(sessions.has("sess-1")).toBe(false);
  expect(deleteCalls()).toEqual([]);
});

test("endUserBankSessions ends each consent-live session and skips lapsed ones", async () => {
  await connect("sess-1", "ING");
  await connect("sess-2", "bunq");
  sessions.set("sess-3", {
    userId: "user-123",
    payload: {
      accounts: [],
      aspsp: "Rabobank",
      validUntil: new Date(Date.now() - 1000).toISOString(),
    },
    createdAt: new Date().toISOString(),
  });
  ebMock.mockResolvedValue({});
  await endUserBankSessions(store, "user-123", loadConfigMock());
  expect(
    deleteCalls()
      .map((c) => c[2])
      .sort(),
  ).toEqual(["/sessions/sess-1", "/sessions/sess-2"]);
});

test("endUserBankSessions never throws, even when Enable Banking and the store fail", async () => {
  await connect("sess-1", "ING");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  ebMock.mockRejectedValue(new Error("down"));
  await expect(endUserBankSessions(store, "user-123", loadConfigMock())).resolves.toBeUndefined();
  const failing = { listSessions: async () => Promise.reject(new Error("db")) };
  await expect(endUserBankSessions(failing, "user-123", loadConfigMock())).resolves.toBeUndefined();
  warn.mockRestore();
});

test("session ends use a short timeout so they cannot hold up the user", async () => {
  await connect("sess-old", "ING");
  ebMock.mockReset();
  ebMock.mockResolvedValueOnce({ aspsps: [] });
  ebMock.mockResolvedValueOnce({ url: "https://bank.example/authorize" });
  await app.request("/api/eb/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "ING", country: "NL" }),
  });
  const state = (ebMock.mock.calls[1]![3] as { state: string }).state;
  ebMock.mockResolvedValueOnce({
    session_id: "sess-new",
    accounts: [{ uid: "a" }],
    aspsp: { name: "ING" },
  });
  ebMock.mockResolvedValue({});
  await app.request(`/api/eb/callback?code=c&state=${state}`);
  const del = deleteCalls();
  expect(del).toHaveLength(1);
  expect(del[0]![5]).toEqual({ timeoutMs: 3000 });
});

/* ══════ PSU-HEADERS: EEN LEZING TERWIJL DE GEBRUIKER ER IS ═══════════════════ */

const BROWSER = {
  "x-real-ip": "203.0.113.7",
  "user-agent": "TestBrowser/9.9",
  "accept-language": "nl-NL,nl;q=0.9",
  referer: "https://app.example/rekeningen?token=geheim#x",
};
const PSU = {
  "Psu-Ip-Address": "203.0.113.7",
  "Psu-User-Agent": "TestBrowser/9.9",
  "Psu-Accept-language": "nl-NL,nl;q=0.9",
  "Psu-Referer": "https://app.example/rekeningen",
};

const refreshAs = (body?: string, headers: Record<string, string> = BROWSER) =>
  app.request("/api/eb/refresh", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body }),
  });
const online = () => refreshAs(JSON.stringify({ trigger: "user" }));
const psuOf = (call: unknown[]) => (call[5] as { psuHeaders?: object } | undefined)?.psuHeaders;
const reads = () => ebMock.mock.calls.filter((call) => String(call[2]).startsWith("/accounts/"));
const used = () => dailyReads.get("user-123")?.count ?? 0;

function bankRow(id: string, aspsp: string, uid: string) {
  sessions.set(id, {
    userId: "user-123",
    createdAt: new Date().toISOString(),
    payload: {
      aspsp,
      accounts: [{ uid }],
      validUntil: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
}
const missing = () =>
  new EnableBankingApiError(422, "Enable Banking 422", null, "PSU_HEADER_NOT_PROVIDED");
/** Banks answer everything, except online reads of the accounts in `strict`. */
function banksRequiring(...strict: string[]) {
  ebMock.mockImplementation(async (_c, _m, path: string, _b, _u, options) => {
    if (options?.psuHeaders && strict.some((uid) => path.includes(`/${uid}/`))) throw missing();
    return path.includes("/balances") ? { balances: [] } : { transactions: [] };
  });
}

test("the PSU headers come from the browser's request, never geo-location", () => {
  const built = psuHeadersFrom(
    new Headers({
      ...BROWSER,
      accept: "application/json",
      "accept-charset": "utf-8",
      "accept-encoding": "gzip",
      "x-vercel-ip-latitude": "52",
    }),
  );
  expect(built).toEqual({
    ...PSU,
    "Psu-Accept": "application/json",
    "Psu-Accept-Charset": "utf-8",
    "Psu-Accept-Encoding": "gzip",
  });
});

test.each([
  ["no IP", { "user-agent": "x" }],
  ["an IP that is none", { "x-real-ip": "unknown", "user-agent": "x" }],
  ["no user agent", { "x-real-ip": "203.0.113.7" }],
])("with %s the read is a background read", (_name, headers) => {
  expect(psuHeadersFrom(new Headers(headers as Record<string, string>))).toBeNull();
});

test("values with control characters are refused and long ones cut", () => {
  const bag = (values: Record<string, string>) => ({ get: (n: string) => values[n] ?? null });
  expect(psuHeadersFrom(bag({ "x-real-ip": "203.0.113.7", "user-agent": "a\r\nb" }))).toBeNull();
  const built = psuHeadersFrom(
    bag({
      "x-real-ip": "2001:db8::1",
      "user-agent": "u".repeat(5000),
      accept: "a\x00b",
      "accept-language": "nlé",
      referer: "not a url",
    }),
  )!;
  expect(Object.keys(built)).toEqual(["Psu-Ip-Address", "Psu-User-Agent"]);
  expect(built["Psu-User-Agent"]!.length).toBe(512);
});

test("a user refresh sends the headers on every call and leaves the daily budget alone", async () => {
  bankRow("s1", "ING", "a1");
  banksRequiring();
  for (let i = 0; i <= DAILY_BANK_FETCH_CAP; i++) {
    const res = await online();
    expect(((await res.json()) as { refreshed: unknown[] }).refreshed).toHaveLength(1);
  }
  expect(reads().length).toBeGreaterThan(0);
  for (const call of reads()) expect(psuOf(call)).toEqual(PSU);
  expect(used()).toBe(0);
});

test.each([
  ["a timer", JSON.stringify({ trigger: "timer" }), BROWSER],
  ["no body", undefined, BROWSER],
  ["a malformed body", "{nope", BROWSER],
  ["a null body", "null", BROWSER],
  ["an unknown trigger", JSON.stringify({ trigger: "x" }), BROWSER],
  ["a user without an IP", JSON.stringify({ trigger: "user" }), { "user-agent": "x" }],
])("%s is a background read: budget taken, no headers", async (_name, body, headers) => {
  bankRow("s1", "ING", "a1");
  banksRequiring();
  await refreshAs(body, headers as Record<string, string>);
  expect(reads().length).toBeGreaterThan(0);
  for (const call of reads()) expect(psuOf(call)).toBeUndefined();
  expect(used()).toBe(1);
});

test("a bank that misses a required header is read once more in the background, for one unit", async () => {
  bankRow("s1", "ING", "a1");
  bankRow("s2", "Rabo", "a2");
  bankRow("s3", "ASN", "a3");
  banksRequiring("a2", "a3");
  const body = (await (await online()).json()) as { refreshed: unknown[]; failed: unknown[] };
  expect(body.refreshed).toHaveLength(3);
  expect(body.failed).toEqual([]);
  expect(used()).toBe(1);
  expect(reads().filter((c) => String(c[2]).includes("/a1/") && !psuOf(c))).toHaveLength(0);
});

test("without budget left the fallback bank is rate-limited and the other one still refreshes", async () => {
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  bankRow("s1", "ING", "a1");
  bankRow("s2", "Rabo", "a2");
  banksRequiring("a2");
  dailyReads.set("user-123", { day: amsterdamDay(new Date()), count: DAILY_BANK_FETCH_CAP });
  const body = (await (await online()).json()) as {
    refreshed: Array<{ aspsp: string }>;
    failed: unknown[];
  };
  expect(body.refreshed.map((r) => r.aspsp)).toEqual(["ING"]);
  expect(body.failed).toEqual([{ aspsp: "Rabo", reason: "rate-limited" }]);
  expect(reads().filter((c) => String(c[2]).includes("/a2/") && !psuOf(c))).toHaveLength(0);
  expect(sessions.has("s2")).toBe(true);
  spy.mockRestore();
});

test("another 422 does not fall back", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  bankRow("s1", "ING", "a1");
  ebMock.mockRejectedValue(
    new EnableBankingApiError(422, "Enable Banking 422", null, "WRONG_REQUEST_PARAMETERS"),
  );
  const body = (await (await online()).json()) as { failed: unknown[] };
  expect(body.failed).toEqual([
    { aspsp: "ING", reason: "unknown", code: "WRONG_REQUEST_PARAMETERS" },
  ]);
  expect(reads()).toHaveLength(1);
  expect(used()).toBe(0);
  spy.mockRestore();
});

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
/* The first sync asks for a year. Later than about an hour after connecting ING refuses that, and
 * without a first success every refresh asked for the same year again. */
test("a refused year is read again over 89 days, and then the sync window is short", async () => {
  bankRow("s1", "ING", "a1");
  const paths: string[] = [];
  ebMock.mockImplementation(async (_c, _m, path: string) => {
    if (path.includes("/balances")) return { balances: [] };
    paths.push(path);
    if (!path.includes(`date_from=${daysAgo(89)}`))
      throw new EnableBankingApiError(422, "x", null, "WRONG_TRANSACTIONS_PERIOD");
    return path.includes("continuation_key")
      ? { transactions: [{ n: 2 }] }
      : { transactions: [{ n: 1 }], continuation_key: "k" };
  });
  const body = (await (await online()).json()) as {
    refreshed: Array<{ items: Array<{ transactions: unknown[] }> }>;
    failed: unknown[];
  };
  expect(body.failed).toEqual([]);
  expect(body.refreshed[0]!.items[0]!.transactions).toEqual([{ n: 1 }, { n: 2 }]);
  expect(paths).toHaveLength(3);
  expect(paths[2]).toMatch(new RegExp(`date_from=${daysAgo(89)}&continuation_key=k$`));
  expect(sessions.get("s1")!.payload.lastSyncedAt).toBeTruthy();
});

test("a period that is always refused is a failure, not a loop", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  bankRow("s1", "ING", "a1");
  ebMock.mockRejectedValue(new EnableBankingApiError(422, "x", null, "WRONG_TRANSACTIONS_PERIOD"));
  ebMock.mockResolvedValueOnce({ balances: [] });
  const body = (await (await online()).json()) as { failed: unknown[] };
  expect(body.failed).toEqual([
    { aspsp: "ING", reason: "unknown", code: "WRONG_TRANSACTIONS_PERIOD" },
  ]);
  expect(reads()).toHaveLength(4);
  expect(String(reads().at(-1)![2])).toContain("strategy=longest");
  spy.mockRestore();
});

test("a header value the bank does not accept also falls back to a background read", async () => {
  bankRow("s1", "ING", "a1");
  ebMock.mockImplementation(async (_c, _m, path: string, _b, _u, options) => {
    if (options?.psuHeaders)
      throw new EnableBankingApiError(422, "Enable Banking 422", null, "PSU_HEADER_INVALID");
    return path.includes("/balances") ? { balances: [] } : { transactions: [] };
  });
  const body = (await (await online()).json()) as { refreshed: unknown[] };
  expect(body.refreshed).toHaveLength(1);
  expect(used()).toBe(1);
});

test.each(["CLOSED_SESSION", "EXPIRED_SESSION", "REVOKED_SESSION", "SESSION_DOES_NOT_EXIST"])(
  "%s means reconnect, whatever the HTTP status",
  async (code) => {
    bankRow("s1", "ING", "a1");
    ebMock.mockRejectedValue(new EnableBankingApiError(422, "Enable Banking 422", null, code));
    const body = (await (await online()).json()) as { expired: string[]; failed: unknown[] };
    expect(body).toMatchObject({ expired: ["ING"], failed: [] });
    expect(sessions.has("s1")).toBe(false);
  },
);

test("a consent rejection during an online read still removes the session", async () => {
  bankRow("s1", "ING", "a1");
  ebMock.mockRejectedValue(new EnableBankingApiError(401, "Enable Banking 401"));
  const body = (await (await online()).json()) as { expired: string[] };
  expect(body.expired).toEqual(["ING"]);
  expect(sessions.has("s1")).toBe(false);
});

test("no PSU value reaches the console or the response", async () => {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  bankRow("s1", "ING", "a1");
  bankRow("s2", "Rabo", "a2");
  ebMock.mockImplementation(async (_c, _m, path: string) => {
    if (path.includes("/a1/")) throw missing();
    throw new EnableBankingApiError(500, "Enable Banking 500");
  });
  const text = await (await online()).text();
  const output = JSON.stringify(spies.flatMap((s) => s.mock.calls)) + text;
  for (const value of Object.values(PSU)) expect(output).not.toContain(value);
  for (const s of spies) s.mockRestore();
});

test("the first read after connecting is an online read", async () => {
  bankRow("s1", "ING", "a1");
  banksRequiring();
  const res = await app.request("/api/eb/accounts?session_id=s1", { headers: BROWSER });
  expect(res.status).toBe(200);
  expect(reads().length).toBeGreaterThan(0);
  for (const call of reads()) expect(psuOf(call)).toEqual(PSU);
});

test("connecting a bank that misses a header still reads it, without taking budget", async () => {
  bankRow("s1", "ING", "a1");
  banksRequiring("a1");
  const res = await app.request("/api/eb/accounts?session_id=s1", { headers: BROWSER });
  expect(res.status).toBe(200);
  expect(used()).toBe(0);
});

const takenBefore = (count: number) =>
  dailyReads.set("user-123", { day: amsterdamDay(new Date()), count });

test.each([
  ["before the morning run", async () => true, 3],
  ["when that cannot be told", () => Promise.reject(new Error("db")), 3],
  ["after the morning run", async () => false, 4],
])("%s a user's fallback read takes up to its cap", async (_name, pending, cap) => {
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  bankRow("s1", "ING", "a1");
  banksRequiring("a1");
  morningPending = pending;
  takenBefore(cap - 1);
  await online();
  expect(used()).toBe(cap);
  const refused = (await (await online()).json()) as { failed: unknown[] };
  expect(refused.failed).toEqual([{ aspsp: "ING", reason: "rate-limited" }]);
  expect(used()).toBe(cap);
  spy.mockRestore();
});

test("the timer stops at 3, also after the morning run", async () => {
  const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
  bankRow("s1", "ING", "a1");
  banksRequiring();
  takenBefore(TIMER_BANK_FETCH_CAP);
  await refreshAs(JSON.stringify({ trigger: "timer" }));
  expect(used()).toBe(TIMER_BANK_FETCH_CAP);
  expect(reads()).toHaveLength(0);
  spy.mockRestore();
});

test("a morning read is pending only for a user with the agent on, until today is claimed", async () => {
  const pending = (enabled: boolean, lastSentDate: string | null) =>
    morningReadPending(
      {
        getSettings: async () => ({ enabled }) as never,
        getState: async () => ({ lastSentDate }) as never,
      },
      "2027-01-02",
    );
  expect(await pending(true, null)).toBe(true);
  expect(await pending(true, "2027-01-01")).toBe(true);
  expect(await pending(true, "2027-01-02")).toBe(false);
  expect(await pending(false, null)).toBe(false);
});
