import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { DEFAULT_MODEL, LIMITS } from '../../../../shared/catalog';
import type { ConversationSettings, Message, SpaceData } from '../../../../shared/types';
import { copyText } from '../../lib/clipboard';
import { errorMessage } from '../../lib/errors';
import { typeLookup } from '../../lib/agentTypes';
import { swatch, typeSwatch } from '../../lib/colors';
import { messageTime } from '../../lib/format';
import { useAi } from '../../stores/ai';
import { useConversations } from '../../stores/conversations';
import { usePage } from '../../stores/page';
import { useSettings } from '../../stores/settings';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { useToast } from '../../stores/toast';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { agentLabel } from '../conversations/ConversationPanel';
import { SERVICES } from '../integrations/services';
import { effectiveConfig } from '../space/inheritance';
import { buildTree } from '../space/tree';
import styles from './Chat.module.css';
import { Markdown } from './Markdown';

/** Conversation ouverte au centre, à la place de l'espace (décision D6) ; retour en un clic. */
export function ChatView() {
  const open = useConversations((s) => s.open);
  const data = useSpace((s) => s.data);
  if (!open || !data) return null;
  // La clé remet la vue à zéro (brouillon, défilement) quand on change de conversation.
  return (
    <Chat
      key={
        open.kind === 'draft' ? `draft-${open.agentId ?? open.projectId}-${open.ticket?.key ?? ''}` : open.id
      }
      data={data}
    />
  );
}

const EMPTY_STREAM = { text: '', reasoning: '' };

/** Touche d'envoi (Réglages › Conversations) : Entrée, ou Ctrl + Entrée (Entrée seule va alors à la ligne). */
function isSend(e: KeyboardEvent<HTMLTextAreaElement>, sendKey: ConversationSettings['sendKey']): boolean {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return false;
  return sendKey === 'enter' ? !e.shiftKey : e.ctrlKey || e.metaKey;
}

