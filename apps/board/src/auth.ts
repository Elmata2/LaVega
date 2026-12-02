import { createHash, timingSafeEqual } from "node:crypto";
import { oidcTokens, type Authenticate, type HostPrincipal } from "@vercel/board/access";
import type { BoardUser } from "./config.js";

interface IndexedUser {
  readonly id: string;
  readonly handle: string;
  readonly tokenDigest: Buffer;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function createTokenMatcher(
  users: ReadonlyArray<BoardUser>,
): (credential: string | null) => HostPrincipal | null {
  const indexed: ReadonlyArray<IndexedUser> = users.map((user) => ({
    id: user.id,
    handle: user.handle,
    tokenDigest: sha256(user.token),
  }));

  return (credential) => {
    if (!credential) return null;
    const candidate = sha256(credential);
    let matched: IndexedUser | null = null;
    for (const entry of indexed) {
      if (timingSafeEqual(candidate, entry.tokenDigest)) {
        matched = entry;
      }
    }
    if (!matched) return null;
    return {
      id: `lavega:user:${matched.id}`,
      kind: "person",
      handle: matched.handle,
    };
  };
}

export function createBoardAuthenticator(
  users: ReadonlyArray<BoardUser>,
  fallback: Authenticate = oidcTokens(),
): Authenticate {
  const matchToken = createTokenMatcher(users);

  return async (request) => {
    const matched = matchToken(request.credential);
    if (matched) return matched;
    return fallback(request);
  };
}
