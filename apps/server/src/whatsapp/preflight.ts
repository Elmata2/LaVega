import { Schema } from "effect";

/* Offline config check for the WhatsApp channel. Reports variable NAMES and a
 * status only: never a value, not even a prefix or a length. Makes no network call.
 *
 * The three key rules mirror packages/database (agent.ts, crypto.ts), which read
 * process.env and cannot take an env object; preflight.test.ts fails when a copy and
 * the real validator disagree. */

export type PreflightStatus = "ok" | "missing" | "malformed";
/** `required`: the channel does not work without it. `product`: optional in code, needed for the full product. */
export type PreflightGroup = "required" | "product";
export type PreflightItem = {
  name: string;
  group: PreflightGroup;
  status: PreflightStatus;
  hint: string;
};

type Env = Readonly<Record<string, string | undefined>>;
type Rule = {
  name: string;
  group: PreflightGroup;
  hint: string;
  trimmed: boolean;
  schema: Schema.Schema<string>;
};

const text = (re: RegExp) => Schema.String.check(Schema.isPattern(re));
const HEX64 = text(/^[0-9a-f]{64}$/i);
const NO_SPACE = text(/^\S+$/);
const BASE64_32 = Schema.String.check(
  Schema.makeFilter((v: string) => Buffer.from(v, "base64").length === 32),
);

const rule = (
  name: string,
  group: PreflightGroup,
  hint: string,
  schema: Schema.Schema<string>,
  trimmed = true,
): Rule => ({ name, group, hint, schema, trimmed });

const RULES: readonly Rule[] = [
  rule("DATABASE_URL", "required", "a postgres connection string", text(/^postgres(ql)?:\/\//)),
  rule(
    "LAVEGA_ENCRYPTION_KEY",
    "required",
    "64 hex characters, or base64 of 32 bytes",
    Schema.Union([HEX64, BASE64_32]),
    false,
  ),
  rule(
    "AGENT_DEDUPE_HMAC_KEY",
    "required",
    "64 hex characters (openssl rand -hex 32)",
    HEX64,
    false,
  ),
  rule(
    "AGENT_PHONE_HMAC_KEY",
    "required",
    "64 hex characters (openssl rand -hex 32)",
    HEX64,
    false,
  ),
  rule("CRON_SECRET", "required", "a long random string without spaces", NO_SPACE),
  rule(
    "WHATSAPP_PHONE_NUMBER_ID",
    "required",
    "digits only (the phone number ID, not the phone number)",
    text(/^\d{5,30}$/),
  ),
  rule("WHATSAPP_ACCESS_TOKEN", "required", "system-user token, no spaces", NO_SPACE),
  rule("WHATSAPP_APP_SECRET", "required", "Meta app secret, no spaces", NO_SPACE),
  rule(
    "WHATSAPP_VERIFY_TOKEN",
    "required",
    "your own random string, same as in the Meta console, no spaces",
    NO_SPACE,
  ),
  rule(
    "WHATSAPP_TEMPLATE_DAILY",
    "required",
    "template name: lowercase letters, digits, underscores",
    text(/^[a-z0-9_]{1,512}$/),
  ),
  rule(
    "MISTRAL_API_KEY",
    "product",
    "without it WhatsApp questions are stored but never answered",
    NO_SPACE,
  ),
  rule(
    "WHATSAPP_NUMBER_DISPLAY",
    "product",
    "without it the app shows no number to message",
    Schema.String.check(Schema.makeFilter((v: string) => v.replace(/\D/g, "").length >= 8)),
  ),
];

export function whatsappPreflight(env: Env): PreflightItem[] {
  return RULES.map(({ name, group, hint, trimmed, schema }) => {
    const raw = env[name];
    const value = trimmed ? raw?.trim() : raw;
    const status: PreflightStatus = !value
      ? "missing"
      : Schema.is(schema)(value)
        ? "ok"
        : "malformed";
    return { name, group, status, hint };
  });
}

/* Everything the channel needs for BOTH linking and sending. `WHATSAPP_VERIFY_TOKEN` is
 * absent on purpose: it gates only the Meta webhook handshake, not what the app offers.
 * `WHATSAPP_NUMBER_DISPLAY` and `MISTRAL_API_KEY` are product extras, not required. */
export const WHATSAPP_CHANNEL_VARS = [
  "AGENT_PHONE_HMAC_KEY",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_TEMPLATE_DAILY",
] as const;

/** True only when every channel variable is present and well formed: no name, no value. */
export function isWhatsappChannelConfigured(env: Env = process.env): boolean {
  const status = new Map(whatsappPreflight(env).map((i) => [i.name, i.status]));
  return WHATSAPP_CHANNEL_VARS.every((name) => status.get(name) === "ok");
}

const TITLES: Record<PreflightGroup, string> = {
  required: "Required for the channel to work",
  product: "Needed for the full product (optional in code)",
};

/** Lines for a terminal: names and status only, no trailing spaces. */
export function formatPreflight(items: readonly PreflightItem[]): string {
  const width = Math.max(...items.map((i) => i.name.length));
  const out: string[] = [];
  for (const group of ["required", "product"] as const) {
    out.push(TITLES[group]);
    for (const i of items.filter((x) => x.group === group))
      out.push(
        i.status === "ok"
          ? `  ok        ${i.name}`
          : `  ${i.status.padEnd(9)} ${i.name.padEnd(width)}  ${i.hint}`,
      );
    out.push("");
  }
  const bad = (g: PreflightGroup) => items.filter((i) => i.group === g && i.status !== "ok").length;
  out.push(
    bad("required") + bad("product") === 0
      ? "All WhatsApp variables present and well formed."
      : `${bad("required")} required and ${bad("product")} full-product variable(s) need attention.`,
  );
  return out.join("\n");
}

/** `KEY=value` lines, optional `export` and quotes; anything else is ignored. */
export function parseEnvFile(content: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const quoted = /^(["'])(.*)\1$/.exec(m[2]!.trim());
    env[m[1]!] = quoted ? quoted[2]! : m[2]!.trim();
  }
  return env;
}
