import { expect, test, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import type { AgentMemoryRepository, PortfolioLetter } from "@lavega/database";
import type { InvestingDashboardData, PortfolioAlert } from "@lavega/core";
import {
  createLetterGenerator,
  ensureLetter,
  LETTER_INTERVAL_MS,
  letterHashes,
  normalizeLetterDraft,
  shouldGenerateLetter,
} from "./portfolioLetter.js";

const position = (symbol: string, quantity: number, costBasis = 100) =>
  ({
    symbol,
    quantity,
    returns: { remainingCostBasis: costBasis, realizedGain: 0, dividendsReceived: 0 },
  }) as unknown as InvestingDashboardData["positions"][number];

const dashboard = (...positions: InvestingDashboardData["positions"]) =>
  ({
    positions,
    presentationCurrency: "EUR",
    portfolio: { All: [] },
    problems: [],
  }) as unknown as InvestingDashboardData;

const draft = {
  verdict: "Too concentrated.",
  observations: [{ title: "ASML", body: "ASML is 30%.", figures: ["30%"] }],
};

function memoryStub(initial: PortfolioLetter | null = null) {
  let stored = initial;
  const repository = {
    latestLetter: async () => stored,
    saveLetter: async (letter: Omit<PortfolioLetter, "createdAt">) => {
      stored = { ...letter, createdAt: new Date().toISOString() };
      return stored;
    },
  } as unknown as AgentMemoryRepository;
  return repository;
}

const NOW = Date.parse("2026-10-03T12:00:00Z");
const letterAt = (ageMs: number, snapshotHash: string, holdingsHash: string) => ({
  snapshotHash,
  holdingsHash,
  createdAt: new Date(NOW - ageMs).toISOString(),
});

test("the generation gate", () => {
  const current = { snapshotHash: "s2", holdingsHash: "h1" };
  const cases: Array<[string, ReturnType<typeof letterAt> | null, boolean]> = [
    ["no letter yet", null, true],
    ["same snapshot", letterAt(10 * LETTER_INTERVAL_MS, "s2", "h1"), false],
    [
      "new snapshot, same holdings, under a week",
      letterAt(LETTER_INTERVAL_MS - 1, "s1", "h1"),
      false,
    ],
    ["new snapshot, same holdings, a week old", letterAt(LETTER_INTERVAL_MS, "s1", "h1"), true],
    ["holdings changed, one minute old", letterAt(60_000, "s1", "h0"), true],
  ];
  for (const [name, latest, expected] of cases)
    expect(shouldGenerateLetter(latest, current, NOW), name).toBe(expected);
});

test("prices do not change the snapshot hash, quantities and cost basis do", async () => {
  const base = await letterHashes(dashboard(position("ASML", 2), position("KO", 5)));
  const reordered = await letterHashes(dashboard(position("KO", 5), position("ASML", 2)));
  const moreCost = await letterHashes(dashboard(position("ASML", 2, 150), position("KO", 5)));
  const moreShares = await letterHashes(dashboard(position("ASML", 3), position("KO", 5)));
  expect(reordered).toEqual(base);
  expect(moreCost.holdingsHash).toBe(base.holdingsHash);
  expect(moreCost.snapshotHash).not.toBe(base.snapshotHash);
  expect(moreShares.holdingsHash).not.toBe(base.holdingsHash);
});

const warningAlert = (id: string): PortfolioAlert => ({
  id,
  kind: "concentration_holding",
  severity: "warning",
  symbol: "ASML",
  sector: null,
  title: "ASML is 30.0% of the portfolio",
  detail: "Above the 20.0% single-holding limit.",
  metric: 0.3,
  threshold: 0.2,
  asOf: "2026-10-03",
  action: { kind: "position", symbol: "ASML", label: "View position" },
});

test("alerts join the snapshot hash, and no alerts keep the old hash", async () => {
  const base = await letterHashes(dashboard(position("ASML", 2)));
  expect(await letterHashes(dashboard(position("ASML", 2)), [])).toEqual(base);
  expect(await letterHashes(dashboard(position("ASML", 2)), undefined)).toEqual(base);
  const withAlert = await letterHashes(dashboard(position("ASML", 2)), [
    warningAlert("b"),
    warningAlert("a"),
  ]);
  expect(withAlert.holdingsHash).toBe(base.holdingsHash);
  expect(withAlert.snapshotHash).not.toBe(base.snapshotHash);
});

test("the same warning alert regenerates once, then stops", async () => {
  const memory = memoryStub();
  const generate = vi.fn(async () => draft);
  const alerts = [warningAlert("concentration_holding:ASML")];
  const input = {
    dashboard: dashboard(position("ASML", 2)),
    sectors: null,
    alerts,
    memory,
    generate,
  };

  const first = await ensureLetter(input);
  const second = await ensureLetter(input);

  expect(first.generated).toBe(true);
  expect(second).toEqual({ letter: first.letter, generated: false });
  expect(generate).toHaveBeenCalledTimes(1);
});

test("a warning alert overrides the weekly interval, while info does not", () => {
  const current = { snapshotHash: "s2", holdingsHash: "h1" };
  const fresh = letterAt(60_000, "s1", "h1");
  expect(shouldGenerateLetter(fresh, current, NOW, { hasWarningAlert: true })).toBe(true);
  expect(shouldGenerateLetter(fresh, current, NOW, { hasWarningAlert: false })).toBe(false);
  expect(shouldGenerateLetter(fresh, current, NOW)).toBe(false);
});

test("a second ensure on the same snapshot makes no model call", async () => {
  const memory = memoryStub();
  const generate = vi.fn(async () => draft);
  const input = { dashboard: dashboard(position("ASML", 2)), sectors: null, memory, generate };

  const first = await ensureLetter(input);
  const second = await ensureLetter(input);

  expect(first.generated).toBe(true);
  expect(second).toEqual({ letter: first.letter, generated: false });
  expect(generate).toHaveBeenCalledTimes(1);
});

test("only three observations are kept, whatever the model returns", async () => {
  const many = {
    verdict: "Fine.",
    observations: Array.from({ length: 5 }, (_, i) => ({
      title: `T${i}`,
      body: `B${i}`,
      figures: ["1%"],
    })),
  };
  const { letter } = await ensureLetter({
    dashboard: dashboard(position("ASML", 2)),
    sectors: null,
    memory: memoryStub(),
    generate: async () => many,
  });
  expect(letter?.observations.map((o) => o.title)).toEqual(["T0", "T1", "T2"]);
});

test("a malformed draft stores nothing", async () => {
  expect(normalizeLetterDraft({ verdict: "", observations: [] })).toBeNull();
  expect(
    normalizeLetterDraft({ verdict: "x", observations: [{ title: "a", body: "b", figures: [] }] }),
  ).toBeNull();
  const memory = memoryStub();
  await expect(
    ensureLetter({
      dashboard: dashboard(position("ASML", 2)),
      sectors: null,
      memory,
      generate: async () => ({ verdict: "", observations: [] }),
    }),
  ).rejects.toThrow("no usable letter");
  expect(await memory.latestLetter()).toBeNull();
});

const letterJson = JSON.stringify({
  verdict: "Too concentrated.",
  observations: [{ title: "ASML", body: "ASML is 30%.", figures: ["30%"] }],
});

function scriptedModel(handler: () => Promise<unknown>): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: async () => {
      const text = await handler();
      return {
        content: [{ type: "text", text: String(text) }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 5, text: 5, reasoning: undefined },
        },
        warnings: [],
      };
    },
  });
}

test("a queued first attempt is abandoned and the letter is tried again", async () => {
  const calls = vi.fn(async () => {
    if (calls.mock.calls.length === 1) throw new Error("upstream is slow");
    return letterJson;
  });
  const letter = await createLetterGenerator(scriptedModel(() => calls()))({
    dashboard: dashboard(position("ASML", 2)),
    sectors: null,
  });
  expect(letter.verdict).toBe("Too concentrated.");
  expect(letter.observations).toHaveLength(1);
});

test("when every attempt fails the letter is not returned", async () => {
  const generator = createLetterGenerator(
    scriptedModel(async () => {
      throw new Error("provider down");
    }),
  );
  await expect(
    generator({ dashboard: dashboard(position("ASML", 2)), sectors: null }),
  ).rejects.toThrow("provider down");
});
