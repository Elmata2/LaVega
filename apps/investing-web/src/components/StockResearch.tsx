import { useChat, type Chat } from "@ai-sdk/react";
import type { CompanyFundamentals, SignalsSnapshot } from "@lavega/core";
import type { UIMessage } from "ai";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AgentMessageText } from "./AgentMessageText.js";
import { FairValueCard } from "./FairValueCard.js";
import { ResearchSkillPresets } from "./ResearchSkillPresets.js";
import {
  resolvePresetPersona,
  type ResearchPreset,
  type ResearchPresetContext,
} from "../lib/researchPresets.js";
import {
  createStockResearchChat,
  parseResearchError,
  researchAmount,
  researchPercent,
  streamResearchStock,
  type StockJudgment,
  type StockResearchReport,
} from "../lib/stockResearch.js";
import { Button } from "@lavega/ui";
import { Card, CardContent, CardHeader, CardTitle } from "@lavega/ui";
import { Input } from "@lavega/ui";

const LENSES: Record<string, string> = {
  warren_buffett: "Business quality & lasting value",
  charlie_munger: "Quality, incentives & failure risk",
  bill_ackman: "Cash generation & value unlock",
  ben_graham: "Value & margin of safety",
  peter_lynch: "Growth at a reasonable price",
  stanley_druckenmiller: "Growth, momentum & macro risks",
};

function signalLabel(signal: StockJudgment["signal"]) {
  return signal === "no_view" ? "No view" : signal[0]!.toUpperCase() + signal.slice(1);
}

