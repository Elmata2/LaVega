import { looksLikeDocument, type ReaderFailureKind, type ReaderResult } from "./readerFetch.js";

export type BrowserFailureKind = ReaderFailureKind | "unavailable";
export type BrowserResult =
  | { ok: true; text: string }
  | { ok: false; reason: string; kind: BrowserFailureKind };

const DEFAULT_TIMEOUT_MS = 30_000;
const NETWORK_IDLE_CAP_MS = 8_000;
const DEFAULT_SETTLE_MS = 800;
const RETRY_SETTLE_MS = 1_500;
const BLOCKED_RESOURCE_TYPES = new Set(["image", "media", "font"]);

/** Minimal Playwright surface needed by the browser reader (injectable for tests). */
export interface PlaywrightPageLike {
  route(
    url: string,
    handler: (route: {
      request(): { resourceType(): string };
      abort(): Promise<void>;
      continue(): Promise<void>;
    }) => Promise<void> | void,
  ): Promise<void>;
  goto(
    url: string,
    options?: { waitUntil?: "domcontentloaded" | "load" | "networkidle"; timeout?: number },
  ): Promise<{ status(): number; headers(): Record<string, string> } | null>;
  waitForLoadState(
    state: "networkidle" | "load" | "domcontentloaded",
    options?: { timeout?: number },
  ): Promise<void>;
  waitForTimeout(timeout: number): Promise<void>;
  evaluate<R>(fn: () => R): Promise<R>;
  close(): Promise<void>;
}

export interface PlaywrightContextLike {
  newPage(): Promise<PlaywrightPageLike>;
  close(): Promise<void>;
}

export interface PlaywrightBrowserLike {
  newContext(options?: {
    locale?: string;
    extraHTTPHeaders?: Record<string, string>;
    viewport?: { width: number; height: number };
  }): Promise<PlaywrightContextLike>;
  close(): Promise<void>;
}

export interface PlaywrightLike {
  chromium: {
    launch(options?: { headless?: boolean }): Promise<PlaywrightBrowserLike>;
  };
}

export function isBrowserEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.CATALOG_BROWSER?.trim().toLowerCase();
  return v !== "0" && v !== "false" && v !== "off";
}

export function isPdfUrl(url: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(url).pathname);
  } catch {
    return /\.pdf(?:[?#]|$)/i.test(url);
  }
}

/** Runs inside the browser page to extract visible text across both light DOM and
 *  open Shadow DOM (e.g. ING Lion/Lit web components). */
export function extractPageTextInBrowser(): string {
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"]);
  const BLOCK_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "BLOCKQUOTE",
    "BR",
    "DD",
    "DIV",
    "DL",
    "DT",
    "FIELDSET",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "FORM",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HR",
    "LI",
    "MAIN",
    "NAV",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "TABLE",
    "TBODY",
    "TD",
    "TFOOT",
    "TH",
    "THEAD",
    "TR",
    "UL",
  ]);

  const chunks: string[] = [];

  const isHidden = (el: Element): boolean => {
    if ((el as HTMLElement).hidden) return true;
    const style = window.getComputedStyle(el);
    return style.display === "none" || style.visibility === "hidden";
  };

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.replace(/\s+/g, " ") ?? "";
      if (text.trim()) chunks.push(text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (isHidden(el)) return;
      if (BLOCK_TAGS.has(el.tagName)) chunks.push("\n");
      if (el.shadowRoot) {
        walk(el.shadowRoot);
      }
      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }
      if (BLOCK_TAGS.has(el.tagName)) chunks.push("\n");
      return;
    }
    for (const child of Array.from(node.childNodes)) {
      walk(child);
    }
  };

  if (document.body) walk(document.body);
  return chunks
    .join(" ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function classifyError(
  e: unknown,
  timeoutMs: number,
): { reason: string; kind: BrowserFailureKind } {
  const msg = e instanceof Error ? e.message : String(e);
  if (
    /browser unavailable|Executable doesn't exist|Cannot find (?:package|module) 'playwright'/i.test(
      msg,
    )
  ) {
    const firstLine = msg.split("\n")[0] ?? msg;
    return {
      reason: firstLine.startsWith("browser unavailable")
        ? firstLine
        : `browser unavailable: ${firstLine}`,
      kind: "unavailable",
    };
  }
  if (/timeout|timed out/i.test(msg)) {
    return { reason: `browser timeout after ${timeoutMs} ms`, kind: "timeout" };
  }
  return { reason: `browser ${msg.split("\n")[0]}`, kind: "network" };
}

