import { useMemo, useState, type ReactNode } from "react";
import type { ScheduledFlow, Tx } from "@lavega/core";
import {
  availableBalanceCents,
  isEurCurrency,
  reservedCents,
  type Account,
  type ConversionMode,
} from "@lavega/core";
import type { View } from "../../App";
import { formatEuroIn, formatSignedEuroIn } from "../../format.js";
import Module, { ModulePeriod, type ModuleParts } from "../Module.js";
import TrendChart from "../TrendChart.js";
import CardLink from "../ui/CardLink.js";
import IssueFlag from "../ui/IssueFlag.js";
import DeltaPill from "./DeltaPill.js";
import { useAppLocale } from "../../appLocale.js";
import { moneyCopy, dayLabelIn } from "../../copy/money.js";
import { accountGaps } from "@lavega/core";
import { PERIOD_DAYS, positionDaysAgo, positionSeries } from "../../totalePositie.js";
import {
  HOME_PERIODS,
  readHomePeriod,
  writeHomePeriod,
  type HomePeriod,
} from "../../lib/homePeriod.js";

export {
  POSITION_WINDOW_DAYS,
  positionSeries,
  type PositionPoint,
  type PositionSeries,
} from "../../totalePositie.js";

/** Below this much transaction history there is no line worth drawing — two or
 *  three days of movement is a squiggle, not a trend. */
export const MIN_HISTORY_DAYS = 7;

/** Change from `then` to `now` in percent. Null when there is no earlier
 *  figure, or when it was exactly zero — a percentage off zero is not a
 *  number, and "∞%" is not an insight. */
export function changePct(now: number, then: number | null): number | null {
  if (then === null || then === 0) return null;
  return ((now - then) / Math.abs(then)) * 100;
}

export type SaldoBlockProps = {
  /** Column span of the card. `homeSpans` (lib/homeLayout.ts) decides it from
   *  the widgets that are on, 3 when Positie is off, so that row has no hole. */
  span?: 1 | 2 | 3;
  accounts: Account[];
  txs: Tx[];
  scheduledFlows: ScheduledFlow[];
  asOf: string;
  onNavigate: (view: View) => void;
  fxHistory: Record<string, Record<string, number>>;
  mode: ConversionMode;
  /** A control for the Module header, set by the Home chart slot. */
  headerControl?: ReactNode;
};

/** Names for a sentence: accounts that share a name are listed once. */
function joinUnique(names: string[]): string {
  return [...new Set(names)].join(", ");
}

/** What `useSaldoParts` hands over besides the module pieces: the period control
 *  for the header, which the Home chart slot places beside its switch. */
export type SaldoParts = ModuleParts & { periodControl: ReactNode };

