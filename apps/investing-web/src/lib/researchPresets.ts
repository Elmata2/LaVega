/* The four curated Research Skill presets. One click sends the preset's
 * grounded prompt into the current conversation, with the persona resolved
 * below.
 *
 * The prompts are instructions to the agent, not answers: they name the
 * LaVega terms from docs/CONTEXT.md (Thesis, Observation, Position detail,
 * Closed position) and they forbid invention. A figure the conversation does
 * not have is written as "Unavailable" with the reason.
 *
 * Persona ids match apps/investing-server/src/personaProfiles.ts and the six
 * research lenses. Keep the three lists in step.
 */

export const RESEARCH_PERSONA_IDS = [
  "warren_buffett",
  "charlie_munger",
  "bill_ackman",
  "ben_graham",
  "peter_lynch",
  "stanley_druckenmiller",
] as const;

export type ResearchPersonaId = (typeof RESEARCH_PERSONA_IDS)[number];

export type ResearchPresetId =
  | "thesis-stress-test"
  | "earnings-prep"
  | "valuation-check"
  | "concentration-risk-audit";

/** What the view already knows about the subject. Every field is optional:
 *  a preset writes "Unavailable" for what the context and the conversation do
 *  not carry, instead of guessing it. */
export type ResearchPresetContext = {
  /** Instrument the preset is about. Absent or null means the whole portfolio. */
  symbol?: string | null;
  /** Company or instrument name, when the view has it. */
  name?: string | null;
  /** The saved Thesis text, when the view already loaded it. Without it the
   *  prompt asks the agent to recall the Thesis or to report it unavailable. */
  thesis?: string | null;
  /** True when the conversation has the portfolio tools (agent chat). False in
   *  the stock-research workspace, which reads one signed company report. */
  hasPortfolioTools?: boolean;
  /** Number of positions in the portfolio brief, when the view has it. */
  positionCount?: number | null;
};

export type ResearchPreset = {
  id: ResearchPresetId;
  label: string;
  description: string;
  recommendedPersona: ResearchPersonaId;
  /** Tools that make this preset's answer grounded. */
  requiredTools: readonly string[];
  buildPrompt: (context: ResearchPresetContext) => string;
};

const UNAVAILABLE_RULE =
  'Missing data: write "Unavailable" and the reason. Never invent, estimate or carry a figure over from another period.';

const SHARED_RULES = `Rules:
- Use only the grounding above and the tools this conversation has. Keep what you observe separate from what you judge.
- Use the LaVega terms exactly: Thesis for the owner's saved reason for owning an instrument, Observation for what an agent noted in an earlier thread, Position detail for the view of one instrument's holding state and history, Closed position for an instrument with no holding left whose history is kept.
- Write every figure with its period and, when money, its currency.
- ${UNAVAILABLE_RULE}
- Call something an Observation only when an agent noted it in an earlier thread, and never present it as fresh data.
- Educational analysis, not personal investment advice. Do not tell the owner to buy or sell a set amount.`;

function subjectOf(context: ResearchPresetContext): string {
  if (!context.symbol) return "the whole portfolio";
  return context.name ? `${context.name} (${context.symbol})` : context.symbol;
}

function toolGrounding(context: ResearchPresetContext): string {
  if (context.hasPortfolioTools === false)
    return "Fact source: the signed company report in this conversation only (fundamentals, earnings and insider signals, deterministic fair value). This conversation has no position tools, no portfolio brief and no owner memory.";
  return "Fact source: the portfolio brief in this conversation, plus the tools get_positions, get_price, get_portfolio_value, get_fundamentals, get_signals, get_sector_exposure, get_risk, get_trades, get_agent_memory and (when memory is enabled) recall_memory.";
}

function thesisGrounding(context: ResearchPresetContext): string {
  if (context.thesis && context.thesis.trim())
    return `The saved Thesis for ${subjectOf(context)} reads: "${context.thesis.trim()}".`;
  if (context.hasPortfolioTools === false)
    return `The saved Thesis is not part of this report. If the answer needs it, write "Unavailable" and say that this conversation carries company facts only.`;
  return `Read the saved Thesis with recall_memory first. When no Thesis is saved, write "Unavailable" and say so before you continue.`;
}

function frame(
  context: ResearchPresetContext,
  title: string,
  body: string,
  extraGrounding: readonly string[] = [],
): string {
  const grounding = [toolGrounding(context), thesisGrounding(context), ...extraGrounding];
  const lines = [
    `Research skill: ${title} for ${subjectOf(context)}.`,
    "",
    "Grounding:",
    ...grounding.map((line) => `- ${line}`),
    "",
    "Do this, in order:",
    body,
    "",
    SHARED_RULES,
  ];
  return lines.join("\n");
}

const THESIS_STRESS_TEST: ResearchPreset = {
  id: "thesis-stress-test",
  label: "Thesis Stress-Test",
  description: "Challenges the saved Thesis against current fundamentals and valuation.",
  recommendedPersona: "charlie_munger",
  requiredTools: ["recall_memory", "get_fundamentals", "get_positions", "get_price"],
  buildPrompt: (context) =>
    frame(
      context,
      "Thesis Stress-Test",
      `1. Restate the saved Thesis in one line: why the owner owns it, what they think it is worth, and what they said would prove them wrong. If the Thesis has no answer for one of those, write "Unavailable" for that part.
2. Test each claim against the current figures: revenue and earnings growth, margins, return on equity, free cash flow, the forward multiple and the deterministic fair value. Cite the figure and its period.
3. Name the three strongest facts against the Thesis, and the single fact that would falsify it.
4. Say what would have to be true for the Thesis to hold, and how the evidence weighs against that.
5. End with one question that would settle the argument.

If the instrument is a Closed position, say so and treat the Thesis as dormant: agents do not use a dormant Thesis, so ask the owner first whether it still holds.
Keep the owner's Thesis and your judgment apart, and do not rewrite the Thesis; the owner confirms it.`,
    ),
};

