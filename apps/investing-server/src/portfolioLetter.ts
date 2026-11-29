import { generateText, jsonSchema, Output, type LanguageModel } from "ai";
import {
  renderPortfolioAlertsBrief,
  renderPortfolioBrief,
  type InvestingDashboardData,
  type PortfolioAlert,
  type SectorExposure,
} from "@lavega/core";
import type { AgentMemoryRepository, LetterObservation, PortfolioLetter } from "@lavega/database";
import { PORTFOLIO_CHAT_PROFILES } from "./personaProfiles.js";
import { resolvePortfolioChatModel } from "./portfolioChat.js";

/*
 * Munger-03: one stored letter from Charlie per broker-sync snapshot. The
 * snapshot hash covers what the broker reported (quantities, cost basis,
 * realized gains, dividends) and never prices, so a price move alone cannot
 * trigger a model call.
 */

export const MAX_LETTER_OBSERVATIONS = 3;
export const LETTER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/* The persona prompt makes a full letter a slow generation on Mistral's shared
 * pool: measured 4-27s when it answers, and minutes when it queues. One 90s
 * bound discarded those queued calls and stored nothing, so the letter is
 * attempted twice with a shorter per-attempt bound. A queued attempt is
 * abandoned early and started fresh, which is what returned the fast answer in
 * practice. Worst case 2 x 45s = 90s, far inside the cron function's 300s. */
export const LETTER_ATTEMPTS = 2;
const ATTEMPT_TIMEOUT_MS = 45_000;

export type LetterDraft = { verdict: string; observations: LetterObservation[] };
export type LetterGenerator = (input: {
  dashboard: InvestingDashboardData;
  sectors: readonly SectorExposure[] | null;
  alerts?: readonly PortfolioAlert[];
}) => Promise<LetterDraft>;

async function digest(parts: readonly string[]): Promise<string> {
  const bytes = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(parts.join("\n")),
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function letterHashes(
  dashboard: InvestingDashboardData,
  alerts?: readonly PortfolioAlert[],
): Promise<{
  snapshotHash: string;
  holdingsHash: string;
}> {
  const positions = [...dashboard.positions].sort((a, b) => a.symbol.localeCompare(b.symbol));
  const alertParts =
    alerts && alerts.length > 0
      ? alerts.map((alert) => `alert:${alert.id}`).sort((a, b) => a.localeCompare(b))
      : [];
  return {
    holdingsHash: await digest(positions.map((p) => `${p.symbol}:${p.quantity}`)),
    snapshotHash: await digest([
      ...positions.map((p) =>
        [
          p.symbol,
          p.quantity,
          p.returns.remainingCostBasis,
          p.returns.realizedGain,
          p.returns.dividendsReceived,
        ].join(":"),
      ),
      ...alertParts,
    ]),
  };
}

/** Generate when there is no letter or holdings changed; never when the
 *  snapshot is unchanged; regenerate once for a new warning alert; otherwise
 *  only once the last letter is a week old. */
export function shouldGenerateLetter(
  latest: Pick<PortfolioLetter, "snapshotHash" | "holdingsHash" | "createdAt"> | null,
  current: { snapshotHash: string; holdingsHash: string },
  now: number,
  options: { hasWarningAlert?: boolean } = {},
): boolean {
  if (!latest) return true;
  if (latest.snapshotHash === current.snapshotHash) return false;
  if (latest.holdingsHash !== current.holdingsHash) return true;
  if (options.hasWarningAlert) return true;
  return now - Date.parse(latest.createdAt) >= LETTER_INTERVAL_MS;
}

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/** Keeps at most three well-formed observations and drops the rest. */
export function normalizeLetterDraft(raw: unknown): LetterDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const draft = raw as { verdict?: unknown; observations?: unknown };
  const verdict = clean(draft.verdict, 600);
  if (!verdict || !Array.isArray(draft.observations)) return null;
  const observations: LetterObservation[] = [];
  for (const item of draft.observations as Array<Record<string, unknown> | null>) {
    const title = clean(item?.title, 120);
    const body = clean(item?.body, 800);
    const figures = Array.isArray(item?.figures)
      ? (item.figures as unknown[])
          .map((figure) => clean(figure, 60))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    if (title && body && figures.length > 0) observations.push({ title, body, figures });
    if (observations.length === MAX_LETTER_OBSERVATIONS) break;
  }
  return observations.length > 0 ? { verdict, observations } : null;
}

