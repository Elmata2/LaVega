import { describe, expect, it, vi } from "vitest";
import {
  createBrowserReader,
  isBrowserEnabled,
  isPdfUrl,
  toReaderResult,
  type PlaywrightBrowserLike,
  type PlaywrightContextLike,
  type PlaywrightLike,
  type PlaywrightPageLike,
} from "./browserFetch.js";

const docText = () =>
  "American Express Gold Card: spaar 1,2 Membership Rewards punten per uitgegeven euro. ".repeat(
    10,
  );

function makeFakePlaywright(opts: {
  status?: number;
  contentType?: string;
  texts?: string[];
  gotoError?: Error;
  launchError?: Error;
}) {
  const { status = 200, contentType = "text/html; charset=utf-8", texts = [docText()] } = opts;
  let evalIdx = 0;
  const routeCalls: string[] = [];
  const pageClose = vi.fn(async () => {});
  const contextClose = vi.fn(async () => {});
  const browserClose = vi.fn(async () => {});

  const page: PlaywrightPageLike = {
    route: vi.fn(async (_pattern, handler) => {
      for (const type of ["document", "script", "image", "font", "media"]) {
        await handler({
          request: () => ({ resourceType: () => type }),
          abort: async () => {
            routeCalls.push(`abort:${type}`);
          },
          continue: async () => {
            routeCalls.push(`continue:${type}`);
          },
        });
      }
    }),
    goto: vi.fn(async () => {
      if (opts.gotoError) throw opts.gotoError;
      return {
        status: () => status,
        headers: () => ({ "content-type": contentType }),
      };
    }),
    waitForLoadState: vi.fn(async () => {}),
    waitForTimeout: vi.fn(async () => {}),
    evaluate: vi.fn(async () => {
      const t = texts[Math.min(evalIdx, texts.length - 1)] ?? "";
      evalIdx++;
      return t as never;
    }),
    close: pageClose,
  };

  const context: PlaywrightContextLike = {
    newPage: vi.fn(async () => page),
    close: contextClose,
  };

  const browser: PlaywrightBrowserLike = {
    newContext: vi.fn(async () => context),
    close: browserClose,
  };

  const pw: PlaywrightLike = {
    chromium: {
      launch: vi.fn(async () => {
        if (opts.launchError) throw opts.launchError;
        return browser;
      }),
    },
  };

  return { pw, page, context, browser, routeCalls, pageClose, contextClose, browserClose };
}

describe("isBrowserEnabled", () => {
  it("defaults to true and disables on 0 / false / off", () => {
    expect(isBrowserEnabled({})).toBe(true);
    expect(isBrowserEnabled({ CATALOG_BROWSER: "1" })).toBe(true);
    expect(isBrowserEnabled({ CATALOG_BROWSER: "0" })).toBe(false);
    expect(isBrowserEnabled({ CATALOG_BROWSER: "false" })).toBe(false);
    expect(isBrowserEnabled({ CATALOG_BROWSER: "OFF" })).toBe(false);
  });
});

describe("isPdfUrl", () => {
  it("matches .pdf paths with or without query strings", () => {
    expect(isPdfUrl("https://example.com/tarieven.pdf")).toBe(true);
    expect(isPdfUrl("https://example.com/tarieven.PDF?v=2")).toBe(true);
    expect(isPdfUrl("https://example.com/creditcard/gold-card/")).toBe(false);
  });
});