function Chat({ data }: { data: SpaceData }) {
  const theme = useTheme((s) => s.theme);
  const select = useSpace((s) => s.select);
  const aiStatus = useAi((s) => s.status);
  const { open, current, messages, olderCursor, sending, streams, generating, replyError } =
    useConversations();
  const { close, send, loadOlder, setArchived, reply, stop, regenerate, edit, showVersion } =
    useConversations.getState();
  const scroller = useRef<HTMLDivElement>(null);

  const projectId = open?.kind === 'draft' ? open.projectId : current?.projectId;
  const agentId = open?.kind === 'draft' ? open.agentId : (current?.agentId ?? null);
  const project = data.projects.find((p) => p.id === projectId);
  const agent = agentId ? data.agents.find((a) => a.id === agentId) : undefined;
  const agentType = agent ? typeLookup(data.agentTypes)(agent.kind) : undefined;
  const tree = buildTree(data);
  const model = agent ? effectiveConfig(tree, agent.id).model.value : DEFAULT_MODEL;
  const agentName = agent?.name ?? (current ? agentLabel(current, data) : (project?.name ?? ''));
  const color = agentType
    ? typeSwatch(agentType, theme)
    : project
      ? swatch(project.color, theme)
      : { fill: 'var(--text-3)', ink: 'var(--text-3)' };
  const title = current?.title ?? 'Nouvelle conversation';
  // Ticket à l'origine de la conversation (« Discuter de ce ticket »), ou du brouillon en cours.
  const ticket = current?.ticket ?? (open?.kind === 'draft' ? open.ticket : undefined) ?? null;
  const openTicket = () => {
    if (!ticket) return;
    window.nucleus.tickets.open(ticket.url).catch((e: unknown) => useToast.getState().error(errorMessage(e)));
  };
  const archived = current?.status === 'archived';
  const busyId = current ? generating[current.id] : undefined;
  const last = messages.at(-1);
  const keyMissing = aiStatus !== null && !aiStatus.configured;
  // Modifier ou recommencer relance une réponse : impossible dans ces cas.
  const replyBlocked = archived || agent?.status === 'paused' || (!agent && !!current?.agentNameSnapshot);
  const locked = !!busyId || sending;
  // Dernier message sans réponse (après une erreur au lancement, une fermeture, ou avant l'intégration IA).
  const unanswered = !busyId && !sending && last?.role === 'user' && !archived;

  // Défilement : en bas à l'ouverture et à chaque nouveau message ; on suit la réponse tant qu'on est en bas.
  const stick = useRef(true);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const lastId = last?.id;
  const streamed = busyId
    ? (streams[busyId]?.text.length ?? 0) + (streams[busyId]?.reasoning.length ?? 0)
    : 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    stick.current = true;
  }, [lastId]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [streamed, replyError]);
  useLayoutEffect(() => {
    const el = scroller.current;
    const saved = anchor.current;
    if (!el || !saved) return;
    el.scrollTop = el.scrollHeight - saved.height + saved.top;
    anchor.current = null;
  }, [messages.length]);

  const showOlder = () => {
    const el = scroller.current;
    if (el) anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    void loadOlder();
  };

  const gotoAgent = () => {
    close();
    select(agentId && agent ? agentId : (projectId ?? ''), { toggle: false });
  };
  const openSettings = () => usePage.getState().openSettings('ai');

  return (
    <section className={styles.chat} aria-label="Conversation" data-testid="chat">
      <header className={styles.head}>
        <Button icon="back" onClick={close}>
          Espace Nucléus
        </Button>
        <div className={styles.titleBlock}>
          <h2 className={styles.title}>{title}</h2>
          <button type="button" className={styles.path} onClick={gotoAgent} title="Afficher dans l’espace">
            <span className={styles.dot} style={{ background: color.fill }} />
            {[project?.name, agentName !== project?.name ? agentName : null].filter(Boolean).join(' › ')}
          </button>
        </div>
        {ticket && (
          <button
            type="button"
            className={styles.ticketChip}
            onClick={openTicket}
            title={`${ticket.title} — ouvrir dans ${SERVICES[ticket.kind].name}`}
            data-testid="conversation-ticket"
          >
            <Icon name="ticket" size={14} />
            {ticket.key}
          </button>
        )}
        <span className={styles.chip} title="Modèle de l’agent">
          {model}
        </span>
      </header>

      <div
        className={styles.scroll}
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        <div className={styles.inner}>
          {olderCursor && (
            <button type="button" className={styles.older} onClick={showOlder}>
              Afficher les messages précédents
            </button>
          )}
          {open?.kind === 'draft' && (
            <div className={styles.empty}>
              <span className={styles.orb} style={{ '--c': color.fill } as CSSProperties} />
              <h3>Nouvelle conversation avec {agentName}</h3>
              <p>
                {agent
                  ? `Les instructions et le modèle de ${agent.name} (${agentType?.name ?? ''}) seront utilisés.`
                  : 'Conversation au niveau du projet, avec le modèle par défaut.'}{' '}
                Elle sera enregistrée à l’envoi du premier message et conservée dans l’historique local.
              </p>
              {ticket && (
                <p>
                  Le message ci-dessous reprend le ticket {ticket.key} : relisez-le et complétez-le, il ne
                  part qu’à votre envoi.
                </p>
              )}
              {keyMissing && (
                <p className={styles.keyHint}>
                  {aiStatus?.engine === 'claude-code'
                    ? 'Pour obtenir les réponses, Claude Code doit être installé et connecté à votre forfait : voir les'
                    : 'Pour obtenir les réponses, ajoutez d’abord votre clé API Anthropic dans les'}{' '}
                  <button type="button" className={styles.link} onClick={openSettings}>
                    réglages
                  </button>
                  .
                </p>
              )}
            </div>
          )}
          {messages.map((m) => (
            <MessageView
              key={m.id}
              message={m}
              agentName={agentName}
              color={color.fill}
              stream={m.id === busyId ? (streams[m.id] ?? EMPTY_STREAM) : null}
              isLast={m === last}
              locked={locked}
              replyBlocked={replyBlocked}
              onRetry={
                m === last && m.status === 'error' && !archived ? () => void reply(m.conversationId) : null
              }
              onEdit={edit}
              onRegenerate={regenerate}
              onVersion={showVersion}
            />
          ))}
          {replyError && unanswered ? (
            <div className={styles.notice} role="alert">
              <span>{replyError}</span>
              {keyMissing ? (
                <Button variant="primary" icon="settings" onClick={openSettings}>
                  Ouvrir les réglages
                </Button>
              ) : (
                <Button icon="send" onClick={() => current && void reply(current.id)}>
                  Réessayer
                </Button>
              )}
            </div>
          ) : (
            unanswered &&
            current && (
              <div className={styles.notice}>
                <span>Ce message n’a pas encore de réponse.</span>
                <Button icon="send" onClick={() => void reply(current.id)}>
                  Obtenir une réponse
                </Button>
              </div>
            )
          )}
        </div>
      </div>

      {archived ? (
        <div className={styles.archivedBar}>
          <span>Cette conversation est archivée.</span>
          <Button
            variant="primary"
            icon="archive"
            onClick={() => current && void setArchived(current.id, false)}
          >
            Désarchiver
          </Button>
        </div>
      ) : (
        <Composer
          initialText={open?.kind === 'draft' ? open.text : undefined}
          placeholder={`Écrire à ${agentName}…`}
          busy={!!busyId || sending}
          onSend={(text) => send(text)}
          onStop={busyId && current ? () => void stop(current.id) : null}
        />
      )}
    </section>
  );
}

