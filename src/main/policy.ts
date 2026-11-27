// Règles de sécurité pures (sans dépendance à Electron) : testables unitairement.
import { isAbsolute, join, normalize, relative } from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'nucleus';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Politique de sécurité du contenu en production : aucune ressource externe, aucun script en ligne. */
export const PROD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/** En développement, Vite a besoin de scripts en ligne (rechargement à chaud) et d'un WebSocket local. */
export const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' ws://localhost:* http://localhost:*",
  "object-src 'none'",
].join('; ');

/** Origine « schéma://hôte » d'une URL, y compris pour le schéma personnalisé app:// (que l'API URL de Node note "null"). */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/** Origine autorisée à appeler l'IPC : le serveur Vite en développement, app://nucleus sinon. */
export function rendererOrigin(devServerUrl: string | undefined): string {
  return (devServerUrl && originOf(devServerUrl)) || APP_ORIGIN;
}

export function isTrustedSenderUrl(url: string | null | undefined, allowedOrigin: string): boolean {
  return !!url && originOf(url) === allowedOrigin;
}

/** Seuls les liens https:// peuvent être ouverts dans le navigateur du système. */
export function isSafeExternalUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Chemin de fichier servi par app:// : doit rester dans le dossier de l'interface.
 * Renvoie null pour toute tentative de sortie (« ../ », chemin absolu, etc.).
 */
export function resolveInside(rootDir: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  const relativePath = decoded === '/' || decoded === '' ? 'index.html' : decoded.replace(/^\/+/, '');
  const target = normalize(join(rootDir, relativePath));
  const rel = relative(rootDir, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return target;
}
