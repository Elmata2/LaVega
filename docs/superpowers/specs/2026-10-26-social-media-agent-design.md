# Social media agent — design

Date: 2026-10-26 · Owner: Alexander · Status: approved 2026-10-26

## Intent

Since the 21 Oct pivot, LaVega is "the financial adviser for the middle class",
and it needs a steady presence on LinkedIn and Instagram. Neither founder
should have to write every post from scratch. Alexander and his cofounder
supply the topic, an agent drafts the copy and an image, a human approves, and
the post goes out.

## Decided by Alexander

- **Flow:** a topic goes in, an LLM writes the post, an image model makes the
  visual, the post goes to LinkedIn and Instagram, and later a blog post on
  lavega.dev.
- **Models are chosen on price/quality** through a bake-off, not upfront.
  Kling is his candidate for images.
- **Every post is approved by a human before it publishes.** Nothing goes live
  automatically. He also reviews the build itself.
- **The engine is his self-hosted n8n** (Railway, `n8n-production-3fce.up.railway.app`).
  Reuse what fits from LaVega's existing n8n work.
- **Tests run on his personal accounts** before any LaVega company account is
  connected.
- Claude in Chrome is used for the hands-on n8n setup (import, credentials,
  test runs).
- **Voice: "we" (LaVega)**, also during tests on his personal profile, so
  test posts already read like the real ones.
- **"adviseur" / "advies" are allowed** in copy (brand positioning). The
  hard line stays: no product or provider recommendations, and no amounts or
  percentages to invest.
- **The builder writes `STYLE.md` v1** from the landing-page copy, and
  Alexander approves it before the bake-off.
- **Hard spend cap: €20/month** on model and image calls, enforced by the
  workflow. The cost so far this month is summed from the `cost €` field;
  over the cap, drafting stops and writes an error to the row.

## Goals

1. Go from topic to an approved, published LinkedIn post and Instagram post
   with one human touch: edit if needed, then approve.
2. The cofounder can add topics, edit drafts and approve posts without access
   to n8n.
3. Every post respects the info-not-advice line (see Anti-goals).
4. Model choice is backed by a saved bake-off output, not by taste.

## Non-goals (v1)

- Blog on lavega.dev. **lavega.dev has no blog today**, so this needs its own
  pages, routing and SEO, and is phase 2.
- LinkedIn company page. It needs LinkedIn's Community Management API, which
  has an application and review step. v1 posts to a personal profile; the
  switch to the company page comes later.
- The agent suggesting its own topics, analytics, or replying to comments and
  DMs.
- Video and carousels. v1 is one image per post.

## Anti-goals (a failure even if it technically works)

- **Investment advice.** LaVega has no AFM licence, and the AFM fined Rodeler
  despite a disclaimer. A post must never name a financial product or
  provider as something to buy, and never say "invest €X / X% in …". It stays
  general education.
- **Anything published without approval**, including a double post caused by
  a retry.
- **User data in a post.** The agent never reads LaVega user data. Its only
  inputs are the topic and the style guide.
- Generic AI-sounding copy ("In today's fast-paced world…"). The style guide
  bans the known tells.

## How it works

### The shared calendar: Airtable (my call)

One Airtable base, "LaVega Social", shared with the cofounder as an editor.
Table `Posts`:

| Field | Who fills it |
|---|---|
| Topic / angle (long text) | founder |
| Platforms (multi: LinkedIn, Instagram) | founder |
| Publish at (datetime, Europe/Amsterdam) | founder |
| Status (single select, see below) | both |
| LinkedIn text, Instagram caption (long text, editable) | agent, then founder edits |
| Image prompt (text), Image (attachment) | agent |
| Regenerate image (checkbox), Regenerate copy (checkbox) | founder |
| Compliance flags (text) | agent |
| Flags reviewed (checkbox) | founder |
| Model used, cost € (text/number) | agent |
| LinkedIn URL, Instagram URL, Error (text) | agent |

Statuses: `Idea` → `Drafting` → `In review` → `Approved` → `Publishing` →
`Published` / `Failed`.

### n8n workflows

