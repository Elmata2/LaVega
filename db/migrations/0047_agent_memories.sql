BEGIN;

-- Ownership check first, as in 0039: a non-owner re-run would otherwise fail
-- with Postgres's own "must be owner of table" error.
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
END $$;

/*
 * What the Instinct agent remembers about a user (ADR 0014): short sentences
 * about preferences, goals and situation. text_blob is sealed with encryptBlob
 * (ADR 0007). Rows live until the user deletes them, turns the agent off or
 * erases their data; unlinking WhatsApp keeps them.
 */
CREATE TABLE IF NOT EXISTS personal.agent_memories (
  user_id TEXT NOT NULL,
  id UUID NOT NULL,
  kind TEXT NOT NULL,
  text_blob BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, id),
  CONSTRAINT agent_memories_user_id_not_blank CHECK (btrim(user_id) <> ''),
  CONSTRAINT agent_memories_kind_known CHECK (kind IN ('preference', 'goal', 'context'))
);

ALTER TABLE personal.agent_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE personal.agent_memories FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'personal' AND tablename = 'agent_memories'
      AND policyname = 'agent_memories_user_access'
  ) THEN
    CREATE POLICY agent_memories_user_access ON personal.agent_memories
      FOR ALL TO PUBLIC
      USING (user_id = NULLIF(current_setting('app.user_id', true), ''))
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), ''));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lavega_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON personal.agent_memories TO lavega_runtime;
  END IF;
END $$;

COMMIT;
