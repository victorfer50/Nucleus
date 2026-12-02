-- Nucléus — intégrations de tickets (Jira Cloud, Azure DevOps Services, Trello, Countersoft Gemini).
-- Une connexion = un compte sur un service, avec son jeton chiffré par le système (base64 de safeStorage) :
-- l'interface n'en voit que les quatre derniers caractères. Accès en lecture seule.

CREATE TABLE integrations (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('jira', 'azure-devops', 'trello', 'gemini')),
  name            TEXT NOT NULL,
  -- Adresse du site (Jira), de l'organisation (Azure DevOps) ou du serveur (Gemini) ; vide pour Trello.
  base_url        TEXT NOT NULL DEFAULT '',
  -- E-mail du compte (Jira) ou nom d'utilisateur (Gemini) ; vide sinon.
  username        TEXT NOT NULL DEFAULT '',
  -- Secrets chiffrés (JSON { token, key? }), puis encodés en base64.
  secret          TEXT NOT NULL,
  secret_hint     TEXT NOT NULL,
  -- Compte reconnu au dernier test : sert à repérer les tickets « assignés à moi ».
  account_id      TEXT,
  account_label   TEXT,
  status          TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('ok', 'error', 'unknown')),
  status_message  TEXT,
  checked_at      TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- Projet ou tableau distant relié à un projet Nucléus. Un projet peut en relier plusieurs.
CREATE TABLE ticket_sources (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  integration_id   TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  remote_id        TEXT NOT NULL,
  remote_key       TEXT NOT NULL DEFAULT '',
  remote_name      TEXT NOT NULL,
  -- Filtre supplémentaire facultatif (JQL pour Jira, condition WIQL pour Azure DevOps).
  query            TEXT NOT NULL DEFAULT '',
  position         INTEGER NOT NULL,
  last_sync_at     TEXT,
  last_sync_error  TEXT,
  created_at       TEXT NOT NULL,
  UNIQUE (project_id, integration_id, remote_id)
);
CREATE INDEX idx_ticket_sources_project ON ticket_sources(project_id, position);
CREATE INDEX idx_ticket_sources_integration ON ticket_sources(integration_id);

-- Copie locale des champs utiles des tickets, remplacée à chaque actualisation.
CREATE TABLE tickets (
  id               TEXT PRIMARY KEY,
  source_id        TEXT NOT NULL REFERENCES ticket_sources(id) ON DELETE CASCADE,
  remote_id        TEXT NOT NULL,
  remote_key       TEXT NOT NULL,
  title            TEXT NOT NULL,
  title_search     TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT '',
  status_category  TEXT NOT NULL CHECK (status_category IN ('todo', 'in_progress', 'done')),
  type             TEXT NOT NULL DEFAULT '',
  priority         TEXT NOT NULL DEFAULT '',
  assignee         TEXT,
  assigned_to_me   INTEGER NOT NULL DEFAULT 0,
  description      TEXT NOT NULL DEFAULT '',
  url              TEXT NOT NULL,
  created_remote   TEXT,
  updated_remote   TEXT,
  synced_at        TEXT NOT NULL,
  UNIQUE (source_id, remote_id)
);
CREATE INDEX idx_tickets_source ON tickets(source_id, updated_remote);

-- Ticket à l'origine d'une conversation (« Discuter de ce ticket ») : instantané { kind, key, title, url },
-- conservé même si la source est retirée ensuite.
ALTER TABLE conversations ADD COLUMN ticket_json TEXT;
