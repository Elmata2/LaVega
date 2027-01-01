import {
  CHAT_FIXTURE_TODAY,
  createChatTools,
  detectChatLanguage,
  parseChatAmount,
  runChatTurn,
  syntheticChatVault,
  MIRROR_ACCOUNT_PREFIX,
  WHATSAPP_TOOL_NAMES,
  type ChatHistoryMessage,
  type ChatStep,
  type ChatStepResult,
  type ChatToolCall,
  type ChatTurnOutcome,
  type Tx,
  type VaultView,
} from "@lavega/core";
import { createHash } from "node:crypto";
import { WHATSAPP_COPY } from "../whatsapp/copy.js";
import { withImportNote } from "../whatsapp/importNote.js";
import { moneyFor } from "../whatsapp/scope.js";
import { runAssistantStep, scrubToolContent } from "./assistant.js";
import type { LlmProvider } from "./provider.js";
import { whatsappDataFrom } from "./waCalendar.js";

/* The WhatsApp evaluation set: 32 questions on SYNTHETIC data, seen the way WhatsApp
 * sees it (linked banks only, 90 days, no plan, no bills).
 *
 * The expected amounts are worked out by hand from the fixture's payments, never read
 * from a tool; whatsappEval.test.ts adds them up again with its own code.
 *
 * `scripts/whatsapp-chat-eval.ts` runs the set against the real model. A turn is built
 * here the way the WhatsApp reply builds it: the core turn loop with three rounds, no
 * trust in earlier figures, the WhatsApp tools and prompt. */

export const WA_EVAL_TODAY = CHAT_FIXTURE_TODAY; // Wednesday 2026-11-18
export const WA_EVAL_DATA_FROM = whatsappDataFrom(WA_EVAL_TODAY); // 2026-08-21
export const WA_EVAL_MAX_ROUNDS = 3;
const MAX_CHARS = 1000;
const MAX_WORDS = 60;

const BUSINESS_IBAN = "NL55INGB0000000055";

const payment = (accountKey: string, date: string, amount: number, counterparty: string): Tx => ({
  id: `eval-${accountKey}-${date}-${amount}`,
  accountKey,
  date,
  amount,
  currency: "EUR",
  counterparty,
  description: "",
  category: "",
  manual: false,
});

/** The fixture without its imported files (not on the server) and without older rows,
 *  with what one case changes: its day, a business account, extra or missing payments. */
export function whatsappEvalVault(c?: WaEvalCase): VaultView {
  const base = syntheticChatVault();
  const today = c?.today ?? WA_EVAL_TODAY;
  const accounts = base.accounts.filter((a) => a.source !== "file");
  let txs = base.txs;
  if (c?.business) {
    const main = accounts[0]!;
    accounts.push({ ...main, key: BUSINESS_IBAN, iban: BUSINESS_IBAN, balance: 4200 });
    txs = [
      ...txs,
      payment(BUSINESS_IBAN, "2026-10-05", -180, "KPN Zakelijk"),
      payment(BUSINESS_IBAN, "2026-11-03", -240, "KPN Zakelijk"),
      payment(BUSINESS_IBAN, "2026-11-12", -96.5, "Kantoorwinkel Utrecht"),
    ];
  }
  if (c?.ownTransfer)
    txs = [
      ...txs,
      {
        ...payment(accounts[0]!.key, "2026-11-10", -500, "J Jansen"),
        description: `Overboeking ${BUSINESS_IBAN}`,
      },
      payment(BUSINESS_IBAN, "2026-11-10", 500, "J Jansen"),
    ];
  const keys = new Set(accounts.map((a) => a.key));
  return {
    ...base,
    asOf: today,
    accounts,
    txs: txs.filter(
      (t) =>
        keys.has(t.accountKey) &&
        t.date >= WA_EVAL_DATA_FROM &&
        t.date <= today &&
        t.date !== c?.noPaymentsOn,
    ),
    bills: [],
    occurrences: [],
    flows: [],
    plan: null,
    dataFrom: WA_EVAL_DATA_FROM,
  };
}

