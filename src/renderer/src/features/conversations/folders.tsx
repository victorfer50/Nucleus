// Dossiers du panneau des conversations : volets repliables, lignes de dossier, création, menus
// « Déplacer vers… » et glisser-déposer (conversations et dossiers), comme dans Claude Desktop.
// Chaque dossier appartient à un projet : le panneau ne montre que ceux de la portée, et une conversation
// ou un dossier ne se range que dans un dossier du même projet.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { LIMITS } from '../../../../shared/catalog';
import type { ConversationScope, Folder, Project, SpaceData } from '../../../../shared/types';
import { swatch } from '../../lib/colors';
import { useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useTheme } from '../../stores/theme';
import { Icon } from '../../ui/Icon';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import styles from './ConversationPanel.module.css';

// ---------------------------------------------------------------------------
// Arbre des dossiers
// ---------------------------------------------------------------------------

/** Dossiers dans l'ordre d'affichage (parcours en profondeur, alphabétique à chaque niveau). */
export function flattenFolders(folders: Folder[]): { folder: Folder; depth: number }[] {
  const children = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const list = children.get(f.parentId) ?? [];
    list.push(f);
    children.set(f.parentId, list);
  }
  const out: { folder: Folder; depth: number }[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const f of children.get(parentId) ?? []) {
      out.push({ folder: f, depth });
      visit(f.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

/**
 * Dossiers montrés dans la portée : ceux du projet choisi (ou du projet de l'agent choisi) ;
 * dans « Tous les projets », ceux de tous les projets actifs.
 */
export function visibleFolders(
  folders: Folder[],
  scope: ConversationScope,
  data: SpaceData | null,
): Folder[] {
  if (scope.kind === 'all') {
    const active = new Set(data?.projects.filter((p) => p.status === 'active').map((p) => p.id));
    return folders.filter((f) => active.has(f.projectId));
  }
  const projectId =
    scope.kind === 'project' ? scope.id : data?.agents.find((a) => a.id === scope.id)?.projectId;
  return folders.filter((f) => f.projectId === projectId);
}

/** Le dossier et tous ses sous-dossiers. */
export function folderBranch(folders: Folder[], id: string): Set<string> {
  const branch = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId && branch.has(f.parentId) && !branch.has(f.id)) {
        branch.add(f.id);
        grew = true;
      }
    }
  }
  return branch;
}

// ---------------------------------------------------------------------------
// Glisser-déposer
// ---------------------------------------------------------------------------

/** Élément en cours de glissement (les données de dataTransfer ne sont pas lisibles pendant le survol). */
export interface Dragged {
  kind: 'conversation' | 'folder';
  id: string;
  /** Dossier d'origine (conversation) ou dossier parent (dossier) ; null = à la racine / non classée. */
  from: string | null;
  /** Projet de l'élément : il ne se dépose que dans un dossier de ce projet. */
  projectId: string;
}

let dragged: Dragged | null = null;
const DRAG_TYPE = 'application/x-nucleus-item';

/** Démarre un glissement depuis une ligne du panneau. */
export function startDrag(e: DragEvent, item: Dragged, label: string): void {
  dragged = item;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(DRAG_TYPE, item.id);
  e.dataTransfer.setData('text/plain', label);
}

export function endDrag(): void {
  dragged = null;
}

