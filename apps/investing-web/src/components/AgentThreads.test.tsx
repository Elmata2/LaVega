// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { AgentThreads } from "./AgentThreads.js";
import type { ResearchPresetContext } from "../lib/researchPresets.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const PORTFOLIO: ResearchPresetContext = {
  symbol: null,
  hasPortfolioTools: true,
  positionCount: 4,
};

function render(element: ReactElement) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, root };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function stubThreads(status: number, payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(payload), { status }))),
  );
}

function preset(container: HTMLElement, id: string) {
  const found = container.querySelector<HTMLButtonElement>(`[data-research-preset="${id}"]`);
  if (!found) throw new Error(`No preset button: ${id}`);
  return found;
}

test("a preset runs in one click with the persona whose page the owner opened", async () => {
  stubThreads(200, { threads: [] });
  const onRunPreset = vi.fn();
  const { container, root } = render(
    <AgentThreads
      agentId="charlie_munger"
      activeThreadId="thread-1"
      refreshKey="0"
      onOpen={() => {}}
      onNew={() => {}}
      onDeleted={() => {}}
      presetContext={PORTFOLIO}
      availablePersonas={["warren_buffett", "charlie_munger"]}
      onRunPreset={onRunPreset}
    />,
  );
  await settle();

  act(() => preset(container, "valuation-check").click());

  expect(onRunPreset).toHaveBeenCalledTimes(1);
  const [prompt, personaId] = onRunPreset.mock.calls[0] as [string, string];
  // The page's own persona is an explicit choice, so it beats the preset's
  // recommended Ben Graham.
  expect(personaId).toBe("charlie_munger");
  expect(prompt).toContain("Research skill: Valuation Check");
  expect(prompt).toContain("the whole portfolio");
  expect(prompt).toContain("DCF");

  await act(async () => root.unmount());
});

test("presets stay visible when the server keeps no conversations", async () => {
  stubThreads(503, { problems: ["Agent memory needs a database"] });
  const onRunPreset = vi.fn();
  const { container, root } = render(
    <AgentThreads
      agentId="ben_graham"
      activeThreadId="thread-1"
      refreshKey="0"
      onOpen={() => {}}
      onNew={() => {}}
      onDeleted={() => {}}
      presetContext={PORTFOLIO}
      availablePersonas={["ben_graham"]}
      onRunPreset={onRunPreset}
    />,
  );
  await settle();

  expect(container.textContent).toContain("Research skills");
  expect(container.textContent).not.toContain("Conversations");

  act(() => preset(container, "thesis-stress-test").click());
  expect(onRunPreset).toHaveBeenCalledTimes(1);
  expect(onRunPreset.mock.calls[0]![0]).toContain("Research skill: Thesis Stress-Test");

  await act(async () => root.unmount());
});

test("every preset is disabled, with the reason, while a reply is running", async () => {
  stubThreads(200, { threads: [] });
  const onRunPreset = vi.fn();
  const { container, root } = render(
    <AgentThreads
      agentId="warren_buffett"
      activeThreadId="thread-1"
      refreshKey="0"
      onOpen={() => {}}
      onNew={() => {}}
      onDeleted={() => {}}
      presetContext={PORTFOLIO}
      availablePersonas={["warren_buffett"]}
      presetDisabled
      presetDisabledReason="Wait for the current reply to finish before running a skill."
      onRunPreset={onRunPreset}
    />,
  );
  await settle();

  const buttons = Array.from(
    container.querySelectorAll<HTMLButtonElement>("[data-research-preset]"),
  );
  expect(buttons).toHaveLength(4);
  for (const button of buttons) expect(button.disabled).toBe(true);
  expect(container.textContent).toContain("Wait for the current reply to finish");

  act(() => preset(container, "earnings-prep").click());
  expect(onRunPreset).not.toHaveBeenCalled();

  await act(async () => root.unmount());
});
