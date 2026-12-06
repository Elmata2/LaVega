# LaVega — Project Context

_The context file for AI-assisted work on LaVega. Read this first._

## What LaVega is

A **local-first, privacy-first personal finance agent** — a "financial company brain." It consolidates all bank accounts across a multi-BV owner's entities into one read-only overview, adds planning/forecasting, and (over time) an agent layer that integrates with everything.

**Owners:** Alexander (`alexander.steunenberg@gmail.com`) + cofounder. Alexander owns the **personal** proposition; the cofounder owns the **investing** proposition; they share the aggregation core.

**Origin:** a clean-room restart of a discontinued product (FinnTell). See "Hard constraints" — no code/assets from that carry over.

## Vision

- **Now:** aggregation dashboard for own use (personal), plus the investing proposition.
- **Later:** a financial company brain — integrate with everything; deterministic cashflow planning; eventually a possible commercial/hosted path (up to acquisition, e.g. Stripe). Build for ourselves first; commercialize only once it works on our own data.

## Hard constraints (non-negotiable)

1. **No FinnTell reuse.** No code, export, domain, or asset from the old FinnTell / House-of-Founders environment. New name, new repo, new everything. Only the _ideas, market knowledge, and interview insights_ are ours to keep. (The Kasoverzicht restart app is clean-room and _is_ a valid basis — its logic may be re-implemented here.)
2. **Privacy / local-first by default.** No cloud, account, or tracking by default. Bank data stays on the machine except to the aggregator API itself, with one opt-in exception: for a user who turns on the Instinct agent (off by default), the server reads the last 90 days of transactions and balances in memory for one run and discards them. It stores no raw transaction, balance or IBAN. See `docs/adr/0014-server-reads-transactions-at-night.md`. **Secrets (private keys, tokens, bank data) NEVER in the repo** — verify `.gitignore` before the first commit.
3. **Read-only bank access, no payment initiation (PIS).** Keeps us in the lightest PSD2 class — no own license required. Do not add PIS.

## Architecture — deployment-agnostic, adapter-based

The domain logic is pure and portable. **Storage** and **bank access** sit behind interfaces, so LaVega runs fully local now and flips to hosted later with no rewrite.

```
lavega/
├── packages/
│   ├── core/          # pure domain logic, no I/O, fully tested
│   │   ├── model/     # account & tx types + the tx.id dedup hash
│   │   ├── parsers/   # MT940 / CAMT.053 / CSV bank profiles
│   │   ├── ingest/    # normalize → dedup → consolidate per entity
│   │   ├── personal/  # Alexander's domain module
│   │   └── investing/ # cofounder's domain module
│   └── adapters/
│       ├── storage/   # StorageAdapter → Local (IndexedDB) now · Postgres later
│       ├── banking/   # BankAccess → FileImport · EnableBanking · finAPI
│       └── brokers/   # BrokerAccess/FileImport → DeGiro · IBKR · Trading 212
├── apps/
│   ├── web/           # Vite + React dashboard (personal); `/` landing, `/app/<view>` vault
│   ├── server/        # Hono API: local sync now → hosted backend later (same code)
│   ├── investing-web/    # investing dashboard
│   └── investing-server/ # investing API
├── docs/CONTEXT.md    # this file
└── LICENSE (AGPL-3.0), README
```

### Datamodel (preserved from the Kasoverzicht clean-room app — do not change without a migration)

```ts
account = { key, iban, name, bank, entity, currency, balance };
tx = {
  id,
  accountKey,
  date /* ISO YYYY-MM-DD */,
  amount /* negative = outflow */,
  currency,
  counterparty,
  description,
  category,
  manual,
};
```

`tx.id = hash(accountKey|date|amount|counterparty|description + '#' + n)` where `n` counts occurrences within one import. This dedupes overlapping exports while keeping genuinely identical same-day transactions. **Preserving this hash means the existing Kasoverzicht back-up JSON imports cleanly.**

