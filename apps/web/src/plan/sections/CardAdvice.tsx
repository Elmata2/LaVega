import {
  STATED_CARD_NOT_CREDIT,
  cardSpendBasis,
  isBusinessCardId,
  STATED_CARD_OTHER,
  type CardAdvice,
  type CardOption,
  type HeldForeign,
  type SourceRef,
  type Verdict,
} from "@lavega/core";
import { useState } from "react";
import IssueFlag from "../../components/ui/IssueFlag.js";
import { cardAdviceCopy } from "../../copy/cardAdvice.js";
import { planShellCopy } from "../../copy/plan/index.js";
import { shellCopy } from "../../copy/shell.js";
import { wizardCopy } from "../../copy/wizard.js";
import StatusLine from "../../components/ui/StatusLine.js";
import CardPicker from "../../intake/wizard/CardPicker.js";
import { OTHER_CARD } from "../../intake/wizard/cardOptions.js";
import PackagePicker, { packageChoices } from "./PackagePicker.js";
import { useSectionCopy } from "./common.js";

/** How many ranked cards are listed; the user's own cards are always listed too. */
const SHOWN = 5;

const AMEX_PREFIXES = ["american-express-", "flying-blue-american-express-"];

/** The lines under a switch verdict: the points part of the gain and the Amex
 *  acceptance sentence. Exported so another screen shows the same lines. */
