import { DateTime, Schema } from "effect";
import type { InsiderTrade, UpcomingEarnings } from "@lavega/core";

/** SEC asks every automated client to identify itself. A missing contact is a
 *  compliance problem, not a cosmetic header. */
export const DEFAULT_SEC_USER_AGENT = "LaVega research (jortwiebrens4@gmail.com)";
export const SEC_COMPANY_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
export const SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions/";

const CompanyTickers = Schema.Record(
  Schema.String,
  Schema.Struct({
    cik_str: Schema.Number,
    ticker: Schema.String,
    title: Schema.String,
  }),
);

const Submissions = Schema.Struct({
  filings: Schema.Struct({
    recent: Schema.Struct({
      form: Schema.Array(Schema.String),
      accessionNumber: Schema.Array(Schema.String),
      filingDate: Schema.Array(Schema.String),
      primaryDocument: Schema.optional(Schema.Array(Schema.String)),
      reportDate: Schema.optional(Schema.Array(Schema.String)),
    }),
  }),
});

export type SecFiling = {
  accessionNumber: string;
  filingDate: string;
  primaryDocument: string | null;
};

/** Ticker (uppercase) to CIK. The SEC file is keyed by an arbitrary index. */
export function parseCompanyTickers(input: unknown): Map<string, number> {
  const decoded = Schema.decodeUnknownSync(CompanyTickers)(input);
  const byTicker = new Map<string, number>();
  for (const entry of Object.values(decoded))
    byTicker.set(entry.ticker.trim().toUpperCase(), entry.cik_str);
  return byTicker;
}

/** The most recent Form 4 filings, newest first, from one submissions answer. */
export function parseForm4Filings(input: unknown, limit = 8): SecFiling[] {
  const { filings } = Schema.decodeUnknownSync(Submissions)(input);
  const recent = filings.recent;
  const rows: SecFiling[] = [];
  for (let index = 0; index < recent.form.length; index += 1) {
    const form = recent.form[index];
    const accessionNumber = recent.accessionNumber[index];
    const filingDate = recent.filingDate[index];
    if (form !== "4" || !accessionNumber || !filingDate) continue;
    rows.push({
      accessionNumber,
      filingDate,
      primaryDocument: recent.primaryDocument?.[index] ?? null,
    });
    if (rows.length >= limit) break;
  }
  return rows;
}

const CIK_PAD = 10;

export function secCikPath(cik: number): string {
  return String(cik).padStart(CIK_PAD, "0");
}

/** The filing index page is the provenance link a reader can open. */
export function secFilingUrl(cik: number, accessionNumber: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionNumber.replace(/-/g, "")}/index.htm`;
}

export function secFilingIndexUrl(cik: number, accessionNumber: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionNumber.replace(/-/g, "")}/index.json`;
}

