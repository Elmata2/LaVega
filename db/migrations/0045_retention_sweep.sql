BEGIN;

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

  /* FORCE ROW LEVEL SECURITY applies to the table owner too, so these
   * functions only reach every user's rows if their owner bypasses RLS. Say so
   * at apply time instead of letting the daily sweep quietly delete nothing. */
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'apply this migration as a role with BYPASSRLS (% has none); the retention sweep runs as its owner', current_user;
  END IF;
END $$;

/*
 * Scheduled retention sweep (issue #417).
 *
 * Retention used to depend on a later user action: `personal.eb_sessions` rows
 * were deleted only when the user linked a bank, opened accounts or erased the
 * account, and agent rows were purged only for users the daily cron happened to
 * list. A user who never came back left the row in the database, while the
 * privacy policy promised a fixed retention.
 *
 * Three functions, one per table the sweep owns. They run as the schema owner
 * so a single call reaches every user, past FORCE ROW LEVEL SECURITY; the
 * runtime role is not given the tables, only EXECUTE on these functions.
 * Nothing here returns row content: counts and user ids only.
 *
 * The 30-day sent-keys list is not here. It is a field inside the encrypted
 * `agent_state.sent_keys_blob`, so only the application can open, filter and
 * seal it again; `list_agent_state_users` gives it the user ids to visit.
 */

/*
 * Bank links whose consent has ended, for every user. The consent ends on the
 * stored `expires_at` when there is one; a row stored before that column
 * existed (migration 0044 does not backfill it) has none, and its own
 * immutable `created_at` plus the bank's maximum of 180 days is the honest
 * end date (#418/#427). COALESCE, not OR: a row with a stated expiry in the
 * future is never deleted early, so the sweep can only remove a link the app
 * would no longer serve. 180 days is `MAX_CONSENT_DAYS` in
 * apps/server/src/eb-routes.ts and `SESSION_CONSENT_DAYS` in
 * packages/database/src/ebFlow.ts; keep the three in step.
 */
CREATE OR REPLACE FUNCTION personal.eb_purge_expired_sessions()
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
    DELETE FROM personal.eb_sessions AS s
    WHERE COALESCE(s.expires_at, s.created_at + make_interval(days => 180)) <= CURRENT_TIMESTAMP
    RETURNING 1
  )
  SELECT count(*)::int INTO deleted FROM gone;
  RETURN deleted;
END
$$;

/*
 * Agent events older than the caller's window (90 days, EVENT_RETENTION_DAYS),
 * for every user: not only the users the daily cron lists. Same comparison as
 * the per-user purge in packages/database/src/agent.ts.
 */
CREATE OR REPLACE FUNCTION personal.agent_purge_events(retention_days INT)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  deleted INTEGER;
BEGIN
  IF retention_days IS NULL OR retention_days < 1 THEN
    RAISE EXCEPTION 'agent_purge_events needs a whole number of days, at least 1 (got %)',
      retention_days;
  END IF;

  WITH gone AS (
    DELETE FROM personal.agent_events AS e
    WHERE e.created_at < CURRENT_TIMESTAMP - make_interval(days => retention_days)
    RETURNING 1
  )
  SELECT count(*)::int INTO deleted FROM gone;
  RETURN deleted;
END
$$;

/*
 * Users with an `agent_state` row, for the sent-keys prune. Ids only: the
 * sweep then opens each user's own sealed blob in the application and writes
 * it back only when something was actually pruned.
 */
CREATE OR REPLACE FUNCTION personal.list_agent_state_users()
RETURNS TABLE (tenant_id TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT st.user_id FROM personal.agent_state AS st ORDER BY st.user_id ASC
$$;

REVOKE ALL ON FUNCTION personal.eb_purge_expired_sessions() FROM PUBLIC;
REVOKE ALL ON FUNCTION personal.agent_purge_events(INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION personal.list_agent_state_users() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    GRANT EXECUTE ON FUNCTION personal.eb_purge_expired_sessions() TO lavega_runtime;
    GRANT EXECUTE ON FUNCTION personal.agent_purge_events(INT) TO lavega_runtime;
    GRANT EXECUTE ON FUNCTION personal.list_agent_state_users() TO lavega_runtime;
  END IF;
END $$;

COMMIT;
