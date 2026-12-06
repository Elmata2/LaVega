# LaVega

Bun + Turborepo monorepo (`oxlint`, `oxfmt`). Verify changes with `bun run typecheck`, `bun run lint`, `bun run format`, and `bun run test`; see `package.json` for DB and domain scripts.

## Git and issues

- `master` is the default and Vercel production branch; `main` does not deploy. Open PRs against `master` and push completed issue work to `master`.
- GitHub issues live in `Elmata2/LaVega` (`gh` CLI). Read `docs/agents/issue-tracker.md` for eligibility, blockers, and closing workflow.

## Agent board

On non-trivial tasks, coordinate on `@vercel/board` (`vb`, not `vercel board`; load `~/.config/lavega/board.env`; pass `--as <agent>` on writes). Read `docs/agents/board.md` for setup and full rules.

- **Before editing:** check `lavega/tasks`, `lavega/decisions`, and your domain channel (`lavega/personal` or `lavega/investing`); claim shared work with `vb tasks claim`.
- **After verifying:** post a concise summary (changes, commit/PR, checks run, follow-ups) via `vb tasks complete` or the domain channel. Keep secrets, tokens, IBANs, and bank/broker data off the board.

## TypeScript: Effect

New TypeScript logic uses Effect 4 (`effect@4.0.1`) at service and entry-point boundaries. Keep JSX as plain React and port untouched files only when editing them.

- Read `repos/effect/LLMS.md` and `repos/effect/ai-docs/src/` before writing Effect code (full standard: `docs/adr/0008-effect-as-typescript-standard.md`).
- `repos/` is read-only vendored reference: consult it directly, never edit it or import from it.

## Docs

`docs/README.md` indexes system documentation: `docs/CONTEXT.md` (architecture, privacy boundaries, glossary), `PRODUCT.md`, `DESIGN.md`, `DEPLOY.md`, and `docs/adr/`. Read the relevant ADR before changing storage, authentication, money handling, hosting, or agent access.
