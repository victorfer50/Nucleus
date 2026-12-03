// Agents proposés par l'IA : à partir des besoins décrits par l'utilisateur, le moteur choisi propose une équipe
// d'agents et de sous-agents (types existants, outils, permissions, instructions, modèle). Rien n'est créé ici :
// la réponse est lue, vérifiée et corrigée au besoin, puis montrée à l'utilisateur qui décide de la créer.
import { z } from 'zod';
import {
  AGENT_DESIGN_MAX,
  EFFORTS,
  LIMITS,
  MODELS,
  TOOL_DESCRIPTIONS,
  TOOL_KEYS,
  type Effort,
  type ToolKey,
} from '../../shared/catalog';
import { foldText } from '../../shared/text';
import type {
  Agent,
  AgentPlan,
  AgentType,
  DesignPermissionMode,
  PlannedAgent,
  Project,
} from '../../shared/types';
import { defaultSystemPrompt } from '../domain/agents';
import { UserError } from '../errors';
import type { ChatProvider, ChatResult, ProviderMessage } from './provider';

/** Première phrase des instructions envoyées au moteur (le fournisseur simulé la reconnaît). */
export const DESIGN_INTRO = 'Tu conçois les équipes d’agents IA de Nucléus.';

/** Assez pour une douzaine d'agents aux instructions détaillées. */
const DESIGN_MAX_TOKENS = 24_000;
/** Longueur maximale des instructions proposées pour un agent. */
const INSTRUCTIONS_MAX = 12_000;

export interface DesignContext {
  project: Project;
  /** Agent qui recevra les sous-agents ; null = nouveaux agents du projet. */
  parent: Agent | null;
  /** Agents existants du projet : l'IA les voit pour ne pas les dupliquer. */
  agents: Agent[];
  /** Types d'agent, dans l'ordre de la liste. */
  types: AgentType[];
}

export interface DesignOptions {
  /** Modèle qui rédige la proposition. */
  model: string;
  request: string;
  refine: { plan: AgentPlan; note: string } | null;
  signal: AbortSignal;
  /** Caractères reçus jusqu'ici (progression affichée). */
  onProgress?: (chars: number) => void;
}

// ---------------------------------------------------------------------------
// Instructions envoyées au moteur
// ---------------------------------------------------------------------------

