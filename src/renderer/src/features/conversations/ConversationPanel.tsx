import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LIMITS } from '../../../../shared/catalog';
import { HIGHLIGHT_END, HIGHLIGHT_START, type Conversation, type SpaceData } from '../../../../shared/types';
import { kindSwatch, swatch } from '../../lib/colors';
import { relativeTime } from '../../lib/format';
import { RECENT_COUNT, useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import { VirtualList } from '../../ui/VirtualList';
import { CORE_ID, buildTree, descendantsOf } from '../space/tree';
import styles from './ConversationPanel.module.css';
import { SEARCH_INPUT_ID } from './search';

type Row =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'conversation'; key: string; conversation: Conversation; excerpt: string | null }
  | { kind: 'more'; key: string; label: string; onClick: () => void }
  | { kind: 'note'; key: string; text: string };

const HEIGHTS: Record<Row['kind'], number> = { header: 34, conversation: 56, more: 52, note: 64 };
const heightOf = (row: Row) => (row.kind === 'conversation' && row.excerpt ? 78 : HEIGHTS[row.kind]);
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
          color: kindSwatch(node.agent.kind, theme).fill,
        };

  // Nouvelle conversation avec le projet ou l'agent sélectionné.
  const target = !node
    ? null
    : node.kind === 'project'
      ? { projectId: node.id, agentId: null, name: node.project.name }
      : { projectId: node.agent.projectId, agentId: node.id, name: node.agent.name };

  const rows = useMemo(() => buildRows(conv, scope.name), [conv, scope.name]);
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
          heightOf={heightOf}
          keyOf={keyOf}
          className={styles.list}
          label="Liste des conversations"
          testId="conversation-list"
          onEndReached={onEndReached}
          render={(row) => <RowView row={row} data={data} />}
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

function buildRows(conv: ReturnType<typeof useConversations.getState>, scopeName: string): Row[] {
  const rows: Row[] = [];
  const item = (c: Conversation, excerpt: string | null = null): Row => ({
    kind: 'conversation',
    key: c.id,
    conversation: c,
    excerpt,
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

  if (conv.view === 'active' && conv.pinned.length) {
    rows.push({ kind: 'header', key: 'h-pinned', label: 'Épinglées' });
    for (const c of conv.pinned) rows.push(item(c));
  }
  if (conv.recent.length) {
    const label = conv.view === 'archived' ? 'Archivées' : conv.showAll ? 'Toutes' : 'Récentes';
    rows.push({ kind: 'header', key: 'h-recent', label });
    for (const c of conv.recent) rows.push(item(c));
  }
  if (conv.recentTotal > RECENT_COUNT) {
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

function RowView({ row, data }: { row: Row; data: SpaceData }) {
  switch (row.kind) {
    case 'header':
      return <div className={styles.section}>{row.label}</div>;
    case 'more':
      return (
        <button type="button" className={styles.more} onClick={row.onClick}>
          {row.label}
        </button>
      );
    case 'note':
      return <p className={styles.note}>{row.text}</p>;
    case 'conversation':
      return <ConversationItem conversation={row.conversation} excerpt={row.excerpt} data={data} />;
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
}: {
  conversation: Conversation;
  excerpt: string | null;
  data: SpaceData;
}) {
  const theme = useTheme((s) => s.theme);
  const scope = useConversations((s) => s.scope);
  const open = useConversations((s) => s.open);
  const { openConversation, rename, setPinned, setArchived } = useConversations.getState();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState(false);

  const project = data.projects.find((p) => p.id === c.projectId);
  const meta = [
    ...(scope.kind !== 'project' && project ? [project.name] : []),
    agentLabel(c, data),
    relativeTime(c.lastMessageAt),
  ].join(' · ');
  const current = open?.kind === 'conversation' && open.id === c.id;
  const closeMenu = useCallback(() => setMenu(null), []);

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
      data-testid="conversation-item"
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
        onClick={(e) => setMenu(menu ? null : e.currentTarget)}
      >
        <Icon name="more" size={18} strokeWidth={3} />
      </button>
      {menu && (
        <Menu anchor={menu} label="Actions de la conversation" onClose={closeMenu}>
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
