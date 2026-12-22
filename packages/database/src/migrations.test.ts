import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, test } from "vitest";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "../../../db/migrations");
const migrationFiles = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort();
const lastMigrationFile = migrationFiles.at(-1)!;

let db: PGlite;
const migrationErrors: Array<{ file: string; message: string }> = [];

beforeAll(async () => {
  db = new PGlite();
  await db.exec("CREATE ROLE lavega_runtime LOGIN NOSUPERUSER;");
  for (const file of migrationFiles) {
    try {
      await db.exec(readFileSync(join(migrationsDir, file), "utf8"));
    } catch (error) {
      migrationErrors.push({ file, message: (error as Error).message });
    }
  }
}, 30_000);

afterAll(async () => {
  await db.close();
});

test("every migration file applies without error", () => {
  expect(migrationErrors).toEqual([]);
});

test("the dropped per-user price tables are gone and the shared instrument-keyed ones remain (#310)", async () => {
  const rows = await db.query<{
    legacy_bars: string | null;
    legacy_coverage: string | null;
    shared_bars: string | null;
    shared_coverage: string | null;
  }>(
    `SELECT to_regclass('investing.price_bars') AS legacy_bars,
            to_regclass('investing.price_coverage') AS legacy_coverage,
            to_regclass('investing.instrument_price_bars') AS shared_bars,
            to_regclass('investing.instrument_price_coverage') AS shared_coverage`,
  );
  expect(rows.rows).toEqual([
    {
      legacy_bars: null,
      legacy_coverage: null,
      shared_bars: "investing.instrument_price_bars",
      shared_coverage: "investing.instrument_price_coverage",
    },
  ]);
});

test("lavega_runtime is granted select, insert, update, delete on every table in personal and investing", async () => {
  const tables = await db.query<{ table_schema: string; table_name: string }>(
    `SELECT table_schema, table_name FROM information_schema.tables
     WHERE table_schema IN ('personal', 'investing') AND table_type = 'BASE TABLE'
     ORDER BY table_schema, table_name`,
  );
  const found = tables.rows.map((row) => `${row.table_schema}.${row.table_name}`);
  expect(found.length).toBeGreaterThan(0);

  const grants = await db.query<{
    table_schema: string;
    table_name: string;
    privilege_type: string;
  }>(
    `SELECT table_schema, table_name, privilege_type FROM information_schema.table_privileges
     WHERE grantee = 'lavega_runtime' AND table_schema IN ('personal', 'investing')`,
  );
  const grantedByTable = new Map<string, Set<string>>();
  for (const row of grants.rows) {
    const key = `${row.table_schema}.${row.table_name}`;
    const privileges = grantedByTable.get(key) ?? new Set<string>();
    privileges.add(row.privilege_type);
    grantedByTable.set(key, privileges);
  }

  for (const key of found) {
    const privileges = [...(grantedByTable.get(key) ?? [])].sort();
    // Written once, deleted, never edited (0039).
    const writeOnce =
      key === "personal.agent_events" || key === "personal.agent_push_subscriptions";
    // Only agent_consume_link_code (SECURITY DEFINER) touches it; runtime has no grant (0041).
    if (key === "personal.agent_link_attempts" || key === "personal.whatsapp_inbound_events") {
      expect(privileges).toEqual([]);
      continue;
    }
    expect(privileges, `${key} (tables found: ${found.join(", ")})`).toEqual(
      writeOnce ? ["DELETE", "INSERT", "SELECT"] : ["DELETE", "INSERT", "SELECT", "UPDATE"],
    );
  }
});

test("every RLS-enabled table in personal and investing also forces it, except personal.eb_pending_auth", async () => {
  const rows = await db.query<{ schema: string; table: string; enabled: boolean; forced: boolean }>(
    `SELECT n.nspname AS schema, c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('personal', 'investing') AND c.relkind = 'r'
     ORDER BY 1, 2`,
  );
  expect(rows.rows.length).toBeGreaterThan(0);

  const checked = rows.rows.filter(
    (row) => !(row.schema === "personal" && row.table === "eb_pending_auth"),
  );
  const violations = checked
    .filter((row) => row.enabled && !row.forced)
    .map((row) => `${row.schema}.${row.table}`);
  expect(
    violations,
    `checked: ${checked.map((row) => `${row.schema}.${row.table}`).join(", ")}`,
  ).toEqual([]);
});

