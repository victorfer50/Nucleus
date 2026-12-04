// « Initialiser Git » d'un projet : dépôt local seulement, ou dépôt créé sur le compte GitHub / GitLab relié
// puis relié comme `origin`. Nucléus ne fait ni commit ni envoi : le premier push revient à l'utilisateur.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  GIT_HOST_NAMES,
  parseGitRemote,
  repositoryNameProblem,
  type RepositoryRequest,
} from '../../shared/gitHosting';
import { UserError } from '../errors';
import {
  findRepositories,
  gitAddOrigin,
  gitAvailable,
  gitInit,
  gitOrigin,
  isDirectory,
} from '../projectFolders';
import type { GitHostingService } from './hosting';

export interface InitRepositoryOptions {
  path: string;
  request: RepositoryRequest;
  /** Description du dépôt distant (celle du projet). */
  description: string;
  hosting: Pick<GitHostingService, 'createRepository'>;
}

export async function initRepository({ path, request, description, hosting }: InitRepositoryOptions) {
  if (!isDirectory(path)) throw new UserError(`Le dossier « ${path} » est introuvable.`);
  if (!(await gitAvailable())) throw new UserError('Git n’est pas installé sur ce poste.');
  const hasRepository = existsSync(join(path, '.git'));
  if (!hasRepository) {
    // Projet client déjà cloné (front, back…) : pas de dépôt qui engloberait les autres.
    const inside = await findRepositories(path);
    if (inside.length > 0) {
      const names = inside.slice(0, 3).map((r) => `« ${r.path} »`);
      throw new UserError(
        `Ce dossier contient déjà des dépôts Git (${names.join(', ')}${inside.length > 3 ? '…' : ''}) : ` +
          'Nucléus n’en crée pas un autre autour d’eux.',
      );
    }
  }

  if (request.host === 'local') {
    if (hasRepository) throw new UserError('Ce dossier contient déjà un dépôt Git.');
    await gitInit(path);
    return;
  }

  const service = GIT_HOST_NAMES[request.host];
  const problem = repositoryNameProblem(request.name);
  if (problem) throw new UserError(problem);
  if (hasRepository && (await gitOrigin(path))) {
    throw new UserError('Ce dépôt est déjà relié à un dépôt distant (origin).');
  }
  // Le dépôt distant d'abord : s'il ne peut pas être créé (nom déjà pris…), rien ne change dans le dossier.
  const created = await hosting.createRepository(request.host, {
    name: request.name,
    visibility: request.visibility,
    description: description.slice(0, 350),
  });
  try {
    if (!hasRepository) await gitInit(path);
    await gitAddOrigin(path, created.remoteUrl);
  } catch (error) {
    throw new UserError(
      `Le dépôt ${created.path} a été créé sur ${service} (${created.webUrl}), mais n’a pas pu être relié ` +
        `au dossier : ${(error as Error).message}`,
    );
  }
}

/**
 * Page web du dépôt distant `origin` d'un dépôt du dossier (`repository` : '' pour le dossier lui-même,
 * « front » pour un sous-dossier), à ouvrir dans le navigateur : https, ou http vers le serveur GitLab relié
 * (intranet). Seul un dépôt réellement trouvé dans le dossier est accepté ; erreur lisible sinon.
 */
export async function remoteWebUrl(
  folder: string,
  repository: string,
  gitlabBaseUrls: readonly string[],
): Promise<string> {
  if (!isDirectory(folder)) throw new UserError(`Le dossier « ${folder} » est introuvable.`);
  if (!(await findRepositories(folder)).some((r) => r.path === repository)) {
    throw new UserError('Ce dépôt n’est plus dans le dossier du projet.');
  }
  const path = repository ? join(folder, ...repository.split('/')) : folder;
  const origin = await gitOrigin(path);
  if (!origin) throw new UserError('Ce dépôt n’est relié à aucun dépôt distant.');
  const hosts = gitlabBaseUrls.flatMap((base) => {
    try {
      return [new URL(base).hostname.toLowerCase()];
    } catch {
      return [];
    }
  });
  const remote = parseGitRemote(origin, hosts);
  if (!remote?.webUrl) throw new UserError(`La page de ce dépôt distant est introuvable (${origin}).`);
  const url = new URL(remote.webUrl);
  const knownHttp = gitlabBaseUrls.some((base) => {
    try {
      return new URL(base).origin === url.origin;
    } catch {
      return false;
    }
  });
  if (url.protocol === 'https:' || (url.protocol === 'http:' && knownHttp)) return url.toString();
  throw new UserError('L’adresse de ce dépôt distant n’est pas sûre : elle n’a pas été ouverte.');
}
