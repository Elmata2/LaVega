# WhatsApp channel: go-live runbook

Owner steps to switch on the Instinct agent's WhatsApp channel (issue #364). The code is on `master` and switched off. Written 1 Dec 2026 against the code at `f23169bd`.

Meta facts carry a source. "Confirm in the Meta console" means the official docs did not state it on 1 Dec 2026; look at the screen before relying on it.

## What the code does (so you know what you are switching on)

- Link: the user asks for a code in the app (needs the WhatsApp AI consent box), sends the code to LaVega's number, the webhook matches it and stores the link.
- Question: a linked user's text goes to `POST /api/whatsapp/webhook`. The signature is checked on the raw bytes, then consent version and the WhatsApp AI consent. Mistral writes the answer with the chat tools of the app, at most three rounds within 30 s; bank data is taken only when a tool is first asked for: from the sealed copy, with a fresh read when it is missing or older than 4 hours and a read is left (below 3 of the day's count before the morning run, below 4 after it). With a copy to fall back on, that read gets 10 seconds. A copy read on an earlier day counts as complete up to the day before; the read day itself is marked as partly read. An answer from data older than an hour ends with its time. The model gets the question, the last 8 messages of the past 24 hours, the date and the tool results (amounts, balances, dates, names of shops, other counterparties and accounts; no account numbers). Every amount in the answer must come from a tool result of this question or from the question; advice is refused.
- Daily message: the Vercel cron `0 7 * * *` UTC (08:00 Amsterdam in winter, 09:00 in summer) sends one approved template with 0 variables per linked user, in `nl` or `en`.
- Bank reads: `/api/cron/bank-refresh` (`0 11 * * *` and `0 16 * * *` UTC, same `CRON_SECRET`) and the 07:00 run fill the sealed copy (`personal.agent_bank_copy`, at most 24 hours) of linked users with the WhatsApp AI consent. It sends nothing. Linking another WhatsApp number deletes the copy. Migration 0048 waits at most 5 seconds for its lock on `personal.eb_sessions`; if it stops with "canceling statement due to lock timeout", nothing was changed: run it again. When you roll back to code from before 0048, empty the table (`DELETE FROM personal.agent_bank_copy` as the migration owner): older code does not delete these rows by age or on unlink. These two runs, the 07:00 run (before its configuration check), the 04:00 investing sync and every GitHub call to the investing drain also delete old copies, as does `/api/cron/bank-copy-purge` (`0 22 * * *` UTC), which only deletes. Each run deletes what would pass 24 hours before the run after the next one (04:00, 07:00, 11:00, 16:00, 22:00 UTC, one hour of delay included), so one failed run keeps no copy past 24 hours. Two failed runs in a row can, until the next delete; such a row is not read.
- Nothing outside the 24 h window is sent except that template (`apps/server/src/whatsapp/client.ts`, `WindowClosedError`).
- A link with no message from the user for 90 days is removed.

## Order of work

Do the steps in this order. Steps 1 to 6 are Meta, 7 is Vercel, 8 is the Meta webhook (needs 7 first), 9 is the database, 10 is the legal gate, 11 is the test.

### 1. Meta business portfolio and business verification

Create or pick a Meta business portfolio. Start business verification (company documents) in Business Settings, Security Center.

- Meta describes verification as the way to raise limits: a new portfolio starts at 250 unique users per rolling 24 h outside the customer service window; verification, or 2,000 delivered template messages to unique users in 30 days, raises it to 2,000. Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
- Whether verification is mandatory before messaging real users: not confirmed in the docs. Confirm in the Meta console.
- Check: Business Settings shows the portfolio as verified, or you know the limit you start with.

### 2. Meta app and WhatsApp Business Account (WABA)

In the App Dashboard choose "Create App", use case "Connect with customers through WhatsApp", attach the portfolio, then "Start using the API" to create or connect the WhatsApp Business Account. Source: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started

- Check: the app has the WhatsApp product and shows one WABA.

### 3. Phone number

Register the business number users will message (`WHATSAPP_NUMBER_DISPLAY`).

- It must be owned by you, have a country and area code, and receive SMS or voice calls. A number already used with the WhatsApp app cannot be registered unless that account is deleted first. A display name is required, and you set a two-step verification PIN. Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
- Note the **Phone number ID** (digits, not the phone number). It becomes `WHATSAPP_PHONE_NUMBER_ID`.
- Check: the number shows as Connected in WhatsApp Manager, display name approved. Whether display-name approval blocks sending is not confirmed; confirm in the Meta console.

### 4. System user and permanent token

