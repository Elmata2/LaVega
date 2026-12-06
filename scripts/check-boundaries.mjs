#!/usr/bin/env node
/**
 * Executable repository boundary checks — enforces architectural and privacy
 * invariants that previously lived only as prose in AGENTS.md, docs/CONTEXT.md,
 * and docs/adr/.
 *
 * Run via `bun run check:boundaries`. Exits non-zero on any violation.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "dist-ssr",
  ".next",
  "build",
  "coverage",
  "repos",
  ".turbo",
  ".git",
]);

const failures = [];
const fail = (rule, message) => failures.push(`[${rule}] ${message}`);

function walkFiles(dir, predicate, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

const isSource = (p) => /\.(ts|tsx|js|mjs|cjs)$/.test(p);
const isTest = (p) => /\.test\.(ts|tsx|js|mjs|cjs)$/.test(p) || p.includes("/__fixtures__/");

// 1. Never import from vendored repos/ (AGENTS.md, ADR 0008).
for (const root of ["apps", "packages", "scripts"]) {
  for (const file of walkFiles(join(ROOT, root), isSource)) {
    const text = readFileSync(file, "utf8");
    if (/\b(?:from|import)\s+["'][^"']*\brepos\//.test(text)) {
      fail("no-repos-import", `${relative(ROOT, file)} imports from read-only repos/`);
    }
  }
}

// 2. packages/core/src (non-test) stays pure: no Node I/O, adapters, or DB drivers (CONTEXT.md).
const FORBIDDEN_CORE_IMPORT =
  /\bfrom\s+["'](node:|fs|path|http|https|crypto|child_process|@lavega\/(adapters|database|server|investing-server)|@neondatabase\/)/;
for (const file of walkFiles(
  join(ROOT, "packages/core/src"),
  (p) => isSource(p) && !isTest(p) && !p.includes("/n8n/"),
)) {
  const text = readFileSync(file, "utf8");
  const match = text.match(FORBIDDEN_CORE_IMPORT);
  if (match) {
    fail("core-purity", `${relative(ROOT, file)} has forbidden import: ${match[0]}`);
  }
}

// 3. Standalone investing-server must never mount /mcp (ADR 0012 — only apps/server mounts /mcp).
for (const file of walkFiles(
  join(ROOT, "apps/investing-server/src"),
  (p) => isSource(p) && !isTest(p),
)) {
  const text = readFileSync(file, "utf8");
  if (/\.(?:all|post|get|route|use)\(\s*["']\/mcp\b/.test(text)) {
    fail("mcp-mount", `${relative(ROOT, file)} mounts /mcp inside standalone investing-server`);
  }
}

// 4. Browser extension must stay fetch-free and never add a DeGiro export helper (ADR 0015).
const extManifestPath = join(ROOT, "apps/extension/public/manifest.json");
if (existsSync(extManifestPath)) {
  const manifest = JSON.parse(readFileSync(extManifestPath, "utf8"));
  const csp = manifest.content_security_policy?.extension_pages ?? "";
  if (!csp.includes("connect-src 'none'")) {
    fail(
      "extension-no-network",
      `apps/extension/public/manifest.json must keep connect-src 'none'`,
    );
  }
  const hostPerms = manifest.host_permissions ?? [];
  if (Array.isArray(hostPerms) && hostPerms.length > 0) {
    fail(
      "extension-no-network",
      `apps/extension/public/manifest.json must not declare host_permissions: ${JSON.stringify(hostPerms)}`,
    );
  }
}
for (const file of walkFiles(join(ROOT, "apps/extension/src"), isSource)) {
  const text = readFileSync(file, "utf8");
  if (/degiro/i.test(text)) {
    fail(
      "extension-no-degiro",
      `${relative(ROOT, file)} references DeGiro (forbidden by ADR 0015)`,
    );
  }
}

// 5. Read-only bank access — no Payment Initiation Service (PIS) endpoints/scopes (CONTEXT.md).
for (const file of walkFiles(
  join(ROOT, "packages/adapters/src/banking"),
  (p) => isSource(p) && !isTest(p),
)) {
  const text = readFileSync(file, "utf8");
  if (/payment[-_]?initiation|["']\/payments\b|["']pis["']/i.test(text)) {
    fail("no-pis", `${relative(ROOT, file)} references Payment Initiation Service (PIS)`);
  }
}

// 6. No tracked real .env or private key files outside repos/ (CONTEXT.md).
const trackedFiles = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
  .trim()
  .split("\n")
  .filter(Boolean);
for (const file of trackedFiles) {
  if (file.startsWith("repos/")) continue;
  if (/(?:^|\/)\.env(?:\.|$)/.test(file) && !file.endsWith(".env.example")) {
    fail("no-tracked-secrets", `tracked env file: ${file}`);
  }
  if (/\.(pem|key|p12)$/i.test(file)) {
    fail("no-tracked-secrets", `tracked private key/cert file: ${file}`);
  }
}

// 7. ADR 0011 single sign boundary: packages/core/src must use directionOfTx(), not raw tx.amount < / >.
for (const file of walkFiles(
  join(ROOT, "packages/core/src"),
  (p) => isSource(p) && !isTest(p) && !p.includes("/n8n/"),
)) {
  const rel = relative(ROOT, file);
  if (rel === "packages/core/src/money.ts") continue;
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, idx) => {
    if (/\btx\.amount\s*(?:<=|>=|<|>)\s*0\b/.test(line)) {
      fail(
        "adr-0011-direction-boundary",
        `${rel}:${idx + 1} reads raw tx.amount sign; use directionOfTx(tx) from money.ts`,
      );
    }
  });
}

// 8. Currency normalization boundary: never call .currency.toUpperCase() in packages/core/src
// (GBp pence vs GBP pounds — use normalizeCurrencyCode from fx.ts).
for (const file of walkFiles(
  join(ROOT, "packages/core/src"),
  (p) => isSource(p) && !isTest(p) && !p.includes("/n8n/"),
)) {
  const rel = relative(ROOT, file);
  if (rel === "packages/core/src/fx.ts") continue;
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, idx) => {
    if (/\.currency\??\.toUpperCase\(\)/.test(line)) {
      fail(
        "currency-normalization",
        `${rel}:${idx + 1} calls .currency.toUpperCase(); use normalizeCurrencyCode() from fx.ts so GBp pence never becomes GBP`,
      );
    }
  });
}

// 9. Local file pointers in AGENTS.md must exist on disk (no dead doc pointers).
const agentsPath = join(ROOT, "AGENTS.md");
if (existsSync(agentsPath)) {
  const agents = readFileSync(agentsPath, "utf8");
  for (const match of agents.matchAll(
    /`((?:docs|apps|packages|scripts|repos|\.claude|\.cursor)\/[A-Za-z0-9._/-]+|(?:PRODUCT|DESIGN|DEPLOY|README)\.md)`/g,
  )) {
    const ref = match[1].replace(/\/$/, "");
    if (!existsSync(join(ROOT, ref))) {
      fail("doc-link-integrity", `AGENTS.md references missing path: ${ref}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`boundary check FAILED (${failures.length}):`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log("boundary check ok: 9 executable architectural & privacy invariants passed");
