import { createHmac } from "node:crypto";
import { createServer, request } from "node:http";
import { PassThrough } from "node:stream";
import { afterEach, expect, test, vi } from "vitest";

const serverFetch = vi.hoisted(() => vi.fn());
const runtimeScope = vi.hoisted(() => ({ active: false, finished: Promise.resolve() }));
vi.mock("./index.js", () => ({ serverFetch }));
vi.mock("../../investing-server/src/credentialStore.js", () => ({
  withRuntimeDatabase: async (run: () => Promise<unknown>) => {
    runtimeScope.active = true;
    runtimeScope.finished = run().then(() => {
      runtimeScope.active = false;
    });
    await runtimeScope.finished;
  },
}));
import handler from "../../../scripts/vercel-api.js";
import { verifySignature } from "./whatsapp/webhook.js";

const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  vi.resetAllMocks();
});

async function endpoint() {
  const server = createServer((req, res) => {
    void handler(req, res).catch(() => res.destroy());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No server address");
  return `http://127.0.0.1:${address.port}/api/agents/portfolio/conversation`;
}

function timeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Stream did not deliver before completion")),
        1000,
      );
      timer.unref();
    }),
  ]);
}

test("delivers SSE before completion and keeps request database scope through final bytes", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  serverFetch.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(value) {
          controller = value;
          controller.enqueue(encoder.encode('data: {"type":"text-delta","delta":"First"}\n\n'));
        },
      }),
      { headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } },
    ),
  );
  const url = await endpoint();
  const responsePromise = fetch(url);
  try {
    const response = await timeout(responsePromise);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await timeout(reader.read())).value)).toBe(
      'data: {"type":"text-delta","delta":"First"}\n\n',
    );
    expect(runtimeScope.active).toBe(true);
    controller.enqueue(encoder.encode("data: [DONE]\n\n"));
    controller.close();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: [DONE]\n\n");
    expect((await reader.read()).done).toBe(true);
    await timeout(runtimeScope.finished);
    expect(runtimeScope.active).toBe(false);
  } finally {
    try {
      controller.close();
    } catch {
      /* Already completed. */
    }
    await responsePromise.then((response) => response.body?.cancel()).catch(() => {});
  }
});

test.each([
  { status: 401, body: '{"ok":false,"error":"Not logged in"}' },
  { status: 204, body: null },
])("preserves ordinary response status $status, headers, and body", async ({ status, body }) => {
  serverFetch.mockResolvedValue(
    new Response(body, {
      status,
      headers: { "content-type": "application/json", "set-cookie": "session=expired; HttpOnly" },
    }),
  );
  const response = await fetch(await endpoint());
  expect(response.status).toBe(status);
  expect(response.headers.get("set-cookie")).toBe("session=expired; HttpOnly");
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(await response.text()).toBe(body ?? "");
});

/* Vercel's launcher puts its own `close` listeners on each response before the
 * handler runs. Three of them plus the eight that `pipeline(Readable.fromWeb(),
 * res)` added made 11, which printed MaxListenersExceededWarning on most
 * production requests (#312). */
test("one request adds one close listener to the response and no MaxListeners warning", async () => {
  const warnings: Error[] = [];
  const onWarning = (warning: Error) => warnings.push(warning);
  process.on("warning", onWarning);
  let peak = 0;
  let remaining = -1;
  serverFetch.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":true}'));
          controller.close();
        },
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );
  const server = createServer((req, res) => {
    for (let i = 0; i < 3; i++) res.on("close", () => {});
    const add = res.on.bind(res);
    res.on = res.addListener = ((event: string, listener: (...args: unknown[]) => void) => {
      add(event, listener);
      if (event === "close") peak = Math.max(peak, res.listenerCount("close") - 3);
      return res;
    }) as typeof res.on;
    void handler(req, res)
      .then(() => {
        remaining = res.listenerCount("close") - 3;
      })
      .catch(() => res.destroy());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No server address");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/investing/dashboard`);
    expect(await response.text()).toBe('{"ok":true}');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(peak).toBe(1);
    expect(remaining).toBe(0);
    expect(warnings.filter((warning) => warning.name === "MaxListenersExceededWarning")).toEqual(
      [],
    );
  } finally {
    process.off("warning", onWarning);
  }
});

