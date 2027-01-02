import { createHash } from "node:crypto";

/* Minimal WhatsApp Cloud API client. Only what the agent sends: a template (the
 * proactive daily message), free text inside the 24 h window, and reply
 * buttons. Never logs a number, a text or an API response body. */

export const GRAPH_VERSION = "v27.0";
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export class WindowClosedError extends Error {
  constructor() {
    super("The 24 h WhatsApp window is closed; use a template");
    this.name = "WindowClosedError";
  }
}

export class WhatsAppSendError extends Error {
  /* `code` is Meta's numeric error code from the error body, when there is one. Only the number
   * is kept, never the body or its message. `subcode` is Meta's finer reason (463 expired, 467
   * no longer valid). `tokenMark` is set only when Meta refuses the token: see tokenFingerprint. */
  constructor(
    readonly status: number,
    readonly code?: number,
    readonly subcode?: number,
    readonly tokenMark?: string,
  ) {
    super(`WhatsApp send failed with status ${status}`);
    this.name = "WhatsAppSendError";
  }
}

/** Meta's code for an access token it does not accept. */
const TOKEN_REFUSED = 190;

/** First 8 hex characters of the token's SHA-256: enough to see whether the token in use is the one
 *  you hold, useless for recovering it. Same as `printf %s "$T" | shasum -a 256 | cut -c1-8`. */
export const tokenFingerprint = (token: string): string =>
  createHash("sha256").update(token).digest("hex").slice(0, 8);

/** A read receipt is a nicety: a slow Meta may not hold up the answer longer than this. */
const READ_TIMEOUT_MS = 3000;

/** An answer (text or buttons) that takes longer fails. It may still have arrived: the reply path
 *  does not send again. The daily template has no limit: its timeout would be an unknown result, and
 *  channel.ts reads a throw as "not sent", which releases the day and repeats the message. */
const SEND_TIMEOUT_MS = 10_000;

export type WhatsAppEnv = { phoneNumberId: string; accessToken: string };

export type WhatsAppClient = {
  /** Blue ticks on the user's message. `typing` also shows the three dots, until the next
   *  message or 25 seconds (Meta's limit): only pass it when an answer follows. */
  markRead(wamid: string, typing: boolean): Promise<void>;
  sendTemplate(
    to: string,
    name: string,
    lang: "nl" | "en",
    vars: string[],
  ): Promise<{ wamid: string }>;
  sendText(
    to: string,
    text: string,
    windowOpenAt: number | null,
    now: number,
  ): Promise<{ wamid: string }>;
  sendButtons(
    to: string,
    text: string,
    buttons: { id: string; title: string }[],
  ): Promise<{ wamid: string }>;
};

export function createWhatsAppClient(env: WhatsAppEnv, fetchImpl: typeof fetch): WhatsAppClient {
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(env.phoneNumberId)}/messages`;

  async function request(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as {
        error?: { code?: unknown; error_subcode?: unknown };
      } | null;
      const code = failure?.error?.code;
      const subcode = failure?.error?.error_subcode;
      throw new WhatsAppSendError(
        response.status,
        typeof code === "number" ? code : undefined,
        typeof subcode === "number" ? subcode : undefined,
        code === TOKEN_REFUSED ? tokenFingerprint(env.accessToken) : undefined,
      );
    }
    return response;
  }

  async function post(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ wamid: string }> {
    const response = await request({ recipient_type: "individual", ...payload }, signal);
    const json = (await response.json().catch(() => null)) as {
      messages?: { id?: unknown }[];
    } | null;
    const id = json?.messages?.[0]?.id;
    if (typeof id !== "string" || id === "") throw new WhatsAppSendError(response.status);
    return { wamid: id };
  }

  return {
    async markRead(wamid, typing) {
      await request(
        {
          status: "read",
          message_id: wamid,
          ...(typing ? { typing_indicator: { type: "text" } } : {}),
        },
        AbortSignal.timeout(READ_TIMEOUT_MS),
      );
    },
    sendTemplate: (to, name, lang, vars) =>
      post({
        to,
        type: "template",
        template: {
          name,
          language: { code: lang },
          ...(vars.length > 0
            ? {
                components: [
                  { type: "body", parameters: vars.map((text) => ({ type: "text", text })) },
                ],
              }
            : {}),
        },
      }),
    async sendText(to, text, windowOpenAt, now) {
      if (windowOpenAt === null || now - windowOpenAt >= WINDOW_MS) throw new WindowClosedError();
      return post(
        { to, type: "text", text: { body: text, preview_url: false } },
        AbortSignal.timeout(SEND_TIMEOUT_MS),
      );
    },
    sendButtons: (to, text, buttons) =>
      post(
        {
          to,
          type: "interactive",
          interactive: {
            type: "button",
            body: { text },
            action: {
              buttons: buttons
                .slice(0, 3)
                .map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })),
            },
          },
        },
        AbortSignal.timeout(SEND_TIMEOUT_MS),
      ),
  };
}

/** `markRead` that never rejects: a lost receipt must not cost the user their answer. */
export async function showRead(
  client: WhatsAppClient,
  wamid: string,
  typing: boolean,
): Promise<void> {
  try {
    await client.markRead(wamid, typing);
  } catch (error) {
    console.log(
      JSON.stringify({
        event: "whatsapp.read_failed",
        kind: (error as Error)?.name,
        ...(error instanceof WhatsAppSendError ? { status: error.status, code: error.code } : {}),
      }),
    );
  }
}

/** The client from the environment, or null while the channel is not configured. */
export function whatsappClientFromEnv(fetchImpl: typeof fetch = fetch): WhatsAppClient | null {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  if (!phoneNumberId || !accessToken) return null;
  return createWhatsAppClient({ phoneNumberId, accessToken }, fetchImpl);
}