Business Settings, Users, System users, Add. Assign assets: the app (Manage app) and the WhatsApp account (Manage WhatsApp Business accounts). Generate token with `whatsapp_business_messaging`, `whatsapp_business_management` and `business_management`. Source: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started

- Pick "never expires" if offered; confirm in the Meta console.
- The token is `WHATSAPP_ACCESS_TOKEN`. Copy it once into Vercel. Do not paste it in chat, an issue or a file in the repo.
- Check: after step 7, `bun run whatsapp:preflight` reports it as ok. The first real send in step 11 proves it.

### 5. App secret

The Meta app secret signs every webhook. It becomes `WHATSAPP_APP_SECRET`. The dashboard location (App settings, Basic) is not confirmed in the pages read; confirm in the Meta console. Signature scheme (HMAC-SHA256 of the raw body, header `X-Hub-Signature-256: sha256=...`): https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint

The signature is over the exact bytes Meta sends, so the bytes must reach the webhook untouched. Meta's Messenger webhook page says the signed payload is the escaped-unicode form (non-ASCII as lowercase `\uXXXX`): https://developers.facebook.com/docs/messenger-platform/webhooks/ . The WhatsApp page does not say this; treat it as not confirmed for WhatsApp. On Vercel, `scripts/vercel-api.ts` forwards the raw request bytes for `/api/whatsapp/webhook` instead of `JSON.stringify(req.body)`. This is covered by a unit test that emulates Vercel's launcher (`restoreBody` in the public vercel/vercel source); it has not been run on a real deployment. In the first live test, send a text with an accent, a euro sign and a slash, and check that it is answered. In the Vercel logs a 401 on the webhook means the signature failed; a request that times out means the launcher did not replay the body.

### 6. Utility template, `nl` and `en`

Create ONE template in WhatsApp Manager, category **Utility**, with the same name in two languages. Language entries of one name are separate templates, each counting against the template limit. Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview

- Name: lowercase letters, digits and underscores, at most 512 characters. Example: `lavega_daily_notice`. This is `WHATSAPP_TEMPLATE_DAILY`.
- Body, 0 variables, exactly the text the code stores as the sent notice (`apps/server/src/whatsapp/copy.ts`, `dailyNotice`):
  - Dutch, language "Dutch" (code `nl`): `Je hebt een nieuwe melding.`
  - English, language "English" (code `en`, NOT "English (US)" which is `en_US`): `You have a new message.`
- The code sends the language code `nl` or `en` literally (`apps/server/src/whatsapp/channel.ts`). A template approved only as `en_US` is not found. Codes: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/supported-languages
- If a user's language has no approved entry, Meta answers error 132001 (https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes). The code retries once in the other language and logs `instinct.whatsapp_template_language_fallback`; if neither exists, the send fails. Create both.
- What gets a utility template re-classified as marketing: mixed content (for example a promotion next to a status), or unclear content. Since 9 Apr 2025 a template Meta judges to be marketing is approved as marketing, charged at the marketing rate, with about one day of notice. Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization . Keep the body as above: no link, no offer, no emoji, no variable.
- Review can take up to 24 hours (same templates overview page). Whether a body with zero variables and only five words is accepted: not confirmed; if it is rejected, the wording is a product decision. Do not add variables: the 0-variable text is what consent version `2027-01-v7` promises.
- Check: both entries show status Approved and category Utility.

### 7. Vercel variables (Production, and Preview if you test there)

Names come from the code; never put values in the repo. Generate:

| Variable                   | Value                                                                      |
| -------------------------- | -------------------------------------------------------------------------- |
| `AGENT_DEDUPE_HMAC_KEY`    | `openssl rand -hex 32`                                                     |
| `AGENT_PHONE_HMAC_KEY`     | `openssl rand -hex 32` (changing it later unlinks every phone)             |
| `LAVEGA_ENCRYPTION_KEY`    | already set; same value in every environment                               |
| `CRON_SECRET`              | `openssl rand -hex 32`                                                     |
| `MISTRAL_API_KEY`          | from Mistral (without it WhatsApp questions are stored but never answered) |
| `WHATSAPP_PHONE_NUMBER_ID` | step 3                                                                     |
| `WHATSAPP_ACCESS_TOKEN`    | step 4                                                                     |
| `WHATSAPP_APP_SECRET`      | step 5                                                                     |
| `WHATSAPP_VERIFY_TOKEN`    | `openssl rand -hex 24`, same as step 8                                     |
| `WHATSAPP_TEMPLATE_DAILY`  | step 6 name                                                                |
| `WHATSAPP_NUMBER_DISPLAY`  | the number shown to users, e.g. `+31 6 1234 5678`                          |

