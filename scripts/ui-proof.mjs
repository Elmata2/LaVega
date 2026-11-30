#!/usr/bin/env node
/**
 * Automated UI screenshot proof runner for @lavega/web and @lavega/investing-web.
 *
 * Boots the target app against deterministic synthetic fixtures (no real user
 * data or secrets), captures desktop + mobile PNGs via `agent-browser` (local)
 * or `playwright` (CI fallback), writes PNGs + `gallery.md`, and tears down
 * cleanly.
 *
 * Usage:
 *   bun run ui:proof
 *   bun run ui:proof --app=web --modes=overview,plan,optimise
 *   bun run ui:proof --app=investing --modes=overview,positions,position-aapl,research
 *   bun run ui:proof --app=investing --engine=playwright --out=.artifacts/ui-proof/pr-410
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const WEB_MODES = {
  overview: "/app",
  plan: "/app/plan",
  accounts: "/app/accounts",
  transactions: "/app/transactions",
  forecast: "/app/forecast",
  bills: "/app/bills",
  backup: "/app/backup",
  optimise: "/app/optimalisatie",
  points: "/app/punten",
  profile: "/app/profiel",
  "about-you": "/app/about-you",
  "w-start": "/app/preview",
  "w-work": "/app/preview",
  "w-spend": "/app/preview",
  "w-cards": "/app/preview",
  "w-goal": "/app/preview",
  "w-risk": "/app/preview",
  "w-upload": "/app/preview",
  dialog: "/app/preview",
  gate: "/app/preview",
  signin: "/app/preview",
  status: "/app/preview",
};

const INVESTING_MODES = {
  overview: "/",
  positions: "/positions",
  "position-aapl": "/positions/AAPL",
  "net-worth": "/net-worth",
  reports: "/reports",
  research: "/agents/research",
};

const DEFAULT_MODES = {
  web: ["overview", "plan", "optimise", "accounts"],
  investing: ["overview", "positions", "position-aapl", "research"],
};

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

function parseArgs(argv) {
  const opts = {
    app: "web",
    modes: null,
    viewports: ["desktop", "mobile"],
    dataset: "fixture",
    port: null,
    apiPort: 8788,
    engine: "auto",
    outDir: null,
  };
  for (const arg of argv) {
    if (arg.startsWith("--app=")) {
      opts.app = arg.slice("--app=".length).trim();
    } else if (arg.startsWith("--modes=")) {
      opts.modes = arg
        .slice("--modes=".length)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--viewports=")) {
      opts.viewports = arg
        .slice("--viewports=".length)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--dataset=")) {
      opts.dataset = arg.slice("--dataset=".length).trim();
    } else if (arg.startsWith("--port=")) {
      opts.port = Number(arg.slice("--port=".length));
    } else if (arg.startsWith("--engine=")) {
      opts.engine = arg.slice("--engine=".length).trim();
    } else if (arg.startsWith("--out=")) {
      opts.outDir = arg.slice("--out=".length).trim();
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: bun run ui:proof [--app=web|investing] [--modes=...] [--viewports=desktop,mobile] [--engine=auto|agent-browser|playwright] [--out=<dir>]",
          `Web modes: ${Object.keys(WEB_MODES).join(", ")}`,
          `Investing modes: ${Object.keys(INVESTING_MODES).join(", ")}`,
        ].join("\n"),
      );
      process.exit(0);
    }
  }
  if (opts.app !== "web" && opts.app !== "investing") {
    throw new Error(`Unknown --app="${opts.app}". Valid: web, investing`);
  }
  const catalog = opts.app === "web" ? WEB_MODES : INVESTING_MODES;
  opts.modes = opts.modes ?? DEFAULT_MODES[opts.app];
  opts.port = opts.port ?? (opts.app === "web" ? 5174 : 5173);

  for (const mode of opts.modes) {
    if (!(mode in catalog)) {
      throw new Error(
        `Unknown mode "${mode}" for --app=${opts.app}. Valid: ${Object.keys(catalog).join(", ")}`,
      );
    }
  }
  for (const vp of opts.viewports) {
    if (!(vp in VIEWPORTS)) {
      throw new Error(`Unknown viewport "${vp}". Valid: ${Object.keys(VIEWPORTS).join(", ")}`);
    }
  }
  return opts;
}

function hasAgentBrowser() {
  const res = spawnSync("agent-browser", ["--version"], { encoding: "utf8" });
  return res.status === 0;
}

function resolveEngine(requested) {
  if (requested === "agent-browser") {
    if (!hasAgentBrowser()) throw new Error("agent-browser CLI not found on PATH.");
    return "agent-browser";
  }
  if (requested === "playwright") return "playwright";
  return hasAgentBrowser() ? "agent-browser" : "playwright";
}

function runAgentBrowser(session, args) {
  const res = spawnSync("agent-browser", ["--session", session, ...args], {
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(
      `agent-browser ${args.join(" ")} failed (code ${res.status}): ${(res.stderr || res.stdout || "").trim()}`,
    );
  }
  return res.stdout.trim();
}

async function isPortOpen(port, path = "/") {
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      signal: AbortSignal.timeout(1000),
    });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

async function waitForServer(port, path = "/", timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isPortOpen(port, path)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for server on http://127.0.0.1:${port}${path}`);
}

function buildUrl(opts, mode) {
  if (opts.app === "web") {
    return `http://127.0.0.1:${opts.port}${WEB_MODES[mode]}?m=${mode}&d=${opts.dataset}`;
  }
  return `http://127.0.0.1:${opts.port}${INVESTING_MODES[mode]}`;
}

async function startServers(opts) {
  const children = [];
  const tempDirs = [];

  if (opts.app === "web") {
    if (!(await isPortOpen(opts.port))) {
      const webDir = resolve("apps/web");
      const viteBin = join(webDir, "node_modules", ".bin", "vite");
      const child = spawn(
        viteBin,
        ["--host", "127.0.0.1", "--port", String(opts.port), "--strictPort"],
        {
          cwd: webDir,
          env: { ...process.env, LAVEGA_PREVIEW: "1" },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      children.push(child);
      await waitForServer(opts.port);
    }
  } else {
    if (!(await isPortOpen(opts.apiPort, "/health"))) {
      const dataDir = mkdtempSync(join(tmpdir(), "lavega-ui-proof-"));
      tempDirs.push(dataDir);
      const serverDir = resolve("apps/investing-server");
      const tsxBin = resolve("node_modules", ".bin", "tsx");
      const apiChild = spawn(tsxBin, ["src/standalone.ts"], {
        cwd: serverDir,
        env: {
          ...process.env,
          INVESTING_DEV_FIXTURE: "1",
          PORT: String(opts.apiPort),
          LAVEGA_DATA_DIR: dataDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      children.push(apiChild);
      await waitForServer(opts.apiPort, "/health");
    }
    if (!(await isPortOpen(opts.port))) {
      const webDir = resolve("apps/investing-web");
      const viteBin = join(webDir, "node_modules", ".bin", "vite");
      const webChild = spawn(
        viteBin,
        ["--host", "127.0.0.1", "--port", String(opts.port), "--strictPort"],
        {
          cwd: webDir,
          env: { ...process.env },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      children.push(webChild);
      await waitForServer(opts.port);
    }
  }

  return {
    cleanup() {
      for (const child of children) {
        try {
          child.kill("SIGTERM");
        } catch {
          /* ignore */
        }
      }
      for (const dir of tempDirs) {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    },
  };
}

