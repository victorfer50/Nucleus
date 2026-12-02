// Interface commune des fournisseurs d'IA (décision D9 : Anthropic en premier).
// Ajouter un fournisseur = un fichier qui implémente ChatProvider, sans toucher au reste.
import type { Effort } from '../../shared/catalog';
import { UserError } from '../errors';

/** Message tel qu'envoyé au fournisseur : texte, ou blocs bruts d'une réponse précédente rejoués tels quels. */
export interface ProviderMessage {
  role: 'user' | 'assistant';
  content: string | unknown[];
}

export interface ChatRequest {
  model: string;
  /** Instructions système de l'agent ; chaîne vide = aucune. */
  system: string;
  messages: ProviderMessage[];
  /** null = valeur par défaut du modèle. */
  effort: Effort | null;
  maxTokens: number;
}

/** Limite du forfait signalée par le moteur (Claude Code) : avertissement ou refus. */
export interface PlanLimitSignal {
  status: string;
  window: string | null;
  /** Heure de réinitialisation, en secondes depuis 1970. */
  resetsAt: number | null;
  utilization: number | null;
}

export interface ChatHandlers {
  onText: (delta: string) => void;
  onReasoning: (delta: string) => void;
  /** Avertissement ou refus lié aux limites du forfait (journal de consommation). */
  onLimit?: (signal: PlanLimitSignal) => void;
}

export interface ChatResult {
  /** Blocs bruts à conserver et à rejouer au tour suivant (raisonnement compris). */
  blocks: unknown[];
  text: string;
  reasoning: string;
  /** Motif de fin normalisé. */
  stopReason: 'end_turn' | 'max_tokens' | 'refusal' | 'context_exceeded' | 'other';
  /** Catégorie du refus, le cas échéant (« cyber », « bio »…). */
  refusalCategory: string | null;
  model: string;
  /** Tokens d'entrée au total : hors cache + lus dans le cache + écrits dans le cache. */
  inputTokens: number;
  outputTokens: number;
  /** Part de l'entrée lue dans le cache (0 si inconnue). */
  cacheReadTokens?: number;
  /** Part de l'entrée écrite dans le cache (0 si inconnue). */
  cacheWriteTokens?: number;
}

export type ProviderErrorKind =
  | 'auth'
  | 'permission'
  | 'billing'
  | 'not_found'
  | 'rate_limit'
  | 'overloaded'
  | 'server'
  | 'bad_request'
  | 'too_large'
  | 'connection'
  | 'timeout'
  | 'aborted'
  /** Moteur absent ou inutilisable sur ce poste (Claude Code introuvable, non connecté…). */
  | 'unavailable'
  | 'unknown';

/** Erreur d'un fournisseur, avec un message lisible en français. */
export class ProviderError extends UserError {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface ChatProvider {
  readonly id: 'anthropic' | 'claude-code' | 'fake';
  readonly label: string;
  /** Rédige une réponse en continu. Lève une ProviderError ; `kind: 'aborted'` si `signal` l'arrête. */
  stream(request: ChatRequest, handlers: ChatHandlers, signal: AbortSignal): Promise<ChatResult>;
  /** Vérifie l'accès (clé, modèle) sans générer de texte. */
  check(model: string): Promise<void>;
}