export function secDocumentUrl(cik: number, accessionNumber: string, document: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionNumber.replace(/-/g, "")}/${document.replace(/^\/+/, "")}`;
}

const FilingIndex = Schema.Struct({
  directory: Schema.Struct({
    item: Schema.Array(
      Schema.Struct({
        name: Schema.String,
      }),
    ),
  }),
});

/** The raw ownership XML. `primaryDocument` often points at the rendered
 *  `xslF345X05/` copy, so the index is asked first for the real document. */
export function parseFilingIndexDocument(input: unknown): string | null {
  const { directory } = Schema.decodeUnknownSync(FilingIndex)(input);
  return (
    directory.item.find((item) => /\.xml$/i.test(item.name) && !/^R\d+/i.test(item.name))?.name ??
    null
  );
}

type RawTransaction = {
  code: string;
  shares: number | null;
  price: number | null;
};

const textOf = (xml: string, tag: string): string | null =>
  new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i").exec(xml)?.[1]?.trim() ?? null;

const valueOf = (block: string, tag: string): number | null => {
  const raw = new RegExp(`<${tag}>\\s*<value>\\s*([-+0-9.eE]+)\\s*</value>`, "i").exec(block)?.[1];
  const parsed = raw === undefined ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
};

const decodeEntities = (value: string): string =>
  value.replace(
    /&(amp|lt|gt|quot|apos|#39);/g,
    (match, name: string) => XML_ENTITIES[name] ?? match,
  );

function extractTagBlocks(xml: string, tag: string): string[] {
  const lower = xml.toLowerCase();
  const openTag = `<${tag.toLowerCase()}>`;
  const closeTag = `</${tag.toLowerCase()}>`;
  const blocks: string[] = [];
  let cursor = 0;
  while (cursor < lower.length) {
    const start = lower.indexOf(openTag, cursor);
    if (start === -1) break;
    const contentStart = start + openTag.length;
    const end = lower.indexOf(closeTag, contentStart);
    if (end === -1) break;
    blocks.push(xml.slice(contentStart, end));
    cursor = end + closeTag.length;
  }
  return blocks;
}

function roleOf(xml: string): string | null {
  const title = textOf(xml, "officerTitle");
  if (title) return decodeEntities(title);
  if (textOf(xml, "isDirector") === "1") return "Director";
  if (textOf(xml, "isTenPercentOwner") === "1") return "10% owner";
  return null;
}

/** One Form 4 document → one row per transaction kind it reports. A filing
 *  with no open-market transaction still yields an `other` row, because the
 *  award or option exercise is itself insider activity. */
export function parseForm4Document(
  xml: string,
  input: { filingDate: string; filingUrl: string },
): InsiderTrade[] {
  const insiderName = textOf(xml, "rptOwnerName");
  const role = roleOf(xml);
  const blocks = extractTagBlocks(xml, "nonDerivativeTransaction");
  const transactions: RawTransaction[] = blocks.map((block) => ({
    code: (textOf(block, "transactionCode") ?? "").toUpperCase(),
    shares: valueOf(block, "transactionShares"),
    price: valueOf(block, "transactionPricePerShare"),
  }));
  if (transactions.length === 0) return [];
  const transactionDate = blocks
    .map((block) => /<transactionDate>\s*<value>\s*(\d{4}-\d{2}-\d{2})/i.exec(block)?.[1])
    .find((date): date is string => date !== undefined);
  const grouped = new Map<string, RawTransaction[]>();
  for (const transaction of transactions) {
    const kind = transaction.code === "P" ? "buy" : transaction.code === "S" ? "sell" : "other";
    grouped.set(kind, [...(grouped.get(kind) ?? []), transaction]);
  }
  return [...grouped].map(([kind, rows]) => {
    const shares = sumKnown(rows.map((row) => row.shares));
    const prices = rows.map((row) => row.price).filter((price): price is number => price !== null);
    const pricePerShare =
      prices.length > 0 ? prices.reduce((total, price) => total + price, 0) / prices.length : null;
    const dollarValue =
      shares !== null && pricePerShare !== null
        ? shares * pricePerShare
        : sumKnown(
            rows.map((row) =>
              row.shares !== null && row.price !== null ? row.shares * row.price : null,
            ),
          );
    return {
      filedAt: input.filingDate,
      transactionDate: transactionDate ?? null,
      insiderName: insiderName ? decodeEntities(insiderName) : null,
      role,
      kind: kind as InsiderTrade["kind"],
      shares,
      pricePerShare,
      dollarValue,
      filingUrl: input.filingUrl,
    };
  });
}

function sumKnown(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length > 0 ? known.reduce((total, value) => total + value, 0) : null;
}

type YahooCalendar = {
  quoteSummary?: {
    result?: Array<{
      calendarEvents?: {
        earnings?: {
          earningsDate?: Array<{ raw?: number }>;
          earningsAverage?: { raw?: number };
        };
      };
    }> | null;
  };
};

type YahooEarningsClient = {
  fetchJsonWithCrumb<T>(url: string): Promise<T>;
};

/** The fallback earnings calendar. Yahoo exposes a range of possible dates;
 *  the earliest valid instant is the next report. */
export async function fetchYahooEarnings(
  client: YahooEarningsClient,
  symbol: string,
): Promise<UpcomingEarnings | null> {
  const response = await client.fetchJsonWithCrumb<YahooCalendar>(
    `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=calendarEvents`,
  );
  const earnings = response.quoteSummary?.result?.[0]?.calendarEvents?.earnings;
  const raw = earnings?.earningsDate
    ?.map((date) => date.raw)
    .find((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (raw === undefined) return null;
  return {
    reportDate: DateTime.formatIsoDateUtc(DateTime.fromDateUnsafe(new Date(raw * 1000))),
    epsEstimate:
      typeof earnings?.earningsAverage?.raw === "number" &&
      Number.isFinite(earnings.earningsAverage.raw)
        ? earnings.earningsAverage.raw
        : null,
    source: "Yahoo Finance",
  };
}
