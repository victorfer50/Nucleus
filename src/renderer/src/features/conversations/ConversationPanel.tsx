import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LIMITS } from '../../../../shared/catalog';
import {
  HIGHLIGHT_END,
  HIGHLIGHT_START,
  type Conversation,
  type Folder,
  type SpaceData,
} from '../../../../shared/types';
import { typeLookup } from '../../lib/agentTypes';
import { swatch, typeSwatch } from '../../lib/colors';
import { relativeTime } from '../../lib/format';
import { errorMessage } from '../../lib/errors';
import { useConversations } from '../../stores/conversations';
import { useSettings } from '../../stores/settings';
import { useToast } from '../../stores/toast';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import { VirtualList } from '../../ui/VirtualList';
import { CORE_ID, buildTree, descendantsOf } from '../space/tree';
import styles from './ConversationPanel.module.css';
import {
  ConversationMoveItems,
  FolderRow,
  NewFolderRow,
  SectionHeader,
  endDrag,
  startDrag,
  visibleFolders,
} from './folders';
import { SEARCH_INPUT_ID } from './search';

type Row =
  | { kind: 'header'; key: string; label: string; section?: 'pinned' | 'recent'; collapsed?: boolean }
  | { kind: 'folder'; key: string; folder: Folder; depth: number; count: number; showProject: boolean }
  | { kind: 'new-folder'; key: string; parentId: string | null; projectId: string | null; depth: number }
  | { kind: 'conversation'; key: string; conversation: Conversation; excerpt: string | null; depth: number }
  | { kind: 'more'; key: string; label: string; onClick: () => void }
  | { kind: 'note'; key: string; text: string }
  /** `lines` : lignes de texte prévues dans la largeur du panneau (1 par défaut). */
  | { kind: 'hint'; key: string; text: string; depth: number; lines?: number };

/** Dossier en cours de création (null : à la racine). */
type Creating = { parentId: string | null } | null;

const HEIGHTS: Record<Row['kind'], number> = {
  header: 34,
  folder: 36,
  'new-folder': 48,
  conversation: 56,
  more: 52,
  note: 64,
  hint: 30,
};
/** Hauteur d'une ligne ; en densité compacte, une conversation tient sur une ligne. */
const heightOf = (compact: boolean) => (row: Row) =>
  row.kind === 'conversation'
    ? row.excerpt
      ? 78
      : compact
        ? 40
        : 56
    : row.kind === 'hint'
      ? HEIGHTS.hint + ((row.lines ?? 1) - 1) * 17
      : HEIGHTS[row.kind];
const keyOf = (row: Row) => row.key;

/**
 * Panneau des conversations : portée (sélection dans l'espace), recherche, épinglées,
 * 5 récentes puis toutes (liste virtualisée et paginée), archives.
 */
