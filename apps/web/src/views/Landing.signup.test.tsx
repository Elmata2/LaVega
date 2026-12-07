// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import Landing from "./Landing";
import { useAuthState } from "../authClient.js";
import type { Locale } from "../locale.js";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../authClient.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authClient.js")>();
  return { ...actual, useAuthState: vi.fn() };
});

let container: HTMLElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.mocked(useAuthState).mockReturnValue({ state: { kind: "signed-out" }, refresh: vi.fn() });
});

/* These forms are code-split, and the first real dynamic import costs a module
 * transform in Vitest. Warm the modules up once so the per-test `settle()` only
 * has to flush a cached import. */
beforeAll(async () => {
  await Promise.all([
    import("../components/SignInForm.js"),
    import("../components/SignUpForm.js"),
    import("../components/PasswordResetForms.js"),
  ]);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

/* The auth forms are code-split behind `React.lazy`, so they settle on a later
 * task than the click that opens them. This drains that task (and React's
 * re-render) without changing any assertion. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(locale: Locale, linkError = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(<Landing onEnter={() => {}} locale={locale} linkError={linkError} />));
  await settle();
  return container;
}

async function click(el: Element | null | undefined) {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await settle();
}

function dialog(el: HTMLElement): HTMLDialogElement {
  return el.querySelector("dialog") as HTMLDialogElement;
}

test.each([
  ["nl", "Vraag vroege toegang aan"],
  ["en", "Get early access"],
] as const)("%s: every account CTA opens the dialog on the sign-up view", async (locale, label) => {
  const el = await render(locale);
  const ctas = [...el.querySelectorAll("button, a")].filter(
    (n) => !dialog(el).contains(n) && n.textContent?.trim().startsWith(label),
  );
  expect(ctas.length).toBeGreaterThanOrEqual(3);
  for (const cta of ctas) {
    await click(cta);
    expect(dialog(el).open).toBe(true);
    expect(dialog(el).querySelector("#signup-consent")).not.toBeNull();
    expect(dialog(el).querySelector("#account-password")).toBeNull();
    await click(dialog(el).querySelector(".lp-signin-dialog-close"));
    expect(dialog(el).open).toBe(false);
  }
});

test("the dialog toggles between sign-up and sign-in", async () => {
  const el = await render("nl");
  const cta = [...el.querySelectorAll("button")].find(
    (b) => !dialog(el).contains(b) && b.textContent?.trim().startsWith("Vraag vroege toegang aan"),
  );
  await click(cta);
  await click(dialog(el).querySelector("[data-testid='auth-toggle']"));
  expect(dialog(el).querySelector("#account-password")).not.toBeNull();
  expect(dialog(el).querySelector("#signup-consent")).toBeNull();
  await click(dialog(el).querySelector("[data-testid='auth-toggle']"));
  expect(dialog(el).querySelector("#signup-consent")).not.toBeNull();
});

test("header Inloggen on the open sign-up view switches to sign-in and stays open", async () => {
  const el = await render("nl");
  const cta = [...el.querySelectorAll("button")].find(
    (b) => !dialog(el).contains(b) && b.textContent?.trim().startsWith("Vraag vroege toegang aan"),
  );
  await click(cta);
  expect(dialog(el).querySelector("#signup-consent")).not.toBeNull();
  const login = [...el.querySelectorAll("nav .login")].find(
    (b) => b.textContent?.trim() === "Inloggen",
  );
  await click(login);
  expect(dialog(el).open).toBe(true);
  expect(dialog(el).querySelector("#account-password")).not.toBeNull();
  expect(dialog(el).querySelector("#signup-consent")).toBeNull();
  await click(login);
  expect(dialog(el).open).toBe(false);
});

test.each([
  ["nl", "bevestigingslink"],
  ["en", "confirmation link"],
] as const)(
  "%s: a bad verification link opens sign-in with an explanation",
  async (locale, word) => {
    container = await render(locale, true);
    expect(dialog(container).open).toBe(true);
    expect(dialog(container).querySelector("#account-password")).not.toBeNull();
    expect(dialog(container).querySelector('[role="alert"]')?.textContent).toContain(word);
  },
);
