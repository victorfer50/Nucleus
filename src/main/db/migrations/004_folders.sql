-- Nucléus — dossiers de conversations, comme dans la barre latérale de Claude Desktop.
-- Les dossiers sont communs à tous les projets et s'imbriquent sans limite (parent_id).
-- Supprimer un dossier supprime ses sous-dossiers ; leurs conversations ne sont jamais supprimées,
-- elles redeviennent simplement « non classées » (folder_id = NULL).

CREATE TABLE folders (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  parent_id   TEXT REFERENCES folders(id) ON DELETE CASCADE,
  collapsed   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_folders_parent ON folders(parent_id);

ALTER TABLE conversations ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL;
CREATE INDEX idx_conv_folder ON conversations(folder_id, last_message_at DESC);
