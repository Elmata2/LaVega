/* Weekly check that MR_NL_TRANSFER ratios still match the Amex NL partner page
 * (ratios only: not min, step or days). Prints one line per difference and exits 1; never edits any file.
 *
 *   tsx scripts/check-transfer-partners.ts */
import { MR_NL_TRANSFER } from "@lavega/core";
import {
  comparePartners,
  describeDifference,
  parsePartnerPage,
} from "./catalog/transferPartnersCheck.js";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";

const res = await fetch(MR_NL_TRANSFER.sourceUrl, {
  headers: { "User-Agent": USER_AGENT },
  redirect: "follow",
  signal: AbortSignal.timeout(30_000),
});
if (!res.ok) {
  console.log(`::warning::fetch failed: HTTP ${res.status} for ${MR_NL_TRANSFER.sourceUrl}`);
  process.exit(1);
}
const found = parsePartnerPage(await res.text());
const diffs = comparePartners(found);
if (diffs.length === 0) {
  console.log(`ok: ${found.length} partner ratios match (stored as of ${MR_NL_TRANSFER.asOf})`);
  process.exit(0);
}
for (const d of diffs) console.log(`::warning::${describeDifference(d)}`);
process.exit(1);