function MarketSignals({ signals }: { signals: SignalsSnapshot }) {
  const trades = signals.insiderTrades.slice(0, 4);
  return (
    <div className="mt-5 border-t border-border pt-5" aria-label="Earnings and insider signals">
      <h3 className="text-sm font-semibold">Earnings and insider activity</h3>
      {signals.status === "unavailable" ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Signals are unavailable{signals.reason ? `: ${signals.reason}` : "."}
        </p>
      ) : (
        <div className="mt-3 space-y-2 text-sm">
          <p>
            <span className="text-muted-foreground">Next earnings: </span>
            {signals.earnings?.reportDate ?? "Unavailable"}
            {signals.earnings?.epsEstimate != null
              ? ` · EPS estimate ${signals.earnings.epsEstimate.toFixed(2)}`
              : ""}
            {signals.earnings ? ` · ${signals.earnings.source}` : ""}
          </p>
          {trades.length === 0 ? (
            <p className="text-muted-foreground">No recent SEC Form 4 insider trades.</p>
          ) : (
            <ul className="space-y-1">
              {trades.map((trade) => (
                <li key={`${trade.filingUrl}-${trade.kind}`} className="flex flex-wrap gap-x-2">
                  <span className="font-semibold capitalize">{trade.kind}</span>
                  <span>{trade.insiderName ?? "Insider"}</span>
                  <span className="text-muted-foreground">
                    {[
                      trade.role,
                      trade.dollarValue == null
                        ? null
                        : `$${Math.round(trade.dollarValue).toLocaleString()}`,
                      trade.filedAt,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <a
                    className="text-accent underline-offset-2 hover:underline"
                    href={trade.filingUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    SEC filing
                  </a>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Free primary sources: {signals.sources.join(", ") || "none answered"}.
            {signals.problems.length > 0 ? ` Missing: ${signals.problems.join("; ")}.` : ""}
          </p>
        </div>
      )}
    </div>
  );
}

function FollowUpSuggestions({
  questions,
  onPick,
}: {
  questions: string[];
  onPick: (question: string) => void;
}) {
  if (questions.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold text-muted-foreground">Suggested follow-ups</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {questions.slice(0, 3).map((question) => (
          <button
            type="button"
            key={question}
            onClick={() => onPick(question)}
            className="pressable rounded-full border border-border bg-card px-3 py-1.5 text-left text-xs leading-5 text-foreground hover:bg-secondary/40"
          >
            {question}
          </button>
        ))}
      </div>
    </div>
  );
}

function ResearchConversation({
  chat,
  judgment,
  expired,
  followUps,
  prefill,
  presetContext,
  onRunPreset,
  onPrefillApplied,
  onFollowUp,
  onRefresh,
}: {
  chat: Chat<UIMessage>;
  judgment: StockJudgment;
  expired: boolean;
  followUps: string[];
  prefill: { text: string; nonce: number; send: boolean } | null;
  presetContext: ResearchPresetContext;
  onRunPreset: (preset: ResearchPreset, prompt: string) => void;
  onPrefillApplied: () => void;
  onFollowUp: (question: string) => void;
  onRefresh: () => void;
}) {
  const { messages, sendMessage, status, error, stop, regenerate, clearError } = useChat({ chat });
  const [input, setInput] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const appliedPrefill = useRef<number | null>(null);
  const sending = status === "submitted" || status === "streaming";
  const errorInfo = error ? parseResearchError(error) : null;
  const errorText = errorInfo?.message ?? null;
  const historyFull = errorInfo?.code === "history_limit";
  const needsRefresh = expired || historyFull || errorInfo?.code === "snapshot_expired";
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [messages, status]);
  useEffect(() => {
    if (!prefill || appliedPrefill.current === prefill.nonce) return;
    appliedPrefill.current = prefill.nonce;
    /* A Research Skill preset is one click: it sends at once. A suggested
     * follow-up only fills the field, so the owner can edit it first. A draft
     * in the field survives a preset click. */
    if (prefill.send) {
      clearError();
      void sendMessage({ text: prefill.text });
    }
    setInput((current) => (prefill.send ? current : prefill.text));
    if (!prefill.send) form.current?.querySelector<HTMLInputElement>("input")?.focus();
    onPrefillApplied();
  }, [prefill, clearError, sendMessage, onPrefillApplied]);

  return (
    <div className="flex min-h-[380px] flex-col">
      <div className="border-b border-border pb-4">
        <h2 className="font-display text-3xl">Talk with {judgment.displayName}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{judgment.reasoning}</p>
      </div>
      <ResearchSkillPresets
        className="border-b border-border py-4"
        context={presetContext}
        onRun={onRunPreset}
        disabled={sending || needsRefresh}
        disabledReason={
          needsRefresh
            ? "Refresh research to run a skill against current facts."
            : sending
              ? "Wait for the reply to finish before running another skill."
              : null
        }
      />
      <div
        className="max-h-[520px] flex-1 space-y-4 overflow-y-auto py-5"
        aria-label={`${judgment.displayName} conversation`}
      >
        {messages.length === 0 && (
          <>
            <p className="text-sm text-muted-foreground">
              Ask about valuation, business quality, risks, or what could change this view.
            </p>
            {!expired && <FollowUpSuggestions questions={followUps} onPick={onFollowUp} />}
          </>
        )}
        {messages.map((message) => {
          const text = message.parts
            .map((part) => (part.type === "text" ? part.text : ""))
            .join("");
          return text ? (
            <div
              key={message.id}
              className={message.role === "user" ? "ml-8 rounded-tile bg-secondary p-4" : "mr-4"}
            >
              <p className="mb-1 text-xs font-semibold text-muted-foreground">
                {message.role === "user" ? "You" : judgment.displayName}
              </p>
              {message.role === "user" ? (
                <p className="whitespace-pre-wrap break-words text-sm leading-7">{text}</p>
              ) : (
                <div className="text-sm leading-7">
                  <AgentMessageText text={text} />
                </div>
              )}
            </div>
          ) : null;
        })}
        {sending && (
          <p role="status" className="text-sm text-muted-foreground">
            {status === "streaming" ? "Replying…" : "Reading company facts…"}
          </p>
        )}
        <div ref={end} />
      </div>
      {errorText && (
        <p role="alert" className="mb-3 text-sm text-negative">
          {errorText}
        </p>
      )}
      {needsRefresh ? (
        <div className="rounded-tile border border-border bg-secondary/40 p-4">
          <p className="mb-3 text-sm">
            {historyFull ? "Conversation limit reached." : "Research snapshot expired."} Run
            research again for current facts and new conversations.
          </p>
          <Button onClick={onRefresh}>Refresh research</Button>
        </div>
      ) : (
        <form
          ref={form}
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!input.trim() || sending) return;
            const text = input.trim();
            setInput("");
            clearError();
            void sendMessage({ text });
          }}
        >
          <Input
            aria-label={`Question for ${judgment.displayName}`}
            placeholder="What would change your view?"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            disabled={sending}
          />
          {sending ? (
            <Button type="button" variant="outline" onClick={() => void stop()}>
              Stop
            </Button>
          ) : (
            <Button type="submit" disabled={!input.trim()}>
              Send
            </Button>
          )}
        </form>
      )}
      {error && !needsRefresh && (
        <Button
          variant="ghost"
          className="mt-2 self-start"
          disabled={sending}
          onClick={() => {
            clearError();
            void regenerate();
          }}
        >
          Retry reply
        </Button>
      )}
    </div>
  );
}

