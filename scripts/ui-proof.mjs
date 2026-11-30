#!/usr/bin/env node
/**
 * Automated UI screenshot proof runner for @lavega/web preview harness.
 *
 * Boots `bun --filter @lavega/web dev:preview` (unless already listening),
 * captures deterministic desktop + mobile screenshots via `agent-browser`
 * against synthetic preview fixtures, writes PNGs + a PR-ready `gallery.md`
 * to `.artifacts/ui-proof/<run-id>/`, and tears down cleanly.
 *
 * Usage:
 *   bun run ui:proof
 *   bun run ui:proof --modes=overview,plan,optimise --viewports=desktop
 *   bun run ui:proof --out=.artifacts/ui-proof/pr-410
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MODE_PATHS = {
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

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

function parseArgs(argv) {
  const opts = {
    modes: ["overview", "plan", "optimise", "accounts"],
    viewports: ["desktop", "mobile"],
    dataset: "fixture",
    port: 5174,
    outDir: null,
  };
  for (const arg of argv) {
    if (arg.startsWith("--modes=")) {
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
    } else if (arg.startsWith("--out=")) {
      opts.outDir = arg.slice("--out=".length).trim();
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        `Usage: bun run ui:proof [--modes=${opts.modes.join(",")}] [--viewports=desktop,mobile] [--dataset=fixture|empty] [--port=5174] [--out=<dir>]\nAvailable modes: ${Object.keys(MODE_PATHS).join(", ")}`,
      );
      process.exit(0);
    }
  }
  for (const mode of opts.modes) {
    if (!(mode in MODE_PATHS)) {
      throw new Error(`Unknown mode "${mode}". Valid: ${Object.keys(MODE_PATHS).join(", ")}`);
    }
  }
  for (const vp of opts.viewports) {
    if (!(vp in VIEWPORTS)) {
      throw new Error(`Unknown viewport "${vp}". Valid: ${Object.keys(VIEWPORTS).join(", ")}`);
    }
  }
  return opts;
}

function checkAgentBrowser() {
  const res = spawnSync("agent-browser", ["--version"], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(
      "agent-browser CLI not found on PATH. Install it or run in an environment with agent-browser.",
    );
  }
}

function runBrowser(session, args) {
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

async function isPortOpen(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

async function waitForServer(port, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isPortOpen(port)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for preview server on http://127.0.0.1:${port}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  checkAgentBrowser();

  const runId = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = resolve(opts.outDir ?? join(".artifacts", "ui-proof", runId));
  mkdirSync(outDir, { recursive: true });

  const session = `lavega-ui-proof-${process.pid}`;
  let server = null;
  const alreadyUp = await isPortOpen(opts.port);

  if (!alreadyUp) {
    let serverStderr = "";
    const webDir = resolve("apps/web");
    const viteBin = join(webDir, "node_modules", ".bin", "vite");
    server = spawn(viteBin, ["--host", "127.0.0.1", "--port", String(opts.port), "--strictPort"], {
      cwd: webDir,
      env: { ...process.env, LAVEGA_PREVIEW: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stderr.on("data", (chunk) => {
      serverStderr += chunk.toString();
    });
    server.on("exit", (code) => {
      if (code !== null && code !== 0 && !server.killed) {
        console.error(`preview server exited early (code ${code}): ${serverStderr.trim()}`);
      }
    });
    await waitForServer(opts.port);
  }

  const captured = [];
  try {
    for (const vpName of opts.viewports) {
      const vp = VIEWPORTS[vpName];
      runBrowser(session, ["set", "viewport", String(vp.width), String(vp.height)]);

      for (const mode of opts.modes) {
        const path = MODE_PATHS[mode];
        const url = `http://127.0.0.1:${opts.port}${path}?m=${mode}&d=${opts.dataset}`;
        runBrowser(session, ["open", url]);
        runBrowser(session, ["wait", "--load", "networkidle"]);
        // Wait briefly for IndexedDB fixture seed + React paint
        runBrowser(session, ["wait", "600"]);

        const filename = `${mode}-${vpName}.png`;
        const filePath = join(outDir, filename);
        runBrowser(session, ["screenshot", "--full", filePath]);
        const bytes = statSync(filePath).size;
        captured.push({ mode, viewport: vpName, filename, filePath, bytes });
        console.log(`ok   ${filename} (${Math.round(bytes / 1024)} KB)`);
      }
    }
  } finally {
    spawnSync("agent-browser", ["--session", session, "close"], { stdio: "ignore" });
    if (server) {
      server.kill("SIGTERM");
    }
  }

  const lines = [
    `# UI Proof (${runId})`,
    "",
    `Dataset: \`${opts.dataset}\` | Modes: \`${opts.modes.join(", ")}\` | Viewports: \`${opts.viewports.join(", ")}\``,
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
