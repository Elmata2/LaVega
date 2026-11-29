import { useMemo, useState, type ReactNode } from "react";
import type { OwnAccounts, PeriodComparison, Rule, Tx } from "@lavega/core";
import { categoryComparisonForWindow } from "@lavega/core";
import { formatEuroIn, formatSignedPercentIn } from "../../format.js";
import Module, { ModulePeriod } from "../Module.js";
import type { ModuleSpan } from "../../module-grid.js";
import { useWidgetEnabled } from "../moduleRegistry";
import WidgetHideButton from "../WidgetHideButton";
import CardLink from "../ui/CardLink.js";
import IssueFlag from "../ui/IssueFlag.js";
import { useAppLocale } from "../../appLocale.js";
import { moneyCopy, categoryLabel, rangeLabelIn } from "../../copy/money.js";
import { newestTxDate, presetWindow, type StatPreset } from "./statistics";

/* Top uitgaven — where the chosen period's money went (1 week … 12 months,
 * default 1 maand, the same control as Statistieken), biggest category first:
 * its share of the period's spend, the amount, and — only when the two periods
 * can honestly be compared — the change vs. the period of the same length right
 * before it. Own transfers are
 * excluded by categoryComparison (moving money between your own accounts isn't
 * spending).
 *
 * The comparison is why this block was rewritten. A month-on-month percentage
 * silently assumes both months cover the same accounts. Import ABN for Jan–Aug
 * and Amex for August only, and August carries a whole extra card that July
 * never had: a large, entirely fictional "increase" that reads as a fact. That
 * is the ~€24.000 rise Alexander did not believe, and he was right.
 *
 * Deciding whether the two months are comparable is packages/core's job — it
 * holds the transactions and their accounts, and a second implementation here
 * would be a second answer to the same question. This block consumes core's
 * `coverage` (which accounts cover BOTH months, what was left out) and its
 * `current` / `previous` month coverage (how much of each month was observed),
 * and renders them:
 *
 *   comparable: false  → no percentages at all, and the reason in words.
 *   accounts excluded  → the delta stands, with what it leaves out named.
 *   current.partial    → the delta stands, with "11 van 31 dagen" beside it.
 *
 * Nothing here recomputes any of that. */

const ROWS = 6;

/** Change vs. last month. For an expense, up = spending more (terracotta),
 *  down = spending less (green); a brand-new category shows "nieuw". Only ever
 *  rendered when core says the two months are comparable. */
function CategoryDelta({ changePct }: { changePct: number | null }) {
  const [locale] = useAppLocale();
  if (changePct === null)
    return <span className="cat-delta flat">{moneyCopy[locale].topUitgaven.nieuwDelta}</span>;
  const rounded = Math.round(changePct);
  if (rounded === 0) return <span className="cat-delta flat">0%</span>;
  const up = rounded > 0;
  return (
    <span className={`cat-delta ${up ? "up" : "down"}`}>
      {up ? "▲" : "▼"} {formatSignedPercentIn(locale, rounded)}
    </span>
  );
}

type TopUitgavenViewProps = {
  /** Null when nothing with a date is imported at all. */
  comparison: PeriodComparison | null;
  onSelectCategory: (category: string) => void;
  span?: ModuleSpan;
  /** The period pill for the Module header, set by the block. */
  periodControl?: ReactNode;
};

/** The block's rendering, given a comparison. Split out so core's verdict can
 *  be handed straight in — including the verdict "these two months cannot be
 *  compared", which is the case the block exists to get right. */
