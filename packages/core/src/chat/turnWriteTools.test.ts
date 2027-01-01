import { expect, test } from "vitest";
import type { AgentToolDefinition } from "../agentTools.js";
import { runChatTurn, type ChatStepResult } from "./turn.js";

const write: AgentToolDefinition = {
  name: "note",
  description: "",
  schema: { type: "object", properties: {} },
  scope: "write",
  handler: async () => ({ cents: 9900 }),
};

const run = async (answer: string, noDataIsFine = false) => {
  const steps: ChatStepResult[] = [
    { type: "tool_calls", calls: [{ id: "a", name: "note", args: {} }] },
    { type: "answer", text: answer },
    { type: "answer", text: "Klaar." },
  ];
  const forced: boolean[] = [];
  const outcome = await runChatTurn({
    question: "q",
    history: [],
    tools: [write],
    writeTools: ["note"],
    noDataIsFine: () => noDataIsFine,
    forceToolWhenUnchecked: true,
    step: async (r) => {
      forced.push(r.forceTool ?? false);
      return steps.shift()!;
    },
  });
  return { outcome, forced };
};

test("a write tool is no lookup: saying there is nothing is still forced", async () => {
  expect((await run("Ik heb geen gegevens.")).forced).toEqual([false, false, true]);
});

test("unless the caller says that is fine", async () => {
  expect((await run("Ik heb geen gegevens.", true)).forced).toEqual([false, false]);
});

test("the result of a write tool is no source of figures", async () => {
  expect((await run("Het is € 99,00.")).forced).toEqual([false, false, true]);
});
