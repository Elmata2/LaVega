import { randomUUID } from "node:crypto";
import {
  amsterdamDay,
  CHAT_MAX_HISTORY,
  CHAT_MAX_QUESTION_CHARS,
  createChatTools,
  detectChatLanguage,
  type Account,
  type ReadCut,
  type Tx,
  runChatTurn,
  scrubIdentifiers,
  WHATSAPP_TOOL_NAMES,
  type AgentToolDefinition,
  type ChatStep,
} from "@lavega/core";
import {
  createAgentRepository,
  createEbFlowRepository,
  type AgentRepository,
  type Database,
} from "@lavega/database";
import { consentLive, SESSION_TTL_MS } from "../eb-routes.js";
import {
  COPY_REFRESH_MS,
  COPY_STATE_TIME_MS,
  dropBankCopy,
  readDays,
  storeBankCopies,
} from "../agent/bankCopy.js";
import { CONSENT_VERSION } from "../instinctConsent.js";
import {
  checkBudget,
  recordUsage,
  releaseReservation,
  type ReservationHandle,
} from "../agent/budget.js";
import { runAssistantStep, scrubToolContent } from "../agent/assistant.js";
import { CRON_FETCH_CAP, WHATSAPP_FETCH_CAP, type EbSessionRow } from "../agent/instinct.js";
import { createMistralProvider } from "../agent/mistral.js";
import { WHATSAPP_MODEL } from "../agent/models.js";
import type { LlmProvider } from "../agent/provider.js";
import { createRateLimiter, type RateLimiter } from "../agent/rateLimit.js";
import { fetchForAgent, type BankPart, type FetchOutcome } from "../agent/unattendedFetch.js";
import { whatsappDataFrom } from "../agent/waCalendar.js";
import { kindOf } from "../agent/errors.js";
import {
  showRead,
  WindowClosedError,
  whatsappClientFromEnv,
  type WhatsAppClient,
} from "./client.js";
import { dataTimeLine, WHATSAPP_COPY, withoutDataTime } from "./copy.js";
import { withImportNote } from "./importNote.js";
import { memoryTurn, withoutMemoryLines, type MemoryTurn } from "./memory.js";
import { moneyFor } from "./scope.js";
import type { Inbound } from "./webhook.js";

/* The two-way answer path: the app chat's engine (`runChatTurn`) with a server-side step.
 * The privacy line runs through here:
 *  - bank data is taken only when the model first asks for a tool, and only the chat tools
 *    look at it: from the sealed copy (agent/bankCopy.ts), or from a fresh read when the
 *    last read that worked is older than 4 hours (or a bank is new) and a read is left;
 *  - an answer from data older than an hour ends with that time, added here by code;
 *  - the model sees the scrubbed question and history, today's date and the tool results:
 *    names, amounts, balances and dates, never an IBAN, an account key, a description, the
 *    phone number, the user id or the email;
 *  - what LaVega remembers goes with every question; saving and deleting happen before the
 *    answer, in a model call of its own that sees no bank data and no answer (memory.ts);
 *  - the model writes the text; every amount in it must come from a tool result of this
 *    turn or from the question, and advice is refused (core's guards).
 * Nothing here logs a question, an answer, a prompt or a figure, and `answerInbound` never
 * throws: the webhook's dedupe key would make a retry useless. */

/** One deadline over the whole answer: the model calls and a bank read. */
export const DEADLINE_MS = 30_000;
/** With a stored copy to answer from, a bank read gets this long and no longer. */
export const COPY_READ_LIMIT_MS = 10_000;
export const MAX_ROUNDS = 3;
const HISTORY_MS = 24 * 60 * 60 * 1000;
const MAX_REPLY_CHARS = 1000;
const MESSAGES_PER_HOUR = 20;

export type Outcome =
  | "answered"
  | "fallback"
  | "no-data"
  | "rate-limited"
  | "window-closed"
  | "agent-off"
  | "error";

type ReplyRepo = Pick<
  AgentRepository,
  | "getSettings"
  | "getLink"
  | "getMirror"
  | "takeFetchBudget"
  | "appendEvent"
  | "recentChat"
  | "listMemories"
  | "saveMemory"
  | "deleteMemory"
  | "deleteAllMemories"
  | "getState"
  | "listBankCopies"
  | "putBankCopies"
  | "deleteBankCopy"
