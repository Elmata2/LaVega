# ADR 0017 — SnapTrade is deferred, not adopted as a broker adapter

## Status

Proposed 2026-12-03 (research verdict for
[#398](https://github.com/Elmata2/lavega/issues/398)). Verdict: **Defer** — neither
**Adopt (opt-in)** nor **Reject**. No code, no migration, and no change to
`BrokerAccessAdapter` follows from it. The owner turns it into an Accepted record by agreeing to
the verdict below.

Evidence was read live on 2026-12-03 from `docs.snaptrade.com`, `snaptrade.com` and the SnapTrade
OpenAPI-derived reference pages. No production SnapTrade key exists in this repo, so every claim
below is documentation evidence, not a measured payload. That gap is part of the verdict.

## Context

Barebone.ai aggregates 20+ brokerages with SnapTrade (plus a Public.com partnership)
([#398](https://github.com/Elmata2/lavega/issues/398)). LaVega instead hand-rolls three connectors
behind one seam: IBKR Flex, Trading 212 API, DeGiro CSV import
(`docs/investing/CONNECTORS.md`). Each new broker costs a full adapter, so a third-party aggregator
is worth pricing — if it does not cost hard constraint 2 in `docs/CONTEXT.md`, privacy / local-first
by default.

Five questions decide it: privacy fit, read-only enforcement, cash-history fidelity, EU coverage,
and pricing/key management for self-hosters.

### 1. Privacy and local-first: SnapTrade is a data processor, not a pipe

- The brokerage connection is made inside SnapTrade's **Connection Portal**, which SnapTrade hosts.
  The portal is where the user authenticates the brokerage, and portal-link authentication is the
  SnapTrade user or access token, not anything LaVega verifies
  (<https://docs.snaptrade.com/docs/implement-connection-portal>).
- For credential brokers SnapTrade logs in **as the user**. DeGiro's own SnapTrade page lists
  "Brokerage authentication: Login Credentials"
  (<https://snaptrade.com/brokerage-integrations/degiro-api>). That is the same access pattern
  [#7](https://github.com/Elmata2/lavega/issues/7) and
  [#19](https://github.com/Elmata2/lavega/issues/19) refused, only executed by a third party.
- SnapTrade keeps the data: activities are "cached and refreshed once a day", balances and holdings
  are served from SnapTrade's cache on Daily plans, and the privacy policy retains personal
  information for the length of the customer relationship
  (<https://docs.snaptrade.com/docs/syncing>, <https://snaptrade.com/privacy-policy>). Holdings and
  trades therefore exist on SnapTrade's servers as well as in the encrypted local snapshot.
- A self-hoster can keep the _keys_ local — "keep API credentials on a trusted backend or, for your
  own Personal tools, in secure local storage" (<https://docs.snaptrade.com/docs/personal-api-key>)
  — but not the _data path_. The broker data still leaves the machine and is processed by SnapTrade,
  a Passiv Inc. service. That is a larger step than IBKR Flex or Trading 212, where the only third
  party is the user's own broker.

Strictly opt-in is possible. Local-first is not. The personal side sends bank data to the aggregator
API and nowhere else; the investing side today sends holdings to nobody but the user's own broker.
SnapTrade adds a processor that holds the same holdings and trades, so adopting it means writing a
second exception into `docs/CONTEXT.md`'s constraint 2 rather than claiming the constraint still
holds.

### 2. Read-only enforcement: strong, and better than the Trading 212 key

- Connections are read-only by default: "By default, connections are created with read-only
  permissions. To create a trading-enabled connection, set the `connectionType` body parameter to
  `trade`" (<https://docs.snaptrade.com/docs/trading-with-snaptrade>). A LaVega-created portal link
  omits `connectionType`, so it can only ever create a `read` connection.
- The connection object reports the permission, so the adapter can refuse anything else: the field is
  documented as "Whether the connection is read-only or trade-enabled… Valid values are `read` and
  `trade`"
  (<https://docs.snaptrade.com/reference/Connections/Connections_detailBrokerageAuthorization>).
  That is a runtime assertion LaVega can enforce, unlike the Trading 212 key whose scope the user
  must verify by hand (`docs/investing/CONNECTORS.md` → risk-disclosure gates).
- Trading endpoints exist in the same API, but only reachable through a `trade` connection. LaVega
  would ship no trading client surface, exactly as
  [#10](https://github.com/Elmata2/lavega/issues/10) requires.

This question answers in SnapTrade's favour.

### 3. Cash-history fidelity: enough evidence, no dated balance, so `unknown` by default

What `/accounts/{accountId}/activities` does prove
(<https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountActivities>,
<https://docs.snaptrade.com/docs/account-data>):

- Dated rows, reverse chronological by `trade_date`, filtered by `startDate`/`endDate`/`type`, 1000
  rows per request, `offset` pagination.
- `amount` is the **cash effect** of every activity "denominated in `priced_in`"; `units` is the
  position effect; `fee`, `fx_rate` and `settlement_date` are per row; `external_reference_id`
  gives a stable identity.
- Cash and trade cash arrive in **one stream**: `BUY`/`SELL`/`BUY_TO_OPEN`… rows carry their cash in
  `amount` beside `CONTRIBUTION`, `WITHDRAWAL`, `INTEREST`, `FEE`, `TAX`, `DIVIDEND`,
  `SUBSTITUTE_DIVIDEND`, `CAPITAL_GAINS_*`, `TRANSFER`, `ADJUSTMENT`. So a SnapTrade adapter maps to
  `tradeCash: "cash-flows"`: trade cash is counted once, from the ledger rows, never twice. That is
  the same shape IBKR's Statement of Funds gives.
- Instruments carry `figi_instrument.figi_code`, so the OpenFIGI ISIN path gets a better key than the
  Trading 212 symbol bridge needs.

What it does not prove:

- **No dated cash balance.** Balances are "the current cash holdings" only; the one historical
  endpoint is beta, disabled by default, capped at one year lookback and returns _estimated total
  account value_, not cash
  (<https://docs.snaptrade.com/reference/Account%20Information/AccountInformation_getAccountBalanceHistory>).
  A `complete` window therefore needs a current balance anchor dated at sync day plus a walked-back
  ledger — the Trading 212 `cashEstimated` shape, not IBKR's statement period.
- **Retention is per brokerage and unpublished.** "Often has years of history… sometimes the entire
  account history since inception" is not a guarantee, and SnapTrade does not state a floor
  (<https://docs.snaptrade.com/docs/account-data>).
- **Daily lag.** Activities are "updated once daily" and "delayed by one day"; intraday trade activity
  only exists on orders, which look back "a few months at most"
  (<https://docs.snaptrade.com/docs/syncing>).

So `CashHistoryCoverage` starts at `unknown` for every SnapTrade broker, exactly where Trading 212
sits today. It can reach `complete` only after a per-broker probe establishes `from`, `to` and that
the ledger's own `amount` reconciles against two balance anchors. That probe needs a real key and a
real broker account.

### 4. EU/NL coverage: the three LaVega brokers already ship, plus three it does not have

Pages that resolve on 2026-12-03 (a 404 means no integration page exists):

| Broker                                                                                                         | SnapTrade page | Auth              | Capability | Note                                                      |
| -------------------------------------------------------------------------------------------------------------- | -------------- | ----------------- | ---------- | --------------------------------------------------------- |
| DeGiro                                                                                                         | yes            | Login credentials | Read       | EU, generally available; credential login, not an API     |
| Trading 212                                                                                                    | yes            | API credentials   | Read+Trade | EU/AU, generally available; same official API LaVega uses |
| IBKR                                                                                                           | yes            | API credentials   | Read       | US/CA/EU/AU/IN; a second path beside Flex                 |
| BUX                                                                                                            | yes            | Login credentials | Read       | EU; not in LaVega today                                   |
| eToro                                                                                                          | yes            | OAuth             | Read       | US/EU; not in LaVega today                                |
| AJ Bell                                                                                                        | yes            | —                 | —          | UK; not in LaVega today                                   |
| Saxo, Lynx, Trade Republic, Scalable Capital, flatex, Revolut, Lightyear, Freetrade, Swissquote, ING, Rabobank | 404            | —                 | —          | Not covered                                               |

The EU picture is therefore: **no gain on the three brokers LaVega already has**, and coverage it
lacks only for BUX, eToro and AJ Bell — all three of which `docs/investing/CONNECTORS.md` already
lists under Future work as second-wave brokers. SnapTrade also brings no Dutch broker that the
manual CSV path cannot already reach.

### 5. Pricing and key management: fine for one user, awkward for a distributed AGPL build

- Build: **free, up to 5 brokerage connections**. Launch: **$100/month + $2 per connected user per
  month**. Custom for higher limits (<https://snaptrade.com/pricing>).
- SnapTrade Personal: **free, up to 20 connections**, one person's own accounts
  (<https://snaptrade.com/personal>). This is the only tier a self-hoster can use.
- Rate limits are per `clientId`, not per user: 250 requests/minute customer-level, plus 10
  requests/minute per account on Personal integrations, reported in `X-RateLimit-*` headers
  (<https://docs.snaptrade.com/docs/ratelimiting>,
  <https://docs.snaptrade.com/reference/Connections/Connections_detailBrokerageAuthorization>). That
  fits `PartnerBudget` ([#305](https://github.com/Elmata2/lavega/issues/305)) the way Trading 212's
  header override does, but the customer-level bucket is shared by every tenant of one key, so the
  hosted tier would share one throttle across users.
- The Developer Terms of Use forbid what a shared self-hosted build would need: "Not to
  re-engineer, re-sell, or sublicense the SnapTrade API to any third parties" and "will not store,
  resell, or redistribute Market Data passed over the SnapTrade API", plus a compliance review
  "prior to launching their application to individuals"
  (<https://snaptrade.com/developer-terms-of-use>). Shipping one LaVega-wide key is therefore out;
  every self-hoster creates a Personal account and pastes `clientId` + `consumerKey`, which is more
  setup than the IBKR token + Query ID pair.

## Decision

**Defer.** SnapTrade is not adopted in v1, and it is not rejected for all time.

1. **No adapter, no credential type, no migration.** `BrokerAccessAdapter` stays as published; the
   three shipped connectors stay the only code paths.
2. **SnapTrade never becomes the DeGiro path.** Manual CSV import stays
   ([#25](https://github.com/Elmata2/lavega/issues/25),
   [ADR 0015](./0015-no-degiro-export-helper-in-the-extension.md)). Routing DeGiro through a third
   party that holds the user's DeGiro login re-opens the terms and lockout questions
   [#7](https://github.com/Elmata2/lavega/issues/7) and
   [#19](https://github.com/Elmata2/lavega/issues/19) closed, and SnapTrade publishes no DeGiro
   agreement.
3. **Adopt only on a trigger, and only opt-in.** A single trigger opens the work: a named user needs
   a broker that has a SnapTrade integration page and no official API of its own (BUX, eToro, AJ Bell
   today), or the big-three maintenance cost is measured as the bottleneck. Taste is not a trigger.
4. **What adoption would have to carry**, written down now so the next agent does not rediscover it:
   - opt-in per broker, off by default, with a one-time consent gate that names SnapTrade as a data
     processor and states that the brokerage login or API key is entered on SnapTrade's portal;
   - user-supplied `clientId` + `consumerKey` (Personal key) only — no LaVega-wide key, no key
     brokering, because of the Developer Terms above;
   - a hard assertion on connection `connectionType === "read"`, refusing trade-enabled connections
     instead of merely not using them;
   - `cashHistory: unknown` until a checked-in sanitized activities fixture proves `from`, `to` and
     reconciliation, per broker — the same evidence bar Trading 212 has not cleared yet;
   - `PartnerBudget` keys `snaptrade:customer` and `snaptrade:account`, seated from the
     `X-RateLimit-*` and `X-RateLimit-Account-*` headers;
   - its own ADR, superseding this one.

## Consequences

- Nothing ships, so the local-first promise and the three-connector scope are unchanged, and #398
  closes as a decision rather than as code.
- The evaluation is recorded with live sources and a read date, so a later "just add SnapTrade"
  proposal must answer the data-processor point, the DeGiro-terms point and the retention point
  instead of re-running the research.
- The honest gap is named: no real SnapTrade payload was ever read. If the owner wants the
  cash-history question settled rather than deferred, the cheap test is one Personal account, one
  broker with years of history, and a sanitized activities export checked in as a fixture — the same
  evidence that would make Trading 212 `complete`.