export function ConversationPanel() {
  const data = useSpace((s) => s.data);
  const selectedId = useSpace((s) => s.selectedId);
  const select = useSpace((s) => s.select);
  const theme = useTheme((s) => s.theme);
  const conv = useConversations();
  const tree = data ? buildTree(data) : null;
  const node = tree?.nodes.get(selectedId);

  const scope = !node
    ? { kicker: 'Portée', name: 'Tous les projets', color: '#7B61FF' }
    : node.kind === 'project'
      ? { kicker: 'Projet', name: node.project.name, color: swatch(node.project.color, theme).fill }
      : {
          kicker: tree && descendantsOf(tree, node.id).length ? 'Agent et sous-agents' : 'Agent',
          name: node.agent.name,
          color: typeSwatch(typeLookup(data?.agentTypes ?? [])(node.agent.kind), theme).fill,
        };

  // Nouvelle conversation avec le projet ou l'agent sélectionné.
  const target = !node
    ? null
    : node.kind === 'project'
      ? { projectId: node.id, agentId: null, name: node.project.name }
      : { projectId: node.agent.projectId, agentId: node.id, name: node.agent.name };

  // Le dossier en cours de création appartient à la portée où il a été demandé :
  // changer de portée l'abandonne (il serait sinon créé dans un autre projet).
  const scopeKey = conv.scope.kind === 'all' ? 'all' : conv.scope.id;
  const [pending, setPending] = useState<{ scope: string; creating: Creating }>({
    scope: scopeKey,
    creating: null,
  });
  const creating = pending.scope === scopeKey ? pending.creating : null;
  const setCreating = (next: Creating) => setPending({ scope: scopeKey, creating: next });
  const recentCount = useSettings((s) => s.conversations.recentCount);
  const compact = useSettings((s) => s.appearance.density === 'compact');
  // Dossiers du projet choisi (ou du projet de l'agent choisi) ; tous ceux des projets actifs sinon.
  const folders = useMemo(
    () => visibleFolders(conv.folders, conv.scope, data),
    [conv.folders, conv.scope, data],
  );
  const rows = useMemo(
    () => buildRows(conv, folders, target?.projectId ?? null, scope.name, creating, recentCount),
    [conv, folders, target?.projectId, scope.name, creating, recentCount],
  );
  const rowHeight = useMemo(() => heightOf(compact), [compact]);
  const canCreateFolder = conv.view === 'active' && !conv.query.trim();
  const loadMore = conv.loadMore;
  const onEndReached = useCallback(() => void loadMore(), [loadMore]);

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <h2 className={styles.title}>Conversations</h2>
        <Button
          variant="primary"
          icon="plus"
          className={styles.newButton}
          disabled={!target}
          title={target ? `Nouvelle conversation avec ${target.name}` : 'Sélectionnez un projet ou un agent'}
          aria-label={target ? `Nouvelle conversation avec ${target.name}` : 'Nouvelle conversation'}
          onClick={() => target && conv.openDraft(target.projectId, target.agentId)}
        >
          Nouvelle
        </Button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Nouveau dossier"
          title={
            !canCreateFolder
              ? 'Les dossiers se gèrent dans les conversations actives'
              : target
                ? `Nouveau dossier dans « ${data?.projects.find((p) => p.id === target.projectId)?.name ?? target.name} »`
                : 'Sélectionnez un projet pour créer un dossier'
          }
          disabled={!canCreateFolder}
          onClick={() => setCreating(creating?.parentId === null ? null : { parentId: null })}
        >
          <Icon name="folderPlus" size={18} />
        </button>
      </div>
      <div className={styles.scope} data-testid="conversation-scope">
        <span className={styles.scopeDot} style={{ background: scope.color }} />
        <span className={styles.scopeText}>
          <span className={styles.scopeKicker}>{scope.kicker}</span>
          <span className={styles.scopeName}>{scope.name}</span>
        </span>
        {node && (
          <button
            type="button"
            className={styles.scopeClear}
            onClick={() => select(CORE_ID)}
            aria-label="Revenir à tous les projets"
            title="Tous les projets"
          >
            <Icon name="close" size={15} />
          </button>
        )}
      </div>
      <label className={styles.search}>
        <Icon name="search" size={16} />
        <input
          id={SEARCH_INPUT_ID}
          type="search"
          placeholder={
            conv.view === 'archived' ? 'Rechercher dans les archives' : 'Rechercher une conversation'
          }
          aria-label="Rechercher dans les conversations"
          value={conv.query}
          maxLength={200}
          onChange={(e) => conv.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && conv.query) {
              e.preventDefault();
              conv.setQuery('');
            }
          }}
        />
      </label>
      {data && (
        <VirtualList
          items={rows}
          heightOf={rowHeight}
          keyOf={keyOf}
          className={styles.list}
          label="Liste des conversations"
          testId="conversation-list"
          onEndReached={onEndReached}
          render={(row) => (
            <RowView
              row={row}
              data={data}
              onCreateFolder={(parentId) => setCreating({ parentId })}
              onCreated={() => setCreating(null)}
            />
          )}
        />
      )}
      <div className={styles.foot}>
        <button
          type="button"
          className={styles.footButton}
          onClick={() => conv.setView(conv.view === 'active' ? 'archived' : 'active')}
        >
          <Icon name={conv.view === 'active' ? 'archive' : 'back'} size={16} />
          {conv.view === 'active'
            ? `Conversations archivées (${conv.stats.archived})`
            : 'Revenir aux conversations actives'}
        </button>
      </div>
    </div>
  );
}

