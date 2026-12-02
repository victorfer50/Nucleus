import { useState, type CSSProperties, type FormEvent } from 'react';
import {
  AGENT_TYPE_ICONS,
  AGENT_TYPE_ICON_LABELS,
  COLOR_KEYS,
  LIMITS,
  TOOL_CATALOG,
  TOOL_DESCRIPTIONS,
  TOOL_KEYS,
  type AgentTypeIcon,
  type ColorKey,
  type ToolKey,
} from '../../../../shared/catalog';
import type { AgentType } from '../../../../shared/types';
import { useAgentTypes } from '../../lib/agentTypes';
import { typeSwatch } from '../../lib/colors';
import { useDialogs } from '../../stores/dialogs';
import { usePage } from '../../stores/page';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button, Field, IconPicker, Swatches, controlStyles } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Section } from './parts';
import styles from './Settings.module.css';

interface Draft {
  name: string;
  color: ColorKey;
  icon: AgentTypeIcon;
  tools: ToolKey[];
}

const agentsLabel = (n: number) => (n === 0 ? 'Aucun agent' : n === 1 ? '1 agent' : `${n} agents`);

/** Pastille ronde aux couleurs du type, avec son icône. */
function TypeDisc({ type, size = 36 }: { type: Pick<AgentType, 'color' | 'icon'>; size?: number }) {
  const theme = useTheme((s) => s.theme);
  return (
    <span
      className={styles.typeDisc}
      style={{ '--ci': typeSwatch(type, theme).ink, width: size, height: size } as CSSProperties}
      aria-hidden="true"
    >
      <Icon name={type.icon} size={Math.round(size * 0.5)} strokeWidth={2} />
    </span>
  );
}

