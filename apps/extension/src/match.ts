/* Eén ontleding van een Chrome-matchpatroon, voor alles wat moet weten waar we
 * mogen kijken. Puur: geen DOM, geen `chrome.*`.
 *
 * Het matchpatroon zegt waar we TOESTEMMING voor vroegen, niet welke pagina ons
 * aanspreekt. Daarom wordt het hier uit elkaar getrokken en toetst elke
 * aanroeper zelf de drie eisen: https, geen poort, host letterlijk gelijk en het
 * pad begint met het vaste stuk. */

/** Een matchpatroon uit elkaar getrokken: het hostdeel en het VASTE stuk pad dat
 *  ervoor staat.
 *
 *  Geeft `null` bij alles wat geen precies aanwijsbare plek is: een
 *  wildcard-subdomein (`https://*.ikea.com/*`), een ander schema dan https, of
 *  een patroon zonder `*` aan het eind. Een kaal domein (`https://www.ikea.com/*`)
 *  komt er wél uit, maar met padPrefix `/` — en dat is precies waar
 *  `padIsSpecifiek` op afgaat. */
export function ontleedMatch(match: string): { host: string; padPrefix: string } | null {
  const m = /^https:\/\/([a-z0-9.-]+)(\/[^*]*)\*$/.exec(match);
  if (!m) return null;
  return { host: m[1]!.toLowerCase(), padPrefix: m[2]! };
}

/** Wijst dit patroon een deel van een site aan, of de hele site? `/` is de hele
 *  site en telt dus niet als pad. */
export function padIsSpecifiek(match: string): boolean {
  const d = ontleedMatch(match);
  return d !== null && d.padPrefix.length > 1;
}