const MessageView = memo(function MessageView({
  message,
  agentName,
  color,
  stream,
  isLast,
  locked,
  replyBlocked,
  onRetry,
  onEdit,
  onRegenerate,
  onVersion,
}: {
  message: Message;
  agentName: string;
  color: string;
  /** Contenu reçu en continu, si la réponse est en cours de rédaction. */
  stream: { text: string; reasoning: string } | null;
  isLast: boolean;
  /** Une réponse est en cours (ou un envoi) : rien ne peut changer le fil. */
  locked: boolean;
  /** La conversation ne peut pas recevoir de réponse (archivée, agent en pause ou supprimé). */
  replyBlocked: boolean;
  onRetry: (() => void) | null;
  onEdit: (messageId: string, text: string) => Promise<string | null>;
  onRegenerate: (messageId: string) => Promise<void>;
  onVersion: (messageId: string, offset: -1 | 1) => Promise<void>;
}) {
  const user = message.role === 'user';
  const streaming = stream !== null || message.status === 'streaming' || message.status === 'pending';
  const text = stream ? stream.text : message.content;
  const reasoning = stream ? stream.reasoning : message.reasoning;
  const tokens = message.outputTokens ? ` · ${message.outputTokens.toLocaleString('fr-FR')} tokens` : '';
  const reasoningMode = useSettings((st) => st.conversations.reasoning);
  const showMeta = useSettings((st) => st.conversations.showMeta);
  const [editing, setEditing] = useState(false);
  const canChange = !locked && !replyBlocked;

  const actions = !streaming && !editing && (
    <MessageActions
      message={message}
      pinned={isLast && !user}
      onCopy={message.content.trim() ? () => copyText(message.content) : null}
      onEdit={user && canChange ? () => setEditing(true) : null}
      onRegenerate={
        !user && isLast && canChange && message.status === 'complete'
          ? () => void onRegenerate(message.id)
          : null
      }
      onVersion={message.versionCount > 1 ? (offset) => void onVersion(message.id, offset) : null}
      versionsLocked={locked}
    />
  );

  if (user) {
    return (
      <article
        className={`${styles.message} ${styles.user}`}
        data-testid="message"
        data-status={message.status}
      >
        <div className={`${styles.userColumn} ${editing ? styles.editingColumn : ''}`}>
          {editing ? (
            <EditBox
              initial={message.content}
              onCancel={() => setEditing(false)}
              onSubmit={async (next) => {
                // En cas de succès, le fil est remplacé : ce message laisse place à sa nouvelle version.
                const error = await onEdit(message.id, next);
                if (!error) setEditing(false);
                return error;
              }}
            />
          ) : (
            <div className={styles.body}>
              <div className={styles.meta}>
                <b>Vous</b> · {messageTime(message.createdAt)}
              </div>
              <p className={styles.plain}>{text}</p>
            </div>
          )}
          {actions}
        </div>
      </article>
    );
  }

  return (
    <article
      className={`${styles.message} ${styles.assistant}`}
      data-testid="message"
      data-status={message.status}
      aria-busy={streaming || undefined}
    >
      <span className={styles.avatar} style={{ '--c': color } as CSSProperties} />
      <div className={styles.body}>
        <div className={styles.meta}>
          <b>{agentName}</b> · {messageTime(message.createdAt)}
          {!streaming && showMeta && message.model && (
            <span className={styles.metaModel}>
              {' '}
              · {message.model}
              {tokens}
            </span>
          )}
        </div>
        {reasoning && reasoningMode !== 'hidden' && (
          <details className={styles.reasoning} data-testid="reasoning" open={reasoningMode === 'expanded'}>
            <summary>{streaming && !text ? 'Réflexion en cours…' : 'Réflexion'}</summary>
            <p>{reasoning}</p>
          </details>
        )}
        {text ? (
          <div className={streaming ? styles.streaming : undefined}>
            <Markdown text={text} />
          </div>
        ) : (
          streaming && (
            <div className={styles.typing} role="status" aria-label={`${agentName} rédige une réponse`}>
              <span />
              <span />
              <span />
            </div>
          )
        )}
        {message.status === 'complete' && message.stopReason === 'max_tokens' && (
          <p className={styles.truncated}>
            Réponse tronquée : la longueur maximale a été atteinte (réglable dans l’onglet Modèle de l’agent).
          </p>
        )}
        {message.status === 'error' && (
          <div className={styles.failure} role="alert">
            <Icon name="close" size={14} />
            <span>{message.error ?? 'La réponse a échoué.'}</span>
            {onRetry && (
              <button type="button" className={styles.retry} onClick={onRetry}>
                Réessayer
              </button>
            )}
          </div>
        )}
        {actions}
      </div>
    </article>
  );
});

