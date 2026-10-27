# Spending advice: report (27 Oct 2026)

## Built
Jouw plan "Uitgaven per categorie" now judges each category high / normal / low against a sourced reference for the household (Alleen/Samen, children under 18), ranks ways to spend less by euros per month, shows the trend, lists where spending is low, and says which categories have no reference.

## Why "Te weinig gegevens" (and whether it was right)
Synthetic statement = 6 full months (Apr-Sep). The whole section was gated on 7 months (`MIN_HISTORY_PERIODS + 1`), a need of the percentile column only. Not right. Section now gated on 3 months (`judgeMinMonths`); percentile column still waits for 7. Two old tests (5 and 6 months expected not-enough-data) were rewritten to 2 months and "6 months judges".

## Decisions
1. Reference = two sourced layers. Nibud minimumvoorbeeldbegrotingen jul 2025 (food, clothing; a social-minimum floor, used to warn that low can be below the minimum) and CBS budget survey 2020 (85419NED) moved to 2025 prices with CBS CPI (83131NED) of the same category = "usual amount". Covered: Boodschappen, Kleding & winkelen, Eten & drinken. Everything else says "no reference". Every figure also exported as a PublicFact (value, URL, date 2026-10-27).
2. High > 125%, low < 75% of usual: LaVega's own cut-offs, stated on the page.
3. Saving = gap to usual amount; overlap subscription = cheapest overlapping one; takeaway tip = 50% of delivery spend, labelled a worked example (no reference exists). Takeaway context also attached to a high eating-out tip.
4. Income level NOT used: CBS publishes no type x income table; multiplying two marginals would invent a figure. Open question for owner.

## Files
Core: packages/core/src/plan/{spendingReferences,spendingAdvice}.ts (+tests), spending.ts, thresholds.ts, types.ts, profileView.ts (householdKind), compute.ts (subs passed in), index.ts.
Web: apps/web/src/plan/sections/SpendingAdvice.tsx, SpendingSection.tsx, copy/plan/{spending,shared,shell}.ts, tests plan.test.ts, sections.test.tsx.
Docs: docs/superpowers/specs/2026-10-27-spending-advice-design.md, plans/2026-10-27-spending-advice.md.

## Evidence
- RED then GREEN: spendingAdvice tests failed (module missing), then 15 passed; spending integration tests failed (no `advice`), then passed; takeaway-frequency test failed, then passed. Exception: spendingReferences.ts was written before its test (test passed first run, no RED).
- Gate: `pnpm test --continue` all packages green (core 1811, web 1789); `pnpm typecheck --force` 9/9; `pnpm lint` clean. Plain `pnpm test` once failed on adapters import-boundaries (5 s timeout under load); passes alone (0.3 s) and in the --continue run.
- Browser: see evidence/browser.md.

## Open / known gaps
- verifiedBy on facts is "claude-agent (owner check pending)": owner should confirm figures.
- CBS data is 2020 (next survey late 2027); family average covers all kids counts, so for 1 child it overstates usual (disclosed on page).
- Nibud example children are 8 / 8+13 / 11+13+15; the child born 2021 is 5 (disclosed).
- With the synthetic data nothing is "high", so the acceptance recommendation is the takeaway scenario, not a reference gap.
- "onbekend" appears lowercase in the no-reference list.
- Fixed costs not judged. No baseline browser screenshot of the old section (not captured before changes).

---
# Fix report (27 Oct 2026, after the independent review)

## Owner sign-off: the one line
File packages/core/src/plan/publicFacts.ts, line 36:
`export const SPENDING_REFERENCE_SIGNOFF = null as Signoff | null;`
Change `null` to `{ verifiedOn: "YYYY-MM-DD", verifiedBy: "Alexander" }` (after checking the 19 figures against the source URLs; the list is `spendingReferenceFacts`). Nothing else. Not flipped. `PUBLIC_FACTS` stays `[]` until then (existing test still true).

## Per finding
- M1 done: figures are PublicFacts without verifiedOn/verifiedBy; `referencesShowable(PUBLIC_FACTS)` gates the judgement (computeSpending takes the facts as an argument, so tests open the gate with a signed set). Pending: own totals and trend, per category "Referentie wacht op controle", no tip, no sources. "claude-agent" verifier removed. Left alone: `spending-reference-budget` stays in the pending id list (old unrelated slot used by the existing B5 test).
- M2 done: Kleding & winkelen has no reference (CBS clothing + Nibud clothing data deleted); listed under "Geen passende referentie".
- M3 done: takeaway-frequency tip, 50% threshold and calc id removed. Delivery is `advice.takeaway` (fact). Standalone line hidden when eating out is Laag; when eating out is High the same fact rides on the gap tip. Spec and code agree.
- S1 done: PLAN_ENGINE_VERSION plan-2 to plan-3, thresholds version to plan-thresholds-2; new changes test (a plan-2 snapshot gives a baseline).
- S2 done: overlap tips need a valid household; spend_saving_month = sum of shown tips, null when none (tested both ways).
- S3 done: scope line (connected accounts only, all-income average, income not weighed); Nibud floor line softened to "in je gekoppelde rekeningen ... kan buiten LaVega lopen".
- S4 done: tests at exactly 3 months (judged) and 2 (not), in advice and in computeSpending; stale comment at spending.ts rewritten. Not done: requiring more months before a tip (not asked).
- S5 done: hotels removed: CBS division 11 times catering weight 5389/6294 (CBS 83131NED 2020 weights), indexed with the catering CPI 114.61 to 151.48 (couple + child: EUR 245 instead of EUR 291). Source trail and the share are in "Zo is het berekend" and the facts list (19 facts).
- S6 done: boundary tests at 88,500 (normal) / 88,501 (high) and 53,100 (normal) / 53,099 (low).
- Also done from Consider: C3 (Nibud ages only with a floor line), C4 (recsOrder wording), C5 (delivery fragments: removed flink/gorillas, added bolt food, lieferando), C6 ("onbekend" left out of the no-reference line). Not done: C1, C2, C7.

## Gate
`pnpm test --continue` 11/11 tasks (core 1819, web 1790), `pnpm typecheck --force` 9/9, `pnpm lint` clean. Staged, not committed. oxfmt was only run on files I created (master is not oxfmt-clean; formatting noise reverted elsewhere).
## Browser
See evidence/browser.md (shipped pending state and a temporary signed-off build, reverted).
