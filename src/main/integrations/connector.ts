// Contrat commun des connecteurs (Jira, Azure DevOps, Trello, Gemini) et normalisation des adresses.
import type { IntegrationKind, RemoteProject } from '../../shared/types';
import type { TicketRecord } from '../db/repositories/integrations';
import { IntegrationError, type HttpFetch } from './http';

export interface Credentials {
  baseUrl: string;
  username: string;
  token: string;
  /** Clé d'API Trello. */
  key?: string;
  /** Compte reconnu au dernier test : sert à repérer les tickets « assignés à moi ». */
  accountId: string | null;
}

export interface Account {
  id: string;
  label: string;
}

export interface SourceRef {
  remoteId: string;
  remoteKey: string;
  remoteName: string;
  query: string;
}

export interface Connector {
  /** Vérifie les identifiants et renvoie le compte connecté. */
  test(): Promise<Account>;
  projects(): Promise<RemoteProject[]>;
  tickets(source: SourceRef): Promise<TicketRecord[]>;
}

export type ConnectorFactory = (credentials: Credentials, fetch: HttpFetch) => Connector;

/** Nombre maximal de tickets gardés par source : les plus récemment modifiés. */
export const TICKETS_PER_SOURCE = 500;

export const SERVICE_NAMES: Record<IntegrationKind, string> = {
  jira: 'Jira',
  'azure-devops': 'Azure DevOps',
  trello: 'Trello',
  gemini: 'Gemini',
};

function parseUrl(input: string, service: string): URL {
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url;
  } catch {
    // message ci-dessous
  }
  throw new IntegrationError(`L’adresse de ${service} n’est pas valide.`);
}

/**
 * Adresse de base, nettoyée selon le service :
 * - Jira : racine du site (« monsite » devient https://monsite.atlassian.net) ;
 * - Azure DevOps : organisation (« monorga » devient https://dev.azure.com/monorga) ;
 * - Gemini : adresse du serveur telle quelle (le site peut être installé dans un sous-dossier) ;
 * - Trello : aucune (api.trello.com).
 */
export function normalizeBaseUrl(kind: IntegrationKind, input: string): string {
  const raw = input.trim();
  const service = SERVICE_NAMES[kind];
  if (kind === 'trello') return '';
  if (!raw) throw new IntegrationError(`Indiquez l’adresse de ${service}.`);

  if (kind === 'jira') {
    const url = parseUrl(
      /^[a-z0-9-]+$/i.test(raw) ? `https://${raw}.atlassian.net` : withScheme(raw),
      service,
    );
    if (url.protocol !== 'https:')
      throw new IntegrationError('L’adresse de Jira Cloud doit commencer par https://.');
    return url.origin;
  }

  if (kind === 'azure-devops') {
    const url = parseUrl(/^[\w-]+$/.test(raw) ? `https://dev.azure.com/${raw}` : withScheme(raw), service);
    if (url.protocol !== 'https:')
      throw new IntegrationError('L’adresse d’Azure DevOps doit commencer par https://.');
    if (url.host.toLowerCase() === 'dev.azure.com') {
      const org = url.pathname.split('/').filter(Boolean)[0];
      if (!org)
        throw new IntegrationError('Indiquez l’organisation : https://dev.azure.com/votre-organisation.');
      return `${url.origin}/${org}`;
    }
    // Ancienne forme : https://organisation.visualstudio.com
    return url.origin;
  }

  // Gemini : serveur de l'entreprise, éventuellement dans un sous-dossier, en http sur un intranet.
  const url = parseUrl(withScheme(raw), service);
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(workspace|project|item|api)(\/.*)?$/i, '');
  return `${url.origin}${path}`;
}

function withScheme(raw: string): string {
  return /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/** Ajoute des paramètres à une adresse. */
export function withQuery(url: string, params: Record<string, string | number | undefined>): string {
  const search = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return search ? `${url}${url.includes('?') ? '&' : '?'}${search}` : url;
}

export function basicAuth(user: string, password: string): string {
  return `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;
}