test("every personal/investing table outside the explicit non-tenant allowlist requires non-null user_id, forced RLS, and app.user_id policies (ADR 0004)", async () => {
  const SHARED_OR_PREAUTH_TABLES = new Set([
    "investing.api_tokens", // pre-auth bearer token lookup (0027)
    "investing.fx_rates",
    "investing.instrument_price_bars",
    "investing.instrument_price_claims",
    "investing.instrument_price_coverage",
    "investing.mcp_audit", // written during auth before tenant context (0027)
    "investing.partner_budgets",
    "investing.sector_profiles",
    "personal.agent_link_attempts",
    "personal.eb_pending_auth",
    "personal.rate_limit_buckets",
    "personal.whatsapp_inbound_events", // webhook outcomes, no user known (0046)
  ]);
  // Legacy rows written before 0013 carry NULL user_id; table still enforces forced RLS (0025).
  const NULLABLE_LEGACY_USER_ID = new Set(["personal.ai_usage"]);

  const tables = await db.query<{
    schema: string;
    table: string;
    enabled: boolean;
    forced: boolean;
  }>(
    `SELECT n.nspname AS schema, c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('personal', 'investing') AND c.relkind = 'r'
     ORDER BY 1, 2`,
  );

  const userIdCols = await db.query<{
    table_schema: string;
    table_name: string;
    is_nullable: string;
  }>(
    `SELECT table_schema, table_name, is_nullable
     FROM information_schema.columns
     WHERE table_schema IN ('personal', 'investing') AND column_name = 'user_id'`,
  );
  const userIdByTable = new Map(
    userIdCols.rows.map((r) => [`${r.table_schema}.${r.table_name}`, r.is_nullable]),
  );

  const policies = await db.query<{
    schemaname: string;
    tablename: string;
    qual: string | null;
    with_check: string | null;
  }>(
    `SELECT schemaname, tablename, qual, with_check
     FROM pg_policies
     WHERE schemaname IN ('personal', 'investing')`,
  );
  const policiesByTable = new Map<
    string,
    Array<{ qual: string | null; with_check: string | null }>
  >();
  for (const p of policies.rows) {
    const key = `${p.schemaname}.${p.tablename}`;
    const list = policiesByTable.get(key) ?? [];
    list.push({ qual: p.qual, with_check: p.with_check });
    policiesByTable.set(key, list);
  }

  const violations: string[] = [];
  for (const row of tables.rows) {
    const key = `${row.schema}.${row.table}`;
    if (SHARED_OR_PREAUTH_TABLES.has(key)) continue;
    const nullable = userIdByTable.get(key);
    if (nullable === undefined) {
      violations.push(`${key}: missing user_id column`);
    } else if (nullable !== "NO" && !NULLABLE_LEGACY_USER_ID.has(key)) {
      violations.push(`${key}: user_id must be NOT NULL`);
    }
    if (!row.enabled || !row.forced) violations.push(`${key}: must enable and FORCE RLS`);
    const tablePolicies = policiesByTable.get(key) ?? [];
    const hasScopedPolicy = tablePolicies.some(
      (p) => (p.qual ?? "").includes("app.user_id") && (p.with_check ?? "").includes("app.user_id"),
    );
    if (!hasScopedPolicy) {
      violations.push(`${key}: missing RLS policy enforcing app.user_id in USING and WITH CHECK`);
    }
  }
  expect(violations).toEqual([]);
});

test("every SECURITY DEFINER function in personal/investing pins search_path and revokes PUBLIC execute (ADR 0004)", async () => {
  const fns = await db.query<{
    schema: string;
    name: string;
    proconfig: string[] | null;
    public_exec: boolean;
    runtime_exec: boolean;
  }>(
    `SELECT n.nspname AS schema,
            p.proname AS name,
            p.proconfig,
            has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
            has_function_privilege('lavega_runtime', p.oid, 'EXECUTE') AS runtime_exec
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('personal', 'investing') AND p.prosecdef = true
     ORDER BY 1, 2`,
  );
  expect(fns.rows.length).toBeGreaterThan(0);

  const violations: string[] = [];
  for (const fn of fns.rows) {
    const key = `${fn.schema}.${fn.name}`;
    const config = fn.proconfig ?? [];
    const hasPinnedSearchPath = config.some(
      (entry) => entry.startsWith("search_path=") && entry.includes("pg_catalog"),
    );
    if (!hasPinnedSearchPath) {
      violations.push(
        `${key}: SECURITY DEFINER must pin search_path (got ${JSON.stringify(config)})`,
      );
    }
    if (fn.public_exec) {
      violations.push(`${key}: SECURITY DEFINER must REVOKE EXECUTE FROM PUBLIC`);
    }
    if (!fn.runtime_exec) {
      violations.push(`${key}: SECURITY DEFINER must grant EXECUTE to lavega_runtime`);
    }
  }
  expect(violations).toEqual([]);
});