type ResearchSession = {
  symbol: string;
  company: CompanyFundamentals | null;
  report: StockResearchReport | null;
  reportToken: string | null;
  reasonsReady: boolean;
  followUps: string[];
  chats: Map<string, Chat<UIMessage>>;
  selectedAgentId: string | null;
  prefill: { agentId: string; text: string; nonce: number; send: boolean } | null;
  /** Monotonic counter so clearing `prefill` after apply never resets the next nonce to 1. */
  prefillSeq: number;
};

type ResearchPhase =
  | { kind: "idle" }
  | { kind: "loading"; session: ResearchSession | null }
  | { kind: "ready"; session: ResearchSession }
  | { kind: "error"; message: string; session: ResearchSession | null };

type ResearchState = {
  symbol: string;
  phase: ResearchPhase;
  now: number;
};

type ResearchAction =
  | { type: "setSymbol"; symbol: string }
  | { type: "start" }
  | { type: "fundamentals"; symbol: string; company: CompanyFundamentals }
  | {
      type: "signals";
      symbol: string;
      judgments: StockJudgment[];
      marketSignals: SignalsSnapshot;
      model: string;
      generatedAt: string;
      expiresAt: string;
      reportToken: string;
      chats: Map<string, Chat<UIMessage>>;
    }
  | {
      type: "reasons";
      reasons: Record<string, string>;
      judgments: StockJudgment[];
      reportToken: string;
      chats: Map<string, Chat<UIMessage>>;
    }
  | { type: "followUps"; questions: string[] }
  | { type: "finish" }
  | { type: "fail"; message: string }
  | { type: "selectAgent"; agentId: string | null }
  | { type: "prefill"; agentId: string; text: string; send?: boolean }
  | { type: "clearPrefill" }
  | { type: "tick"; now: number };

function currentSession(phase: ResearchPhase): ResearchSession | null {
  return phase.kind === "idle" ? null : phase.session;
}

function withSession(state: ResearchState, session: ResearchSession): ResearchState {
  if (state.phase.kind === "ready") return { ...state, phase: { kind: "ready", session } };
  if (state.phase.kind === "loading") return { ...state, phase: { kind: "loading", session } };
  if (state.phase.kind === "error") return { ...state, phase: { ...state.phase, session } };
  return state;
}

function emptySession(symbol: string): ResearchSession {
  return {
    symbol,
    company: null,
    report: null,
    reportToken: null,
    reasonsReady: false,
    followUps: [],
    chats: new Map(),
    selectedAgentId: null,
    prefill: null,
    prefillSeq: 0,
  };
}

