import { sentryOptions } from "@lavega/core";

type BrowserEnv = { VITE_SENTRY_DSN?: string; MODE?: string };

/* The Sentry browser SDK is only needed once a DSN is configured, and even then
 * only for error reporting, not first paint. Importing it dynamically keeps it
 * out of the entry chunk; the caller fires this and does not await it. */
export async function initWebSentry(env: BrowserEnv = import.meta.env): Promise<boolean> {
  const options = sentryOptions({ dsn: env.VITE_SENTRY_DSN, environment: env.MODE, app: "web" });
  if (!options) return false;
  const { init } = await import("@sentry/browser");
  init(options);
  return true;
}
