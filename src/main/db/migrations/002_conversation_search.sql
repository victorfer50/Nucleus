-- Nucléus — recherche des conversations par titre, sans accents ni casse (phase 5).
-- title_search : titre « replié » (minuscules, sans accents), tenu à jour par l'application.
-- nucleus_fold() est une fonction de l'application, déclarée à l'ouverture de la base.

ALTER TABLE conversations ADD COLUMN title_search TEXT NOT NULL DEFAULT '';
UPDATE conversations SET title_search = nucleus_fold(title);

-- L'ordre des listes repose sur la dernière activité : toujours renseignée désormais.
UPDATE conversations SET last_message_at = COALESCE(
  (SELECT MAX(created_at) FROM messages WHERE messages.conversation_id = conversations.id),
  last_message_at,
  created_at
);
