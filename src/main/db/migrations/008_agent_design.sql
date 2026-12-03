-- Nucléus — création d'agents par l'IA : le journal de consommation reçoit un nouveau motif de requête,
-- « agents » (proposition d'une équipe d'agents pour un projet ou un agent).
-- SQLite ne sait pas modifier une contrainte CHECK : la table est reconstruite à l'identique, motif en plus.
-- Aucune table ne référence usage_events : la reconstruction ne touche à rien d'autre.

CREATE TABLE usage_events_new (
  id                  TEXT PRIMARY KEY,
  at                  TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('reply', 'title', 'agents')),
  engine              TEXT NOT NULL,
  model               TEXT NOT NULL,
  project_id          TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_id            TEXT REFERENCES agents(id) ON DELETE SET NULL,
  conversation_id     TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  message_id          TEXT,
  project_name        TEXT NOT NULL DEFAULT '',
  agent_name          TEXT,
  agent_kind          TEXT,
  conversation_title  TEXT,
  input_tokens        INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens       INTEGER NOT NULL DEFAULT 0,
  duration_ms         INTEGER,
  first_token_ms      INTEGER,
  outcome             TEXT NOT NULL CHECK (outcome IN ('complete', 'error', 'stopped')),
  error_kind          TEXT
);

INSERT INTO usage_events_new SELECT
  id, at, kind, engine, model, project_id, agent_id, conversation_id, message_id,
  project_name, agent_name, agent_kind, conversation_title,
  input_tokens, cache_read_tokens, cache_write_tokens, output_tokens,
  duration_ms, first_token_ms, outcome, error_kind
FROM usage_events;

DROP TABLE usage_events;
ALTER TABLE usage_events_new RENAME TO usage_events;

CREATE INDEX idx_usage_at ON usage_events(at);
CREATE INDEX idx_usage_project ON usage_events(project_id, at);
CREATE INDEX idx_usage_agent ON usage_events(agent_id, at);
CREATE INDEX idx_usage_conversation ON usage_events(conversation_id);
CREATE INDEX idx_usage_message ON usage_events(message_id);
