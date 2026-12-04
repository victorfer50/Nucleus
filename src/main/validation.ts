// Schémas de validation des données reçues de l'interface, appliqués avant toute requête SQL.
import { z } from 'zod';
import {
  AGENT_DESIGN_MAX,
  AGENT_TYPE_ICONS,
  COLOR_KEYS,
  EFFORTS,
  LIMITS,
  PERMISSION_MODE_KEYS,
  PROJECT_ICONS,
  TOOL_KEYS,
} from '../shared/catalog';
import {
  GIT_HOSTS,
  REPOSITORY_NAME_MAX,
  type GitHostInput,
  type RepositoryRequest,
} from '../shared/gitHosting';
import type {
  AgentConfigPatch,
  AgentDesignRequest,
  AgentPatch,
  AgentTeamInput,
  AgentTypePatch,
  ConversationQuery,
  ConversationScope,
  ConversationTicket,
  IntegrationInput,
  NewAgent,
  NewAgentType,
  NewConversation,
  NewProject,
  NewTicketSource,
  ProjectPatch,
  UsageFilter,
} from '../shared/types';
import { DESIGN_PERMISSION_MODES, INTEGRATION_KINDS, USAGE_PERIODS } from '../shared/types';

export const idSchema = z.string().min(1).max(64);

const nameSchema = z.string().trim().min(1, 'Le nom est obligatoire.').max(LIMITS.name);
const descriptionSchema = z.string().trim().max(LIMITS.description);
const roleSchema = z.string().trim().max(LIMITS.role);
/** Identifiant de modèle : lettres minuscules, chiffres et ponctuation simple (ex. claude-opus-5-5). */
const modelSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._:-]{0,99}$/)
  .nullable();

/** Nom du dossier d'un projet : vérifié en détail à la création (caractères et noms interdits par Windows). */
export const projectFolderNameSchema = z.string().max(200);

export const newProjectSchema: z.ZodType<NewProject> = z.strictObject({
  name: nameSchema,
  description: descriptionSchema.optional(),
  color: z.enum(COLOR_KEYS),
  icon: z.enum(PROJECT_ICONS),
  folder: z.strictObject({ name: projectFolderNameSchema }).nullable().optional(),
});

export const projectPatchSchema: z.ZodType<ProjectPatch> = z.strictObject({
  name: nameSchema.optional(),
  description: descriptionSchema.optional(),
  color: z.enum(COLOR_KEYS).optional(),
  icon: z.enum(PROJECT_ICONS).optional(),
});

export const newAgentSchema: z.ZodType<NewAgent> = z.strictObject({
  projectId: idSchema,
  parentId: idSchema.nullable(),
  name: nameSchema,
  role: roleSchema.optional(),
  kind: idSchema,
});

export const agentPatchSchema: z.ZodType<AgentPatch> = z.strictObject({
  name: nameSchema.optional(),
  description: descriptionSchema.optional(),
  role: roleSchema.optional(),
  kind: idSchema.optional(),
  status: z.enum(['active', 'paused']).optional(),
});

export const agentConfigPatchSchema: z.ZodType<AgentConfigPatch> = z.strictObject({
  model: modelSchema.optional(),
  systemPrompt: z.string().max(LIMITS.systemPrompt).optional(),
  effort: z.enum(EFFORTS).nullable().optional(),
  maxTokens: z.number().int().min(1).max(LIMITS.maxTokens).nullable().optional(),
  permissionMode: z.enum(PERMISSION_MODE_KEYS).optional(),
  tools: z.array(z.enum(TOOL_KEYS)).max(TOOL_KEYS.length).optional(),
});

// Agents proposés par l'IA

const plannedFields = {
  key: z.string().min(1).max(64),
  name: nameSchema,
  kind: idSchema,
  role: roleSchema,
  description: descriptionSchema,
  instructions: z.string().max(LIMITS.systemPrompt),
  tools: z.array(z.enum(TOOL_KEYS)).max(TOOL_KEYS.length),
  permissionMode: z.enum(DESIGN_PERMISSION_MODES),
  model: modelSchema,
  effort: z.enum(EFFORTS).nullable(),
};
/** Sous-agent proposé : un seul niveau, sans sous-agents. */
const plannedChildSchema = z.strictObject({ ...plannedFields, children: z.array(z.never()).max(0) });
const plannedAgentSchema = z.strictObject({
  ...plannedFields,
  children: z.array(plannedChildSchema).max(AGENT_DESIGN_MAX),
});
const plannedAgentsSchema = z
  .array(plannedAgentSchema)
  .max(AGENT_DESIGN_MAX)
  .refine(
    (agents) => agents.reduce((n, a) => n + 1 + a.children.length, 0) <= AGENT_DESIGN_MAX,
    `${AGENT_DESIGN_MAX} agents au plus, sous-agents compris.`,
  );
const designTextSchema = z
  .string()
  .trim()
  .min(1, 'Décrivez vos besoins.')
  .max(LIMITS.designRequest, 'Cette demande est trop longue.');

