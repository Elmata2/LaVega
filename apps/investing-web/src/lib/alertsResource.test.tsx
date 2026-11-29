// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import {
  clearDismissedAlerts,
  dismissAlert,
  setAlertsOwner,
  useDismissedAlerts,
} from "./alertsResource";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const KEY = "lavega.investing.dismissedAlerts.";

afterEach(() => {
  clearDismissedAlerts();
  setAlertsOwner(null);
  localStorage.clear();
  document.body.replaceChildren();
});

test("dismissals are stored per owner and reloaded for that owner", () => {
  setAlertsOwner("alice");
  dismissAlert("concentration_holding:ASML");
  expect(JSON.parse(localStorage.getItem(KEY + "alice") ?? "[]")).toEqual([
    "concentration_holding:ASML",
  ]);

  setAlertsOwner("bob");
  expect([...readDismissedThroughProbe()]).toEqual([]);
  dismissAlert("thesis_missing:KO");

  setAlertsOwner("alice");
  expect([...readDismissedThroughProbe()]).toEqual(["concentration_holding:ASML"]);
});

test("clearing removes every dismissal for the current owner", () => {
  setAlertsOwner("alice");
  dismissAlert("a");
  dismissAlert("b");
  clearDismissedAlerts();
  expect([...readDismissedThroughProbe()]).toEqual([]);
  expect(JSON.parse(localStorage.getItem(KEY + "alice") ?? "null")).toEqual([]);
});

test("a corrupt or foreign payload reads as no dismissals", () => {
  localStorage.setItem(KEY + "alice", "not json");
  setAlertsOwner("alice");
  expect([...readDismissedThroughProbe()]).toEqual([]);

  localStorage.setItem(KEY + "alice", JSON.stringify(["ok", 7, null]));
  setAlertsOwner("bob");
  setAlertsOwner("alice");
  expect([...readDismissedThroughProbe()]).toEqual(["ok"]);
});

test("the hook republishes when one strip dismisses an alert", () => {
  setAlertsOwner("alice");
  const seen: Array<ReadonlySet<string>> = [];
  function Probe() {
    seen.push(useDismissedAlerts());
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  expect([...seen.at(-1)!]).toEqual([]);
  act(() => dismissAlert("upcoming_earnings:ASML:2026-01-17"));
  expect([...seen.at(-1)!]).toEqual(["upcoming_earnings:ASML:2026-01-17"]);
  act(() => root.unmount());
});

/* A direct read of the module snapshot, without mounting a component. */
function readDismissedThroughProbe(): ReadonlySet<string> {
  const values: ReadonlySet<string>[] = [];
  function Probe() {
    values.push(useDismissedAlerts());
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(<Probe />));
  const snapshot = values.at(-1)!;
  act(() => root.unmount());
  return snapshot;
}