/** Cible de dépôt : `accept` dit si l'élément glissé peut y être déposé. */
export function useDropTarget(
  accept: (item: Dragged) => boolean,
  onDrop: (item: Dragged) => void,
): { over: boolean; handlers: Record<string, (e: DragEvent<HTMLElement>) => void> } {
  const [over, setOver] = useState(false);
  const allow = (e: DragEvent<HTMLElement>) => {
    if (!dragged || !accept(dragged)) return false;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    return true;
  };
  return {
    over,
    handlers: {
      onDragEnter: (e) => setOver(allow(e)),
      onDragOver: (e) => {
        if (allow(e) && !over) setOver(true);
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e) => {
        setOver(false);
        const item = dragged;
        if (!item || !allow(e)) return;
        dragged = null;
        onDrop(item);
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Volets « Épinglées » et « Récentes »
// ---------------------------------------------------------------------------

export function SectionHeader({
  label,
  section,
  collapsed,
}: {
  label: string;
  section?: 'pinned' | 'recent';
  collapsed?: boolean;
}) {
  const { toggleSection, moveConversation, moveFolder } = useConversations.getState();
  // Déposer sur « Récentes » sort une conversation de son dossier (ou remet un dossier à la racine).
  const drop = useDropTarget(
    (item) => section === 'recent' && item.from !== null,
    (item) =>
      void (item.kind === 'conversation' ? moveConversation(item.id, null) : moveFolder(item.id, null)),
  );
  if (!section) return <div className={styles.section}>{label}</div>;
  return (
    <button
      type="button"
      className={`${styles.section} ${styles.sectionButton} ${drop.over ? styles.dropOver : ''}`}
      aria-expanded={!collapsed}
      onClick={() => toggleSection(section)}
      data-testid={`section-${section}`}
      {...drop.handlers}
    >
      <Icon
        name="chevron"
        size={12}
        strokeWidth={2.4}
        className={collapsed ? undefined : styles.chevronOpen}
      />
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Dossier
// ---------------------------------------------------------------------------

const indent = (depth: number) => ({ '--depth': depth }) as CSSProperties;

export function FolderRow({
  folder,
  depth,
  count,
  project,
  onCreateSub,
}: {
  folder: Folder;
  depth: number;
  /** Conversations du dossier et de ses sous-dossiers, dans la portée choisie. */
  count: number;
  /** Projet du dossier, montré par une pastille (vue « Tous les projets ») ; sinon rien. */
  project?: Project;
  onCreateSub: (parentId: string) => void;
}) {
  const theme = useTheme((s) => s.theme);
  const all = useConversations((s) => s.folders);
  // Un dossier ne se range que dans un dossier de son projet.
  const folders = all.filter((f) => f.projectId === folder.projectId);
  const { toggleFolder, renameFolder, moveFolder, moveConversation } = useConversations.getState();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<'main' | 'move'>('main');
  const [renaming, setRenaming] = useState(false);
  const closeMenu = useCallback(() => {
    setMenu(null);
    setView('main');
  }, []);
  const drop = useDropTarget(
    (item) =>
      item.projectId === folder.projectId &&
      (item.kind === 'conversation'
        ? item.from !== folder.id
        : item.from !== folder.id && !folderBranch(folders, item.id).has(folder.id)),
    (item) =>
      void (item.kind === 'conversation'
        ? moveConversation(item.id, folder.id)
        : moveFolder(item.id, folder.id)),
  );

  if (renaming) {
    return (
      <div className={styles.indented} style={indent(depth)}>
        <NameField
          initial={folder.name}
          label="Nouveau nom du dossier"
          onDone={(name) => {
            setRenaming(false);
            if (name && name !== folder.name) void renameFolder(folder.id, name);
          }}
        />
      </div>
    );
  }

  const branch = folderBranch(folders, folder.id);
  const destinations = flattenFolders(folders).filter(
    ({ folder: f }) => !branch.has(f.id) && f.id !== folder.parentId,
  );

  return (
    <div
      className={`${styles.folder} ${menu ? styles.menuOpen : ''} ${drop.over ? styles.dropOver : ''}`}
      style={indent(depth)}
      draggable
      onDragStart={(e) =>
        startDrag(
          e,
          { kind: 'folder', id: folder.id, from: folder.parentId, projectId: folder.projectId },
          folder.name,
        )
      }
      onDragEnd={endDrag}
      data-testid="folder"
      {...drop.handlers}
    >
      <button
        type="button"
        className={styles.folderMain}
        aria-expanded={!folder.collapsed}
        onClick={() => void toggleFolder(folder.id)}
      >
        <Icon
          name="chevron"
          size={12}
          strokeWidth={2.4}
          className={folder.collapsed ? undefined : styles.chevronOpen}
        />
        <Icon name="folder" size={16} />
        {project && (
          <span
            className={styles.folderDot}
            style={{ '--c': swatch(project.color, theme).fill } as CSSProperties}
            role="img"
            aria-label={project.name}
            title={project.name}
          />
        )}
        <span className={styles.folderName}>{folder.name}</span>
        {count > 0 && <span className={styles.folderCount}>{count}</span>}
      </button>
      <button
        type="button"
        className={styles.more3}
        aria-label={`Actions pour le dossier ${folder.name}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => (menu ? closeMenu() : setMenu(e.currentTarget))}
      >
        <Icon name="more" size={18} strokeWidth={3} />
      </button>
      {menu && view === 'main' && (
        <Menu key="main" anchor={menu} label="Actions du dossier" onClose={closeMenu}>
          <MenuItem
            icon="folderPlus"
            onSelect={() => {
              closeMenu();
              onCreateSub(folder.id);
            }}
          >
            Nouveau sous-dossier
          </MenuItem>
          <MenuItem
            icon="edit"
            onSelect={() => {
              closeMenu();
              setRenaming(true);
            }}
          >
            Renommer
          </MenuItem>
          <MenuItem icon="folder" onSelect={() => setView('move')}>
            Déplacer vers…
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon="trash"
            danger
            onSelect={() => {
              closeMenu();
              void askRemoveFolder(folder);
            }}
          >
            Supprimer…
          </MenuItem>
        </Menu>
      )}
      {menu && view === 'move' && (
        <Menu key="move" anchor={menu} label="Déplacer le dossier vers" onClose={closeMenu}>
          <MenuItem icon="back" onSelect={() => setView('main')}>
            Retour
          </MenuItem>
          <MenuSeparator />
          {folder.parentId && (
            <MenuItem
              icon="layers"
              onSelect={() => {
                closeMenu();
                void moveFolder(folder.id, null);
              }}
            >
              Premier niveau
            </MenuItem>
          )}
          {destinations.map(({ folder: f, depth: d }) => (
            <MenuItem
              key={f.id}
              icon="folder"
              onSelect={() => {
                closeMenu();
                void moveFolder(folder.id, f.id);
              }}
            >
              <span className={styles.menuIndent} style={indent(d)}>
                {f.name}
              </span>
            </MenuItem>
          ))}
          {!folder.parentId && destinations.length === 0 && (
            <p className={styles.menuNote}>Aucun autre dossier où le ranger.</p>
          )}
        </Menu>
      )}
    </div>
  );
}

/** Éléments « Déplacer vers… » du menu d'une conversation : les dossiers de son projet seulement. */
export function ConversationMoveItems({
  folderId,
  projectId,
  onMove,
}: {
  folderId: string | null;
  projectId: string;
  onMove: (folderId: string | null) => void;
}) {
  const folders = useConversations((s) => s.folders);
  const all = useConversations((s) => s.scope.kind === 'all');
  const list = flattenFolders(folders.filter((f) => f.projectId === projectId)).filter(
    ({ folder }) => folder.id !== folderId,
  );
  return (
    <>
      {folderId && (
        <MenuItem icon="close" onSelect={() => onMove(null)}>
          Retirer du dossier
        </MenuItem>
      )}
      {list.map(({ folder, depth }) => (
        <MenuItem key={folder.id} icon="folder" onSelect={() => onMove(folder.id)}>
          <span className={styles.menuIndent} style={indent(depth)}>
            {folder.name}
          </span>
        </MenuItem>
      ))}
      {list.length === 0 && !folderId && (
        <p className={styles.menuNote}>
          {all
            ? 'Aucun dossier dans ce projet : sélectionnez-le pour en créer un.'
            : 'Aucun dossier dans ce projet : créez-en un avec le bouton « Nouveau dossier ».'}
        </p>
      )}
    </>
  );
}

async function askRemoveFolder(folder: Folder): Promise<void> {
  let impact;
  try {
    impact = await window.nucleus.folders.removalImpact(folder.id);
  } catch {
    impact = { folders: 0, conversations: 0 };
  }
  const subfolders =
    impact.folders === 0
      ? 'sera supprimé'
      : `et ${impact.folders > 1 ? `ses ${impact.folders} sous-dossiers seront supprimés` : 'son sous-dossier seront supprimés'}`;
  const conversations =
    impact.conversations === 0
      ? ''
      : ` ${impact.conversations > 1 ? `Les ${impact.conversations} conversations rangées dedans ne sont pas supprimées : elles retournent` : 'La conversation rangée dedans n’est pas supprimée : elle retourne'} dans « Récentes ».`;
  useDialogs.getState().open({
    kind: 'confirm',
    title: 'Supprimer le dossier ?',
    body: `« ${folder.name} » ${subfolders}.${conversations}`,
    confirmLabel: 'Supprimer',
    onConfirm: () => useConversations.getState().removeFolder(folder.id),
  });
}

// ---------------------------------------------------------------------------
// Saisie d'un nom (création, renommage)
// ---------------------------------------------------------------------------

export function NewFolderRow({
  parentId,
  projectId,
  depth,
  onDone,
}: {
  parentId: string | null;
  /** Projet du nouveau dossier (un sous-dossier prend celui de son parent). */
  projectId: string | null;
  depth: number;
  onDone: () => void;
}) {
  const createFolder = useConversations((s) => s.createFolder);
  return (
    <div className={styles.indented} style={indent(depth)}>
      <NameField
        initial=""
        label={parentId ? 'Nom du sous-dossier' : 'Nom du dossier'}
        placeholder={parentId ? 'Nom du sous-dossier' : 'Nom du dossier'}
        onDone={(name) => {
          onDone();
          if (name) void createFolder(name, parentId, projectId);
        }}
      />
    </div>
  );
}

function NameField({
  initial,
  label,
  placeholder,
  onDone,
}: {
  initial: string;
  label: string;
  placeholder?: string;
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result);
  };
  return (
    <input
      ref={ref}
      className={styles.nameField}
      value={value}
      maxLength={LIMITS.name}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(value.trim() || null);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(value.trim() || null)}
    />
  );
}
