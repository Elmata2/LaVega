import { describe, expect, it } from "vitest";
import { syntheticChatVault } from "./fixture.js";
import { createChatTools } from "./tools.js";
import { runChatTurn, type ChatStep, type ChatStepResult } from "./turn.js";

const day: ChatStepResult = {
  type: "tool_calls",
  calls: [{ id: "c1", name: "spending_on_day", args: { date: "2026-11-17" } }],
};
const answer = (text: string): ChatStepResult => ({ type: "answer", text });

async function run(queue: ChatStepResult[], forceToolWhenUnchecked?: boolean) {
  const requests: { noTools: boolean; forceTool?: boolean }[] = [];
  const step: ChatStep = async ({ noTools, forceTool }) => {
    requests.push({ noTools, forceTool });
    const next = queue.shift();
    if (!next) throw new Error("script exhausted");
    return next;
  };
  const out = await runChatTurn({
    question: "Wat gaf ik gisteren uit?",
    history: [],
    tools: createChatTools(syntheticChatVault()),
    step,
    maxRounds: 3,
    forceToolWhenUnchecked,
  });
  return { out, requests };
}

describe("forceToolWhenUnchecked", () => {
  it.each([
    "Je gaf € 99,00 uit.",
    "Gisteren heb je niets uitgegeven.",
    "Gisteren gaf je niks uit.",
    "Je hebt gisteren geen uitgaven gehad.",
    "Ik heb geen gegevens over gisteren.",
    "You spent nothing yesterday.",
    "There is no spending yesterday.",
    "I don’t have any data for yesterday.",
  ])("retries with a forced tool call: %s", async (claim) => {
    const good = "Gisteren gaf je € 32,35 uit.";
    const { out, requests } = await run([answer(claim), day, answer(good)], true);
    expect(out).toEqual({ kind: "answer", text: good });
    expect(requests).toEqual([
      { noTools: false, forceTool: undefined },
      { noTools: false, forceTool: true },
      { noTools: true, forceTool: undefined },
    ]);
  });

  it.each([
    "Hoi! Wat wil je weten over je geld?",
    "Daar help ik niet mee; ik kijk naar je uitgaven, saldi en abonnementen.",
    "Ik geef geen financieel advies. Ik kan je wel je uitgaven laten zien.",
    "Ik kan niets zeggen over het weer.",
  ])("leaves a reply that claims nothing alone: %s", async (text) => {
    const { out, requests } = await run([answer(text)], true);
    expect(out).toEqual({ kind: "answer", text });
    expect(requests).toHaveLength(1);
  });

  it("does not force after a tool ran in this turn", async () => {
    const { requests } = await run([day, answer("€ 99,00."), answer("€ 99,00.")], true);
    expect(requests.map((r) => r.forceTool)).toEqual([undefined, undefined, undefined]);
  });

  it("is off by default: the app keeps its answer-only retry", async () => {
    const claim = await run([answer("Je gaf niets uit.")]);
    expect(claim.requests).toHaveLength(1);
    const wrong = await run([answer("€ 99,00."), answer("€ 99,00.")]);
    expect(wrong.requests.map((r) => r.noTools)).toEqual([false, true]);
  });
});
