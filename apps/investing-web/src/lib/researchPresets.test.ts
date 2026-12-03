import { expect, test } from "vitest";
import {
  RESEARCH_PERSONA_IDS,
  RESEARCH_PRESETS,
  resolvePresetPersona,
  type ResearchPresetContext,
} from "./researchPresets.js";

const presetsById = new Map(RESEARCH_PRESETS.map((preset) => [preset.id, preset]));
const thesis = presetsById.get("thesis-stress-test")!;
const earnings = presetsById.get("earnings-prep")!;
const valuation = presetsById.get("valuation-check")!;
const concentration = presetsById.get("concentration-risk-audit")!;

const COMPANY: ResearchPresetContext = {
  symbol: "AAPL",
  name: "Apple Inc.",
  hasPortfolioTools: false,
};

const PORTFOLIO: ResearchPresetContext = {
  symbol: null,
  hasPortfolioTools: true,
  positionCount: 9,
};

test("offers the four curated presets in order, each bound to a known persona and tool list", () => {
  expect(RESEARCH_PRESETS.map((preset) => preset.id)).toEqual([
    "thesis-stress-test",
    "earnings-prep",
    "valuation-check",
    "concentration-risk-audit",
  ]);
  expect(RESEARCH_PRESETS.map((preset) => preset.label)).toEqual([
    "Thesis Stress-Test",
    "Earnings Prep",
    "Valuation Check",
    "Portfolio Concentration & Risk Audit",
  ]);
  for (const preset of RESEARCH_PRESETS) {
    expect(preset.description.length).toBeGreaterThan(20);
    expect(RESEARCH_PERSONA_IDS).toContain(preset.recommendedPersona);
    expect(preset.requiredTools.length).toBeGreaterThan(0);
  }
});

test("each prompt names the subject and the glossary terms it is allowed to use", () => {
  for (const preset of [thesis, earnings, valuation, concentration]) {
    const prompt = preset.buildPrompt(COMPANY);
    expect(prompt).toContain("Apple Inc. (AAPL)");
    for (const term of ["Thesis", "Observation", "Position detail", "Closed position"])
      expect(prompt).toContain(term);
  }
});

test("each prompt forbids invention and asks for Unavailable with a reason", () => {
  for (const preset of RESEARCH_PRESETS) {
    const prompt = preset.buildPrompt(COMPANY);
    expect(prompt).toContain('"Unavailable"');
    expect(prompt).toMatch(/Never invent/);
    expect(prompt).toMatch(/reason/);
  }
});

test("a portfolio-wide prompt says so instead of inventing a ticker", () => {
  const prompt = concentration.buildPrompt(PORTFOLIO);
  expect(prompt).toContain("the whole portfolio");
  expect(prompt).not.toContain("Apple Inc.");
  expect(prompt).not.toContain("undefined");
});

test("the prompt states which fact source the conversation really has", () => {
  const company = thesis.buildPrompt(COMPANY);
  expect(company).toContain("no position tools");
  expect(company).not.toContain("recall_memory");
  const withTools = thesis.buildPrompt(PORTFOLIO);
  expect(withTools).toContain("get_positions");
  expect(withTools).toContain("get_portfolio_value");
  expect(withTools).toContain("get_signals");
  expect(withTools).toContain("recall_memory");
  expect(withTools).not.toContain("compute_portfolio_value");
  expect(withTools).not.toContain("no position tools");
  expect(earnings.requiredTools).toContain("get_signals");
  expect(concentration.requiredTools).toContain("get_portfolio_value");
  expect(concentration.requiredTools).not.toContain("compute_portfolio_value");
});

test("a saved Thesis in the context is quoted; without one the agent must recall it or say unavailable", () => {
  const saved = thesis.buildPrompt({ ...PORTFOLIO, thesis: "Services margin keeps expanding." });
  expect(saved).toContain("Services margin keeps expanding.");
  const absent = thesis.buildPrompt(COMPANY);
  expect(absent).toContain("this conversation carries company facts only");
});

test("a preset keeps its recommended persona until the owner picks one", () => {
  const offered = [...RESEARCH_PERSONA_IDS];
  for (const preset of RESEARCH_PRESETS)
    expect(resolvePresetPersona(preset, null, offered)).toBe(preset.recommendedPersona);
  expect(resolvePresetPersona(earnings, "ben_graham", offered)).toBe("ben_graham");
  expect(resolvePresetPersona(earnings, "", offered)).toBe(earnings.recommendedPersona);
});

test("a persona that is not on offer falls back to the recommendation, then to the catalog", () => {
  expect(resolvePresetPersona(valuation, "not_a_persona", ["warren_buffett"])).toBe(
    "warren_buffett",
  );
  expect(resolvePresetPersona(valuation, "not_a_persona", ["charlie_munger", "ben_graham"])).toBe(
    "ben_graham",
  );
  expect(resolvePresetPersona(valuation, "not_a_persona", [])).toBeNull();
  expect(resolvePresetPersona(valuation, null, ["peter_lynch"])).toBe("peter_lynch");
});
