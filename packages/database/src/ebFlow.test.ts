import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createEbFlowRepository, type Database } from "./index.js";
import { migratedTestDatabase } from "./testing.js";

/* #418: the app-side consent end date of a legacy `eb_sessions` row is derived
 * from its `created_at`, because rows stored before `expires_at`/`validUntil`
 * exist carry neither. `putSession` used to rewrite `created_at` to
 * `CURRENT_TIMESTAMP` on every write, and every balance read is a write — so
 * the derived end date moved forward on each one and a lapsed consent never
 * looked lapsed. These tests hold that statement still. */

const DAY_MS = 86_400_000;
let pglite: PGlite;
let db: Database;

beforeAll(async () => {
  process.env.LAVEGA_ENCRYPTION_KEY = "11".repeat(32);
  ({ pglite, db } = await migratedTestDatabase());
}, 60_000);

afterAll(async () => {
  await pglite.close();
});

beforeEach(async () => {
  await pglite.exec(`
    RESET ROLE;
    DELETE FROM personal.eb_sessions;
    SET ROLE lavega_runtime;
  `);
});

/** Read the row's own clock, as the owner: the runtime role is subject to RLS
 *  and would see nothing for a user id it has not set. */
async function row(userId: string, sessionId: string) {
  await pglite.exec("RESET ROLE;");
  try {
    const result = await pglite.query<{ created_at: Date; expires_at: Date | null }>(
      "SELECT created_at, expires_at FROM personal.eb_sessions WHERE user_id = $1 AND session_id = $2",
      [userId, sessionId],
    );
    return result.rows[0];
  } finally {
    await pglite.exec("SET ROLE lavega_runtime;");
  }
}

test("putSession keeps created_at on update, so a legacy row's derived end date cannot move", async () => {
  const repository = createEbFlowRepository(db);
  const older = new Date(Date.now() - 10 * DAY_MS).toISOString();
  const payload = { aspsp: "ING", accounts: [{ uid: "acc-1" }] };

  await repository.putSession("user-a", "sess-1", payload);
  // A real clock, not the test's: rewrite the row to look like one stored on
  // the day the consent was granted, with no stored expiry at all.
  await pglite.exec(`
    RESET ROLE;
    UPDATE personal.eb_sessions SET created_at = '${older}' WHERE session_id = 'sess-1';
    SET ROLE lavega_runtime;
  `);

  await repository.putSession("user-a", "sess-1", { ...payload, lastSyncedAt: older });

  const stored = await row("user-a", "sess-1");
  expect(new Date(stored!.created_at).toISOString()).toBe(older);
  expect(stored!.expires_at).toBeNull();

  // The read the routes make returns that same immutable day, which is what
  // consentExpiresAt(...) derives the end date from.
  const read = await repository.getSession<typeof payload>("user-a", "sess-1", 180 * DAY_MS);
  expect(read?.createdAt).toBe(older);
  expect(read?.payload.aspsp).toBe("ING");
});

test("putSession keeps a stored expires_at when the write states no expiry", async () => {
  const repository = createEbFlowRepository(db);
  const granted = new Date(Date.now() + 60 * DAY_MS).toISOString();
  await repository.putSession("user-a", "sess-2", { aspsp: "ING", accounts: [] }, granted);

  await repository.putSession("user-a", "sess-2", { aspsp: "ING", accounts: [] });

  const stored = await row("user-a", "sess-2");
  expect(new Date(stored!.expires_at!).toISOString()).toBe(granted);
});

test("getSession does not hand back a row whose stored expiry has passed", async () => {
  const repository = createEbFlowRepository(db);
  await repository.putSession("user-a", "sess-3", { aspsp: "ING", accounts: [] });
  await pglite.exec(`
    RESET ROLE;
    UPDATE personal.eb_sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 day'
      WHERE session_id = 'sess-3';
    SET ROLE lavega_runtime;
  `);

  expect(await repository.getSession("user-a", "sess-3", 180 * DAY_MS)).toBeNull();
});
