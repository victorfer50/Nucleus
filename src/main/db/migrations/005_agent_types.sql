-- Nucléus — types d'agent gérés par l'utilisateur (Réglages › Types d'agent).
-- Les six types d'origine sont recopiés avec leurs identifiants : les agents existants n'ont rien à changer.
-- Un type sert à créer un agent (couleur, icône, outils activés par défaut) et porte des instructions
-- communes, ajoutées à celles de chaque agent de ce type.

CREATE TABLE agent_types (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  color         TEXT NOT NULL,
  icon          TEXT NOT NULL,
  -- Outils activés par défaut à la création d'un agent : tableau JSON de clés (ex. ["fs.read","git"]).
  tools_json    TEXT NOT NULL DEFAULT '[]',
  instructions  TEXT NOT NULL DEFAULT '',
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

INSERT INTO agent_types (id, name, color, icon, tools_json, position, created_at, updated_at) VALUES
  ('dev',    'Développement', 'cyan',      'code',    '["fs.read","fs.write","shell","git"]', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('review', 'Code Review',   'magenta',   'eye',     '["fs.read","git"]',                     1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('arch',   'Architecture',  'violet',    'compass', '["fs.read"]',                           2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('docs',   'Documentation', 'jaune',     'book',    '["fs.read","fs.write"]',                3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('evo',    'Évolutions',    'orange',    'spark',   '["fs.read","web"]',                     4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('tests',  'Tests',         'turquoise', 'flask',   '["fs.read","fs.write","shell"]',        5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Base modifiée à la main : tout type déjà porté par un agent devient un type à part entière.
INSERT OR IGNORE INTO agent_types (id, name, color, icon, position, created_at, updated_at)
  SELECT DISTINCT kind, kind, 'violet', 'hex', 100, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM agents;

CREATE INDEX idx_agents_kind ON agents(kind);

-- Un type porté par au moins un agent ne se supprime pas.
CREATE TRIGGER agent_types_in_use_delete
BEFORE DELETE ON agent_types
WHEN EXISTS (SELECT 1 FROM agents WHERE kind = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'agent type in use');
END;

-- Un agent porte toujours un type existant.
CREATE TRIGGER agents_kind_exists_insert
BEFORE INSERT ON agents
WHEN NOT EXISTS (SELECT 1 FROM agent_types WHERE id = NEW.kind)
BEGIN
  SELECT RAISE(ABORT, 'unknown agent type');
END;

CREATE TRIGGER agents_kind_exists_update
BEFORE UPDATE OF kind ON agents
WHEN NOT EXISTS (SELECT 1 FROM agent_types WHERE id = NEW.kind)
BEGIN
  SELECT RAISE(ABORT, 'unknown agent type');
END;
