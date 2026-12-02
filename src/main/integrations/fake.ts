// Services de tickets simulés, pour le développement (NUCLEUS_INTEGRATIONS=fake) et les tests de bout en bout.
// Les quatre API répondent avec des données préparées, sans aucun accès réseau.
// Un jeton qui contient « refuse » est refusé (401) ; une adresse qui contient « injoignable » ne répond pas.
import type { HttpFetch } from './http';

type Category = 'todo' | 'progress' | 'review' | 'done';

interface Sample {
  title: string;
  category: Category;
  type: 'bug' | 'story' | 'task';
  priority: 'haute' | 'moyenne' | 'basse';
  mine: boolean;
  assignee: string | null;
  description: string;
  hoursAgo: number;
}

const ME = 'Vous (compte simulé)';

const SAMPLES: Sample[] = [
  {
    title: 'La connexion échoue après la mise à jour du proxy',
    category: 'todo',
    type: 'bug',
    priority: 'haute',
    mine: true,
    assignee: ME,
    description:
      'Depuis le changement de proxy, la page de connexion affiche « délai dépassé ».\n\nÉtapes :\n- ouvrir l’application\n- saisir ses identifiants\n- valider\n\nRésultat attendu : accès au tableau de bord.',
    hoursAgo: 2,
  },
  {
    title: 'Exporter les rapports mensuels en CSV',
    category: 'progress',
    type: 'story',
    priority: 'moyenne',
    mine: true,
    assignee: ME,
    description:
      'En tant que responsable, je veux exporter le rapport du mois en CSV pour le reprendre dans Excel.\n\nCritères : séparateur point-virgule, dates au format français.',
    hoursAgo: 5,
  },
  {
    title: 'Mettre à jour la bibliothèque de graphiques',
    category: 'review',
    type: 'task',
    priority: 'basse',
    mine: false,
    assignee: 'Camille Martin',
    description: 'Passer à la dernière version majeure et vérifier les écrans de statistiques.',
    hoursAgo: 9,
  },
  {
    title: 'Le menu se ferme au survol sur les écrans tactiles',
    category: 'todo',
    type: 'bug',
    priority: 'moyenne',
    mine: false,
    assignee: null,
    description: 'Sur tablette, le menu principal se referme dès qu’on le touche.',
    hoursAgo: 26,
  },
  {
    title: 'Ajouter la recherche dans l’historique',
    category: 'todo',
    type: 'story',
    priority: 'moyenne',
    mine: true,
    assignee: ME,
    description: 'Pouvoir retrouver une ancienne opération par son libellé ou son montant.',
    hoursAgo: 30,
  },
  {
    title: 'Traduire les messages d’erreur du formulaire',
    category: 'done',
    type: 'task',
    priority: 'basse',
    mine: false,
    assignee: 'Léa Bernard',
    description: 'Tous les messages de validation doivent être en français.',
    hoursAgo: 50,
  },
  {
    title: 'Temps de chargement trop long de la page d’accueil',
    category: 'progress',
    type: 'bug',
    priority: 'haute',
    mine: false,
    assignee: 'Hugo Petit',
    description: 'La page met plus de 6 secondes à s’afficher sur une connexion 4G.',
    hoursAgo: 75,
  },
  {
    title: 'Documenter l’installation sur un poste neuf',
    category: 'done',
    type: 'task',
    priority: 'basse',
    mine: true,
    assignee: ME,
    description: 'Rédiger la marche à suivre, des prérequis au premier lancement.',
    hoursAgo: 120,
  },
];

const PROJECTS = [
  { id: '10001', key: 'NUC', name: 'Nucléus' },
  { id: '10002', key: 'WEB', name: 'Site vitrine' },
];

const JIRA_STATUS: Record<Category, [string, string]> = {
  todo: ['À faire', 'new'],
  progress: ['En cours', 'indeterminate'],
  review: ['En revue', 'indeterminate'],
  done: ['Terminé', 'done'],
};
const ADO_STATE: Record<Category, string> = {
  todo: 'New',
  progress: 'Active',
  review: 'Resolved',
  done: 'Closed',
};
const TRELLO_LIST: Record<Category, string> = {
  todo: 'À faire',
  progress: 'En cours',
  review: 'En revue',
  done: 'Terminé',
};
const GEMINI_STATUS: Record<Category, string> = {
  todo: 'Ouvert',
  progress: 'En cours',
  review: 'En test',
  done: 'Fermé',
};
const TYPES: Record<Sample['type'], { jira: string; ado: string; gemini: string }> = {
  bug: { jira: 'Bug', ado: 'Bug', gemini: 'Anomalie' },
  story: { jira: 'Story', ado: 'User Story', gemini: 'Évolution' },
  task: { jira: 'Tâche', ado: 'Task', gemini: 'Tâche' },
};
const PRIORITIES: Record<Sample['priority'], { jira: string; ado: number }> = {
  haute: { jira: 'High', ado: 1 },
  moyenne: { jira: 'Medium', ado: 2 },
  basse: { jira: 'Low', ado: 3 },
};

