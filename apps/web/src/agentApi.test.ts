import { afterEach, expect, test, vi } from "vitest";
import { agentApi } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

test("a 401 from settings and feed is signedOut, not an error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 401 })),
  );
  expect(await agentApi.getSettings()).toEqual({ kind: "signedOut" });
  expect(await agentApi.listFeed({})).toEqual({ kind: "signedOut" });
});

test("createLinkCode posts the AI consent in the body", async () => {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ code: "LV-ABCD2345", expiresAt: "x", number: null }), {
        status: 200,
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  expect(await agentApi.createLinkCode(true)).toMatchObject({ kind: "ok", code: "LV-ABCD2345" });
  const init = (fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1];
  expect(JSON.parse(init.body)).toEqual({ aiConsent: true });
});

test("memories: list, delete one and delete all use the agent routes", async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "DELETE"
      ? new Response(null, { status: 204 })
      : new Response(JSON.stringify({ memories: [] }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  expect(await agentApi.listMemories()).toEqual({ kind: "ok", memories: [] });
  expect(await agentApi.deleteMemory("a/b")).toBe(true);
  expect(await agentApi.deleteAllMemories()).toBe(true);
  const path = (url: string) => url.slice(url.indexOf("/api/"));
  expect(fetchMock.mock.calls.map(([url, init]) => [init?.method ?? "GET", path(url)])).toEqual([
    ["GET", "/api/agent/memories"],
    ["DELETE", "/api/agent/memories/a%2Fb"],
    ["DELETE", "/api/agent/memories"],
  ]);
});

test("a memory that is already gone counts as deleted; other failures do not", async () => {
  const answer = (status: number) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status })),
    );
  answer(404);
  expect(await agentApi.deleteMemory("x")).toBe(true);
  answer(500);
  expect(await agentApi.deleteMemory("x")).toBe(false);
  expect(await agentApi.deleteAllMemories()).toBe(false);
  expect(await agentApi.listMemories()).toEqual({ kind: "error" });
});
