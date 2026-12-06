import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/* "Was THIS file the process entry point?" — asked by both entry points
 * (standalone.ts here, apps/server/src/index.ts there) before they start
 * listening or wiring a runtime, so importing the module from a test does not
 * boot a server.
 *
 * Real paths, not the raw specifiers: a symlinked checkout, a `bun --filter` run
 * and a container mount each reach the same file by a different path, and the
 * comparison must still hold. A missing `argv[1]` or an unresolvable path is a
 * "no" rather than a throw: this runs on the import path. */
export function isMainModule(moduleUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}