export function CardVerdictLines({
  verdict,
  locale,
}: {
  verdict: Extract<Verdict, { kind: "switch" }>;
  locale: "nl" | "en";
}) {
  const { fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const { parts, best } = verdict;
  const showPoints = parts.pointsCents > 0 && parts.centsPerPoint !== null;
  const showAmex = AMEX_PREFIXES.some((p) => best.cardId.startsWith(p));
  const showReference = showPoints && parts.pointsBasis === "reference";
  if (!showPoints && !showAmex) return null;
  return (
    <ul
      className="m-0 mt-1 grid list-none gap-0.5 p-0 text-[0.85rem]"
      data-testid="plan-card-verdict-lines"
    >
      {showPoints && (
        <li>
          {c.gainOfWhichPoints(fmt.eur(parts.pointsCents), fmt.plain(parts.centsPerPoint!))}
          {showReference && (
            <>
              {" "}
              <IssueFlag {...c.flags.reference} data-testid="plan-card-flag-reference" />
            </>
          )}
        </li>
      )}
      {showAmex && <li>{c.amexAcceptance}</li>}
    </ul>
  );
}

/** What the engine would decide at other values of a Membership Rewards point, when that
 *  differs from the verdict above. Rendered for every verdict kind. */
export function PointsScanLine({ advice, locale }: { advice: CardAdvice; locale: "nl" | "en" }) {
  const { fmt, a } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  if (advice.pointsScan === undefined) return null;
  return (
    <p className="m-0 mt-1 text-[0.85rem]" data-testid="plan-card-points-scan">
      {c.pointsScan(advice.pointsScan, fmt, {
        points: shellCopy[locale].topBar.viewTitles.punten,
        plan: shellCopy[locale].topBar.viewTitles.plan,
        section: planShellCopy[locale].sectionTitles.cards,
        label: a.cards.redemption.title,
      })}
    </p>
  );
}

function Sources({ sources }: { sources: readonly SourceRef[] }) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  if (sources.length === 0) return null;
  return (
    <ul className="m-0 mt-1 grid list-none gap-0.5 p-0 text-muted text-[0.8rem]">
      {sources.map((s) => (
        <li key={`${s.field}-${s.sourceUrl ?? ""}`}>
          {c.sourceLine(s, fmt)}
          {s.sourceUrl === null ? null : (
            <>
              {", "}
              <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">
                {c.sourceLink}
              </a>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Calc({ lines, children }: { lines: readonly string[]; children?: React.ReactNode }) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  return (
    <details className="mt-1 text-[0.85rem]" data-testid="plan-card-how">
      <summary>{c.howTitle}</summary>
      <ul className="m-0 mt-1 grid list-none gap-1 p-0">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {children}
    </details>
  );
}

/** What the comparison does not check: shown under every verdict that has a figure. */
export function CardCaveats() {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  return (
    <ul
      className="m-0 mt-2 grid list-none gap-1 p-0 text-muted text-[0.8rem]"
      data-testid="plan-card-caveats"
    >
      {c.caveats.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

/** The small flag under the verdict: a figure that rests on a reference value the verdict
 *  lines do not already flag (the held card has the larger points value, or the verdict is a
 *  keep). A held business card is flagged once, on its row in the ranked list. */
function VerdictFlags({ advice }: { advice: CardAdvice }) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const v = advice.verdict;
  const baseId = advice.baseline.kind === "best-held" ? advice.baseline.cardId : null;
  const heldOpt = advice.options.find((o) => o.cardId === baseId);
  const linesFlag =
    v.kind === "switch" &&
    v.parts.pointsCents > 0 &&
    v.parts.centsPerPoint !== null &&
    v.parts.pointsBasis === "reference";
  const rests =
    (v.kind === "switch" &&
      (v.best.pointsBasis === "reference" || v.parts.pointsBasis === "reference")) ||
    ((v.kind === "switch" || v.kind === "keep") && heldOpt?.pointsBasis === "reference");
  const reference = rests && !linesFlag;
  if (!reference) return null;
  return (
    <p className="m-0 mt-1 flex flex-wrap gap-1" data-testid="plan-card-verdict-flags">
      {reference && <IssueFlag {...c.flags.reference} data-testid="plan-card-flag-reference" />}
    </p>
  );
}

/** The ranked list the unknown-baseline sentence announces. Exported so Optimalisatie
 *  prints the same list under the same sentence. */
/** A business or corporate card the user holds: it is compared with personal spending. */
const isBusinessCard = (o: CardOption): boolean => o.held && isBusinessCardId(o.cardId);

export function Ranked({
  advice,
  packages,
}: {
  advice: CardAdvice;
  /** The stored package answers and how to store them. Absent (a read-only screen): no flag. */
  packages?: { picked: readonly string[]; onSave: (ids: string[]) => Promise<void> };
}) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const top = advice.options.slice(0, SHOWN);
  const heldExtra = advice.options.slice(SHOWN).filter((o) => o.held);
  const rows: CardOption[] = [...top, ...heldExtra];
  return (
    <>
      {advice.heldUnvalued !== undefined && (
        <p className="m-0 mt-2">
          <IssueFlag {...c.flags.notValued} data-testid="plan-card-flag-not-valued" />
        </p>
      )}
      <h5 className="m-0 mt-2 mb-1 text-[0.85rem] font-semibold">{c.rankedTitle}</h5>
      {packages !== undefined && (
        <PackagePicker
          choices={packageChoices(rows, c.packagePicker.plans)}
          picked={packages.picked}
          onSave={packages.onSave}
        />
      )}
      <ol className="m-0 grid gap-2 pl-5 text-[0.9rem]" data-testid="plan-card-ranking">
        {rows.map((o) => (
          <li key={o.cardId} data-testid="plan-card-option">
            <span>{c.optionLine(o, advice, fmt)}</span>
            {o.pointsUnvalued && (
              <span className="block text-muted text-[0.8rem]">{c.unvaluedPoints}</span>
            )}
            {(o.pointsBasis === "reference" || o.pointsNoCash || isBusinessCard(o)) && (
              <span className="mt-1 flex flex-wrap gap-1">
                {isBusinessCard(o) && (
                  <IssueFlag {...c.flags.business} data-testid="plan-card-flag-business" />
                )}
                {o.pointsBasis === "reference" && (
                  <IssueFlag {...c.flags.reference} data-testid="plan-card-flag-reference" />
                )}
                {o.pointsNoCash && (
                  <IssueFlag {...c.flags.noCash} data-testid="plan-card-flag-no-cash" />
                )}
              </span>
            )}
            <Calc lines={[c.spendCalc(advice, fmt), ...c.optionCalc(o, advice, fmt)]}>
              <Sources sources={o.sources} />
              {o.feeConditions !== null && o.feeNote !== null && (
                <details className="mt-1 text-muted text-[0.75rem]">
                  <summary>{c.conditionsTitle}</summary>
                  <span lang="nl" className="block">
                    {o.feeConditions}
                  </span>
                </details>
              )}
            </Calc>
          </li>
        ))}
      </ol>
      <CardCaveats />
      {advice.notComparable.length > 0 && (
        <details className="mt-2 text-[0.85rem]" data-testid="plan-card-not-comparable">
          <summary>{c.notComparableTitle(advice.notComparable.length)}</summary>
          <ul className="m-0 mt-1 grid list-none gap-0.5 p-0 text-muted">
            {advice.notComparable.map((o) => (
              <li key={o.cardId}>{c.notComparableLine(o)}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The question for a connected credit card the app could not identify: which
 *  catalogue card is it. The answer is stored on that account by the caller. */
export function Identify({
  accountKey,
  label,
  onIdentify,
}: {
  accountKey: string;
  label: string;
  onIdentify: (accountKey: string, cardId: string) => Promise<void> | void;
}) {
  const { locale } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = (cardId: string) => {
    setBusy(true);
    setFailed(false);
    Promise.resolve(onIdentify(accountKey, cardId))
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return (
    <div className="mt-2" data-testid="plan-card-identify">
      <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{c.identifyTitle}</h5>
      <p className="m-0 mb-1 text-[0.9rem]">{label}</p>
      <CardPicker
        copy={wizardCopy[locale]}
        label={c.identifyCardLabel}
        picked={[]}
        disabled={busy}
        onChange={(ids) => {
          const id = ids[0];
          if (id === undefined) return;
          save(id === OTHER_CARD ? STATED_CARD_OTHER : id);
        }}
      />
      <button
        type="button"
        className="mt-1 text-[0.85rem] underline"
        disabled={busy}
        onClick={() => save(STATED_CARD_NOT_CREDIT)}
      >
        {c.identifyNotCredit}
      </button>
      {failed && <StatusLine tone="problem">{c.identifyFailed}</StatusLine>}
    </div>
  );
}

/** What a revolving balance costs and how to pay it off, one block per card.
 *  Exported so another screen shows the same advice. */
export function CardInterest({ advice }: { advice: CardAdvice }) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  return (
    <>
      {advice.interest.map((i) => (
        <div key={i.cardId} className="mt-3" data-testid="plan-card-interest">
          <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{c.interestTitle(i)}</h5>
          {c.interestLines(i, fmt).map((l) => (
            <p key={l} className="m-0 mb-1 text-[0.9rem]">
              {l}
            </p>
          ))}
          <Calc lines={c.interestCalc(i, fmt)}>
            {i.savingsRate?.sourceUrl ? (
              <ul className="m-0 mt-1 list-none p-0 text-muted text-[0.8rem]">
                <li>
                  <a href={i.savingsRate.sourceUrl} target="_blank" rel="noopener noreferrer">
                    {i.savingsRate.bank} {i.savingsRate.product}
                  </a>
                  {i.savingsRate.asOf === null ? "" : `, ${fmt.date(i.savingsRate.asOf)}`}
                </li>
              </ul>
            ) : null}
          </Calc>
        </div>
      ))}
    </>
  );
}

/** One line on the cards the user already holds: which charges least on foreign-currency
 *  spend. A limit or plan and unranked cards are small flags, never explanatory text. */
export function HeldForeignLine({ heldForeign: h }: { heldForeign: HeldForeign | null }) {
  const { locale, fmt } = useSectionCopy();
  if (h === null) return null;
  const c = cardAdviceCopy[locale].heldForeign;
  const conditional = [h.cheapest, h.main].filter((k) => k.conditional);
  return (
    <div className="mb-3" data-testid="plan-held-foreign">
      <p className="m-0 text-[0.9rem]">{c.line(h, fmt)}</p>
      {(conditional.length > 0 || h.unknownCount > 0 || h.statedCount > 0) && (
        <p className="m-0 mt-1 flex flex-wrap gap-1">
          {conditional.map((k, n) => (
            <IssueFlag
              key={n}
              {...c.conditionFlag(k.name)}
              data-testid="plan-held-foreign-conditions"
            />
          ))}
          {h.unknownCount > 0 && (
            <IssueFlag {...c.unknownFlag(h.unknownCount)} data-testid="plan-held-foreign-unknown" />
          )}
          {h.statedCount > 0 && (
            <IssueFlag {...c.statedFlag(h.statedCount)} data-testid="plan-held-foreign-stated" />
          )}
        </p>
      )}
    </div>
  );
}

/** The recommendations of "Kaarten en punten": which card nets most at the
 *  user's own spending, what a revolving balance costs, what the points are
 *  worth. Everything comes from `advice`; nothing is computed here. */
export default function CardAdviceBlock({
  advice,
  onIdentify,
  packages,
}: {
  advice: CardAdvice;
  /** The stored package answers and how to store them; see `Ranked`. */
  packages?: { picked: readonly string[]; onSave: (ids: string[]) => Promise<void> };
  /** Stores the card the user names on the connected account. Absent: no question. */
  onIdentify?: (accountKey: string, cardId: string) => Promise<void> | void;
}) {
  const { locale, fmt } = useSectionCopy();
  const c = cardAdviceCopy[locale];
  const hasOptions = advice.state === "ok" && advice.options.length > 0;
  const toIdentify =
    onIdentify === undefined || advice.baseline.kind !== "unknown"
      ? []
      : advice.baseline.blockers.flatMap((b) =>
          b.accountKey === undefined ? [] : [{ accountKey: b.accountKey, label: b.name ?? "" }],
        );
  const basis = cardSpendBasis(advice);
  const measured = basis.kind === "measured" ? basis : null;
  return (
    <div data-testid="plan-card-advice" className="mb-3">
      <h4 className="m-0 mb-1 text-[0.9rem] font-semibold">{c.title}</h4>
      {advice.ignoresInterest && <CardInterest advice={advice} />}
      {hasOptions ? (
        <>
          <p className="m-0 text-[0.95rem] font-semibold" data-testid="plan-card-verdict">
            {c.verdict(advice, fmt)}
          </p>
          {advice.basis === "stated" && (
            <p className="m-0 mt-1 text-muted text-[0.85rem]" data-testid="plan-card-basis-stated">
              {c.basisStated}
            </p>
          )}
          {measured && (
            <p
              className="m-0 mt-1 text-muted text-[0.85rem]"
              data-testid="plan-card-basis-measured"
            >
              {c.basisMeasured(measured.months, measured.leftOut)}
            </p>
          )}
          {measured && measured.leftOut > 0 && (
            <p
              className="m-0 mt-1 text-muted text-[0.85rem]"
              data-testid="plan-card-basis-left-out"
            >
              {c.basisLeftOut(measured.leftOut)}
            </p>
          )}
          {advice.verdict.kind === "switch" && (
            <CardVerdictLines verdict={advice.verdict} locale={locale} />
          )}
          <PointsScanLine advice={advice} locale={locale} />
          <VerdictFlags advice={advice} />
          {advice.ignoresInterest && (
            <p className="m-0 mt-1 text-[0.85rem]" data-testid="plan-card-interest-ignored">
              {c.interestIgnored}
            </p>
          )}
          <Ranked advice={advice} {...(packages === undefined ? {} : { packages })} />
        </>
      ) : (
        <p className="m-0 text-[0.9rem]" data-testid="plan-card-verdict">
          {c.noAdvice(advice, fmt)}
        </p>
      )}
      {toIdentify.map((u) => (
        <Identify key={u.accountKey} {...u} onIdentify={onIdentify!} />
      ))}
      {!advice.ignoresInterest && <CardInterest advice={advice} />}
      {advice.points.length > 0 && (
        <div className="mt-3" data-testid="plan-card-points">
          <h5 className="m-0 mb-1 text-[0.85rem] font-semibold">{c.pointsTitle}</h5>
          {advice.points.map((p) => (
            <div key={p.programId} className="mb-2">
              {c.pointsLines(p, fmt).map((l) => (
                <p key={l} className="m-0 mb-1 text-[0.9rem]">
                  {l}
                </p>
              ))}
              <Calc lines={c.pointsCalc(p, fmt)}>
                {p.valuation?.sourceUrl ? (
                  <ul className="m-0 mt-1 list-none p-0 text-muted text-[0.8rem]">
                    <li>
                      <a href={p.valuation.sourceUrl} target="_blank" rel="noopener noreferrer">
                        {c.pointsLinkNote}
                      </a>
                      {p.valuation.asOf === null ? "" : `, ${fmt.date(p.valuation.asOf)}`}
                    </li>
                  </ul>
                ) : null}
              </Calc>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
