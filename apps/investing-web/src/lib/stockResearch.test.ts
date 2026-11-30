import type { CompanyFundamentals } from "@lavega/core";
import { afterEach, expect, test, vi } from "vitest";
import {
  streamResearchStock,
  type StockResearchFollowUpsEvent,
  type StockResearchFundamentalsEvent,
  type StockResearchReasonsEvent,
  type StockResearchSignalsEvent,
  type StockResearchStreamHandlers,
} from "./stockResearch";

afterEach(() => {
  vi.unstubAllGlobals();
});

const COMPANY = {
  symbol: "AAPL",
  providerSymbol: "AAPL",
  name: "Apple Inc.",
  currency: "USD",
  priceCurrency: "USD",
  sector: "Technology",
  industry: "Consumer Electronics",
  fetchedAt: "2026-11-29T10:00:00.000Z",
  snapshot: { price: 200, forwardPe: 30 },
  annual: [],
  quarterly: [],
  estimates: [],
} as unknown as CompanyFundamentals;

const JUDGMENTS = [
  {
    agentId: "warren_buffett",
    displayName: "Warren Buffett",
    signal: "neutral" as const,
    confidence: 60,
    bullishProbability: 55,
    conviction: 50,
    reasoning: "Baseline reasoning.",
  },
];

const FUNDAMENTALS: StockResearchFundamentalsEvent = { symbol: "AAPL", company: COMPANY };
const SIGNALS: StockResearchSignalsEvent = {
  symbol: "AAPL",
  judgments: JUDGMENTS,
  marketSignals: {
    symbol: "AAPL",
    fetchedAt: "2026-11-29T10:00:00.000Z",
    status: "unavailable",
    reason: "Signals are not configured in this test",
    earnings: null,
    insiderTrades: [],
    problems: [],
    sources: [],
  },
  model: "test-model",
  generatedAt: "2026-11-29T10:00:00.000Z",
  expiresAt: "2026-11-30T10:00:00.000Z",
  reportToken: "token-1",
};
const REASONS: StockResearchReasonsEvent = {
  reasons: { warren_buffett: "Enriched reasoning." },
  judgments: JUDGMENTS,
  reportToken: "token-2",
};
const FOLLOW_UPS: StockResearchFollowUpsEvent = { questions: ["What is the moat?"] };

function frame(event: string, data: unknown, terminator = "\n\n") {
  return `event: ${event}\ndata: ${JSON.stringify(data)}${terminator}`;
}

function chunkedResponse(body: string, sizes: number[]) {
  const bytes = new TextEncoder().encode(body);
  let offset = 0;
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      const size = sizes[index % sizes.length]!;
      index += 1;
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function handlers(events: string[]): StockResearchStreamHandlers {
  return {
    onFundamentals: (event) => events.push(`fundamentals:${event.symbol}`),
    onSignals: (event) => events.push(`signals:${event.judgments.length}`),
    onReasons: (event) => events.push(`reasons:${event.reportToken}`),
    onFollowUps: (event) => events.push(`followUps:${event.questions[0]}`),
  };
}

test("parses chunked SSE frames and a trailing frame without a blank line", async () => {
  const body = [
    frame("fundamentals", FUNDAMENTALS, "\r\n\r\n"),
    frame("signals", SIGNALS),
    frame("reasons", REASONS),
    frame("followUps", FOLLOW_UPS, ""),
  ].join("");
  const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) =>
    Promise.resolve(chunkedResponse(body, [1, 2, 3, 5, 8])),
  );
  vi.stubGlobal("fetch", fetchMock);
  const events: string[] = [];

  await streamResearchStock(" aapl ", handlers(events));

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/agents/research/run/stream");
  expect(init?.method).toBe("POST");
  expect(init?.headers).toEqual({ "content-type": "application/json" });
  expect(JSON.parse(String(init?.body))).toEqual({ symbol: "AAPL" });
  expect(events).toEqual([
    "fundamentals:AAPL",
    "signals:1",
    "reasons:token-2",
    "followUps:What is the moat?",
  ]);
});

test("throws the first pre-stream problem from the JSON error body", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ problems: ["No company found for ZZZZ."] }), {
          status: 404,
        }),
      ),
    ),
  );

  await expect(streamResearchStock("ZZZZ", handlers([]))).rejects.toThrow(
    "No company found for ZZZZ.",
  );
});

test("falls back to a generic message when the error body has no problems", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("not json", { status: 500 }))),
  );

  await expect(streamResearchStock("AAPL", handlers([]))).rejects.toThrow(
    "Stock research failed. Try again.",
  );
});

test("rejects on a mid-stream error event after earlier stages were delivered", async () => {
  const body = [
    frame("fundamentals", FUNDAMENTALS),
    frame("error", { message: "Model timed out." }),
  ].join("");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(chunkedResponse(body, [4, 7]))),
  );
  const received: string[] = [];

  await expect(streamResearchStock("AAPL", handlers(received))).rejects.toThrow("Model timed out.");
  expect(received).toEqual(["fundamentals:AAPL"]);
});