function researchReducer(state: ResearchState, action: ResearchAction): ResearchState {
  switch (action.type) {
    case "setSymbol":
      return { ...state, symbol: action.symbol };
    case "start":
      return { ...state, phase: { kind: "loading", session: null } };
    case "fundamentals": {
      if (state.phase.kind !== "loading") return state;
      const session = state.phase.session ?? emptySession(action.symbol);
      return {
        ...state,
        phase: {
          kind: "loading",
          session: { ...session, symbol: action.symbol, company: action.company },
        },
      };
    }
    case "signals": {
      if (state.phase.kind !== "loading") return state;
      const session = state.phase.session;
      if (!session?.company) return state;
      const report: StockResearchReport = {
        symbol: action.symbol,
        company: session.company,
        signals: action.marketSignals,
        judgments: action.judgments,
        model: action.model,
        generatedAt: action.generatedAt,
        expiresAt: action.expiresAt,
      };
      return {
        ...state,
        now: Date.now(),
        phase: {
          kind: "loading",
          session: { ...session, report, reportToken: action.reportToken, chats: action.chats },
        },
      };
    }
    case "reasons": {
      if (state.phase.kind !== "loading") return state;
      const session = state.phase.session;
      if (!session?.report) return state;
      const judgments = action.judgments.map((judgment) => ({
        ...judgment,
        reasoning: action.reasons[judgment.agentId] ?? judgment.reasoning,
      }));
      return {
        ...state,
        phase: {
          kind: "loading",
          session: {
            ...session,
            report: { ...session.report, judgments },
            reportToken: action.reportToken,
            reasonsReady: true,
            chats: action.chats,
          },
        },
      };
    }
    case "followUps": {
      const session = currentSession(state.phase);
      if (!session) return state;
      return withSession(state, { ...session, followUps: action.questions.slice(0, 3) });
    }
    case "finish": {
      if (state.phase.kind !== "loading") return state;
      const session = state.phase.session;
      if (!session) return { ...state, phase: { kind: "idle" } };
      return { ...state, now: Date.now(), phase: { kind: "ready", session } };
    }
    case "fail":
      return {
        ...state,
        phase: {
          kind: "error",
          message: action.message,
          session: currentSession(state.phase),
        },
      };
    case "selectAgent": {
      const session = currentSession(state.phase);
      if (!session) return state;
      return withSession(state, { ...session, selectedAgentId: action.agentId });
    }
    case "prefill": {
      const session = currentSession(state.phase);
      if (!session) return state;
      const nonce = session.prefillSeq + 1;
      return withSession(state, {
        ...session,
        selectedAgentId: action.agentId,
        prefillSeq: nonce,
        prefill: {
          agentId: action.agentId,
          text: action.text,
          nonce,
          send: action.send ?? false,
        },
      });
    }
    case "clearPrefill": {
      const session = currentSession(state.phase);
      if (!session?.prefill) return state;
      return withSession(state, { ...session, prefill: null });
    }
    case "tick":
      return { ...state, now: action.now };
  }
}