>;

export type ReplyDeps = {
  repo: ReplyRepo;
  fetchSessions: (userId: string) => Promise<EbSessionRow[]>;
  fetchOutcome: typeof fetchForAgent;
  llm: LlmProvider;
  budget: typeof checkBudget;
  client: WhatsAppClient;
  now: () => number;
  recordUsage?: typeof recordUsage;
  releaseReservation?: typeof releaseReservation;
  limiter?: RateLimiter;
  timer?: { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
};

class DeadlineError extends Error {
  constructor() {
    super("The answer took too long");
    this.name = "DeadlineError";
  }
}

const defaultLimiter = createRateLimiter(MESSAGES_PER_HOUR, 60 * 60 * 1000);

/** Ends the turn with a fixed text: the bank cannot be read. */
class NoBankData extends Error {
  constructor(readonly copy: "noBank" | "fetchExhausted") {
    super(copy);
    this.name = "NoBankData";
  }
}

type Ctx = {
  deps: ReplyDeps;
  userId: string;
  to: string;
  windowOpenAt: number | null;
  aiConsent: boolean;
  /** The daily-message consent is the current text; an older one does not cover bank reads. */
  consentCurrent: boolean;
  locale: "nl" | "en";
  usage: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cacheWriteTokens?: number;
    cacheReadTokens?: number;
  };
  reservation?: ReservationHandle;
  /** The budget gate, kept so a hold made after the deadline is still released. */
  gate?: ReturnType<ReplyDeps["budget"]>;
  /** When the oldest bank data of this turn was read. */
  dataReadAt?: number;
  /** The turn's memory: its lines go out with whatever is sent. */
  memory?: MemoryTurn;
  /** A message is on its way: the deadline no longer applies and no failure text follows. */
  sending?: boolean;
  /** The read receipt with typing dots. Never rejects; awaited before a send, so the dots cannot
   *  arrive after the answer. */
  read: Promise<void>;
  /** Aborted when the deadline passes so in-flight LLM/bank calls cancel before settlement. */
  signal: AbortSignal;
};

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new DeadlineError();
}

async function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  throwIfAborted(signal);
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason ?? new DeadlineError());
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function answerInbound(
  deps: ReplyDeps,
  userId: string,
  text: string,
  wamid?: string,
): Promise<Outcome> {
  if (!(deps.limiter ?? defaultLimiter)(userId)) return "rate-limited";

  let ctx: Ctx | undefined;
  try {
    const [settings, link] = await Promise.all([deps.repo.getSettings(), deps.repo.getLink()]);
    /* Turned off (or deleted) since the link: answer nothing, store nothing. */
    if (!settings?.enabled) return "agent-off";
    if (!link) return "window-closed";
    const opened = link.lastInboundAt ? Date.parse(link.lastInboundAt) : Number.NaN;
    const controller = new AbortController();
    ctx = {
      deps,
      userId,
      to: link.phone.replace(/\D/g, ""),
      windowOpenAt: Number.isFinite(opened) ? opened : null,
      aiConsent: link.aiConsentAt != null,
      consentCurrent: settings.consentVersion === CONSENT_VERSION,
      locale: settings?.locale ?? "nl",
      usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
      read: wamid ? showRead(deps.client, wamid, true) : Promise.resolve(),
      signal: controller.signal,
    };
    const work = converse(ctx, text);
    const timer = timerOf(deps);
    let handle: unknown;
    const deadline = new Promise<never>((_, reject) => {
      handle = timer.set(() => {
        if (ctx?.sending) return;
        const err = new DeadlineError();
        controller.abort(err);
        reject(err);
      }, DEADLINE_MS);
    });
    try {
      return await Promise.race([work, deadline]);
    } finally {
      timer.clear(handle);
      if (controller.signal.aborted) {
        // Wait for cancelled converse() to unwind before settling ctx.reservation.
        await work.catch(() => undefined);
      }
    }
  } catch (error) {
    // Type only: never the message, the question or the error text.
    await deps.repo
      .appendEvent({
        id: randomUUID(),
        channel: "whatsapp",
        type: "error",
        body: { text: kindOf(error) },
      })
      .catch(() => undefined);
    if (error instanceof WindowClosedError) return "window-closed";
    if (ctx && !ctx.sending) {
      await sendRaw(ctx, WHATSAPP_COPY[ctx.locale].failed).catch(() => undefined);
    }
    return "error";
  } finally {
    if (ctx?.gate && !ctx.reservation) {
      const late = await ctx.gate.catch(() => undefined);
      if (late?.ok) ctx.reservation = late.reservation;
    }
    if (ctx?.usage.calls) {
      const { calls: _calls, ...tokens } = ctx.usage;
      await (deps.recordUsage ?? recordUsage)(
        { userId, route: "instinct-reply", model: WHATSAPP_MODEL, ...tokens },
        ctx.reservation,
      );
    } else if (ctx?.reservation)
      await (deps.releaseReservation ?? releaseReservation)(ctx.reservation);
  }
}

