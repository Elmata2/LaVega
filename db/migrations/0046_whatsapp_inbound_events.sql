BEGIN;

-- Same preconditions as 0041: the two functions below run as their owner and
-- must write and read past FORCE ROW LEVEL SECURITY.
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
    RAISE EXCEPTION 'apply this migration as a role with BYPASSRLS (% has none); the WhatsApp inbound log functions run as their owner', current_user;
  END IF;
END $$;

/*
 * One row per outcome of an inbound WhatsApp webhook POST, so the owner can see
 * in the app why a link did not complete without access to the host's logs.
 *
 * Holds no personal data by construction: the outcome is one of a fixed set of
 * words, detail is at most an error name or Meta's message type. Never a phone
 * number, wa id, message text, code, user id or payload. The webhook has no
 * session (the sender is unknown), so there is no user_id, no policy and no
 * grant for lavega_runtime: only the two SECURITY DEFINER functions below touch
 * it (same shape as agent_link_attempts, 0041). Rows live 7 days.
 */
CREATE TABLE IF NOT EXISTS personal.whatsapp_inbound_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  outcome TEXT NOT NULL,
  detail TEXT,
  CONSTRAINT whatsapp_inbound_events_outcome_len CHECK (char_length(outcome) BETWEEN 1 AND 64),
  CONSTRAINT whatsapp_inbound_events_detail_len CHECK (detail IS NULL OR char_length(detail) <= 64)
);
CREATE INDEX IF NOT EXISTS whatsapp_inbound_events_at_idx
  ON personal.whatsapp_inbound_events (at);
ALTER TABLE personal.whatsapp_inbound_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal.whatsapp_inbound_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON personal.whatsapp_inbound_events FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    REVOKE ALL ON personal.whatsapp_inbound_events FROM lavega_runtime;
  END IF;
END $$;

/*
 * Record one outcome in one call. The three outcomes an unauthenticated caller
 * can trigger (no_secret, body_too_large, bad_signature) are written at most
 * once per 60 seconds each, so a flood costs one cheap check, not a row. After
 * a real insert, rows older than 7 days and everything past the newest 500 are
 * removed, so the table is bounded by age and by count.
 */
CREATE OR REPLACE FUNCTION personal.whatsapp_inbound_record(outcome TEXT, detail TEXT)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO personal.whatsapp_inbound_events (outcome, detail)
  SELECT $1, $2
  WHERE $1 NOT IN ('no_secret', 'body_too_large', 'bad_signature')
    OR NOT EXISTS (
      SELECT 1 FROM personal.whatsapp_inbound_events AS e
      WHERE e.outcome = $1 AND e.at > CURRENT_TIMESTAMP - INTERVAL '60 seconds'
    );
  IF FOUND THEN
    DELETE FROM personal.whatsapp_inbound_events AS e
    WHERE e.at < CURRENT_TIMESTAMP - INTERVAL '7 days'
       OR e.id <= (
         SELECT k.id FROM personal.whatsapp_inbound_events AS k
         ORDER BY k.id DESC OFFSET 500 LIMIT 1
       );
  END IF;
END
$$;

/*
 * Why a link code would be refused, read-only, called BEFORE agent_consume_link_code
 * (that function deletes the code row it uses, so afterwards used and unknown look
 * the same). Takes the two hashes the caller already has; returns one word:
 * throttled, expired_code, agent_off, live_code or unknown_or_used_code. A used code
 * and a code that never existed cannot be told apart: the row is deleted on use.
 */
CREATE OR REPLACE FUNCTION personal.agent_link_code_diagnosis(code_hash TEXT, phone_hash TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN (SELECT count(*) FROM personal.agent_link_attempts AS a
          WHERE a.phone_hash = $2 AND a.at >= CURRENT_TIMESTAMP - INTERVAL '15 minutes') >= 5
      THEN 'throttled'
    WHEN NOT EXISTS (SELECT 1 FROM personal.agent_link_codes AS c WHERE c.code_hash = $1)
      THEN 'unknown_or_used_code'
    WHEN EXISTS (SELECT 1 FROM personal.agent_link_codes AS c
                 WHERE c.code_hash = $1 AND c.expires_at <= CURRENT_TIMESTAMP)
      THEN 'expired_code'
    WHEN NOT EXISTS (
      SELECT 1 FROM personal.agent_link_codes AS c
      JOIN personal.agent_settings AS s ON s.user_id = c.user_id AND s.enabled
      WHERE c.code_hash = $1)
      THEN 'agent_off'
    ELSE 'live_code'
  END
$$;

/* The newest 50 outcomes. The route that calls this is owner-only. */
CREATE OR REPLACE FUNCTION personal.whatsapp_inbound_recent()
RETURNS TABLE (at TIMESTAMPTZ, outcome TEXT, detail TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT e.at, e.outcome, e.detail
  FROM personal.whatsapp_inbound_events AS e
  ORDER BY e.at DESC, e.id DESC
  LIMIT 50
$$;

REVOKE ALL ON FUNCTION personal.whatsapp_inbound_record(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION personal.whatsapp_inbound_recent() FROM PUBLIC;
REVOKE ALL ON FUNCTION personal.agent_link_code_diagnosis(TEXT, TEXT) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    GRANT EXECUTE ON FUNCTION personal.whatsapp_inbound_record(TEXT, TEXT) TO lavega_runtime;
    GRANT EXECUTE ON FUNCTION personal.whatsapp_inbound_recent() TO lavega_runtime;
    GRANT EXECUTE ON FUNCTION personal.agent_link_code_diagnosis(TEXT, TEXT) TO lavega_runtime;
  END IF;
END $$;

COMMIT;