> **Known limitation — import one format per account.** Dedup keys on `accountKey` + `counterparty`/`description`, which differ between a bank's CSV and its MT940 export (e.g. ABN keys the CSV by BBAN `0123456789` but MT940 by IBAN `NL91ABNA0417164300`, and the two formats extract counterparty/description differently). So importing the _same account_ via **both** CSV and MT940 double-counts its transactions and splits it into two accounts. Import each account in a single format. True cross-format dedup would need IBAN/BBAN key canonicalisation + shared counterparty/description extraction — a later normalisation pass, out of scope for the current importer.

### Adapter contracts (the seams that make it deployment-agnostic)

- `StorageAdapter` — CRUD for accounts / txs / rules / maps. Impl now: IndexedDB. Later: Postgres. Core never imports a concrete storage.
- `BankAccessAdapter` — returns `{ accounts, txs, source, problems }` (exactly what `ingest()` expects). Per-account failures go in `problems` so one broken link doesn't block the rest. Impls: `FileImport` (MT940/CAMT/CSV, always offline), `EnableBanking`, `finAPI`.
- `ingest()` is the **single** entry path for all data, file or API.

## Stack

- bun workspaces + workspace deps (`@lavega/*`), resolved via `moduleResolution: bundler`; no TypeScript project references
- **UI:** Vite + React (`apps/web`)
- **Server:** Hono (`apps/server`) — portable across Node/edge/cheap hosting
- **TypeScript logic:** Effect 4 (`effect@4.0.1`) for all new code — typed errors, `Schema`, `Layer`/`Context.Service`, structured concurrency. Existing code is ported when touched, not in bulk. Effect source is vendored read-only at `repos/effect`; read `repos/effect/LLMS.md` first. See [ADR 0008](adr/0008-effect-as-typescript-standard.md).
- **Storage:** IndexedDB adapter now → Postgres adapter later
- **Tests:** Vitest
- **Lint / format:** oxlint + oxfmt at repo root (Turborepo root tasks `//#lint`, `//#format`). No ESLint/Prettier. Config: `.oxlintrc.json`, `.oxfmtrc.json`. Scripts: `bun run lint`, `bun run lint:fix`, `bun run format`, `bun run format:fix`, `bun run quality`.
- **License:** AGPL-3.0 (open, but blocks a competitor hosting a SaaS off the code)

## Bank access

- **Enable Banking** first, against the **sandbox** we have access to. JWT RS256 (`node:crypto`), routes for aspsps/auth/callback/sync/forget, pagination via `continuation_key`, prefer `CLBD` balance. Re-implement cleanly in TS from the Kasoverzicht `server.mjs` logic (clean-room, permitted).
- **finAPI** second (client-credentials → user token; webform response varies by version).
- **File import** always available offline: MT940/.STA, CAMT.053, CSV with per-bank profiles (ING, Rabobank, ABN tab-no-header, Knab, Revolut, Amex, Trading 212). Amex expenses may be positive → "invert amounts" option. Trading 212's **CSV export** = cashflows plus (unverified) card rows ("Card debit" etc.), not securities trades — its **API** does expose trades, see `docs/investing/CONNECTORS.md`.

## Broker access (investing)

Specified in **`docs/investing/CONNECTORS.md`** — `BrokerAccessAdapter` contract, per-broker auth/sync/risk for DeGiro, Interactive Brokers and Trading 212, and the credential-persistence rules. DeGiro is import-only: it uses the `FileImport` seam (manual CSV exports, no `sync()`), so it has no credentials and no scheduled sync. Read it before touching `packages/adapters/src/brokers/`. A browser-extension export helper is decided no ([ADR 0015](adr/0015-no-degiro-export-helper-in-the-extension.md)): `apps/extension` sends nothing out, and manual import costs two files a month.

## Portfolio agents (investing)

Single-company research lives at `/investing/agents/research`. See
[`investing/STOCK-RESEARCH.md`](investing/STOCK-RESEARCH.md) for shared facts, six
typed System One judgments, signed report reuse and profile chat.

