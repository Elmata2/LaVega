// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AgentApi } from "../api.js";
import { instinctCopy } from "../copy/instinct.js";
import type { Locale } from "../locale.js";

vi.mock("../authClient.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../authClient.js")>()),
  useAuthState: () => ({
    state: { kind: "signed-in", id: "u1", email: "a@example.nl" },
    refresh: () => {},
  }),
}));
import AgentFeed from "./AgentFeed";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;
beforeEach(() => {
  document.cookie = "lavega_locale=nl";
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
});

function fakeApi(over: Partial<AgentApi> = {}): AgentApi {
  return {
    getSettings: vi.fn(async () => ({
      kind: "ok" as const,
      settings: null,
      bankConnected: true,
      consentVersion: "v1",
      vapidPublicKey: null,
    })),
    putSettings: vi.fn(),
    turnOff: vi.fn(),
    putPush: vi.fn(),
    deletePush: vi.fn(),
    listFeed: vi.fn(async () => ({ kind: "ok" as const, events: [], next: null })),
    deleteEvent: vi.fn(async () => true),
    getWhatsapp: vi.fn(async () => ({
      kind: "ok" as const,
      linked: false,
      phone: null,
      number: null,
    })),
    createLinkCode: vi.fn(),
    unlinkWhatsapp: vi.fn(),
    deleteConversation: vi.fn(async () => true),
    listMemories: vi.fn(async () => ({ kind: "ok" as const, memories: [] })),
    deleteMemory: vi.fn(async () => true),
    deleteAllMemories: vi.fn(async () => true),
    ...over,
  } as unknown as AgentApi;
}

async function render(agentOff: boolean, api: AgentApi = fakeApi(), locale: Locale = "nl") {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<AgentFeed locale={locale} api={api} agentOff={agentOff} />);
  });
  await act(async () => {});
  return container;
}

/** The daily message is on and consent is current, so linking WOULD be offered. */
const enabledApi = (over: Partial<AgentApi> = {}): AgentApi =>
  fakeApi({
    getSettings: vi.fn(async () => ({
      kind: "ok" as const,
      settings: {
        enabled: true,
        channels: ["feed" as const],
        sendHour: 8,
        locale: "nl" as const,
        email: null,
        consentVersion: "v1",
        consentedAt: "2026-11-10T08:00:00.000Z",
      },
      bankConnected: true,
      consentVersion: "v1",
      vapidPublicKey: null,
    })),
    ...over,
  });

const hasButton = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll("button")].some((b) => b.textContent === label);

const c = instinctCopy.nl;

test("Meldingen renders the messages and, below them, the daily message settings", async () => {
  const el = await render(false);
  const text = el.textContent ?? "";
  expect(text).toContain(c.feed.title);
  expect(text).toContain(c.consent[0]!.items[0]);
  expect(text).toContain(c.consentCheckbox);
  expect(text.indexOf(c.feed.title)).toBeLessThan(text.indexOf(c.consent[0]!.heading));
  expect(text).not.toContain("Naar Profiel voor de instellingen");
});

test("agent off: Meldingen shows the setup only, no empty message list", async () => {
  const el = await render(true);
  const text = el.textContent ?? "";
  expect(text).toContain(c.consent[0]!.items[0]);
  expect(el.querySelector(`[aria-label="${c.feed.title}"]`)).toBeNull();
});

test("turning the agent on keeps the settings mounted, so the saved notice stays", async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const api = fakeApi();
  const draw = (agentOff: boolean) =>
    act(async () => {
      root!.render(<AgentFeed locale="nl" api={api} agentOff={agentOff} />);
    });
  await draw(true);
  await act(async () => {});
  const before = container.querySelector(`section[aria-label="${c.title}"]`);
  expect(before).not.toBeNull();
  // Mark the settings node: a remount would drop the mark.
  before!.setAttribute("data-mark", "kept");
  await draw(false);
  await act(async () => {});
  const after = container.querySelector(`section[aria-label="${c.title}"]`);
  expect(after?.getAttribute("data-mark")).toBe("kept");
  expect(container.querySelector(`[aria-label="${c.feed.title}"]`)).not.toBeNull();
});

test("the stored-events list is not shown twice in Meldingen", async () => {
  const el = await render(false);
  expect(el.textContent).not.toContain(c.storedHeading);
});

/* The channel is switched off on the server (missing WhatsApp config): 503 on both the
 * status read and the code request. The app must not offer a link action it cannot honour. */
const unavailable = { getWhatsapp: vi.fn(async () => ({ kind: "unavailable" as const })) };

test("a switched-off WhatsApp channel hides the link action and says so (NL)", async () => {
  const el = await render(false, enabledApi(unavailable));
  expect(hasButton(el, c.whatsappLink)).toBe(false);
  expect(el.textContent).toContain(c.whatsappUnavailable);
  expect(el.textContent).not.toContain(c.whatsappAiConsent);
});

test("a switched-off WhatsApp channel hides the link action and says so (EN)", async () => {
  const en = instinctCopy.en;
  const el = await render(false, enabledApi(unavailable), "en");
  expect(hasButton(el, en.whatsappLink)).toBe(false);
  expect(el.textContent).toContain(en.whatsappUnavailable);
  expect(el.textContent).not.toContain(en.whatsappAiConsent);
});

test("a configured WhatsApp channel still offers the link action", async () => {
  const el = await render(false, enabledApi());
  expect(hasButton(el, c.whatsappLink)).toBe(true);
  expect(el.textContent).toContain(c.whatsappAiConsent);
  expect(el.textContent).not.toContain(c.whatsappUnavailable);
});

test("switching WhatsApp off mid-linking stops polling and switches to unavailable", async () => {
  vi.useFakeTimers();
  try {
    let polls = 0;
    const api = enabledApi({
      getWhatsapp: vi.fn(async () => {
        polls += 1;
        if (polls === 1)
          return { kind: "ok" as const, linked: false, phone: null, number: "+31 6 0000 0000" };
        return { kind: "unavailable" as const };
      }),
      createLinkCode: vi.fn(async () => ({
        kind: "ok" as const,
        code: "LV-123456",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
        number: "+31 6 0000 0000",
      })),
    });
    const el = await render(false, api);
    const aiLabel = [...el.querySelectorAll("label")].find((l) =>
      l.textContent?.includes(c.whatsappAiConsent),
    );
    const aiBox = aiLabel?.querySelector<HTMLInputElement>("input") ?? null;
    expect(aiBox).not.toBeNull();
    await act(async () => aiBox!.click());
    const linkBtn = [...el.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === c.whatsappLink,
    );
    expect(linkBtn).toBeDefined();
    await act(async () => linkBtn!.click());
    expect(el.textContent).toContain("LV-123456");

    // Next poll returns 503 unavailable: polling stops and link UI is replaced with unavailable copy.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(el.textContent).toContain(c.whatsappUnavailable);
    expect(hasButton(el, c.whatsappLink)).toBe(false);
    const callsAfterUnavailable = (api.getWhatsapp as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect((api.getWhatsapp as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      callsAfterUnavailable,
    );
  } finally {
    vi.useRealTimers();
  }
});
