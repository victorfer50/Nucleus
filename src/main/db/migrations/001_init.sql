-- Nucléus — schéma initial (voir docs/conception.md, section 4).
-- Identifiants : UUID v7 (TEXT). Dates : ISO 8601 UTC (TEXT).

CREATE TABLE projects (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  color        TEXT NOT NULL,
  icon         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  position     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  archived_at  TEXT
);

-- Agents et sous-agents : parent_id NULL = agent racine du projet, profondeur illimitée.
CREATE TABLE agents (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id    TEXT REFERENCES agents(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  role         TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL DEFAULT 'dev',
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  position     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX idx_agents_project ON agents(project_id);
CREATE INDEX idx_agents_parent ON agents(parent_id);

-- Un agent et son parent appartiennent toujours au même projet.
CREATE TRIGGER agents_parent_same_project_insert
BEFORE INSERT ON agents
WHEN NEW.parent_id IS NOT NULL
  AND (SELECT project_id FROM agents WHERE id = NEW.parent_id) IS NOT NEW.project_id
BEGIN
  SELECT RAISE(ABORT, 'agent parent must belong to the same project');
END;

CREATE TRIGGER agents_parent_same_project_update
BEFORE UPDATE OF parent_id, project_id ON agents
WHEN NEW.parent_id IS NOT NULL
  AND (SELECT project_id FROM agents WHERE id = NEW.parent_id) IS NOT NEW.project_id
BEGIN
  SELECT RAISE(ABORT, 'agent parent must belong to the same project');
END;

-- Configuration d'un agent. model NULL = hérite du parent (décision D10).
CREATE TABLE agent_configurations (
  agent_id         TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
  provider         TEXT NOT NULL DEFAULT 'anthropic',
  model            TEXT,
  system_prompt    TEXT NOT NULL DEFAULT '',
  params_json      TEXT NOT NULL DEFAULT '{}',
  permission_mode  TEXT NOT NULL DEFAULT 'ask' CHECK (permission_mode IN ('read', 'ask', 'auto')),
  updated_at       TEXT NOT NULL
);

CREATE TABLE agent_tools (
  agent_id     TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  tool_key     TEXT NOT NULL,
  enabled      INTEGER NOT NULL DEFAULT 1,
  config_json  TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (agent_id, tool_key)
);

-- Une conversation survit à la suppression de son agent (agent_id remis à NULL, nom conservé).
CREATE TABLE conversations (
  id                   TEXT PRIMARY KEY,
  project_id           TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id             TEXT REFERENCES agents(id) ON DELETE SET NULL,
  agent_name_snapshot  TEXT,
  title                TEXT NOT NULL,
  pinned               INTEGER NOT NULL DEFAULT 0,
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  last_message_at      TEXT
);
CREATE INDEX idx_conv_recent ON conversations(status, pinned DESC, last_message_at DESC);
CREATE INDEX idx_conv_project ON conversations(project_id, last_message_at DESC);
CREATE INDEX idx_conv_agent ON conversations(agent_id, last_message_at DESC);

-- seq : clé interne stable (l'index plein texte s'y réfère ; un rowid implicite pourrait changer lors d'un VACUUM).
CREATE TABLE messages (
  seq              INTEGER PRIMARY KEY,
  id               TEXT NOT NULL UNIQUE,
  conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
  content          TEXT NOT NULL,
  content_json     TEXT,
  agent_id         TEXT,
  provider         TEXT,
  model            TEXT,
  status           TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('pending', 'streaming', 'complete', 'error')),
  error            TEXT,
  input_tokens     INTEGER,
  output_tokens    INTEGER,
  created_at       TEXT NOT NULL
);
CREATE INDEX idx_messages_conv ON messages(conversation_id, seq);

-- Recherche plein texte dans les messages, insensible à la casse et aux accents.
CREATE VIRTUAL TABLE messages_fts USING fts5(
  content,
  content = 'messages',
  content_rowid = 'seq',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER messages_fts_insert AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts (rowid, content) VALUES (NEW.seq, NEW.content);
END;

CREATE TRIGGER messages_fts_delete AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts (messages_fts, rowid, content) VALUES ('delete', OLD.seq, OLD.content);
END;

CREATE TRIGGER messages_fts_update AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts (messages_fts, rowid, content) VALUES ('delete', OLD.seq, OLD.content);
  INSERT INTO messages_fts (rowid, content) VALUES (NEW.seq, NEW.content);
END;

CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL
);