/** Formulaire de création ou de modification d'un type. */
function TypeEditor({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  onSubmit: (draft: Draft) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const toggleTool = (key: ToolKey) =>
    set({
      tools: draft.tools.includes(key)
        ? draft.tools.filter((t) => t !== key)
        : TOOL_KEYS.filter((k) => k === key || draft.tools.includes(k)),
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || busy) return;
    setBusy(true);
    const ok = await onSubmit({ ...draft, name: draft.name.trim() });
    setBusy(false);
    if (ok) onCancel();
  };

  return (
    <form className={styles.typeEditor} onSubmit={(e) => void submit(e)} aria-label="Type d’agent">
      <div className={styles.typeEditorHead}>
        <TypeDisc type={draft} size={44} />
        <Field label="Nom" htmlFor="type-name">
          <input
            id="type-name"
            className={controlStyles.input}
            value={draft.name}
            maxLength={LIMITS.name}
            placeholder="Ex. Sécurité"
            autoFocus
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Couleur">
        <Swatches value={draft.color} onChange={(color) => set({ color })} />
      </Field>
      <Field label="Icône">
        <IconPicker<AgentTypeIcon>
          className={styles.typeIcons}
          icons={AGENT_TYPE_ICONS}
          labels={AGENT_TYPE_ICON_LABELS}
          value={draft.icon}
          onChange={(icon) => set({ icon })}
        />
      </Field>
      <Field label="Outils activés à la création d’un agent">
        <div className={styles.chips} role="group" aria-label="Outils activés à la création d’un agent">
          {TOOL_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              className={styles.chip}
              aria-pressed={draft.tools.includes(key)}
              title={TOOL_DESCRIPTIONS[key]}
              onClick={() => toggleTool(key)}
            >
              {draft.tools.includes(key) && <Icon name="check" size={14} strokeWidth={2.4} />}
              {TOOL_CATALOG[key]}
            </button>
          ))}
        </div>
      </Field>
      <p className={styles.note}>
        Les outils se règlent ensuite agent par agent ; changer ceux du type ne modifie pas les agents
        existants.
      </p>
      <div className={styles.actions}>
        <Button onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={!draft.name.trim() || busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function TypeRow({
  type,
  index,
  count,
  editing,
  onEdit,
  onClose,
}: {
  type: AgentType;
  index: number;
  count: number;
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { updateAgentType, moveAgentType, removeAgentType } = useSpace.getState();
  const openDialog = useDialogs((s) => s.open);
  const used = type.agentCount > 0;
  const last = count <= 1;
  const removeHint = used
    ? `Utilisé par ${agentsLabel(type.agentCount).toLowerCase()} : changez d’abord leur type.`
    : last
      ? 'Il faut garder au moins un type d’agent.'
      : `Supprimer le type « ${type.name} »`;
  const instructions = type.instructions.trim();

  const askRemove = () =>
    openDialog({
      kind: 'confirm',
      title: 'Supprimer le type d’agent ?',
      body:
        `Le type « ${type.name} » sera supprimé définitivement` +
        (instructions ? ', avec ses instructions communes.' : '.') +
        ' Aucun agent ne l’utilise.',
      confirmLabel: 'Supprimer le type',
      onConfirm: () => removeAgentType(type.id),
    });

  if (editing) {
    return (
      <TypeEditor
        initial={{ name: type.name, color: type.color, icon: type.icon, tools: type.tools }}
        submitLabel="Enregistrer"
        onSubmit={(draft) => updateAgentType(type.id, draft)}
        onCancel={onClose}
      />
    );
  }

  return (
    <div className={styles.typeRow} data-testid="agent-type">
      <TypeDisc type={type} />
      <div className={styles.typeMain}>
        <b>{type.name}</b>
        <span>
          {agentsLabel(type.agentCount)}
          {' · '}
          {type.tools.length
            ? type.tools.map((t) => TOOL_CATALOG[t]).join(', ')
            : 'aucun outil à la création'}
        </span>
        <button
          type="button"
          className={styles.linkButton}
          onClick={() => usePage.getState().openTypeInstructions(type.id)}
        >
          {instructions
            ? `Instructions communes · ${instructions.length.toLocaleString('fr-FR')} caractères`
            : 'Ajouter des instructions communes'}
        </button>
      </div>
      <div className={styles.typeActions}>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Monter « ${type.name} »`}
          title="Monter"
          disabled={index === 0}
          onClick={() => void moveAgentType(type.id, -1)}
        >
          <Icon name="chevron" size={16} className={styles.up} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Descendre « ${type.name} »`}
          title="Descendre"
          disabled={index === count - 1}
          onClick={() => void moveAgentType(type.id, 1)}
        >
          <Icon name="chevron" size={16} className={styles.down} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Modifier « ${type.name} »`}
          title="Modifier"
          onClick={onEdit}
        >
          <Icon name="edit" size={16} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Supprimer « ${type.name} »`}
          title={removeHint}
          disabled={used || last}
          onClick={askRemove}
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
    </div>
  );
}

/** Réglages › Types d'agent : la liste qui sert à créer les agents et sous-agents. */
export function AgentTypesTab() {
  const types = useAgentTypes();
  const createAgentType = useSpace((s) => s.createAgentType);
  // null : rien en cours ; 'new' : création ; sinon identifiant du type modifié.
  const [editing, setEditing] = useState<string | null>(null);
  const unusedColor = COLOR_KEYS.find((c) => !types.some((t) => t.color === c)) ?? 'violet';

  return (
    <>
      <p className={styles.note}>
        Le type d’un agent donne sa couleur et son icône dans l’espace, les outils activés à sa création et
        des instructions communes, ajoutées à celles de chaque agent de ce type. Un type utilisé par au moins
        un agent ne peut pas être supprimé.
      </p>

      <Section title={`Types disponibles (${types.length})`}>
        {types.map((type, index) => (
          <TypeRow
            key={type.id}
            type={type}
            index={index}
            count={types.length}
            editing={editing === type.id}
            onEdit={() => setEditing(type.id)}
            onClose={() => setEditing(null)}
          />
        ))}
        {editing === 'new' && (
          <TypeEditor
            initial={{ name: '', color: unusedColor, icon: 'hex', tools: ['fs.read'] }}
            submitLabel="Créer le type"
            onSubmit={async (draft) => (await createAgentType(draft)) !== null}
            onCancel={() => setEditing(null)}
          />
        )}
      </Section>

      {editing !== 'new' && (
        <div className={styles.actions}>
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
            Nouveau type
          </Button>
        </div>
      )}
    </>
  );
}