/** Tickets d'un projet simulé : le second projet n'en reprend qu'une partie. */
const samplesOf = (projectIndex: number) => (projectIndex === 0 ? SAMPLES : SAMPLES.slice(2, 6));
const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
const html = (text: string) =>
  text
    .split('\n\n')
    .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`)
    .join('');

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function credentialsOf(headers: Headers): string {
  const auth = headers.get('authorization') ?? '';
  if (auth.startsWith('Basic ')) return Buffer.from(auth.slice(6), 'base64').toString('utf8');
  return auth;
}

function jira(url: URL, init: RequestInit): Response {
  const path = url.pathname;
  if (path === '/rest/api/3/myself') {
    return json({ accountId: 'acc-moi', displayName: ME, emailAddress: 'vous@exemple.fr' });
  }
  if (path === '/rest/api/3/project/search') {
    return json({ values: PROJECTS, isLast: true, startAt: 0, total: PROJECTS.length });
  }
  if (path === '/rest/api/3/search/jql' && init.method === 'POST') {
    const body = JSON.parse(String(init.body)) as { jql: string };
    if (/\bnimportequoi\b/.test(body.jql)) {
      return json({ errorMessages: ['Le champ « nimportequoi » n’existe pas.'] }, 400);
    }
    const index = PROJECTS.findIndex((p) => body.jql.includes(`"${p.key}"`));
    if (index < 0) return json({ issues: [], nextPageToken: null });
    const project = PROJECTS[index]!;
    const issues = samplesOf(index).map((s, i) => ({
      id: `${project.id}${i}`,
      key: `${project.key}-${101 + i}`,
      fields: {
        summary: s.title,
        status: { name: JIRA_STATUS[s.category][0], statusCategory: { key: JIRA_STATUS[s.category][1] } },
        issuetype: { name: TYPES[s.type].jira },
        priority: { name: PRIORITIES[s.priority].jira },
        assignee: s.assignee ? { accountId: s.mine ? 'acc-moi' : `acc-${i}`, displayName: s.assignee } : null,
        created: at(s.hoursAgo + 200),
        updated: at(s.hoursAgo),
        description: {
          type: 'doc',
          version: 1,
          content: s.description.split('\n\n').map((p) => ({
            type: 'paragraph',
            content: [{ type: 'text', text: p }],
          })),
        },
      },
    }));
    return json({ issues, nextPageToken: null, isLast: true });
  }
  return json({ errorMessages: ['Introuvable'] }, 404);
}

const ADO_PROJECTS = [
  { id: '6f1c0000-0000-4000-8000-000000000001', name: 'Plateforme' },
  { id: '6f1c0000-0000-4000-8000-000000000002', name: 'Application mobile' },
];

function azureDevOps(url: URL, init: RequestInit): Response {
  const path = decodeURIComponent(url.pathname);
  if (path.endsWith('/_apis/projects')) return json({ count: ADO_PROJECTS.length, value: ADO_PROJECTS });
  if (path.endsWith('/_apis/connectionData')) {
    return json({ authenticatedUser: { id: 'ado-moi', providerDisplayName: ME } });
  }
  const index = ADO_PROJECTS.findIndex((p) => path.includes(`/${p.name}/`));
  const samples = samplesOf(Math.max(index, 0));
  const base = (index + 1) * 1000;
  if (path.endsWith('/_apis/wit/wiql') && init.method === 'POST') {
    const query = (JSON.parse(String(init.body)) as { query: string }).query;
    const ids = samples
      .map((s, i) => ({ s, id: base + i }))
      .filter(({ s }) => !query.includes('@Me') || s.mine);
    return json({ workItems: ids.map(({ id }) => ({ id, url: '' })) });
  }
  if (path.endsWith('/_apis/wit/workitemsbatch') && init.method === 'POST') {
    const ids = (JSON.parse(String(init.body)) as { ids: number[] }).ids;
    return json({
      count: ids.length,
      value: ids.map((id) => {
        const s = samples[id - base]!;
        return {
          id,
          fields: {
            'System.Id': id,
            'System.Title': s.title,
            'System.State': ADO_STATE[s.category],
            'System.WorkItemType': TYPES[s.type].ado,
            'System.AssignedTo': s.assignee
              ? { displayName: s.assignee, id: s.mine ? 'ado-moi' : 'x' }
              : undefined,
            'System.CreatedDate': at(s.hoursAgo + 200),
            'System.ChangedDate': at(s.hoursAgo),
            'System.Description': html(s.description),
            'Microsoft.VSTS.Common.Priority': PRIORITIES[s.priority].ado,
          },
        };
      }),
    });
  }
  return json({ message: 'Introuvable' }, 404);
}

const BOARDS = [
  { id: '64a000000000000000000001', name: 'Feuille de route' },
  { id: '64a000000000000000000002', name: 'Support client' },
];

function trello(url: URL): Response {
  const path = url.pathname;
  if (path === '/1/members/me') return json({ id: 'trello-moi', fullName: ME, username: 'vous' });
  if (path === '/1/members/me/boards') return json(BOARDS);
  const match = /^\/1\/boards\/([^/]+)\/(lists|members|cards)$/.exec(path);
  const index = BOARDS.findIndex((b) => b.id === match?.[1]);
  if (!match || index < 0) return json({ message: 'introuvable' }, 404);
  const samples = samplesOf(index);
  if (match[2] === 'lists') {
    return json(
      Object.entries(TRELLO_LIST).map(([cat, name]) => ({ id: `list-${cat}`, name, closed: false })),
    );
  }
  if (match[2] === 'members') {
    return json([
      { id: 'trello-moi', fullName: ME },
      { id: 'trello-camille', fullName: 'Camille Martin' },
    ]);
  }
  return json(
    samples
      .filter((s) => s.category !== 'done')
      .map((s, i) => {
        const seconds = Math.floor((Date.now() - (s.hoursAgo + 200) * 3_600_000) / 1000);
        const id =
          seconds.toString(16).padStart(8, '0') + String(index).padStart(8, '0') + String(i).padStart(8, '0');
        return {
          id,
          idShort: i + 1,
          name: s.title,
          desc: s.description,
          idList: `list-${s.category}`,
          idMembers: s.mine ? ['trello-moi'] : s.assignee ? ['trello-camille'] : [],
          url: `https://trello.com/c/simule${index}${i}/${i + 1}`,
          dateLastActivity: at(s.hoursAgo),
          closed: false,
          labels: [{ name: TYPES[s.type].gemini }],
        };
      }),
  );
}

