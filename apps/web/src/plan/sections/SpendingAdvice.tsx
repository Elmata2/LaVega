import type { CategoryJudgement, Recommendation, SpendingFigures } from "@lavega/core";
import { READ_ON, type ReferenceSource } from "@lavega/core";
import { categoryLabel } from "../../copy/money.js";
import { DASH, PLAN_NUMBERS, spendingCopy } from "../../copy/plan/index.js";
import { Table, TableWrap, Td, Th } from "../../components/ui/Table.js";
import { Lines, useSectionCopy } from "./common.js";

/** The judged categories, the ways to spend less, where spending is low, and
 *  the sources. Everything shown is text from the user's own figures and the
 *  sourced references. While the references await the owner's sign-off, each
 *  referenceable category shows only the user's own amount and trend. */
export default function SpendingAdvice({ figures: f }: { figures: SpendingFigures }) {
  const { locale, fmt } = useSectionCopy();
  const c = spendingCopy[locale].advice;
  if (!f.judgeable || f.advice.judgements.length === 0) return null;
  const { judgements, recommendations, low, takeaway } = f.advice;
  const name = (cat: string) => categoryLabel(locale, cat);
  const household = f.household !== null && f.household !== "unsupported" ? f.household : null;

  const judged = judgements.filter((j) => j.level !== null);
  const tableRows = judgements.filter((j) => j.level !== null || j.why === "reference-pending");
  const noRef = judgements.filter((j) => j.why === "no-reference" && j.category !== "onbekend");
  const blocking = judgements.find(
    (j) => j.why === "no-household" || j.why === "household-unsupported",
  );
  const sources = new Map<string, ReferenceSource>();
  for (const j of judged) for (const s of j.reference?.sources ?? []) sources.set(s.id, s);
  const floorRows = judged.filter((j) => j.belowFloor && j.reference?.floorCents != null);
  const nibudAges =
    floorRows.length > 0
      ? floorRows.find((j) => j.reference?.nibudAges && j.reference.nibudAges.length > 0)?.reference
          ?.nibudAges
      : undefined;
  const eating = judgements.find((j) => j.category === "Eten & drinken");
  const gapOnEating = recommendations.some(
    (r) => r.kind === "reference-gap" && r.category === "Eten & drinken",
  );
  // Never a delivery line next to a "low" verdict for the same spending.
  const showTakeawayFact = takeaway !== null && !gapOnEating && eating?.level !== "low";
  const showRecs = recommendations.length > 0 || (household !== null && judged.length > 0);

  const verdict = (j: CategoryJudgement) =>
    j.level !== null ? c.levels[j.level] : c.pendingVerdict;
  const trendText = (j: CategoryJudgement) => {
    if (j.trend === null) return DASH;
    return c.trend[j.trend.direction](fmt.eur(j.trend.earlierCents), fmt.eur(j.trend.laterCents));
  };

  return (
    <div className="mb-3" data-testid="plan-spending-advice">
      {tableRows.length > 0 && household !== null && (
        <>
          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.title}</h4>
          {judged.length > 0 && (
            <p className="m-0 mb-1 text-[0.9rem]">
              {c.intro(judgements[0]!.months, c.household(household))}
            </p>
          )}
          <TableWrap>
            <Table data-testid="plan-spending-judgements" aria-label={c.title}>
              <thead>
                <tr>
                  <Th scope="col">{c.columns.category}</Th>
                  <Th scope="col" numeric>
                    {c.columns.perMonth}
                  </Th>
                  <Th scope="col" numeric>
                    {c.columns.usual}
                  </Th>
                  <Th scope="col">{c.columns.verdict}</Th>
                  <Th scope="col">{c.columns.trend}</Th>
                </tr>
              </thead>
              <tbody>
                {tableRows.map((j) => (
                  <tr
                    key={j.category}
                    data-testid="plan-spending-judgement"
                    data-level={j.level ?? "pending"}
                  >
                    <Th scope="row">{name(j.category)}</Th>
                    <Td numeric>{fmt.eur(j.monthlyCents)}</Td>
                    <Td numeric>{j.reference ? fmt.eur(j.reference.typicalCents) : DASH}</Td>
                    <Td>{verdict(j)}</Td>
                    <Td>{trendText(j)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
          <Lines
            lines={[
              judged.length > 0
                ? c.ruleLine(PLAN_NUMBERS.highAbovePct, PLAN_NUMBERS.lowBelowPct)
                : c.noJudgement["reference-pending"],
              judged.length > 0 ? c.scopeLine : null,
              c.trend.note,
            ]}
          />
        </>
      )}
      {blocking !== undefined && (
        <p className="m-0 mb-1 text-[0.9rem]">{c.noJudgement[blocking.why!]}</p>
      )}
      {noRef.length > 0 && (
        <p className="m-0 mb-1 text-[0.9rem]" data-testid="plan-spending-noref">
          {c.noReferenceLine(noRef.map((j) => name(j.category)).join(", "))}
        </p>
      )}
      {floorRows.map((j) => (
        <p key={j.category} className="m-0 mb-1 text-[0.9rem]">
          {c.floorLine(name(j.category), fmt.eur(j.reference!.floorCents!))}
        </p>
      ))}
      {nibudAges !== undefined && nibudAges !== null && (
        <p className="m-0 mb-1 text-[0.85rem] text-muted">{c.nibudAges(nibudAges.join(", "))}</p>
      )}
      {showTakeawayFact && (
        <p className="m-0 mb-1 text-[0.9rem]" data-testid="plan-spending-takeaway">
          {c.takeawayFact(fmt.plain(takeaway.ordersPerMonth), fmt.eur(takeaway.monthlyCents))}
        </p>
      )}

      {showRecs && (
        <section className="mt-3" data-testid="plan-spending-recs">
          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.recsTitle}</h4>
          {recommendations.length === 0 ? (
            <p className="m-0 text-[0.9rem]">{c.noRecs}</p>
          ) : (
            <>
              <p className="m-0 mb-2 text-[0.85rem] text-muted">{c.recsOrder}</p>
              <ol className="m-0 mb-2 grid list-none gap-3 p-0">
                {recommendations.map((r, k) => (
                  <RecItem key={`${r.kind}-${k}`} r={r} months={judgements[0]!.months} />
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      {low.length > 0 && (
        <section className="mt-3" data-testid="plan-spending-low">
          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.lowTitle}</h4>
          <Lines
            lines={low.map((j) =>
              c.lowLine(
                name(j.category),
                fmt.eur(j.monthlyCents),
                fmt.eur(j.reference!.typicalCents),
              ),
            )}
          />
        </section>
      )}

      {sources.size > 0 && (
        <section className="mt-3" data-testid="plan-spending-sources">
          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.sourcesTitle}</h4>
          <ul className="m-0 grid list-none gap-1 p-0 text-[0.85rem]">
            {[...sources.values()].map((s) => (
              <li key={s.id}>
                <a href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.name}
                </a>{" "}
                ({c.sourceLine(fmt.date(READ_ON))})
              </li>
            ))}
          </ul>
          <p className="m-0 mt-1 text-[0.85rem] text-muted">{c.indexNote}</p>
        </section>
      )}
    </div>
  );
}

function RecItem({ r, months }: { r: Recommendation; months: number }) {
  const { locale, fmt, a } = useSectionCopy();
  const c = spendingCopy[locale].advice;
  if (r.kind === "reference-gap") {
    const cat = categoryLabel(locale, r.category);
    const ref = r.reference;
    return (
      <li data-testid="plan-spending-rec" data-kind={r.kind}>
        <p className="m-0 font-semibold">{c.gapHeadline(cat, fmt.eur(r.savingMonthlyCents))}</p>
        <p className="m-0 text-[0.9rem]">
          {c.gapBody(
            fmt.eur(r.monthlyCents),
            fmt.eur(r.typicalCents),
            fmt.eur(r.savingMonthlyCents),
          )}
        </p>
        {r.takeaway !== null && (
          <p className="m-0 text-[0.9rem]">
            {c.takeaway(fmt.plain(r.takeaway.ordersPerMonth), fmt.eur(r.takeaway.monthlyCents))}
          </p>
        )}
        <details className="text-[0.85rem]">
          <summary>{c.how}</summary>
          <p className="m-0">
            {c.howGap({
              monthly: fmt.eur(r.monthlyCents),
              usual: fmt.eur(r.typicalCents),
              saving: fmt.eur(r.savingMonthlyCents),
              months,
              yearly2020: fmt.eur(ref.typical.cbsYearlyCents2020),
              cpi2020: fmt.plain(ref.typical.cpi2020),
              cpi2025: fmt.plain(ref.typical.cpi2025),
              cbsLabel: c.cbsCategory[r.category as "Boodschappen" | "Eten & drinken"],
              shareNote:
                ref.typical.share === null
                  ? ""
                  : c.cateringShare(ref.typical.share.part, ref.typical.share.whole),
              typeLabel: c.cbsType[ref.typical.type],
            })}
          </p>
        </details>
      </li>
    );
  }
  const group = a.subs.functions[r.group] ?? a.subs.otherFunction;
  return (
    <li data-testid="plan-spending-rec" data-kind={r.kind}>
      <p className="m-0 font-semibold">{c.overlapHeadline(fmt.eurExact(r.savingMonthlyCents))}</p>
      <p className="m-0 text-[0.9rem]">
        {c.overlapBody(r.names.join(", "), group, fmt.eurExact(r.savingMonthlyCents))}
      </p>
      <details className="text-[0.85rem]">
        <summary>{c.how}</summary>
        <p className="m-0">
          {c.howOverlap(
            r.monthlyCents.map((m) => fmt.eurExact(m)).join(", "),
            fmt.eurExact(r.savingMonthlyCents),
          )}
        </p>
      </details>
    </li>
  );
}
