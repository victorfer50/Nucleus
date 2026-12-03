import { useState, type CSSProperties } from 'react';
import {
  DEFAULT_MODEL,
  EFFORTS,
  LIMITS,
  MODELS,
  PERMISSION_MODES,
  PERMISSION_MODE_KEYS,
  TOOL_CATALOG,
  TOOL_DESCRIPTIONS,
  TOOL_KEYS,
  type Effort,
  type PermissionMode,
} from '../../../../shared/catalog';
import type { Agent } from '../../../../shared/types';
import { useAgentTypes, useTypeOf } from '../../lib/agentTypes';
import { typeSwatch } from '../../lib/colors';
import { usePage } from '../../stores/page';
import { useAi } from '../../stores/ai';
import { useConversations } from '../../stores/conversations';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { AutoField, Button, Field, Segmented, Switch, Tabs, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { askRemoveAgent } from '../dialogs/actions';
import { effectiveConfig, type Inherited } from '../space/inheritance';
import { CORE_ID, ancestorsOf, childrenOf, descendantsOf, nameOf, type TreeIndex } from '../space/tree';
import styles from './Inspector.module.css';
import { Actions, AgentAdds, AgentRow, Section, requiredName } from './parts';

type Tab = 'profil' | 'prompt' | 'model' | 'tools';
const TABS: { value: Tab; label: string }[] = [
  { value: 'profil', label: 'Profil' },
  { value: 'prompt', label: 'Instructions' },
  { value: 'model', label: 'Modèle' },
  { value: 'tools', label: 'Outils' },
];

interface Props {
  tree: TreeIndex;
  agent: Agent;
}

export function AgentInspector({ tree, agent }: Props) {
  const [tab, setTab] = useState<Tab>('profil');
  const updateAgent = useSpace((s) => s.updateAgent);
  const openDialog = useDialogs((s) => s.open);
  const theme = useTheme((s) => s.theme);
  const type = useTypeOf()(agent.kind);
  const colors = typeSwatch(type, theme);
  const chain = ancestorsOf(tree, agent.id)
    .filter((id) => id !== CORE_ID)
    .reverse();
  const level = chain.length; // 1 = agent racine (seul le projet au-dessus)
  const paused = agent.status === 'paused';
  const addSubAgent = () => openDialog({ kind: 'agent', projectId: agent.projectId, parentId: agent.id });
  const designSubAgents = () =>
    openDialog({ kind: 'agent-design', projectId: agent.projectId, parentId: agent.id });

  return (
    <>
      <header className={styles.head}>
        <span className={`${styles.disc} ${styles.ring}`} style={{ '--ci': colors.ink } as CSSProperties}>
          <Icon name={type.icon} size={24} strokeWidth={2} />
        </span>
        <div className={styles.headText}>
          <div className={styles.kicker}>{level === 1 ? 'Agent' : `Sous-agent · niveau ${level}`}</div>
          <h2 className={styles.name}>{agent.name}</h2>
          <div className={styles.path}>{chain.map((id) => nameOf(tree, id)).join(' › ')}</div>
          <div className={styles.chips}>
            <span
              className={styles.typeChip}
              style={{ '--c': colors.fill, '--ci': colors.ink } as CSSProperties}
            >
              {type.name}
            </span>
            <button
              type="button"
              className={`${styles.status} ${styles.statusButton} ${paused ? styles.paused : ''}`}
              onClick={() => void updateAgent(agent.id, { status: paused ? 'active' : 'paused' })}
              title={paused ? 'Réactiver l’agent' : 'Mettre l’agent en pause'}
              aria-label={`Statut : ${paused ? 'en pause' : 'actif'}. ${paused ? 'Réactiver' : 'Mettre en pause'}`}
            >
              {paused ? 'En pause' : 'Actif'}
            </button>
          </div>
        </div>
      </header>

      <Tabs label="Configuration de l’agent" tabs={TABS} value={tab} onChange={setTab} color={colors.ink} />
      {tab === 'profil' && (
        <ProfileTab
          tree={tree}
          agent={agent}
          onAddSubAgent={addSubAgent}
          onDesignSubAgents={designSubAgents}
        />
      )}
      {tab === 'prompt' && <PromptTab agent={agent} />}
      {tab === 'model' && <ModelTab tree={tree} agent={agent} />}
      {tab === 'tools' && <ToolsTab agent={agent} />}

      <Actions>
        <Button
          variant="primary"
          icon="chat"
          onClick={() => useConversations.getState().openDraft(agent.projectId, agent.id)}
        >
          Conversation
        </Button>
        <Button icon="plus" onClick={addSubAgent}>
          Sous-agent
        </Button>
        <Button variant="quietDanger" onClick={() => void askRemoveAgent(agent.id, agent.name)}>
          Supprimer…
        </Button>
      </Actions>
    </>
  );
}

function ProfileTab({
  tree,
  agent,
  onAddSubAgent,
  onDesignSubAgents,
}: Props & { onAddSubAgent: () => void; onDesignSubAgents: () => void }) {
  const select = useSpace((s) => s.select);
  const updateAgent = useSpace((s) => s.updateAgent);
  const moveAgent = useSpace((s) => s.moveAgent);
  const types = useAgentTypes();
  const children = childrenOf(tree, agent.id);

  // Parents possibles : la racine du projet ou tout agent du projet hors de sa propre branche.
  const branch = new Set([agent.id, ...descendantsOf(tree, agent.id)]);
  const parents: { id: string; label: string }[] = [];
  const walk = (id: string, depth: number) => {
    for (const child of childrenOf(tree, id)) {
      if (branch.has(child)) continue;
      parents.push({ id: child, label: `${'   '.repeat(depth)}${nameOf(tree, child)}` });
      walk(child, depth + 1);
    }
  };
  walk(agent.projectId, 0);

  return (
    <>
      <Section flush>
        <AutoField
          id="agent-name"
          label="Nom"
          value={agent.name}
          maxLength={LIMITS.name}
          validate={requiredName}
          onSave={(name) => void updateAgent(agent.id, { name: name.trim() })}
        />
        <Field label="Type" htmlFor="agent-kind">
          <select
            id="agent-kind"
            className={controlStyles.select}
            value={agent.kind}
            onChange={(e) => void updateAgent(agent.id, { kind: e.target.value })}
          >
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <AutoField
          id="agent-role"
          label="Rôle"
          value={agent.role}
          maxLength={LIMITS.role}
          multiline
          rows={2}
          onSave={(role) => void updateAgent(agent.id, { role: role.trim() })}
        />
        <Field label="Rattaché à" htmlFor="agent-parent">
          <select
            id="agent-parent"
            className={controlStyles.select}
            value={agent.parentId ?? ''}
            onChange={(e) => void moveAgent(agent.id, e.target.value || null)}
          >
            <option value="">{nameOf(tree, agent.projectId)} (agent racine)</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
      </Section>
      <Section
        title={children.length ? `Sous-agents (${children.length})` : 'Sous-agents'}
        action={
          <AgentAdds
            aiLabel="Créer des sous-agents avec l’IA"
            addLabel="Ajouter un sous-agent"
            onAi={onDesignSubAgents}
            onAdd={onAddSubAgent}
          />
        }
      >
        {children.length === 0 && (
          <p className={styles.note}>
            Aucun sous-agent. Un sous-agent dispose de ses propres instructions, modèle et conversations.
          </p>
        )}
        {children.map((id) => (
          <AgentRow key={id} tree={tree} id={id} onClick={() => select(id, { toggle: false })} />
        ))}
      </Section>
    </>
  );
}

function PromptTab({ agent }: { agent: Agent }) {
  const configureAgent = useSpace((s) => s.configureAgent);
  const type = useTypeOf()(agent.kind);
  const length = agent.config.systemPrompt.length;
  return (
    <Section flush>
      <p className={styles.promptNote}>
        Nucléus ajoute avant elles les instructions communes à tous les agents, puis celles du type «&nbsp;
        {type.name}&nbsp;».{' '}
        <button
          type="button"
          className={styles.linkButton}
          onClick={() => usePage.getState().openTypeInstructions(agent.kind)}
        >
          Les voir dans les réglages
        </button>
      </p>
      <AutoField
        id="agent-prompt"
        label="Instructions système"
        value={agent.config.systemPrompt}
        maxLength={LIMITS.systemPrompt}
        multiline
        rows={15}
        mono
        onSave={(systemPrompt) => void configureAgent(agent.id, { systemPrompt })}
        hint={`${length.toLocaleString('fr-FR')} caractère${length > 1 ? 's' : ''} · Envoyées comme instructions système au début de chaque conversation avec cet agent.`}
      />
    </Section>
  );
}

/** Valeur dont l'agent hériterait s'il ne définissait rien lui-même (parent ou valeur par défaut). */
function inheritedConfig(tree: TreeIndex, agent: Agent) {
  if (agent.parentId) return effectiveConfig(tree, agent.parentId);
  const fallback = <T,>(value: T): Inherited<T> => ({ value, from: 'valeur par défaut' });
  return {
    model: fallback(DEFAULT_MODEL),
    effort: fallback<Effort | null>(null),
    maxTokens: fallback<number | null>(null),
  };
}

function sourceLabel(tree: TreeIndex, agent: Agent, item: Inherited<unknown>): string {
  if (!agent.parentId || item.from === 'valeur par défaut') return 'par défaut';
  return `hérité de ${item.from ?? nameOf(tree, agent.parentId)}`;
}

const INHERIT = 'inherit';

function ModelTab({ tree, agent }: Props) {
  const configureAgent = useSpace((s) => s.configureAgent);
  const inherited = inheritedConfig(tree, agent);
  const { model, effort, maxTokens } = agent.config;
  const models = model && !(MODELS as readonly string[]).includes(model) ? [...MODELS, model] : [...MODELS];

  const keep = agent.parentId ? 'Hériter' : 'Par défaut';
  const modelHint =
    model === null ? `Modèle ${sourceLabel(tree, agent, inherited.model)}.` : 'Modèle choisi pour cet agent.';
  const engine = useAi((s) => s.status?.engine);
  const tokenHint =
    engine === 'claude-code'
      ? 'Non appliquée : Claude Code, le moteur choisi dans les réglages, ne permet pas de la fixer.'
      : maxTokens !== null
        ? 'Laissez vide pour reprendre la valeur héritée.'
        : inherited.maxTokens.value === null
          ? 'Valeur du fournisseur. Saisissez un nombre pour la fixer.'
          : `Valeur héritée de ${inherited.maxTokens.from ?? nameOf(tree, agent.parentId!)} : ${inherited.maxTokens.value.toLocaleString('fr-FR')}.`;
  const effortSource = sourceLabel(tree, agent, inherited.effort);
  const effortHint =
    effort === null
      ? `Effort ${effortSource} : ${inherited.effort.value ?? 'celui du fournisseur'}.`
      : 'Plus l’effort est élevé, plus le modèle raisonne avant de répondre.';

  const validateTokens = (v: string) => {
    if (!v.trim()) return null;
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= LIMITS.maxTokens
      ? null
      : `Un nombre entier entre 1 et ${LIMITS.maxTokens.toLocaleString('fr-FR')} est attendu.`;
  };

  return (
    <Section flush>
      <Field label="Fournisseur" htmlFor="agent-provider">
        <select id="agent-provider" className={controlStyles.select} value={agent.config.provider} disabled>
          <option value="anthropic">Anthropic</option>
          <option value="other" disabled>
            Autres fournisseurs (version ultérieure)
          </option>
        </select>
      </Field>
      <Field label="Modèle" htmlFor="agent-model">
        <select
          id="agent-model"
          className={controlStyles.select}
          value={model ?? ''}
          onChange={(e) => void configureAgent(agent.id, { model: e.target.value || null })}
        >
          <option value="">
            {keep} · {inherited.model.value}
          </option>
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <span className={controlStyles.hint}>{modelHint}</span>
      </Field>
      <Field label="Effort de raisonnement">
        <Segmented<Effort | typeof INHERIT>
          label="Effort de raisonnement"
          options={[
            { value: INHERIT, label: agent.parentId ? 'hérité' : 'défaut' },
            ...EFFORTS.map((e) => ({ value: e, label: e })),
          ]}
          value={effort ?? INHERIT}
          onChange={(v) => void configureAgent(agent.id, { effort: v === INHERIT ? null : v })}
        />
        <span className={controlStyles.hint}>{effortHint}</span>
      </Field>
      <AutoField
        id="agent-max-tokens"
        label="Longueur maximale de réponse (tokens)"
        type="number"
        mono
        value={maxTokens === null ? '' : String(maxTokens)}
        placeholder={
          inherited.maxTokens.value === null
            ? 'Valeur du fournisseur'
            : `${inherited.maxTokens.value} (${agent.parentId ? 'hérité' : 'par défaut'})`
        }
        validate={validateTokens}
        onSave={(v) => void configureAgent(agent.id, { maxTokens: v.trim() ? Number(v) : null })}
        hint={tokenHint}
      />
      <p className={styles.note}>
        Les paramètres proposés dépendent du fournisseur. Ils sont enregistrés par agent ; un champ laissé sur
        « hérité » suit son parent.
      </p>
    </Section>
  );
}

function ToolsTab({ agent }: { agent: Agent }) {
  const configureAgent = useSpace((s) => s.configureAgent);
  const tools = agent.config.tools;
  const toggle = (key: (typeof TOOL_KEYS)[number], on: boolean) =>
    void configureAgent(agent.id, {
      tools: TOOL_KEYS.filter((k) => (k === key ? on : tools.includes(k))),
    });

  return (
    <>
      <Section title="Outils disponibles" flush>
        {TOOL_KEYS.map((key) => (
          <Switch
            key={key}
            label={TOOL_CATALOG[key]}
            description={TOOL_DESCRIPTIONS[key]}
            checked={tools.includes(key)}
            onChange={(on) => toggle(key, on)}
          />
        ))}
      </Section>
      <Section>
        <Field label="Permissions" htmlFor="agent-permissions">
          <select
            id="agent-permissions"
            className={controlStyles.select}
            value={agent.config.permissionMode}
            onChange={(e) =>
              void configureAgent(agent.id, { permissionMode: e.target.value as PermissionMode })
            }
          >
            {PERMISSION_MODE_KEYS.map((k) => (
              <option key={k} value={k}>
                {PERMISSION_MODES[k]}
              </option>
            ))}
          </select>
        </Field>
        <p className={styles.note}>
          Les outils sont déclarés pour plus tard : dans cette version, les agents répondent par du texte et
          n’exécutent aucun outil.
        </p>
      </Section>
    </>
  );
}
