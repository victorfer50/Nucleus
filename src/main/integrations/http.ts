// Requêtes vers les services de tickets : délai maximal, erreurs traduites en messages lisibles.
// Le `fetch` est injecté : `net.fetch` d'Electron en production (proxy et certificats de Windows),
// un serveur simulé en développement et dans les tests.
import { UserError } from '../errors';

export type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;

export class IntegrationError extends UserError {}

export const REQUEST_TIMEOUT_MS = 20_000;

export interface JsonRequest {
  /** Nom du service, pour les messages : « Jira », « Azure DevOps »… */
  service: string;
  method?: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: unknown;
  /** Extrait le message d'erreur propre au service d'une réponse 400. */
  readError?: (body: unknown) => string | null;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Requête JSON en lecture : renvoie le corps décodé ou lève une IntegrationError au message clair. */
export async function requestJson<T>(fetch: HttpFetch, url: string, req: JsonRequest): Promise<T> {
  const { service } = req;
  let response: Response;
  try {
    response = await fetch(url, {
      method: req.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...req.headers,
      },
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      // Une redirection mène presque toujours à une page de connexion : on ne la suit pas avec le jeton.
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const name = (error as { name?: string }).name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new IntegrationError(
        `${service} ne répond pas (aucune réponse en ${REQUEST_TIMEOUT_MS / 1000} s).`,
      );
    }
    throw new IntegrationError(
      `${service} est injoignable (${hostOf(url)}) : vérifiez l’adresse, la connexion réseau ou le proxy.`,
    );
  }

  const { status } = response;
  if (status === 0 || (status >= 300 && status < 400)) {
    const location = response.headers.get('location');
    throw new IntegrationError(
      `${service} redirige la requête${location ? ` vers ${hostOf(location)}` : ''} : ` +
        'identifiants refusés ou adresse incorrecte.',
    );
  }
  if (status === 401) {
    throw new IntegrationError(`${service} refuse les identifiants : jeton invalide, expiré ou révoqué.`);
  }
  if (status === 403) {
    throw new IntegrationError(
      `${service} refuse l’accès : ce compte ou ce jeton n’a pas les droits nécessaires.`,
    );
  }
  if (status === 404) {
    throw new IntegrationError(
      `Adresse introuvable sur ${service} (${pathOf(url)}) : vérifiez l’adresse saisie.`,
    );
  }
  if (status === 429) {
    throw new IntegrationError(`${service} limite le nombre de requêtes : réessayez dans quelques instants.`);
  }

  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // Azure DevOps répond 203 avec une page de connexion HTML quand le jeton est refusé.
    throw new IntegrationError(
      status === 203
        ? `${service} refuse les identifiants : jeton invalide, expiré ou révoqué.`
        : `Réponse inattendue de ${service} (${status}) : est-ce bien la bonne adresse ?`,
    );
  }
  if (status >= 400) {
    const detail = req.readError?.(body) ?? null;
    if (status >= 500) throw new IntegrationError(`${service} a rencontré une erreur (${status}).`);
    throw new IntegrationError(`${service} refuse la requête${detail ? ` : ${detail}` : ` (${status}).`}`);
  }
  return body as T;
}

/** Valeur texte d'un champ JSON quelconque (ou chaîne vide). */
export function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/** Date ISO valide, ou null. */
export function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
