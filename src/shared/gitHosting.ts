// Hébergement du code (GitHub, GitLab) : comptes reliés dans Réglages › Intégrations, dépôts créés par
// « Initialiser Git », dépôt distant `origin` lu dans la configuration Git du dossier.
// Sans Node ni DOM : utilisé par l'interface et par le processus principal.

export const GIT_HOSTS = ['github', 'gitlab'] as const;
export type GitHost = (typeof GIT_HOSTS)[number];

export const GIT_HOST_NAMES: Record<GitHost, string> = { github: 'GitHub', gitlab: 'GitLab' };

/** Services reconnus dans l'adresse d'un dépôt distant : ceux qu'on relie, plus Azure DevOps (dépôts existants). */
export type GitService = GitHost | 'azure-devops';
export const GIT_SERVICE_NAMES: Record<GitService, string> = {
  ...GIT_HOST_NAMES,
  'azure-devops': 'Azure DevOps',
};
export const DEFAULT_GIT_HOST_URLS: Record<GitHost, string> = {
  github: 'https://github.com',
  gitlab: 'https://gitlab.com',
};

/** Compte relié, tel que l'interface le voit : jamais le jeton, seulement ses quatre derniers caractères. */
export interface GitHostAccount {
  kind: GitHost;
  /** Site du service : https://github.com, https://gitlab.com ou un serveur GitLab. */
  baseUrl: string;
  /** Identifiant du compte (« victorfer50 »), propriétaire des dépôts créés. */
  login: string;
  displayName: string | null;
  profileUrl: string;
  secretHint: string;
  /** Résultat de la dernière vérification du compte. */
  status: 'ok' | 'error';
  statusMessage: string | null;
  checkedAt: string;
  createdAt: string;
}

export interface GitHostInput {
  kind: GitHost;
  /** GitLab : adresse du serveur (vide = gitlab.com). Ignorée pour GitHub. */
  baseUrl: string;
  token: string;
}

export type RepositoryVisibility = 'private' | 'public';

/** « Initialiser Git » : dépôt local seulement, ou dépôt créé aussi sur un compte relié et relié comme `origin`. */
export interface RepositoryRequest {
  host: GitHost | 'local';
  /** Nom du dépôt distant (ignoré pour un dépôt local). */
  name: string;
  visibility: RepositoryVisibility;
}

/** Dépôt distant `origin` d'un dossier. */
export interface GitRemote {
  /** Service reconnu : GitHub, GitLab (gitlab.com ou serveur relié) ou Azure DevOps ; null sinon. */
  kind: GitService | null;
  /** Nom d'hôte : « github.com ». */
  host: string;
  /**
   * Chemin du dépôt : « propriétaire/dépôt » (GitLab : « groupe/sous-groupe/dépôt » ; Azure DevOps :
   * « organisation/projet/dépôt »).
   */
  path: string;
  /** Page du dépôt dans le navigateur ; null si l'adresse ne permet pas de la déduire. */
  webUrl: string | null;
}

/**
 * Page de création d'un jeton d'accès personnel, déjà remplie : nom « Nucléus » et portée qui permet de créer
 * des dépôts (GitHub : repo ; GitLab : api). null si l'adresse du serveur GitLab n'est pas en https.
 */
export function gitHostTokenPage(kind: GitHost, baseUrl: string): string | null {
  if (kind === 'github') {
    return 'https://github.com/settings/tokens/new?scopes=repo&description=Nucl%C3%A9us';
  }
  const raw = baseUrl.trim() || DEFAULT_GIT_HOST_URLS.gitlab;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const site = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  return `${site}/-/user_settings/personal_access_tokens?name=Nucl%C3%A9us&scopes=api`;
}

export const REPOSITORY_NAME_MAX = 100;

/** Ce qui empêche d'utiliser ce nom de dépôt sur GitHub et GitLab ; null s'il convient. */
export function repositoryNameProblem(name: string): string | null {
  if (!name) return 'Donnez un nom au dépôt.';
  if (name.length > REPOSITORY_NAME_MAX) return 'Ce nom de dépôt est trop long (100 caractères au plus).';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    return 'Lettres sans accents, chiffres, « . », « - » et « _ » seulement, en commençant par une lettre ou un chiffre.';
  }
  if (/\.(git|atom)$/i.test(name)) return 'Un nom de dépôt ne peut pas finir par « .git » ou « .atom ».';
  return null;
}

/** Nom de dépôt proposé d'après un nom de dossier ou de projet : « Échecs & Dames » donne « Echecs-Dames ». */
export function repositoryNameFrom(base: string): string {
  const name = base
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, REPOSITORY_NAME_MAX)
    .replace(/[.-]+$/, '')
    .replace(/\.(git|atom)$/i, '');
  return name || 'projet';
}