async function captureWithAgentBrowser(opts, outDir) {
  const session = `lavega-ui-proof-${process.pid}`;
  const captured = [];
  try {
    for (const vpName of opts.viewports) {
      const vp = VIEWPORTS[vpName];
      runAgentBrowser(session, ["set", "viewport", String(vp.width), String(vp.height)]);

      for (const mode of opts.modes) {
        const url = buildUrl(opts, mode);
        runAgentBrowser(session, ["open", url]);
        runAgentBrowser(session, ["wait", "--load", "networkidle"]);
        runAgentBrowser(session, ["wait", "800"]);

        const filename = `${mode}-${vpName}.png`;
        const filePath = join(outDir, filename);
        runAgentBrowser(session, ["screenshot", "--full", filePath]);
        const bytes = statSync(filePath).size;
        captured.push({ mode, viewport: vpName, filename, filePath, bytes });
        console.log(`ok   ${filename} (${Math.round(bytes / 1024)} KB)`);
      }
    }
  } finally {
    spawnSync("agent-browser", ["--session", session, "close"], { stdio: "ignore" });
  }
  return captured;
}

async function captureWithPlaywright(opts, outDir) {
  let pw;
  try {
    const req = createRequire(import.meta.url);
    pw = req("playwright");
  } catch {
    throw new Error(
      "Playwright module not found. Install playwright (e.g. `npm install --no-save playwright && npx playwright install chromium`) or install agent-browser.",
    );
  }
  const browser = await pw.chromium.launch({ headless: true });
  const captured = [];
  try {
    for (const vpName of opts.viewports) {
      const vp = VIEWPORTS[vpName];
      const context = await browser.newContext({ viewport: vp });
      const page = await context.newPage();
      for (const mode of opts.modes) {
        const url = buildUrl(opts, mode);
        await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });
        await page.waitForTimeout(800);

        const filename = `${mode}-${vpName}.png`;
        const filePath = join(outDir, filename);
        await page.screenshot({ path: filePath, fullPage: true });
        const bytes = statSync(filePath).size;
        captured.push({ mode, viewport: vpName, filename, filePath, bytes });
        console.log(`ok   ${filename} (${Math.round(bytes / 1024)} KB)`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  return captured;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const engine = resolveEngine(opts.engine);

  const runId = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = resolve(opts.outDir ?? join(".artifacts", "ui-proof", `${opts.app}-${runId}`));
  mkdirSync(outDir, { recursive: true });

  const servers = await startServers(opts);
  let captured = [];
  try {
    captured =
      engine === "agent-browser"
        ? await captureWithAgentBrowser(opts, outDir)
        : await captureWithPlaywright(opts, outDir);
  } finally {
    servers.cleanup();
  }

  const lines = [
    `# UI Proof — ${opts.app} (${runId})`,
    "",
    `App: \`${opts.app}\` | Engine: \`${engine}\` | Modes: \`${opts.modes.join(", ")}\` | Viewports: \`${opts.viewports.join(", ")}\``,
    "",
    "| Mode | Viewport | File | Size |",
    "| --- | --- | --- | --- |",
    ...captured.map(
      (c) =>
        `| \`${c.mode}\` | ${c.viewport} | \`${c.filename}\` | ${Math.round(c.bytes / 1024)} KB |`,
    ),
    "",
  ];
  const galleryPath = join(outDir, "gallery.md");
  writeFileSync(galleryPath, lines.join("\n"));
  console.log(`\nGallery written: ${galleryPath}`);
}

main().catch((err) => {
  console.error(`ui-proof failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