Specified in **`docs/investing/PORTFOLIO-AGENTS.md`**. Investor personas based on `virattt/ai-hedge-fund`, used two ways. The **Analyse** card runs all six personas once over a portfolio snapshot and returns a typed judgment each. The **chat** is one persona per conversation, a tool-using agent that streams its answer and never runs the six-persona judgment. Read it before touching `apps/investing-server/src/portfolioAgent.ts`, `portfolioChat.ts` or `/api/agents/portfolio`.

## Investing stack

Specified in **`docs/investing/STACK.md`** — the investing side's own stack, diverging deliberately from the personal side's in several places: `apps/investing-web` runs shadcn-style Tailwind components rather than hand-written CSS; the hosted tier runs on Vercel with Neon, while self-hosting runs as a local Bun/Node process; local/self-hosted price data defaults to Yahoo Finance, an unofficial API used against its Terms of Service (see [ADR 0001](adr/0001-yahoo-finance-default-price-source.md)). Read it before touching `packages/core/investing/`, `apps/investing-web`, or `apps/investing-server`.

### Investing glossary

- **Position detail** — the view for one instrument, including current or historical holding state, price history, activity, and return facts.
- **Activity** — dated broker events for one instrument: trades and dividends. Several events can share one date without an invented order when timestamps are unavailable.
- **Quantity history** — dated changes in held units, used to explain partial buys and sells. It is an expandable detail, not a separate position.
- **Closed position** — an instrument with zero current quantity but retained trade or dividend history. It remains addressable through its detail route.
- **Thread** — one saved conversation between the user and one portfolio agent. The user can list past threads, reopen them, and delete them. Deleting a thread also deletes the observations taken from it, but never a thesis, a goal, a position, or broker data.
- **Thesis** — the user's reason for owning one instrument: why they own it, their view of what it is worth, the entry reasoning, and what would prove them wrong. The intended identity is one instrument shared by all brokers and agents. Current storage keys theses by normalized broker symbol, so different broker symbols for the same security can create separate theses; see ADR 0007 for the cross-broker identity follow-up. The user confirms it, can edit it, and cannot delete it on its own.
- **Dormant thesis** — the thesis of a closed position. Agents do not use it. When the user buys the instrument again, the agent shows it, explicitly labelled as from a previous holding, and asks whether it is still true.
- **Goal** — a target outcome the user states in conversation. It is about the whole portfolio (for example €500 per month in dividends) or about one instrument (for example trim above 15% weight). A view of what a stock is worth is part of the thesis, not a goal.
- **Observation** — something an agent noted from a thread, so it can later say "last month you said...". It belongs to its thread.
- **Risk tolerance** — a user profile setting with three levels: Conservative, Balanced, Aggressive. Every agent reads it before it answers. If it is not set, the agent asks once in conversation and saves the answer.
- **Portfolio letter** — one stored letter from Charlie Munger about the whole portfolio: a verdict and at most three observations, each citing the owner's own figures. The broker-sync cron writes it when the broker snapshot changes, and the owner can ask for one with `Write letter now` on the card (see ADR 0016). The card shows the latest one; it never generates one on page load.
- **Erase all data** — the account-level delete. It removes every thread, thesis, goal, observation, portfolio letter, and profile setting. It is separate from deleting one thread.

## Instinct agent glossary

- **Instinct agent / daily message** — the opt-in agent (`docs/adr/0014-server-reads-transactions-at-night.md`). A daily Vercel cron (07:00 UTC, so 08:00 Amsterdam in winter, 09:00 in summer) sends every opted-in user at most one short money message a day, by feed, web push, email or a WhatsApp template. The server reads the bank into memory for that run only. On WhatsApp the user can also ask read-only questions. It cannot cancel anything; cancelling is phase 3 and waits for a lawyer.

### Personal app glossary