/** Adresse de `origin` dans le contenu d'un fichier `.git/config` ; null s'il n'y en a pas. */
export function originFromGitConfig(config: string): string | null {
  let inOrigin = false;
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(line);
      continue;
    }
    if (!inOrigin) continue;
    const match = /^url\s*=\s*(.+)$/i.exec(line);
    if (match) return match[1]!.replace(/^"(.*)"$/, '$1').trim() || null;
  }
  return null;
}

/**
 * Dépôt distant d'après son adresse Git : https (avec ou sans identifiant), ssh://, ou la forme courte
 * « git@hôte:chemin ». `gitlabHosts` : hôtes des serveurs GitLab reliés, reconnus comme GitLab.
 * Azure DevOps : dev.azure.com, ssh.dev.azure.com (v3), organisation.visualstudio.com, ou un serveur
 * Azure DevOps Server (chemin en « …/_git/dépôt »).
 */
export function parseGitRemote(url: string, gitlabHosts: readonly string[] = []): GitRemote | null {
  const raw = url.trim();
  let host: string;
  let path: string;
  let webOrigin: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(parsed.protocol)) return null;
    host = parsed.hostname.toLowerCase();
    path = safeDecode(parsed.pathname);
    // Le site d'un dépôt https est à la même adresse (port compris) ; pour ssh, sur https au port habituel.
    webOrigin =
      parsed.protocol === 'https:' || parsed.protocol === 'http:'
        ? `${parsed.protocol}//${parsed.host.toLowerCase()}`
        : `https://${host}`;
  } else {
    // Forme courte « git@github.com:propriétaire/dépôt.git » (pas un chemin Windows « C:\… »).
    const scp = /^(?:[^@/\s]+@)?([^:/\s]{2,}):(?!\/\/)(.+)$/.exec(raw);
    if (!scp) return null;
    host = scp[1]!.toLowerCase();
    path = safeDecode(scp[2]!);
    webOrigin = `https://${host}`;
  }
  path = path
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  if (!host || !path || !/^[a-z0-9.-]+$/.test(host)) return null;
  const azure = azureRemote(host, path, webOrigin);
  if (azure) return azure;
  const kind: GitHost | null =
    host === 'github.com' || host === 'www.github.com'
      ? 'github'
      : host === 'gitlab.com' || gitlabHosts.includes(host)
        ? 'gitlab'
        : null;
  const parts = path.split('/').filter(Boolean);
  const webUrl = parts.length >= 2 ? `${webOrigin}/${parts.map(encodeURIComponent).join('/')}` : null;
  return { kind, host, path: parts.join('/'), webUrl };
}

/** Dépôt Azure DevOps ; null si l'adresse n'en est pas un. */
function azureRemote(host: string, path: string, webOrigin: string): GitRemote | null {
  const parts = path.split('/').filter(Boolean);
  const page = (origin: string, segments: string[]) =>
    `${origin}/${segments.map(encodeURIComponent).join('/')}`;
  // ssh : « v3/organisation/projet/dépôt » ; la page est sur dev.azure.com.
  if (host === 'ssh.dev.azure.com' || host === 'vs-ssh.visualstudio.com') {
    if (parts.length !== 4 || parts[0]!.toLowerCase() !== 'v3') {
      return { kind: 'azure-devops', host: 'dev.azure.com', path: parts.join('/'), webUrl: null };
    }
    const [, org, project, repo] = parts as [string, string, string, string];
    return {
      kind: 'azure-devops',
      host: 'dev.azure.com',
      path: `${org}/${project}/${repo}`,
      webUrl: page('https://dev.azure.com', [org, project, '_git', repo]),
    };
  }
  // https : « …/projet/_git/dépôt » ; la page est à la même adresse.
  const git = parts.findIndex((p) => p.toLowerCase() === '_git');
  const azureHost = host === 'dev.azure.com' || host.endsWith('.visualstudio.com');
  if (git < 1 || git !== parts.length - 2)
    return azureHost ? { kind: 'azure-devops', host, path: parts.join('/'), webUrl: null } : null;
  const shown = [...parts.slice(0, git), parts[git + 1]!];
  // organisation.visualstudio.com : l'organisation est dans le nom d'hôte.
  if (host.endsWith('.visualstudio.com')) shown.unshift(host.slice(0, -'.visualstudio.com'.length));
  return { kind: 'azure-devops', host, path: shown.join('/'), webUrl: page(webOrigin, parts) };
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
