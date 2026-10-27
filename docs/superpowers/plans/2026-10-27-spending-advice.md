# Spending advice plan (27 Oct 2026)

1. spendingReferences.ts + test (Nibud floors, CBS typical, facts showable).
2. spendingAdvice.ts + test (household, levels, recommendations, ordering, trend, no-reference).
3. spending.ts: takeaway counts, judgement gate (3 months), advice in figures, status "above-reference", calc ids; update the old 5/6-month tests (finding above).
4. profileView householdKind; compute.ts passes subscriptions into spending.
5. Copy NL + EN (spending.ts, shell labels, PLAN_NUMBERS), SpendingAdvice.tsx, section wiring, section tests (both locales, advice-language scan).
6. Gate: test, typecheck --force, lint. Browser walk on port 8803 with the synthetic statement.