const GEMINI_PROJECTS = [
  { BaseEntity: { Id: 21, Code: 'SUP', Name: 'Support' } },
  { BaseEntity: { Id: 22, Code: 'INT', Name: 'Intranet' } },
];

function gemini(url: URL, init: RequestInit, user: string): Response {
  const path = url.pathname.replace(/^.*?\/api\//, '/api/');
  if (path === '/api/projects') return json(GEMINI_PROJECTS);
  if (path.startsWith('/api/users/username/')) {
    return json({ BaseEntity: { Id: 7, Username: user, Fullname: ME } });
  }
  if (path === '/api/items/filtered' && init.method === 'POST') {
    const body = JSON.parse(String(init.body)) as { Projects: string; IncludeClosed: string };
    const index = GEMINI_PROJECTS.findIndex((p) => String(p.BaseEntity.Id) === body.Projects);
    if (index < 0) return json([]);
    const project = GEMINI_PROJECTS[index]!.BaseEntity;
    return json(
      samplesOf(index)
        .filter((s) => body.IncludeClosed === 'true' || s.category !== 'done')
        .map((s, i) => ({
          Id: 5000 + index * 100 + i,
          IssueKey: `${project.Code}-${40 + i}`,
          Title: s.title,
          Description: html(s.description),
          Status: GEMINI_STATUS[s.category],
          IsClosed: s.category === 'done',
          Type: TYPES[s.type].gemini,
          Priority: s.priority === 'haute' ? 'Haute' : s.priority === 'moyenne' ? 'Normale' : 'Basse',
          ResourceNames: s.assignee ?? '',
          Created: at(s.hoursAgo + 200),
          Revised: at(s.hoursAgo),
          ProjectCode: project.Code,
          BaseEntity: {
            Id: 5000 + index * 100 + i,
            ProjectId: project.Id,
            Resources: s.mine ? '|7|' : '|3|',
          },
        })),
    );
  }
  return json({ Message: 'Introuvable' }, 404);
}

/** `fetch` simulé : répond comme Jira, Azure DevOps, Trello ou Gemini selon l'adresse. */
export function createFakeTicketFetch(): HttpFetch {
  return async (input, init) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const url = new URL(input);
    if (url.host.includes('injoignable')) throw new TypeError('fetch failed');
    const headers = new Headers(init.headers);
    const credentials = credentialsOf(headers);
    if (!credentials || /refuse/i.test(credentials)) return json({ message: 'Unauthorized' }, 401);

    if (url.host === 'api.trello.com') return trello(url);
    if (url.host === 'dev.azure.com' || url.host.endsWith('.visualstudio.com')) return azureDevOps(url, init);
    if (url.pathname.startsWith('/rest/api/3/')) return jira(url, init);
    if (url.pathname.includes('/api/')) return gemini(url, init, credentials.split(':')[0] ?? '');
    // Ni API connue ni service reconnu : une page HTML, comme un site quelconque.
    return new Response('<html><body>Bienvenue</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
  };
}
