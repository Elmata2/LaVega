// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AgentFeedLoad } from "../api.js";
import type { FeedStore } from "./feedStore.js";
import {
  badgeText,
  countUnread,
  newestOf,
  readSeen,
  seenKey,
  useUnreadMeldingen,
} from "./unread.js";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("countUnread: zero, some, all when nothing was seen", () => {
  const at = ["2026-11-01T08:00:00Z", "2026-11-02T08:00:00Z", "2026-11-03T08:00:00Z"];
  expect(countUnread([], null)).toBe(0);
  expect(countUnread(at, "2026-11-01T08:00:00Z")).toBe(2);
  expect(countUnread(at, "2026-11-03T08:00:00Z")).toBe(0);
});

test("countUnread: with no mark only the last 7 days count", () => {
  const now = Date.parse("2026-11-10T12:00:00Z");
  const at = [
    "2026-11-02T08:00:00Z", // 8 days old
    "2026-11-04T08:00:00Z", // 6 days old
    "2026-11-10T08:00:00Z",
  ];
  expect(countUnread(at, null, now)).toBe(2);
  expect(countUnread(at, "2026-11-03T00:00:00Z", now)).toBe(2);
});

test("badgeText caps at 9+", () => {
  expect([1, 9, 10, 57].map(badgeText)).toEqual(["1", "9", "9+", "9+"]);
});

test("newestOf picks the latest timestamp", () => {
  expect(newestOf([])).toBeNull();
  expect(newestOf(["2026-11-01T08:00:00Z", "2026-11-03T08:00:00Z", "2026-11-02T08:00:00Z"])).toBe(
    "2026-11-03T08:00:00Z",
  );
});

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
});

function fakeStore(createdAts: string[]): FeedStore {
  const load: AgentFeedLoad = {
    kind: "ok",
    next: null,
    events: createdAts.map((createdAt, i) => ({
      id: `e${i}`,
      channel: "feed",
      type: "message",
      body: { text: "x" },
      createdAt,
    })),
  };
  return {
    firstPage: vi.fn(async () => load),
    invalidate: vi.fn(),
    subscribe: () => () => {},
  };
}

function Probe(p: { store: FeedStore | null; enabled: boolean; viewing: boolean }) {
  const n = useUnreadMeldingen({ ...p, accountId: "acc1" });
  return <output data-testid="n">{n}</output>;
}

async function mount(p: { store: FeedStore | null; enabled: boolean; viewing: boolean }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Probe {...p} />));
  await act(async () => {});
  return () => host.querySelector("output")!.textContent;
}

const AT = ["2026-11-01T08:00:00Z", "2026-11-02T08:00:00Z", "2026-11-03T08:00:00Z"];

test("hook: counts messages newer than the stored mark", async () => {
  window.localStorage.setItem(seenKey("acc1"), "2026-11-01T08:00:00Z");
  const n = await mount({ store: fakeStore(AT), enabled: true, viewing: false });
  expect(n()).toBe("2");
});

test("hook: no mark yet counts the last 7 days; nothing is stored until Meldingen opens", async () => {
  const day = 86_400_000;
  const recent = [
    new Date(Date.now() - day).toISOString(),
    new Date(Date.now() - 2 * day).toISOString(),
  ];
  const old = new Date(Date.now() - 30 * day).toISOString();
  const n = await mount({ store: fakeStore([...recent, old]), enabled: true, viewing: false });
  expect(n()).toBe("2");
  expect(readSeen("acc1")).toBeNull();
});

test("hook: opening Meldingen stores the newest createdAt and the count drops to zero", async () => {
  const n = await mount({ store: fakeStore(AT), enabled: true, viewing: true });
  expect(readSeen("acc1")).toBe("2026-11-03T08:00:00Z");
  expect(n()).toBe("0");
});

test("hook: agent off or no store counts nothing and requests nothing", async () => {
  const store = fakeStore(AT);
  expect(await mount({ store, enabled: false, viewing: false }).then((n) => n())).toBe("0");
  expect(store.firstPage).not.toHaveBeenCalled();
});
