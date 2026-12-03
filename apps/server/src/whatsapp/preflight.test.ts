import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertAgentConfig, assertWhatsappConfig } from "@lavega/database";
import { afterEach, expect, test } from "vitest";
import {
  formatPreflight,
  isWhatsappChannelConfigured,
  parseEnvFile,
  whatsappPreflight,
  WHATSAPP_CHANNEL_VARS,
} from "./preflight.js";

const GOOD = {
  DATABASE_URL: "postgresql://u:p@h/db",
  LAVEGA_ENCRYPTION_KEY: "ab".repeat(32),
  AGENT_DEDUPE_HMAC_KEY: "cd".repeat(32),
  AGENT_PHONE_HMAC_KEY: "ef".repeat(32),
  CRON_SECRET: "s3cret-value",
  MISTRAL_API_KEY: "mistral-key",
  WHATSAPP_PHONE_NUMBER_ID: "123456789012345",
  WHATSAPP_ACCESS_TOKEN: "EAAG-token",
  WHATSAPP_APP_SECRET: "appsecretvalue",
  WHATSAPP_VERIFY_TOKEN: "verify-me",
  WHATSAPP_TEMPLATE_DAILY: "lavega_daily_notice",
  WHATSAPP_NUMBER_DISPLAY: "+31 6 1234 5678",
};
const statuses = (env: Record<string, string>) =>
  Object.fromEntries(whatsappPreflight(env).map((i) => [i.name, i.status]));

test("a complete environment passes", () => {
  expect(whatsappPreflight(GOOD).every((i) => i.status === "ok")).toBe(true);
});

test("an empty environment reports every variable as missing, by name", () => {
  const items = whatsappPreflight({});
  expect(items.every((i) => i.status === "missing")).toBe(true);
  expect(items.map((i) => i.name)).toContain("WHATSAPP_APP_SECRET");
});

test("blank and whitespace-only values count as missing, as the code trims them", () => {
  const by = statuses({ ...GOOD, WHATSAPP_ACCESS_TOKEN: "   ", WHATSAPP_VERIFY_TOKEN: "" });
  expect(by.WHATSAPP_ACCESS_TOKEN).toBe("missing");
  expect(by.WHATSAPP_VERIFY_TOKEN).toBe("missing");
});

test("malformed values are flagged", () => {
  const by = statuses({
    ...GOOD,
    AGENT_PHONE_HMAC_KEY: "too-short",
    LAVEGA_ENCRYPTION_KEY: "abc",
    WHATSAPP_PHONE_NUMBER_ID: "+31612345678",
    WHATSAPP_TEMPLATE_DAILY: "Lavega Daily",
    WHATSAPP_APP_SECRET: "has space",
  });
  for (const n of [
    "AGENT_PHONE_HMAC_KEY",
    "LAVEGA_ENCRYPTION_KEY",
    "WHATSAPP_PHONE_NUMBER_ID",
    "WHATSAPP_TEMPLATE_DAILY",
    "WHATSAPP_APP_SECRET",
  ])
    expect(by[n]).toBe("malformed");
});

test("the report never contains a value, only names", () => {
  const env = { ...GOOD, WHATSAPP_APP_SECRET: "LEAK-ME secret", AGENT_PHONE_HMAC_KEY: "LEAK-HEX" };
  const out = formatPreflight(whatsappPreflight(env));
  expect(out).not.toContain("LEAK");
  expect(out).not.toContain("EAAG-token");
  expect(out).toContain("WHATSAPP_APP_SECRET");
});

test("optional-in-code variables sit in their own group, and ok lines have no trailing space", () => {
  const items = whatsappPreflight(GOOD);
  expect(items.filter((i) => i.group === "product").map((i) => i.name)).toEqual([
    "MISTRAL_API_KEY",
    "WHATSAPP_NUMBER_DISPLAY",
  ]);
  const out = formatPreflight(whatsappPreflight({ ...GOOD, MISTRAL_API_KEY: "" }));
  expect(out).toContain("Needed for the full product");
  expect(out).toContain("0 required and 1 full-product");
  for (const line of out.split("\n")) expect(line).toBe(line.trimEnd());
});

