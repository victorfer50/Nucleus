-- Nucléus — dossier de chaque projet sur le disque (Réglages › Général › Dossiers des projets).
-- Chemin absolu du dossier du projet ; NULL = aucun dossier (projets créés avant, exemple, ou au choix).
-- Nucléus ne supprime, ne déplace ni ne renomme jamais ce dossier : il retient seulement son chemin.

ALTER TABLE projects ADD COLUMN folder_path TEXT;