/** Boutons sous un message : versions (toujours visibles), copier, modifier, recommencer (au survol). */
function MessageActions({
  message,
  pinned,
  onCopy,
  onEdit,
  onRegenerate,
  onVersion,
  versionsLocked,
}: {
  message: Message;
  /** Toujours visibles (dernière réponse), sinon au survol ou au clavier. */
  pinned: boolean;
  onCopy: (() => Promise<boolean>) | null;
  onEdit: (() => void) | null;
  onRegenerate: (() => void) | null;
  onVersion: ((offset: -1 | 1) => void) | null;
  versionsLocked: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!onCopy && !onEdit && !onRegenerate && !onVersion) return null;
  const what = message.role === 'user' ? 'le message' : 'la réponse';

  return (
    <div className={styles.actions} data-pinned={pinned || undefined} data-testid="message-actions">
      {onVersion && (
        <span className={styles.versions}>
          <button
            type="button"
            className={styles.action}
            aria-label="Version précédente"
            disabled={versionsLocked || message.versionIndex <= 1}
            onClick={() => onVersion(-1)}
          >
            <Icon name="chevronLeft" size={14} />
          </button>
          <span
            className={styles.versionLabel}
            aria-label={`Version ${message.versionIndex} sur ${message.versionCount}`}
            data-testid="version"
          >
            {message.versionIndex}/{message.versionCount}
          </span>
          <button
            type="button"
            className={styles.action}
            aria-label="Version suivante"
            disabled={versionsLocked || message.versionIndex >= message.versionCount}
            onClick={() => onVersion(1)}
          >
            <Icon name="chevron" size={14} />
          </button>
        </span>
      )}
      <span className={styles.tools}>
        {onCopy && (
          <button
            type="button"
            className={styles.action}
            aria-label={copied ? 'Copié' : `Copier ${what}`}
            title={copied ? 'Copié' : 'Copier'}
            onClick={async () => setCopied(await onCopy())}
          >
            <Icon name={copied ? 'check' : 'copy'} size={15} />
          </button>
        )}
        {onEdit && (
          <button
            type="button"
            className={styles.action}
            aria-label="Modifier le message"
            title="Modifier"
            onClick={onEdit}
          >
            <Icon name="edit" size={15} />
          </button>
        )}
        {onRegenerate && (
          <button
            type="button"
            className={styles.action}
            aria-label="Recommencer la réponse"
            title="Recommencer"
            onClick={onRegenerate}
          >
            <Icon name="retry" size={15} />
          </button>
        )}
      </span>
    </div>
  );
}