async function send(ctx: Ctx, body: string, kind?: "answer"): Promise<void> {
  throwIfAborted(ctx.signal);
  await sendRaw(ctx, body, kind);
}

async function sendRaw(ctx: Ctx, text: string, kind?: "answer"): Promise<void> {
  const { deps } = ctx;
  // The answer is never cut to make room for the memory lines.
  const body = [text, ctx.memory?.lines(text.length)].filter(Boolean).join("\n");
  ctx.sending = true;
  await ctx.read;
  const { wamid } = await deps.client.sendText(ctx.to, body, ctx.windowOpenAt, deps.now());
  // The message is out: a lost record must not turn it into a failure.
  await deps.repo
    .appendEvent({
      id: randomUUID(),
      channel: "whatsapp",
      type: "message",
      body: { text: body, meta: { direction: "out", ...(kind ? { kind } : {}) } },
      dedupeKey: `wa-out:${wamid}`,
    })
    .catch(() => undefined);
}

const sendFixed = (ctx: Ctx, key: keyof (typeof WHATSAPP_COPY)["nl"]) =>
  send(ctx, WHATSAPP_COPY[ctx.locale][key]);

/** At most `max` characters, cut after a line or a sentence. */
function cutReply(text: string, max = MAX_REPLY_CHARS): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const end = Math.max(
    head.lastIndexOf("\n"),
    ...[". ", "! ", "? "].map((s) => head.lastIndexOf(s) + 1),
  );
  return head.slice(0, end > 0 ? end : max).trimEnd();
}

type BankData = {
  txs: Tx[];
  accounts: Account[];
  balances: { accountKey: string; cents: number }[];
  cuts: ReadCut[];
  /** Connected banks without data for this answer. */
  missing: string[];
  /** When the oldest of the used data was read. */
  readAt: number;
};

const timerOf = (deps: ReplyDeps): NonNullable<ReplyDeps["timer"]> =>
  deps.timer ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as never),
  };

/** One fresh read, stored for the next question. Null when it gave nothing, also when it did not
 *  end within `limitMs`: such a read is aborted and never stored. */
async function freshRead(
  ctx: Ctx,
  sessions: EbSessionRow[],
  readAt: number,
  onExpiredSession: (sessionId: string) => Promise<void>,
  limitMs?: number,
): Promise<Extract<FetchOutcome, { status: "ok" }> | null> {
  const { deps, signal } = ctx;
  const limit = new AbortController();
  const timer = timerOf(deps);
  const handle =
    limitMs === undefined
      ? undefined
      : timer.set(() => limit.abort(new Error("The bank read took too long")), limitMs);
  const both = AbortSignal.any([signal, limit.signal]);
  let bank: FetchOutcome | null;
  try {
    bank = await raceAbort(
      deps.fetchOutcome(sessions, readAt, { signal: both, onExpiredSession }),
      both,
    ).catch((err) => {
      if (signal.aborted || err instanceof DeadlineError) throw err;
      return null;
    });
  } finally {
    if (handle !== undefined) timer.clear(handle);
  }
  /* An aborted read can still settle with what it had: not a read to answer from or keep. */
  if (limit.signal.aborted) return null;
  if (!bank || bank.status !== "ok" || !bank.banks.some((b) => b.state === "ok")) return null;
  await raceAbort(storeBankCopies(deps.repo, bank.parts, readAt), signal);
  return bank;
}

/** The morning run has claimed today: the read it needs is taken. */
async function morningRunDone(ctx: Ctx, today: string): Promise<boolean> {
  const state = await raceAbort(ctx.deps.repo.getState(), ctx.signal).catch((err) => {
    if (ctx.signal.aborted) throw err;
    return null;
  });
  return state?.lastSentDate === today;
}

