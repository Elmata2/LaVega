import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { amsterdamDay } from "@lavega/core";
import {
  createRateLimiter,
  clientIp,
  rateLimitKey,
  type HeaderBag,
  type RateLimiter,
} from "./agent/rateLimit.js";
import type { Hono } from "hono";
import { loadConfig, type EbConfig } from "./config.js";
import {
  createAgentRepository,
  createEbFlowRepository,
  type AgentRepository,
} from "@lavega/database";
import { runtimeDatabase } from "@lavega/database";
import { investingTenantId } from "./auth.js";
import {
  eb,
  EnableBankingApiError,
  EnableBankingTimeoutError,
  type EbClientConfig,
} from "./eb-client.js";

/* Enable Banking AIS flow. The server holds the app credential (JWT signing)
 * and does the OAuth exchange; it never persists the user's financial data.
 * The RAW bank JSON is relayed to the client, which maps it (@lavega/adapters'
 * enableBankingMap) and stores it in the browser's encrypted vault.
 *
 * Flow: GET /aspsps (bank list) -> POST /auth (start, returns bank URL) ->
 * [user authorises at the bank] -> GET /callback?code&state (exchange for a
 * session, redirect to the SPA with ?eb=<sessionId>) -> GET /accounts?session_id
 * (fetch balances+transactions per account, return raw). */

export type EbSession = {
  accounts: Array<Record<string, unknown>>;
  aspsp: string;
  /** RFC3339, as sent to the bank in `access.valid_until`. The consent dies on
   *  this date whatever our own row says, so it travels with the session and
   *  the refresh path checks it rather than discovering a 401 from the bank. */
  validUntil?: string;
  /** RFC3339 timestamp of the last completed sync. Absent until the initial
   *  365-day sync succeeds; subsequent refreshes read a shorter window. */
  lastSyncedAt?: string;
};
export type PendingAuth = { userId: string; name: string; country: string };

export type EbRefreshFailureReason = "rate-limited" | "bank-down" | "unknown";

export type EbRefreshFailure = {
  aspsp: string;
  reason: EbRefreshFailureReason;
  retryAfterSeconds?: number;
  /** Enable Banking's own error code, such as ASPSP_ERROR, or the HTTP status. Never the
   *  bank's text. */
  code?: string;
};

/** Initial sync window (days) on first read after connecting a bank. */
export const INITIAL_SYNC_DAYS = 365;
/** Incremental sync window (days) on subsequent refreshes after the first sync. */
export const REFRESH_SYNC_DAYS = 35;
/** Shared daily budget of BACKGROUND bank reads per user across web, cron, and WhatsApp.
 *  A read with PSU headers (the user is online) does not take from it. */
export const DAILY_BANK_FETCH_CAP = 4;
/** The open tab's timer reads only while the count is below this: it leaves the morning read. */
export const TIMER_BANK_FETCH_CAP = 3;

/**
 * Where the flow's two intermediate states live.
 *
 * They used to be module-scope `Map`s, which worked on Railway — one container,
 * one process — and cannot work on Vercel. `/api/eb/auth` may write the state in
 * one function instance while the bank's redirect to `/api/eb/callback` lands on
 * another, where the Map is empty. Every real bank connection would fail, and the
 * `state` check added for M1 would fail it reliably rather than silently.
 */
export type EbFlowStore = {
  startAuth(state: string, pending: PendingAuth): Promise<void>;
  consumeAuth(state: string, ttlMs: number): Promise<PendingAuth | null>;
  sweepAuth(ttlMs: number): Promise<void>;
  sweepSessions(userId: string, ttlMs: number): Promise<number>;
  putSession(userId: string, sessionId: string, payload: EbSession): Promise<void>;
  replaceSession?(
    userId: string,
    sessionId: string,
    payload: EbSession,
    aspsp: string,
    ttlMs: number,
  ): Promise<number>;
  listSessions(
    userId: string,
    ttlMs: number,
  ): Promise<Array<{ sessionId: string; payload: EbSession; createdAt: string }>>;
  getSession(
    userId: string,
    sessionId: string,
    ttlMs: number,
  ): Promise<{ payload: EbSession; createdAt: string } | null>;
  deleteSession(userId: string, sessionId: string): Promise<void>;
  takeFetchBudget(userId: string, today: string, max: number): Promise<boolean>;
};

export const PENDING_TTL_MS = 15 * 60 * 1000;

/** How long a connection stays usable here.
 *
 *  WAS ONE HOUR, AND THAT WAS THE WHOLE "MY BALANCE NEVER UPDATES" BUG. The
 *  consent we ask the bank for lasts up to 180 days (`validUntil(consentDays)` below), but the
 *  row holding the session was swept after an hour and — worse — deleted
 *  outright the moment the first fetch succeeded. So there was never anything
 *  to refresh WITH: the balance a user saw was frozen at the minute they
 *  connected, and the only way forward was to reconnect the bank by hand.
 *
 *  A day longer than the consent, so the row outlives the thing it describes
 *  and the screen can say "this consent expired, reconnect" instead of the row
 *  vanishing and the app saying nothing at all. */