- **Clear personal data** — the reset on Back-up > More options. Removes the server copy of the vault, bank links, the forwarding address and the net-worth totals (`DELETE /api/account/personal-data`, confirm `RESET-PERSONAL`), then the vault database of this browser and the personal browser keys, then reloads at `/app`. Keeps the login, the vault key, the AI spend ledger and everything in Investing. Other browsers keep their own copy until cleared there. Not the same as **Erase all data** (GDPR, `DELETE /api/account/data`), which removes the login too.
- **Home** — the first page of the personal app (view id `overview`, route `/app`). Four fixed blocks: the chart slot (Totale positie or Cashflow), Statistieken, Je kaarten, Travel; then the add area.
- **Widget** — an optional Home card the user switches on (Aandacht, Recente transacties, Betaalagenda, BTW, Facturen, Top uitgaven, Positie per bedrijf). None is on by default. The choice is per browser; "Standaard herstellen" clears it.
- **Add area** — the dashed boxes at the bottom of Home, one per widget that is off (at most four). A click switches the widget on. There is no picker; the boxes and hide buttons are the only widget control.
- **Assistant panel** — the right-hand column of the app frame, on every view at >= 1024px (a sheet from the bottom bar below that). It runs in the browser, reads the vault before every turn. Without the opt-in it makes no network call: when chat is available (account plus AI service) every question except a remembered preference first shows the consent card, and "Niet nu" falls back to the local balance/spending answer (or a short line). A visible "Slim antwoorden aanzetten" button reopens the card. After the one-time opt-in (per account, per browser) every question is answered by Mistral through a stateless proxy, with the tools running here in the browser. Without chat (device vault, no AI service) only the local skills answer.
- **Pop-up** — a modal dialog on Home that asks the user to answer the intake questions or to connect banks. At most one per browser session; a dismissal hides it for 7 days.
- **File-fed card** — a card no bank link reaches (American Express, the Trading 212 card; `FILE_ROUTE_BRANDS` in core) that gets its transactions from an uploaded export. Added through ONE dialog, "Kaart toevoegen via bestand" (`components/import/CardFileDialog.tsx`): choose the card, see the steps, choose files, **preview** (format, period, new vs. already-there rows, unrecognised rows; nothing written), then "Toevoegen". Reachable from each not-connected card (Rekeningen, Home cards block), the wizard's last step, Profiel > Importeren and the Home connect pop-up. The resulting account carries `source: "file"` (shown as "via bestand") and `statedCardId` (the stated card it stands in for; this clears the "not connected" card, credit and debit). Account keys: Amex = `AMEX-<last 5 digits of the Account # column>`, else the picked card (`FILE-<card id>`), else the filename; Trading 212 = ONE account, key `TRADING212-CARD` (`T212_ACCOUNT_KEY`), name "Trading 212": the card spends the cash balance, so card, deposit, withdrawal, interest and dividend rows share it, whatever the file is called; a file for the stated 212 Card ties it (`statedCardId`) even when it holds cash rows only. Accounts from earlier imports (the filename-keyed cash account; a stamped `TRADING212-CARD` card account) are folded into it on the next Trading 212 import, in the same confirmed commit (`foldTrading212` in `parsers/cardFile.ts`, which reuses `mergeAccounts`, the "samenvoegen" merge; ids are re-derived, a row held under both keys stays once, transfer pairs and valuations follow). Only accounts the card-file path made are folded: bank exactly Trading 212, `source: "file"` or a `statedCardId` (a bare `linkedAt` is not enough), no live link (`balanceFetchedAt`), no hand-typed rows, no investing/savings type, and the same entity, currency and type as the surviving account (different entities with no survivor yet: nothing folds, the preview warns). Records that point at the folded rows (transfer pairs, valuations, bill matches/rejections/series, import sessions, documents) are rewritten BEFORE the old rows and account are deleted, so a failed import is finished by importing the file again (`writeFoldReferences`, `foldRefs.ts`). Balance: the surviving account's own balance wins (never added up); a balance only the folded account had moves over with its date. The preview says "Komt in: Trading 212" and, when a fold will happen, "Je twee Trading 212-rekeningen worden samengevoegd tot één." A later real bank link for the same brand is not merged automatically (duplicates are merged by hand in Rekeningen). Issuer steps live in `apps/web/src/copy/importGuides.ts`, all marked `verified: false`; the Trading 212 action list (`T212_*` in `parsers/bankCsv.ts`) is unverified against a real export. Both stay unverified until the owner supplies real exports.

