# Stock research

Open the Agents catalog and choose **Start stock research** at `/investing/agents/research`. Enter a company ticker,
such as `AAPL`. The workspace shows company fundamentals on the left and six investment
lenses on the right: Warren Buffett, Charlie Munger, Bill Ackman, Benjamin Graham,
Peter Lynch and Stanley Druckenmiller. Existing portfolio agents remain available from the Agents catalog.

`POST /api/agents/research/run` accepts `{ "symbol": "AAPL" }`. The server checks the
signed-in tenant's market-data consent, fetches fresh Yahoo company fundamentals, then
sends one TypeSafe System One request containing signal and conviction questions for
each lens. The run does not require broker positions. Missing company data, provider
errors and model errors are reported explicitly. Missing metrics display as unavailable.

`POST /api/agents/research/run/stream` accepts the same body and stages the same work
as server-sent events, so the page can render as each stage resolves. It answers the
same JSON errors with the same status codes (400 bad ticker, 403 no consent, 404 no
financials, 502 provider or signing failure) before the stream opens. Once the company
snapshot is available the stream emits these named events, each `data` a JSON object:

- `fundamentals`: `{ symbol, company }`, sent first and never waited on by later stages.
- `signals`: `{ symbol, judgments, marketSignals, model, generatedAt, expiresAt, reportToken }`,
  the six typed judgments with rubric reasoning, the earnings and insider snapshot, and an
  HMAC-signed report token.
- `reasons`: `{ reasons, judgments, reportToken }`, the written reasons merged into the
  judgments and a re-signed token for that enriched report.
- `followUps`: `{ questions }`, up to three plain-text questions grounded in the snapshot,
  the judgments and their missing evidence. Empty when the call fails.
- `done`: `{ ok: true }`, the stream's normal end.

A failure after `fundamentals` arrives is reported as an `error` event with
`{ message }`, because the response status is already 200. The reasons and follow-up
calls run in parallel. Each recovers on its own — reasons fall back to the rubric and
follow-ups to an empty list — so a slow or dead chat model never removes the
fundamentals or signals already sent. Neither call can change a signal or add a number.

Up to three follow-up chips appear under the fundamentals card when `followUps` arrives;
the section is absent when the list is empty. A click selects the lens the owner already
chose, else the first judged lens with a view, else the first judgment, opens that lens
conversation and fills its question field without sending, so the owner can edit the
question first. That conversation is the same chat built from the `reportToken` — the
click makes no new request and reuses the signed report.

The report includes provider and fetch time, price currency, financial statement currency,
typed judgments and model identity. It also carries a signals snapshot: the next earnings
date with an EPS estimate when the public calendar has one, and recent SEC Form 4 insider
buys or sells with the insider's role, dollar value and a filing link. Without a feed the
snapshot says `unavailable` with the reason; it never reads as "no insider activity".
Price and free cash flow can use different currencies.

## Signals sources

The signals seam reads free primary sources only. Insider flow comes from the SEC EDGAR
submissions API and the Form 4 ownership XML; the next earnings date comes from a public
Yahoo calendar when available. The adapter sends a compliant `User-Agent` (override with
`LAVEGA_SEC_USER_AGENT`), caches each symbol for 24 hours and coalesces concurrent requests
for the same symbol. All signals fetches require the tenant's market-data consent. A
missing, rate-limited or unconsented feed returns `status: "unavailable"` with a reason;
it never fails the portfolio or research response.
Percent metrics are stored as fractions and displayed as percentages. These are fetched
company facts, not a live quote feed.

## Deterministic fair value

The snapshot carries a three-method fair-value summary. One pure function computes it from
the reported fundamentals and the caller-supplied peer medians. It runs no model and makes
no network call, so the same inputs always give the same numbers.

- **DCF**: projects free cash flow for five years, discounts at a CAPM-anchored WACC, adds
  a terminal value at 2.5% growth, then converts enterprise value to equity value and
  per-share intrinsic value. It reports the margin of safety against the current price.
- **Peer multiples**: shows the company Forward P/E, EV/EBITDA and FCF yield next to the
  peer medians, plus the implied price for each matched multiple. When no peer medians are
  supplied the method reports `unavailable` with that reason; it never invents a peer number.
- **Analyst consensus**: shows the low, mean and high target, the analyst count and the
  implied upside from the current price.

Honest numbers:

- A currency mismatch between price and statements, or a non-positive free cash flow, marks
  the DCF unavailable with an explicit reason.
- The assumptions behind each method stay visible in the UI: projection years, growth rate
  and its source, WACC, terminal growth, and the peer source.
- The same deterministic summary is injected into `renderFundamentalsBrief`, so all six
  investor lenses and every persona conversation read the same numbers.

Signal is bullish, bearish, neutral or no view. Bullish probability is the model's
probability assigned to the bullish classification, not the probability a share price
will rise. Signal confidence is the probability assigned to the selected classification.
Conviction measures evidence certainty separately. System One does not generate written
reasoning, so after it decides the signals, one structured call to the chat model writes
a reason of at most two sentences for each lens. The call receives the fundamentals
brief, each lens profile and its fixed signal. It cites figures from the snapshot and
names missing evidence for no view. It cannot change a signal. When the call fails or
skips a lens, that lens shows the generic rubric for its signal. Profile chat gives a
fuller explanation from the facts.

Selecting a lens opens its streaming conversation beside the same metrics. Each lens has
its own conversation for the report. A new research run starts new conversations.
`POST /api/agents/research/conversation` accepts `{ agentId, reportToken, messages }`.
The server verifies an HMAC-signed report bound to the signed-in tenant and expiring after
one hour, then uses the exact report facts. It does not fetch company data again or read
unrelated holdings. `LAVEGA_ENCRYPTION_KEY` signs deployed reports; local single-tenant
development can use a process-local secret. No database migration is needed.

## Research Skill presets

Four curated presets sit above the conversation as one-click buttons: **Thesis Stress-Test**,
**Earnings Prep**, **Valuation Check** and **Portfolio Concentration & Risk Audit**. A click
sends the preset's prompt into the conversation; it is not a saved prompt the owner edits
first. Code: `apps/investing-web/src/lib/researchPresets.ts` (data and prompt builder) and
`apps/investing-web/src/components/ResearchSkillPresets.tsx` (the strip).

- Each preset binds an id, a label, a short description, a recommended persona, the tools
  that ground its answer (`requiredTools`) and `buildPrompt(context)`.
- The prompt names the LaVega terms from `docs/CONTEXT.md` (Thesis, Observation, Position
  detail, Closed position) and requires `"Unavailable"` with a reason for any figure the
  conversation does not carry. It never asks the model to estimate one.
- Persona: a lens the owner picked by hand wins; otherwise the preset's recommended persona
  runs it. `resolvePresetPersona` in the same module owns that rule.
- This workspace reads one signed company report and has no position tools, so the presets
  say so. The overlap, sector drift and drawdown steps of the concentration audit report
  `"Unavailable"` here and run fully in the portfolio agent chat.
- The strip is disabled while a run is streaming or the report has expired, and says why.
  No new palette, tool, persona or migration.

The existing chat model settings and persona philosophies apply. The personas are
educational approximations, not statements by the real investors. Refresh research when
the report expires or newer facts are needed.

Verification drive: [.claude feature map](../../.claude/skills/verify-investing/features/stock-research.md).
