-- Nucléus — journal de consommation (page Consommation).
-- Chaque requête envoyée à un moteur y laisse une ligne : réponse d'un agent (nouvelles tentatives comprises)
-- ou titre rédigé par l'IA. Les tokens d'entrée sont ventilés : hors cache, lus dans le cache, écrits dans le cache.
-- Supprimer un projet, un agent ou une conversation ne supprime pas sa consommation : le lien devient NULL et
-- le nom retenu au moment de la requête permet encore de l'afficher.

CREATE TABLE usage_events (
  id                  TEXT PRIMARY KEY,
  at                  TEXT NOT NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('reply', 'title')),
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
CREATE INDEX idx_usage_at ON usage_events(at);
CREATE INDEX idx_usage_project ON usage_events(project_id, at);
CREATE INDEX idx_usage_agent ON usage_events(agent_id, at);
CREATE INDEX idx_usage_conversation ON usage_events(conversation_id);
CREATE INDEX idx_usage_message ON usage_events(message_id);

-- Limites du forfait signalées par Claude Code (avertissement ou refus), avec leur fenêtre et leur fin.
CREATE TABLE plan_limits (
  id           TEXT PRIMARY KEY,
  at           TEXT NOT NULL,
  engine       TEXT NOT NULL,
  status       TEXT NOT NULL,
  window_type  TEXT,
  resets_at    TEXT,
  utilization  REAL
);
CREATE INDEX idx_plan_limits_at ON plan_limits(at);

-- Historique : chaque réponse déjà rédigée par un moteur devient une requête du journal. Le détail du cache
-- n'était pas enregistré : toute l'entrée est comptée hors cache (estimation haute), sans durée.
INSERT INTO usage_events (
  id, at, kind, engine, model, project_id, agent_id, conversation_id, message_id,
  project_name, agent_name, agent_kind, conversation_title,
  input_tokens, output_tokens, outcome
)
SELECT
  'h-' || m.id, m.created_at, 'reply', m.provider, COALESCE(m.model, 'inconnu'),
  c.project_id, a.id, c.id, m.id,
  COALESCE(p.name, ''), COALESCE(a.name, c.agent_name_snapshot), a.kind, c.title,
  COALESCE(m.input_tokens, 0), COALESCE(m.output_tokens, 0),
  CASE WHEN m.status = 'complete' THEN 'complete' ELSE 'error' END
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
LEFT JOIN projects p ON p.id = c.project_id
LEFT JOIN agents a ON a.id = m.agent_id
WHERE m.role = 'assistant' AND m.provider IS NOT NULL AND m.status IN ('complete', 'error');