test("personal.eb_pending_auth deliberately has neither RLS nor FORCE — the bank's cross-site redirect cannot be relied on to carry a session cookie, so the row's own unguessable key is the credential", async () => {
  const rows = await db.query<{ enabled: boolean; forced: boolean }>(
    `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'personal' AND c.relname = 'eb_pending_auth'`,
  );
  expect(rows.rows).toEqual([{ enabled: false, forced: false }]);
});

test("personal.ai_usage carries RLS and FORCE, scoped to app.user_id — 0013 made the ledger per-account and 0025 gave it the same backstop as every other table in personal", async () => {
  const rows = await db.query<{ enabled: boolean; forced: boolean }>(
    `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'personal' AND c.relname = 'ai_usage'`,
  );
  expect(rows.rows).toEqual([{ enabled: true, forced: true }]);

  const policy = await db.query<{ qual: string; with_check: string }>(
    `SELECT qual, with_check FROM pg_policies
     WHERE schemaname = 'personal' AND tablename = 'ai_usage' AND policyname = 'ai_usage_user_access'`,
  );
  // Both directions matter: USING hides another account's row, WITH CHECK stops
  // a write that claims one.
  expect(policy.rows).toHaveLength(1);
  expect(policy.rows[0]!.qual).toContain("app.user_id");
  expect(policy.rows[0]!.with_check).toContain("app.user_id");
});

test("investing.preferences gains sector_corrections and sector_inference_enabled columns with the documented defaults", async () => {
  const rows = await db.query<{
    column_name: string;
    data_type: string;
    column_default: string | null;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
     WHERE table_schema = 'investing' AND table_name = 'preferences'
       AND column_name IN ('sector_corrections', 'sector_inference_enabled')
     ORDER BY column_name`,
  );
  expect(rows.rows).toEqual([
    {
      column_name: "sector_corrections",
      data_type: "jsonb",
      column_default: "'{}'::jsonb",
      is_nullable: "NO",
    },
    {
      column_name: "sector_inference_enabled",
      data_type: "boolean",
      column_default: "false",
      is_nullable: "NO",
    },
  ]);
});

test("investing.sector_profiles deliberately has neither RLS nor FORCE — a symbol's sector is not tenant data", async () => {
  const rows = await db.query<{ enabled: boolean; forced: boolean }>(
    `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'investing' AND c.relname = 'sector_profiles'`,
  );
  expect(rows.rows).toEqual([{ enabled: false, forced: false }]);
});

test("personal.rate_limit_buckets deliberately has neither RLS nor FORCE — the limiter has to count a caller before a session exists", async () => {
  const rows = await db.query<{ enabled: boolean; forced: boolean }>(
    `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'personal' AND c.relname = 'rate_limit_buckets'`,
  );
  expect(rows.rows).toEqual([{ enabled: false, forced: false }]);
});

test("investing.partner_budgets holds timing only: no user, no credential, no RLS", async () => {
  const rows = await db.query<{ enabled: boolean; forced: boolean }>(
    `SELECT c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'investing' AND c.relname = 'partner_budgets'`,
  );
  expect(rows.rows).toEqual([{ enabled: false, forced: false }]);
  const columns = await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'investing' AND table_name = 'partner_budgets'
     ORDER BY column_name`,
  );
  expect(columns.rows.map((column) => column.column_name)).toEqual([
    "blocked_until",
    "endpoint",
    "interval_ms",
    "next_at",
    "partner",
    "scope_id",
    "updated_at",
  ]);
});

test("0033 is rerunnable on a database that already has the table", async () => {
  const file = migrationFiles.find((name) => name.startsWith("0033_partner_budgets"))!;
  await db.exec(readFileSync(join(migrationsDir, file), "utf8"));
});

