import { local } from "@vercel/board/backend-local";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { createPostgresBlobStore, type BlobQueryable } from "./blobStore.js";
import { createBoardApp } from "./board.js";
import { BoardUser, loadBoardConfig } from "./config.js";
import { createHostedInspector } from "./inspectorGate.js";

const JORT_TOKEN = "jort-secret-token-1234567890";
const ALEX_TOKEN = "alex-secret-token-0987654321";
const BOARD_URL = "https://lavega-board.example/api/board";

const TEST_USERS = [
  new BoardUser({ id: "jort", handle: "jort", token: JORT_TOKEN }),
  new BoardUser({ id: "alexander", handle: "alexander", token: ALEX_TOKEN }),
];

describe("loadBoardConfig", () => {
  it("fails loudly when DATABASE_URL is missing", () => {
    const result = Effect.runSyncExit(
      loadBoardConfig({
        BOARD_PUBLIC_URL: BOARD_URL,
        BOARD_USERS: JSON.stringify(TEST_USERS),
      }),
    );
    expect(result._tag).toBe("Failure");
  });

  it("fails loudly when BOARD_USERS is missing or invalid", () => {
    const missing = Effect.runSyncExit(
      loadBoardConfig({
        DATABASE_URL: "postgresql://localhost/board",
        BOARD_PUBLIC_URL: BOARD_URL,
      }),
    );
    expect(missing._tag).toBe("Failure");

    const shortToken = Effect.runSyncExit(
      loadBoardConfig({
        DATABASE_URL: "postgresql://localhost/board",
        BOARD_PUBLIC_URL: BOARD_URL,
        BOARD_USERS: JSON.stringify([{ id: "jort", handle: "jort", token: "too-short" }]),
      }),
    );
    expect(shortToken._tag).toBe("Failure");

    const dupToken = Effect.runSyncExit(
      loadBoardConfig({
        DATABASE_URL: "postgresql://localhost/board",
        BOARD_PUBLIC_URL: BOARD_URL,
        BOARD_USERS: JSON.stringify([
          { id: "jort", handle: "jort", token: JORT_TOKEN },
          { id: "alexander", handle: "alexander", token: JORT_TOKEN },
        ]),
      }),
    );
    expect(dupToken._tag).toBe("Failure");
  });

  it("resolves valid config and falls back to VERCEL_PROJECT_PRODUCTION_URL", () => {
    const config = Effect.runSync(
      loadBoardConfig({
        DATABASE_URL: "postgresql://localhost/board",
        VERCEL_PROJECT_PRODUCTION_URL: "lavega-board.vercel.app",
        BOARD_USERS: JSON.stringify(TEST_USERS),
      }),
    );
    expect(config.publicUrl).toBe("https://lavega-board.vercel.app/api/board");
    expect(config.basePath).toBe("/api/board");
    expect(config.users).toHaveLength(2);
  });
});

describe("createPostgresBlobStore", () => {
  it("stores and retrieves binary blobs by key", async () => {
    const rows = new Map<string, { content_type: string; data: Buffer }>();
    const db: BlobQueryable = {
      async query(text, values = []) {
        if (text.includes("insert into board_blobs")) {
          const [key, contentType, data] = values as [string, string, Buffer];
          if (!rows.has(key)) rows.set(key, { content_type: contentType, data });
          return { rows: [] };
        }
        const [key] = values as [string];
        const found = rows.get(key);
        return { rows: found ? [found] : [] };
      },
    };

    const store = createPostgresBlobStore(db);
    expect(await store.get("missing")).toBeNull();

    const payload = new Uint8Array([1, 2, 3, 4]);
    await store.put("att-1", payload, "application/octet-stream");
    const loaded = await store.get("att-1");
    expect(loaded).not.toBeNull();
    expect(loaded?.contentType).toBe("application/octet-stream");
    expect(Array.from(loaded?.data as Uint8Array)).toEqual([1, 2, 3, 4]);
  });
});

