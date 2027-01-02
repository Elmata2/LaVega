// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import BankLink from "./BankLink";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

type FetchCall = { url: string; init?: RequestInit };

function mockFetch(aspsps: { name: string; country: string }[]) {
  const original = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/api/eb/auth")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ url: "https://bank.example/auth" }),
      } as unknown as Response;
    }
    return { ok: true, status: 200, json: async () => ({ aspsps }) } as unknown as Response;
  }) as unknown as typeof fetch;
  return {
    calls,
    restore() {
      globalThis.fetch = original;
    },
  };
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<BankLink busy={false} onRefresh={() => {}} />);
  });
  await flush();
  return container;
}

function byText(selector: string, text: string): HTMLElement {
  const hit = [...container!.querySelectorAll(selector)].find((n) =>
    (n.textContent ?? "").includes(text),
  );
  if (!hit) throw new Error(`no ${selector} containing "${text}"`);
  return hit as HTMLElement;
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

test("initial load fetches the bank list with psu_type=personal", async () => {
  const mock = mockFetch([{ name: "ING", country: "NL" }]);
  try {
    await render();
    click(byText("button", "Koppel je bank"));
    await flush();
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0].url).toContain("psu_type=personal");
  } finally {
    mock.restore();
  }
});

const BAD_AUTH_URLS = [
  "javascript:alert(1)",
  "data:text/html,<script>x</script>",
  "http://bank.example/auth",
  "//bank.example/auth",
  "https://",
  "not a url",
];

for (const badUrl of BAD_AUTH_URLS) {
  test(`an authorisation URL of ${JSON.stringify(badUrl)} is refused instead of navigated to`, async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes("/api/eb/auth")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ url: badUrl }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ aspsps: [{ name: "ING", country: "NL" }] }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    try {
      await render();
      click(byText("button", "Koppel je bank"));
      await flush();
      const before = window.location.href;
      click(byText("button", "Autoriseer"));
      await flush();
      expect(window.location.href).toBe(before);
      expect(container!.textContent).toContain("niet met https begint");
    } finally {
      globalThis.fetch = original;
    }
  });
}

test("connecting a bank sends no account type: the server always uses personal", async () => {
  const mock = mockFetch([{ name: "ING", country: "NL" }]);
  try {
    await render();
    click(byText("button", "Koppel je bank"));
    await flush();
    click(byText("button", "Autoriseer"));
    await flush();
    const auth = mock.calls.find((c) => c.url.includes("/api/eb/auth"));
    expect(JSON.parse(auth!.init!.body as string)).toEqual({ name: "ING", country: "NL" });
  } finally {
    mock.restore();
  }
});

test("there is no business option or account-type toggle", async () => {
  const m = mockFetch([{ name: "ING", country: "NL" }]);
  try {
    await render();
    expect(container!.querySelector(".scope-switch")).toBeNull();
    expect(container!.textContent).not.toContain("Zakelijk");
  } finally {
    m.restore();
  }
});

test("shows when all banks were last refreshed, and nothing when that is unknown", async () => {
  const mock = mockFetch([]);
  try {
    localStorage.removeItem("lavega.ebAllReadAt");
    expect((await render()).textContent).not.toMatch(/laatst ververst|last refreshed/i);
    act(() => root!.unmount());
    container!.remove();
    localStorage.setItem("lavega.ebAllReadAt", String(new Date(2027, 0, 2, 16, 45).getTime()));
    expect((await render()).textContent).toMatch(/(laatst ververst|last refreshed): .*16:45/i);
  } finally {
    localStorage.removeItem("lavega.ebAllReadAt");
    mock.restore();
  }
});