export function designSystemPrompt(ctx: DesignContext): string {
  const sub = ctx.parent !== null;
  return [
    DESIGN_INTRO,
    'Nucléus organise des projets de développement logiciel avec des agents IA : un projet a des agents, un agent peut avoir des sous-agents.',
    sub
      ? `Ta mission : proposer les sous-agents dont l’agent « ${ctx.parent?.name ?? ''} » a besoin pour les besoins décrits par l’utilisateur, ni plus ni moins.`
      : 'Ta mission : proposer l’équipe d’agents la plus utile au projet pour les besoins décrits par l’utilisateur, ni plus ni moins.',
    '',
    'Principes :',
    '- Chaque agent a une responsabilité claire et distincte, sans doublon avec les agents existants.',
    `- Préfère une équipe resserrée : 2 à 6 agents suffisent le plus souvent ; ${AGENT_DESIGN_MAX} au total au plus, sous-agents compris.`,
    sub
      ? '- Un seul niveau : le champ "subagents" reste vide.'
      : '- Un sous-agent n’a de sens que pour une spécialité précise de son agent parent ; deux niveaux au plus (le champ "subagents" d’un sous-agent reste vide).',
    '- Les noms sont courts (40 caractères au plus), en français, sans le mot « Agent ».',
    '- Les instructions sont rédigées en français, à la deuxième personne (« tu »), propres à ce projet : mission, responsabilités, façon de travailler, livrables attendus, limites. 80 à 250 mots. Les instructions communes du type s’ajoutent d’elles-mêmes : ne les répète pas.',
    '- Outils : seulement ceux dont l’agent a besoin.',
    '- Permission : "read" (lecture seule) pour un agent qui analyse, conseille ou relit ; "ask" (demander confirmation avant d’agir) pour un agent qui modifie des fichiers ou exécute des commandes.',
    '- Modèle : null par défaut (le modèle par défaut s’applique ; un sous-agent hérite de son parent). Indique un modèle seulement si la tâche le justifie : "claude-opus-5-5" pour un raisonnement complexe (architecture, sécurité, revue approfondie), "claude-sonnet-5-5" pour le développement courant, "claude-haiku-5-5" pour des tâches simples, rapides et répétitives.',
    '- Effort : null par défaut, sinon "low", "medium", "high", "xhigh" ou "max".',
    '',
    'Types d’agent disponibles (le champ "type" prend l’identifiant) :',
    ...ctx.types.map(
      (t) => `- ${t.id} : ${t.name}${t.tools.length ? ` (outils habituels : ${t.tools.join(', ')})` : ''}`,
    ),
    '',
    'Outils disponibles :',
    ...TOOL_KEYS.map((key) => `- ${key} : ${TOOL_DESCRIPTIONS[key]}`),
    '',
    'Réponds uniquement par un objet JSON, sans texte ni balise autour, de cette forme :',
    '{',
    '  "summary": "Une ou deux phrases qui expliquent l’équipe proposée.",',
    '  "agents": [',
    '    {',
    '      "name": "Nom court",',
    '      "type": "identifiant d’un type ci-dessus",',
    '      "role": "Ce que fait l’agent, en une phrase",',
    '      "description": "Deux ou trois phrases : périmètre et intérêt pour le projet",',
    '      "instructions": "Instructions de l’agent",',
    '      "tools": ["fs.read"],',
    '      "permission": "read",',
    '      "model": null,',
    '      "effort": null,',
    '      "subagents": []',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

function agentLine(agent: Agent, types: AgentType[], depth: number): string {
  const type = types.find((t) => t.id === agent.kind)?.name ?? agent.kind;
  return `${'  '.repeat(depth)}- ${agent.name} (${type})${agent.role ? ` : ${agent.role}` : ''}`;
}

/** Arborescence des agents existants, sous-agents en retrait. */
function existingTree(agents: Agent[], types: AgentType[], parentId: string | null, depth = 0): string[] {
  return agents
    .filter((a) => a.parentId === parentId)
    .sort((a, b) => a.position - b.position)
    .flatMap((a) => [agentLine(a, types, depth), ...existingTree(agents, types, a.id, depth + 1)]);
}

export function designUserPrompt(ctx: DesignContext, request: string): string {
  const lines = [`Projet : « ${ctx.project.name} »`];
  if (ctx.project.description.trim()) lines.push(`Description du projet : ${ctx.project.description.trim()}`);
  const existing = existingTree(ctx.agents, ctx.types, null);
  lines.push('', 'Agents existants :', ...(existing.length ? existing : ['(aucun)']));
  if (ctx.parent) {
    const parent = ctx.parent;
    const type = ctx.types.find((t) => t.id === parent.kind)?.name ?? parent.kind;
    lines.push(
      '',
      `Agent qui recevra les sous-agents : « ${parent.name} » (${type})`,
      ...(parent.role ? [`Rôle : ${parent.role}`] : []),
      ...(parent.config.systemPrompt.trim()
        ? [`Ses instructions (extrait) : ${parent.config.systemPrompt.trim().slice(0, 1500)}`]
        : []),
    );
  }
  lines.push('', 'Besoins de l’utilisateur :', request.trim());
  return lines.join('\n');
}

/** Proposition déjà faite, renvoyée au moteur sous sa forme JSON (affinage). */
export function planToJson(plan: AgentPlan): string {
  const toJson = (a: PlannedAgent): Record<string, unknown> => ({
    name: a.name,
    type: a.kind,
    role: a.role,
    description: a.description,
    instructions: a.instructions,
    tools: a.tools,
    permission: a.permissionMode,
    model: a.model,
    effort: a.effort,
    subagents: a.children.map(toJson),
  });
  return JSON.stringify({ summary: plan.summary, agents: plan.agents.map(toJson) }, null, 2);
}

export function designMessages(
  ctx: DesignContext,
  options: Pick<DesignOptions, 'request' | 'refine'>,
): ProviderMessage[] {
  const messages: ProviderMessage[] = [{ role: 'user', content: designUserPrompt(ctx, options.request) }];
  if (options.refine) {
    messages.push(
      { role: 'assistant', content: planToJson(options.refine.plan) },
      {
        role: 'user',
        content: [
          'Ajuste ta proposition selon cette précision, en gardant ce qui convient :',
          options.refine.note.trim(),
          '',
          'Réponds uniquement par le JSON complet de la nouvelle proposition.',
        ].join('\n'),
      },
    );
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Lecture et vérification de la réponse
// ---------------------------------------------------------------------------

const text = z
  .string()
  .nullish()
  .transform((v) => v ?? '');
const baseAgentSchema = z.object({
  name: text,
  type: text,
  role: text,
  description: text,
  instructions: text,
  tools: z.array(z.unknown()).nullish(),
  permission: text,
  model: z.unknown(),
  effort: z.unknown(),
});
const rawAgentSchema = baseAgentSchema.extend({ subagents: z.array(baseAgentSchema).nullish() });
const rawPlanSchema = z.object({ summary: text, agents: z.array(rawAgentSchema) });
type RawAgent = z.infer<typeof baseAgentSchema> & { subagents?: z.infer<typeof baseAgentSchema>[] | null };

/** Extrait l'objet JSON d'une réponse (balises de code ou phrase autour tolérées) ; null s'il est illisible. */
export function extractJson(answer: string): unknown {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(answer.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

const oneLine = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max).trim();

/**
 * Transforme la réponse lue en proposition sûre : types existants (sinon le plus proche), outils connus,
 * jamais de mode autonome, modèle et effort du catalogue, longueurs bornées, deux niveaux au plus
 * (un seul pour des sous-agents) et AGENT_DESIGN_MAX agents au total.
 */
export function sanitizePlan(raw: unknown, ctx: DesignContext): AgentPlan | null {
  const parsed = rawPlanSchema.safeParse(raw);
  if (!parsed.success) return null;
  const fallbackType = ctx.parent?.kind ?? ctx.types[0]?.id ?? '';
  const typeOf = (value: string): AgentType | undefined => {
    const wanted = foldText(value.trim());
    return (
      ctx.types.find((t) => t.id === value.trim()) ??
      ctx.types.find((t) => foldText(t.name) === wanted) ??
      ctx.types.find((t) => t.id === fallbackType)
    );
  };
  const names = new Set<string>();
  const uniqueName = (name: string) => {
    let candidate = name;
    for (let n = 2; names.has(foldText(candidate)); n++)
      candidate = `${name.slice(0, LIMITS.name - 4)} (${n})`;
    names.add(foldText(candidate));
    return candidate;
  };
  let count = 0;
  let next = 0;

  const toAgent = (rawAgent: RawAgent, allowChildren: boolean): PlannedAgent | null => {
    const name = oneLine(rawAgent.name, LIMITS.name);
    if (!name || count >= AGENT_DESIGN_MAX) return null;
    const type = typeOf(rawAgent.type);
    if (!type) return null;
    count++;
    const role = oneLine(rawAgent.role, LIMITS.role);
    const tools = rawAgent.tools
      ? TOOL_KEYS.filter((key) => (rawAgent.tools as unknown[]).includes(key))
      : [...type.tools];
    const permissionMode: DesignPermissionMode = rawAgent.permission.trim() === 'read' ? 'read' : 'ask';
    const model =
      typeof rawAgent.model === 'string' && (MODELS as readonly string[]).includes(rawAgent.model)
        ? rawAgent.model
        : null;
    const effort =
      typeof rawAgent.effort === 'string' && (EFFORTS as readonly string[]).includes(rawAgent.effort)
        ? (rawAgent.effort as Effort)
        : null;
    const agent: PlannedAgent = {
      key: `p${++next}`,
      name: uniqueName(name),
      kind: type.id,
      role,
      description: rawAgent.description.trim().slice(0, LIMITS.description).trim(),
      instructions:
        rawAgent.instructions.trim().slice(0, INSTRUCTIONS_MAX).trim() ||
        defaultSystemPrompt(name, ctx.project.name, role),
      tools: tools as ToolKey[],
      permissionMode,
      model,
      effort,
      children: [],
    };
    if (allowChildren) {
      for (const child of rawAgent.subagents ?? []) {
        const planned = toAgent(child, false);
        if (planned) agent.children.push(planned);
      }
    }
    return agent;
  };

  const agents: PlannedAgent[] = [];
  for (const rawAgent of parsed.data.agents) {
    const planned = toAgent(rawAgent, ctx.parent === null);
    if (planned) agents.push(planned);
  }
  return { summary: oneLine(parsed.data.summary, 600), agents };
}

// ---------------------------------------------------------------------------
// Requête
// ---------------------------------------------------------------------------

/**
 * Demande une proposition au moteur. Une réponse illisible (ou coupée) donne lieu à une seconde demande qui
 * signale le problème ; si elle échoue aussi, l'utilisateur est invité à réessayer.
 */
export async function designAgents(
  provider: ChatProvider,
  ctx: DesignContext,
  options: DesignOptions,
): Promise<AgentPlan> {
  if (ctx.types.length === 0) throw new UserError('Aucun type d’agent : créez-en un dans les réglages.');
  const system = designSystemPrompt(ctx);
  const messages = designMessages(ctx, options);
  let received = 0;
  const ask = (history: ProviderMessage[]): Promise<ChatResult> =>
    provider.stream(
      { model: options.model, system, messages: history, effort: 'medium', maxTokens: DESIGN_MAX_TOKENS },
      {
        onText: (delta) => {
          received += delta.length;
          options.onProgress?.(received);
        },
        onReasoning: () => undefined,
      },
      options.signal,
    );

  let result = await ask(messages);
  for (let attempt = 0; ; attempt++) {
    if (result.stopReason === 'refusal') {
      throw new UserError('L’IA a refusé de répondre à cette demande : reformulez vos besoins.');
    }
    const plan = result.stopReason === 'max_tokens' ? null : sanitizePlan(extractJson(result.text), ctx);
    if (plan && plan.agents.length > 0) return plan;
    if (plan) throw new UserError('L’IA n’a proposé aucun agent : précisez vos besoins.');
    if (attempt >= 1) {
      throw new UserError(
        'L’IA n’a pas renvoyé de proposition lisible : réessayez ou reformulez la demande.',
      );
    }
    const problem =
      result.stopReason === 'max_tokens'
        ? 'Ta réponse a été coupée : propose une équipe plus courte, avec des instructions plus concises.'
        : 'Ta réponse n’est pas un objet JSON valide de la forme demandée.';
    result = await ask([
      ...messages,
      { role: 'assistant', content: result.text || '(réponse vide)' },
      { role: 'user', content: `${problem} Réponds uniquement par le JSON complet.` },
    ]);
  }
}