export const agentDesignRequestSchema: z.ZodType<AgentDesignRequest> = z.strictObject({
  requestId: idSchema,
  projectId: idSchema,
  parentId: idSchema.nullable(),
  request: designTextSchema,
  refine: z
    .strictObject({
      plan: z.strictObject({ summary: z.string().max(2000), agents: plannedAgentsSchema }),
      note: designTextSchema,
    })
    .nullable(),
});

export const agentTeamSchema: z.ZodType<AgentTeamInput> = z.strictObject({
  projectId: idSchema,
  parentId: idSchema.nullable(),
  agents: plannedAgentsSchema.refine((agents) => agents.length > 0, 'Choisissez au moins un agent.'),
});

// Types d'agent (Réglages › Types d'agent)

const toolsSchema = z.array(z.enum(TOOL_KEYS)).max(TOOL_KEYS.length);

export const newAgentTypeSchema: z.ZodType<NewAgentType> = z.strictObject({
  name: nameSchema,
  color: z.enum(COLOR_KEYS),
  icon: z.enum(AGENT_TYPE_ICONS),
  tools: toolsSchema,
});

export const agentTypePatchSchema: z.ZodType<AgentTypePatch> = z.strictObject({
  name: nameSchema.optional(),
  color: z.enum(COLOR_KEYS).optional(),
  icon: z.enum(AGENT_TYPE_ICONS).optional(),
  tools: toolsSchema.optional(),
  instructions: z.string().max(LIMITS.systemPrompt).optional(),
});

export const agentTypeOrderSchema = z.array(idSchema).min(1).max(500);

// Consommation

export const usageFilterSchema: z.ZodType<UsageFilter> = z.strictObject({
  period: z.enum(USAGE_PERIODS),
  projectId: idSchema.nullable(),
  agentId: idSchema.nullable(),
  engine: z.string().min(1).max(40).nullable(),
  model: z.string().min(1).max(120).nullable(),
});

// Conversations et messages (phase 5)

export const conversationScopeSchema: z.ZodType<ConversationScope> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('all') }),
  z.strictObject({ kind: z.literal('project'), id: idSchema }),
  z.strictObject({ kind: z.literal('agent'), id: idSchema }),
]);

export const conversationStatusSchema = z.enum(['active', 'archived']);

export const conversationQuerySchema: z.ZodType<ConversationQuery> = z.strictObject({
  scope: conversationScopeSchema,
  status: conversationStatusSchema,
  pinned: z.boolean().optional(),
  filed: z.boolean().optional(),
  cursor: z.string().max(200).nullable().optional(),
  limit: z.number().int().min(1).max(1000).optional(),
});

export const messageTextSchema = z
  .string()
  .max(LIMITS.message, 'Ce message est trop long.')
  .refine((text) => text.trim().length > 0, 'Le message est vide.');

export const integrationKindSchema = z.enum(INTEGRATION_KINDS);

export const integrationInputSchema: z.ZodType<IntegrationInput> = z.strictObject({
  kind: integrationKindSchema,
  name: z.string().max(LIMITS.name, 'Ce nom est trop long.'),
  baseUrl: z.string().max(500, 'Cette adresse est trop longue.'),
  username: z.string().max(200, 'Ce nom d’utilisateur est trop long.'),
  secret: z
    .strictObject({
      token: z.string().max(2000, 'Ce jeton est trop long.'),
      key: z.string().max(2000, 'Cette clé est trop longue.').optional(),
    })
    .optional(),
});

export const gitHostInputSchema: z.ZodType<GitHostInput> = z.strictObject({
  kind: z.enum(GIT_HOSTS),
  baseUrl: z.string().max(500, 'Cette adresse est trop longue.'),
  token: z.string().max(2000, 'Ce jeton est trop long.'),
});

export const repositoryRequestSchema: z.ZodType<RepositoryRequest> = z.strictObject({
  host: z.enum(['local', ...GIT_HOSTS]),
  name: z.string().max(REPOSITORY_NAME_MAX, 'Ce nom de dépôt est trop long.'),
  visibility: z.enum(['private', 'public']),
});

export const newTicketSourceSchema: z.ZodType<NewTicketSource> = z.strictObject({
  projectId: idSchema,
  integrationId: idSchema,
  remoteId: z.string().trim().min(1).max(200),
  remoteKey: z.string().max(100),
  remoteName: z.string().trim().min(1).max(300),
  query: z.string().max(2000, 'Ce filtre est trop long.'),
});

export const conversationTicketSchema: z.ZodType<ConversationTicket> = z.strictObject({
  kind: integrationKindSchema,
  key: z.string().trim().min(1).max(100),
  title: z.string().max(500),
  url: z.string().max(2000),
});

export const newConversationSchema: z.ZodType<NewConversation> = z.strictObject({
  projectId: idSchema,
  agentId: idSchema.nullable(),
  text: messageTextSchema,
  ticket: conversationTicketSchema.nullable().optional(),
});

export const conversationTitleSchema = z
  .string()
  .trim()
  .min(1, 'Le titre est obligatoire.')
  .max(LIMITS.conversationTitle);

export const searchTextSchema = z.string().max(200);

export const folderNameSchema = z
  .string()
  .trim()
  .min(1, 'Le nom du dossier est obligatoire.')
  .max(LIMITS.name, 'Ce nom de dossier est trop long.');
