import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

/* The floating chat assistant is part of the app again (owner, 21 Oct 2026:
 * every AI feature in Personal so users can test it). It is OFF until the user
 * switches it on inside the panel. The shell must feed it only through
 * buildTabContext — the browser half of the redaction boundary. */
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

test("the shell mounts the chat widget and feeds it the per-tab context", () => {
  expect(app).toContain('import ChatWidget from "./components/ChatWidget"');
  expect(app).toContain("<ChatWidget");
  expect(app).toContain("buildTabContext(view");
});

test("the widget receives the redacted context object, never raw transactions", () => {
  const mount = /<ChatWidget[^>]*\/>/s.exec(app)?.[0] ?? "";
  expect(mount).toContain("context={chatCtx}");
  expect(app).toContain("chatAvailableOn(view)");
  expect(mount).toContain("key={view}");
  expect(mount).not.toMatch(/txs=|accounts=/);
});

/* Kept as a source check: App needs the vault, router and a dozen stores to
 * render, so a render-level test would mostly test the mocks. The widget's own
 * behaviour is covered by components/ChatWidget.test.tsx. */
