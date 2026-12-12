// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { localDate, useLocalDate } from "./localDate.js";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("localDate: 23:30Z on the 14th is already the 15th in Amsterdam", () => {
  const now = new Date("2026-12-14T23:30:00Z");
  expect(localDate(now, "Europe/Amsterdam")).toBe("2026-12-15");
  expect(localDate(now, "UTC")).toBe("2026-12-14");
});

test("localDate: summer time (UTC+2) and month boundary", () => {
  expect(localDate(new Date("2026-06-30T22:30:00Z"), "Europe/Amsterdam")).toBe("2026-07-01");
  expect(localDate(new Date("2026-06-30T21:30:00Z"), "Europe/Amsterdam")).toBe("2026-06-30");
});

function Probe() {
  return <>{useLocalDate()}</>;
}

const originalTZ = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "Europe/Amsterdam";
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  if (originalTZ === undefined) delete process.env.TZ;
  else process.env.TZ = originalTZ;
});

test("useLocalDate rolls over at local midnight and on focus", () => {
  vi.setSystemTime(new Date("2026-12-14T22:59:00Z")); // 23:59 Amsterdam, the 14th
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<Probe />));
  expect(host.textContent).toBe("2026-12-14");
  act(() => {
    vi.advanceTimersByTime(62_000); // crosses local midnight
  });
  expect(host.textContent).toBe("2026-12-15");
  act(() => root.unmount());
});

test("useLocalDate refreshes on window focus (sleeping tab)", () => {
  vi.setSystemTime(new Date("2026-12-14T22:00:00Z"));
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<Probe />));
  expect(host.textContent).toBe("2026-12-14");
  vi.setSystemTime(new Date("2026-12-15T08:00:00Z")); // timers did not fire
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(host.textContent).toBe("2026-12-15");
  act(() => root.unmount());
});