test("client disconnect cancels model response and aborts its request", async () => {
  let upstreamRequest!: Request;
  let cancelled!: () => void;
  const cancelledPromise = new Promise<void>((resolve) => {
    cancelled = resolve;
  });
  serverFetch.mockImplementation(async (req: Request) => {
    upstreamRequest = req;
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("data: start\n\n"));
        },
        cancel() {
          cancelled();
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  });
  const url = await endpoint();
  await timeout(
    new Promise<void>((resolve, reject) => {
      const client = request(url, (response) => {
        response.once("data", () => {
          client.destroy();
          resolve();
        });
      });
      client.on("error", reject);
      client.end();
    }),
  );
  await timeout(cancelledPromise);
  expect(upstreamRequest.signal.aborted).toBe(true);
});

test("forwards a multipart upload as raw bytes", async () => {
  let upstream: Request | undefined;
  serverFetch.mockImplementation(async (request: Request) => {
    upstream = request;
    return new Response("{}", { headers: { "content-type": "application/json" } });
  });

  const form = new FormData();
  form.append("files", new Blob(["Datum,Tijd\n"], { type: "text/csv" }), "Transactions (1).csv");
  form.append("asOf", "2026-11-12");

  const response = await fetch(await endpoint(), { method: "POST", body: form });
  expect(response.status).toBe(200);
  expect(upstream).toBeDefined();

  const received = await upstream!.formData();
  expect(received.get("asOf")).toBe("2026-11-12");
  const file = received.get("files");
  expect(file).toBeInstanceOf(File);
  expect((file as File).name).toBe("Transactions (1).csv");
  expect(await (file as File).text()).toBe("Datum,Tijd\n");
});

/* Copy of `addHelpers` in vercel/vercel packages/node/src/serverless-functions/helpers.ts
 * (`restoreBody`, `readBody`, `addHelpers`): with a content-type the launcher buffers
 * the whole stream, replays it through `req.on("data" | "end")` and `req.read`, and
 * exposes the parsed JSON as `req.body`. */
async function launcherEndpoint() {
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const replay = new PassThrough();
      const on = replay.on.bind(replay);
      const originalOn = req.on.bind(req);
      req.read = replay.read.bind(replay);
      req.on = req.addListener = ((name: string, cb: (...args: unknown[]) => void) =>
        name === "data" || name === "end" ? on(name, cb) : originalOn(name, cb)) as typeof req.on;
      replay.write(body);
      replay.end();
      Object.assign(req, { body: JSON.parse(body.toString("utf8")) });
      await handler(req, res);
    })().catch(() => res.destroy());
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No server address");
  return `http://127.0.0.1:${address.port}`;
}

test("forwards the WhatsApp webhook body byte for byte so the signature still verifies", async () => {
  let received: Uint8Array | undefined;
  serverFetch.mockImplementation(async (request: Request) => {
    received = new Uint8Array(await request.arrayBuffer());
    return new Response(null, { status: 200 });
  });
  /* Meta signs the escaped form: "\u00e9" for non-ASCII, "\/" for a slash. */
  const raw =
    '{"entry":[{"changes":[{"value":{"messages":[{"id":"wamid.a\\/b","text":{"body":"caf\\u00e9 \\u20ac5 a\\/b"}}]}}]}]}';
  const secret = "test-app-secret";
  const signature = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

  const response = await fetch(`${await launcherEndpoint()}/api/whatsapp/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    body: raw,
  });
  expect(response.status).toBe(200);
  expect(new TextDecoder().decode(received)).toBe(raw);
  expect(verifySignature(received!, signature, secret)).toBe(true);
});

test("still rebuilds other JSON bodies from the parsed launcher body", async () => {
  let received = "";
  serverFetch.mockImplementation(async (request: Request) => {
    received = await request.text();
    return new Response(null, { status: 200 });
  });
  await fetch(`${await launcherEndpoint()}/api/agents/portfolio/conversation`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{ "a" : 1 }',
  });
  expect(received).toBe('{"a":1}');
});
