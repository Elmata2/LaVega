// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { dismissAlert, setAlertsOwner } from "./alertsResource";
import { portfolioChat } from "./portfolioAgents";
import {
  getSession,
  passwordResetCallbackUrl,
  requestPasswordReset,
  resendVerificationEmail,
  resetPassword,
  signIn,
  signOut,
  signUp,
  verificationCallbackUrl,
} from "./auth-client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setAlertsOwner(null);
  localStorage.clear();
});

test("getSession returns null when auth is not configured (503)", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ problems: ["Authentication is not configured"] }), {
          status: 503,
        }),
      ),
    ),
  );
  expect(await getSession()).toEqual({ status: "unconfigured" });
});

test("getSession returns anonymous when configured but no cookie", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("null", { status: 200 }))),
  );
  expect(await getSession()).toEqual({ status: "anonymous" });
  expect(fetch).toHaveBeenCalledWith("/api/auth/get-session", {
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });
});

test("getSession returns the session when a user is signed in", async () => {
  const body = { session: { id: "s1" }, user: { id: "u1", email: "jort@example.com" } };
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))),
  );
  expect(await getSession()).toEqual({ status: "authenticated", user: body.user });
});

test("signUp posts name, email and password to sign-up/email", async () => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify({ user: { id: "u1" } }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
  const result = await signUp({
    name: "Jort",
    email: "jort@example.com",
    password: "correct horse battery staple",
  });
  expect(result).toEqual({ ok: true });
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/sign-up/email", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Jort",
      email: "jort@example.com",
      password: "correct horse battery staple",
      callbackURL: verificationCallbackUrl(),
    }),
  });
});

test("signUp with no session token asks the person to confirm their email", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ token: null, user: { id: "u1" } }), { status: 200 }),
      ),
    ),
  );
  expect(
    await signUp({ name: "Jort", email: "jort@example.com", password: "correct horse" }),
  ).toEqual({ ok: true, pendingVerification: true });
});

test("resendVerificationEmail sends callback to Better Auth", async () => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify({ status: true }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
  expect(await resendVerificationEmail("jort@example.com")).toEqual({ ok: true });
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/send-verification-email", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "jort@example.com", callbackURL: verificationCallbackUrl() }),
  });
});

test("password recovery sends reset callback and exchanges token for new password", async () => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify({ status: true }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
  expect(await requestPasswordReset("jort@example.com")).toEqual({ ok: true });
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/request-password-reset", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "jort@example.com", redirectTo: passwordResetCallbackUrl() }),
  });
  expect(await resetPassword("reset-token", "new password")).toEqual({ ok: true });
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/reset-password", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: "reset-token", newPassword: "new password" }),
  });
});

test("signUp surfaces the server's error message", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ message: "Email address al in gebruik" }), { status: 422 }),
      ),
    ),
  );
  const result = await signUp({ name: "Jort", email: "jort@example.com", password: "x" });
  expect(result).toEqual({ ok: false, message: "Email address al in gebruik" });
});

test("signIn posts email and password to sign-in/email", async () => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify({ user: { id: "u1" } }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
  const result = await signIn({
    email: "jort@example.com",
    password: "correct horse battery staple",
  });
  expect(result).toEqual({ ok: true });
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/sign-in/email", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "jort@example.com", password: "correct horse battery staple" }),
  });
});

test("signIn surfaces a fallback message when the server sends none", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({}), { status: 401 }))),
  );
  const result = await signIn({ email: "jort@example.com", password: "wrong" });
  expect(result).toEqual({ ok: false, message: "Sign-in failed." });
});

test("signOut posts JSON to sign-out", async () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  await signOut();
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/sign-out", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
});

test("signOut rejects on a 500 without leaking the body", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("secret body", { status: 500 }))),
  );
  await expect(signOut()).rejects.toThrow("sign-out-failed");
});

test("signOut rejects on a network error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("offline"))),
  );
  await expect(signOut()).rejects.toThrow("sign-out-failed");
});

test("signOut drops every user-scoped cache before it posts", async () => {
  localStorage.setItem("lavega.investing.dashboard.user-a", "{}");
  setAlertsOwner("user-a");
  dismissAlert("alert-a");
  const chat = portfolioChat("warren_buffett", "thread-1");

  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
  vi.stubGlobal("fetch", fetchMock);
  await signOut();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem("lavega.investing.dashboard.user-a")).toBeNull();
  /* The chat cache is keyed by thread id alone, so the old conversation must be
   * gone rather than shared with whoever signs in next. */
  expect(portfolioChat("warren_buffett", "thread-1")).not.toBe(chat);
  /* No owner: a stray dismissal writes nothing under the account that left. */
  dismissAlert("alert-b");
  expect(
    JSON.parse(localStorage.getItem("lavega.investing.dismissedAlerts.user-a") ?? "[]"),
  ).toEqual(["alert-a"]);
});
