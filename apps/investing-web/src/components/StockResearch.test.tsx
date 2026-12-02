// @vitest-environment jsdom
import type { CompanyFundamentals } from "@lavega/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import type {
  StockResearchFollowUpsEvent,
  StockResearchFundamentalsEvent,
  StockResearchReasonsEvent,
  StockResearchSignalsEvent,
} from "../lib/stockResearch.js";
import { StockResearch } from "./StockResearch";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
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
  snapshot: {
    price: 200,
    forwardPe: 30,
    returnOnEquity: 0.5,
    profitMargin: 0.25,
    revenueGrowth: 0.1,
    earningsGrowth: 0.12,
    freeCashFlow: 100_000_000,
    marketCap: 3_000_000_000,
  },
  annual: [],
  quarterly: [],
  estimates: [],
} as unknown as CompanyFundamentals;

const AGENTS = [
  ["warren_buffett", "Warren Buffett", "neutral"],
  ["charlie_munger", "Charlie Munger", "bullish"],
  ["bill_ackman", "Bill Ackman", "bearish"],
  ["ben_graham", "Ben Graham", "no_view"],
  ["peter_lynch", "Peter Lynch", "bullish"],
  ["stanley_druckenmiller", "Stanley Druckenmiller", "neutral"],
] as const;

const SIGNALS: StockResearchSignalsEvent = {
  symbol: "AAPL",
  judgments: AGENTS.map(([agentId, displayName, signal]) => ({
    agentId,
    displayName,
    signal,
    confidence: 55,
    bullishProbability: signal === "no_view" ? null : 50,
    conviction: signal === "no_view" ? null : 45,
    reasoning: "Baseline reasoning.",
  })),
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
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  reportToken: "token-1",
};

const FUNDAMENTALS: StockResearchFundamentalsEvent = { symbol: "AAPL", company: COMPANY };

const REASONS: StockResearchReasonsEvent = {
  reasons: Object.fromEntries(
    AGENTS.map(([agentId]) => [agentId, `Enriched reasoning for ${agentId}.`]),
  ),
  judgments: SIGNALS.judgments,
  reportToken: "token-2",
};

const FOLLOW_UPS: StockResearchFollowUpsEvent = {
  questions: ["What protects the moat?", "How does buyback spending compare?"],
};

type ControlledStream = {
  response: Response;
  push: (frame: string) => void;
  close: () => void;
};

function controlledStream(): ControlledStream {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(next) {
      controller = next;
    },
  });
  return {
    response: new Response(body, { status: 200 }),
    push(frame) {
      controller?.enqueue(encoder.encode(frame));
    },
    close() {
      const current = controller;
      controller = null;
      current?.close();
    },
  };
}

function sse(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function render() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <MemoryRouter>
        <StockResearch />
      </MemoryRouter>,
    ),
  );
  return { container, root };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function button(container: HTMLElement, text: string) {
  const found = Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === text,
  );
  if (!found) throw new Error(`No button with text: ${text}`);
  return found;
}

async function start(container: HTMLElement) {
  const research = button(container, "Research stock");
  await act(async () => research.click());
  await settle();
}

async function push(stream: ControlledStream, event: string, data: unknown) {
  await act(async () => stream.push(sse(event, data)));
  await settle();
}

test("renders fundamentals, then signals, then enriched reasons, then follow-up chips", async () => {
  const stream = controlledStream();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(stream.response)),
  );
  const { container, root } = render();

  await start(container);
  expect(container.textContent).toContain("Fetching company facts…");
  expect(container.textContent).not.toContain("Apple Inc.");

  await push(stream, "fundamentals", FUNDAMENTALS);
  const afterFundamentals = container.textContent ?? "";
  expect(afterFundamentals).toContain("Apple Inc.");
  expect(afterFundamentals).toContain("Evaluating six investor lenses…");
  expect(afterFundamentals).not.toContain("Warren Buffett");
  // The fundamentals card is complete before the investor views exist.
  expect(afterFundamentals).toContain("Forward P/E");
  expect(afterFundamentals).toContain("Facts fetched");

  await push(stream, "signals", SIGNALS);
  const afterSignals = container.textContent ?? "";
  for (const [, displayName] of AGENTS) expect(afterSignals).toContain(displayName);
  expect(afterSignals).toContain("Writing lens explanations…");
  expect(afterSignals).toContain("Baseline reasoning.");
  expect(afterSignals).not.toContain("Enriched reasoning for warren_buffett.");

  await push(stream, "reasons", REASONS);
  const afterReasons = container.textContent ?? "";
  expect(afterReasons).toContain("Enriched reasoning for warren_buffett.");
  expect(afterReasons).not.toContain("Baseline reasoning.");
  expect(afterReasons).not.toContain("Writing lens explanations…");

  await push(stream, "followUps", FOLLOW_UPS);
  expect(container.textContent).toContain("Suggested follow-ups");
  expect(container.textContent).toContain(FOLLOW_UPS.questions[0]!);
  expect(container.textContent).toContain(FOLLOW_UPS.questions[1]!);

  // The first non-no_view judgment is selected and its input is prefilled.
  const chip = button(container, FOLLOW_UPS.questions[0]!);
  await act(async () => chip.click());
  await settle();
  expect(container.textContent).toContain("Talk with Warren Buffett");
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Question for Warren Buffett"]',
  );
  expect(input?.value).toBe(FOLLOW_UPS.questions[0]);

  await act(async () => {
    stream.push(sse("done", { ok: true }));
    stream.close();
  });
  await act(async () => root.unmount());
});

