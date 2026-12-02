import { board, type Backend, type Board } from "@vercel/board";
import type { Authenticate } from "@vercel/board/access";
import { postgres } from "@vercel/board/backend-postgres";
import { Effect } from "effect";
import { Pool } from "pg";
import { createBoardAuthenticator } from "./auth.js";
import { createPostgresBlobStore } from "./blobStore.js";
import { loadBoardConfig, type BoardUser } from "./config.js";

export interface CreateBoardAppOptions {
  readonly backend: Backend;
  readonly users: ReadonlyArray<BoardUser>;
  readonly url: string;
  readonly basePath?: string;
  readonly streamMaxMs?: number;
  readonly fallbackAuthenticate?: Authenticate;
}

export function createBoardApp(options: CreateBoardAppOptions): Board {
  return board({
    backend: options.backend,
    authenticate: createBoardAuthenticator(options.users, options.fallbackAuthenticate),
    url: options.url,
    basePath: options.basePath ?? "/api/board",
    streamMaxMs: options.streamMaxMs ?? 50_000,
  });
}

let cachedBoard: Board | null = null;

export function getProductionBoard(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Board {
  if (cachedBoard) return cachedBoard;

  const config = Effect.runSync(loadBoardConfig(env));
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: 5,
  });

  const backend = postgres({
    pool,
    blob: createPostgresBlobStore(pool),
  });

  cachedBoard = createBoardApp({
    backend,
    users: config.users,
    url: config.publicUrl,
    basePath: config.basePath,
  });

  return cachedBoard;
}
