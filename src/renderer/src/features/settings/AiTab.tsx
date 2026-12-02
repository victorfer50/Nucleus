import { useEffect, useRef } from 'react';
import { EFFORTS, LIMITS, MODELS, type Effort } from '../../../../shared/catalog';
import type { AiSettings } from '../../../../shared/types';
import { useAgentTypes } from '../../lib/agentTypes';
import { ALL_AGENTS, usePage } from '../../stores/page';
import { useSettings } from '../../stores/settings';
import { useSpace } from '../../stores/space';
import { AutoField, Segmented, Switch, controlStyles } from '../../ui/controls';
import { AiEngine } from './AiEngine';
import { Row, Section } from './parts';
import styles from './Settings.module.css';

const DEFAULT_EFFORT = 'default';

function ModelSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (model: string) => void;
}) {
  const models = (MODELS as readonly string[]).includes(value) ? [...MODELS] : [...MODELS, value];
  return (
    <select
      id={id}
      className={`${controlStyles.select} ${styles.select}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {models.map((m) => (
        <option key={m} value={m}>
          {m}
        </option>
      ))}
    </select>
  );
}

/**
 * Instructions communes : à tous les agents (réglage) ou à un type d'agent (table des types).
 * Ordre d'envoi : communes à tous, puis communes au type, puis celles de l'agent.
 */
function CommonInstructions() {
  const common = useSettings((s) => s.ai.commonInstructions);
  const update = useSettings((s) => s.update);
  const updateAgentType = useSpace((s) => s.updateAgentType);
  const types = useAgentTypes();
  const target = usePage((s) => s.instructionsFor);
  const setTarget = usePage((s) => s.setInstructionsFor);
  const type = types.find((t) => t.id === target);
  const withInstructions = types.filter((t) => t.instructions.trim());
  const focus = usePage((s) => s.focusInstructions);
  const anchor = useRef<HTMLDivElement>(null);

  // Arrivée par un lien (type d'agent, inspecteur) : la section est amenée à l'écran.
  useEffect(() => {
    if (!focus) return;
    anchor.current?.scrollIntoView({ block: 'start' });
    usePage.getState().instructionsFocused();
  }, [focus]);

  return (
    <div ref={anchor}>
      <Section title="Instructions communes">
        <Row
          label="S’appliquent à"
          description="Tous les agents, ou seulement les agents d’un type."
          htmlFor="settings-instructions-target"
        >
          <select
            id="settings-instructions-target"
            className={`${controlStyles.select} ${styles.select}`}
            value={type ? type.id : ALL_AGENTS}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value={ALL_AGENTS}>Tous les agents</option>
            <optgroup label="Agents d’un type">
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.instructions.trim() ? ' ✓' : ''}
                </option>
              ))}
            </optgroup>
          </select>
        </Row>
        <div className={styles.stack}>
          {type ? (
            <AutoField
              key={type.id}
              id="settings-type-instructions"
              label={`Instructions communes aux agents « ${type.name} »`}
              multiline
              rows={6}
              value={type.instructions}
              maxLength={LIMITS.systemPrompt}
              placeholder="Ex. Écris des tests pour chaque modification. Respecte les conventions du projet."
              onSave={(instructions) => void updateAgentType(type.id, { instructions })}
              hint={`Ajoutées après les instructions communes à tous et avant celles de chaque agent de ce type (${type.agentCount} actuellement), dès la prochaine réponse.`}
            />
          ) : (
            <AutoField
              key={ALL_AGENTS}
              id="settings-common-instructions"
              label="Instructions communes à tous les agents"
              multiline
              rows={6}
              value={common}
              maxLength={LIMITS.systemPrompt}
              placeholder="Ex. Réponds en français, de façon concise. Signale clairement tes hypothèses."
              onSave={(commonInstructions) => void update('ai', { commonInstructions })}
              hint="Ajoutées en premier, avant les instructions du type puis celles de chaque agent. Elles s’appliquent aussi aux conversations de projet, dès la prochaine réponse."
            />
          )}
          <p className={styles.note}>
            {withInstructions.length
              ? `Types avec des instructions communes : ${withInstructions.map((t) => t.name).join(', ')}.`
              : 'Aucun type d’agent n’a encore d’instructions communes.'}
          </p>
        </div>
      </Section>
    </div>
  );
}

export function AiTab() {
  const ai = useSettings((s) => s.ai);
  const update = useSettings((s) => s.update);
  const set = (patch: Partial<AiSettings>) => void update('ai', patch);

  const validateTokens = (v: string) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= LIMITS.maxTokens
      ? null
      : `Un nombre entier entre 1 et ${LIMITS.maxTokens.toLocaleString('fr-FR')} est attendu.`;
  };

  return (
    <>
      <section aria-label="Moteur des réponses">
        <AiEngine />
      </section>

      <Section title="Réglages par défaut des nouveaux agents">
        <Row
          label="Modèle"
          description="Donné à chaque nouvel agent racine ; ses sous-agents en héritent. Les agents existants ne changent pas."
          htmlFor="settings-default-model"
        >
          <ModelSelect
            id="settings-default-model"
            value={ai.defaultModel}
            onChange={(defaultModel) => set({ defaultModel })}
          />
        </Row>
        <Row
          label="Effort de raisonnement"
          description="Plus l’effort est élevé, plus le modèle réfléchit avant de répondre."
        >
          <Segmented<Effort | typeof DEFAULT_EFFORT>
            label="Effort par défaut"
            options={[
              { value: DEFAULT_EFFORT, label: 'défaut' },
              ...EFFORTS.map((e) => ({ value: e, label: e })),
            ]}
            value={ai.defaultEffort ?? DEFAULT_EFFORT}
            onChange={(v) => set({ defaultEffort: v === DEFAULT_EFFORT ? null : v })}
          />
        </Row>
        <div className={styles.stack}>
          <AutoField
            id="settings-default-tokens"
            label="Longueur maximale de réponse (tokens)"
            type="number"
            mono
            value={String(ai.defaultMaxTokens)}
            validate={validateTokens}
            onSave={(v) => set({ defaultMaxTokens: Number(v) })}
            hint="Réflexion comprise. Ne s’applique pas avec le moteur Claude Code."
          />
        </div>
      </Section>

      <CommonInstructions />

      <Section title="Conversations de projet">
        <Row
          label="Modèle des conversations sans agent"
          description="Utilisé par les conversations ouvertes au niveau d’un projet."
          htmlFor="settings-project-model"
        >
          <ModelSelect
            id="settings-project-model"
            value={ai.projectModel}
            onChange={(projectModel) => set({ projectModel })}
          />
        </Row>
      </Section>

      <Section title="Fiabilité">
        <Switch
          label="Nouvelle tentative automatique"
          description="Après une coupure réseau, une surcharge ou une erreur passagère du service, la réponse est relancée une fois au bout de 2 secondes (seulement si rien n’a encore été reçu)."
          checked={ai.autoRetry}
          onChange={(autoRetry) => set({ autoRetry })}
        />
      </Section>
    </>
  );
}