test("omits the follow-up section when the stream returns no questions", async () => {
  const stream = controlledStream();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(stream.response)),
  );
  const { container, root } = render();

  await start(container);
  await push(stream, "fundamentals", FUNDAMENTALS);
  await push(stream, "signals", SIGNALS);
  await push(stream, "reasons", REASONS);
  await push(stream, "followUps", { questions: [] });

  expect(container.textContent).toContain("Enriched reasoning for warren_buffett.");
  expect(container.textContent).not.toContain("Suggested follow-ups");

  await act(async () => {
    stream.push(sse("done", { ok: true }));
    stream.close();
  });
  await act(async () => root.unmount());
});

/* The chat transport reads the answer as a UI message stream. A minimal one is
 * enough here: this test proves which prompt and persona the click produced. */
function answeredStream() {
  const encoder = new TextEncoder();
  const frames = [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "reply" },
    { type: "text-delta", id: "reply", delta: "Earnings preview." },
    { type: "text-end", id: "reply" },
    { type: "finish-step" },
    { type: "finish" },
  ]
    .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
    .join("");
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`${frames}data: [DONE]\n\n`));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function routedFetch(stream: ControlledStream) {
  return vi.fn((input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/conversation")) return Promise.resolve(answeredStream());
    return Promise.resolve(stream.response);
  });
}

test("one click on a research skill sends its prompt into the recommended persona's chat", async () => {
  const stream = controlledStream();
  const fetchMock = routedFetch(stream);
  vi.stubGlobal("fetch", fetchMock);
  const { container, root } = render();

  await start(container);
  await push(stream, "fundamentals", FUNDAMENTALS);
  await push(stream, "signals", SIGNALS);
  await push(stream, "reasons", REASONS);
  await push(stream, "followUps", FOLLOW_UPS);

  const presetButton = () =>
    container.querySelector<HTMLButtonElement>('[data-research-preset="earnings-prep"]');
  expect(container.textContent).toContain("Research skills");
  // A run is still streaming, so the strip cannot start a second one yet.
  expect(presetButton()?.disabled).toBe(true);

  await act(async () => {
    stream.push(sse("done", { ok: true }));
    stream.close();
  });
  await settle();
  expect(presetButton()?.disabled).toBe(false);

  await act(async () => presetButton()!.click());
  await settle();

  // Stanley Druckenmiller is the recommended persona for Earnings Prep, and no
  // lens was picked by hand, so his conversation opens and receives the prompt.
  expect(container.textContent).toContain("Talk with Stanley Druckenmiller");
  const conversation = fetchMock.mock.calls.find(([input]) =>
    String(input).includes("/api/agents/research/conversation"),
  );
  expect(conversation).toBeDefined();
  const body = JSON.parse(String(conversation![1]?.body)) as {
    messages: { role: string; parts: { type: string; text: string }[] }[];
  };
  const last = body.messages.at(-1)!;
  expect(last.role).toBe("user");
  expect(last.parts[0]!.text).toContain("Research skill: Earnings Prep for Apple Inc. (AAPL).");
  expect(last.parts[0]!.text).toContain('"Unavailable"');

  // Clicking a second preset in the same mounted conversation must still send
  // (monotonic prefillSeq) and keep the already-selected persona override.
  const secondPreset = container.querySelector<HTMLButtonElement>(
    '[data-research-preset="valuation-check"]',
  );
  expect(secondPreset).not.toBeNull();
  expect(secondPreset?.disabled).toBe(false);
  await act(async () => secondPreset!.click());
  await settle();

  const conversationCalls = fetchMock.mock.calls.filter(([input]) =>
    String(input).includes("/api/agents/research/conversation"),
  );
  expect(conversationCalls).toHaveLength(2);
  expect(container.textContent).toContain("Talk with Stanley Druckenmiller");
  const secondBody = JSON.parse(String(conversationCalls[1]![1]?.body)) as {
    agentId: string;
    messages: { role: string; parts: { type: string; text: string }[] }[];
  };
  expect(secondBody.agentId).toBe("stanley_druckenmiller");
  expect(secondBody.messages.at(-1)!.parts[0]!.text).toContain(
    "Research skill: Valuation Check for Apple Inc. (AAPL).",
  );

  await act(async () => root.unmount());
});