/** The bank data of a turn: the sealed copy, with a fresh read on top when there is none, it is
 *  old or a bank is new, and a read is left. Throws `NoBankData` when there is nothing to answer from. */
async function bankData(ctx: Ctx, today: string): Promise<BankData> {
  const { deps, signal } = ctx;
  const sessions = await raceAbort(deps.fetchSessions(ctx.userId), signal);
  if (sessions.length === 0) throw new NoBankData("noBank");
  throwIfAborted(signal);
  const now = deps.now();
  const live = sessions.filter((s) => consentLive(s.payload, s.createdAt, now));
  // No key or an unreadable row is the same as no copy.
  const stored = await raceAbort(deps.repo.listBankCopies<BankPart>(now), signal).catch((err) => {
    if (signal.aborted) throw err;
    return [];
  });
  const copies = new Map(
    stored
      .filter((c) => live.some((s) => s.sessionId === c.sessionId))
      .map((c) => [c.sessionId, { part: c.payload, readAt: Date.parse(c.fetchedAt) }]),
  );

  let fresh: Awaited<ReturnType<typeof freshRead>> = null;
  let noReadLeft = false;
  /* Judged by the last read that worked, so a bank that keeps refusing does not cost a read on
   * every question. A bank connected after that read has never been tried. */
  const newest = Math.max(-Infinity, ...[...copies.values()].map((c) => c.readAt));
  const old =
    live.length > 0 &&
    (now - newest > COPY_REFRESH_MS ||
      live.some((s) => !copies.has(s.sessionId) && Date.parse(s.createdAt) > newest));
  if (old) {
    const cap = (await morningRunDone(ctx, today)) ? CRON_FETCH_CAP : WHATSAPP_FETCH_CAP;
    if (await raceAbort(deps.repo.takeFetchBudget(today, cap), signal)) {
      throwIfAborted(signal);
      fresh = await freshRead(
        ctx,
        sessions,
        now,
        async (sessionId) => {
          copies.delete(sessionId);
          await dropBankCopy(deps.repo, sessionId);
        },
        copies.size > 0 ? COPY_READ_LIMIT_MS : undefined,
      );
    } else noReadLeft = true;
  }

  /* Per connection: the fresh read wins; a bank that refused keeps its copy. */
  const answered = fresh?.banks.filter((b) => b.state === "ok").map((b) => b.bank) ?? [];
  const fromCopy = [...copies]
    .filter(
      ([sessionId, { part }]) =>
        !fresh?.parts?.some((p) => p.sessionId === sessionId) && !answered.includes(part.bank),
    )
    .map(([, copy]) => copy);
  if (!fresh && fromCopy.length === 0)
    throw new NoBankData(noReadLeft ? "fetchExhausted" : "noBank");

  const parts = fromCopy.map((c) => c.part);
  const covered = new Set([...answered, ...parts.map((p) => p.bank)]);
  const connected = [
    ...sessions.map((s) => s.payload.aspsp),
    ...(fresh?.banks.map((b) => b.bank) ?? []),
  ];
  return {
    txs: [...(fresh?.txs ?? []), ...parts.flatMap((p) => p.txs)],
    accounts: [...(fresh?.accounts ?? []), ...parts.flatMap((p) => p.accounts)],
    balances: [...(fresh?.balances ?? []), ...parts.flatMap((p) => p.balances)],
    cuts: [...(fresh?.cuts ?? []), ...parts.flatMap((p) => p.cuts)],
    missing: [...new Set(connected)].filter((bank) => !covered.has(bank)),
    readAt: Math.min(...(fresh ? [now] : []), ...fromCopy.map((c) => c.readAt)),
  };
}