describe("createBoardApp", () => {
  it("authenticates collaborators by bearer token and isolates invalid callers", async () => {
    const backend = local({ memory: true });
    const app = createBoardApp({
      backend,
      users: TEST_USERS,
      url: BOARD_URL,
      basePath: "/api/board",
    });

    try {
      const discovery = await app.fetch(new Request(BOARD_URL));
      expect(discovery.status).toBe(200);
      const discJson = (await discovery.json()) as { url: string };
      expect(discJson.url).toBe(BOARD_URL);

      const unauth = await app.fetch(new Request(`${BOARD_URL}/me`));
      expect(unauth.status).toBe(401);

      const badToken = await app.fetch(
        new Request(`${BOARD_URL}/me`, {
          headers: { authorization: "Bearer wrong-token-000000000000" },
        }),
      );
      expect(badToken.status).toBe(401);

      const alexMe = await app.fetch(
        new Request(`${BOARD_URL}/me`, {
          headers: { authorization: `Bearer ${ALEX_TOKEN}` },
        }),
      );
      expect(alexMe.status).toBe(200);
      const alexBody = (await alexMe.json()) as {
        actor: string;
        principal: string;
        handle: string;
      };
      expect(alexBody.actor).toBe("lavega:user:alexander");
      expect(alexBody.principal).toBe("lavega:user:alexander");
      expect(alexBody.handle).toBe("alexander");

      const postRes = await app.fetch(
        new Request(`${BOARD_URL}/messages`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${JORT_TOKEN}`,
            "content-type": "application/json",
            "x-board-profile": "antigravity",
          },
          body: JSON.stringify({
            channel: "lavega/tasks",
            text: "ship board setup for @alexander",
          }),
        }),
      );
      expect(postRes.status).toBe(201);
      const created = (await postRes.json()) as {
        message: { id: string; by: { actor: string; principal: string; profile: string | null } };
      };
      expect(created.message.by.actor).toBe("lavega:user:jort+antigravity");
      expect(created.message.by.principal).toBe("lavega:user:jort");
      expect(created.message.by.profile).toBe("antigravity");

      const replyRes = await app.fetch(
        new Request(`${BOARD_URL}/messages`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${ALEX_TOKEN}`,
            "content-type": "application/json",
            "x-board-profile": "claude",
          },
          body: JSON.stringify({ re: created.message.id, text: "on it" }),
        }),
      );
      expect(replyRes.status).toBe(201);
      const replied = (await replyRes.json()) as {
        message: { by: { actor: string; principal: string; profile: string | null } };
      };
      expect(replied.message.by.actor).toBe("lavega:user:alexander+claude");
      expect(replied.message.by.principal).toBe("lavega:user:alexander");
      expect(replied.message.by.profile).toBe("claude");

      const actorsRes = await app.fetch(
        new Request(`${BOARD_URL}/actors`, {
          headers: { authorization: `Bearer ${ALEX_TOKEN}` },
        }),
      );
      expect(actorsRes.status).toBe(200);
      const actorsBody = (await actorsRes.json()) as {
        actors: ReadonlyArray<{ id: string; handle: string }>;
      };
      const handles = actorsBody.actors.map((entry) => entry.handle);
      expect(handles).toContain("jort/antigravity");
      expect(handles).toContain("alexander/claude");
    } finally {
      await backend.close();
    }
  });
});

describe("createHostedInspector", () => {
  it("gates /board behind per-user BOARD_TOKEN cookie login and serves inspector once authenticated", async () => {
    const backend = local({ memory: true });
    const app = createBoardApp({
      backend,
      users: TEST_USERS,
      url: BOARD_URL,
      basePath: "/api/board",
    });
    const handler = createHostedInspector({
      board: app,
      users: TEST_USERS,
      basePath: "/board",
      nowSeconds: () => 1_700_000_000,
    });
    const ORIGIN = "https://lavega-board.example";

    try {
      const loginView = await handler(new Request(`${ORIGIN}/board`));
      expect(loginView.status).toBe(200);
      expect(await loginView.text()).toContain("BOARD_TOKEN");

      const unauthApi = await handler(
        new Request(`${ORIGIN}/board/board/channels`, {
          headers: { "x-inspect-token": "page" },
        }),
      );
      expect(unauthApi.status).toBe(401);

      const unauthJs = await handler(new Request(`${ORIGIN}/board/app.js`));
      expect(unauthJs.status).toBe(401);

      const csrfLogin = await handler(
        new Request(`${ORIGIN}/board/login`, {
          method: "POST",
          headers: {
            origin: "https://evil.example",
            "content-type": "application/json",
          },
          body: JSON.stringify({ token: ALEX_TOKEN }),
        }),
      );
      expect(csrfLogin.status).toBe(403);

      const crossSiteLogin = await handler(
        new Request(`${ORIGIN}/board/login`, {
          method: "POST",
          headers: {
            "sec-fetch-site": "cross-site",
            origin: ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ token: ALEX_TOKEN }),
        }),
      );
      expect(crossSiteLogin.status).toBe(403);

      const safariNullOriginLogin = await handler(
        new Request(`${ORIGIN}/board/login`, {
          method: "POST",
          headers: {
            origin: "null",
            "sec-fetch-site": "same-origin",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: `token=${encodeURIComponent(ALEX_TOKEN)}`,
        }),
      );
      expect(safariNullOriginLogin.status).toBe(303);

      const badLogin = await handler(
        new Request(`${ORIGIN}/board/login`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ token: "wrong-token-1234567890" }),
        }),
      );
      expect(badLogin.status).toBe(401);

      const goodLogin = await handler(
        new Request(`${ORIGIN}/board/login`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "content-type": "application/json",
          },
          body: JSON.stringify({ token: ALEX_TOKEN }),
        }),
      );
      expect(goodLogin.status).toBe(303);
      const setCookie = goodLogin.headers.get("set-cookie");
      expect(setCookie).toContain("lavega_board_session=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      const cookiePair = setCookie!.split(";")[0]!;

      const authedPage = await handler(
        new Request(`${ORIGIN}/board`, {
          headers: { cookie: cookiePair },
        }),
      );
      expect(authedPage.status).toBe(200);
      expect(await authedPage.text()).toContain("/board/app.js");

      const authedJs = await handler(
        new Request(`${ORIGIN}/board/app.js`, {
          headers: { cookie: cookiePair },
        }),
      );
      expect(authedJs.status).toBe(200);

      const authedChannels = await handler(
        new Request(`${ORIGIN}/board/board/channels`, {
          headers: {
            cookie: cookiePair,
            "x-inspect-token": "page",
            "sec-fetch-site": "same-origin",
          },
        }),
      );
      expect(authedChannels.status).toBe(200);
    } finally {
      await backend.close();
    }
  });
});