1. **Draft** (poll every 5 min for rows in `Idea`, or for rows with a
   regenerate box ticked):
   - set `Drafting`
   - call the text model with the style guide and the topic, and get back
     structured JSON: `{ linkedin, instagram, imagePrompt }`
   - run the **compliance lint**: a deterministic check that lives in code,
     not in the prompt. It flags product/provider names from a list,
     and percentages or amounts next to invest/buy verbs. "advies" and
     "adviseur" are NOT flagged (Alexander's decision). Flags go into `Compliance flags`. Flags don't block a
     post; the founder sees them before approving.
   - call the image model and attach the image
   - set `In review`
2. **Publish** (every 5 min: rows with `Approved` and `Publish at` ≤ now):
   - **re-run the lint on the final, edited text** (my call: an edit after
     drafting must not bypass the AFM guard). If it flags anything and the
     `Flags reviewed` checkbox is not ticked, the row goes back to
     `In review` with the flags written in. Nothing is posted.
   - set `Publishing` **before** posting. This status is the lock that stops
     double posts. A row stuck in `Publishing` is never retried
     automatically. A human checks the live accounts, then sets the row to
     `Approved` (retry) or `Failed`.
   - **per platform** (my call): post only to platforms that are selected
     and whose URL field is still empty. A retry after a partial failure
     therefore posts only the missing platform.
   - LinkedIn: Posts API on the personal profile (`w_member_social`).
   - Instagram: two-step flow: create a media container, wait until it
     reports `FINISHED`, then publish. The image must be JPEG, so the
     workflow converts it if the model returns PNG or WebP.
   - write back URLs. If every selected platform has a URL, set `Published`.
     Otherwise write `Error` and set `Failed`. A human retries by setting
     the row to `Approved` again.

### Code layout (follows the existing pattern)

- Logic for Code nodes lives in `packages/core/src/social/` as plain JS with
  JSDoc and tests: the request builder, the response parser, the compliance
  lint, and the "is it due" selector. It is synced into
  `docs/n8n/lavega-social.json` by extending `scripts/sync-n8n-code.mjs`,
  so the existing check test catches drift.
- The style guide and AFM rules live in `docs/n8n/social/STYLE.md`. The
  workflow inlines it at sync time, because data files don't reach runtime on
  their own (17 Sep lesson).
- Keep from the old n8n work: the sync-and-test pattern and the shape of
  `buildClaudeRequest.js`. Drop: the invoice and card-terms workflows; they
  have nothing to do with this.

### Model bake-off (first build step)

A one-off script, `scripts/social-bakeoff.mjs`. It runs 3 sample topics
through 3 text models (Mistral, which LaVega already pays for, plus Claude
Sonnet and one cheap model) and 3 image models (Kling, Ideogram, Flux). It
writes one HTML page that shows the outputs side by side with the cost per
post. Alexander picks; the choice and the output file are saved in
`docs/n8n/social/bakeoff-2026-10.md`.

### Accounts and keys

- **Instagram test** (my call): use the Instagram API with Instagram Login,
  which needs no Facebook page. His personal Instagram must be switched to
  a Creator account (free, about 5 minutes, his click). The Meta app stays
  in development mode with him as tester, so no App Review is needed.
- **LinkedIn test:** a LinkedIn developer app with the self-serve "Share on
  LinkedIn" product.
- **Token expiry** (my call): LinkedIn and Instagram tokens last 60 days.
  v1 has manual re-auth, plus a weekly n8n check that writes a reminder row
  to Airtable 7 days before expiry.
- **Image models** (my call): accessed through one fal.ai account, which
  serves Kling, Flux and Ideogram behind one key.
- In n8n, keys are stored only as credentials. The local bake-off script
  reads them from a gitignored `.env.local`. Keys never go in the repo. The
  Anthropic keys revoked after the 21 Oct Railway breach mean a new key is
  needed if Claude is in the bake-off.
- **Airtable:** the builder creates the base and fields through the
  Airtable MCP. Alexander invites the cofounder (the free plan allows up to
  5 editors).

## Constraints

- Instagram only accepts an image at a **public URL** at publish time.
  Airtable attachment URLs are signed and expire after a few hours, so the
  publish step must fetch a fresh URL from the record at publish time. If
  the end-to-end test shows Instagram rejecting that URL even once, switch
  to Vercel Blob (pre-approved, my call).
- Instagram allows about 100 API posts per account per day. That isn't a
  constraint at this volume.
- Posts are written in Dutch (my call: the market is Dutch, and the site and
  app speak Dutch first).

## Proving it works

1. The bake-off page exists and Alexander has picked the models.
2. Unit tests cover the lint, the parser and the due-selector, including a
   test where the lint catches a planted "zet 20% in een ETF van X".
3. End to end on his personal accounts: one Airtable row goes from `Idea` to
   `Published`, with both post URLs written back and a screenshot of each
   live post.
4. A retry test: a failure forced after `Publishing` does not double-post,
   and a partial failure (LinkedIn ok, Instagram failed) retries only
   Instagram.
5. An edit test: a planted advice line added after drafting is caught at
   publish time and sent back to `In review`.
6. The cofounder edits and approves one post from their own Airtable login.

## Left to the builder

Node-level n8n wiring, exact Airtable field types, the poll intervals,
prompt wording beyond the rules above, and the image size per platform
(LinkedIn 1200×627 vs Instagram 1080×1350).

## Phase 2 (not now)

Blog posts on lavega.dev, switching to the LinkedIn company page, the agent
suggesting topics from LaVega's content themes, and post analytics written
back to Airtable.
