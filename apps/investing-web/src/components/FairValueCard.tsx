import {
  computeFairValueSummary,
  type CompanyFundamentals,
  type FairValueSummary,
  type MultipleComparison,
} from "@lavega/core";
import { useMemo, type ReactNode } from "react";
import { researchAmount, researchPercent } from "../lib/stockResearch.js";

const GROWTH_SOURCE_LABEL: Record<string, string> = {
  revenue_cagr: "revenue CAGR",
  revenue_growth: "latest revenue growth",
  default_conservative: "conservative default",
};

function tone(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "text-muted-foreground";
  return value >= 0 ? "text-positive" : "text-negative";
}

/** Multiples keep one decimal and a multiplication sign; yields stay in percent. */
function comparisonValue(comparison: MultipleComparison): string {
  const value = comparison.companyValue;
  if (value === null || !Number.isFinite(value)) return "Unavailable";
  return comparison.unit === "percent" ? researchPercent(value) : `${value.toFixed(1)}×`;
}

function compactNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function Method({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-tile border border-border bg-secondary/20 p-4">
      <p className="text-xs font-semibold text-foreground">{title}</p>
      {children}
    </div>
  );
}

function Unavailable({ reason }: { reason: string }) {
  return (
    <>
      <p className="mt-2 text-lg font-semibold text-muted-foreground">Unavailable</p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{reason}</p>
    </>
  );
}

function Figure({
  label,
  value,
  valueClassName,
}: {
  label: string;
  value: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={`text-sm font-semibold tabular-nums ${valueClassName ?? ""}`}>{value}</span>
    </div>
  );
}

/** Deterministic three-method fair value. Every number comes from
 *  `computeFairValueSummary`; a method that lacks inputs says why instead of
 *  showing an estimate. */
export function FairValueCard({
  company,
  summary: summaryOverride,
}: {
  company: CompanyFundamentals;
  summary?: FairValueSummary;
}) {
  const computed = useMemo(() => computeFairValueSummary(company), [company]);
  const summary = summaryOverride ?? computed;
  const currencyMismatch = summary.statementCurrency !== summary.priceCurrency;
  const dcf = summary.dcf;
  const analyst = summary.analystConsensus;
  const peers = summary.peerMultiples;
  const hasTargetRange =
    analyst.status === "available" && analyst.targetLow !== null && analyst.targetHigh !== null;

  return (
    <section aria-label="Fair value" className="mt-6 border-t border-border pt-5">
      <h3 className="font-display text-2xl">Fair value</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Deterministic estimate from reported fundamentals, not a price prediction.
      </p>
      {currencyMismatch && (
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Statements are reported in {summary.statementCurrency ?? "an unknown currency"}; the price
          is quoted in {summary.priceCurrency ?? "an unknown currency"}. The DCF needs one currency,
          so it stays unavailable.
        </p>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Method title="DCF (5-year FCF)">
          {dcf.status === "available" ? (
            <>
              <p className="mt-2 break-words text-2xl font-semibold tabular-nums">
                {researchAmount(dcf.intrinsicValuePerShare, dcf.currency)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Intrinsic value per share</p>
              <div className="mt-3">
                <Figure
                  label="Margin of safety"
                  value={researchPercent(dcf.marginOfSafety)}
                  valueClassName={tone(dcf.marginOfSafety)}
                />
              </div>
            </>
          ) : (
            <Unavailable reason={dcf.reason} />
          )}
        </Method>
        <Method title="Analyst consensus">
          {analyst.status === "available" ? (
            <>
              <p className="mt-2 break-words text-2xl font-semibold tabular-nums">
                {researchAmount(analyst.targetMean, analyst.currency)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Mean price target</p>
              <div className="mt-3">
                <Figure
                  label="Implied upside"
                  value={researchPercent(analyst.upside)}
                  valueClassName={tone(analyst.upside)}
                />
              </div>
              {(hasTargetRange || analyst.analystCount !== null) && (
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {hasTargetRange && (
                    <>
                      Range {researchAmount(analyst.targetLow, analyst.currency)} –{" "}
                      {researchAmount(analyst.targetHigh, analyst.currency)}
                    </>
                  )}
                  {hasTargetRange && analyst.analystCount !== null && " · "}
                  {analyst.analystCount !== null && `${analyst.analystCount} analysts`}
                </p>
              )}
            </>
          ) : (
            <Unavailable reason={analyst.reason} />
          )}
        </Method>
        <Method title="Peer multiples">
          {peers.status === "available" ? (
            <>
              <p className="mt-2 break-words text-2xl font-semibold tabular-nums">
                {researchAmount(peers.impliedPrice, peers.currency)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Implied value per share</p>
              <div className="mt-3">
                <Figure
                  label="Implied upside"
                  value={researchPercent(peers.upside)}
                  valueClassName={tone(peers.upside)}
                />
              </div>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">{peers.peerSource}</p>
            </>
          ) : (
            <>
              <Unavailable reason={peers.reason} />
              <ul className="mt-3 space-y-1 border-t border-border pt-3">
                {peers.comparisons.map((comparison) => (
                  <li
                    key={comparison.label}
                    className="flex items-baseline justify-between gap-2 text-xs"
                  >
                    <span className="text-muted-foreground">{comparison.label}</span>
                    <span className="font-semibold tabular-nums">
                      {comparisonValue(comparison)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Method>
      </div>
      <details className="mt-4 border-t border-border pt-4 text-xs text-muted-foreground">
        <summary className="cursor-pointer text-foreground">Assumptions &amp; method</summary>
        {dcf.status === "available" && (
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Projection years</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {dcf.assumptions.years}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Base FCF</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchAmount(dcf.assumptions.baseFcf, dcf.currency, true)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">FCF growth</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchPercent(dcf.assumptions.growthRate)}{" "}
                <span className="font-normal">
                  ({GROWTH_SOURCE_LABEL[dcf.assumptions.fcfGrowthSource] ?? "unspecified source"})
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">WACC</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchPercent(dcf.assumptions.wacc)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Terminal growth</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchPercent(dcf.assumptions.terminalGrowthRate)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Net cash</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchAmount(dcf.assumptions.netCash, dcf.currency, true)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Diluted shares</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {compactNumber(dcf.assumptions.dilutedShares)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Enterprise value</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchAmount(dcf.enterpriseValue, dcf.currency, true)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Equity value</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                {researchAmount(dcf.equityValue, dcf.currency, true)}
              </dd>
            </div>
          </dl>
        )}
        <p className="mt-3 leading-5">
          Currency basis: price is quoted in {summary.priceCurrency ?? "an unknown currency"};
          statements are reported in {summary.statementCurrency ?? "an unknown currency"}.
        </p>
        <p className="mt-1 leading-5">
          Growth stretches reported revenue growth, WACC follows the reported beta, and the terminal
          value uses the stated terminal growth rate. Missing figures stay unavailable; nothing is
          filled with a default or a peer average.
        </p>
      </details>
    </section>
  );
}