const EARNINGS_PREP: ResearchPreset = {
  id: "earnings-prep",
  label: "Earnings Prep",
  description:
    "Summarizes the next earnings date, the metrics to watch and the bull and bear expectations.",
  recommendedPersona: "stanley_druckenmiller",
  requiredTools: ["get_fundamentals", "get_signals", "get_price", "get_positions"],
  buildPrompt: (context) =>
    frame(
      context,
      "Earnings Prep",
      `1. State the next earnings date from the signals snapshot, with its source. When the calendar has none, write "Unavailable" and the reason; never guess or reuse a past date.
2. List the metrics to watch in the report, from the latest quarters: revenue growth, earnings growth, operating and net margin, earnings per share, free cash flow. Give each figure with its quarter.
3. Read the direction, not just the level: say which of those metrics is accelerating or rolling over, and by how much between quarters.
4. Write the bull case and the bear case as expectations the numbers already support, each with the figure behind it. Do not invent analyst consensus, whisper numbers or target prices.
5. Name the one figure that decides whether the report confirms or breaks the Thesis, and what a disappointing print would do to a Position detail.
6. Add what the earnings and insider signal snapshot shows, including when it is unavailable and why.`,
      [
        "If the owner holds the instrument, add its weight in the portfolio so the reader knows how much the print matters.",
      ],
    ),
};

const VALUATION_CHECK: ResearchPreset = {
  id: "valuation-check",
  label: "Valuation Check",
  description:
    "Walks through the deterministic DCF and peer multiple assumptions, and the margin of safety.",
  recommendedPersona: "ben_graham",
  requiredTools: ["get_fundamentals", "get_price"],
  buildPrompt: (context) =>
    frame(
      context,
      "Valuation Check",
      `1. Walk the deterministic DCF in the order it is built: the five projected free-cash-flow years, the capital asset pricing anchored WACC, terminal growth, enterprise to equity value and the per-share intrinsic value. Give each assumption with its value and source, and say which inputs the projection rests on.
2. State the margin of safety: intrinsic value against the current price, in the same currency. When the price and the statement currencies differ, or free cash flow is not positive, write "Unavailable" with that reason instead of a value.
3. Walk the peer multiples: the company's forward P/E, EV/EBITDA and free-cash-flow yield next to the peer medians, and the price each matched multiple implies. When no peer medians are supplied, write "Unavailable" and say that no peer data was supplied.
4. Show which single assumption moves the answer most, and by roughly how much. Use the reported assumptions only; do not introduce a new discount rate, growth rate or peer group.
5. Close with what the owner is paying for today: the expectations the current price already implies.`,
    ),
};

const CONCENTRATION_RISK_AUDIT: ResearchPreset = {
  id: "concentration-risk-audit",
  label: "Portfolio Concentration & Risk Audit",
  description: "Evaluates overlap, sector drift and drawdown sensitivity across the portfolio.",
  recommendedPersona: "warren_buffett",
  requiredTools: [
    "get_positions",
    "get_portfolio_value",
    "get_sector_exposure",
    "get_risk",
    "get_fundamentals",
  ],
  buildPrompt: (context) =>
    frame(
      context,
      "Portfolio Concentration & Risk Audit",
      `1. List the largest positions by weight, biggest first, with the weight and the value. Include cash only when the brief carries it.
2. Overlap: name the positions that share one underlying exposure through the same sector, the same customer base or the same theme, and give the combined weight of each group. Do not count a Closed position in any weight.
3. Sector drift: put the current sector weights next to the intended weights when the brief or the owner states them. Without an intended weight, write "Unavailable" for the drift and describe the current spread only.
4. Drawdown sensitivity: for the three largest weights, show what a 25% and a 50% fall in that one position does to portfolio value, and what the risk tool reports for volatility or beta. Label every such figure as a scenario, never a forecast.
5. Say which single position or overlap would hurt the owner most, and what would reduce that exposure without a trade instruction.
6. Check the Thesis of each large position for a written "what would prove me wrong"; where it is missing, write "Unavailable" and name the position.`,
      [
        context.symbol
          ? `Narrow this audit to the role of ${subjectOf(context)}: its weight, its overlap with the rest, and its share of the drawdown scenarios.`
          : undefined,
      ].filter((line): line is string => Boolean(line)),
    ),
};

export const RESEARCH_PRESETS: readonly ResearchPreset[] = [
  THESIS_STRESS_TEST,
  EARNINGS_PREP,
  VALUATION_CHECK,
  CONCENTRATION_RISK_AUDIT,
];

/** The persona a preset runs with. A persona the owner picked explicitly wins;
 *  otherwise the preset's recommendation, otherwise the first one on offer. */
export function resolvePresetPersona(
  preset: ResearchPreset,
  currentSelectedPersona: string | null | undefined,
  availablePersonas: readonly string[],
): string | null {
  const offered = (id: string | null | undefined): string | null =>
    id && availablePersonas.includes(id) ? id : null;
  return (
    offered(currentSelectedPersona) ??
    offered(preset.recommendedPersona) ??
    availablePersonas[0] ??
    null
  );
}
