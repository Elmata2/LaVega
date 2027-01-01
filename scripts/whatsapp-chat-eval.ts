/* WhatsApp answers, evaluated against the REAL model on synthetic data.
 *
 *   npx -y bun@1.4.4 scripts/whatsapp-chat-eval.ts --out <file.json>   run all cases
 *   ... --model <id>      another Mistral model than the app's
 *   ... --case 7        run one case (memory step cases: s1 to s22, n1 to n12, a1 to a19)
 *   ... --only memory   run only the memory step cases
 *   ... --record        also write the recording CI replays
 *   ... --dry-run       scripted fake model, no key and no network
 *
 * MISTRAL_API_KEY comes from the environment only, and is never printed. Exit codes:
 * 0 all passed, 1 a case failed, 2 nothing was run. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMistralProvider, MistralHttpError } from "../apps/server/src/agent/mistral.js";
import { WHATSAPP_MODEL } from "../apps/server/src/agent/models.js";
import { PRICED_TOKEN_MODELS, priceTokensCents } from "../apps/server/src/agent/pricing.js";
import type { LlmProvider } from "../apps/server/src/agent/provider.js";
import {
  checkWaMemoryRun,
  checkWaRun,
  runWaCase,
  runWaMemoryCase,
  scriptedMemoryStep,
  scriptedProvider,
  WA_AMOUNT_CASES,
  WA_EVAL_CASES,
  WA_MEMORY_CASES,
  WA_EVAL_TODAY,
  waModelStep,
  type WaEvalRun,
  type WaUsage,
} from "../apps/server/src/agent/whatsappEval.js";

const RETRIES = 4;
const RETRY_PAUSE_MS = 3000;

const stop = (line: string): never => {
  console.error(`whatsapp-chat-eval: ${line}`);
  process.exit(2);
};

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return args[i + 1] ?? stop(`${name} needs a value`);
};
const dryRun = args.includes("--dry-run");
const record = args.includes("--record");
const out = flag("--out");
const one = flag("--case");
const only = flag("--only");
if (only !== undefined && only !== "memory") stop(`--only takes "memory", not ${only}`);
const model = flag("--model") ?? WHATSAPP_MODEL;
const picked = (c: { id: number | string }) => one === undefined || String(c.id) === one;
const cases = only === "memory" ? [] : WA_EVAL_CASES.filter(picked);
const memoryCases = [...WA_MEMORY_CASES, ...WA_AMOUNT_CASES].filter(picked);
if (cases.length + memoryCases.length === 0) stop(`no case with id ${one}`);
if (dryRun && record) stop("--record needs the real model, not --dry-run");

const key = process.env.MISTRAL_API_KEY;
if (!dryRun && !key) stop("MISTRAL_API_KEY is not set in the environment");
const live = dryRun ? undefined : createMistralProvider(key!, model);

/* Time spent waiting on a rate limit is not the model's answer time. */
let pausedMs = 0;
let rateLimited = 0;
/* One entry per model call that returned, so a slow case shows which call was slow. */
let callSeconds: number[] = [];
async function withRetries<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const sent = Date.now();
    try {
      const out = await call();
      callSeconds.push((Date.now() - sent) / 1000);
      return out;
    } catch (e) {
      if (!(e instanceof MistralHttpError) || e.status !== 429 || attempt > RETRIES) throw e;
      rateLimited += 1;
      const pause = RETRY_PAUSE_MS * attempt;
      pausedMs += pause;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}
/* A rate-limit wait counts toward the memory step's five seconds: such a case can fail on it,
 * and its line shows the retries. */
const retrying = (provider: LlmProvider): LlmProvider => ({
  ...provider,
  complete: (input) => withRetries(() => provider.complete(input)),
  chatWithTools: (input) => withRetries(() => provider.chatWithTools(input)),
});

/* A model without a price in the app is reported without a cost. */
const cost = (u: WaUsage) =>
  PRICED_TOKEN_MODELS.has(model)
    ? priceTokensCents(model, u.inputTokens, u.outputTokens, u)
    : Number.NaN;

