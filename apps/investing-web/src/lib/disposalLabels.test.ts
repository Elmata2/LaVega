import { afterEach, expect, test, vi } from "vitest";
import { fetchDisposalLabels } from "./disposalLabels";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a 200 body with valid entries returns the entries", async () => {
  const entries = [{ disposalId: "sell-1", category: "verified", note: "checked" }];
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({ entries })))),
  );

  await expect(fetchDisposalLabels()).resolves.toEqual(entries);
});

test("a 200 body with no entries returns the empty list, not null", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({})))),
  );

  await expect(fetchDisposalLabels()).resolves.toEqual([]);
});

test("a 503 response returns null so callers know the list is unknown", async () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response("unavailable", { status: 503 })));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchDisposalLabels()).resolves.toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a network failure returns null instead of an empty list", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
  );

  await expect(fetchDisposalLabels()).resolves.toBeNull();
});

test("a body that is not JSON returns null", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("not json", { status: 200 }))),
  );

  await expect(fetchDisposalLabels()).resolves.toBeNull();
});
