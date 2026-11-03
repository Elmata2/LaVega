// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import ChatWidget from "./ChatWidget";
import { chatCopy } from "../copy/chat.js";
import { getChatEnabled } from "../settings.js";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const streamChat = vi.fn();
vi.mock("../api.js", () => ({ streamChat: (...a: unknown[]) => streamChat(...a) }));

let root: Root | null = null;
let container: HTMLElement | null = null;

function widget(configured: boolean, view = "overview") {
  return (
    <ChatWidget key={view} view={view} context={{ tab: view, context: {} }} configured={configured} />
  );
}

function mount(configured: boolean) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(widget(configured)));
  return container;
}

function type(el: HTMLElement, text: string) {
  const ta = el.querySelector("textarea") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(ta, text);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function send(el: HTMLElement) {
  const b = [...el.querySelectorAll("button")].find((x) => x.textContent === chatCopy.nl.send)!;
  await act(async () => (b as HTMLElement).click());
}

function openEnabled() {
  localStorage.setItem("lavega.chatEnabled", "1");
  const el = mount(true);
  click(launcher(el));
  return el;
}

function click(el: Element) {
  act(() => (el as HTMLElement).click());
}

function launcher(el: HTMLElement) {
  return el.querySelector(".chat-launcher") as HTMLElement;
}

beforeEach(() => {
  localStorage.clear();
  streamChat.mockReset();
  document.cookie = "lavega_locale=nl";
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

test("opted out by default: opening the panel shows the consent, not the input", () => {
  const el = mount(true);
  click(launcher(el));
  expect(el.textContent).toContain(chatCopy.nl.consent);
  expect(el.querySelector("textarea")).toBeNull();
  expect(getChatEnabled()).toBe(false);
});

test("the consent names Mistral and no other model provider", () => {
  for (const l of ["nl", "en"] as const) {
    expect(chatCopy[l].consent).toContain("Mistral");
    expect(chatCopy[l].consent).not.toMatch(/Anthropic|Claude|OpenAI/i);
  }
});

test("the consent does not claim numbers or dates are filtered, and warns about search queries", () => {
  for (const l of ["nl", "en"] as const) {
    expect(chatCopy[l].consent).not.toMatch(/IBANs, (bedragen|amounts)/i);
    expect(chatCopy[l].consent).not.toMatch(/bedragen en datums|amounts and dates/i);
  }
  expect(chatCopy.nl.consent).toContain(
    "IBANs, e-mailadressen, telefoonnummers en bedragen in tekst worden eerst weggefilterd; cijfers en data van dit tabblad gaan wel mee, rekeningnummers niet.",
  );
  expect(chatCopy.en.consent).toContain(
    "IBANs, email addresses, phone numbers and amounts in text are filtered out first; figures and dates from this tab are sent, account numbers are not.",
  );
  expect(chatCopy.nl.consent).toContain("een zoekvraag kan een winkel- of productnaam bevatten");
  expect(chatCopy.en.consent).toContain("a search can include a shop or product name");
});

test("switching it on persists and reveals the input", () => {
  const el = mount(true);
  click(launcher(el));
  const enable = [...el.querySelectorAll("button")].find(
    (b) => b.textContent === chatCopy.nl.enable,
  )!;
  click(enable);
  expect(getChatEnabled()).toBe(true);
  expect(el.querySelector("textarea")).not.toBeNull();
});

test("a stored opt-in is honoured on the next mount", () => {
  localStorage.setItem("lavega.chatEnabled", "1");
  const el = mount(true);
  click(launcher(el));
  expect(el.querySelector("textarea")).not.toBeNull();
});

test("it can be switched off again", () => {
  localStorage.setItem("lavega.chatEnabled", "1");
  const el = mount(true);
  click(launcher(el));
  const off = [...el.querySelectorAll("button")].find((b) => b.textContent === chatCopy.nl.disable)!;
  click(off);
  expect(getChatEnabled()).toBe(false);
  expect(el.querySelector("textarea")).toBeNull();
});

test("when the server has no AI key, one plain sentence and no env var name", () => {
  const el = mount(false);
  click(launcher(el));
  expect(el.textContent).toContain("De AI-assistent is nu niet beschikbaar.");
  expect(el.textContent).not.toMatch(/MISTRAL|API_KEY|_KEY/);
  expect(chatCopy.en.unavailable).toBe("The AI assistant isn't available right now.");
  expect(el.querySelector("textarea")).toBeNull();
});

test("sending forwards exactly the tab and its context to streamChat", async () => {
  localStorage.setItem("lavega.chatEnabled", "1");
  streamChat.mockResolvedValue(undefined);
  const el = mount(true);
  click(launcher(el));
  const ta = el.querySelector("textarea") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(ta, "hoi");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const send = [...el.querySelectorAll("button")].find((b) => b.textContent === chatCopy.nl.send)!;
  await act(async () => (send as HTMLElement).click());
  expect(streamChat).toHaveBeenCalledTimes(1);
  const body = streamChat.mock.calls[0][0];
  expect(Object.keys(body).sort()).toEqual(["context", "messages", "tab"]);
});

test("streamChat is never called while consent is off", async () => {
  const el = mount(true);
  click(launcher(el));
  expect(el.querySelector("textarea")).toBeNull();
  expect([...el.querySelectorAll("button")].some((b) => b.textContent === chatCopy.nl.send)).toBe(false);
  expect(streamChat).not.toHaveBeenCalled();
});

test("an error is not resent as history on the next turn", async () => {
  const el = openEnabled();
  streamChat.mockImplementationOnce(async (_b, h) => h.onError("kapot", undefined));
  type(el, "eerste");
  await send(el);
  expect(el.querySelector('[role="alert"]')?.textContent).toContain("kapot");
  streamChat.mockResolvedValueOnce(undefined);
  type(el, "tweede");
  await send(el);
  const msgs = streamChat.mock.calls[1][0].messages;
  expect(JSON.stringify(msgs)).not.toContain("kapot");
  expect(msgs.map((m: { role: string }) => m.role)).toEqual(["user", "user"]);
  expect(el.querySelector('[role="alert"]')).toBeNull();
});

test("switching tab starts a fresh conversation and aborts the in-flight request", async () => {
  const el = openEnabled();
  let signal: AbortSignal | undefined;
  streamChat.mockImplementationOnce((_b, _h, sig) => {
    signal = sig;
    return new Promise(() => {});
  });
  type(el, "overzicht vraag");
  await send(el);
  expect(el.textContent).toContain("overzicht vraag");
  act(() => root!.render(widget(true, "forecast")));
  expect(signal?.aborted).toBe(true);
  expect(el.textContent).not.toContain("overzicht vraag");
});

test("switching it off clears the conversation", async () => {
  const el = openEnabled();
  streamChat.mockResolvedValue(undefined);
  type(el, "oud");
  await send(el);
  click([...el.querySelectorAll("button")].find((b) => b.textContent === chatCopy.nl.disable)!);
  click([...el.querySelectorAll("button")].find((b) => b.textContent === chatCopy.nl.enable)!);
  type(el, "nieuw");
  await send(el);
  const msgs = streamChat.mock.calls[1][0].messages;
  expect(msgs).toEqual([{ role: "user", content: "nieuw" }]);
});

test("accessibility: labelled input, live log, readOnly while streaming, focus in and out, Escape closes", async () => {
  const el = openEnabled();
  const ta = el.querySelector("textarea") as HTMLTextAreaElement;
  expect(ta.getAttribute("aria-label")).toBe(chatCopy.nl.inputLabel);
  expect(el.querySelector('[role="log"]')?.getAttribute("aria-live")).toBe("polite");
  expect(document.activeElement).toBe(ta);

  let finish!: () => void;
  streamChat.mockImplementationOnce((_b, h) => new Promise<void>((r) => (finish = () => (h.onDone(), r()))));
  type(el, "hoi");
  await send(el);
  expect(ta.readOnly).toBe(true);
  expect(ta.disabled).toBe(false);
  await act(async () => finish());
  expect(ta.readOnly).toBe(false);
  expect(document.activeElement).toBe(ta);

  act(() => {
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(el.querySelector(".chat-panel")).toBeNull();
  expect(document.activeElement).toBe(launcher(el));
});
