import { createHmac } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { expect, test, vi } from "vitest";
import { sameOriginGuard } from "../sameOrigin.js";
import { registerWhatsappWebhook, type WebhookDeps } from "./webhook.js";

/* The webhook sits behind the same body-limit and same-origin middleware as every
 * other /api route (index.ts). Meta's POST carries no Origin and signs the exact bytes:
 * the middleware must not change what the handler reads or refuse the call. */

process.env.AGENT_PHONE_HMAC_KEY = "44".repeat(32);
const SECRET = "app-secret";
const appendEvent = vi.fn(async () => "stored" as const);
const deps = {
  appSecret: () => SECRET,
  verifyToken: () => "tok",
  lookup: async () => "user-1",
  repository: () => ({ appendEvent, touchInbound: async () => undefined }) as never,
  unlinked: async () => "ignored" as const,
} satisfies WebhookDeps;

const app = new Hono();
app.use("/api/*", bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.body(null, 413) }));
app.use("/api/*", sameOriginGuard([]));
registerWhatsappWebhook(app, deps);

// Non-ASCII on purpose: a re-serialised or re-encoded body would break the HMAC.
const body = JSON.stringify({
  entry: [
    {
      changes: [
        {
          value: {
            messages: [
              {
                id: "wamid.guards",
                from: "31612345678",
                timestamp: "1700000000",
                type: "text",
                text: { body: 'Wat gaf ik uit? é€  "x"' },
              },
            ],
          },
        },
      ],
    },
  ],
});
const sig = (b: string) => `sha256=${createHmac("sha256", SECRET).update(b).digest("hex")}`;

test("a Meta-shaped POST (no Origin, signed raw bytes) passes the shared middleware", async () => {
  const res = await app.request("/api/whatsapp/webhook", {
    method: "POST",
    headers: { "x-hub-signature-256": sig(body), "content-type": "application/json" },
    body,
  });
  expect(res.status).toBe(200);
  expect(appendEvent).toHaveBeenCalledTimes(1);
});

test("the handshake GET passes the shared middleware and echoes the challenge", async () => {
  const res = await app.request(
    "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=12345",
  );
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("12345");
});

test("a GET with the env unset and a GET with the wrong token are both 403 (indistinguishable by design)", async () => {
  const wrong = await app.request(
    "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1",
  );
  expect(wrong.status).toBe(403);
  const unset = new Hono();
  registerWhatsappWebhook(unset, { ...deps, verifyToken: () => undefined });
  const res = await unset.request(
    "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=1",
  );
  expect(res.status).toBe(403);
});
