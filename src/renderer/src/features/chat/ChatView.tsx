import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AGENT_KINDS, DEFAULT_MODEL, LIMITS } from '../../../../shared/catalog';
import type { Message, SpaceData } from '../../../../shared/types';
import { kindSwatch, swatch } from '../../lib/colors';
import { messageTime } from '../../lib/format';
import { useAi } from '../../stores/ai';
import { useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { agentLabel } from '../conversations/ConversationPanel';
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
    <Chat key={open.kind === 'draft' ? `draft-${open.agentId ?? open.projectId}` : open.id} data={data} />
  );
}

const EMPTY_STREAM = { text: '', reasoning: '' };

function Chat({ data }: { data: SpaceData }) {
  const theme = useTheme((s) => s.theme);
  const select = useSpace((s) => s.select);
  const aiStatus = useAi((s) => s.status);
  const openDialog = useDialogs((s) => s.open);
  const { open, current, messages, olderCursor, sending, streams, generating, replyError } =
    useConversations();
  const { close, send, loadOlder, setArchived, reply, stop } = useConversations.getState();
  const scroller = useRef<HTMLDivElement>(null);

  const projectId = open?.kind === 'draft' ? open.projectId : current?.projectId;
  const agentId = open?.kind === 'draft' ? open.agentId : (current?.agentId ?? null);
  const project = data.projects.find((p) => p.id === projectId);
  const agent = agentId ? data.agents.find((a) => a.id === agentId) : undefined;
  const tree = buildTree(data);
  const model = agent ? effectiveConfig(tree, agent.id).model.value : DEFAULT_MODEL;
  const agentName = agent?.name ?? (current ? agentLabel(current, data) : (project?.name ?? ''));
  const color = agent
    ? kindSwatch(agent.kind, theme)
    : project
      ? swatch(project.color, theme)
      : { fill: 'var(--text-3)', ink: 'var(--text-3)' };
  const title = current?.title ?? 'Nouvelle conversation';
  const archived = current?.status === 'archived';
  const busyId = current ? generating[current.id] : undefined;
  const last = messages.at(-1);
  const keyMissing = aiStatus !== null && !aiStatus.configured;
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
  const openSettings = () => openDialog({ kind: 'settings' });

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
                  ? `Les instructions et le modèle de ${agent.name} (${AGENT_KINDS[agent.kind].label}) seront utilisés.`
                  : 'Conversation au niveau du projet, avec le modèle par défaut.'}{' '}
                Elle sera enregistrée à l’envoi du premier message et conservée dans l’historique local.
              </p>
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
              onRetry={
                m === last && m.status === 'error' && !archived ? () => void reply(m.conversationId) : null
              }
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
  onRetry,
}: {
  message: Message;
  agentName: string;
  color: string;
  /** Contenu reçu en continu, si la réponse est en cours de rédaction. */
  stream: { text: string; reasoning: string } | null;
  onRetry: (() => void) | null;
}) {
  const user = message.role === 'user';
  const streaming = stream !== null || message.status === 'streaming' || message.status === 'pending';
  const text = stream ? stream.text : message.content;
  const reasoning = stream ? stream.reasoning : message.reasoning;
  const tokens = message.outputTokens ? ` · ${message.outputTokens.toLocaleString('fr-FR')} tokens` : '';

  return (
    <article
      className={`${styles.message} ${user ? styles.user : styles.assistant}`}
      data-testid="message"
      data-status={message.status}
      aria-busy={streaming || undefined}
    >
      {!user && <span className={styles.avatar} style={{ '--c': color } as CSSProperties} />}
      <div className={styles.body}>
        <div className={styles.meta}>
          <b>{user ? 'Vous' : agentName}</b> · {messageTime(message.createdAt)}
          {!user && !streaming && message.model && (
            <span className={styles.metaModel}>
              {' '}
              · {message.model}
              {tokens}
            </span>
          )}
        </div>
        {!user && reasoning && (
          <details className={styles.reasoning} data-testid="reasoning">
            <summary>{streaming && !text ? 'Réflexion en cours…' : 'Réflexion'}</summary>
            <p>{reasoning}</p>
          </details>
        )}
        {user ? (
          <p className={styles.plain}>{text}</p>
        ) : text ? (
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
        {!user && message.status === 'complete' && message.stopReason === 'max_tokens' && (
          <p className={styles.truncated}>
            Réponse tronquée : la longueur maximale a été atteinte (réglable dans l’onglet Modèle de l’agent).
          </p>
        )}
        {!user && message.status === 'error' && (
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
      </div>
    </article>
  );
});

function Composer({
  placeholder,
  busy,
  onSend,
  onStop,
}: {
  placeholder: string;
  busy: boolean;
  onSend: (text: string) => Promise<boolean>;
  /** Présent pendant la rédaction d'une réponse : le bouton d'envoi devient « Arrêter ». */
  onStop: (() => void) | null;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);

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
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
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
          : 'Entrée pour envoyer · Maj + Entrée pour aller à la ligne'}
      </p>
    </div>
  );
}