## Conventions

- Dutch in the UI, English in code identifiers.
- Amounts always negative for outflow, regardless of source.
- Dates always `YYYY-MM-DD`. Account key = IBAN if available, else filename-derived (Amex, T212).

## Testing discipline

Port Kasoverzicht's parser suite into Vitest: synthetic export fixtures per bank + MT940, asserting DBIT/CRDT sign, value-date fallback, merged remittance info, CLBD balance, pagination. Run after any parser/mapping change; add a fixture _before_ a new bank profile.

**One contract, one test owner (2026-10 audit).** Core owns domain rules; `adapters` owns parsers, providers and storage; servers own routes, tenancy, consent and security; the UI owns only interaction and presentation invariants. A layer must not replay a lower layer's contract: `apps/*` does not re-test `packages/core`, and an in-memory store does not re-test a contract its file/Neon sibling already guards. Tests that grep source strings, restate declared constants/flags, assert a mock's own behaviour, or exist only to keep a test-only export alive are removed, not maintained. Judge a test by its assertions, not its name.

## Roadmap

1. **Feature #1 (this build):** aggregation dashboard — port the engine + five views, IndexedDB storage, file-import + Enable Banking (sandbox).
2. **Deterministic cashflow forecast (30/60/90 days)** on recurring items — validate on own history, **no ML**. _This is the wedge: interviews said the real need is planning, not overview, and Excel is the competitor — "prove you forecast more accurately than I do."_
3. Personal module (Alexander) + Investing module (cofounder) build-out.
4. Later: hosted deployment (flip the adapters), multi-user, broad integrations, AI payments.

### Sure reuse (2026-11)

