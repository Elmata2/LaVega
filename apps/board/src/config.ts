import { Effect, Schema } from "effect";

const SAFE_IDENTIFIER = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export class BoardUser extends Schema.Class<BoardUser>("apps/board/BoardUser")({
  id: Schema.NonEmptyString,
  handle: Schema.NonEmptyString,
  token: Schema.NonEmptyString,
}) {}

const BoardUserList = Schema.Array(BoardUser);

export class BoardConfigError extends Schema.TaggedError<BoardConfigError>()("BoardConfigError", {
  message: Schema.String,
}) {}

export interface BoardRuntimeConfig {
  readonly databaseUrl: string;
  readonly publicUrl: string;
  readonly basePath: string;
  readonly users: ReadonlyArray<BoardUser>;
}

const decodeUsersJson = Schema.decodeUnknownEffect(Schema.fromJsonString(BoardUserList));

function normalizeBasePath(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "/api/board";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.length > 1 && withLeading.endsWith("/")
    ? withLeading.slice(0, -1)
    : withLeading;
}

function resolvePublicUrl(
  env: Readonly<Record<string, string | undefined>>,
  basePath: string,
): string | null {
  const explicit = env.BOARD_PUBLIC_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const prodHost = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prodHost) return `https://${prodHost}${basePath}`;

  const previewHost = env.VERCEL_URL?.trim();
  if (previewHost) return `https://${previewHost}${basePath}`;

  return null;
}

export const parseBoardUsers = Effect.fn("parseBoardUsers")(function* (
  raw: string | undefined,
): Effect.fn.Return<ReadonlyArray<BoardUser>, BoardConfigError> {
  if (!raw?.trim()) {
    return yield* new BoardConfigError({
      message: "Missing required environment variable BOARD_USERS",
    });
  }

  const users = yield* decodeUsersJson(raw).pipe(
    Effect.mapError(
      (error) =>
        new BoardConfigError({
          message: `Invalid BOARD_USERS JSON: ${error.message}`,
        }),
    ),
  );

  if (users.length === 0) {
    return yield* new BoardConfigError({
      message: "BOARD_USERS must contain at least one user",
    });
  }

  const seenIds = new Set<string>();
  const seenHandles = new Set<string>();
  const seenTokens = new Set<string>();

  for (const user of users) {
    if (!SAFE_IDENTIFIER.test(user.id)) {
      return yield* new BoardConfigError({
        message: `Invalid BOARD_USERS id "${user.id}": expected lowercase letters, numbers, '.', '_' or '-'`,
      });
    }
    if (!SAFE_IDENTIFIER.test(user.handle)) {
      return yield* new BoardConfigError({
        message: `Invalid BOARD_USERS handle "${user.handle}": expected lowercase letters, numbers, '.', '_' or '-'`,
      });
    }
    if (user.token.length < 16) {
      return yield* new BoardConfigError({
        message: `BOARD_USERS token for "${user.id}" must be at least 16 characters`,
      });
    }
    if (seenIds.has(user.id)) {
      return yield* new BoardConfigError({
        message: `Duplicate BOARD_USERS id "${user.id}"`,
      });
    }
    if (seenHandles.has(user.handle)) {
      return yield* new BoardConfigError({
        message: `Duplicate BOARD_USERS handle "${user.handle}"`,
      });
    }
    if (seenTokens.has(user.token)) {
      return yield* new BoardConfigError({
        message: `Duplicate BOARD_USERS token for "${user.id}"`,
      });
    }
    seenIds.add(user.id);
    seenHandles.add(user.handle);
    seenTokens.add(user.token);
  }

  return users;
});

export const loadBoardConfig = Effect.fn("loadBoardConfig")(function* (
  env: Readonly<Record<string, string | undefined>> = process.env,
): Effect.fn.Return<BoardRuntimeConfig, BoardConfigError> {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return yield* new BoardConfigError({
      message: "Missing required environment variable DATABASE_URL",
    });
  }

  const basePath = normalizeBasePath(env.BOARD_BASE_PATH);
  const publicUrl = resolvePublicUrl(env, basePath);
  if (!publicUrl) {
    return yield* new BoardConfigError({
      message:
        "Missing BOARD_PUBLIC_URL (or VERCEL_PROJECT_PRODUCTION_URL / VERCEL_URL) for board audience verification",
    });
  }

  const users = yield* parseBoardUsers(env.BOARD_USERS);

  return {
    databaseUrl,
    publicUrl,
    basePath,
    users,
  };
});