/** Modification d'un message, à sa place : Entrée envoie, Maj + Entrée va à la ligne, Échap annule. */
function EditBox({
  initial,
  onCancel,
  onSubmit,
}: {
  initial: string;
  onCancel: () => void;
  onSubmit: (text: string) => Promise<string | null>;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sendKey = useSettings((st) => st.conversations.sendKey);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const changed = !!text.trim() && text.trim() !== initial.trim();

  const submit = async () => {
    if (!changed || busy) return;
    setBusy(true);
    setError(null);
    const failure = await onSubmit(text);
    if (failure) setError(failure);
    setBusy(false);
  };

  return (
    <form
      className={styles.editBox}
      aria-label="Modifier le message"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <textarea
        ref={ref}
        value={text}
        rows={Math.min(12, Math.max(2, text.split('\n').length))}
        maxLength={LIMITS.message}
        aria-label="Message modifié"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (isSend(e, sendKey)) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      {error && (
        <p className={styles.editError} role="alert">
          {error}
        </p>
      )}
      <div className={styles.editFoot}>
        <span className={styles.editNote}>
          Une nouvelle version sera créée ; l’actuelle reste consultable.
        </span>
        <Button onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={!changed || busy}>
          Envoyer
        </Button>
      </div>
    </form>
  );
}

function Composer({
  initialText,
  placeholder,
  busy,
  onSend,
  onStop,
}: {
  /** Texte proposé (brouillon né d'un ticket) : modifiable, jamais envoyé d'office. */
  initialText?: string;
  placeholder: string;
  busy: boolean;
  onSend: (text: string) => Promise<boolean>;
  /** Présent pendant la rédaction d'une réponse : le bouton d'envoi devient « Arrêter ». */
  onStop: (() => void) | null;
}) {
  const [text, setText] = useState(initialText ?? '');
  const ref = useRef<HTMLTextAreaElement>(null);
  const sendKey = useSettings((st) => st.conversations.sendKey);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    // Texte proposé : le curseur se place à la fin, prêt pour compléter la demande.
    if (el.value) {
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollTop = el.scrollHeight;
    }
  }, []);

  const submit = async () => {
    if (!text.trim() || busy) return;
    const sent = await onSend(text);
    if (sent) setText('');
    ref.current?.focus({ preventScroll: true });
  };

  return (
    <div className={styles.composerWrap}>
      <div className={styles.composer}>
        <textarea
          ref={ref}
          rows={2}
          value={text}
          maxLength={LIMITS.message}
          placeholder={placeholder}
          aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (isSend(e, sendKey)) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {onStop ? (
          <button
            type="button"
            className={`${styles.send} ${styles.stop}`}
            onClick={onStop}
            aria-label="Arrêter la réponse"
          >
            <Icon name="stop" size={16} />
          </button>
        ) : (
          <button
            type="button"
            className={styles.send}
            onClick={() => void submit()}
            disabled={!text.trim() || busy}
            aria-label="Envoyer le message"
          >
            <Icon name="send" size={18} />
          </button>
        )}
      </div>
      <p className={styles.hint}>
        {onStop
          ? 'Réponse en cours… Vous pouvez l’arrêter à tout moment ; le texte déjà reçu est conservé.'
          : sendKey === 'enter'
            ? 'Entrée pour envoyer · Maj + Entrée pour aller à la ligne'
            : 'Ctrl + Entrée pour envoyer · Entrée pour aller à la ligne'}
      </p>
    </div>
  );
}
