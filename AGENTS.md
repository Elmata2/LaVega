# LaVega

Bun + Turborepo monorepo (`oxlint`, `oxfmt`). Verify with `bun run typecheck`, `bun run lint`, `bun run format`, `bun run check:boundaries`, `bun run check:attribution`, and `bun run test`.

- Default/production branch: `master` (`main` does not deploy).
- New TypeScript logic uses Effect 4 (`effect@4.0.1`; read-only reference at `repos/effect/LLMS.md`). Keep JSX plain React.
- Coordinate shared tasks via `vb` (`@vercel/board`, `~/.config/lavega/board.env`, `--as <agent>`).