async function defaultLoadPlaywright(): Promise<PlaywrightLike | null> {
  try {
    const mod = (await import("playwright")) as unknown as PlaywrightLike;
    return mod?.chromium ? mod : null;
  } catch {
    return null;
  }
}

export interface BrowserReader {
  read(url: string): Promise<BrowserResult>;
  close(): Promise<void>;
}

/** Lazy headless Chromium reader that shares one browser instance across a sweep.
 *  Fails gracefully with `kind: "unavailable"` when Playwright or Chromium is absent. */
export function createBrowserReader(
  opts: {
    timeoutMs?: number;
    settleMs?: number;
    retrySettleMs?: number;
    loadPlaywright?: () => Promise<PlaywrightLike | null>;
  } = {},
): BrowserReader {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
  const retrySettleMs = opts.retrySettleMs ?? RETRY_SETTLE_MS;
  const loadPlaywright = opts.loadPlaywright ?? defaultLoadPlaywright;

  let browserPromise: Promise<PlaywrightBrowserLike> | null = null;
  let contextPromise: Promise<PlaywrightContextLike> | null = null;
  let unavailableReason: string | null = null;

  const ensureContext = async (): Promise<PlaywrightContextLike> => {
    if (unavailableReason) throw new Error(unavailableReason);
    if (!contextPromise) {
      contextPromise = (async () => {
        const pw = await loadPlaywright();
        if (!pw) {
          unavailableReason = "browser unavailable: playwright module not installed";
          throw new Error(unavailableReason);
        }
        browserPromise = pw.chromium.launch({ headless: true });
        const browser = await browserPromise;
        return browser.newContext({
          locale: "nl-NL",
          extraHTTPHeaders: { "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8" },
          viewport: { width: 1280, height: 800 },
        });
      })().catch((e) => {
        contextPromise = null;
        browserPromise = null;
        const classified = classifyError(e, timeoutMs);
        if (classified.kind === "unavailable") unavailableReason = classified.reason;
        throw e;
      });
    }
    return contextPromise;
  };

  return {
    async read(url: string): Promise<BrowserResult> {
      if (isPdfUrl(url)) {
        return { ok: false, reason: "browser skipped pdf", kind: "http" };
      }
      if (unavailableReason) {
        return { ok: false, reason: unavailableReason, kind: "unavailable" };
      }

      let page: PlaywrightPageLike | null = null;
      try {
        const context = await ensureContext();
        page = await context.newPage();
        await page.route("**/*", (route) => {
          if (BLOCKED_RESOURCE_TYPES.has(route.request().resourceType())) {
            return route.abort();
          }
          return route.continue();
        });

        const response = await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: timeoutMs,
        });
        if (!response) {
          return { ok: false, reason: "browser empty response", kind: "network" };
        }
        const status = response.status();
        if (status >= 400) {
          return { ok: false, reason: `browser ${status}`, kind: "http" };
        }
        const ct = (response.headers()["content-type"] ?? "").toLowerCase();
        if (ct.includes("application/pdf")) {
          return { ok: false, reason: "browser skipped pdf", kind: "http" };
        }

        await page
          .waitForLoadState("networkidle", { timeout: Math.min(NETWORK_IDLE_CAP_MS, timeoutMs) })
          .catch(() => {});
        if (settleMs > 0) await page.waitForTimeout(settleMs);

        let text = await page.evaluate(extractPageTextInBrowser);
        if (!looksLikeDocument(text).ok && retrySettleMs > 0) {
          await page.waitForTimeout(retrySettleMs);
          text = await page.evaluate(extractPageTextInBrowser);
        }
        return { ok: true, text };
      } catch (e) {
        return { ok: false, ...classifyError(e, timeoutMs) };
      } finally {
        if (page) await page.close().catch(() => {});
      }
    },

    async close(): Promise<void> {
      const ctx = contextPromise;
      const br = browserPromise;
      contextPromise = null;
      browserPromise = null;
      if (ctx) {
        await ctx.then((c) => c.close()).catch(() => {});
      }
      if (br) {
        await br.then((b) => b.close()).catch(() => {});
      }
    },
  };
}

/** Narrow a BrowserResult to ReaderResult for callers that share reader handling. */
export function toReaderResult(r: BrowserResult): ReaderResult {
  if (r.ok) return r;
  return {
    ok: false,
    reason: r.reason,
    kind: r.kind === "unavailable" ? "network" : r.kind,
  };
}