describe("createBrowserReader", () => {
  it("renders html, blocks heavy assets, and reuses one browser instance", async () => {
    const fake = makeFakePlaywright({});
    const reader = createBrowserReader({
      settleMs: 0,
      retrySettleMs: 0,
      loadPlaywright: async () => fake.pw,
    });

    const r1 = await reader.read("https://www.americanexpress.com/nl-nl/creditcard/gold-card/");
    const r2 = await reader.read("https://www.americanexpress.com/nl-nl/creditcard/platinum-card/");
    expect(r1).toEqual({ ok: true, text: docText() });
    expect(r2).toEqual({ ok: true, text: docText() });
    expect(fake.pw.chromium.launch).toHaveBeenCalledTimes(1);
    expect(fake.pageClose).toHaveBeenCalledTimes(2);
    expect(fake.routeCalls).toContain("abort:image");
    expect(fake.routeCalls).toContain("abort:font");
    expect(fake.routeCalls).toContain("abort:media");
    expect(fake.routeCalls).toContain("continue:document");
    expect(fake.routeCalls).toContain("continue:script");

    await reader.close();
    expect(fake.contextClose).toHaveBeenCalledTimes(1);
    expect(fake.browserClose).toHaveBeenCalledTimes(1);
  });

  it("retries extraction once after settle when first read is too short", async () => {
    const fake = makeFakePlaywright({ texts: ["Loading...", docText()] });
    const reader = createBrowserReader({
      settleMs: 0,
      retrySettleMs: 1,
      loadPlaywright: async () => fake.pw,
    });

    const r = await reader.read("https://www.ing.nl/particulier/ing-punten/zo-spaar-je-ing-punten");
    expect(r).toEqual({ ok: true, text: docText() });
    expect(fake.page.evaluate).toHaveBeenCalledTimes(2);
    await reader.close();
  });

  it("skips PDF URLs and application/pdf responses without treating them as documents", async () => {
    const fake = makeFakePlaywright({ contentType: "application/pdf" });
    const reader = createBrowserReader({
      settleMs: 0,
      retrySettleMs: 0,
      loadPlaywright: async () => fake.pw,
    });

    const r1 = await reader.read("https://example.com/fees.pdf");
    expect(r1.ok).toBe(false);
    expect(fake.pw.chromium.launch).not.toHaveBeenCalled();

    const r2 = await reader.read("https://example.com/fees.html");
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toContain("pdf");
    await reader.close();
  });

  it("returns http error on 403/404 and closes the page", async () => {
    const fake = makeFakePlaywright({ status: 403 });
    const reader = createBrowserReader({
      settleMs: 0,
      retrySettleMs: 0,
      loadPlaywright: async () => fake.pw,
    });

    const r = await reader.read("https://example.com/blocked");
    expect(r).toEqual({ ok: false, reason: "browser 403", kind: "http" });
    expect(fake.pageClose).toHaveBeenCalledTimes(1);
    await reader.close();
  });

  it("returns timeout kind on navigation timeout", async () => {
    const fake = makeFakePlaywright({
      gotoError: new Error("page.goto: Timeout 30000ms exceeded."),
    });
    const reader = createBrowserReader({
      timeoutMs: 30_000,
      settleMs: 0,
      retrySettleMs: 0,
      loadPlaywright: async () => fake.pw,
    });

    const r = await reader.read("https://example.com/slow");
    expect(r).toEqual({ ok: false, reason: "browser timeout after 30000 ms", kind: "timeout" });
    expect(fake.pageClose).toHaveBeenCalledTimes(1);
    await reader.close();
  });

  it("fails gracefully with unavailable when playwright or chromium is missing", async () => {
    const reader1 = createBrowserReader({ loadPlaywright: async () => null });
    const r1 = await reader1.read("https://example.com/page");
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.kind).toBe("unavailable");

    const fake = makeFakePlaywright({
      launchError: new Error("browserType.launch: Executable doesn't exist at /ms-playwright/..."),
    });
    const reader2 = createBrowserReader({ loadPlaywright: async () => fake.pw });
    const r2 = await reader2.read("https://example.com/page");
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.kind).toBe("unavailable");
    // Second call short-circuits without trying launch again.
    const r3 = await reader2.read("https://example.com/page2");
    expect(r3.ok).toBe(false);
    expect(fake.pw.chromium.launch).toHaveBeenCalledTimes(1);
  });

  it("toReaderResult narrows unavailable to network", () => {
    expect(toReaderResult({ ok: false, reason: "missing", kind: "unavailable" })).toEqual({
      ok: false,
      reason: "missing",
      kind: "network",
    });
    expect(toReaderResult({ ok: true, text: "abc" })).toEqual({ ok: true, text: "abc" });
  });
});
