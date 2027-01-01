import { describe, expect, it } from "vitest";
import { syntheticChatVault } from "./fixture.js";
import { createChatTools } from "./tools.js";
import { runChatTurn, type ChatStep, type ChatStepResult } from "./turn.js";

const tools = () => createChatTools(syntheticChatVault());
const calls = (name: string, args: Record<string, unknown>): ChatStepResult => ({
  type: "tool_calls",
  calls: [{ id: "c1", name, args }],
});
const answer = (text: string): ChatStepResult => ({ type: "answer", text });
const DAY = calls("spending_on_day", { date: "2026-11-17" });
const BAD = calls("spending_on_day", { date: "gisteren" });

async function ask(queue: ChatStepResult[], options: Record<string, unknown> = {}) {
  const requests: { forceTool?: boolean; noTools: boolean; last: string }[] = [];
  const step: ChatStep = async (req) => {
    requests.push({
      forceTool: req.forceTool,
      noTools: req.noTools,
      last: (req.messages.at(-1) as { content: string }).content,
    });
    const next = queue.shift();
    if (!next) throw new Error("script exhausted");
    return next;
  };
  const outcome = await runChatTurn({
    question: "Wat gaf ik gisteren uit?",
    history: [],
    tools: tools(),
    step,
    ...options,
  });
  return { outcome, requests };
}

describe("a refused figure after only failed tool calls", () => {
  it("forces a tool call, as when no tool ran", async () => {
    const { outcome, requests } = await ask(
      [BAD, answer("Je gaf € 40 uit."), DAY, answer("Je gaf € 32,35 uit.")],
      { forceToolWhenUnchecked: true },
    );
    expect(requests[2]).toMatchObject({ forceTool: true, noTools: false });
    expect(outcome).toEqual({ kind: "answer", text: "Je gaf € 32,35 uit." });
  });

  it("adds no round when the next one takes no tools", async () => {
    const { requests } = await ask([BAD, answer("Je gaf € 40 uit."), answer("Dat lukte niet.")], {
      forceToolWhenUnchecked: true,
      maxRounds: 3,
    });
    expect(requests.map((r) => [r.forceTool, r.noTools])).toEqual([
      [undefined, false],
      [undefined, false],
      [undefined, true],
    ]);
  });
});

describe("an answer without the amount the tool returned", () => {
  const on = { askForFigure: true };

  it("is asked for once, without tools", async () => {
    const { outcome, requests } = await ask(
      [DAY, answer("Alles gaat goed."), answer("Je gaf € 32,35 uit.")],
      on,
    );
    expect(outcome).toEqual({ kind: "answer", text: "Je gaf € 32,35 uit." });
    expect(requests[2]).toMatchObject({ noTools: true });
    expect(requests[2]!.last).toMatch(/bedrag/);
  });

  it("twice without it is the failed outcome", async () => {
    const { outcome } = await ask([DAY, answer("Alles gaat goed."), answer("Alles goed.")], on);
    expect(outcome.kind).toBe("facts");
  });

  it("stays as it is without the option", async () => {
    const { outcome } = await ask([DAY, answer("Alles gaat goed.")]);
    expect(outcome.kind).toBe("answer");
  });

  it.each([
    "Je gaf niets uit.",
    "Dat kon ik niet lezen.",
    "Geïmporteerde bestanden (zoals American Express) zijn niet meegeteld.",
    "Er zijn geen gegevens over die dag.",
  ])("is not asked for: %s", async (text) => {
    const { outcome } = await ask([DAY, answer(text)], on);
    expect(outcome).toEqual({ kind: "answer", text });
  });

  it("is asked for after a which-one answer too: the user asked for an amount", async () => {
    const { requests } = await ask(
      [DAY, answer("Netflix is het duurst."), answer("Je gaf € 32,35 uit.")],
      on,
    );
    expect(requests).toHaveLength(3);
  });

  it("is asked for when the amount came from a payment search", async () => {
    const search = calls("transactions", {
      from: "2026-11-17",
      to: "2026-11-17",
      sort: "date_desc",
    });
    const { requests } = await ask(
      [search, answer("Bij Coffee Corner."), answer("Bij Coffee Corner.")],
      on,
    );
    expect(requests).toHaveLength(3);
  });

  it("is not asked for when no amount came back", async () => {
    const empty = calls("spending_on_day", { date: "2020-01-01" });
    const { outcome } = await ask([empty, answer("Alles gaat goed.")], on);
    expect(outcome.kind).toBe("answer");
  });
});
