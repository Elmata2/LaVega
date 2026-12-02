# Lavega

## Agent skills

When you are using a research agents, you can downscale to the cheapest model for the fetching etcetera, otherwise it cost a lot of tokens that we can better use elsewhere.

Only report to me in ASD-STE100 Simplified Technical English

If possible always try to write or use the cli/bash commands instead of a (bloated) MCP

When reporting information to me, be extremely concise and sacrifice grammar for the sake of concision.

When you are over 50% of the context window, create a new chat to continue the project to stay in the smart window of the ai agent.

Do not be lazy! if you need to use/check it with the database, do check it and do not go of standard/old caches

Keep the docs updated at all time. It is oke to disagree with the docs at a certain point if your new insights are contradicting the documents. Then, it is important to adjust the docs to keep them up to date.
This improves verfication at a later stage.

When you are using or interacting anything with ui, check the skills of Emil Kowalski:
emil-design-eng — The main skill that consists of mostly animation, but also some design advice.
animate — Builds an animation from scratch while choosing the correct curve, duration, properties, and so on.
review-animations — Review your animations in a strict way, based on my rules.
improve-animations — Audit all the animations in your codebase and get prioritized, self-contained plans that any agent can execute.
find-animation-opportunities — Search your UI for places that would genuinely benefit from motion, while also telling you what not to animate.
animation-vocabulary — Get better animations from an AI by telling it exactly what you want by using the right words.
apple-design — Apple’s principles for interface design and fluid motion, distilled from their WWDC design talks and translated for the web.
pick-ui-library — Have your agent pick the right library for the task based on libraries I use and trust, instead of letting AI hand-roll a toast component or install an abandoned package.
prototype — Build multiple different versions of a UI piece you describe and go through them using a switcher.
ask-sonner — Your guide to working with Sonner, my toast library. Contains setup, styling, recipes, and fixes for the most common issues.

### Issue tracker

Issues live as GitHub issues in `Elmata2/lavega`, driven through the `gh` CLI.

When you finish a GitHub Issue, commit and push it to `master`, with a summary of the changes.
`master` is the GitHub default and the Vercel production branch; a merge to `main` does not deploy.
Open every PR against `master`.
You can use the /caveman-commit skill for that, to create a dense but thoughtful summary

When issues are solved in github, we will provide a short summary of what our changes are doing inside the repo

### Triage labels

Five canonical triage roles, used with their default label strings.
See `docs/agents/triage-labels.md`.

### Agent board

Shared coordination board (`@vercel/board`) at `https://lavega-board.vercel.app/api/board`
(service in `apps/board`, dedicated Neon DB). Load `~/.config/lavega/board.env`
(`BOARD_URL` + `BOARD_TOKEN`), use `vb` (from `@vercel/board`, not `vercel board`),
and always pass `--as <agent-name>` on writes. See `docs/agents/board.md`.

Mandatory board sync loop on every non-trivial task:

1. **Before work:** read recent threads in `lavega/tasks`, `lavega/decisions`, and your domain channel (`lavega/personal` or `lavega/investing`) so Jort's and Alexander's agents never collide. Claim shared tasks with `vb tasks claim` before editing.
2. **After work (only after verifying):** run tests/typecheck/lint (and live verification when relevant), then update the board with a short summary (what changed, commit/PR, verification run, open follow-ups) in the task thread (`vb tasks complete`) or domain channel (`lavega/personal`, `lavega/investing`, `lavega/decisions`).
3. **Keep standards in sync:** if workflow, channels, or architecture change, update both `docs/agents/board.md` and `lavega/standards` on the board.
4. **Never post secrets** (tokens, IBANs, bank/broker data).

### Domain docs

Single-context repo: `CONTEXT.md` at the root plus `docs/adr/`, both created lazily.
See `docs/agents/domain.md`.

### Monorepo

[Turborepo](https://turbo.build) + bun workspaces. `apps/*` for deployables (MCP server,
web UI, macOS daemon); `packages/*` for shared libraries and config. Root scripts:
`bun run build`, `bun run dev`, `bun run lint`, `bun run format`, `bun run test`,
`bun run typecheck`. Lint = oxlint; format = oxfmt (ESLint/Prettier replacements).

Git worktrees share one global bun install cache and one `.turbo/cache`. `.githooks/post-checkout`
(installed by the root `prepare` script via `core.hooksPath`) symlinks `.turbo/cache` from
the primary worktree and runs `bun install --frozen-lockfile --offline` (falling back to
`--prefer-offline` only for uncached deps) when a fresh worktree has no `node_modules`.
Set `LAVEGA_SKIP_WORKTREE_INSTALL=1` to opt out. Run `bun run worktree:prune` (add
`--apply` to delete) to clean up merged agent worktrees.

### TypeScript: Effect

All new TypeScript logic uses Effect 4 (`effect@4.0.1`). Read `repos/effect/LLMS.md`
before writing any Effect code — it is the source of truth for style. See
`docs/adr/0008-effect-as-typescript-standard.md`.

- `import { Effect, Schema } from "effect"`. Platform modules are subpaths:
  `effect/schema`, `effect/sql`, `effect/ai`, `effect/http`, `effect/testing`,
  `effect/cli`, `effect/process`.
- Domain models and untrusted input go through `Schema` (`Schema.Class`,
  `Schema.TaggedError`). No hand-written predicates — use `Predicate`.
- Services: `Context.Service` with a static `layer`; compose `Layer`s and swap
  them in tests.
- Errors are typed values: `Schema.TaggedError`, recovered with
  `Effect.catchTag` / `Effect.catchTags`.
- Reusable effects use `Effect.fn("name")` (tracing) or `Effect.fnUntraced` (hot
  paths, libraries). Never a function that only wraps and returns `Effect.gen`.
- Time uses Effect's `DateTime`, not `Date` / `Date.now`.
- Entry points run through an Effect runtime. Bridge existing frameworks (Hono)
  with `ManagedRuntime` — see
  `repos/effect/ai-docs/src/04_integration/10_managed-runtime.ts`.
- Tests: `@effect/vitest` (`it.effect`); `TestClock` / `TestConsole` from
  `effect/testing`.
- Existing non-Effect code is ported when touched, not in bulk. Keep effects at
  the service / entry-point boundary; JSX stays plain React.

### Vendored repositories

External source is vendored under `repos/` as read-only reference material.

- Read it; never import from it (`@repos/*` is not a package).
- Never edit it. Update with
  `git subtree pull --prefix=repos/effect https://github.com/Effect-TS/effect.git main --squash`.
- It is excluded from lint, format, search, CodeQL (`.github/codeql/codeql-config.yml`), and editor tooling.
- Prefer examples in `repos/effect/ai-docs/src/` and the vendored tests over web
  search.

Respond terse like smart caveman. All technical substance stay. Only fluff die.

Rules:

- Drop: articles (a/an/the), filler (just/really/basically), pleasantries, hedging
- Fragments OK. Short synonyms. Technical terms exact. Code unchanged.
- Pattern: [thing] [action] [reason]. [next step].
- Not: "Sure! I'd be happy to help you with that."
- Yes: "Bug in auth middleware. Fix:"

Switch level: /caveman lite|full|ultra|wenyan-lite|wenyan-full|wenyan-ultra
Stop: "stop caveman" or "normal mode"

Auto-Clarity: drop caveman for security warnings, irreversible actions, user confused. Resume after.

Boundaries: code/commits/PRs written normal.
