import type { CompanyFundamentals, SignalsSnapshot } from "@lavega/core";
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";

export type StockJudgment = {
  agentId: string;
  displayName: string;
  signal: "bullish" | "bearish" | "neutral" | "no_view";
  confidence: number;
  bullishProbability: number | null;
  conviction: number | null;
  reasoning: string;
};
export type StockResearchReport = {
  symbol: string;
  company: CompanyFundamentals;
  signals: SignalsSnapshot;
  judgments: StockJudgment[];
  model: string;
  generatedAt: string;
  expiresAt: string;
};
export type StockResearchResult = { report: StockResearchReport; reportToken: string };

export type StockResearchFundamentalsEvent = {
  symbol: string;
  company: CompanyFundamentals;
};
export type StockResearchSignalsEvent = {
  symbol: string;
  judgments: StockJudgment[];
  marketSignals: SignalsSnapshot;
  model: string;
  generatedAt: string;
  expiresAt: string;
  reportToken: string;
};
export type StockResearchReasonsEvent = {
  reasons: Record<string, string>;
  judgments: StockJudgment[];
  reportToken: string;
};
export type StockResearchFollowUpsEvent = { questions: string[] };

export type StockResearchStreamHandlers = {
  onFundamentals: (event: StockResearchFundamentalsEvent) => void;
  onSignals: (event: StockResearchSignalsEvent) => void;
  onReasons: (event: StockResearchReasonsEvent) => void;
  onFollowUps: (event: StockResearchFollowUpsEvent) => void;
};

export async function researchStock(symbol: string): Promise<StockResearchResult> {
  const response = await fetch("/api/agents/research/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbol: symbol.trim().toUpperCase() }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.problems?.[0] ?? "Stock research failed. Try again.");
  if (
    typeof payload.reportToken !== "string" ||
    !payload.report?.company?.snapshot ||
    !Array.isArray(payload.report?.judgments)
  )
    throw new Error("Stock research returned an invalid report. Try again.");
  return payload as StockResearchResult;
}

/** Streams a staged research run. Events arrive in order: fundamentals,
 *  signals, reasons, followUps, done. A mid-stream `error` event rejects the
 *  promise after the caller has already received the earlier stages. */
export async function streamResearchStock(
  symbol: string,
  handlers: StockResearchStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch("/api/agents/research/run/stream", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbol: symbol.trim().toUpperCase() }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.problems?.[0] ?? "Stock research failed. Try again.");
  }
  if (!response.body) throw new Error("Stock research failed. Try again.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (frame: string) => {
    let event = "message";
    const data: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line === "" || line.startsWith(":")) continue;
      const separator = line.indexOf(":");
      const field = separator === -1 ? line : line.slice(0, separator);
      const value = separator === -1 ? "" : line.slice(separator + 1).replace(/^ /, "");
      if (field === "event") event = value;
      else if (field === "data") data.push(value);
    }
    if (data.length === 0) return;
    const raw = data.join("\n");
    if (!raw.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const payload = parsed as Record<string, unknown>;
    switch (event) {
      case "fundamentals":
        handlers.onFundamentals(parsed as StockResearchFundamentalsEvent);
        break;
      case "signals":
        handlers.onSignals(parsed as StockResearchSignalsEvent);
        break;
      case "reasons":
        handlers.onReasons(parsed as StockResearchReasonsEvent);
        break;
      case "followUps":
        handlers.onFollowUps(parsed as StockResearchFollowUpsEvent);
        break;
      case "error":
        throw new Error(
          typeof payload.message === "string" && payload.message
            ? payload.message
            : "Stock research failed.",
        );
    }
  };

  const separator = /\r?\n\r?\n/;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = separator.exec(buffer);
      while (boundary) {
        const frame = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        dispatch(frame);
        boundary = separator.exec(buffer);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } catch (failure) {
    void reader.cancel().catch(() => {});
    throw failure;
  }
}

export function createStockResearchChat(reportToken: string, agentId: string): Chat<UIMessage> {
  return new Chat({
    id: `research-${agentId}`,
    transport: new DefaultChatTransport({
      api: "/api/agents/research/conversation",
      body: { reportToken, agentId },
    }),
  });
}

export type ResearchErrorCode = "history_limit" | "snapshot_expired" | "unknown";

export type ResearchConversationError = {
  code: ResearchErrorCode;
  message: string;
};

export function researchErrorMessage(error: Error): string {
  return parseResearchError(error).message;
}

export function parseResearchError(error: Error): ResearchConversationError {
  let code: ResearchErrorCode | null = null;
  let message = error.message || "Agent reply failed. Try again.";
  try {
    const parsed = JSON.parse(error.message) as { code?: unknown; problems?: unknown };
    if (
      parsed.code === "history_limit" ||
      parsed.code === "snapshot_expired" ||
      parsed.code === "unknown"
    ) {
      code = parsed.code;
    }
    if (Array.isArray(parsed.problems) && typeof parsed.problems[0] === "string") {
      message = parsed.problems[0];
    }
  } catch {}
  if (code === null) {
    if (/1–40 messages|30,000 character limit/i.test(message)) code = "history_limit";
    else if (/expir|refresh|rerun|re-run/i.test(message)) code = "snapshot_expired";
    else code = "unknown";
  }
  return { code, message };
}

export function researchPercent(value: number | null): string {
  return value === null || !Number.isFinite(value) ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
}

export function researchAmount(
  value: number | null,
  currency: string | null,
  compact = false,
): string {
  if (value === null || !Number.isFinite(value)) return "Unavailable";
  const number = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 2,
    ...(compact ? { notation: "compact" as const } : {}),
  }).format(value);
  return `${currency ?? "Currency unavailable"} ${number}`;
}