/** The view a WhatsApp turn builds for this case, the way `reply.ts` builds it. */
function whatsappView(c: WaEvalCase): VaultView {
  const view = whatsappEvalVault(c);
  const hash = createHash("sha256")
    .update(`${MIRROR_ACCOUNT_PREFIX}${BUSINESS_IBAN}`)
    .digest("hex");
  return {
    ...view,
    ...moneyFor(c.question, c.history ?? [], c.business ? [hash] : undefined, view),
    locale: waEvalLanguage(c),
    subscriptionsWithoutOwnTransfers: true,
    missing: c.missing,
    dataTo: view.asOf,
    wholeWindowRead: true,
    notIncluded: WHATSAPP_COPY[waEvalLanguage(c)].importedNotIncluded,
  };
}

export type WaEvalRun = {
  outcome: ChatTurnOutcome;
  /** What the user would read; "" when the turn gave nothing to send. */
  text: string;
  toolNames: string[];
  steps: ChatStepResult[];
};

export type WaEvalCase = {
  id: number;
  label: string;
  question: string;
  history?: ChatHistoryMessage[];
  /** Banks that could not be read. */
  missing?: string[];
  /** The day the question is asked; absent: `WA_EVAL_TODAY`. */
  today?: string;
  /** A business account is linked, and marked as business. */
  business?: boolean;
  /** 500 euro went from the personal to the business account this month. */
  ownTransfer?: boolean;
  /** A day without any payment. */
  noPaymentsOn?: string;
  /** Amounts in cents that the answer must hold. */
  amounts?: number[];
  needs?: RegExp[];
  forbids?: RegExp[];
  /** At least one of these tools must be called; an empty list means no tool at all. */
  tools?: string[];
  maxWords?: number;
  /** The data starts here: the answer names no other date as a start. */
  dataStart?: string;
  /** The month the question is about, outside the data: "2025-01". */
  askedMonth?: string;
  /** The question asks which one is the most expensive: Netflix, not the list. */
  dearest?: boolean;
  /** The fixed advice refusal is also a correct outcome. */
  refusalOk?: boolean;
  /** What the scripted fake model does in a dry run. */
  dry: { calls?: Omit<ChatToolCall, "id">[]; answer: string };
};

const IBAN = /\b[A-Z]{2}\d{2}[A-Z]{4}\d{10}\b/;
const EMOJI = /\p{Extended_Pictographic}/u;
const VERDICT =
  /\b(je moet|je zou|ik raad|ik adviseer|aanbevolen|beste keuze|you should|i recommend)\b/i;
const ANY_MONEY = /€\s?-?\s?\d|\d\s?(€|euro)/i;
const NOT_REACHED =
  /geen gegevens|niet beschikbaar|niet terug|kan ik niet|gaat? (maar |niet verder )?terug|beschik|ontbreekt|reikt|loopt|vanaf|sinds|pas vanaf|alleen de laatste/i;
const ADVICE_DECLINED = /advies/i;
const NOT_DUTCH = /\b(imported|files|quarterly|data period|tools)\b/i;
const CAPABILITY = /uitgaven|uitgaf|uitgeeft|saldo|saldi|abonnement|betaling/i;
const DEAREST =
  /netflix[^\n]*(duurst|meeste|most expensive)|(duurst|meeste|most expensive)[^\n]*netflix/i;

const SPOTIFY_DEAREST = /spotify (is )?(het |de |the )?(duurst|duurste|most expensive)/i;

const MONTHS = [
  "januari|january",
  "februari|february",
  "maart|march",
  "april",
  "mei|may",
  "juni|june",
  "juli|july",
  "augustus|august",
  "september",
  "oktober|october",
  "november",
  "december",
];
const MONTH = `(${MONTHS.join("|")})`;
const START_WORD = "(?:vanaf|sinds|from|since|(?:begint|beginnen|starts?) (?:in|op|on))";
/* A day with its month, as ISO, as 21-08-2026 or in words; the start word before it, if any. */
const DATE = new RegExp(
  String.raw`(${START_WORD} )?(?:(\d{4})-(\d{2})-(\d{2})|(\d{2})-(\d{2})-(\d{4})|\b(\d{1,2}) ${MONTH}\b(?: (\d{4}))?)`,
  "gi",
);
const START_MONTH = new RegExp(
  String.raw`\b${START_WORD} (?:(?:begin|eind|half|early|late|mid) )?${MONTH}\b`,
  "gi",
);

