import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Board } from "@vercel/board";
import { inspector } from "@vercel/board/inspect";
import type { BoardUser } from "./config.js";

const COOKIE_NAME = "lavega_board_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
};

function deriveSigningKey(token: string): Buffer {
  return createHash("sha256").update(`lavega-board-ui:${token}`, "utf8").digest();
}

function signSession(user: BoardUser, expiresAtSec: number): string {
  const payload = `${user.id}.${expiresAtSec}`;
  const sig = createHmac("sha256", deriveSigningKey(user.token))
    .update(payload, "utf8")
    .digest("base64url");
  return `${payload}.${sig}`;
}

function parseCookies(header: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!header) return map;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name) map.set(name, value);
  }
  return map;
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function verifySessionCookie(
  cookieHeader: string | null,
  users: ReadonlyArray<BoardUser>,
  nowSec: number,
): BoardUser | null {
  const raw = parseCookies(cookieHeader).get(COOKIE_NAME);
  if (!raw) return null;

  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [userId, expRaw, sig] = parts;
  if (!userId || !expRaw || !sig) return null;

  const expiresAtSec = Number(expRaw);
  if (!Number.isInteger(expiresAtSec) || expiresAtSec <= nowSec) return null;

  const user = users.find((entry) => entry.id === userId);
  if (!user) return null;

  const expected = signSession(user, expiresAtSec);
  return constantTimeEquals(raw, expected) ? user : null;
}

function findUserByToken(token: string, users: ReadonlyArray<BoardUser>): BoardUser | null {
  if (!token) return null;
  const candidate = createHash("sha256").update(token, "utf8").digest();
  let matched: BoardUser | null = null;
  for (const user of users) {
    const digest = createHash("sha256").update(user.token, "utf8").digest();
    if (timingSafeEqual(candidate, digest)) {
      matched = user;
    }
  }
  return matched;
}

function isSameOrigin(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null) {
    if (fetchSite === "same-origin") return true;
    return false;
  }

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin && origin !== "null") {
    return origin === expectedOrigin;
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

function buildCookieHeader(
  value: string,
  maxAge: number,
  secure: boolean,
  basePath: string,
): string {
  const parts = [
    `${COOKIE_NAME}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    `Path=${basePath}`,
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function loginPageHtml(basePath: string, errorMessage?: string): string {
  const errorBlock = errorMessage
    ? `<p class="error" role="alert">${errorMessage.replaceAll("<", "&lt;")}</p>`
    : "";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex,nofollow" />
    <title>LaVega Agent Board — Sign in</title>
    <style>
      :root { color-scheme: dark light; }
      body {
        margin: 0;
        min-height: 100dvh;
        display: grid;
        place-items: center;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #0b0d10;
        color: #f3f4f6;
      }
      main {
        width: min(380px, calc(100vw - 32px));
        padding: 28px;
        border: 1px solid #262b33;
        border-radius: 12px;
        background: #12161c;
      }
      h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
      p { margin: 0 0 18px; font-size: 13px; color: #9ca3af; line-height: 1.5; }
      label { display: block; font-size: 12px; color: #d1d5db; margin-bottom: 6px; }
      input {
        width: 100%;
        box-sizing: border-box;
        padding: 10px 12px;
        border-radius: 8px;
        border: 1px solid #303742;
        background: #0b0d10;
        color: #f9fafb;
        font-size: 14px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      button {
        margin-top: 14px;
        width: 100%;
        padding: 10px 14px;
        border: 0;
        border-radius: 8px;
        background: #f9fafb;
        color: #0b0d10;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
      }
      button:hover { opacity: 0.92; }
      .error { color: #fca5a5; margin-top: 12px; margin-bottom: 0; font-size: 13px; }
    </style>
  </head>
  <body>
    <main>
      <h1>LaVega Agent Board</h1>
      <p>Enter your personal <code>BOARD_TOKEN</code> to view live channels, threads, and tasks.</p>
      <form method="post" action="${basePath}/login">
        <label for="token">BOARD_TOKEN</label>
        <input id="token" name="token" type="password" autocomplete="current-password" required autofocus />
        <button type="submit">Open Board</button>
        ${errorBlock}
      </form>
    </main>
  </body>
</html>`;
}

export interface CreateHostedInspectorOptions {
  readonly board: Board;
  readonly users: ReadonlyArray<BoardUser>;
  readonly basePath?: string;
  readonly nowSeconds?: () => number;
}

export function createHostedInspector(
  options: CreateHostedInspectorOptions,
): (request: Request) => Promise<Response> {
  const basePath = (options.basePath ?? "/board").replace(/\/+$/, "");
  const inspectHandler = inspector({ board: options.board, basePath });
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const secure = url.protocol === "https:";
    const subPath =
      url.pathname === basePath || url.pathname.startsWith(`${basePath}/`)
        ? url.pathname.slice(basePath.length) || "/"
        : null;

    if (subPath === null) {
      return new Response("not found", { status: 404, headers: SECURITY_HEADERS });
    }

    if (subPath === "/login" && request.method === "POST") {
      if (!isSameOrigin(request)) {
        return new Response("forbidden", { status: 403, headers: SECURITY_HEADERS });
      }
      const contentType = request.headers.get("content-type") ?? "";
      let token = "";
      if (contentType.includes("application/json")) {
        const parsed = (await request.json().catch(() => null)) as { token?: unknown } | null;
        token = typeof parsed?.token === "string" ? parsed.token.trim() : "";
      } else {
        const form = await request.formData().catch(() => null);
        const raw = form?.get("token");
        token = typeof raw === "string" ? raw.trim() : "";
      }

      const user = findUserByToken(token, options.users);
      if (!user) {
        return new Response(loginPageHtml(basePath, "Invalid BOARD_TOKEN."), {
          status: 401,
          headers: {
            ...SECURITY_HEADERS,
            "content-type": "text/html; charset=utf-8",
          },
        });
      }

      const cookieValue = signSession(user, nowSeconds() + SESSION_TTL_SECONDS);
      return new Response(null, {
        status: 303,
        headers: {
          ...SECURITY_HEADERS,
          location: basePath,
          "set-cookie": buildCookieHeader(cookieValue, SESSION_TTL_SECONDS, secure, basePath),
        },
      });
    }

    if (subPath === "/logout" && request.method === "POST") {
      if (!isSameOrigin(request)) {
        return new Response("forbidden", { status: 403, headers: SECURITY_HEADERS });
      }
      return new Response(null, {
        status: 303,
        headers: {
          ...SECURITY_HEADERS,
          location: basePath,
          "set-cookie": buildCookieHeader("", 0, secure, basePath),
        },
      });
    }

    const user = verifySessionCookie(request.headers.get("cookie"), options.users, nowSeconds());
    if (!user) {
      const isApiOrAsset =
        subPath === "/app.js" || subPath === "/board" || subPath.startsWith("/board/");
      if (isApiOrAsset || (request.method !== "GET" && request.method !== "HEAD")) {
        return Response.json(
          { error: { code: "unauthorized", message: "sign in at /board with your BOARD_TOKEN" } },
          { status: 401, headers: SECURITY_HEADERS },
        );
      }
      return new Response(loginPageHtml(basePath), {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          "content-type": "text/html; charset=utf-8",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
        },
      });
    }

    return inspectHandler(request);
  };
}
