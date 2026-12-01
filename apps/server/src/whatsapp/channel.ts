import type { RenderedMessage } from "@lavega/core";
import type { createAgentRepository } from "@lavega/database";
import { whatsappClientFromEnv, WhatsAppSendError, type WhatsAppClient } from "./client.js";
import { WHATSAPP_COPY } from "./copy.js";

/* The WhatsApp channel of the instinct agent. Proactive = one approved utility
 * template with no variables (fixed generic text, like push), so no counterparty
 * name, amount or date from the user's data reaches Meta or a lock screen. The
 * number is read from the encrypted link, held in memory for this call, and
 * never logged. Never throws. */

type Repo = Pick<ReturnType<typeof createAgentRepository>, "getLink" | "appendEvent" | "unlink">;

/* A phone number can be given to someone else. A link is permanent, so one that has seen no
 * message from the user for this long (counted from the later of linking and the last inbound
 * message) stops receiving the daily figures: it is removed and the user is told in the feed. */
export const LINK_MAX_IDLE_DAYS = 90;
const DAY_MS = 86_400_000;

export function isWhatsappLinkExpired(
  link: { linkedAt: string; lastInboundAt: string | null },
  nowMs: number,
): boolean {
  const lastSeen = Math.max(
    Date.parse(link.linkedAt) || 0,
    link.lastInboundAt ? Date.parse(link.lastInboundAt) || 0 : 0,
  );
  return lastSeen > 0 && nowMs - lastSeen > LINK_MAX_IDLE_DAYS * DAY_MS;
}

/* Meta error 132001: the template does not exist in the requested language, or is not approved
 * there (https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes). */
const TEMPLATE_MISSING_CODE = 132001;

export async function sendWhatsAppDaily(
  _userId: string,
  _msg: RenderedMessage,
  locale: "nl" | "en",
  repo: Repo,
  deps: { client?: WhatsAppClient | null; now?: () => number } = {},
): Promise<"sent" | "failed"> {
  const template = process.env.WHATSAPP_TEMPLATE_DAILY?.trim();
  const client = deps.client === undefined ? whatsappClientFromEnv() : deps.client;
  if (!template || !client) return "failed";

  let wamid: string;
  let fallbackTried = false;
  try {
    const link = await repo.getLink();
    if (!link) return "failed";
    if (isWhatsappLinkExpired(link, deps.now?.() ?? Date.now())) {
      /* Notice first: its dedupe key makes a retry after a failed unlink store nothing twice. */
      await repo.appendEvent({
        id: crypto.randomUUID(),
        channel: "feed",
        type: "message",
        body: { text: WHATSAPP_COPY[locale].linkExpired },
        dedupeKey: ["wa-link-expired", link.linkedAt],
      });
      await repo.unlink();
      return "failed";
    }
    /* The Cloud API takes the number as digits only. Zero template parameters:
     * the template itself carries the fixed generic notice in the user's locale. */
    const to = link.phone.replace(/\D/g, "");
    try {
      ({ wamid } = await client.sendTemplate(to, template, locale, []));
    } catch (error) {
      if (!(error instanceof WhatsAppSendError) || error.code !== TEMPLATE_MISSING_CODE)
        throw error;
      /* One retry in the other language. The notice is generic in both, so the same data leaves. */
      const used = locale === "nl" ? "en" : "nl";
      fallbackTried = true;
      ({ wamid } = await client.sendTemplate(to, template, used, []));
      console.log(
        JSON.stringify({
          event: "instinct.whatsapp_template_language_fallback",
          requested: locale,
          used,
        }),
      );
    }
  } catch (error) {
    /* Event name, error name, HTTP status, Meta error code and the fallback flag: numbers and
     * booleans only, never the number, text, params or response body. */
    const { status, code } = error as { status?: unknown; code?: unknown };
    console.log(
      JSON.stringify({
        event: "instinct.whatsapp_failed",
        kind: error instanceof Error ? error.name : "UnknownError",
        ...(typeof status === "number" ? { status } : {}),
        ...(typeof code === "number" ? { code } : {}),
        ...(fallbackTried ? { fallbackTried } : {}),
      }),
    );
    return "failed";
  }
  /* The message is out: a lost record must not turn it into a failure. */
  await repo
    .appendEvent({
      id: crypto.randomUUID(),
      channel: "whatsapp",
      type: "message",
      body: { text: WHATSAPP_COPY[locale].dailyNotice, meta: { direction: "out" } },
      dedupeKey: `wa-out:${wamid}`,
    })
    .catch(() => undefined);
  return "sent";
}