function buildRows(
  conv: ReturnType<typeof useConversations.getState>,
  folders: Folder[],
  /** Projet où créer un dossier à la racine (null : « Tous les projets », aucun). */
  folderProject: string | null,
  scopeName: string,
  creating: Creating,
  recentCount: number,
): Row[] {
  const rows: Row[] = [];
  const item = (c: Conversation, excerpt: string | null = null, depth = 0): Row => ({
    kind: 'conversation',
    key: c.id,
    conversation: c,
    excerpt,
    depth,
  });

  if (conv.query.trim() && conv.results) {
    const { hits, truncated } = conv.results;
    rows.push({
      kind: 'header',
      key: 'h-results',
      label: `Résultats (${hits.length}${truncated ? '+' : ''})`,
    });
    for (const hit of hits) rows.push(item(hit.conversation, hit.excerpt));
    if (hits.length === 0) {
      rows.push({ kind: 'note', key: 'empty', text: `Aucun résultat pour « ${conv.query.trim()} ».` });
    }
    if (truncated) {
      rows.push({
        kind: 'note',
        key: 'truncated',
        text: 'Seuls les 200 résultats les plus récents sont affichés.',
      });
    }
    return rows;
  }

  const active = conv.view === 'active';
  if (active && conv.pinned.length) {
    const collapsed = conv.sidebar.pinnedCollapsed;
    rows.push({ kind: 'header', key: 'h-pinned', label: 'Épinglées', section: 'pinned', collapsed });
    if (!collapsed) for (const c of conv.pinned) rows.push(item(c));
  }

  if (active) {
    addFolders(rows, folders, conv.filed, creating, folderProject, conv.scope.kind === 'all', item);
  }

  const showRecent = conv.recent.length > 0 || (active && folders.length > 0);
  const collapsed = active && conv.sidebar.recentCollapsed;
  if (showRecent) {
    const label = !active ? 'Archivées' : conv.showAll ? 'Toutes' : 'Récentes';
    rows.push({ kind: 'header', key: 'h-recent', label, section: active ? 'recent' : undefined, collapsed });
    if (!collapsed) {
      for (const c of conv.recent) rows.push(item(c));
      if (conv.recent.length === 0) {
        rows.push({
          kind: 'hint',
          key: 'recent-empty',
          text: 'Toutes les conversations sont rangées.',
          depth: 0,
        });
      }
    }
  }
  if (!collapsed && conv.recentTotal > recentCount) {
    rows.push(
      conv.showAll
        ? { kind: 'more', key: 'more', label: 'Réduire la liste', onClick: () => conv.setShowAll(false) }
        : {
            kind: 'more',
            key: 'more',
            label: `Afficher toutes les conversations (${conv.recentTotal})`,
            onClick: () => conv.setShowAll(true),
          },
    );
  }
  if (!conv.loading && rows.length === 0) {
    const all = scopeName === 'Tous les projets';
    rows.push({
      kind: 'note',
      key: 'empty',
      text:
        conv.view === 'archived'
          ? 'Aucune conversation archivée ici.'
          : all
            ? 'Aucune conversation pour l’instant. Sélectionnez un projet ou un agent pour en commencer une.'
            : `Aucune conversation pour « ${scopeName} » pour l’instant.`,
    });
  }
  return rows;
}

/** Arbre des dossiers : sous-dossiers d'abord, puis conversations, chacun replié ou non. */
function addFolders(
  rows: Row[],
  folders: Folder[],
  filed: Conversation[],
  creating: Creating,
  folderProject: string | null,
  showProject: boolean,
  item: (c: Conversation, excerpt: string | null, depth: number) => Row,
): void {
  const children = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const list = children.get(f.parentId) ?? [];
    list.push(f);
    children.set(f.parentId, list);
  }
  const inFolder = new Map<string, Conversation[]>();
  for (const c of filed) {
    if (!c.folderId) continue;
    const list = inFolder.get(c.folderId) ?? [];
    list.push(c);
    inFolder.set(c.folderId, list);
  }
  const totals = new Map<string, number>();
  const total = (id: string): number => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    const n =
      (inFolder.get(id)?.length ?? 0) + (children.get(id) ?? []).reduce((sum, f) => sum + total(f.id), 0);
    totals.set(id, n);
    return n;
  };
  const newRow = (parentId: string | null, depth: number): Row => ({
    kind: 'new-folder',
    key: `new-${parentId ?? 'root'}`,
    parentId,
    projectId: parentId ? null : folderProject,
    depth,
  });

  const visit = (folder: Folder, depth: number) => {
    rows.push({ kind: 'folder', key: `f-${folder.id}`, folder, depth, count: total(folder.id), showProject });
    if (folder.collapsed) return;
    const subfolders = children.get(folder.id) ?? [];
    const conversations = inFolder.get(folder.id) ?? [];
    if (creating?.parentId === folder.id) rows.push(newRow(folder.id, depth + 1));
    for (const sub of subfolders) visit(sub, depth + 1);
    for (const c of conversations) rows.push(item(c, null, depth + 1));
    if (!subfolders.length && !conversations.length && creating?.parentId !== folder.id) {
      rows.push({
        kind: 'hint',
        key: `empty-${folder.id}`,
        text: 'Glissez-y une conversation.',
        depth: depth + 1,
      });
    }
  };
  if (creating?.parentId === null) {
    // Dans « Tous les projets », un dossier n'a pas de projet où naître : on invite à en choisir un.
    rows.push(
      folderProject
        ? newRow(null, 0)
        : {
            kind: 'hint',
            key: 'new-hint',
            text: 'Sélectionnez un projet pour créer un dossier.',
            depth: 0,
            lines: 2,
          },
    );
  }
  for (const root of children.get(null) ?? []) visit(root, 0);
}

