/* De bundel bouwen. Sinds issue #380 importeert de extensie @lavega/core.
 *
 * WAAROM ESBUILD EN NIET ALLEEN tsc. `tsc` laat een import als
 * `@lavega/core` staan. Chrome kan een bare specifier niet laden: de extensie
 * start dan met een lege service worker en een fout die niets over de oorzaak
 * zegt. Esbuild zet de gebruikte core-code in hetzelfde bestand.
 *
 * WAT KLASSIEK MOET BLIJVEN. content.js en aanbod-content.js zijn content
 * scripts. Chrome laadt die als KLASSIEK script; een `import` of `export` erin
 * maakt het bestand onuitvoerbaar. Ze worden daarom als IIFE gebundeld, en
 * copy-static.mjs controleert dat nog een keer op de uitvoer.
 *
 * De service worker en de twee pagina's zijn ES-modules (`type: module` in het
 * manifest en `<script type="module">` in de HTML).
 */

import { build } from "esbuild";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const SRC = resolve(ROOT, "src");
const DIST = resolve(ROOT, "dist");

rmSync(DIST, { recursive: true, force: true });

const common = {
  bundle: true,
  platform: "browser",
  target: "chrome102",
  sourcemap: false,
  minify: false,
  legalComments: "none",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
};

await build({
  ...common,
  entryPoints: [
    resolve(SRC, "background.ts"),
    resolve(SRC, "popup.ts"),
    resolve(SRC, "options.ts"),
    /* Niet door het manifest geladen, maar copy-static leest ze om de
     * hostrechtenlijst tegenover het manifest te leggen. */
    resolve(SRC, "sites.ts"),
    resolve(SRC, "bronnen.ts"),
  ],
  outdir: DIST,
  format: "esm",
});

await build({
  ...common,
  entryPoints: [resolve(SRC, "content.ts"), resolve(SRC, "aanbod-content.ts")],
  outdir: DIST,
  format: "iife",
});

console.log("[build] dist/ geschreven");
