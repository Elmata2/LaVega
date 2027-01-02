BEGIN;

-- Ownership check first, as in 0047. The two functions below must reach every
-- user's rows past FORCE ROW LEVEL SECURITY, so the role also needs BYPASSRLS
-- (the same check as 0045).
DO $$
DECLARE
  schema_owner TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    SELECT pg_get_userbyid(nspowner) INTO schema_owner FROM pg_namespace WHERE nspname = 'personal';
    IF NOT pg_has_role(current_user, schema_owner, 'MEMBER') THEN
      RAISE EXCEPTION 'apply this migration connected as %, the owner of schema % (you are %)',
        schema_owner, 'personal', current_user;
    END IF;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'apply this migration as a role with BYPASSRLS (% has none); the bank copy purge runs as its owner', current_user;
  END IF;
END $$;

/*
 * The last bank read of a WhatsApp user, one row per bank connection, so that a
 * question does not cost a bank read (consent 2027-01-v8). payload_blob is sealed
 * with encryptBlob (ADR 0007): mapped accounts, balances, 90 days of
 * transactions and read cuts, never a raw bank payload. fetched_at is the moment
 * the read started; no row is kept longer than 24 hours.
 *
 * The foreign key deletes the copy with its bank link, on every path that drops
 * the link: disconnect, reconnect, ended consent and erasure. Referential
 * actions are not subject to row-level security.
 */
CREATE TABLE IF NOT EXISTS personal.agent_bank_copy (
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES personal.eb_sessions (session_id) ON DELETE CASCADE,
  payload_blob BYTEA NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, session_id),
  CONSTRAINT agent_bank_copy_user_id_not_blank CHECK (btrim(user_id) <> '')
);

ALTER TABLE personal.agent_bank_copy ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal.agent_bank_copy FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'personal' AND tablename = 'agent_bank_copy'
      AND policyname = 'agent_bank_copy_user_access'
  ) THEN
    CREATE POLICY agent_bank_copy_user_access ON personal.agent_bank_copy
      FOR ALL TO PUBLIC
      USING (user_id = NULLIF(current_setting('app.user_id', true), ''))
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), ''));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON personal.agent_bank_copy TO lavega_runtime;
  END IF;
END $$;

/* Delete every user's copies read at or before `older_than`. A count, no content. */
CREATE OR REPLACE FUNCTION personal.agent_purge_bank_copies(older_than TIMESTAMPTZ)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  deleted INTEGER;
BEGIN
  WITH gone AS (
    DELETE FROM personal.agent_bank_copy AS c WHERE c.fetched_at <= older_than RETURNING 1
  )
  SELECT count(*)::int INTO deleted FROM gone;
  RETURN deleted;
END
$$;

/* Who the scheduled bank reads are for: the agent on and WhatsApp linked with the
 * AI consent. Ids only; the application still checks the consent version. */
CREATE OR REPLACE FUNCTION personal.list_agent_bank_copy_users()
RETURNS TABLE (tenant_id TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT s.user_id
  FROM personal.agent_settings AS s
  JOIN personal.agent_whatsapp AS w ON w.user_id = s.user_id
  WHERE s.enabled AND w.ai_consent_at IS NOT NULL
  ORDER BY s.user_id ASC
$$;

REVOKE ALL ON FUNCTION personal.agent_purge_bank_copies(TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION personal.list_agent_bank_copy_users() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    GRANT EXECUTE ON FUNCTION personal.agent_purge_bank_copies(TIMESTAMPTZ) TO lavega_runtime;
    GRANT EXECUTE ON FUNCTION personal.list_agent_bank_copy_users() TO lavega_runtime;
  END IF;
END $$;

COMMIT;
