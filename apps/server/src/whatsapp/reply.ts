import { randomUUID } from "node:crypto";
import {
  amsterdamDay,
  CHAT_MAX_HISTORY,
  CHAT_MAX_QUESTION_CHARS,
  createChatTools,
  detectChatLanguage,
  runChatTurn,
  scrubIdentifiers,
  WHATSAPP_TOOL_NAMES,
  type AgentToolDefinition,
  type ChatStep,
  type ChatToolCall,
} from "@lavega/core";
import {
  createAgentRepository,
  createEbFlowRepository,
  type AgentRepository,
  type Database,
} from "@lavega/database";
import { SESSION_TTL_MS } from "../eb-routes.js";
import { CONSENT_VERSION } from "../instinctConsent.js";
import {
  checkBudget,
  recordUsage,
  releaseReservation,
  type ReservationHandle,
} from "../agent/budget.js";
import { runAssistantStep, scrubToolContent } from "../agent/assistant.js";
import { WHATSAPP_FETCH_CAP, type EbSessionRow } from "../agent/instinct.js";
import { createMistralProvider } from "../agent/mistral.js";
import { WHATSAPP_MODEL } from "../agent/models.js";
import type { LlmProvider } from "../agent/provider.js";
import { createRateLimiter, type RateLimiter } from "../agent/rateLimit.js";
import { fetchForAgent } from "../agent/unattendedFetch.js";
import { whatsappDataFrom } from "../agent/waCalendar.js";
import { kindOf } from "../agent/errors.js";
import {
  showRead,
  WindowClosedError,
  whatsappClientFromEnv,
  type WhatsAppClient,
} from "./client.js";
import { WHATSAPP_COPY } from "./copy.js";
import { withImportNote } from "./importNote.js";
import {
  MEMORY_TOOL_NAMES,
  MEMORY_TOOL_SCHEMAS,
  memoryTools,
  withoutMemoryLines,
} from "./memory.js";
import { moneyFor } from "./scope.js";
import type { Inbound } from "./webhook.js";

/* The two-way answer path: the app chat's engine (`runChatTurn`) with a server-side step.
 * The privacy line runs through here:
 *  - bank data is read into memory for this one turn, only when the model first asks for a
 *    tool, and only the chat tools look at it;
 *  - the model sees the scrubbed question and history, today's date and the tool results:
 *    names, amounts, balances and dates, never an IBAN, an account key, a description, the
 *    phone number, the user id or the email;
 *  - what the user asked to remember goes with every question; the model can only save
 *    words of the current message, and only before it has seen bank data (memory.ts);
 *  - the model writes the text; every amount in it must come from a tool result of this
 *    turn or from the question, and advice is refused (core's guards).
 * Nothing here logs a question, an answer, a prompt or a figure, and `answerInbound` never
 * throws: the webhook's dedupe key would make a retry useless. */

/** One deadline over the whole answer: the model calls and a bank read. */
export const DEADLINE_MS = 30_000;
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
  /** The turn's memory: its lines go out with whatever is sent. */
  memory?: ReturnType<typeof memoryTools>;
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
    const timer = deps.timer ?? {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (h) => clearTimeout(h as never),
    };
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
  const notice = ctx.memory?.notice() ?? "";
  const body = notice
    ? [cutReply(text, MAX_REPLY_CHARS - notice.length - 1), notice].filter(Boolean).join("\n")
    : text;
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

/** The one bank read of a turn, and the chat tools over it. Throws `NoBankData`. */
async function readBank(
  ctx: Ctx,
  today: string,
  locale: "nl" | "en",
  question: string,
  history: readonly { role: string; content: string }[],
): Promise<readonly AgentToolDefinition[]> {
  const { deps, userId, signal } = ctx;
  const sessions = await raceAbort(deps.fetchSessions(userId), signal);
  if (sessions.length === 0) throw new NoBankData("noBank");
  throwIfAborted(signal);
  if (!(await raceAbort(deps.repo.takeFetchBudget(today, WHATSAPP_FETCH_CAP), signal)))
    throw new NoBankData("fetchExhausted");
  throwIfAborted(signal);
  const bank = await raceAbort(deps.fetchOutcome(sessions, deps.now(), { signal }), signal).catch(
    (err) => {
      if (signal.aborted || err instanceof DeadlineError) throw err;
      return null;
    },
  );
  if (!bank || bank.status !== "ok" || !bank.banks.some((b) => b.state === "ok"))
    throw new NoBankData("noBank");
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
      // Read just now: a day without bookings up to today had none.
      dataTo: today,
      // Every account here was read over those days, also one with no early payment,
      // except those the page limit cut off.
      wholeWindowRead: true,
      cuts: bank.cuts?.filter((c) => money.accounts.some((a) => a.key === c.accountKey)),
      notIncluded: WHATSAPP_COPY[locale].importedNotIncluded,
      missing: bank.banks.filter((b) => b.state !== "ok").map((b) => b.bank),
    },
    { only: WHATSAPP_TOOL_NAMES },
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
      m.role === "assistant" ? withoutMemoryLines(m.content) || "Oké." : m.content,
    ).slice(0, CHAT_MAX_QUESTION_CHARS * 2),
  }));
}

