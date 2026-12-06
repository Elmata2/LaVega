/* The ONE place LaVega folds text to a comparable form and escapes it for
 * output. Pure by rule: no I/O, no locale-dependent case or sort. */

/** Accent-, case- and punctuation-insensitive comparison form. `"Café  & Co."`
 *  and `"cafe co"` both become `"cafe co"`. */
export function normalizeComparisonText(raw: string | null | undefined): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The words of `normalizeComparisonText`, without the empty leading/trailing
 *  entries a naive split would leave. */
export function normalizeWords(raw: string | null | undefined): string[] {
  return normalizeComparisonText(raw).split(" ").filter(Boolean);
}

/** A literal string as a regular expression, for building a `RegExp` from user
 *  or vault data without the metacharacters changing its meaning. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Minimal HTML entity escaping for text interpolated into markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON that is safe to inline in a `<script type="application/ld+json">`:
 *  `<` cannot close the tag and the two JS line separators stay escaped. */
export function safeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