export function StockResearch() {
  const [state, dispatch] = useReducer(researchReducer, undefined, (): ResearchState => ({
    symbol: "AAPL",
    phase: { kind: "idle" },
    now: Date.now(),
  }));
  const activeChats = useRef(new Map<string, Chat<UIMessage>>());
  const clearPrefill = useCallback(() => dispatch({ type: "clearPrefill" }), []);
  const runId = useRef(0);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const registry = activeChats.current;
    const timer = setInterval(() => dispatch({ type: "tick", now: Date.now() }), 30_000);
    return () => {
      clearInterval(timer);
      runId.current += 1;
      abort.current?.abort();
      for (const chat of registry.values()) void chat.stop();
    };
  }, []);

  const pending = state.phase.kind === "loading";
  const error = state.phase.kind === "error" ? state.phase.message : null;
  const session = currentSession(state.phase);

  async function run(ticker: string) {
    const id = ++runId.current;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    for (const chat of activeChats.current.values()) void chat.stop();
    activeChats.current.clear();
    dispatch({ type: "start" });
    try {
      await streamResearchStock(
        ticker,
        {
          onFundamentals: (event) => {
            if (id !== runId.current) return;
            dispatch({ type: "fundamentals", symbol: event.symbol, company: event.company });
          },
          onSignals: (event) => {
            if (id !== runId.current) return;
            const chats = new Map(
              event.judgments.map((judgment) => [
                judgment.agentId,
                createStockResearchChat(event.reportToken, judgment.agentId),
              ]),
            );
            for (const [agentId, chat] of chats) activeChats.current.set(agentId, chat);
            dispatch({ type: "signals", ...event, chats });
          },
          onReasons: (event) => {
            if (id !== runId.current) return;
            const chats = new Map<string, Chat<UIMessage>>();
            for (const judgment of event.judgments) {
              const existing = activeChats.current.get(judgment.agentId);
              chats.set(
                judgment.agentId,
                existing && existing.messages.length > 0
                  ? existing
                  : createStockResearchChat(event.reportToken, judgment.agentId),
              );
            }
            for (const [agentId, chat] of activeChats.current) {
              if (!chats.has(agentId)) void chat.stop();
            }
            activeChats.current.clear();
            for (const [agentId, chat] of chats) activeChats.current.set(agentId, chat);
            dispatch({
              type: "reasons",
              reasons: event.reasons,
              judgments: event.judgments,
              reportToken: event.reportToken,
              chats,
            });
          },
          onFollowUps: (event) => {
            if (id !== runId.current) return;
            dispatch({ type: "followUps", questions: event.questions });
          },
        },
        controller.signal,
      );
      if (id === runId.current) dispatch({ type: "finish" });
    } catch (failure) {
      if (controller.signal.aborted || id !== runId.current) return;
      dispatch({
        type: "fail",
        message: failure instanceof Error ? failure.message : "Stock research failed.",
      });
    }
  }

  /* One click: the preset's prompt is sent into the resolved persona's
   * conversation. A selected lens is an explicit choice and wins; otherwise
   * the preset's recommended persona runs it. */
  function runPreset(preset: ResearchPreset, prompt: string) {
    const active = currentSession(state.phase);
    const activeReport = active?.report;
    if (!activeReport) return;
    const persona = resolvePresetPersona(
      preset,
      active.selectedAgentId,
      activeReport.judgments.map((item) => item.agentId),
    );
    if (!persona) return;
    dispatch({ type: "prefill", agentId: persona, text: prompt, send: true });
  }

  function startFollowUp(question: string) {
    const active = currentSession(state.phase);
    const activeReport = active?.report;
    if (!activeReport) return;
    const agentId =
      active.selectedAgentId ??
      (
        activeReport.judgments.find((item) => item.signal !== "no_view") ??
        activeReport.judgments[0]
      )?.agentId;
    if (!agentId) return;
    dispatch({ type: "prefill", agentId, text: question });
  }

  const company = session?.company ?? null;
  const report = session?.report ?? null;
  const reportToken = session?.reportToken ?? null;
  const selected = session?.selectedAgentId ?? null;
  const followUps = session?.followUps ?? [];
  const snapshot = company?.snapshot;
  const presetContext: ResearchPresetContext = {
    symbol: company?.symbol ?? state.symbol,
    name: company?.name ?? null,
    hasPortfolioTools: false,
  };
  const judgment = report?.judgments.find((item) => item.agentId === selected);
  const expired = report ? Date.parse(report.expiresAt) <= state.now : false;
  const metrics =
    company && snapshot
      ? [
          ["Share price", researchAmount(snapshot.price, company.priceCurrency)],
          [
            "Forward P/E",
            snapshot.forwardPe === null ? "Unavailable" : `${snapshot.forwardPe.toFixed(1)}×`,
          ],
          ["Return on equity", researchPercent(snapshot.returnOnEquity)],
          ["Net profit margin", researchPercent(snapshot.profitMargin)],
          ["Revenue growth", researchPercent(snapshot.revenueGrowth)],
          ["Earnings growth", researchPercent(snapshot.earningsGrowth)],
          ["Free cash flow", researchAmount(snapshot.freeCashFlow, company.currency, true)],
          ["Market cap", researchAmount(snapshot.marketCap, company.priceCurrency, true)],
        ]
      : [];

  const chat = judgment ? session?.chats.get(judgment.agentId) : undefined;
  const prefill =
    judgment && session?.prefill?.agentId === judgment.agentId ? session.prefill : null;
  const symbol = state.symbol;

  return (
    <section className="space-y-5">
      <Link to="/agents" className="text-sm font-semibold text-accent">
        ← All agents
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <h1 className="font-display text-5xl">One company. Six perspectives.</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
            Compare company facts through all six investing philosophies. Select a view to ask
            deeper questions.
          </p>
        </div>
        <form
          className="flex w-full items-end gap-2 sm:w-auto"
          onSubmit={(event) => {
            event.preventDefault();
            void run(symbol);
          }}
        >
          <label className="min-w-0 flex-1 text-xs font-semibold sm:w-40">
            Stock ticker
            <Input
              className="mt-2"
              value={symbol}
              placeholder="AAPL"
              onChange={(event) => dispatch({ type: "setSymbol", symbol: event.target.value })}
              disabled={pending}
              required
              maxLength={24}
              autoCapitalize="characters"
              autoComplete="off"
            />
          </label>
          <Button type="submit" disabled={pending || !symbol.trim()}>
            {pending ? "Researching…" : "Research stock"}
          </Button>
        </form>
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-tile border border-negative/30 bg-negative/5 p-4 text-sm text-negative"
        >
          {error}
        </div>
      )}
      {pending && !company && (
        <p role="status" className="text-sm text-muted-foreground">
          Fetching company facts…
        </p>
      )}
      {!company && !pending && (
        <Card variant="empty">
          <CardHeader>
            <CardTitle>Start with a ticker</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-6 text-muted-foreground">
              Try AAPL for Apple. Research includes valuation, profitability, growth and cash flow,
              followed by six independent views.
            </p>
          </CardContent>
        </Card>
      )}
      {company && (
        <div
          className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]"
          aria-busy={pending}
        >
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-accent">{company.providerSymbol}</p>
                  <CardTitle as="h2" className="mt-1">
                    {company.name ?? session?.symbol ?? "Company"}
                  </CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {[company.sector, company.industry].filter(Boolean).join(" · ") ||
                      "Industry unavailable"}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending || !report}
                  onClick={() => void run(report?.symbol ?? company.symbol)}
                >
                  Refresh research
                </Button>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                Yahoo Finance · Facts fetched {new Date(company.fetchedAt).toLocaleString()}.{" "}
                {expired ? "Research snapshot expired." : "Conversations use this same snapshot."}
              </p>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-5 border-y border-border py-5 sm:grid-cols-4">
                {metrics.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1 break-words text-lg font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">
                Growth compares the latest quarter with a year earlier. Missing figures are
                unavailable. Price and cash flow can use different currencies.
              </p>
              <FairValueCard company={company} />
              {report?.signals && <MarketSignals signals={report.signals} />}
              {judgment && chat ? (
                <div className="mt-5">
                  <Button
                    className="mb-4"
                    variant="ghost"
                    size="sm"
                    onClick={() => dispatch({ type: "selectAgent", agentId: null })}
                  >
                    ← Company overview
                  </Button>
                  <ResearchConversation
                    key={`${reportToken ?? "pending"}-${judgment.agentId}`}
                    chat={chat}
                    judgment={judgment}
                    expired={expired}
                    followUps={followUps}
                    prefill={prefill}
                    presetContext={presetContext}
                    onRunPreset={runPreset}
                    onPrefillApplied={clearPrefill}
                    onFollowUp={startFollowUp}
                    onRefresh={() => void run(report?.symbol ?? company.symbol)}
                  />
                </div>
              ) : (
                <div className="mt-6 space-y-4">
                  <h2 className="font-display text-3xl">Company overview</h2>
                  <p className="text-sm leading-7">
                    {company.name ?? session?.symbol ?? "This company"} has a forward P/E of{" "}
                    {snapshot!.forwardPe === null
                      ? "unavailable"
                      : `${snapshot!.forwardPe.toFixed(1)}×`}
                    , return on equity of {researchPercent(snapshot!.returnOnEquity).toLowerCase()},
                    and net profit margin of {researchPercent(snapshot!.profitMargin).toLowerCase()}
                    . Free cash flow is{" "}
                    {researchAmount(snapshot!.freeCashFlow, company.currency, true)}.
                  </p>
                  <p className="text-sm leading-7 text-muted-foreground">
                    {company.annual.length} annual periods and {company.quarterly.length} recent
                    quarters support these views. Select an investor to explore its reasoning and
                    ask what could change its conclusion.
                  </p>
                  {report && (
                    <ResearchSkillPresets
                      className="border-t border-border pt-4"
                      context={presetContext}
                      onRun={runPreset}
                      disabled={pending || expired}
                      disabledReason={
                        expired
                          ? "Refresh research to run a skill against current facts."
                          : pending
                            ? "Wait for the research run to finish before running a skill."
                            : null
                      }
                    />
                  )}
                  <FollowUpSuggestions questions={followUps} onPick={startFollowUp} />
                </div>
              )}
            </CardContent>
          </Card>
          <aside aria-label="Six investor views" className="space-y-3">
            <div>
              <h2 className="font-display text-3xl">Investor views</h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Bullish probability classifies evidence. It does not predict future returns.
                Confidence measures the selected view.
              </p>
            </div>
            {report ? (
              <>
                {!session?.reasonsReady && pending && (
                  <p role="status" className="text-sm text-muted-foreground">
                    Writing lens explanations…
                  </p>
                )}
                {report.judgments.map((item) => (
                  <button
                    type="button"
                    key={item.agentId}
                    onClick={() => dispatch({ type: "selectAgent", agentId: item.agentId })}
                    disabled={pending}
                    aria-pressed={selected === item.agentId}
                    className={`pressable w-full rounded-card border bg-card p-4 text-left disabled:opacity-50 ${selected === item.agentId ? "border-accent ring-1 ring-accent" : "border-border hover:bg-secondary/40"}`}
                  >
                    <span className="block font-sans text-xl font-semibold tracking-tight">
                      {item.displayName}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {LENSES[item.agentId]}
                    </span>
                    <span
                      className={`mt-3 block text-sm font-semibold ${item.signal === "bullish" ? "text-positive" : item.signal === "bearish" ? "text-negative" : "text-muted-foreground"}`}
                    >
                      {signalLabel(item.signal)}
                      {item.signal !== "no_view"
                        ? ` · ${Math.round(item.confidence)}% confidence`
                        : " · Insufficient evidence"}
                    </span>
                    {item.signal !== "no_view" && item.bullishProbability !== null && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        Bullish probability {Math.round(item.bullishProbability)}%
                      </span>
                    )}
                    {item.signal !== "no_view" && item.conviction !== null && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        Evidence strength {Math.round(item.conviction)} / 100
                      </span>
                    )}
                    <span className="mt-2 block text-xs leading-5 text-muted-foreground">
                      {item.reasoning}
                    </span>
                    <span className="mt-3 block text-xs font-semibold text-accent">
                      Explore this view →
                    </span>
                  </button>
                ))}
              </>
            ) : (
              <>
                {pending && (
                  <p role="status" className="text-sm text-muted-foreground">
                    Evaluating six investor lenses…
                  </p>
                )}
                {Object.keys(LENSES).map((lens) => (
                  <div
                    key={lens}
                    aria-hidden="true"
                    className="rounded-card border border-border bg-card p-4"
                  >
                    <div className="h-5 w-32 animate-pulse rounded bg-secondary" />
                    <div className="mt-2 h-3 w-40 animate-pulse rounded bg-secondary" />
                    <div className="mt-4 h-3 w-24 animate-pulse rounded bg-secondary" />
                    <div className="mt-2 h-3 w-full animate-pulse rounded bg-secondary" />
                  </div>
                ))}
              </>
            )}
          </aside>
        </div>
      )}
      <p className="max-w-3xl text-xs leading-5 text-muted-foreground">
        Educational analysis from approximations of public investment philosophies. These are not
        the real investors. Opinions depend on available evidence and are not personal investment
        advice.
      </p>
    </section>
  );
}