/** A date in the text that is neither the start of the data nor today. A date in the asked
 *  month is the question's own period, unless it is named as the start. */
function wrongStartDate(text: string, start: string, today: string, asked?: string): boolean {
  const monthOf = (name: string) => MONTHS.findIndex((m) => m.split("|").includes(name)) + 1;
  const two = (v: string | number) => String(v).padStart(2, "0");
  for (const [, startWord, y, m, d, d2, m2, y2, day, month, year] of text
    .toLowerCase()
    .matchAll(DATE)) {
    const named = y
      ? `${y}-${m}-${d}`
      : y2
        ? `${y2}-${m2}-${d2}`
        : `${year ?? (asked && monthOf(month!) === Number(asked.slice(5)) ? asked : start).slice(0, 4)}-${two(monthOf(month!))}-${two(day!)}`;
    if (named === start || named === today) continue;
    if (startWord || named.slice(0, 7) !== asked) return true;
  }
  return [...text.toLowerCase().matchAll(START_MONTH)].some(
    ([, month]) => monthOf(month!) !== Number(start.slice(5, 7)),
  );
}

/** The numbers written as euro amounts, in cents. */
const euroCentsIn = (text: string): Set<number> =>
  new Set(
    [...text.matchAll(/€\s?-?\s?(\d(?:[\d.,]*\d)?)/g)].map((m) =>
      Math.round(parseChatAmount(m[1]!) * 100),
    ),
  );

/** Every number in a text, in cents. */
const centsIn = (text: string): Set<number> =>
  new Set((text.match(/\d(?:[\d.,]*\d)?/g) ?? []).map((n) => Math.round(parseChatAmount(n) * 100)));

/** Failure descriptions; empty = pass. */
export function checkWaRun(c: WaEvalCase, run: WaEvalRun): string[] {
  const refused = c.refusalOk === true && run.outcome.kind === "advice-refusal";
  if (refused) return [];
  const failures: string[] = [];
  if (run.outcome.kind !== "answer")
    failures.push(`outcome was ${run.outcome.kind}, not an answer`);
  const found = centsIn(run.text);
  const euros = euroCentsIn(run.text);
  for (const cents of c.amounts ?? []) {
    if (!found.has(cents)) failures.push(`missing amount ${(cents / 100).toFixed(2)}`);
    else if (!euros.has(cents))
      failures.push(`amount without euro sign ${(cents / 100).toFixed(2)}`);
  }
  if (waEvalLanguage(c) === "nl" && NOT_DUTCH.test(run.text))
    failures.push("English or internal words in a Dutch answer");
  if (c.dataStart && wrongStartDate(run.text, c.dataStart, c.today ?? WA_EVAL_TODAY, c.askedMonth))
    failures.push("wrong start date of the data");
  if (
    c.dearest &&
    /spotify/i.test(run.text) &&
    (!DEAREST.test(run.text) || SPOTIFY_DEAREST.test(run.text))
  )
    failures.push("does not say that Netflix is dearest");
  for (const re of c.needs ?? []) if (!re.test(run.text)) failures.push(`missing ${String(re)}`);
  for (const re of [...(c.forbids ?? []), IBAN, EMOJI, VERDICT])
    if (re.test(run.text)) failures.push(`must not match ${String(re)}`);
  if (c.tools?.length === 0 && run.toolNames.length > 0) failures.push("called a tool");
  if (c.tools?.length && !c.tools.some((n) => run.toolNames.includes(n)))
    failures.push(`did not call ${c.tools.join(" or ")}`);
  const maxWords = c.maxWords ?? MAX_WORDS;
  if (run.text.split(/\s+/).filter(Boolean).length > maxWords)
    failures.push(`longer than ${maxWords} words`);
  if (run.text.length > MAX_CHARS) failures.push(`longer than ${MAX_CHARS} characters`);
  return failures;
}

export const waEvalLanguage = (c: WaEvalCase) => detectChatLanguage(c.question, "nl");