Redeploy after changing variables.

**Check, without printing values:**

```
vercel env pull .env.whatsapp-check --environment=production
bun run whatsapp:preflight -- --from=.env.whatsapp-check
rm .env.whatsapp-check
```

With `--from` it checks only what is in that file, not your shell. Without `--from` it checks the current shell environment. It prints one line per variable name with `ok`, `missing` or `malformed`, in two groups: required for the channel, and needed for the full product (`MISTRAL_API_KEY`, `WHATSAPP_NUMBER_DISPLAY` are optional in code). It exits 1 when anything in either group is not ok, and 2 when the file cannot be read. It makes no network call. It checks shape only; it cannot tell a wrong token from a right one.

### 8. Webhook in Meta

App Dashboard, WhatsApp, Configuration (or Use cases, Customize, Configuration).

- Callback URL: `https://www.lavega.dev/api/whatsapp/webhook`
- Verify token: a random string you invent. It becomes `WHATSAPP_VERIFY_TOKEN`, same value in Vercel.
- Subscribe to the field `messages`.
- The endpoint must be public HTTPS with a valid certificate and the app must be Live. Source: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
- Whether the WABA also needs a separate app subscription (`subscribed_apps`): not confirmed; confirm in the Meta console that a test message to the number reaches the webhook (see step 12).
- This step comes after step 7 (Vercel variables, redeployed) because Meta calls the URL right away and the handshake only succeeds when `WHATSAPP_VERIFY_TOKEN` is set on the deployed environment.
- Retries: Meta retries a non-200 answer over 7 days and may deliver duplicates; the code stores each message id once, so a retry is safe. The answer time limit is not confirmed in the docs.

### 9. Migrations 0039, 0040, 0041, 0047 and 0048 on BOTH Neon branches

Not verified on 1 Dec 2026 whether they are applied. Check:

```
bun run db:migrate:status      # with MIGRATION_DATABASE_URL set to the owner role of each branch
```

Apply as the schema owner, a role with `BYPASSRLS` (0040, 0041 and 0048 refuse to run otherwise): `bun run db:migrate:preview` and `bun run db:migrate:prod` (see `DEPLOY.md`). If the SQL editor says "Failed transaction", run `ROLLBACK;` first. Apply to the `preview` branch in the same step so the verify skills keep working. A deploy refuses to build while a migration is pending (`scripts/vercel-build.mjs`).

0047 (`agent_memories`) goes on `preview` and production before the deploy of consent version `2027-01-v7`. 0048 (`agent_bank_copy`) goes on `preview` and production before the deploy of consent version `2027-01-v8`.

- Check: `bun run db:migrate:check` exits 0 for each branch.

### 10. Legal gate (issue #348)

Do not opt real users in until #348 (privacy policy and consent review, Meta as recipient, the WhatsApp consent line) is closed. Consent version is `2027-01-v8`. It covers the sealed 24-hour copy of the last bank read and up to 4 reads a day. It covers the memory: LaVega saves by itself what you say on WhatsApp about your preferences, goals and situation, until you delete it or turn the agent off; unlinking WhatsApp does not delete it. Deleting a memory removes the memory itself; the messages that said it stay in the conversation for at most 90 days, and those of the last 24 hours can still go to Mistral with a new question. What the code refuses (3 or more digits, amounts and currencies, number words from one hundred, account numbers, phone numbers, e-mail addresses) is said in the consent text: `checkMemoryText` and that sentence change together. Both existing users confirm again in Meldingen. Linked users confirm the new text again in Meldingen (the existing re-consent card). Until they do, the daily message pauses and a question gets a fixed "confirm the new consent" reply. The link stays; they do not have to link again. A link without the WhatsApp AI consent gets a fixed reply that asks to link again.

- Check: #348 is closed; `apps/server/src/legal.ts` no longer holds the `DRAFT: owner legal review pending` marker.

### 11. Meta's AI rule and Mistral training

- Meta's WhatsApp Business platform terms, article 4.7: AI may be incidental on WhatsApp, not the primary function, and WhatsApp message data may not train AI models. Meta decides which case applies. Taken from the design of 31 Dec 2026 (terms version 23 Sep 2026); read the current terms before you go live.
- The display name and the business profile describe a money service, not an "AI assistant".
- Mistral: switch training on your data OFF for the workspace of `MISTRAL_API_KEY`.
- Check: the Mistral console shows training off; WhatsApp Manager shows a money-service name and profile.

### 12. Smoke test with your own phone