export function TopUitgavenView({
  comparison,
  onSelectCategory,
  span,
  periodControl,
}: TopUitgavenViewProps) {
  const [locale] = useAppLocale();
  const c = moneyCopy[locale].topUitgaven;
  const hide = <WidgetHideButton id="top-uitgaven" />;
  // Nothing imported at all — not a comparison problem, an empty vault.
  if (comparison === null) {
    return (
      <Module
        title={c.title}
        widgetId="top-uitgaven"
        span={span}
        height="tall"
        period={periodControl}
        menu={hide}
      >
        <p className="block-empty">{c.nogGeenUitgavenDezeMaand}</p>
      </Module>
    );
  }
  const { coverage, current } = comparison;
  const rows = comparison.rows.slice(0, ROWS);
  const month = rangeLabelIn(locale, comparison.window.start, comparison.window.end);
  const prev = rangeLabelIn(locale, comparison.prevWindow.start, comparison.prevWindow.end);
  const excluded = coverage.excludedAccountKeys.length;
  const excludedOut = coverage.excludedOut.current + coverage.excludedOut.previous;

  if (!coverage.comparable) {
    // Core found no account with data in both months, so it returned no rows:
    // there is no like-for-like figure to print, and an approximate one would
    // be read as an exact one.
    return (
      <Module
        title={c.title}
        widgetId="top-uitgaven"
        span={span}
        height="tall"
        period={periodControl}
        menu={hide}
        footer={<>{c.maandTOvPrev(month, prev)}</>}
      >
        <p className="mt-0 mx-0 mb-3 py-2 px-3 border border-dashed border-line rounded bg-surface-2 text-muted text-[0.8rem]">
          {c.nietVergelijkbaar(month, prev)}
          {excludedOut > 0 && <>{c.erStaatWelUitgaven(formatEuroIn(locale, excludedOut))}</>}
        </p>
        <p className="block-empty">{c.importeerBeideMaanden}</p>
      </Module>
    );
  }

  return (
    <Module
      title={c.title}
      widgetId="top-uitgaven"
      span={span}
      height="tall"
      period={periodControl}
      menu={hide}
      footer={rows.length > 0 ? <>{c.aandeelEnDeltaTOv(month, prev)}</> : undefined}
    >
      {rows.length === 0 ? (
        <p className="block-empty">{c.nogGeenUitgavenDezeMaand}</p>
      ) : (
        <>
          {(current.partial || comparison.previous.partial || excluded > 0) && (
            // The comparison holds, but not without qualification — and the
            // qualification is stated next to it, not left for him to guess.
            <p className="mt-0 mx-0 mb-3 py-2 px-3 border border-dashed border-line rounded bg-surface-2 text-muted text-[0.8rem]">
              {current.partial && (
                <>{c.telDagenTotNuToe(month, current.daysObserved, current.daysTotal)}</>
              )}
              {current.partial && comparison.previous.partial && " "}
              {comparison.previous.partial && (
                <>
                  {c.vorigeMaarGemeten(
                    prev,
                    comparison.previous.daysObserved,
                    comparison.previous.daysTotal,
                  )}
                </>
              )}
              {(current.partial || comparison.previous.partial) && excluded > 0 && " "}
              {excluded > 0 && (
                <>{c.rekeningenBuitenVergelijking(excluded, formatEuroIn(locale, excludedOut))}</>
              )}
            </p>
          )}
          <div className="cat-list">
            {rows.map((r) => (
              <div className="cat-row" key={r.category}>
                <div className="cat-row-top">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <CardLink
                      onClick={() => onSelectCategory(r.category)}
                      title={c.bekijkTransactiesIn(categoryLabel(locale, r.category))}
                    >
                      {categoryLabel(locale, r.category)}
                    </CardLink>
                    {r.category === "onbekend" && (
                      <IssueFlag
                        label={c.categoriserenFlag}
                        detail={c.categoriserenDetail}
                        onFix={() => onSelectCategory("onbekend")}
                      />
                    )}
                  </span>
                  <span className="cat-fig">
                    <span className="cat-share">{r.sharePct.toFixed(0)}%</span>
                    <span className="cat-amt">{formatEuroIn(locale, r.out)}</span>
                    <CategoryDelta changePct={r.changePct} />
                  </span>
                </div>
                <div className="cat-bar">
                  <div
                    className="cat-bar-fill"
                    style={{ width: `${Math.min(100, r.sharePct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Module>
  );
}

type TopUitgavenBlockProps = {
  txs: Tx[];
  rules: Rule[];
  own: OwnAccounts;
  onSelectCategory: (category: string) => void;
  /** Set by Home, which knows what sits beside this card. */
  span?: ModuleSpan;
};

export function TopUitgavenBlock({
  txs,
  rules,
  own,
  onSelectCategory,
  span,
}: TopUitgavenBlockProps) {
  const [locale] = useAppLocale();
  const c = moneyCopy[locale].topUitgaven;
  const [period, setPeriod] = useState<StatPreset>("1m");
  // Same options as Statistieken minus "Aangepast": a free date range has no
  // place in a small ranking card.
  const options = moneyCopy[locale].statistiek.periods.filter((p) => p.value !== "aangepast");
  // The window ends at the newest transaction, never at the clock, exactly as
  // in Statistieken: an imported historical statement ranks itself.
  const comparison = useMemo(() => {
    const anchor = newestTxDate(txs);
    return anchor === null
      ? null
      : categoryComparisonForWindow(txs, rules, own, presetWindow(period, anchor));
  }, [txs, rules, own, period]);
  return (
    <TopUitgavenView
      comparison={comparison}
      periodControl={
        <ModulePeriod
          value={period}
          options={options}
          onChange={(v) => setPeriod(v as StatPreset)}
          label={c.periodeAria}
        />
      }
      onSelectCategory={onSelectCategory}
      {...(span ? { span } : {})}
    />
  );
}

/** The card as Home places it: itself when the widget is on, nothing when it is
 *  off. This is the default export so the Home view gets the switchable card
 *  from a plain import. */
export function TopUitgavenWidget(props: TopUitgavenBlockProps) {
  return useWidgetEnabled("top-uitgaven") ? <TopUitgavenBlock {...props} /> : null;
}

export default TopUitgavenWidget;