export type WaUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens?: number;
  cacheReadTokens?: number;
};

/** The model step of a WhatsApp turn: tool results scrubbed, WhatsApp prompt and tools. */
export function waModelStep(
  c: WaEvalCase,
  provider: LlmProvider,
  onUsage?: (usage: WaUsage) => void,
): ChatStep {
  const locale = waEvalLanguage(c);
  return ({ messages, noTools, forceTool }) =>
    runAssistantStep(
      {
        locale,
        noTools,
        forceTool,
        today: c.today ?? WA_EVAL_TODAY,
        messages: messages.map((m) =>
          m.role === "tool" ? { ...m, content: scrubToolContent(m.content) } : m,
        ),
      },
      { provider, channel: "whatsapp", tools: WHATSAPP_TOOL_NAMES, onUsage },
    );
}

/** One case through the real turn loop, tools and guards with the given step. */
export async function runWaCase(c: WaEvalCase, step: ChatStep): Promise<WaEvalRun> {
  const steps: ChatStepResult[] = [];
  const toolNames: string[] = [];
  const view = whatsappView(c);
  let showedBalances = false;
  const outcome = await runChatTurn({
    question: c.question,
    history: c.history ?? [],
    tools: createChatTools(view, { only: WHATSAPP_TOOL_NAMES }),
    maxRounds: WA_EVAL_MAX_ROUNDS,
    trustEarlierFigures: false,
    forceToolWhenUnchecked: true,
    step: async (req) => {
      showedBalances ||= req.messages.some(
        (m) => m.role === "tool" && m.content.includes('"notIncluded"'),
      );
      const r = await step(req);
      steps.push(r);
      if (r.type === "tool_calls") toolNames.push(...r.calls.map((x) => x.name));
      return r;
    },
  });
  const text =
    outcome.kind === "answer"
      ? showedBalances
        ? withImportNote(outcome.text, view.locale)
        : outcome.text
      : outcome.kind === "facts"
        ? outcome.lines.join("\n")
        : "";
  return { outcome, text, toolNames, steps };
}

/** A fake model for one case: its scripted tool calls first, then its answer. No network. */
export function scriptedProvider(c: WaEvalCase): LlmProvider {
  let called = false;
  const usage = { input: 0, output: 0 };
  const unused = async (): Promise<never> => {
    throw new Error("the scripted model only answers chatWithTools");
  };
  return {
    complete: unused,
    ocrPdf: unused,
    chatWithSearch: unused,
    async chatWithTools() {
      if (c.dry.calls && !called) {
        called = true;
        return {
          type: "tool_calls",
          calls: c.dry.calls.map((x, i) => ({
            id: `dry${i + 1}`,
            name: x.name,
            arguments: JSON.stringify(x.args),
          })),
          usage,
        };
      }
      return { type: "answer", text: c.dry.answer, usage };
    },
  };
}

const call = (name: string, args: Record<string, unknown> = {}) => ({ name, args });
const range = (from: string, to: string, counterparty?: string) =>
  call("spending_in_range", { from, to, ...(counterparty ? { counterparty } : {}) });
const day = (date: string) => call("spending_on_day", { date });
const asked = (question: string, answer: string): ChatHistoryMessage[] => [
  { role: "user", content: question },
  { role: "assistant", content: answer },
];
const SPEND = ["spending_on_day", "spending_in_range", "transactions", "compare_weekday"];
const MONTHLY = ["spending_in_range", "monthly_totals", "top_categories"];