1. Meta console: the webhook shows Verified. A GET answers 403 both when `WHATSAPP_VERIFY_TOKEN` is unset and when it does not match, so a 403 alone does not say which; run the preflight.
2. In the app, go to Meldingen, section "Dagelijkse melding". Connect a bank first if the app asks (`Koppel eerst een bank, dan kun je dit aanzetten.`). Tick "Ik snap dit en geef toestemming" and press "Zet aan". The WhatsApp checkbox stays disabled with `Koppel eerst je nummer om dit te kiezen.` until a number is linked (`apps/web/src/views/AgentSettings.tsx`: `disabled={wa.status !== "linked"}`).
3. Tick the WhatsApp consent box (starts "Koppel je WhatsApp en stel je daar een vraag, dan leest LaVega...") and press "Koppel WhatsApp". The app shows "Jouw code", the number to message, and "Wachten op je bericht...". The button is marked disabled until the box is ticked.
   Send the code from your phone to the LaVega number. Expect "Gekoppeld. Ik stuur je voortaan hier je dagelijkse bericht." on the phone and "WhatsApp is gekoppeld." in the app, then "Gekoppeld aan +...". Not received: Meta console webhook logs, then Vercel function logs for `whatsapp.inbound_failed`.
   Now tick the checkbox "WhatsApp" and press "Bewaar instellingen" (expect "Bewaard."). Only now is WhatsApp a daily channel: the save adds `whatsapp` to the channels only when the link exists. Skip this and the daily message in step 5 never goes to WhatsApp.
4. Send these messages (needs a connected bank and `MISTRAL_API_KEY`):
   - A question: "Wat gaf ik gisteren uit?". Expect blue ticks and typing dots right away, then a short written answer with an amount that matches the app. Meta hides the dots after 25 seconds. The link code gets blue ticks only. No ticks: look for `whatsapp.read_failed` in the Vercel logs.
   - A follow-up: "En eergisteren?". Expect the amount for that day, without repeating the question.
   - A greeting: "Hoi". Expect a short reply and no bank read.
   - Memory: say a preference ("antwoord kort"), expect "Dat onthoud ik: ...". Ask "wat weet je van mij", expect the preference. Delete it in the app (Meldingen, "Wat LaVega onthoudt"), ask again, expect it to be gone. Then say "vergeet alles" and expect "Ik ben alles vergeten.". A statement alone gets only the "Dat onthoud ik" line: the answering model is not called.
5. Trigger the daily message once (Vercel, Cron Jobs, run `/api/cron/instinct`) and expect the template text on your phone. Logs show only `instinct.whatsapp_failed` with an HTTP status when it fails: 400/404 is usually a template name or language problem, 401 the token.
   Graph v27.0 was never called from the build environment. This first live test must cover: (a) the `nl` template send returns 200 with `messages[0].id` (the phone gets the text); (b) optional: a send in a language that is not approved returns an error body with numeric `error.code` 132001, which the retry depends on. Provoke it safely by temporarily setting `WHATSAPP_TEMPLATE_DAILY` to a name approved in only one language and running the cron for a user of the other language; expect `instinct.whatsapp_template_language_fallback`; (c) a free-text answer inside the 24-hour window arrives; (d) an inbound text with a valid signature is answered, and a status callback (sent, delivered, read) is ignored; (e) the Meta console GET verify challenge succeeds.