/** The bank data of a turn and the chat tools over it. Throws `NoBankData`. */
async function readBank(
  ctx: Ctx,
  today: string,
  locale: "nl" | "en",
  question: string,
  history: readonly { role: string; content: string }[],
): Promise<readonly AgentToolDefinition[]> {
  const { deps, signal } = ctx;
  const bank = await bankData(ctx, today);
  ctx.dataReadAt = bank.readAt;
  const mirror = await raceAbort(deps.repo.getMirror(), signal);
  const money = moneyFor(question, history, mirror?.businessAccounts, bank);
  return createChatTools(
    {
      asOf: today,
      locale,
      ...money,
      rules: mirror?.rules ?? [],
      subscriptionsWithoutOwnTransfers: true,
      bills: [],
      occurrences: [],
      flows: [],
      plan: null,
      dataFrom: whatsappDataFrom(today),
      /* From the day the oldest data was read: days after it are not known. */
      ...readDays(bank.readAt, today),
      // Every account here was read over those days, also one with no early payment,
      // except those the page limit cut off.
      wholeWindowRead: true,
      cuts: bank.cuts.filter((c) => money.accounts.some((a) => a.key === c.accountKey)),
      notIncluded: WHATSAPP_COPY[locale].importedNotIncluded,
      missing: bank.missing,
    },
    { only: WHATSAPP_TOOL_NAMES, accountScopeWords: true },
  );
}

/** The last day of questions and answers, without the message being answered (the
 *  webhook stored it already) and anything that arrived after it. */
async function chatHistory(ctx: Ctx, text: string) {
  const since = new Date(ctx.deps.now() - HISTORY_MS).toISOString();
  const rows = await raceAbort(ctx.deps.repo.recentChat(since, CHAT_MAX_HISTORY + 1), ctx.signal);
  const current = rows.map((m) => (m.role === "user" ? m.content : null)).lastIndexOf(text);
  return (current < 0 ? rows : rows.slice(0, current)).slice(-CHAT_MAX_HISTORY).map((m) => ({
    role: m.role,
    // Scrubbed first: a cut could leave half an identifier that no scrub recognises.
    content: scrubIdentifiers(
      m.role === "assistant" ? withoutDataTime(withoutMemoryLines(m.content)) || "Oké." : m.content,
    ).slice(0, CHAT_MAX_QUESTION_CHARS * 2),
  }));
}

function countUsage(
  ctx: Ctx,
  u: {
    inputTokens: number;
    outputTokens: number;
    cacheWriteTokens?: number;
    cacheReadTokens?: number;
  },
): void {
  const sum = ctx.usage;
  sum.calls += 1;
  sum.inputTokens += u.inputTokens;
  sum.outputTokens += u.outputTokens;
  if (u.cacheWriteTokens !== undefined)
    sum.cacheWriteTokens = (sum.cacheWriteTokens ?? 0) + u.cacheWriteTokens;
  if (u.cacheReadTokens !== undefined)
    sum.cacheReadTokens = (sum.cacheReadTokens ?? 0) + u.cacheReadTokens;
}