async function converse(ctx: Ctx, text: string): Promise<Outcome> {
  const { deps, userId } = ctx;
  // The daily-message consent must be the current version; the WhatsApp read itself is authorised
  // by the separate WhatsApp AI consent below (its text names the read and the cap of 3 a day).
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
  const memory = memoryTools({
    store: deps.repo,
    message: text,
    locale: ctx.locale,
    memories: await raceAbort(deps.repo.listMemories(), ctx.signal),
  });
  ctx.memory = memory;
  /* The bank tools join when the model first asks for one: the turn loop reads this array. */
  const tools: AgentToolDefinition[] = [...memory.tools];
  let bankRead = false;
  /* The memory calls of the latest round, run by hand when the bank read ends the turn. */
  let pending: ChatToolCall[] = [];

  let showedBalances = false;
  const step: ChatStep = async ({ messages, noTools, forceTool }) => {
    throwIfAborted(ctx.signal);
    memory.observe(messages);
    // A balances result with figures names what it leaves out; an error or a note does not.
    showedBalances ||= messages.some(
      (m) => m.role === "tool" && m.content.includes('"notIncluded"'),
    );
    const out = await raceAbort(
      runAssistantStep(
        {
          locale: ctx.locale,
          today,
          // "Wat weet je van mij?" is answered from the list: no tool, so no bank.
          noTools: noTools || memory.listQuestion,
          forceTool: forceTool && !memory.listQuestion,
          messages: messages.map((m) =>
            m.role === "tool" ? { ...m, content: scrubToolContent(m.content) } : m,
          ),
        },
        {
          provider: deps.llm,
          channel: "whatsapp",
          tools: WHATSAPP_TOOL_NAMES,
          // A forced call is a forced lookup.
          extraTools: forceTool ? [] : MEMORY_TOOL_SCHEMAS,
          memory: memory.prompt,
          signal: ctx.signal,
          onUsage: (u) => {
            const sum = ctx.usage;
            sum.calls += 1;
            sum.inputTokens += u.inputTokens;
            sum.outputTokens += u.outputTokens;
            if (u.cacheWriteTokens !== undefined)
              sum.cacheWriteTokens = (sum.cacheWriteTokens ?? 0) + u.cacheWriteTokens;
            if (u.cacheReadTokens !== undefined)
              sum.cacheReadTokens = (sum.cacheReadTokens ?? 0) + u.cacheReadTokens;
          },
        },
      ),
      ctx.signal,
    );
    const needsBank =
      !noTools &&
      !bankRead &&
      out.type === "tool_calls" &&
      out.calls.some((c) => WHATSAPP_TOOL_NAMES.includes(c.name));
    pending =
      out.type === "tool_calls" ? out.calls.filter((c) => MEMORY_TOOL_NAMES.includes(c.name)) : [];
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
      writeTools: MEMORY_TOOL_NAMES,
      noDataIsFine: memory.noDataIsFine,
    });
  } catch (error) {
    if (!(error instanceof NoBankData)) throw error;
    for (const c of pending) await memory.tools.find((t) => t.name === c.name)?.handler(c.args);
    await sendFixed(ctx, error.copy);
    return "no-data";
  }

  if (outcome.kind === "answer") {
    const answer = memory.clean(outcome.text);
    // The memory lines and the imported files sentence count toward the limit.
    const notice = memory.notice();
    const max = MAX_REPLY_CHARS - (notice ? notice.length + 1 : 0);
    const room = max - WHATSAPP_COPY[ctx.locale].importedNotIncluded.length - 1;
    const body = showedBalances
      ? withImportNote(cutReply(answer, room), ctx.locale)
      : cutReply(answer, max);
    // A list of memories stays out of the history: a deleted one must not come back.
    await send(ctx, body, memory.listQuestion ? undefined : "answer");
    return "answered";
  }
  /* Saved or deleted, and no words from the model: the line says it. */
  if (outcome.kind === "no-answer" && memory.notice()) {
    await send(ctx, "", "answer");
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