export function useSaldoParts({
  accounts,
  txs,
  scheduledFlows,
  asOf,
  onNavigate,
  span = 2,
  fxHistory,
  mode,
}: Omit<SaldoBlockProps, "headerControl">): SaldoParts {
  const [locale] = useAppLocale();
  const c = moneyCopy[locale].saldo;
  const periodNames = moneyCopy[locale].statistiek.periods;
  const [period, setPeriod] = useState<HomePeriod>(readHomePeriod);
  const periodDays = PERIOD_DAYS[period];
  const series = useMemo(
    () => positionSeries(accounts, txs, asOf, periodDays, { fxHistory, mode }),
    [accounts, txs, asOf, periodDays, fxHistory, mode],
  );
  const periodControl = (
    <ModulePeriod
      value={period}
      options={HOME_PERIODS.map((value, i) => ({ value, label: periodNames[i].label }))}
      onChange={(v) => {
        setPeriod(v as HomePeriod);
        writeHomePeriod(v as HomePeriod);
      }}
      label={c.periodeAria}
    />
  );

  const unknownCount = series.excluded;
  const currencyCount = series.excludedCurrencyKeys.length;
  const noBalanceCount = unknownCount - currencyCount;
  const currencyNames = joinUnique(
    series.excludedCurrencyKeys
      .map((key) => accounts.find((a) => a.key === key))
      .filter((a): a is NonNullable<typeof a> => a != null)
      .map((a) => a.bank || a.name || a.key),
  );
  const noBalanceNames = joinUnique(
    accounts.filter((a) => a.balance === null).map((a) => a.bank || a.name || a.key),
  );
  const knownSum = series.current;
  // Something WAS actually converted: a non-EUR account with a balance that
  // is not on the excluded list, so it fed the total via eurBalanceOf.
  const excludedKeys = new Set(series.excludedCurrencyKeys);
  const anyConverted =
    mode === "convert" &&
    accounts.some(
      (a) => a.balance !== null && !isEurCurrency(a.currency) && !excludedKeys.has(a.key),
    );
  /* WAT DE REKENINGEN NOG NIET HEBBEN VERTELD staat in één teken (IssueFlag)
   * in de kop, niet in losse regels: de zinnen met de namen zitten in de
   * detailtekst. De saldo-gaten horen daar ook bij; de totaal blijft dan eerlijk,
   * want de zin zegt dat die rekeningen niet zijn meegeteld. */
  const gaps = useMemo(() => accountGaps(accounts), [accounts]);
  const missingIban = gaps.filter((g) => g.gaps.includes("iban"));
  const missingType = gaps.filter((g) => g.gaps.includes("type"));
  const nameList = (rows: typeof gaps) => joinUnique(rows.map((g) => g.name));

  // Money already earmarked for unpaid BTW. Only worth a line when there is
  // some — otherwise "beschikbaar" would just repeat the number above it.
  const reserved = reservedCents(scheduledFlows, asOf);

  // Which account is holding the comparison back, by its own name — "wait for
  // more data" is useless advice; "import Amex" is actionable.
  const limitLabel = joinUnique(
    series.limitedBy
      .map((key) => accounts.find((a) => a.key === key))
      .filter((a): a is NonNullable<typeof a> => a != null)
      .map((a) => a.bank || a.name || a.key),
  );
  const hasGraph = series.coverageDays >= MIN_HISTORY_DAYS && series.points.length >= 2;
  /** The pill beside the big number: the move against the start of the chosen
   *  period. Null when the history does not reach back that far. */
  const periodPct = changePct(knownSum, positionDaysAgo(series, asOf, periodDays));
  const shortHistory =
    accounts.length > 0 && series.coverageDays > 0 && series.coverageDays < periodDays;
  const issues = [
    noBalanceCount > 0 && accounts.length > 0
      ? c.rekeningNogZonderSaldo(noBalanceCount, noBalanceNames)
      : "",
    currencyCount > 0
      ? mode === "convert"
        ? c.vreemdeValutaConvert(currencyCount, currencyNames)
        : c.vreemdeValutaSeparate(currencyCount, currencyNames)
      : "",
    missingIban.length > 0 ? c.ibanOntbreekt(missingIban.length, nameList(missingIban)) : "",
    missingType.length > 0 ? c.typeOntbreekt(missingType.length, nameList(missingType)) : "",
  ].filter((t) => t.length > 0);

  const flag =
    issues.length > 0 ? (
      <IssueFlag
        label={c.flagLabel}
        detail={issues.join(" ")}
        onFix={() => onNavigate("accounts")}
      />
    ) : null;
  const footerLines = [
    accounts.length > 0 && reserved > 0
      ? c.beschikbaarNaBtw(
          formatEuroIn(locale, availableBalanceCents(knownSum, scheduledFlows, asOf) / 100),
        )
      : "",
    anyConverted ? c.omgerekendViaEcb : "",
  ].filter((t) => t.length > 0);

  return {
    title: c.title,
    periodControl,
    menu: flag ?? <CardLink onClick={() => onNavigate("accounts")}>{c.rekeningenArrow}</CardLink>,
    footer: footerLines.length > 0 ? footerLines.join(" · ") : undefined,
    body: (
      <div className="flex h-full min-h-0 flex-col">
        <div className="module-figure">
          {/* With a graph, the graph's readout IS the amount (and follows the
           * pointer); a second figure above it said the same number twice. */}
          {!hasGraph && (
            <span
              className={`module-figure-value ${accounts.length === 0 ? "" : knownSum >= 0 ? "text-pos" : "text-neg"}`}
            >
              {accounts.length === 0 ? "—" : formatSignedEuroIn(locale, knownSum)}
            </span>
          )}
          <DeltaPill pct={periodPct} upIsGood={true} />
          {periodPct === null && shortHistory && (
            <span data-testid="short-history" className="text-muted text-[0.8rem]">
              {c.pasNDagen(series.coverageDays)}
            </span>
          )}
        </div>
        {accounts.length === 0 && <p className="module-figure-label">{c.importeerOfVulSaldos}</p>}

        {hasGraph ? (
          /* The card is stretched to the height of its neighbour in the Home grid
           * (same as Cashflow): the plot keeps 180px as a floor and grows from
           * there; the figure row and the period control stay compact. */
          <div className="position-graph flex min-h-0 flex-1 flex-col [&_.lv-chart]:flex [&_.lv-chart]:min-h-0 [&_.lv-chart]:flex-1 [&_.lv-chart]:flex-col [&_.lv-chart-plot]:min-h-[180px] [&_.lv-chart-plot]:!h-auto [&_.lv-chart-plot]:flex-1">
            <TrendChart
              points={series.points.map((p) => ({
                label: dayLabelIn(locale, p.date),
                value: p.value,
              }))}
              color="var(--accent)"
              format={(v) => formatEuroIn(locale, v)}
              ariaLabel={c.positiePerDagAria}
              readoutLabel={c.positieOpReadout}
              height={180}
              /* DE Y-AS AAN, op zijn verzoek. TrendChart kon dit al; hij stond hier
               * uit omdat de as in een SMALLE kaart de plot opeet. Dit blok staat
               * standaard op span 2, dus er is ruimte — maar iemand kan het op 1
               * zetten, en dan is een as die de helft van de breedte kost erger dan
               * geen as. Vandaar de voorwaarde in plaats van een vast true.
               *
               * Wat de as toevoegt is niet decoratief: zonder ijkpunten vertelt een
               * lijn alleen de VORM, en op een positiegrafiek is het verschil tussen
               * een dal van honderd euro en een van tienduizend precies wat je wilt
               * weten. */
              showAxis={span >= 2}
            />
          </div>
        ) : (
          <p className="block-empty mt-4 p-4 border border-dashed border-line rounded bg-surface-2">
            {series.coverageDays === 0
              ? limitLabel
                ? c.heeftNogGeenTransacties(limitLabel)
                : c.geenTransactiesOpRekeningenMetSaldo
              : c.pasNDagenTransactiegeschiedenis(series.coverageDays, MIN_HISTORY_DAYS)}
          </p>
        )}
      </div>
    ),
  };
}

export default function SaldoBlock({ span = 2, headerControl, ...rest }: SaldoBlockProps) {
  const parts = useSaldoParts({ ...rest, span });
  const period = headerControl ?? parts.periodControl;
  return (
    <Module
      title={parts.title}
      span={span}
      height="tall"
      period={period}
      menu={parts.menu}
      footer={parts.footer}
    >
      {parts.body}
    </Module>
  );
}
