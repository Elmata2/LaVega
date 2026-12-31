/* WhatsApp answers, evaluated against the REAL model on synthetic data.
 *
 *   npx -y bun@1.4.4 scripts/whatsapp-chat-eval.ts --out <file.json>   run all cases
 *   ... --model <id>      another Mistral model than the app's
 *   ... --case 7        run one case
 *   ... --record        also write the recording CI replays
 *   ... --dry-run       scripted fake model, no key and no network
 *
 * MISTRAL_API_KEY comes from the environment only, and is never printed. Exit codes:
 * 0 all passed, 1 a case failed, 2 nothing was run. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMistralProvider, MistralHttpError } from "../apps/server/src/agent/mistral.js";
import { ASSISTANT_MODEL } from "../apps/server/src/agent/models.js";
import { PRICED_TOKEN_MODELS, priceTokensCents } from "../apps/server/src/agent/pricing.js";
import type { LlmProvider } from "../apps/server/src/agent/provider.js";
import {
  checkWaRun,
  runWaCase,
  scriptedProvider,
  WA_EVAL_CASES,
  WA_EVAL_TODAY,
  waModelStep,
  type WaEvalRun,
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
const only = flag("--case");
const model = flag("--model") ?? ASSISTANT_MODEL;
const cases = WA_EVAL_CASES.filter((c) => only === undefined || String(c.id) === only);
if (cases.length === 0) stop(`no case with id ${only}`);
if (dryRun && record) stop("--record needs the real model, not --dry-run");

const key = process.env.MISTRAL_API_KEY;
if (!dryRun && !key) stop("MISTRAL_API_KEY is not set in the environment");
const live = dryRun ? undefined : createMistralProvider(key!, model);

/* Time spent waiting on a rate limit is not the model's answer time. */
let pausedMs = 0;
let rateLimited = 0;
/* One entry per model call that returned, so a slow case shows which call was slow. */
let callSeconds: number[] = [];
const retrying = (provider: LlmProvider): LlmProvider => ({
  ...provider,
  async chatWithTools(input) {
    for (let attempt = 1; ; attempt += 1) {
      const sent = Date.now();
      try {
        const turn = await provider.chatWithTools(input);
        callSeconds.push((Date.now() - sent) / 1000);
        return turn;
      } catch (e) {
        if (!(e instanceof MistralHttpError) || e.status !== 429 || attempt > RETRIES) throw e;
        rateLimited += 1;
        const pause = RETRY_PAUSE_MS * attempt;
        pausedMs += pause;
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  },
});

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
  try {
    run = await runWaCase(
      c,
      waModelStep(c, live ? retrying(live) : scriptedProvider(c), (u) => {
        calls += 1;
        inputTokens += u.inputTokens;
        outputTokens += u.outputTokens;
        /* A model without a price in the app is reported without a cost. */
        costCents += PRICED_TOKEN_MODELS.has(model)
          ? priceTokensCents(model, u.inputTokens, u.outputTokens, u)
          : Number.NaN;
      }),
    );
  } catch (e) {
    /* Name and status only: an error message may carry the response body. */
    error = e instanceof MistralHttpError ? `HTTP ${e.status}` : e instanceof Error ? e.name : "?";
    run = {
      outcome: { kind: "no-answer", reason: "no-answer" },
      text: "",
      toolNames: [],
      steps: [],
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
    steps: run.steps,
  });
  console.log(
    `${failures.length === 0 ? "PASS" : "FAIL"} ${String(c.id).padStart(2)} ${c.label} (${seconds.toFixed(1)} s; ${rateLimited} x 429, ${(pausedMs / 1000).toFixed(0)} s waited)`,
  );
  if (failures.length > 0) console.log(`     reason: ${failures.join("; ")}`);
  console.log(`     > ${run.text.replace(/\n/g, " / ")}`);
}

const pass = rows.filter((r) => r.pass).length;
const times = rows.map((r) => r.seconds).sort((a, b) => a - b);
const p90 = times[Math.ceil(0.9 * times.length) - 1]!;
const inputTokens = rows.reduce((s, r) => s + r.inputTokens, 0);
const outputTokens = rows.reduce((s, r) => s + r.outputTokens, 0);
const costUsd = rows.reduce((s, r) => s + r.costUsd, 0);
console.log(
  `\n${dryRun ? "DRY RUN " : ""}${model}: ${pass}/${rows.length} passed, p90 ${p90.toFixed(1)} s, ${inputTokens} in / ${outputTokens} out tokens, about USD ${Number.isNaN(costUsd) ? "unknown (no price for this model)" : costUsd.toFixed(4)}`,
);

if (out) {
  writeFileSync(
    out,
    `${JSON.stringify({ model, dryRun, today: WA_EVAL_TODAY, pass, total: rows.length, p90Seconds: p90, inputTokens, outputTokens, costUsd, cases: rows }, null, 2)}\n`,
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
  for (const r of done) recorded[String(r.id)] = { steps: r.steps, failures: r.failures };
  writeFileSync(
    file,
    `${JSON.stringify({ model, recordedAt: new Date().toISOString().slice(0, 10), cases: recorded }, null, 2)}\n`,
  );
  console.log(`recorded ${done.length} case(s) to ${file}`);
}

process.exit(pass === rows.length ? 0 : 1);
