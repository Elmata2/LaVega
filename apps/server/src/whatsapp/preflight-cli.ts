/*
 * Offline check of the WhatsApp environment. Prints variable names and a status,
 * never a value. No network call. Exit 1 when anything is missing or malformed.
 *
 *   bun run whatsapp:preflight -- --from=<env file>   check ONLY the values in that file
 *   bun run whatsapp:preflight                         check the current shell environment
 *
 * Pull values with `vercel env pull <file> --environment=production` (or preview)
 * and delete the file afterwards. The flag is --from, not --env-file: node and tsx
 * intercept --env-file themselves.
 */
import { Console, Data, Effect } from "effect";
import { readFileSync } from "node:fs";
import { formatPreflight, parseEnvFile, whatsappPreflight } from "./preflight.js";

class EnvFileError extends Data.TaggedError("EnvFileError")<{ readonly reason: string }> {}

const loadEnv = (path: string | undefined) =>
  path === undefined
    ? Effect.succeed<Record<string, string | undefined>>({ ...process.env })
    : Effect.try({
        try: () => parseEnvFile(readFileSync(path, "utf8")),
        catch: () => new EnvFileError({ reason: "cannot read the env file given with --from" }),
      });

const main = Effect.gen(function* () {
  const from = process.argv.find((a) => a.startsWith("--from="))?.slice("--from=".length);
  if (from === "") return yield* new EnvFileError({ reason: "--from needs a path" });
  const items = whatsappPreflight(yield* loadEnv(from));
  yield* Console.log(formatPreflight(items));
  return items.every((i) => i.status === "ok") ? 0 : 1;
}).pipe(
  Effect.catchTag("EnvFileError", (e) =>
    Console.error(`whatsapp-preflight: ${e.reason}`).pipe(Effect.as(2)),
  ),
);

process.exit(await Effect.runPromise(main));