async function converse(ctx: Ctx, text: string): Promise<Outcome> {
  const { deps, userId } = ctx;
  // The daily-message consent must be the current version; the WhatsApp read itself is authorised
  // by the separate WhatsApp AI consent below (its line points at the consent blocks, which name the reads, the 4 a day and the 24-hour copy).
  // An outdated version: no model, bank or budget call.
  if (!ctx.consentCurrent) {
    await sendFixed(ctx, "consentOutdated");
    return "fallback";
  }
  // The bank read and the question go out only for a user who ticked that consent when linking.
  if (!ctx.aiConsent) {
    await sendFixed(ctx, "aiConsentNeeded");
    return "fallback";
  }
  throwIfAborted(ctx.signal);
  ctx.gate = deps.budget("instinct-reply", userId);
  const gate = await raceAbort(ctx.gate, ctx.signal);
  if (!gate.ok) {
    await sendFixed(ctx, "budgetRefused");
    return "fallback";
  }
  ctx.reservation = gate.reservation;

  const today = amsterdamDay(new Date(deps.now()));
  ctx.locale = detectChatLanguage(text, ctx.locale);
  const history = await chatHistory(ctx, text);
  const memory = await memoryTurn({
    llm: deps.llm,
    store: {
      listMemories: () => raceAbort(deps.repo.listMemories(), ctx.signal),
      // Writes are not raced: what they did has to be told.
      saveMemory: (m) => deps.repo.saveMemory(m),
      deleteMemory: (id) => deps.repo.deleteMemory(id),
      deleteAllMemories: () => deps.repo.deleteAllMemories(),
    },
    message: text,
    // The user's own words only: never an answer of ours.
    earlier: history.filter((m) => m.role === "user").map((m) => m.content),
    locale: ctx.locale,
    signal: ctx.signal,
    timer: deps.timer,
    onUsage: (u) => countUsage(ctx, u),
  });
  ctx.memory = memory;
  throwIfAborted(ctx.signal);
  // Only about the memory: the lines say it all, and no answering model is needed.
  if (!memory.question && memory.lines(0)) {
    await send(ctx, "");
    return "answered";
  }
  /* The bank tools join when the model first asks for one: the turn loop reads this array. */
  const tools: AgentToolDefinition[] = [];
  let bankRead = false;

  let showedBalances = false;
  const step: ChatStep = async ({ messages, noTools, forceTool }) => {
    throwIfAborted(ctx.signal);
    // A balances result with figures names what it leaves out; an error or a note does not.
    showedBalances ||= messages.some(
      (m) => m.role === "tool" && m.content.includes('"notIncluded"'),
    );
    const out = await raceAbort(
      runAssistantStep(
        {
          locale: ctx.locale,
          today,
          noTools,
          forceTool,
          messages: messages.map((m) =>
            m.role === "tool" ? { ...m, content: scrubToolContent(m.content) } : m,
          ),
        },
        {
          provider: deps.llm,
          channel: "whatsapp",
          tools: WHATSAPP_TOOL_NAMES,
          memory: memory.prompt,
          signal: ctx.signal,
          onUsage: (u) => countUsage(ctx, u),
        },
      ),
      ctx.signal,
    );
    const needsBank =
      !noTools &&
      !bankRead &&
      out.type === "tool_calls" &&
      out.calls.some((c) => WHATSAPP_TOOL_NAMES.includes(c.name));
    if (needsBank) {
      bankRead = true;
      tools.push(...(await readBank(ctx, today, ctx.locale, text, history)));
    }
    return out;
  };

  let outcome;
  try {
    outcome = await runChatTurn({
      question: text,
      history,
      tools,
      step,
      maxRounds: MAX_ROUNDS,
      trustEarlierFigures: false,
      forceToolWhenUnchecked: true,
      askForFigure: memory.amount,
    });
  } catch (error) {
    if (!(error instanceof NoBankData)) throw error;
    await sendFixed(ctx, error.copy);
    return "no-data";
  }

  if (outcome.kind === "answer") {
    const age = ctx.dataReadAt === undefined ? 0 : deps.now() - ctx.dataReadAt;
    const time =
      age > COPY_STATE_TIME_MS ? dataTimeLine(ctx.dataReadAt!, deps.now(), ctx.locale) : "";
    // The imported files sentence and the time of the data count toward the limit.
    const room =
      MAX_REPLY_CHARS -
      (showedBalances ? WHATSAPP_COPY[ctx.locale].importedNotIncluded.length + 1 : 0) -
      (time ? time.length + 1 : 0);
    const text = cutReply(outcome.text, room);
    const body = [showedBalances ? withImportNote(text, ctx.locale) : text, time]
      .filter(Boolean)
      .join("\n");
    // Memory texts stay out of the history: a deleted one must not come back.
    await send(ctx, body, memory.keepOutOfHistory ? undefined : "answer");
    return "answered";
  }
  /* "facts" are bare amounts, without a label, the scope or what is missing: an honest
   * failure reads better than that. */
  if (outcome.kind === "facts") await sendFixed(ctx, "failed");
  else await sendFixed(ctx, outcome.kind === "advice-refusal" ? "adviceRefusal" : "help");
  return "fallback";
}

/** Production wiring for one linked user's text message. Never throws. */
export async function answerLinkedText(
  db: Database,
  userId: string,
  inbound: Inbound,
): Promise<void> {
  if (inbound.kind !== "text") return;
  try {
    const client = whatsappClientFromEnv();
    const apiKey = process.env.MISTRAL_API_KEY?.trim();
    if (!client || !apiKey) return;
    const flow = createEbFlowRepository(db);
    await answerInbound(
      {
        repo: createAgentRepository(db, userId),
        fetchSessions: (id) => flow.listSessions(id, SESSION_TTL_MS),
        fetchOutcome: fetchForAgent,
        llm: createMistralProvider(apiKey, WHATSAPP_MODEL),
        budget: checkBudget,
        client,
        now: () => Date.now(),
      },
      userId,
      inbound.text,
      inbound.wamid,
    );
  } catch (error) {
    console.log(JSON.stringify({ event: "whatsapp.reply_failed", kind: kindOf(error) }));
  }
}
