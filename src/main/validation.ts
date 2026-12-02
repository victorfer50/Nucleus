// Schémas de validation des données reçues de l'interface, appliqués avant toute requête SQL.
import { z } from 'zod';
import {
  AGENT_KIND_KEYS,
  COLOR_KEYS,
  EFFORTS,
  LIMITS,
  PERMISSION_MODE_KEYS,
  PROJECT_ICONS,
  TOOL_KEYS,
} from '../shared/catalog';
import type {
  AgentConfigPatch,
  AgentPatch,
  ConversationQuery,
  ConversationScope,
  NewAgent,
  NewConversation,
  NewProject,
  ProjectPatch,
} from '../shared/types';

export const idSchema = z.string().min(1).max(64);

const nameSchema = z.string().trim().min(1, 'Le nom est obligatoire.').max(LIMITS.name);
const descriptionSchema = z.string().trim().max(LIMITS.description);
const roleSchema = z.string().trim().max(LIMITS.role);
/** Identifiant de modèle : lettres minuscules, chiffres et ponctuation simple (ex. claude-opus-5-5). */
const modelSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._:-]{0,99}$/)
  .nullable();

export const newProjectSchema: z.ZodType<NewProject> = z.strictObject({
  name: nameSchema,
  description: descriptionSchema.optional(),
  color: z.enum(COLOR_KEYS),
  icon: z.enum(PROJECT_ICONS),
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
  kind: z.enum(AGENT_KIND_KEYS),
});

export const agentPatchSchema: z.ZodType<AgentPatch> = z.strictObject({
  name: nameSchema.optional(),
  description: descriptionSchema.optional(),
  role: roleSchema.optional(),
  kind: z.enum(AGENT_KIND_KEYS).optional(),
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

export const newConversationSchema: z.ZodType<NewConversation> = z.strictObject({
  projectId: idSchema,
  agentId: idSchema.nullable(),
  text: messageTextSchema,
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
