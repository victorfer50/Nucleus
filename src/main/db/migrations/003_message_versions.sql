-- Nucléus — versions des messages : modifier un message ou recommencer une réponse crée une nouvelle
-- version, sans rien effacer. Les messages d'une conversation forment un arbre :
--   parent_id         message précédent dans le fil (NULL pour le premier) ; les messages qui partagent
--                     le même parent sont les versions les unes des autres, dans l'ordre de `seq` ;
--   active_child_id   suite affichée en dernier sous ce message : en revenant à une version, on retrouve
--                     la suite qu'on y regardait (comme dans Claude Desktop) ;
--   current_leaf_id   dernier message du fil affiché : le fil est le chemin de la racine jusqu'à lui.

ALTER TABLE messages ADD COLUMN parent_id TEXT REFERENCES messages(id) ON DELETE CASCADE;
ALTER TABLE messages ADD COLUMN active_child_id TEXT;

-- Les conversations existantes sont linéaires : chaque message a pour parent le précédent.
UPDATE messages SET parent_id = (
  SELECT p.id FROM messages p
  WHERE p.conversation_id = messages.conversation_id AND p.seq < messages.seq
  ORDER BY p.seq DESC LIMIT 1
);
CREATE INDEX idx_messages_parent ON messages(parent_id);
UPDATE messages SET active_child_id = (
  SELECT c.id FROM messages c WHERE c.parent_id = messages.id ORDER BY c.seq DESC LIMIT 1
);

ALTER TABLE conversations ADD COLUMN current_leaf_id TEXT;
UPDATE conversations SET current_leaf_id = (
  SELECT m.id FROM messages m WHERE m.conversation_id = conversations.id ORDER BY m.seq DESC LIMIT 1
);
