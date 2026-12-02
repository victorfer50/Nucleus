// Présentation des services de tickets : nom, couleur, champs de connexion et aide pour créer le jeton.
import type { ColorKey } from '../../../../shared/catalog';
import type { IntegrationKind, TicketStatusCategory } from '../../../../shared/types';

export interface ServiceInfo {
  name: string;
  /** Deux lettres au plus, dans la pastille du service. */
  mark: string;
  color: ColorKey;
  /** Description courte, sous le nom dans le choix du service. */
  summary: string;
  /** Champ « adresse » (absent pour Trello). */
  baseUrl?: { label: string; placeholder: string; hint: string };
  /** Champ « utilisateur » (Jira : e-mail ; Gemini : nom d'utilisateur). */
  username?: { label: string; placeholder: string; type: 'email' | 'text' };
  /** Clé d'API en plus du jeton (Trello). */
  key?: { label: string; placeholder: string };
  token: { label: string; placeholder: string };
  /** Étapes pour créer le jeton, affichées sous le formulaire. */
  steps: string[];
  /** Terme pour un projet distant : « projet », « tableau ». */
  remoteNoun: string;
  /** Filtre supplémentaire facultatif lors du lien d'une source. */
  query?: { label: string; placeholder: string; hint: string };
}

export const SERVICES: Record<IntegrationKind, ServiceInfo> = {
  jira: {
    name: 'Jira',
    mark: 'J',
    color: 'cyan',
    summary: 'Jira Cloud (atlassian.net)',
    baseUrl: {
      label: 'Adresse du site',
      placeholder: 'mon-entreprise.atlassian.net',
      hint: 'L’adresse où vous ouvrez Jira, ou seulement son nom.',
    },
    username: { label: 'E-mail du compte Atlassian', placeholder: 'prenom.nom@exemple.fr', type: 'email' },
    token: { label: 'Jeton d’API', placeholder: 'ATATT3x…' },
    steps: [
      'Ouvrez la page des jetons de votre compte Atlassian (bouton ci-dessous) et connectez-vous.',
      'Choisissez « Créer un jeton d’API » (sans portées), donnez-lui un nom, par exemple « Nucléus », et une date d’expiration.',
      'Copiez le jeton affiché et collez-le ici : il n’est montré qu’une fois.',
    ],
    remoteNoun: 'projet',
    query: {
      label: 'Filtre JQL supplémentaire (facultatif)',
      placeholder: 'sprint in openSprints()',
      hint: 'Ajouté à la recherche du projet avec AND. Les 500 tickets les plus récemment modifiés sont gardés.',
    },
  },
  'azure-devops': {
    name: 'Azure DevOps',
    mark: 'AZ',
    color: 'violet',
    summary: 'Azure DevOps Services (dev.azure.com)',
    baseUrl: {
      label: 'Organisation',
      placeholder: 'https://dev.azure.com/mon-organisation',
      hint: 'L’adresse de votre organisation, ou seulement son nom.',
    },
    token: { label: 'Jeton d’accès personnel (PAT)', placeholder: 'Jeton de 52 caractères ou plus' },
    steps: [
      'Dans Azure DevOps, ouvrez Paramètres utilisateur › Personal access tokens (bouton ci-dessous), puis « New Token ».',
      'Choisissez cette organisation (pas « All accessible organizations »), une date d’expiration, puis « Custom defined ».',
      'Cochez seulement Work Items : Read et Project and Team : Read, créez le jeton et collez-le ici.',
    ],
    remoteNoun: 'projet',
    query: {
      label: 'Condition WIQL supplémentaire (facultative)',
      placeholder: "[System.AreaPath] UNDER 'Plateforme\\Équipe A'",
      hint: 'Ajoutée à la requête du projet avec AND. Les 500 éléments les plus récemment modifiés sont gardés.',
    },
  },
  trello: {
    name: 'Trello',
    mark: 'T',
    color: 'turquoise',
    summary: 'Tableaux et cartes Trello',
    key: { label: 'Clé d’API', placeholder: 'Clé de 32 caractères' },
    token: { label: 'Jeton', placeholder: 'ATTA…' },
    steps: [
      'Ouvrez l’administration des Power-Ups (bouton ci-dessous), créez un Power-Up « Nucléus » puis, dans l’onglet « Clé API », générez une clé.',
      'Collez la clé ici, puis choisissez « Obtenir un jeton » : Trello vous demande d’autoriser Nucléus en lecture seule.',
      'Acceptez, copiez le jeton affiché par Trello et collez-le ici.',
    ],
    remoteNoun: 'tableau',
  },
  gemini: {
    name: 'Gemini',
    mark: 'G',
    color: 'orange',
    summary: 'Countersoft Gemini, sur le serveur de votre entreprise',
    baseUrl: {
      label: 'Adresse du serveur',
      placeholder: 'https://gemini.mon-entreprise.fr',
      hint: 'L’adresse où vous ouvrez Gemini dans le navigateur.',
    },
    username: { label: 'Nom d’utilisateur Gemini', placeholder: 'pnom', type: 'text' },
    token: { label: 'Clé d’API', placeholder: 'Clé de votre profil Gemini' },
    steps: [
      'Dans Gemini, cliquez sur votre nom en haut à droite pour ouvrir votre profil, puis sur l’onglet « Password ».',
      'Copiez la clé d’API affichée et collez-la ici avec votre nom d’utilisateur.',
      'Si votre serveur utilise l’authentification Windows, la clé est refusée : demandez à l’administrateur un accès à l’API par formulaire.',
    ],
    remoteNoun: 'projet',
  },
};

export const SERVICE_ORDER: IntegrationKind[] = ['jira', 'azure-devops', 'trello', 'gemini'];

/** Page où créer le jeton (ou la clé), selon ce qui est déjà saisi. */
export function tokenPage(kind: IntegrationKind, baseUrl: string): { label: string; url: string } | null {
  switch (kind) {
    case 'jira':
      return {
        label: 'Ouvrir la page des jetons',
        url: 'https://id.atlassian.com/manage-profile/security/api-tokens',
      };
    case 'azure-devops': {
      const raw = baseUrl.trim();
      const org = /^[\w-]+$/.test(raw)
        ? `https://dev.azure.com/${raw}`
        : (/^https:\/\/dev\.azure\.com\/[^/\s]+/i.exec(raw)?.[0] ?? null);
      return org
        ? { label: 'Ouvrir mes jetons d’accès', url: `${org}/_usersSettings/tokens` }
        : { label: 'Ouvrir Azure DevOps', url: 'https://dev.azure.com' };
    }
    case 'trello':
      return { label: 'Ouvrir les Power-Ups', url: 'https://trello.com/apps/admin' };
    case 'gemini':
      return null;
  }
}

/** Page d'autorisation Trello : affiche un jeton en lecture seule, sans expiration, pour cette clé. */
export function trelloAuthorizeUrl(key: string): string {
  return `https://trello.com/1/authorize?expiration=never&scope=read&response_type=token&name=Nucl%C3%A9us&key=${encodeURIComponent(key.trim())}`;
}

export const CATEGORY_LABELS: Record<TicketStatusCategory, string> = {
  todo: 'À faire',
  in_progress: 'En cours',
  done: 'Terminé',
};