test("isWhatsappChannelConfigured: every channel variable must be present and well formed", () => {
  expect(isWhatsappChannelConfigured(GOOD)).toBe(true);
  for (const name of WHATSAPP_CHANNEL_VARS)
    expect(isWhatsappChannelConfigured({ ...GOOD, [name]: "" }), name).toBe(false);
  expect(isWhatsappChannelConfigured({ ...GOOD, AGENT_PHONE_HMAC_KEY: "too-short" })).toBe(false);
  expect(isWhatsappChannelConfigured({ ...GOOD, WHATSAPP_TEMPLATE_DAILY: "Lavega Daily" })).toBe(
    false,
  );
  /* The verify token gates only the Meta handshake; the product extras are not required. */
  const bare: Record<string, string | undefined> = { ...GOOD, WHATSAPP_VERIFY_TOKEN: "" };
  delete bare.MISTRAL_API_KEY;
  delete bare.WHATSAPP_NUMBER_DISPLAY;
  expect(isWhatsappChannelConfigured(bare)).toBe(true);
});

test("parseEnvFile reads plain, exported and quoted lines", () => {
  expect(parseEnvFile("A=1\nexport B=\"two words\"\n# c\nC='x'\n")).toEqual({
    A: "1",
    B: "two words",
    C: "x",
  });
});

/* The key rules are copies of packages/database's, which read process.env. They must agree. */
const saved = { ...process.env };
afterEach(() => {
  for (const k of ["LAVEGA_ENCRYPTION_KEY", "AGENT_DEDUPE_HMAC_KEY", "AGENT_PHONE_HMAC_KEY"])
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});
const SAMPLES = [
  "",
  "abc",
  "ab".repeat(32),
  "AB".repeat(32),
  "ab".repeat(31),
  "ab".repeat(33),
  "zz".repeat(32),
  Buffer.alloc(32, 1).toString("base64"),
  Buffer.alloc(31, 1).toString("base64"),
  Buffer.alloc(33, 1).toString("base64"),
  " " + "ab".repeat(32),
];
test.each([
  ["LAVEGA_ENCRYPTION_KEY", () => assertAgentConfig()],
  ["AGENT_DEDUPE_HMAC_KEY", () => assertAgentConfig()],
  ["AGENT_PHONE_HMAC_KEY", () => assertWhatsappConfig()],
] as const)("%s: preflight and the real validator agree on every sample", (name, real) => {
  for (const sample of SAMPLES) {
    // The other key is valid so the real check isolates this one.
    process.env.LAVEGA_ENCRYPTION_KEY = GOOD.LAVEGA_ENCRYPTION_KEY;
    process.env.AGENT_DEDUPE_HMAC_KEY = GOOD.AGENT_DEDUPE_HMAC_KEY;
    process.env.AGENT_PHONE_HMAC_KEY = GOOD.AGENT_PHONE_HMAC_KEY;
    process.env[name] = sample;
    let accepts = true;
    try {
      real();
    } catch {
      accepts = false;
    }
    expect(
      statuses({ ...GOOD, [name]: sample })[name] === "ok",
      `${name} sample #${SAMPLES.indexOf(sample)}`,
    ).toBe(accepts);
  }
});

/* The script: with --from it must look at the file only, never the shell. */
const script = join(import.meta.dirname, "preflight-cli.ts");
const run = (args: string[], env: Record<string, string>) =>
  spawnSync("bunx", ["tsx", script, ...args], {
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
    encoding: "utf8",
  });

test("--from checks only the file: a variable exported in the shell does not count", () => {
  const file = join(mkdtempSync(join(tmpdir(), "wapre-")), "env");
  writeFileSync(file, "DATABASE_URL=postgresql://u:p@h/db\n");
  const res = run([`--from=${file}`], { WHATSAPP_APP_SECRET: "ambient" });
  expect(res.status).toBe(1);
  expect(res.stdout).toMatch(/missing\s+WHATSAPP_APP_SECRET/);
  expect(res.stdout).not.toContain("ambient");
});

test("--from a missing file stops with the script's own error, not node's", () => {
  const res = run(["--from=/nonexistent/wapre.env"], {});
  expect(res.status).toBe(2);
  expect(res.stderr).toContain("whatsapp-preflight: cannot read the env file");
});
