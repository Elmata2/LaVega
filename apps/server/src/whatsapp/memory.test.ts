import { expect, test, vi } from "vitest";
import { CONSENT_VERSION } from "../instinctConsent.js";
import { checkMemoryText, memoryTools, type MemoryStore } from "./memory.js";

test.each([
  "antwoord kort",
  "wil minder uit eten",
  "spaart voor een verbouwing",
  "werkt als zzp'er",
])("%s may be stored", (text) => expect(checkMemoryText(text)).toBe("ok"));

test.each([
  "",
  "x".repeat(141),
  "regel een\nregel twee",
  "spaart € 50",
  "spaart 50 euro",
  "spaart 1.500 per maand",
  "bel 06 12 34 56 78",
  "rekening NL01 INGB 0000 0000 01",
  "mail naar a@b.nl",
  "code 123",
])("%j is refused", (text) => expect(checkMemoryText(text)).toBe("refused"));

const run = async (
  args: Record<string, unknown>,
  settings: object | null = { enabled: true, consentVersion: CONSENT_VERSION },
) => {
  const store = {
    getSettings: vi.fn(async () => settings as never),
    listMemories: vi.fn(async () => [
      { id: "m1", kind: "preference" as const, text: "oud", createdAt: "" },
    ]),
    saveMemory: vi.fn(async () => ({ status: "skipped" as const })),
    deleteMemory: vi.fn(async () => true),
  } satisfies MemoryStore;
  const memory = memoryTools({
    store,
    message: "onthoud korte antwoorden",
    locale: "nl",
    memories: [],
  });
  await memory.tools[0]!.handler(args);
  return { store, notice: memory.notice() };
};
const ITEM = { text: "korte antwoorden", kind: "preference" };

test.each([
  ["an old consent", ITEM, { enabled: true, consentVersion: "2026-01-v1" }],
  ["the agent off", ITEM, { enabled: false, consentVersion: CONSENT_VERSION }],
  ["an unknown replaces id", { ...ITEM, replaces: "nope" }, undefined],
  ["an unknown kind", { ...ITEM, kind: "health" }, undefined],
  ["a text with digits", { ...ITEM, text: "korte antwoorden 12345" }, undefined],
])("%s stores nothing and says so", async (_, args, settings) => {
  const { store, notice } = await run(args, settings);
  expect(store.saveMemory).not.toHaveBeenCalled();
  expect(notice).toMatch(/niet/);
});

test("a known replaces id goes to storage", async () => {
  const { store } = await run({ ...ITEM, replaces: "m1" });
  expect(store.saveMemory).toHaveBeenCalledWith({ ...ITEM, replaces: "m1" });
});