[Sure](https://github.com/we-promise/sure) (community fork of Maybe Finance, AGPL-3.0) is a
**design and algorithm source, not a runtime dependency** ([ADR 0010](adr/0010-sure-as-port-source-not-runtime.md)).
Selected workflows are reimplemented in TypeScript/Effect: first-class transfers, bills with
occurrences and payment matching, budget carry, balance/report materialization, an encrypted
statement vault, import/export interop, and one agent tool registry exposed as MCP. This
upgrades roadmap item 2: the forecast stops detecting commitments and starts managing them.
Owner decisions 2026-11-10: the personal side ships now; the ADR 0009 boundary stays; budgets
use envelope carry-over; investing work goes deep (basis, realised/income, tax treatment), not
wide; phase issues are filed in `Elmata2/lavega`. Read the provenance ledger and teardown before
touching those areas: [`docs/provenance/sure.md`](provenance/sure.md) and
[`docs/research/2026-11-10-sure-teardown.md`](research/2026-11-10-sure-teardown.md).

**Program closed 2026-11-11 (#302).** Every workstream shipped; the closeout artifacts are the
contract for anyone touching this area later:

- **Portable export** — `packages/core/src/interop/export.ts` (versioned ZIP + manifest +
  NDJSON/CSV, readback-verified) and the "Draagbare export" action on Backup. The encrypted
  `.lavega` bundle stays the restore artifact; the export is the readable one. No importer and
  no cross-format dedupe promise ([ADR 0013](adr/0013-program-closeout-boundaries.md)).
- **Attribution gate** — `bun run check:attribution` proves every ported module has a Sure
  header, an Appendix A row and `NOTICE` coverage, in both directions.
- **Metrics** — [`docs/metrics/2026-11-11-sure-program-metrics.md`](metrics/2026-11-11-sure-program-metrics.md)
  records before/after aggregates on synthetic fixtures and names the eight live-vault metrics
  as owner-pending (#303, owner-blocked). Do not estimate them.
- **Boundaries** — [ADR 0013](adr/0013-program-closeout-boundaries.md): personal plaintext
  stays browser-only (ADR 0009/0012), family sharing waits for a key-ownership ADR, budget stays
  envelope + signed carry, Sure stays a port source with no runtime deployment.

## Don't do

- No FinnTell code/asset reuse. No PIS. No secrets in the repo.
- Don't let `core/` import I/O or a concrete adapter — keep the seams clean.
- Don't change `tx.id` without a migration.
- Don't drop the local-first default without a deliberate, recorded decision.
- Investing local tier must never require a LaVega account, a LaVega-run service, or any key of ours — self-hoster brings their own broker credentials and their own LLM/market-data keys, full stop. Hosted paid tier is additive only (issue #27).
- Don't add features, abstractions, or error handling for cases that can't happen — build the simplest thing that serves the current feature.

## Card faces

One card face (`apps/web/src/components/ui/CardFace.tsx`) is drawn on Home (`KaartenBlock`, size lg) and in the Optimalisatie comparison columns (`CardArt`, size sm). Colour order (`resolveFace.ts`): known product (`productColours.ts`, hand-written colour approximations of real cards, no artwork, contrast tested) -> colour ramp of the bundled bank logo -> flat token face (Home) or hash finish (comparison). Logos stay bundled, never fetched; the logo sits in its white chip. The face is decoration (`aria-hidden` on `CardArt`); names and numbers stay text.

The Optimalisatie comparison "Jouw beste opstelling" has one column per connected credit card, payment account and savings account (`comparisonRole` in `bestSetupModel.ts`, decided on `accountTypeKind`), whatever the balance or measured spend. Investment/broker accounts, loans, property, vehicles and other assets or debts are not in it. A credit card the plan advice has no tile for (unidentified, or not matched by catalogue id) gets a held column with unknown facts as flags and the "Kaart onbekend" identify flag; an advice tile is matched to its account by catalogue id, so no card shows twice. These placeholder columns are never part of the recommendation, the best-held baseline or the gain.

One spend basis for card advice (C1, Dec 2026). The plan's card advice (`computeCardAdvice`) and the cashback offer in "Jouw beste opstelling" price cards on the same figure: `cardSpendBasis(advice)` in `plan/cardAdvice.ts`, `kind` `measured` (card-payable spend of `months` full months, rent, tax, insurance, loans and own transfers left out), `stated` (intake answers, only under three full months, an upper bound) or `none`. The plan screen ("Jouw plan") prints which one: `plan-card-basis-measured` ("Gemeten over N volle maanden") or `plan-card-basis-stated`. Optimalisatie prints no basis line in its compact card verdict (tests pin that); there only the offer column carries the measured line as its marker, and the offer shows only on measured spend. A card answer there on stated spend has no basis label (known gap). The offer is priced only on `measured` spend (`tipSpendBaseCents`: the plan's annual figure minus what sits on credit-card accounts, because the base is multiplied by a debit rate); `stated` or `none` gives no offer and no euro gain. The offer shows only where the plan has no card answer of its own (no advice, `unknown-baseline`, `no-options`): after a switch, keep, points break-even or no-card-worth-it the tip repeats the plan. A catalogue rate with `conditions` (`SpendOffer.conditional`, read from the structured field, no text filter) reads "Tot X% cashback met ...", its net is "at most" with the condition in the flag beside the figure. Late-linked accounts (C1b, Dec 2026). `spendHistory` takes an opt-in `lateAccounts` (only the card advice sets it; the spending, budget and held-cards table keep the every-account rule). Required accounts are the live ones (data to the end of the previous month) that already had data at the window start: the largest set whose newest unbroken run reaches three months. Every other non-savings account with transactions (linked late, stopped, stale) is `leftOut`: its rows inside the window are still summed, its missing months are unknown, so the figure is a lower bound. `cardSpendBasis` then returns `leftOut` > 0, the card section says "Ten minste gemeten over N volle maanden" plus "n rekening(en) niet in dit bedrag" (a count, no names), and the cashback offer gives no euro gain on it. If no set reaches three months, or the oldest account is itself stale (a stale main account must not hand the figure to a small live one), the old every-account rule applies unchanged and the stated basis is used as before. "Stale" for the oldest account means its data (last transaction or `balanceDate`) ends more than 14 days before `asOf` and before the end of the previous month (`UNSYNCED_GRACE_DAYS` in `spending.ts`): an oldest account a few days short is "not yet synced", stays required, and the run ends at the last month it fully covers (a main account ending 25 Nov at `asOf` 6 Dec gives Jan to Oct, "Ten minste gemeten over 10 volle maanden"; the count is of measured months, the line does not name the missing newest month). The grace applies to the oldest account only: any other stale account stays left out as before, and the same data late in the month (`asOf` 28 Dec) is stopped, not unsynced. `staleAccounts` is unchanged, so "Je uitgaven" and "Je maand" still flag that account as stale while the card block is measured. The data model has no reliable account start date (`linkedAt` is optional and means link day, `openingDate` is manual only), so "too new" and "no data held" cannot be told apart; that is why the label is mandatory. A lower bound is not a safe verdict: lower spend makes cashback and points cards look worse, fee-heavy cards look worse to switch to, and a held fee-heavy or capped card look worse to keep, so the gain of switching can be overstated and the verdict can flip either way (a synthetic sweep of every catalogue credit card as the held card over 6 spend levels flipped 5 of 258 pairs and overstated the switch gain in 23). The unprompted daily message (`cardOfferOf`) and the Optimalisatie tip therefore give no euro offer when an account is left out; the plan page and the Optimalisatie verdict show the lower-bound label. The figure is also scaled by 12/months, so a one-off purchase on a left-out account is annualised. Remaining differences, left as they are: `computeRoom` looks six months back, keeps at most three months and is vetoed by any short account (Je maand and the "Uit je antwoorden" measured column still say "te weinig historie"; while the card advice has an account left out, that column says "Niet over al je rekeningen te meten" instead); `computeCashflow` counts months from the union of all dates (11 months for the same user); the spending section ("Je uitgaven") keeps the every-account rule and still prints its fewer-than-N-full-months text for that user, so the page can still say 11 months in the card and freelance sections and "too little history" in the spending section; the held-cards table and its fee-share note (`cards.ts`, held accounts only) still use the every-account rule over the held cards, so a held late card can still be priced on the stated basis there while the advice above it is measured.

Own cards abroad (D, Dec 2026). "Kaarten en punten" prints one line when the user holds two or more cards (debit cards included) with different known foreign-currency surcharges: the held card with the lowest surcharge against the main card (`cardInUseKey`), `figures.heldForeign` from `heldForeignAdvice` in `plan/heldForeign.ts`, beside `advice` and not in it (`cardOfferOf` reads only `figures.advice`, so the daily message does not send it). Shown only when the main card is not already the cheapest. The surcharges are the criteria-table facts (catalogue row by `catalogueIdOf`); a card with an unknown surcharge is not ranked, only counted behind a flag. A euro figure ("had the measured foreign spend gone on that card") appears only on `measured` spend (3+ full months, no foreign line left out), priced per held account on that account's own foreign spend over the same months, and only when the cheapest card, the main card and every card that carried foreign spend have a known, unconditional surcharge. A stated foreign share gives rates only (a bucket on an upper bound is not a measure). Conditional means: the card's rate needs a plan the held-packages set does not show (`ratePlanOf` + `feeNeedsOtherProduct`, bunq credit card), or the catalogue conditions text trips the travel block's `fxCaveat` (carried as `HeldCardInput.fxCaveat`). Known limits: `fxCaveat` is a text filter with false positives (N26 reads "limited" from an ATM clause) and false negatives (no weekend term; 212 Card "supported countries only" and Trade Republic's DCC warning pass as unconditional); a structured catalogue field is the real fix and is a catalogue change. Foreign spend is any non-EUR line, so spend from a foreign-currency pocket that never paid a surcharge counts, and foreign payments made in EUR are invisible. Debit cards can be refused where a credit card works (hire cars, deposits); the line does not say so. Valuta and the travel block read learned facts (corrections outrank the catalogue), the plan reads the catalogue: where a learned fact differs from a known catalogue figure for any held card (`HeldCardInput.fxFactDiffers`) the line is not shown, so the screens cannot name different cards. A fact on a card whose catalogue figure is unknown contradicts nothing: that card is only counted and the line stays (`HeldForeign.statedCount`, flag "met opgeslagen opslag", apart from `unknownCount`, flag "zonder bekende opslag", so the screen never calls a stated figure unknown), unless the fact (`HeldCardInput.fxFactPct`) is below the cheapest known rate, since "cheapest" would then be wrong. A fact that is higher than another card's rate is still not shown anywhere in this line. The main card (`cardInUseKey`) comes from the held cards' every-account history. When a held card linked late makes that run empty (`cardInUseKey` null, which nothing else reads differently), the line names the main card among the held cards with enough measured months: the held-card history in late-account mode must give at least `CARD_ADVICE_MIN_MONTHS` months, the main card is the held card not in `leftOut` with the largest own spend over those months (spend above 0, lower key wins a tie), used only as `mainKey` for `heldForeignAdvice`. `HeldForeign.mainAmongMeasured` is then true, there is never a euro saving (`heldForeignAdvice` ignores `measured` when `amongMeasured` is set; rates only), the fallback applies only when a card is actually left out, and the line adds "Je hoofdkaart is gekozen onder de kaarten met genoeg historie; een kaart die je kort hebt, telt hier nog niet mee." A left-out card is never named main, so a card that just took over the spend is not the main card here until it has the months; if no card with enough history has spend, there is no line. Where the normal rule names a main card nothing changes (`mainAmongMeasured` false). The criteria table shows catalogue values only: a card can read "onbekend" there while the "Jouw kaarten" block shows a figure, because the table reads the catalogue row the account matcher picks (`catalogueIdOf`) and the block reads the catalogue row of the stated card id; when those are two different catalogue rows for one product, only one has the figure (a data fix, not a matcher fix). With no facts the travel block shows the held cards as unknown and may name a card the user does not hold; that is a difference in source, not a contradiction (pinned in `heldCards.test.ts`). Stated debit cards are not held rows, so a user with only stated debit cards sees no line.

Own-cards table (C2, Dec 2026). The table under "Jouw kaarten" in the plan's cards section reads a held card's fee as a cost the person pays: `heldCostOfProduct` in `plan/cards.ts` ignores `pricedOnItsOwn`, which only guards a card the person would have to OPEN (`holdingCostOfProduct` is unchanged for Optimalisatie and the switch advice). So the table, the stated block and the comparison show one fee for a card such as the ING creditcard (EUR 2 a month "bovenop" a package). The table shows the catalogue fee; a fee with a condition (min-spend, package) is still the base fee there, while the comparison applies the condition (known difference). A stated credit card's cashback comes from `statedCashback` in `heldCards.ts`: covered catalogue figure is measured, else the same `mayAssumeNoCashback` gate as the comparison gives an assumed 0%; the person's assumption switch still turns the assumed zero off for the table (the comparison ignores the switch), and `statedHeldCard` called without a cashback (Optimalisatie) still gives unknown. The collapsed header shows the yearly fee of the held cards with a known fee (`heldFeeYearCents`) and `heldFeeNotCounted` cards left out; it is a dash when no held fee is known. The gap lines are one line (`noNetLine`), the break-even lines without an amount are left out, and `CalcList` prints each calculation sentence once.
