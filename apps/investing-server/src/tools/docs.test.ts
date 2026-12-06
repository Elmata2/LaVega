import { expect, test } from "vitest";
import { createInvestingReadTools } from "./investingTools.js";
import { createInvestingWriteTools } from "./writeTools.js";

const readTools = () => createInvestingReadTools(async () => ({ status: 200, body: {} }));

const writeTools = () =>
  createInvestingWriteTools({
    recordValuation: async ({ date, totalCents, citation }) => ({
      applied: true as const,
      date,
      totalCents,
      citation,
    }),
    currentEntries: async () => [],
    storePreview: async () => ({ previewToken: "t", expiresAt: "2026-11-11T00:30:00.000Z" }),
    applyPreview: async () => ({ applied: true as const, entries: [] }),
  });

test("every read tool declares read scope and every write tool declares write scope", () => {
  expect(readTools().length).toBeGreaterThan(0);
  expect(writeTools().length).toBeGreaterThan(0);
  for (const tool of readTools()) expect(tool.scope, tool.name).toBe("read");
  for (const tool of writeTools()) expect(tool.scope, tool.name).toBe("write");
});

test("registry tool names are unique, snake_case, and self-describing", () => {
  const all = [...readTools(), ...writeTools()];
  const names = all.map((tool) => tool.name);
  expect(new Set(names).size).toBe(names.length);
  for (const tool of all) {
    expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(tool.description.trim().length).toBeGreaterThan(20);
  }
});