function RowView({
  row,
  data,
  onCreateFolder,
  onCreated,
}: {
  row: Row;
  data: SpaceData;
  onCreateFolder: (parentId: string) => void;
  onCreated: () => void;
}) {
  switch (row.kind) {
    case 'header':
      return <SectionHeader label={row.label} section={row.section} collapsed={row.collapsed} />;
    case 'folder':
      return (
        <FolderRow
          folder={row.folder}
          depth={row.depth}
          count={row.count}
          project={row.showProject ? data.projects.find((p) => p.id === row.folder.projectId) : undefined}
          onCreateSub={onCreateFolder}
        />
      );
    case 'new-folder':
      return (
        <NewFolderRow
          parentId={row.parentId}
          projectId={row.projectId}
          depth={row.depth}
          onDone={onCreated}
        />
      );
    case 'hint':
      return (
        <p className={`${styles.hint} ${styles.indented}`} style={{ '--depth': row.depth } as CSSProperties}>
          {row.text}
        </p>
      );
    case 'more':
      return (
        <button type="button" className={styles.more} onClick={row.onClick}>
          {row.label}
        </button>
      );
    case 'note':
      return <p className={styles.note}>{row.text}</p>;
    case 'conversation':
      return (
        <ConversationItem
          conversation={row.conversation}
          excerpt={row.excerpt}
          data={data}
          depth={row.depth}
        />
      );
  }
}

/** Nom de l'agent d'une conversation, même après sa suppression. */
export function agentLabel(conversation: Conversation, data: SpaceData): string {
  if (conversation.agentId) {
    return data.agents.find((a) => a.id === conversation.agentId)?.name ?? 'Agent';
  }
  return conversation.agentNameSnapshot ? `${conversation.agentNameSnapshot} (supprimé)` : 'Niveau projet';
}