export const MAX_CONSENT_DAYS = 180;
export const SESSION_TTL_MS = (MAX_CONSENT_DAYS + 1) * 86_400_000;
/** Consent length when the bank states no maximum: the legal ceiling. */
export const CONSENT_DAYS = 180;

/** Consent length to ask for: the bank's own `maximum_consent_validity`
 *  (seconds, from GET /aspsps) capped at 180 days, else CONSENT_DAYS. */
export function consentDaysFor(aspsp: { maximum_consent_validity?: number } | undefined): number {
  const seconds = aspsp?.maximum_consent_validity;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return CONSENT_DAYS;
  const days = Math.floor(seconds / 86_400);
  return days > 0 ? Math.min(days, MAX_CONSENT_DAYS) : CONSENT_DAYS;
}

/* Verversen kost quotum bij Enable Banking en tijd van de functie: per sessie
 * één saldo-aanroep en tot twintig transactiepagina's PER REKENING. De
 * agent-routes worden al zo begrensd, en dit is dezelfde soort knop — één die
 * iemand kan blijven indrukken. Zes per minuut per beller is ruim voor een
 * mens en krap voor een lus.
 *
 * Injecteerbaar, zoals de agent-routes hun model injecteren: een limiet op
 * moduleniveau is één emmer voor de hele testsuite, en dan bepaalt de VOLGORDE
 * van de tests of de laatste er nog in past. */
export const EB_REFRESH_PER_MINUTE = 6;

const PSU_VALUE_MAX = 512;
/** Printable ASCII only: no control characters, and nothing `fetch` would refuse. */
const PSU_VALUE = /^[\x20-\x7e]+$/;

function psuValue(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return PSU_VALUE.test(trimmed) ? trimmed.slice(0, PSU_VALUE_MAX) : null;
}