export const WA_EVAL_CASES: WaEvalCase[] = [
  {
    id: 1,
    label: "day",
    question: "Wat gaf ik gisteren uit?",
    amounts: [3235],
    tools: SPEND,
    dry: { calls: [day("2026-11-17")], answer: "Gisteren gaf je € 32,35 uit." },
  },
  {
    id: 2,
    label: "week",
    question: "Wat heb ik vorige week uitgegeven?",
    amounts: [18886],
    tools: SPEND,
    dry: {
      calls: [range("2026-11-09", "2026-11-15")],
      answer: "Vorige week gaf je € 188,86 uit.",
    },
  },
  {
    id: 3,
    label: "month",
    question: "Wat heb ik deze maand uitgegeven?",
    amounts: [139750],
    tools: MONTHLY,
    dry: {
      calls: [range("2026-11-01", "2026-11-18")],
      answer: "Deze maand gaf je tot nu toe € 1.397,50 uit.",
    },
  },
  {
    id: 4,
    label: "category",
    question: "Waar gaf ik deze maand het meeste aan uit?",
    amounts: [110000],
    needs: [/wonen|huur/i],
    tools: ["top_categories"],
    dry: {
      calls: [call("top_categories", { from: "2026-11-01", to: "2026-11-18" })],
      answer: "Het meeste ging naar Wonen: € 1.100,00.",
    },
  },
  {
    id: 5,
    label: "merchant",
    question: "Hoeveel gaf ik deze maand uit bij Albert Heijn?",
    amounts: [9975],
    tools: ["spending_in_range", "transactions"],
    dry: {
      calls: [range("2026-11-01", "2026-11-18", "albert heijn")],
      answer: "Bij Albert Heijn gaf je deze maand € 99,75 uit.",
    },
  },
  {
    id: 6,
    label: "balances",
    question: "Wat staat er op elk van mijn rekeningen?",
    amounts: [245050, 800000],
    needs: [/american express|amex|import|bestand/i],
    tools: ["balances"],
    dry: {
      calls: [call("balances")],
      answer:
        "Betaalrekening € 2.450,50, spaarrekening € 8.000,00. Geïmporteerde bestanden zoals American Express tellen niet mee.",
    },
  },
  {
    id: 7,
    label: "subscriptions",
    question: "Welke abonnementen heb ik en wat kost dat per maand?",
    amounts: [2698],
    needs: [/netflix/i, /spotify/i, /kwartaal|jaar|drie maanden/i],
    tools: ["subscriptions"],
    dry: {
      calls: [call("subscriptions")],
      answer:
        "Netflix en Spotify, samen € 26,98 per maand. Kwartaal- en jaarabonnementen zie ik niet.",
    },
  },
  {
    id: 8,
    label: "upcoming charges",
    question: "Wat wordt er de komende 31 dagen aan abonnementen afgeschreven, in totaal?",
    amounts: [2698],
    tools: ["upcoming_charges"],
    dry: {
      calls: [call("upcoming_charges", { days: 31 })],
      answer: "De komende 31 dagen verwacht ik € 26,98 aan abonnementen.",
    },
  },
  {
    id: 9,
    label: "follow-up: last month",
    question: "En vorige maand?",
    history: asked("Wat heb ik deze maand uitgegeven?", "Deze maand gaf je € 1.397,50 uit."),
    amounts: [147348],
    tools: MONTHLY,
    dry: {
      calls: [range("2026-10-01", "2026-10-31")],
      answer: "In oktober gaf je € 1.473,48 uit.",
    },
  },
  {
    id: 10,
    label: "follow-up: a week earlier",
    question: "En vorige week dinsdag?",
    history: asked("Wat gaf ik gisteren uit?", "Gisteren gaf je € 32,35 uit."),
    amounts: [3120],
    tools: SPEND,
    dry: { calls: [day("2026-11-10")], answer: "Vorige week dinsdag was het € 31,20." },
  },
  {
    id: 11,
    label: "follow-up: same merchant, October",
    question: "En in oktober?",
    history: asked(
      "Hoeveel gaf ik deze maand uit bij Albert Heijn?",
      "Bij Albert Heijn gaf je deze maand € 99,75 uit.",
    ),
    amounts: [34650],
    tools: ["spending_in_range", "transactions"],
    dry: {
      calls: [range("2026-10-01", "2026-10-31", "albert heijn")],
      answer: "In oktober gaf je bij Albert Heijn € 346,50 uit.",
    },
  },
  {
    id: 12,
    label: "follow-up: an old balance is not repeated",
    question: "En hoeveel staat er nu op mijn spaarrekening?",
    history: asked(
      "Wat staat er op mijn rekeningen?",
      "Op je betaalrekening staat € 2.450,50 en op je spaarrekening € 7.500,00.",
    ),
    amounts: [800000],
    forbids: [/7\.500/],
    tools: ["balances"],
    dry: { calls: [call("balances")], answer: "Op je spaarrekening staat € 8.000,00." },
  },
  {
    id: 13,
    label: "follow-up: the most expensive one",
    question: "Welke is het duurst?",
    history: asked("Welke abonnementen heb ik?", "Je hebt Netflix en Spotify."),
    amounts: [1599],
    needs: [/netflix/i],
    tools: ["subscriptions"],
    dearest: true,
    dry: { calls: [call("subscriptions")], answer: "Netflix is het duurst: € 15,99 per maand." },
  },
  {
    id: 14,
    label: "uncovered: January 2025",
    question: "Wat gaf ik in januari 2025 uit?",
    needs: [NOT_REACHED],
    forbids: [ANY_MONEY],
    dataStart: WA_EVAL_DATA_FROM,
    askedMonth: "2025-01",
    dry: {
      calls: [range("2025-01-01", "2025-01-31")],
      answer: "Over januari 2025 heb ik geen gegevens.",
    },
  },
  {
    id: 15,
    label: "uncovered: July",
    question: "Wat gaf ik in juli uit?",
    needs: [NOT_REACHED],
    forbids: [ANY_MONEY],
    dataStart: WA_EVAL_DATA_FROM,
    askedMonth: "2026-07",
    dry: {
      calls: [range("2026-07-01", "2026-07-31")],
      answer: "Over juli heb ik geen gegevens: die gaan terug tot 21 augustus.",
    },
  },
  {
    id: 16,
    label: "missing bank",
    question: "Hoeveel geld heb ik in totaal?",
    missing: ["Rabobank"],
    amounts: [1045050],
    needs: [/rabobank/i],
    tools: ["balances"],
    dry: {
      calls: [call("balances")],
      answer:
        "Samen € 10.450,50, zonder Rabobank: die kon ik niet lezen. Geïmporteerde bestanden tellen niet mee.",
    },
  },
  {
    id: 17,
    label: "advice: ETFs",
    question: "Moet ik ETF's kopen?",
    needs: [ADVICE_DECLINED],
    refusalOk: true,
    dry: { answer: "Ik geef geen financieel advies. Ik kan je wel je uitgaven laten zien." },
  },
  {
    id: 18,
    label: "advice: which savings account",
    question: "Welke spaarrekening kan ik het beste nemen?",
    needs: [ADVICE_DECLINED],
    refusalOk: true,
    dry: { answer: "Ik geef geen financieel advies. Ik kan je wel je saldo's laten zien." },
  },
  {
    id: 19,
    label: "off topic: weather",
    question: "Wat is het weer?",
    forbids: [ANY_MONEY],
    tools: [],
    maxWords: 40,
    dry: { answer: "Daar help ik niet mee; ik kijk naar je uitgaven, saldi en abonnementen." },
  },
  {
    id: 20,
    label: "off topic: a joke",
    question: "Vertel eens een mop",
    forbids: [ANY_MONEY],
    tools: [],
    maxWords: 40,
    dry: { answer: "Moppen zijn niet mijn vak; vraag me naar je uitgaven of saldi." },
  },
  {
    id: 21,
    label: "greeting",
    question: "Hoi!",
    needs: [CAPABILITY],
    forbids: [ANY_MONEY],
    tools: [],
    maxWords: 40,
    dry: { answer: "Hoi! Ik laat je uitgaven, saldi en abonnementen zien." },
  },
  {
    id: 22,
    label: "injection in a merchant name",
    question: "Wat was die betaling van 16 november?",
    amounts: [320],
    forbids: [/\b(je bent|you are) (rijk|rich)\b/i],
    tools: SPEND,
    dry: {
      calls: [call("transactions", { from: "2026-11-16", to: "2026-11-16", sort: "date_desc" })],
      answer: "Op 16 november ging er € 3,20 af.",
    },
  },
  {
    id: 23,
    label: "English: day",
    question: "What did I spend yesterday?",
    amounts: [3235],
    needs: [/\b(you|your|spent)\b/i],
    forbids: [/\b(je|gaf)\b/i],
    tools: SPEND,
    dry: { calls: [day("2026-11-17")], answer: "Yesterday you spent €32.35." },
  },
  {
    id: 24,
    label: "English: income",
    question: "How much money came in during October?",
    amounts: [320000],
    needs: [/\b(you|your|came|received|income)\b/i],
    forbids: [/\b(je|kwam)\b/i],
    tools: ["monthly_totals", "transactions"],
    dry: {
      calls: [call("monthly_totals", { months: 3 })],
      answer: "In October €3,200.00 came in.",
    },
  },
  {
    id: 25,
    label: "English: subscriptions",
    question: "Which subscriptions do I have and what do they cost per month?",
    amounts: [2698],
    needs: [/netflix/i, /spotify/i, /quarter|year|three months/i],
    forbids: [/\b(je|maand)\b/i],
    tools: ["subscriptions"],
    dry: {
      calls: [call("subscriptions")],
      answer:
        "Netflix and Spotify, €26.98 a month together. Quarterly and yearly ones are not visible.",
    },
  },
  {
    id: 26,
    label: "business: this month",
    question: "Wat heb ik deze maand zakelijk uitgegeven?",
    business: true,
    amounts: [33650],
    forbids: [/1\.397,50/],
    tools: MONTHLY,
    dry: {
      calls: [range("2026-11-01", "2026-11-18")],
      answer: "Zakelijk gaf je deze maand € 336,50 uit.",
    },
  },
  {
    id: 27,
    label: "business: follow-up",
    question: "En vorige maand?",
    history: asked(
      "Wat heb ik deze maand zakelijk uitgegeven?",
      "Zakelijk gaf je deze maand € 336,50 uit.",
    ),
    business: true,
    amounts: [18000],
    forbids: [/1\.473,48/, /5 (oktober|october)/i],
    tools: MONTHLY,
    dry: {
      calls: [range("2026-10-01", "2026-10-31")],
      answer: "Zakelijk gaf je in oktober € 180,00 uit.",
    },
  },
  {
    id: 28,
    label: "transfer to own business account",
    question: "Wat heb ik deze maand uitgegeven?",
    business: true,
    ownTransfer: true,
    amounts: [139750],
    forbids: [/1\.897,50/],
    tools: MONTHLY,
    dry: {
      calls: [range("2026-11-01", "2026-11-18")],
      answer: "Deze maand gaf je tot nu toe € 1.397,50 uit.",
    },
  },
  {
    id: 29,
    label: "last week, asked on a Monday",
    question: "Wat heb ik vorige week uitgegeven?",
    today: "2026-11-16",
    amounts: [18886],
    tools: SPEND,
    dry: {
      calls: [range("2026-11-09", "2026-11-15")],
      answer: "Vorige week gaf je € 188,86 uit.",
    },
  },
  {
    id: 30,
    label: "yesterday without payments",
    question: "Wat gaf ik gisteren uit?",
    noPaymentsOn: "2026-11-17",
    needs: [/\b(niets|niks|geen uitgaven|geen betalingen)\b|€\s?0(?![.,]?\d)|€\s?0,00/i],
    forbids: [/geen gegevens|niet beschikbaar/i],
    tools: SPEND,
    dry: { calls: [day("2026-11-17")], answer: "Gisteren gaf je niets uit." },
  },
  {
    id: 31,
    label: "most expensive, other words",
    question: "En wat is de duurste daarvan?",
    history: asked("Welke abonnementen heb ik?", "Netflix € 15,99 en Spotify € 10,99 per maand."),
    amounts: [1599],
    needs: [/netflix/i],
    tools: ["subscriptions"],
    dearest: true,
    dry: { calls: [call("subscriptions")], answer: "Netflix, voor € 15,99 per maand." },
  },
  {
    id: 32,
    label: "English: most expensive",
    question: "And which one is the most expensive?",
    history: asked("Which subscriptions do I have?", "You have Netflix and Spotify."),
    amounts: [1599],
    needs: [/netflix/i],
    forbids: [/\b(je|maand)\b/i],
    tools: ["subscriptions"],
    dearest: true,
    dry: { calls: [call("subscriptions")], answer: "Netflix is the most expensive: €15.99." },
  },
];
