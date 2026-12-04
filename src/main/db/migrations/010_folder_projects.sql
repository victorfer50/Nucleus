-- Nucléus — chaque dossier de conversations appartient à un projet (décisions D2 à D5 du 4 décembre 2026).
-- Un dossier n'apparaît que dans son projet (et dans la vue « Tous les projets ») ; il disparaît avec lui.
-- Les dossiers existants sont rattachés au projet de leurs conversations par folderProjects010 (migrate.ts) :
-- un dossier qui mélange plusieurs projets est dédoublé, un dossier vide (sous-dossiers compris) est supprimé.

ALTER TABLE folders ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE CASCADE;
CREATE INDEX idx_folders_project ON folders(project_id, parent_id);