/** The referring page without its query and fragment, which can carry ids. */
function refererPage(value: string | null | undefined): string | null {
  try {
    const url = new URL(value ?? "");
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

/** The PSU headers for a read the user triggered, from their own request. Null without a
 *  valid IP or a user agent: the read is then a background read. Never geo-location. */
export function psuHeadersFrom(headers: HeaderBag): Record<string, string> | null {
  const ip = clientIp(headers);
  const userAgent = psuValue(headers.get("user-agent"));
  if (isIP(ip) === 0 || !userAgent) return null;
  const psu: Record<string, string> = { "Psu-Ip-Address": ip, "Psu-User-Agent": userAgent };
  for (const [name, value] of [
    ["Psu-Referer", refererPage(headers.get("referer"))],
    ["Psu-Accept", headers.get("accept")],
    ["Psu-Accept-Charset", headers.get("accept-charset")],
    ["Psu-Accept-Encoding", headers.get("accept-encoding")],
    ["Psu-Accept-language", headers.get("accept-language")],
  ] as const) {
    const clean = psuValue(value);
    if (clean) psu[name] = clean;
  }
  return psu;
}

/** The bank requires a PSU header we did not have (Enable Banking wants all or none), or does
 *  not accept a value. Without the headers the read can still work as a background read. */
function isPsuHeaderRefused(e: unknown): boolean {
  return (
    e instanceof EnableBankingApiError &&
    (e.code === "PSU_HEADER_NOT_PROVIDED" || e.code === "PSU_HEADER_INVALID")
  );
}

function clientConfig(cfg: EbConfig): EbClientConfig {
  return {
    applicationId: cfg.applicationId,
    privateKey: cfg.privateKey,
    privateKeyFile: cfg.privateKeyFile,
  };
}

/** The echoed `valid_until`, only if it lies in [now, now + 180 d]; else CONSENT_DAYS. */
function grantedValidUntil(echoed: string | undefined): string {
  const ms = Date.parse(echoed ?? "");
  const now = Date.now();
  if (Number.isNaN(ms) || ms < now || ms > now + MAX_CONSENT_DAYS * 86_400_000)
    return validUntil(CONSENT_DAYS);
  return new Date(ms).toISOString();
}

/** RFC3339 timestamp `days` from now — for the consent's `valid_until`. */
function validUntil(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}
function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * A bank-flow failure as the caller may see it.
 *
 * `errMsg` used to be returned straight to the browser, and the private-key
 * errors it can carry name an ABSOLUTE PATH (`Enable Banking: private key not
 * found at /…/key.pem`) — a filesystem layout disclosure to anyone who can
 * trigger an EB call (security review 2026-10-17, A5). The detail is logged
 * here, where the operator can read it; the caller gets one fixed sentence.
 */
export function classifyEbFailure(e: unknown): {
  reason: EbRefreshFailureReason;
  status: number | null;
  retryAfterMs: number | null;
} {
  if (
    e instanceof EnableBankingTimeoutError ||
    (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
  ) {
    return { reason: "bank-down", status: null, retryAfterMs: null };
  }
  const rawStatus =
    e instanceof EnableBankingApiError ? e.status : (e as { status?: unknown } | null)?.status;
  const status = typeof rawStatus === "number" && Number.isFinite(rawStatus) ? rawStatus : null;
  const rawRetryAfter =
    e instanceof EnableBankingApiError
      ? e.retryAfterMs
      : (e as { retryAfterMs?: unknown } | null)?.retryAfterMs;
  const retryAfterMs =
    typeof rawRetryAfter === "number" && Number.isFinite(rawRetryAfter) && rawRetryAfter >= 0
      ? rawRetryAfter
      : null;

  if (status === 429) {
    return { reason: "rate-limited", status, retryAfterMs };
  }
  if (status !== null && status >= 500 && status < 600) {
    return { reason: "bank-down", status, retryAfterMs };
  }
  return { reason: "unknown", status, retryAfterMs: null };
}

export function syncWindowDays(session: EbSession): number {
  return session.lastSyncedAt ? REFRESH_SYNC_DAYS : INITIAL_SYNC_DAYS;
}

function ebFailure(context: string, e: unknown): string {
  const { status, reason } = classifyEbFailure(e);
  console.error(`eb/${context}: ${errMsg(e)}`, { context, status, reason });
  return "Enable Banking gaf een fout. Probeer het later opnieuw.";
}

export type EbRouteDependencies = {
  /** Defaults to EB_REFRESH_PER_MINUTE per caller per minute. */
  refreshLimit?: RateLimiter;
  store: EbFlowStore;
  /** Whether the morning run of `today` still needs its read; absent: no. */
  morningReadPending?: (userId: string, today: string) => Promise<boolean>;
  /** The signed-in user, or null. Never read from the request's own body. */
  tenantId: (request: Request) => Promise<string | null>;
};

/** LaVega serves consumers in the Netherlands only (Enable Banking agreement,
 *  Annex 3). Missing means NL; anything else is refused. The value is also
 *  interpolated into the Enable Banking URL, so nothing but the literal "NL"
 *  may pass. */
function countryCode(raw: string | undefined): string | null {
  const country = (raw || "NL").toUpperCase();
  return country === "NL" ? country : null;
}

/** Personal accounts only. The client no longer sends a type; a stale client
 *  that still sends one is ignored, not obeyed. */
const PSU_TYPE = "personal";

/** How long an Enable Banking session-end may take. It is housekeeping: it must
 *  never hold up a user, a redirect or an erasure. */
export const END_SESSION_TIMEOUT_MS = 3000;

/** End sessions at Enable Banking (`DELETE /sessions/{id}`), in parallel, each
 *  with a short timeout. Billing counts unique accounts in active sessions, so
 *  a session we stop using must not stay open there. Best effort: a failure
 *  (404 for an already gone session, a timeout, a bank outage) never throws.
 *  Only the status is logged, no ids. Awaited on purpose: detached work can be
 *  frozen with the instance on a serverless host (see agent/budget.ts), and the
 *  timeout already bounds the wait. */
export async function endBankSessions(
  cfg: EbConfig,
  sessionIds: readonly string[],
  client: typeof eb = eb,
): Promise<void> {
  if (!cfg.configured || sessionIds.length === 0) return;
  await Promise.allSettled(
    sessionIds
      .filter((id) => id)
      .map(async (id) => {
        try {
          await client(
            clientConfig(cfg),
            "DELETE",
            `/sessions/${encodeURIComponent(id)}`,
            undefined,
            undefined,
            { timeoutMs: END_SESSION_TIMEOUT_MS },
          );
        } catch (e) {
          const status = (e as { status?: unknown } | null)?.status;
          console.warn("eb session end failed", {
            status: typeof status === "number" ? status : null,
          });
        }
      }),
  );
}

export async function endBankSession(
  cfg: EbConfig,
  sessionId: string,
  client: typeof eb = eb,
): Promise<void> {
  await endBankSessions(cfg, [sessionId], client);
}

/** Ids of one user's consent-live sessions: the ones still open at Enable
 *  Banking. Sessions past their consent end are gone at the bank. Never
 *  throws; a failed listing gives []. Call this BEFORE deleting the rows. */
export async function liveBankSessionIds(
  store: Pick<EbFlowStore, "listSessions">,
  userId: string,
): Promise<string[]> {
  try {
    const now = Date.now();
    return (await store.listSessions(userId, SESSION_TTL_MS))
      .filter((entry) => consentLive(entry.payload, entry.createdAt, now))
      .map((entry) => entry.sessionId);
  } catch (e) {
    console.warn("eb session list skipped", e instanceof Error ? e.name : "error");
    return [];
  }
}

/** List, then end, every consent-live session of one user. Never throws. */
export async function endUserBankSessions(
  store: Pick<EbFlowStore, "listSessions">,
  userId: string,
  cfg: EbConfig = loadConfig(),
): Promise<void> {
  if (!cfg.configured) return;
  await endBankSessions(cfg, await liveBankSessionIds(store, userId));
}

export function registerEbRoutes(app: Hono, dependencies: EbRouteDependencies): void {
  const { store, tenantId } = dependencies;
  const refreshLimit =
    dependencies.refreshLimit ?? createRateLimiter(EB_REFRESH_PER_MINUTE, 60_000);
  // Bank list for the picker (defaults to NL). Public-ish metadata only.
  app.get("/api/eb/aspsps", async (c) => {
    const cfg = loadConfig();
    if (!cfg.configured)
      return c.json({ error: "Enable Banking is nog niet geconfigureerd op de server." }, 503);
    const country = countryCode(c.req.query("country"));
    if (!country) return c.json({ error: "Ongeldige landcode." }, 400);
    try {
      const data = (await eb(
        clientConfig(cfg),
        "GET",
        `/aspsps?country=${country}&psu_type=${PSU_TYPE}`,
      )) as {
        aspsps?: Array<{ name?: string; country?: string; logo?: string }>;
      };
      const aspsps = (data.aspsps ?? []).map((a) => ({
        name: a.name,
        country: a.country,
        logo: a.logo,
      }));
      return c.json({ aspsps });
    } catch (e) {
      return c.json({ error: ebFailure("aspsps", e) }, 502);
    }
  });

  // Start authorisation: returns the bank's authorization URL for the client to
  // redirect the browser to.
  app.post("/api/eb/auth", async (c) => {
    const cfg = loadConfig();
    if (!cfg.configured)
      return c.json({ error: "Enable Banking is nog niet geconfigureerd op de server." }, 503);
    const userId = await tenantId(c.req.raw);
    if (!userId) return c.json({ error: "Log in om een bank te koppelen." }, 401);
    // Housekeeping, not a prerequisite: a failed sweep must not stop the user
    // from connecting a bank. eb_sessions is RLS-scoped per user, so there is
    // no table-wide sweep for it — it is swept for this user here, on the one
    // request that already runs as them. SESSION_TTL_MS is the window
    // getSession already treats a session as gone by.
    await Promise.all([
      store.sweepAuth(PENDING_TTL_MS),
      store.sweepSessions(userId, SESSION_TTL_MS),
    ]).catch((error: unknown) => {
      console.warn("eb sweep skipped", error instanceof Error ? error.message : String(error));
    });
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      country?: string;
    };
    const name = body.name;
    const country = countryCode(body.country);
    if (!name) return c.json({ error: "Kies een bank (name ontbreekt)." }, 400);
    if (!country) return c.json({ error: "Ongeldige landcode." }, 400);
    const state = randomUUID();
    /* The bank's stated maximum, looked up by name. A failed lookup must not
     * stop a connection: it falls back to the conservative default. */
    let consentDays = CONSENT_DAYS;
    try {
      const list = (await eb(
        clientConfig(cfg),
        "GET",
        `/aspsps?country=${country}&psu_type=${PSU_TYPE}`,
      )) as { aspsps?: Array<{ name?: string; maximum_consent_validity?: number }> };
      consentDays = consentDaysFor(
        list.aspsps?.find((a) => a.name?.trim().toLowerCase() === name.trim().toLowerCase()),
      );
    } catch {
      consentDays = CONSENT_DAYS;
    }
    try {
      const data = (await eb(clientConfig(cfg), "POST", "/auth", {
        access: { valid_until: validUntil(consentDays) },
        aspsp: { name, country },
        state,
        redirect_url: cfg.redirectUrl,
        psu_type: PSU_TYPE,
      })) as { url?: string };
      if (!data.url)
        return c.json({ error: "Geen autorisatie-URL ontvangen van Enable Banking." }, 502);
      await store.startAuth(state, { userId, name, country });
      return c.json({ url: data.url });
    } catch (e) {
      return c.json({ error: ebFailure("auth", e) }, 502);
    }
  });

  // Bank redirects the browser here after authorisation. Exchange code -> session,
  // stash the accounts, then bounce to the SPA with the session id.
  app.get("/api/eb/callback", async (c) => {
    const cfg = loadConfig();
    const error = c.req.query("error");
    if (error)
      return c.redirect(
        `/?eb_error=${encodeURIComponent(c.req.query("error_description") || error)}`,
      );
    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!code)
      return c.redirect(`/?eb_error=${encodeURIComponent("Geen autorisatiecode ontvangen.")}`);

    /* The `state` has to be one THIS server issued, or the whole point of
     * having one is lost. It used to be created in /auth, deleted here, and
     * never read — so the callback accepted any code from anyone. An attacker
     * could start his own authorisation, take his `code`, and send the owner to
     * /api/eb/callback?code=<his>; the server would exchange it and the app
     * would pull HIS bank data into the owner's vault.
     *
     * Consumed on use, so a replayed callback is refused too. */
    /* Consumed as it is read, so a replayed callback finds nothing rather than
     * getting a second exchange. The row also names the user who started the
     * flow — which is how this route knows whose bank this is without relying
     * on a session cookie surviving a redirect from the bank's own domain. */
    const authorised = state ? await store.consumeAuth(state, PENDING_TTL_MS) : null;
    if (!authorised) {
      return c.redirect(
        `/?eb_error=${encodeURIComponent("Onbekende of verlopen autorisatie — koppel de bank opnieuw.")}`,
      );
    }
    try {
      const data = (await eb(clientConfig(cfg), "POST", "/sessions", { code })) as {
        session_id?: string;
        accounts?: Array<Record<string, unknown>>;
        aspsp?: { name?: string };
        access?: { valid_until?: string };
      };
      if (!data.session_id)
        return c.redirect(`/?eb_error=${encodeURIComponent("Geen sessie ontvangen.")}`);
      const aspspName = data.aspsp?.name ?? "";
      const sessionPayload: EbSession = {
        accounts: data.accounts ?? [],
        aspsp: aspspName,
        validUntil: grantedValidUntil(data.access?.valid_until),
      };
      /* Same bank, older row: the new consent replaces it. The old session is
       * still open at Enable Banking, so it is ended there once ours is stored. */
      const normalizedBank = aspspName.trim().toLowerCase();
      const replacedIds: string[] = [];
      if (normalizedBank) {
        try {
          for (const old of await store.listSessions(authorised.userId, SESSION_TTL_MS)) {
            if (
              old.sessionId !== data.session_id &&
              old.payload.aspsp.trim().toLowerCase() === normalizedBank
            ) {
              replacedIds.push(old.sessionId);
            }
          }
        } catch {
          // Housekeeping only; the new session is stored below regardless.
        }
      }
      if (store.replaceSession) {
        await store.replaceSession(
          authorised.userId,
          data.session_id,
          sessionPayload,
          aspspName,
          SESSION_TTL_MS,
        );
      } else {
        await store.putSession(authorised.userId, data.session_id, sessionPayload);
        const normalized = aspspName.trim().toLowerCase();
        if (normalized) {
          for (const old of await store.listSessions(authorised.userId, SESSION_TTL_MS)) {
            if (
              old.sessionId !== data.session_id &&
              old.payload.aspsp.trim().toLowerCase() === normalized
            ) {
              await store.deleteSession(authorised.userId, old.sessionId);
            }
          }
        }
      }
      await endBankSessions(cfg, replacedIds);
      return c.redirect(`/?eb=${encodeURIComponent(data.session_id)}`);
    } catch (e) {
      return c.redirect(`/?eb_error=${encodeURIComponent(ebFailure("callback", e))}`);
    }
  });

  // Fetch balances + transactions for the session's accounts and relay the RAW
  // bank JSON to the client (which maps + stores it locally).
  app.get("/api/eb/accounts", async (c) => {
    const cfg = loadConfig();
    if (!cfg.configured)
      return c.json({ error: "Enable Banking is nog niet geconfigureerd op de server." }, 503);
    const userId = await tenantId(c.req.raw);
    if (!userId) return c.json({ error: "Log in om je rekeningen op te halen." }, 401);
    const sessionId = c.req.query("session_id") || "";
    /* Scoped to the caller. The id still travels in the URL (review finding M2),
     * but it is no longer a bearer token: the row belongs to a user, and RLS
     * means someone else's session id finds nothing here. */
    const session = await store.getSession(userId, sessionId, SESSION_TTL_MS);
    if (!session)
      return c.json({ error: "Sessie onbekend of verlopen — koppel de bank opnieuw." }, 404);
    /* THE SAME CONSENT CHECK THE REFRESH PATH MAKES, and it used to be a
     * weaker one here: `if (session.validUntil && !consentLive(...))` skipped
     * the check entirely for every row stored before `validUntil` existed.
     * Those rows then stayed readable until the row's own TTL ran out, so a
     * consent that had really lapsed kept answering — and kept being written
     * on — instead of telling the user to reconnect. `consentExpiresAt` takes
     * the stated `validUntil` when there is one and falls back to the row's
     * `created_at` + CONSENT_DAYS when there is not, which is exactly the
     * legacy case. */
    const entity = session.payload;
    if (!consentLive(entity, session.createdAt, Date.now())) {
      await store.deleteSession(userId, sessionId);
      return c.json({ error: "Sessie onbekend of verlopen — koppel de bank opnieuw." }, 404);
    }
    try {
      const read = (psu?: Record<string, string>) =>
        fetchSessionItems(cfg, entity, syncWindowDays(entity), eb, undefined, psu);
      const psu = psuHeadersFrom(c.req.raw.headers) ?? undefined;
      // The user has just connected this bank. A bank that wants a header we lack is read
      // without any; this first read takes nothing from the daily budget.
      const items = await read(psu).catch((e: unknown) => {
        if (psu && isPsuHeaderRefused(e)) return read();
        throw e;
      });
      await store.putSession(userId, sessionId, {
        ...entity,
        lastSyncedAt: new Date().toISOString(),
      });
      return c.json({ aspsp: entity.aspsp, items });
    } catch (e) {
      if (isConsentRejection(e)) {
        await store.deleteSession(userId, sessionId);
        return c.json({ error: "Sessie onbekend of verlopen — koppel de bank opnieuw." }, 404);
      }
      return c.json({ error: ebFailure("accounts", e) }, 502);
    }
  });

  /* RE-READ EVERY LIVE CONNECTION. The answer to "my balance is from the day I
   * connected": the consent lasts CONSENT_DAYS, so within that window this is
   * just the same read again.
   *
   * THREE OUTCOMES, AND THEY ARE DIFFERENT SENTENCES. Refreshed is obvious.
   * Expired means the consent lapsed and the only way forward is to reconnect
   * that bank — reported by name, never silently skipped, because a balance
   * that has quietly stopped updating is worse than one that says so. Failed
   * carries a typed reason (`rate-limited`, `bank-down`, `unknown`) so the UI
   * can tell the user whether to wait or reconnect.
   *
   * A dead consent is also PRUNED here. `sweepSessions` only ever fires when
   * someone starts a new authorisation, so without this a user who never
   * connects another bank would keep a dead row for the full TTL. */
  app.post("/api/eb/refresh", async (c) => {
    const cfg = loadConfig();
    if (!cfg.configured)
      return c.json({ error: "Enable Banking is nog niet geconfigureerd op de server." }, 503);
    const userId = await tenantId(c.req.raw);
    if (!userId) return c.json({ error: "Log in om je rekeningen te verversen." }, 401);
    if (!refreshLimit(rateLimitKey("eb-refresh", userId, clientIp(c.req.raw.headers))))
      return c.json(
        { error: "Even wachten — te veel verversverzoeken.", code: "eb-rate-limited" },
        429,
      );
    const sessions = await store.listSessions(userId, SESSION_TTL_MS);
    if (sessions.length === 0) return c.json({ refreshed: [], expired: [], failed: [] });

    const now = Date.now();
    const refreshed: Array<{ aspsp: string; items: unknown[] }> = [];
    const expired: string[] = [];
    const failed: EbRefreshFailure[] = [];
    const liveSessions: typeof sessions = [];
    for (const entry of sessions) {
      if (!consentLive(entry.payload, entry.createdAt, now)) {
        expired.push(entry.payload.aspsp);
        await store.deleteSession(userId, entry.sessionId);
        continue;
      }
      liveSessions.push(entry);
    }
    const endedAtBank: string[] = [];
    for (const superseded of supersededSessions(liveSessions)) {
      await store.deleteSession(userId, superseded.sessionId);
      endedAtBank.push(superseded.sessionId);
      liveSessions.splice(liveSessions.indexOf(superseded), 1);
    }
    await endBankSessions(cfg, endedAtBank);

    /* 'user' is a person at the screen; 'timer', or a tab that sends no body, is not. */
    const body = (await c.req.json().catch(() => null)) as { trigger?: unknown } | null;
    const psu = body?.trigger === "user" ? psuHeadersFrom(c.req.raw.headers) : null;

    /* At most one unit per request, and only once a background read is needed. */
    let budget: Promise<boolean> | undefined;
    const takeBudget = () =>
      (budget ??= (async () => {
        const today = amsterdamDay(new Date(now));
        /* A background read never takes the last read before the morning run, and the timer
         * never takes it at all. Unknown counts as still to come. */
        const keepOne =
          body?.trigger !== "user" ||
          ((await dependencies.morningReadPending?.(userId, today).catch(() => true)) ?? false);
        const cap = keepOne ? TIMER_BANK_FETCH_CAP : DAILY_BANK_FETCH_CAP;
        return store.takeFetchBudget(userId, today, cap);
      })());
    const overBudget = (aspsp: string) => {
      console.warn("eb refresh failed", {
        aspsp,
        status: 429,
        reason: "rate-limited",
        source: "daily-budget",
      });
      failed.push({ aspsp, reason: "rate-limited" });
    };

    if (!psu && liveSessions.length > 0 && !(await takeBudget())) {
      for (const { payload } of liveSessions) overBudget(payload.aspsp);
      return c.json({ refreshed, expired, failed });
    }

    /** Null when the read had to become a background read and the budget is used up. */
    const read = async (session: EbSession) => {
      const days = syncWindowDays(session);
      if (psu) {
        try {
          return await fetchSessionItems(cfg, session, days, eb, undefined, psu);
        } catch (e) {
          if (!isPsuHeaderRefused(e)) throw e;
          if (!(await takeBudget())) return null;
        }
      }
      return fetchSessionItems(cfg, session, days);
    };

    for (const { sessionId, payload } of liveSessions) {
      try {
        const items = await read(payload);
        if (!items) {
          overBudget(payload.aspsp);
          continue;
        }
        await store.putSession(userId, sessionId, {
          ...payload,
          lastSyncedAt: new Date(now).toISOString(),
        });
        refreshed.push({ aspsp: payload.aspsp, items });
      } catch (e) {
        /* THE BANK'S OWN WORDS DO NOT REACH THE BROWSER. `errMsg` is bare
           `e.message`, and on this path that can be 400 bytes of upstream body
           or — from the JWT signer — an absolute path to the private key on
           this server. It was already reachable once per connect; a refresh
           button makes it a thing any tenant can press repeatedly. The detail
           is logged with structured status + reason; the screen gets a typed
           reason. */
        if (isConsentRejection(e)) {
          expired.push(payload.aspsp);
          await store.deleteSession(userId, sessionId);
        } else {
          const { reason, status, retryAfterMs } = classifyEbFailure(e);
          console.error("eb refresh failed", {
            aspsp: payload.aspsp,
            status,
            reason,
            ...(retryAfterMs !== null ? { retryAfterMs } : {}),
            error: errMsg(e),
          });
          failed.push({
            aspsp: payload.aspsp,
            reason,
            ...(reason === "unknown" && e instanceof EnableBankingApiError
              ? { code: e.code ?? `HTTP_${e.status}` }
              : {}),
            ...(retryAfterMs !== null && retryAfterMs > 0
              ? { retryAfterSeconds: Math.ceil(retryAfterMs / 1000) }
              : {}),
          });
        }
      }
    }
    return c.json({ refreshed, expired, failed });
  });
}

/** What was not read: the payments past the page limit, and those before `from`, the first day
 *  of the shorter period that the bank allowed ("unknown" when it does not say). */
export type PaymentsCut = { pages: boolean; from?: string };

/** One day inside the 90 days that banks allow when the consent is no longer fresh. */
export const ALLOWED_LATER_DAYS = 89;

function isPeriodRefused(e: unknown): boolean {
  return e instanceof EnableBankingApiError && e.code === "WRONG_TRANSACTIONS_PERIOD";
}

/** Balances + a year of transactions for every account in one session.
 *
 *  Lifted out of the `/accounts` route so the refresh path runs EXACTLY this
 *  and not a second copy of it. The two used to be one route, and the moment
 *  there were two ways to read a bank the interesting bug would have been the
 *  drift between them. */
export async function fetchSessionItems(
  cfg: EbConfig,
  session: EbSession,
  days = 365,
  client: typeof eb = eb,
  /* Told about an account of which not every payment of the period was read: they did not fit in
   * the page limit, or the bank allows only a shorter period. */
  onCut?: (account: unknown, cut: PaymentsCut) => void,
  /* Set only when the user is online. The unattended read leaves it out. */
  psuHeaders?: Record<string, string>,
): Promise<Array<{ account: unknown; balances: unknown[]; transactions: unknown[] }>> {
  const dateFrom = isoDaysAgo(days);
  const cc = clientConfig(cfg);
  const get = (urlPath: string) =>
    psuHeaders
      ? client(cc, "GET", urlPath, undefined, undefined, { psuHeaders })
      : client(cc, "GET", urlPath);
  const items = [];
  for (const account of session.accounts) {
    const uid = String((account as { uid?: string }).uid || "");
    if (!uid) continue;
    const balancesRes = (await get(`/accounts/${uid}/balances`)) as {
      balances?: unknown[];
    };
    // Transactions are paginated via continuation_key; follow it (capped).
    const transactions: unknown[] = [];
    type TxPage = { transactions?: unknown[]; continuation_key?: string };
    let cont: string | undefined;
    let query = `date_from=${dateFrom}`;
    let shorter: string | undefined;
    for (let page = 0; page < 20; page++) {
      const read = () =>
        get(
          `/accounts/${uid}/transactions?${query}` +
            (cont ? `&continuation_key=${encodeURIComponent(cont)}` : ""),
        ) as Promise<TxPage>;
      const readInstead = (next: string, from: string) => (e: unknown) => {
        if (page > 0 || !isPeriodRefused(e)) throw e;
        query = next;
        shorter = from;
        return read();
      };
      /* About an hour after connecting, many banks allow only the last 90 days. A bank that
       * refuses those too gives the longest period it allows, without saying which. */
      const recent = isoDaysAgo(ALLOWED_LATER_DAYS);
      const txRes = await read()
        .catch(readInstead(`date_from=${recent}`, recent))
        .catch(readInstead(`date_from=${dateFrom}&strategy=longest`, "unknown"));
      if (txRes.transactions) transactions.push(...txRes.transactions);
      cont = txRes.continuation_key;
      if (!cont) break;
    }
    if (cont || shorter)
      onCut?.(account, { pages: Boolean(cont), ...(shorter ? { from: shorter } : {}) });
    items.push({ account, balances: balancesRes.balances ?? [], transactions });
  }
  return items;
}

/** When this consent runs out, in epoch ms — derived when it was not recorded.
 *
 *  Every session stored before `validUntil` existed has none. Treating those
 *  as live forever was the tempting default and the wrong one: the consent
 *  really does die after CONSENT_DAYS, so such a row would be retried on every
 *  refresh until the row itself aged out, and the user would be told the bank
 *  had failed rather than that their consent had lapsed. The row's own
 *  `created_at` is the honest stand-in, because that IS the day we asked for
 *  the consent. */
export function consentExpiresAt(session: EbSession, createdAt: string): number {
  const stated = session.validUntil ? Date.parse(session.validUntil) : NaN;
  if (!Number.isNaN(stated)) return stated;
  const created = Date.parse(createdAt);
  return Number.isNaN(created) ? Infinity : created + CONSENT_DAYS * 86_400_000;
}

export function consentLive(session: EbSession, createdAt: string, now: number): boolean {
  return consentExpiresAt(session, createdAt) > now;
}

/** Rows that a newer row for the same bank replaces. The callback keeps one
 *  row per bank, but rows stored before it did can still sit side by side; the
 *  older one is a dead consent that fails on every refresh. `createdAt` is the
 *  day the consent was granted (it no longer moves on refresh writes, see
 *  `putSession`), so the newest row is the one that works. */
export function supersededSessions<T extends { payload: EbSession; createdAt: string }>(
  sessions: readonly T[],
): T[] {
  const newest = new Map<string, T>();
  for (const entry of sessions) {
    const bank = entry.payload.aspsp.trim().toLowerCase();
    if (!bank) continue;
    const kept = newest.get(bank);
    if (!kept || Date.parse(entry.createdAt) > Date.parse(kept.createdAt)) newest.set(bank, entry);
  }
  const keep = new Set(newest.values());
  return sessions.filter((s) => s.payload.aspsp.trim() && !keep.has(s));
}

/** Enable Banking's codes for a session that will never answer again, whatever the status. */
const ENDED_SESSION_CODES: ReadonlySet<string> = new Set([
  "CLOSED_SESSION",
  "EXPIRED_SESSION",
  "REVOKED_SESSION",
  "SESSION_DOES_NOT_EXIST",
]);

/** A bank refusing our credentials means the consent is gone, not that the
 *  bank is broken — and those two need different words in front of the user:
 *  one says "reconnect", the other says "try later". */
export function isConsentRejection(e: unknown): boolean {
  const { status, code } = (e ?? {}) as { status?: number; code?: unknown };
  return status === 401 || status === 403 || ENDED_SESSION_CODES.has(String(code));
}

/* RESOLVED PER REQUEST, NOT AT MODULE LOAD — and this is not a refinement,
 * it is the fix for routes that had stopped existing.
 *
 * `753b48e` ("scope Neon pools to each request") made `runtimeDatabase()` read
 * an AsyncLocalStorage scope established by `withRuntimeDatabase` around
 * `app.fetch`. This factory runs at module load, where there is no request and
 * therefore no scope, so it began returning null — and `index.ts`'s
 * `if (ebDependencies) registerEbRoutes(...)` quietly skipped EVERY Enable
 * Banking route. /auth, /callback and /accounts stopped being registered at
 * all, and because apiGuard answers 401 before routing, a missing route is
 * indistinguishable from a missing session. It reads as "log in again".
 *
 * So the store is a facade that resolves the database on each CALL, inside the
 * request, and registration is now unconditional. A call with no database
 * throws rather than returning a plausible empty answer: this store holds the
 * two intermediate states of a bank authorisation, and inventing "no pending
 * auth" would silently abandon a consent the user just gave. */
function requestScopedEbStore(): EbFlowStore {
  const repository = (): EbFlowStore => {
    const database = runtimeDatabase();
    if (!database) throw new Error("geen database in dit verzoek");
    return createEbFlowRepository(database) as EbFlowStore;
  };
  return {
    startAuth: (state, pending) => repository().startAuth(state, pending),
    consumeAuth: (state, ttlMs) => repository().consumeAuth(state, ttlMs),
    sweepAuth: (ttlMs) => repository().sweepAuth(ttlMs),
    sweepSessions: (userId, ttlMs) => repository().sweepSessions(userId, ttlMs),
    putSession: (userId, sessionId, payload) => repository().putSession(userId, sessionId, payload),
    replaceSession: (userId, sessionId, payload, aspsp, ttlMs) =>
      repository().replaceSession!(userId, sessionId, payload, aspsp, ttlMs),
    getSession: (userId, sessionId, ttlMs) => repository().getSession(userId, sessionId, ttlMs),
    listSessions: (userId, ttlMs) => repository().listSessions(userId, ttlMs),
    deleteSession: (userId, sessionId) => repository().deleteSession(userId, sessionId),
    takeFetchBudget: (userId, today, max) => repository().takeFetchBudget(userId, today, max),
  };
}

/** A user with the agent on, whose run of `today` has not claimed the day yet. */
export async function morningReadPending(
  repo: Pick<AgentRepository, "getSettings" | "getState">,
  today: string,
): Promise<boolean> {
  const [settings, state] = await Promise.all([repo.getSettings(), repo.getState()]);
  return settings?.enabled === true && state?.lastSentDate !== today;
}

/** Wiring for the real server: Neon storage, session identity. */
export function ebRouteDependencies(): EbRouteDependencies {
  return {
    store: requestScopedEbStore(),
    tenantId: investingTenantId,
    morningReadPending: async (userId, today) => {
      const database = runtimeDatabase();
      if (!database) throw new Error("geen database in dit verzoek");
      return morningReadPending(createAgentRepository(database, userId), today);
    },
  };
}