function ConversationItem({
  conversation: c,
  excerpt,
  data,
  depth,
}: {
  conversation: Conversation;
  excerpt: string | null;
  data: SpaceData;
  /** Profondeur dans l'arbre des dossiers (0 hors dossier). */
  depth: number;
}) {
  const theme = useTheme((s) => s.theme);
  const scope = useConversations((s) => s.scope);
  const open = useConversations((s) => s.open);
  const { openConversation, rename, setPinned, setArchived, moveConversation } = useConversations.getState();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [menuView, setMenuView] = useState<'main' | 'move'>('main');
  const [renaming, setRenaming] = useState(false);

  const project = data.projects.find((p) => p.id === c.projectId);
  const meta = [
    ...(scope.kind !== 'project' && project ? [project.name] : []),
    agentLabel(c, data),
    relativeTime(c.lastMessageAt),
  ].join(' · ');
  const current = open?.kind === 'conversation' && open.id === c.id;
  const closeMenu = useCallback(() => {
    setMenu(null);
    setMenuView('main');
  }, []);

  if (renaming) {
    return (
      <RenameField
        title={c.title}
        onDone={(title) => {
          setRenaming(false);
          if (title && title !== c.title) void rename(c.id, title);
        }}
      />
    );
  }

  return (
    <div
      className={`${styles.item} ${current ? styles.current : ''} ${menu ? styles.menuOpen : ''}`}
      style={{ '--depth': depth } as CSSProperties}
      data-testid="conversation-item"
      draggable={c.status === 'active'}
      onDragStart={(e) =>
        startDrag(e, { kind: 'conversation', id: c.id, from: c.folderId, projectId: c.projectId }, c.title)
      }
      onDragEnd={endDrag}
    >
      <button
        type="button"
        className={styles.itemMain}
        onClick={() => void openConversation(c.id)}
        aria-current={current || undefined}
      >
        <span
          className={styles.itemDot}
          style={{ '--c': project ? swatch(project.color, theme).fill : 'var(--text-3)' } as CSSProperties}
        />
        <span className={styles.itemBody}>
          <span className={styles.itemRow}>
            <span className={styles.itemTitle}>{c.title}</span>
            {c.pinned && (
              <span className={styles.pin} role="img" aria-label="Épinglée">
                <Icon name="pin" size={14} />
              </span>
            )}
          </span>
          <span className={styles.itemMeta}>{meta}</span>
          {excerpt && (
            <span className={styles.excerpt}>
              <Highlighted text={excerpt} />
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        className={styles.more3}
        aria-label={`Actions pour ${c.title}`}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => (menu ? closeMenu() : setMenu(e.currentTarget))}
      >
        <Icon name="more" size={18} strokeWidth={3} />
      </button>
      {menu && menuView === 'move' && (
        <Menu key="move" anchor={menu} label="Déplacer la conversation vers" onClose={closeMenu}>
          <MenuItem icon="back" onSelect={() => setMenuView('main')}>
            Retour
          </MenuItem>
          <MenuSeparator />
          <ConversationMoveItems
            folderId={c.folderId}
            projectId={c.projectId}
            onMove={(folderId) => {
              closeMenu();
              void moveConversation(c.id, folderId);
            }}
          />
        </Menu>
      )}
      {menu && menuView === 'main' && (
        <Menu key="main" anchor={menu} label="Actions de la conversation" onClose={closeMenu}>
          <MenuItem
            icon="chat"
            onSelect={() => {
              closeMenu();
              void openConversation(c.id);
            }}
          >
            Ouvrir et reprendre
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
          {c.status === 'active' && (
            <MenuItem
              icon="pin"
              onSelect={() => {
                closeMenu();
                void setPinned(c.id, !c.pinned);
              }}
            >
              {c.pinned ? 'Désépingler' : 'Épingler'}
            </MenuItem>
          )}
          {c.status === 'active' && (
            <MenuItem icon="folder" onSelect={() => setMenuView('move')}>
              Déplacer vers…
            </MenuItem>
          )}
          <MenuItem
            icon="book"
            onSelect={() => {
              closeMenu();
              void exportMarkdown(c.id);
            }}
          >
            Exporter en Markdown
          </MenuItem>
          <MenuItem
            icon="archive"
            onSelect={() => {
              closeMenu();
              void setArchived(c.id, c.status === 'active');
            }}
          >
            {c.status === 'active' ? 'Archiver' : 'Désarchiver'}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon="trash"
            danger
            onSelect={() => {
              closeMenu();
              askRemoveConversation(c);
            }}
          >
            Supprimer…
          </MenuItem>
        </Menu>
      )}
    </div>
  );
}

/** Exporte le fil affiché d'une conversation dans un fichier Markdown choisi. */
async function exportMarkdown(id: string): Promise<void> {
  try {
    const file = await window.nucleus.conversations.exportMarkdown(id);
    if (file) useToast.getState().show(`Conversation exportée : ${file}`);
  } catch (e) {
    useToast.getState().error(errorMessage(e));
  }
}

export function askRemoveConversation(c: Conversation): void {
  useDialogs.getState().open({
    kind: 'confirm',
    title: 'Supprimer la conversation ?',
    body:
      `« ${c.title} » et ${c.messageCount > 1 ? `ses ${c.messageCount} messages seront supprimés` : 'son message sera supprimé'} ` +
      'définitivement. Pour la garder hors de la liste, préférez l’archivage.',
    confirmLabel: 'Supprimer',
    onConfirm: () => useConversations.getState().remove(c.id),
  });
}

function RenameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(title);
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
      className={styles.rename}
      value={value}
      maxLength={LIMITS.conversationTitle}
      aria-label="Nouveau titre de la conversation"
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(value.trim() || null);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(value.trim() || null)}
    />
  );
}

/** Texte avant le premier passage trouvé : raccourci pour que celui-ci reste visible sur une ligne. */
const LEAD = 14;

/** Extrait avec les passages trouvés surlignés (sans HTML : découpage sur les marqueurs). */
export function Highlighted({ text }: { text: string }) {
  const first = text.indexOf(HIGHLIGHT_START);
  let focused = text;
  if (first > LEAD + 6) {
    const space = text.indexOf(' ', first - LEAD);
    focused = `…${text.slice(space >= 0 && space < first ? space + 1 : first - LEAD)}`;
  }
  const parts = focused.split(HIGHLIGHT_START);
  return (
    <>
      {parts.map((part, i) => {
        if (i === 0) return <span key={i}>{part}</span>;
        const [match, rest] = part.split(HIGHLIGHT_END);
        return (
          <span key={i}>
            <mark>{match}</mark>
            {rest}
          </span>
        );
      })}
    </>
  );
}
