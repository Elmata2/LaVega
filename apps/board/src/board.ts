import { board, type Backend, type Board } from "@vercel/board";
import type { Authenticate } from "@vercel/board/access";
import { postgres } from "@vercel/board/backend-postgres";
import { Effect } from "effect";
import { Pool } from "pg";
import { createBoardAuthenticator } from "./auth.js";
import { createPostgresBlobStore } from "./blobStore.js";
import { loadBoardConfig, type BoardRuntimeConfig, type BoardUser } from "./config.js";
import { createHostedInspector } from "./inspectorGate.js";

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

let cachedRuntime: {
  readonly config: BoardRuntimeConfig;
  readonly board: Board;
  readonly inspector: (request: Request) => Promise<Response>;
} | null = null;

function getProductionRuntime(env: Readonly<Record<string, string | undefined>> = process.env) {
  if (cachedRuntime) return cachedRuntime;

  const config = Effect.runSync(loadBoardConfig(env));
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: 5,
  });

  const backend = postgres({
    pool,
    blob: createPostgresBlobStore(pool),
  });

  const instance = createBoardApp({
    backend,
    users: config.users,
    url: config.publicUrl,
    basePath: config.basePath,
  });

  cachedRuntime = {
    config,
    board: instance,
    inspector: createHostedInspector({
      board: instance,
      users: config.users,
      basePath: "/board",
    }),
  };

  return cachedRuntime;
}

export function getProductionBoard(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Board {
  return getProductionRuntime(env).board;
}

export function getProductionInspector(
  env: Readonly<Record<string, string | undefined>> = process.env,
): (request: Request) => Promise<Response> {
  return getProductionRuntime(env).inspector;
}