test("personal.net_worth_totals has the shape opting into Investing's net worth relies on, including the #300 provenance column", async () => {
  const columns = await db.query<{
    column_name: string;
    data_type: string;
    column_default: string | null;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
     WHERE table_schema = 'personal' AND table_name = 'net_worth_totals'
     ORDER BY column_name`,
  );
  expect(columns.rows).toEqual([
    {
      column_name: "currency",
      data_type: "text",
      column_default: "'EUR'::text",
      is_nullable: "NO",
    },
    { column_name: "date", data_type: "date", column_default: null, is_nullable: "NO" },
    {
      column_name: "provenance",
      data_type: "jsonb",
      column_default: null,
      is_nullable: "YES",
    },
    {
      column_name: "total_cents",
      data_type: "bigint",
      column_default: null,
      is_nullable: "NO",
    },
    {
      column_name: "updated_at",
      data_type: "timestamp with time zone",
      column_default: "CURRENT_TIMESTAMP",
      is_nullable: "NO",
    },
    { column_name: "user_id", data_type: "text", column_default: null, is_nullable: "NO" },
  ]);

  const primaryKey = await db.query<{ column_name: string }>(
    `SELECT a.attname AS column_name
     FROM pg_index i
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
     WHERE i.indrelid = 'personal.net_worth_totals'::regclass AND i.indisprimary
     ORDER BY a.attname`,
  );
  expect(primaryKey.rows.map((row) => row.column_name)).toEqual(["date", "user_id"]);
});

test("a table created after the migrations in schema personal is automatically granted to lavega_runtime", async () => {
  await db.exec("CREATE TABLE personal.future_probe (id INT)");
  const grants = await db.query<{ privilege_type: string }>(
    `SELECT privilege_type FROM information_schema.table_privileges
     WHERE grantee = 'lavega_runtime' AND table_schema = 'personal' AND table_name = 'future_probe'`,
  );
  expect(grants.rows.map((row) => row.privilege_type).sort()).toEqual([
    "DELETE",
    "INSERT",
    "SELECT",
    "UPDATE",
  ]);
});

test(`applying ${lastMigrationFile} a second time succeeds`, async () => {
  await expect(
    db.exec(readFileSync(join(migrationsDir, lastMigrationFile), "utf8")),
  ).resolves.toBeDefined();
});

test(`running ${lastMigrationFile} as a non-owner role is refused`, async () => {
  await db.exec(
    "CREATE ROLE stranger NOSUPERUSER; GRANT ALL ON SCHEMA personal, investing TO stranger;",
  );
  await db.exec("SET ROLE stranger;");
  try {
    await expect(
      db.exec(readFileSync(join(migrationsDir, lastMigrationFile), "utf8")),
    ).rejects.toThrow("apply this migration connected as");
  } finally {
    await db.exec("ROLLBACK").catch(() => {});
    await db.exec("RESET ROLE");
  }
});

test("investing.preferences gains an account_wrappers array column with an empty default", async () => {
  const rows = await db.query<{
    column_name: string;
    data_type: string;
    column_default: string | null;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
     WHERE table_schema = 'investing' AND table_name = 'preferences'
       AND column_name = 'account_wrappers'`,
  );
  expect(rows.rows).toEqual([
    {
      column_name: "account_wrappers",
      data_type: "jsonb",
      column_default: "'[]'::jsonb",
      is_nullable: "NO",
    },
  ]);
});

test("investing.preferences gains a disposal_labels array column with an empty default", async () => {
  const rows = await db.query<{
    column_name: string;
    data_type: string;
    column_default: string | null;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
     WHERE table_schema = 'investing' AND table_name = 'preferences'
       AND column_name = 'disposal_labels'`,
  );
  expect(rows.rows).toEqual([
    {
      column_name: "disposal_labels",
      data_type: "jsonb",
      column_default: "'[]'::jsonb",
      is_nullable: "NO",
    },
  ]);
});

test("investing.preferences gains the identifier-selection switch and override map (#136)", async () => {
  const rows = await db.query<{
    column_name: string;
    data_type: string;
    column_default: string | null;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, column_default, is_nullable FROM information_schema.columns
     WHERE table_schema = 'investing' AND table_name = 'preferences'
       AND column_name IN ('identifier_selection_enabled', 'identifier_overrides')
     ORDER BY column_name`,
  );
  expect(rows.rows).toEqual([
    {
      column_name: "identifier_overrides",
      data_type: "jsonb",
      column_default: "'{}'::jsonb",
      is_nullable: "NO",
    },
    {
      column_name: "identifier_selection_enabled",
      data_type: "boolean",
      column_default: "false",
      is_nullable: "NO",
    },
  ]);
});