const LETTER_SCHEMA = jsonSchema<unknown>({
  type: "object",
  properties: {
    verdict: { type: "string" },
    observations: {
      type: "array",
      maxItems: MAX_LETTER_OBSERVATIONS,
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          body: { type: "string" },
          figures: { type: "array", items: { type: "string" } },
        },
        required: ["title", "body", "figures"],
      },
    },
  },
  required: ["verdict", "observations"],
});

export function createLetterGenerator(model?: LanguageModel): LetterGenerator {
  return async ({ dashboard, sectors, alerts }) => {
    const languageModel = model ?? resolvePortfolioChatModel();
    const instructions = `${PORTFOLIO_CHAT_PROFILES.charlie_munger}

You are now writing a short letter to the owner about their whole portfolio. Rules:
- Give the verdict first: one or two sentences in plain text, without Markdown.
- Then give at most ${MAX_LETTER_OBSERVATIONS} observations. Each has a short title, a body of at most three sentences, and a figures list.
- Cite the owner's own numbers from the brief in every body. Copy each figure you cite, exactly as written in the brief, into that observation's figures list. Never invent a number.
- Pick the largest avoidable risks or the clearest strengths, not a tour of every holding.
Return one JSON object with the keys verdict and observations.`;
    const prompt = `Portfolio brief:\n${renderPortfolioBrief(dashboard, sectors)}${
      alerts && alerts.length > 0
        ? `\n\nActive portfolio alerts:\n${renderPortfolioAlertsBrief(alerts)}`
        : ""
    }`;
    let lastError: unknown;
    for (let attempt = 1; attempt <= LETTER_ATTEMPTS; attempt += 1) {
      try {
        const { output } = await generateText({
          model: languageModel,
          abortSignal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
          /* One attempt at a time, not the SDK's default inner retries: a
           * generation that overruns the abort has to be abandoned and
           * started fresh, not re-spent. OpenRouter's `models` fallback covers
           * a dead provider, and the loop below covers a slow or queued one. */
          maxRetries: 0,
          output: Output.object({ schema: LETTER_SCHEMA }),
          instructions,
          prompt,
        });
        const draft = normalizeLetterDraft(output);
        if (draft) return draft;
        lastError = new Error("The model returned no usable letter");
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("The model returned no usable letter");
  };
}

export async function ensureLetter(input: {
  dashboard: InvestingDashboardData;
  sectors: readonly SectorExposure[] | null;
  alerts?: readonly PortfolioAlert[];
  memory: AgentMemoryRepository;
  generate: LetterGenerator;
  now?: () => number;
}): Promise<{ letter: PortfolioLetter | null; generated: boolean }> {
  const latest = await input.memory.latestLetter();
  const hashes = await letterHashes(input.dashboard, input.alerts);
  const hasWarningAlert = input.alerts?.some((alert) => alert.severity === "warning") ?? false;
  if (!shouldGenerateLetter(latest, hashes, (input.now ?? Date.now)(), { hasWarningAlert }))
    return { letter: latest, generated: false };
  const draft = normalizeLetterDraft(
    await input.generate({
      dashboard: input.dashboard,
      sectors: input.sectors,
      ...(input.alerts ? { alerts: input.alerts } : {}),
    }),
  );
  if (!draft) throw new Error("The model returned no usable letter");
  const stored = await input.memory.saveLetter({ id: crypto.randomUUID(), ...hashes, ...draft });
  /* A racing call may have stored this snapshot first; its letter wins. */
  return { letter: stored, generated: stored.id !== latest?.id };
}