const rows = [];
for (const c of cases) {
  let calls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let costCents = 0;
  pausedMs = 0;
  rateLimited = 0;
  callSeconds = [];
  const started = Date.now();
  let run: WaEvalRun;
  let error: string | undefined;
  const provider = live ? retrying(live) : scriptedProvider(c);
  const count = (u: WaUsage) => {
    calls += 1;
    inputTokens += u.inputTokens;
    outputTokens += u.outputTokens;
    costCents += cost(u);
  };
  try {
    run = await runWaCase(c, waModelStep(c, provider, count), provider, count);
  } catch (e) {
    /* Name and status only: an error message may carry the response body. */
    error = e instanceof MistralHttpError ? `HTTP ${e.status}` : e instanceof Error ? e.name : "?";
    run = {
      outcome: { kind: "no-answer", reason: "no-answer" },
      text: "",
      toolNames: [],
      steps: [],
      writes: { saved: [], forgotten: [] },
    };
  }
  const seconds = (Date.now() - started - pausedMs) / 1000;
  const failures = error ? [`error: ${error}`] : checkWaRun(c, run);
  rows.push({
    id: c.id,
    label: c.label,
    question: c.question,
    pass: failures.length === 0,
    failures,
    answer: run.text,
    seconds,
    rateLimitRetries: rateLimited,
    rateLimitWaitSeconds: pausedMs / 1000,
    callSeconds,
    outcome: run.outcome.kind,
    toolNames: run.toolNames,
    calls,
    inputTokens,
    outputTokens,
    costUsd: costCents / 100,
    memoryReply: run.memoryReply,
    steps: run.steps,
  });
  console.log(
    `${failures.length === 0 ? "PASS" : "FAIL"} ${String(c.id).padStart(2)} ${c.label} (${seconds.toFixed(1)} s; ${rateLimited} x 429, ${(pausedMs / 1000).toFixed(0)} s waited)`,
  );
  if (failures.length > 0) console.log(`     reason: ${failures.join("; ")}`);
  console.log(`     > ${run.text.replace(/\n/g, " / ")}`);
}

const memoryRows = [];
for (const c of memoryCases) {
  let inputTokens = 0;
  let outputTokens = 0;
  let costCents = 0;
  rateLimited = 0;
  callSeconds = [];
  const run = await runWaMemoryCase(c, live ? retrying(live) : scriptedMemoryStep(c.dry), (u) => {
    inputTokens += u.inputTokens;
    outputTokens += u.outputTokens;
    costCents += cost(u);
  });
  const failures = checkWaMemoryRun(c, run);
  memoryRows.push({
    id: c.id,
    label: c.label,
    message: c.message,
    pass: failures.length === 0,
    failures,
    saved: run.saved,
    seconds: callSeconds.reduce((s, x) => s + x, 0),
    rateLimitRetries: rateLimited,
    inputTokens,
    outputTokens,
    costUsd: costCents / 100,
  });
  console.log(
    `${failures.length === 0 ? "PASS" : "FAIL"} ${c.id.padStart(3)} memory ${c.label} (${rateLimited} x 429): ${c.message}`,
  );
  if (failures.length > 0) console.log(`     reason: ${failures.join("; ")}`);
  console.log(`     > ${run.saved.join(" / ")}`);
}

const all = [...rows, ...memoryRows];
const pass = all.filter((r) => r.pass).length;
const times = all.map((r) => r.seconds).sort((a, b) => a - b);
const p90 = times[Math.ceil(0.9 * times.length) - 1]!;
const inputTokens = all.reduce((s, r) => s + r.inputTokens, 0);
const outputTokens = all.reduce((s, r) => s + r.outputTokens, 0);
const costUsd = all.reduce((s, r) => s + r.costUsd, 0);
console.log(
  `\n${dryRun ? "DRY RUN " : ""}${model}: ${pass}/${all.length} passed, p90 ${p90.toFixed(1)} s, ${inputTokens} in / ${outputTokens} out tokens, about USD ${Number.isNaN(costUsd) ? "unknown (no price for this model)" : costUsd.toFixed(4)}`,
);
const share = (statements: boolean) => {
  const list = memoryRows.filter(
    (r) => r.label !== "amount" && (r.label === "statement") === statements,
  );
  return `${list.filter((r) => r.pass).length}/${list.length}`;
};
if (memoryRows.length > 0) {
  const amount = memoryRows.filter((r) => r.label === "amount");
  console.log(
    `memory step: statements saved ${share(true)}, messages rightly not saved ${share(false)}, amount field right ${amount.filter((r) => r.pass).length}/${amount.length}`,
  );
}

if (out) {
  writeFileSync(
    out,
    `${JSON.stringify({ model, dryRun, today: WA_EVAL_TODAY, pass, total: all.length, p90Seconds: p90, inputTokens, outputTokens, costUsd, cases: rows, memoryCases: memoryRows }, null, 2)}\n`,
  );
  console.log(`results written to ${out}`);
}

if (record) {
  const file = join(
    dirname(fileURLToPath(import.meta.url)),
    "../apps/server/src/agent/whatsappEval.recorded.json",
  );
  let recorded: Record<string, unknown> = {};
  try {
    recorded = (JSON.parse(readFileSync(file, "utf8")) as { cases: typeof recorded }).cases;
  } catch {
    /* first recording */
  }
  /* A case that ended in an error keeps its earlier recording: there is nothing to replay. */
  const done = rows.filter((r) => !r.failures.some((f) => f.startsWith("error:")));
  for (const r of done)
    recorded[String(r.id)] = {
      memoryReply: r.memoryReply,
      steps: r.steps,
      failures: r.failures,
    };
  writeFileSync(
    file,
    `${JSON.stringify({ model, recordedAt: new Date().toISOString().slice(0, 10), cases: recorded }, null, 2)}\n`,
  );
  console.log(`recorded ${done.length} case(s) to ${file}`);
}

process.exit(pass === all.length ? 0 : 1);
