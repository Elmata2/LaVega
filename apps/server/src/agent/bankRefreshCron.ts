import { amsterdamDay } from "@lavega/core";
import {
  assertAgentConfig,
  createAgentRepository,
  createEbFlowRepository,
  listBankCopyUsers,
  purgeBankCopies,
  runtimeDatabase,
  type AgentRepository,
} from "@lavega/database";
import { consentLive, SESSION_TTL_MS } from "../eb-routes.js";
import { authorizedCronRequest } from "../secrets.js";
import {
  bankCopyCutoff,
  COPY_SKIP_MS,
  dropBankCopy,
  keepsBankCopy,
  storeBankCopies,
} from "./bankCopy.js";
import { kindOf } from "./errors.js";
import { SCHEDULED_FETCH_CAP, type EbSessionRow } from "./instinct.js";
import { BUDGET_SHARE, FUNCTION_LIMIT_MS, rotateByDay } from "./instinctCron.js";
import { fetchForAgent } from "./unattendedFetch.js";

/* The midday and afternoon bank reads (Vercel cron, 11:00 and 16:00 UTC). Each one fills the
 * sealed copy of a WhatsApp user and sends nothing; the 07:00 run (instinctCron.ts) does the same
 * while it builds the daily message. Same time budget, per-user isolation and day rotation as that
 * run. Logs carry the user id and an error's name, nothing from the bank. */

export type RefreshResult = "read" | "fresh" | "budget" | "failed" | "skipped";

export type RefreshDeps = {
  repo: Pick<
    AgentRepository,
    | "getSettings"
    | "getLink"
    | "listBankCopies"
    | "takeFetchBudget"
    | "putBankCopies"
    | "deleteBankCopy"
  >;
  fetchSessions: (userId: string) => Promise<EbSessionRow[]>;
  fetchOutcome: typeof fetchForAgent;
  now: () => Date;
};

export async function refreshBankCopy(deps: RefreshDeps, userId: string): Promise<RefreshResult> {
  const { repo } = deps;
  const now = deps.now().getTime();
  if (!(await keepsBankCopy(repo, now))) return "skipped";
  const sessions = await deps.fetchSessions(userId);
  const live = sessions.filter((s) => consentLive(s.payload, s.createdAt, now));
  if (live.length === 0) return "skipped";

  const readAt = new Map(
    (await repo.listBankCopies(now)).map((c) => [c.sessionId, Date.parse(c.fetchedAt)]),
  );
  if (live.every((s) => now - (readAt.get(s.sessionId) ?? 0) < COPY_SKIP_MS)) return "fresh";
  if (!(await repo.takeFetchBudget(amsterdamDay(new Date(now)), SCHEDULED_FETCH_CAP)))
    return "budget";

  const outcome = await deps.fetchOutcome(sessions, now, {
    onExpiredSession: (sessionId) => dropBankCopy(repo, sessionId),
  });
  if (outcome.status !== "ok" || !outcome.banks.some((b) => b.state === "ok")) return "failed";
  await storeBankCopies(repo, outcome.parts, now);
  return "read";
}

export type BankRefreshCronDeps = {
  now: () => Date;
  assertConfig: () => void;
  purge: (olderThan: string) => Promise<number>;
  listUsers: () => Promise<string[]>;
  run: (userId: string) => Promise<RefreshResult>;
  budgetMs: number;
};

const log = (event: string, fields: Record<string, string | number> = {}) =>
  console.log(JSON.stringify({ event: `bankrefresh.${event}`, ...fields }));

function defaultDeps(): BankRefreshCronDeps {
  const database = runtimeDatabase();
  if (!database) throw new Error("geen database in dit verzoek");
  const flow = createEbFlowRepository(database);
  return {
    now: () => new Date(),
    assertConfig: assertAgentConfig,
    purge: (olderThan) => purgeBankCopies(database, olderThan),
    listUsers: () => listBankCopyUsers(database),
    run: (userId) =>
      refreshBankCopy(
        {
          repo: createAgentRepository(database, userId),
          fetchSessions: (id) => flow.listSessions(id, SESSION_TTL_MS),
          fetchOutcome: fetchForAgent,
          now: () => new Date(),
        },
        userId,
      ),
    budgetMs: FUNCTION_LIMIT_MS * BUDGET_SHARE,
  };
}

/** The 22:00 UTC cron: deletes old copies and reads no bank. */
export async function runBankCopyPurge(
  request: Request,
  given?: Pick<BankRefreshCronDeps, "now" | "purge">,
): Promise<Response> {
  if (!authorizedCronRequest(request))
    return Response.json({ problems: ["Unauthorized cron request"] }, { status: 401 });
  try {
    const deps = given ?? defaultDeps();
    return Response.json({ purged: await deps.purge(bankCopyCutoff(deps.now())) });
  } catch (error) {
    log("purge_failed", { kind: kindOf(error) });
    return Response.json({ problems: ["Could not delete old copies"] }, { status: 503 });
  }
}

export async function runBankRefreshCron(
  request: Request,
  given?: BankRefreshCronDeps,
): Promise<Response> {
  if (!authorizedCronRequest(request))
    return Response.json({ problems: ["Unauthorized cron request"] }, { status: 401 });

  const refused = (error: unknown) => {
    log("misconfigured", { kind: kindOf(error) });
    return Response.json(
      { problems: ["Agent is not configured"], code: "agent-not-configured" },
      { status: 503 },
    );
  };
  let deps: BankRefreshCronDeps;
  try {
    deps = given ?? defaultDeps();
  } catch (error) {
    return refused(error);
  }

  const instant = deps.now();
  const started = instant.getTime();
  /* First, and on its own: old copies go also when the agent is not configured, or the listing
   * or a read fails. */
  let purged = 0;
  try {
    purged = await deps.purge(bankCopyCutoff(instant));
  } catch (error) {
    log("purge_failed", { kind: kindOf(error) });
  }
  try {
    deps.assertConfig();
  } catch (error) {
    return refused(error);
  }

  let users: string[];
  try {
    users = await deps.listUsers();
  } catch (error) {
    log("list_failed", { kind: kindOf(error) });
    return Response.json({ problems: ["Could not list users"] }, { status: 503 });
  }

  const results: Record<string, number> = {};
  let failed = 0;
  let reached = 0;
  for (const userId of rotateByDay(users, amsterdamDay(instant))) {
    if (deps.now().getTime() - started >= deps.budgetMs) break;
    reached += 1;
    try {
      const result = await deps.run(userId);
      results[result] = (results[result] ?? 0) + 1;
    } catch (error) {
      failed += 1;
      log("user_failed", { userId, kind: kindOf(error) });
    }
  }
  const skipped = users.length - reached;
  log("run_done", { users: users.length, failed, skipped, purged });
  return Response.json({ users: users.length, results, failed, skipped, purged });
}