6. Meta pricing: rate for utility templates in the Netherlands is not confirmed here. The pricing is per delivered message since 1 Jul 2025 (https://developers.facebook.com/docs/whatsapp/pricing) and the rate card is a download on that page; read the NL (country code 31) utility row. The page says utility messages sent inside an open customer service window were free from 1 Jul 2025 and charged from 1 Oct 2026; that conflicts with the older marketing page, so confirm in the console.

## Known limits you should decide on

- Graph API version in the code is `v27.0` (`apps/server/src/whatsapp/client.ts`). Meta's changelog (https://developers.facebook.com/docs/graph-api/changelog, read 1 Dec 2026) lists v27.0 as released 4 Nov 2026, latest, end date "TBD". Not tested against Meta (no live call was made). Before the first real send, run the smoke test (step 12). Reminder: re-read the changelog by 1 Jun 2027 for the v27.0 end date and plan the next bump; the previous pin v21.0 ends 21 Jan 2027. In the changelog pages read, no change to the `/messages` request or response for text or template sends was found. Changes at v24.0 and newer (status webhook without the conversation object outside free entry point windows; new error 131059 for template listing) do not touch what the code reads.
- Language fallback for the daily template: if Meta answers error 132001 (template missing in the user's language or not approved), the code retries once in the other language (`nl` to `en`, `en` to `nl`). Other errors are not retried. The log line `instinct.whatsapp_template_language_fallback` with `requested` and `used` (no number, no text) shows in the Vercel function logs for `/api/cron/instinct`; if you see it, approve the missing language in WhatsApp Manager. If both are missing the send fails with ONE `instinct.whatsapp_failed` line from the second call, for example `{"event":"instinct.whatsapp_failed","kind":"WhatsAppSendError","status":404,"code":132001,"fallbackTried":true}`. `code` is Meta's numeric error code and `fallbackTried` is only present when the retry ran; both are absent when not available. A 401 shows `code` 190 (or none) and no `fallbackTried`. The notice has no personal data in either language.
- The webhook answers after the whole reply is made (up to a 30 s deadline). The message id is stored before answering, so a Meta retry cannot produce a second answer.

## Switching the channel off

What each variable does when it is missing (checked in code, not run against Meta):

| Remove                                                | Effect                                                                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WHATSAPP_APP_SECRET`                                 | Every webhook POST answers 401 (`webhook.ts`, fails closed). Nothing inbound is stored or answered.                                                                                              |
| `WHATSAPP_ACCESS_TOKEN` or `WHATSAPP_PHONE_NUMBER_ID` | `whatsappClientFromEnv` returns null (`client.ts`). All outbound stops: no daily template, no answer, no link confirmation. A code sent in still links (the link stands without a confirmation). |
| `WHATSAPP_TEMPLATE_DAILY`                             | Only the daily send stops; it returns "failed" for each linked user (`channel.ts`), not a clean stop. Answers keep working.                                                                      |
| `WHATSAPP_VERIFY_TOKEN`                               | Only the Meta handshake (GET) fails with 403. Existing deliveries are unaffected.                                                                                                                |

Full stop, fastest first:

1. Meta console: unsubscribe the `messages` field (or set the app to Development mode). No message arrives any more.
2. Vercel: delete `WHATSAPP_APP_SECRET` AND `WHATSAPP_ACCESS_TOKEN`, then redeploy. Inbound is refused and nothing is sent.
3. Per user, to stop the daily "failed" sends: while the channel is still on, "Ontkoppel WhatsApp" in the app removes the link (or untick WhatsApp and save). Once step 2 switches the channel off, turning the agent off removes all server-side agent state for that user, and `DELETE /api/agent/whatsapp` remains ungated if called directly.

What users see in the app in the full-stop state: the WhatsApp channel shows one line, "WhatsApp staat uit. Koppelen kan nu niet." (EN: "WhatsApp is switched off. Linking is not possible right now."), and no link action. `GET /api/agent/whatsapp` and `POST /api/agent/whatsapp/link-code` both answer 503 `{"problems":["WhatsApp is not available"],"code":"whatsapp-unavailable"}` whenever the channel is not fully configured, so the app can never show a code that can only link a number to a channel that does not answer. The check is `isWhatsappChannelConfigured` in `apps/server/src/whatsapp/preflight.ts`: it needs `AGENT_PHONE_HMAC_KEY` (64 hex), `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and `WHATSAPP_TEMPLATE_DAILY`, all present and well formed. It reports no name and no value to the user; the 503 body is constant.

Consequences of switching off by deleting one variable, in the app:

- Delete `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` or `WHATSAPP_TEMPLATE_DAILY`: the app hides linking within one page load (or on the next poll if a link code is already open). Users who were already linked keep their link, so their stored number stays. While the channel is off the app does not offer "Ontkoppel WhatsApp" either; `DELETE /api/agent/whatsapp` is not gated and still works if called directly, and turning the agent off deletes all agent state for that user.
- Delete `AGENT_PHONE_HMAC_KEY`: the same 503, and inbound phone lookups fail because `phone_hash` is keyed by `AGENT_PHONE_HMAC_KEY` (while `phone_blob` stays sealed under `LAVEGA_ENCRYPTION_KEY`). Restoring the same value restores inbound lookups; rotating to a new value requires everyone to link again.
- Keep `WHATSAPP_VERIFY_TOKEN` or `WHATSAPP_NUMBER_DISPLAY` and the channel is unaffected: the first gates only the Meta handshake, the second only shows a number.

Read from code and covered by `apps/server/src/whatsapp/linking.test.ts` (missing or malformed variable: both routes 503, then 200 again after restore) and `apps/web/src/views/AgentFeed.settings.test.tsx` (no link action, NL and EN line). Not run against a live deploy.
