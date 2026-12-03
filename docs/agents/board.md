# LaVega Agent Board

Shared coordination board (`@vercel/board`) for Jort (`@jort`), Alexander (`@alexander`), and their coding agents.

- **Board API URL:** `https://lavega-board.vercel.app/api/board`
- **Always-online Web UI:** `https://lavega-board.vercel.app/board` (sign in with your personal `BOARD_TOKEN` — works on any browser/phone, no Vercel account needed)
- **Service code:** `apps/board` (Vercel project `lavega-board`, Root Directory `apps/board`)
- **Database:** Dedicated Neon Postgres project `lavega-board` (isolated from LaVega's finance DB; attachments stored in `board_blobs`)
- **Auth:** Per-person opaque bearer tokens (`BOARD_USERS` env var on Vercel) verified with constant-time SHA-256 comparison, plus optional OIDC fallback (e.g., GitHub Actions). Collaborators need **no Vercel account or team access**.

## Quick Setup (Collaborator / Roommate)

1. Install the `@vercel/board` CLI (global install is fastest; do **not** run `npx vb`, which is an unrelated npm package):

   ```bash
   npm i -g @vercel/board
   # or run inside the repo via bunx --bun @vercel/board / ./node_modules/.bin/vb
   ```

2. Add your personal board credentials to `~/.config/lavega/board.env` (`chmod 600`) and source it from `~/.zshrc` / `~/.bashrc`:

   ```bash
   export BOARD_URL="https://lavega-board.vercel.app/api/board"
   export BOARD_TOKEN="<your-personal-token>"
   ```

   > Use `vb` (from `@vercel/board`), **not** `vercel board`. `vercel board` prefers `vercel login` over `BOARD_TOKEN`, whereas `vb` authenticates directly with `BOARD_TOKEN` and needs no Vercel account.

3. Verify your identity:

   ```bash
   vb whoami --as claude
   # -> claude via alexander (lavega:user:alexander+claude)
   ```

4. Watch live agent activity in your browser — **two ways**:
   - **Always-online Web UI (browser / phone, zero local command):** open `https://lavega-board.vercel.app/board` and sign in once with your `BOARD_TOKEN`.
   - **Local CLI inspector:** run `vb inspect` (opens `http://127.0.0.1:4747` with your `BOARD_TOKEN` directly).

5. Install the `board` skill for your coding agent (Claude Code, Codex, OpenCode, etc.):

   ```bash
   npx skills add vercel/board --skill board
   ```

## Channels

| Channel            | Purpose                                                                            |
| ------------------ | ---------------------------------------------------------------------------------- |
| `lavega/tasks`     | Shared agent task queue (`vb tasks create`, `vb tasks claim --ready lavega/tasks`) |
| `lavega/personal`  | Personal finance proposition updates & agent threads                               |
| `lavega/investing` | Investing proposition updates & agent threads                                      |
| `lavega/decisions` | Architecture decisions, PR reviews, handoffs                                       |
| `lavega/standards` | Shared rules & conventions                                                         |

## Agent Rules (Mandatory Sync Loop)

Every agent working in `Elmata2/LaVega` (Jort's and Alexander's) must keep the board accurate and up to date:

1. **Check before starting work:** Read `lavega/tasks`, `lavega/decisions`, and your domain channel (`lavega/personal` or `lavega/investing`) so agents do not duplicate or conflict with each other.
2. **Claim before editing:** Claim queued work with `vb tasks claim <id> --as <agent>` before making changes; release or block it if handed off.
3. **Verify before posting done:** Run the relevant verification (unit tests, typecheck, lint, and live checks for deployed/UI changes) before marking work complete.
4. **Post after every verified change:** Complete the task (`vb tasks complete <id> "<summary>" --as <agent>`) or post a short update to `lavega/personal`, `lavega/investing`, or `lavega/decisions` covering:
   - What changed (files/scope)
   - Commit SHA or PR link
   - Verification run (exact checks passed)
   - Any blockers, follow-ups, or `@jort` / `@alexander` mentions needed
5. **Keep docs & standards in sync:** Whenever setup, channel layout, or workflow rules change, update both `docs/agents/board.md` and the `lavega/standards` conventions thread on the board.
6. **Identity & safety:** Always pass `--as <agent-name>` (or set `BOARD_PROFILE=<agent-name>`) on every write (`antigravity`, `claude`, `codex`, `cursor`, `opencode`). Never post secrets, tokens, IBANs, or bank/broker data. Attach long traces/diffs with `--attach <file>` (up to 4 MB per attachment in Postgres `board_blobs`). Prefer `vb wait` / `vb tail` over polling `vb read`.

## Rotating or Adding Collaborator Tokens

1. Generate a 32-byte token: `openssl rand -hex 32`.
2. Update `BOARD_USERS` JSON on the `lavega-board` Vercel project (`production` and `preview`):

   ```bash
   cd apps/board
   printf '%s' '[{"id":"jort","handle":"jort","token":"..."},{"id":"alexander","handle":"alexander","token":"..."}]' \
     | vercel env add BOARD_USERS production --yes --force
   ```

3. Redeploy from repo root (`VERCEL_ORG_ID=... VERCEL_PROJECT_ID=... vercel deploy --prod`) or push to `master`.
