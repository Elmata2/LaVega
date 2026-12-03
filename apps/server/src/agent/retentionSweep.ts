import {
  EVENT_RETENTION_DAYS,
  SENT_KEYS_RETENTION_DAYS,
  createAgentRepository,
  listAgentStateUsers,
  purgeAgentEvents,
  purgeExpiredSessions,
  type Database,
} from "@lavega/database";

/* The scheduled retention sweep (issue #417).
 *
 * Retention used to depend on a later user action: bank links were deleted only
 * when the user linked a bank, opened accounts or erased the account, agent
 * events were purged only for the users the daily cron listed, and the
 * sent-keys list was pruned only when the next message was written. A user who
 * never came back left the rows behind while the policy promised a fixed
 * retention.
 *
 * One sweep, run by the daily cron before it lists anybody, deletes:
 *   - `personal.eb_sessions` rows whose consent has ended, for every user;
 *   - `personal.agent_events` older than EVENT_RETENTION_DAYS, for every user;
 *   - `agent_state.sent_keys` entries older than SENT_KEYS_RETENTION_DAYS,
 *     for every user with a state row.
 *
 * It does not replace the per-user sweeps the routes and the run already make;
 * those still delete what they see. Each step is independent: a failing one is
 * logged by error name and the rest still run, because one table failing must
 * not keep the other two past their window. Nothing here logs row content.
 */

export type RetentionSweepDeps = {
  /** Bank links past their consent end, every user. */
  purgeSessions: () => Promise<number>;
  /** Agent events older than `days`, every user. */
  purgeEvents: (days: number) => Promise<number>;
  /** Users with an agent_state row; the sweep opens each sealed blob itself. */
  listSentKeyUsers: () => Promise<string[]>;
  /** Drop one user's stale sent-keys entries; 0 when nothing changed. */
  pruneSentKeys: (userId: string, days: number) => Promise<number>;
};

export type RetentionSweepResult = {
  sessions: number;
  events: number;
  sentKeys: number;
  /** Steps (or users, for the sent-keys prune) that failed and were logged. */
  failed: number;
};

const log = (event: string, fields: Record<string, string | number> = {}) =>
  console.log(JSON.stringify({ event: `retention.${event}`, ...fields }));
const kindOf = (error: unknown) => (error instanceof Error ? error.name : "UnknownError");

export function defaultRetentionSweepDeps(database: Database): RetentionSweepDeps {
  return {
    purgeSessions: () => purgeExpiredSessions(database),
    purgeEvents: (days) => purgeAgentEvents(database, days),
    listSentKeyUsers: () => listAgentStateUsers(database),
    pruneSentKeys: (userId, days) => createAgentRepository(database, userId).pruneSentKeys(days),
  };
}

export async function runRetentionSweep(deps: RetentionSweepDeps): Promise<RetentionSweepResult> {
  const result: RetentionSweepResult = { sessions: 0, events: 0, sentKeys: 0, failed: 0 };

  try {
    result.sessions = await deps.purgeSessions();
  } catch (error) {
    result.failed += 1;
    log("sessions_failed", { kind: kindOf(error) });
  }

  try {
    result.events = await deps.purgeEvents(EVENT_RETENTION_DAYS);
  } catch (error) {
    result.failed += 1;
    log("events_failed", { kind: kindOf(error) });
  }

  let users: string[] = [];
  try {
    users = await deps.listSentKeyUsers();
  } catch (error) {
    result.failed += 1;
    log("sent_keys_list_failed", { kind: kindOf(error) });
  }

  for (const userId of users) {
    try {
      result.sentKeys += await deps.pruneSentKeys(userId, SENT_KEYS_RETENTION_DAYS);
    } catch (error) {
      result.failed += 1;
      log("sent_keys_failed", { userId, kind: kindOf(error) });
    }
  }

  log("run_done", { ...result, users: users.length });
  return result;
}
