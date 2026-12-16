import type { Hono } from "hono";
import { erasePersonalData, eraseUserData, type ErasureReport } from "@lavega/database";
import {
  createEbFlowRepository,
  credentialsArePerTenant,
  requireRuntimeDatabase,
} from "@lavega/database";
import { investingTenantId } from "./auth.js";
import { endBankSessions, liveBankSessionIds } from "./eb-routes.js";
import { loadConfig } from "./config.js";

export type AccountRouteDependencies = {
  tenantId: (request: Request) => Promise<string | null>;
  erase: (tenantId: string) => Promise<ErasureReport>;
  resetPersonal: (tenantId: string) => Promise<ErasureReport>;
};

/**
 * The right to be forgotten, as a route (GDPR art. 17).
 *
 * The vault backup can be replaced but never removed, and no other route
 * deletes anything a person owns. Encryption did the privacy work, and
 * encryption is a mitigation, not a lawful basis — a user asking to be erased
 * could not be, because nothing could remove their rows.
 *
 * Irreversible, so it asks to be meant: a bare DELETE is refused. The body must
 * carry `{ "confirm": "ERASE" }`, which a mis-routed fetch or a curious click
 * will not have. Beyond that it deletes only the caller's own rows — the tenant
 * comes from the session, never from the request — and `eraseUserData` runs the
 * whole thing in one transaction, so there is no half-erased account.
 *
 * "The whole thing" includes the Better Auth identity. Clearing application
 * data alone left the password authenticating and the next sign-in rebuilding a
 * vault under the same id: the caller was told they were gone while the account
 * was still there. `eraseUserData` now deletes `user`/`session`/`account`/
 * `verification` rows for this id in the same transaction, so the old cookie
 * stops resolving and the old credentials stop working in that same commit.
 */
export function registerAccountRoutes(app: Hono, dependencies: AccountRouteDependencies): void {
  app.delete("/api/account/data", async (c) => {
    const tenantId = await dependencies.tenantId(c.req.raw);
    if (!tenantId) return c.json({ problems: ["Authentication is required"] }, 401);

    const body: { confirm?: unknown } = await c.req.json<{ confirm?: unknown }>().catch(() => ({}));
    if (body.confirm !== "ERASE") {
      return c.json(
        { problems: ['Bevestig met { "confirm": "ERASE" } — dit is niet terug te draaien'] },
        400,
      );
    }

    const report = await dependencies.erase(tenantId);
    /* What was deleted, per table. An erasure you cannot evidence is one you
     * cannot answer a regulator about. */
    return c.json({ erased: report });
  });

  /* Not an erasure: clears the personal side only and keeps the login, the
   * vault key and everything under Investing (`erasePersonalData`). Its own
   * route and its own confirm value, so a request meant for one can never
   * act as the other. */
  app.delete("/api/account/personal-data", async (c) => {
    const tenantId = await dependencies.tenantId(c.req.raw);
    if (!tenantId) return c.json({ problems: ["Authentication is required"] }, 401);

    // `null` is valid JSON and has no `.confirm`; it must be a 400, not a throw.
    const body: { confirm?: unknown; expectedOwner?: unknown } | null = await c.req
      .json<{ confirm?: unknown; expectedOwner?: unknown } | null>()
      .catch(() => null);
    if (body?.confirm !== "RESET-PERSONAL") {
      return c.json({ problems: ['Bevestig met { "confirm": "RESET-PERSONAL" }'] }, 400);
    }
    if (typeof body.expectedOwner !== "string" || body.expectedOwner === "") {
      return c.json({ problems: ["expectedOwner ontbreekt"] }, 400);
    }
    /* The screen shows the account whose vault this tab opened. If the session
     * now belongs to someone else (another tab signed in as another account),
     * deleting would hit an account the person did not look at. The value only
     * GATES; the tenant that is deleted is still the session's, never this. */
    if (body.expectedOwner !== tenantId) {
      return c.json(
        { problems: ["Het account in deze sessie is een ander account"], code: "owner-changed" },
        409,
      );
    }

    return c.json({ erased: await dependencies.resetPersonal(tenantId) });
  });
}

/** Wiring for the real server: session identity, Neon storage. */
export function accountRouteDependencies(): AccountRouteDependencies | null {
  if (!credentialsArePerTenant()) return null;
  return {
    tenantId: investingTenantId,
    erase: (tenantId) =>
      eraseThenEndBankSessions(tenantId, () => eraseUserData(requireRuntimeDatabase(), tenantId)),
    resetPersonal: (tenantId) =>
      eraseThenEndBankSessions(tenantId, () =>
        erasePersonalData(requireRuntimeDatabase(), tenantId),
      ),
  };
}

/** Erase first, then end the user's bank sessions at Enable Banking (billing
 *  counts accounts in active sessions). The ids are listed BEFORE the rows go.
 *  The erasure never waits on, or fails because of, Enable Banking: ending is
 *  best effort with a short timeout and never throws. */
export async function eraseThenEndBankSessions(
  tenantId: string,
  erase: () => Promise<ErasureReport>,
  deps: {
    listIds: (tenantId: string) => Promise<string[]>;
    end: (ids: string[]) => Promise<void>;
  } = {
    listIds: (id) => liveBankSessionIds(createEbFlowRepository(requireRuntimeDatabase()), id),
    end: (ids) => endBankSessions(loadConfig(), ids),
  },
): Promise<ErasureReport> {
  const ids = await deps.listIds(tenantId).catch(() => [] as string[]);
  const report = await erase();
  await deps.end(ids).catch(() => undefined);
  return report;
}
