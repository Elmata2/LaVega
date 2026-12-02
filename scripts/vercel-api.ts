import type { IncomingMessage, ServerResponse } from "node:http";
import { once } from "node:events";
import { Readable } from "node:stream";
import { serverFetch } from "../apps/server/src/index.js";
import { withRuntimeDatabase } from "../apps/investing-server/src/credentialStore.js";

type VercelRequest = IncomingMessage & { body?: unknown };
function requestUrl(req: VercelRequest): string {
  const proto = req.headers["x-forwarded-proto"] ?? "https";
  const host = req.headers.host ?? "localhost";
  return `${proto}://${host}${req.url ?? "/"}`;
}

/**
 * Copy a web body to the Node response chunk by chunk, so SSE still flushes
 * each event.
 *
 * Not `pipeline(Readable.fromWeb(body), res)`: that left eight `close`
 * listeners on `res` per request. Vercel's launcher adds its own, the total
 * reached 11, and Node printed MaxListenersExceededWarning on most requests
 * (#312). This loop adds no `close` listener; the handler's one `onClose` is
 * the only one, and it is removed when the request ends.
 */
async function writeBody(
  body: ReadableStream<Uint8Array>,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) break;
      if (!res.write(value)) await once(res, "drain", { signal });
    }
    if (!signal.aborted) res.end();
  } catch (error) {
    if (!signal.aborted) res.destroy();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    if (signal.aborted) cancel();
  }
}

/* Vercel's Node launcher parses JSON and URL-encoded bodies into `req.body`.
 * It does not parse multipart, so that stream is still intact and must be
 * forwarded as bytes. Rebuilding it from `req.body` sent an empty body with a
 * multipart content type, and `request.formData()` then refused it. */
function isMultipart(contentType: string | undefined): boolean {
  return (contentType ?? "").split(";")[0]?.trim().toLowerCase() === "multipart/form-data";
}

/* A launcher that did buffer the upload exposes the raw bytes; one that left
 * the stream alone hands over the request itself. Both are forwarded untouched. */
function multipartBody(req: VercelRequest): BodyInit {
  const raw =
    Buffer.isBuffer(req.body) || req.body instanceof Uint8Array ? req.body : Readable.toWeb(req);
  return raw as unknown as BodyInit;
}

/* Meta signs the exact bytes it sends and the webhook checks that HMAC, so the
 * bytes must arrive untouched. `JSON.stringify(req.body)` is a re-serialisation:
 * any escape Meta used (its docs name non-ASCII as `\uXXXX`) comes out different
 * and the message fails with 401.
 *
 * The launcher buffers the stream for `req.body`, then replays it through
 * `req.on("data" | "end")` (`restoreBody` in vercel/vercel
 * packages/node/src/serverless-functions/helpers.ts). Collect those events, not
 * `for await`, which reads through `readable` events the launcher does not replay. */
const RAW_BODY_PATHS = new Set(["/api/whatsapp/webhook"]);

function needsRawBody(req: VercelRequest): boolean {
  return RAW_BODY_PATHS.has(new URL(req.url ?? "/", "http://localhost").pathname);
}

/* Rejects when the client goes away mid-body, so a dropped connection cannot
 * hold the function open until the platform timeout. */
function rawBody(req: VercelRequest, signal: AbortSignal): Promise<BodyInit> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) =>
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk),
    );
    req.on("end", () => resolve(Buffer.concat(chunks) as unknown as BodyInit));
    req.on("error", reject);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  const abort = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) abort.abort();
  };
  res.on("close", onClose);
  try {
    await withRuntimeDatabase(async () => {
      const method = req.method ?? "GET";
      const multipart = isMultipart(req.headers["content-type"]);
      const body =
        method === "GET" || method === "HEAD"
          ? undefined
          : multipart
            ? multipartBody(req)
            : needsRawBody(req)
              ? await rawBody(req, abort.signal)
              : JSON.stringify(req.body);
      const init: RequestInit & { duplex?: "half" } = {
        method,
        headers: new Headers(
          Object.entries(req.headers).flatMap<[string, string]>(([key, value]) =>
            value == null ? [] : [[key, Array.isArray(value) ? value.join(",") : value]],
          ),
        ),
        ...(body === undefined ? {} : { body }),
        ...(multipart ? { duplex: "half" as const } : {}),
        signal: abort.signal,
      };
      const response = await serverFetch(new Request(requestUrl(req), init));

      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (response.body) {
        await writeBody(response.body, res, abort.signal);
      } else {
        res.end();
      }
    });
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally {
    res.off("close", onClose);
  }
}
