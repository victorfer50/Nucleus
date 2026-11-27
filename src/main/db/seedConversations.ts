// Conversations d'exemple (maquette validée) et jeu volumineux pour les tests de fluidité.
// Les réponses d'exemple sont rédigées à la main pour illustrer l'interface : aucune n'a été produite par une IA.
import { foldText } from '../../shared/text';
import { uuidv7 } from '../ids';
import type { Db } from './connection';
import { insertConversation } from './repositories/conversations';
import { insertMessage } from './repositories/messages';

interface SeedMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Ancienneté en minutes par rapport au chargement. */
  minutesAgo: number;
}

interface SeedConversation {
  project: string;
  agent: string;
  title: string;
  pinned?: boolean;
  archived?: boolean;
  messages: SeedMessage[];
}

const HOUR = 60;
const DAY = 24 * HOUR;

/** Question et réponse, la réponse une minute après. */
const qa = (minutesAgo: number, ask: string, answer: string): SeedMessage[] => [
  { role: 'user', text: ask, minutesAgo: minutesAgo + 1 },
  { role: 'assistant', text: answer, minutesAgo },
];

export const EXAMPLE_CONVERSATIONS: SeedConversation[] = [
  {
    project: 'Projet Alpha',
    agent: 'Développement Backend',
    title: 'Refonte du middleware d’authentification',
    pinned: true,
    messages: [
      {
        role: 'user',
        text: 'Le middleware d’authentification mélange la vérification du jeton et le chargement du profil. On peut séparer les responsabilités ?',
        minutesAgo: DAY + 7 * HOUR,
      },
      {
        role: 'assistant',
        text: [
          'Oui. Je propose trois étapes :',
          '',
          '1. Extraire `verifyToken()` dans `auth/token.ts` : une fonction pure, facile à tester.',
          '2. Déplacer le chargement du profil dans un middleware `loadUser` placé juste après.',
          '3. Ajouter les tests sur les jetons expirés et les signatures invalides.',
          '',
          'Je commence par l’étape 1 ?',
        ].join('\n'),
        minutesAgo: DAY + 7 * HOUR - 1,
      },
      {
        role: 'user',
        text: 'Vas-y, et garde la compatibilité avec les routes existantes.',
        minutesAgo: 14,
      },
      {
        role: 'assistant',
        text: [
          'C’est noté. Voici la nouvelle fonction :',
          '',
          '```ts',
          'export function verifyToken(raw: string): TokenPayload {',
          '  const payload = jwt.verify(raw, env.JWT_SECRET);',
          '  return TokenPayload.parse(payload);',
          '}',
          '```',
          '',
          'Les routes existantes continuent d’utiliser `requireAuth`, qui enchaîne désormais `verifyToken` puis `loadUser`. Aucune signature publique ne change.',
        ].join('\n'),
        minutesAgo: 12,
      },
    ],
  },
  {
    project: 'Projet Alpha',
    agent: 'Composants UI',
    title: 'Grille de composants responsive',
    messages: qa(
      40,
      'La grille des cartes casse sous 720 px. On passe à CSS Grid ?',
      'Oui : `repeat(auto-fill, minmax(240px, 1fr))` règle le cas sans media query. Je prépare le composant `CardGrid`.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Code Review',
    title: 'Revue de la PR 128 : cache des sessions',
    messages: qa(
      2 * HOUR,
      'Peux-tu relire la PR 128 sur le cache des sessions ?',
      'Deux points bloquants : l’invalidation n’est pas faite à la déconnexion, et la durée de vie est codée en dur. Le reste est propre.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Base de données',
    title: 'Schéma de la base de commandes',
    pinned: true,
    messages: qa(
      DAY + 2 * HOUR,
      'Propose un schéma pour les commandes et leurs lignes.',
      'Deux tables `orders` et `order_lines` reliées par clé étrangère avec suppression en cascade, plus un index sur `orders(customer_id, created_at)`.',
    ),
  },
  {
    project: 'Projet Beta',
    agent: 'Agent Tests',
    title: 'Plan de tests de bout en bout',
    messages: qa(
      DAY + 5 * HOUR,
      'Quels parcours couvrir en priorité ?',
      'Inscription, synchronisation hors ligne, puis export des données. Je propose Playwright avec un émulateur mobile.',
    ),
  },
  {
    project: 'Projet Beta',
    agent: 'Agent Documentation',
    title: 'Guide d’installation',
    messages: qa(
      3 * DAY,
      'Rédige le guide d’installation pour les nouveaux développeurs.',
      'Voici une première version en quatre étapes : prérequis, clonage, variables d’environnement, lancement de l’émulateur.',
    ),
  },
  {
    project: 'Projet Gamma',
    agent: 'Migration des données',
    title: 'Migration vers l’API v2',
    messages: qa(
      3 * DAY + 4 * HOUR,
      'Comment migrer les clients sans interruption de service ?',
      'Exposer v1 et v2 en parallèle derrière la passerelle, migrer client par client, puis retirer v1 une fois le trafic à zéro.',
    ),
  },
  {
    project: 'Projet Delta',
    agent: 'Agent Évolutions',
    title: 'Feuille de route du prochain trimestre',
    messages: qa(
      8 * DAY,
      'Quelles évolutions prioriser pour le prochain trimestre ?',
      'En tête : la recherche dans le blog et la traduction allemande. Le reste peut attendre.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Sécurité',
    title: 'Audit des dépendances',
    messages: qa(
      11 * DAY,
      'Lance un audit des dépendances du monorepo.',
      'Trois paquets à mettre à jour, dont un avec une faille de sévérité haute. Les correctifs sont compatibles.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Performance',
    title: 'Requêtes lentes sur les commandes',
    messages: qa(
      14 * DAY,
      'La liste des commandes met 3 s à charger.',
      'La requête fait un balayage complet. Un index composite et une pagination par curseur ramènent le temps sous 200 ms.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Refactoring',
    title: 'Découpage du store global',
    messages: qa(
      16 * DAY,
      'Le store global devient difficile à maintenir.',
      'Je propose de le découper par domaine : panier, catalogue, session. Aucune vue n’a besoin de changer d’API.',
    ),
  },
  {
    project: 'Projet Gamma',
    agent: 'Agent Développement',
    title: 'Endpoints REST des commandes',
    messages: qa(
      20 * DAY,
      'Implémente les endpoints de lecture des commandes.',
      'Les trois endpoints sont prêts, avec validation des paramètres et pagination.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Agent Documentation',
    title: 'Notes de version 1.4',
    messages: qa(
      23 * DAY,
      'Prépare les notes de version 1.4.',
      'Brouillon prêt : nouveautés, corrections, et une section sur la migration du cache.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Agent Évolutions',
    title: 'Pistes d’évolution mobile',
    messages: qa(
      28 * DAY,
      'Quelles fonctions mobiles apporteraient le plus ?',
      'Le suivi de commande en temps réel et les notifications d’expédition arrivent en tête des demandes clients.',
    ),
  },
  {
    project: 'Projet Beta',
    agent: 'Agent Développement',
    title: 'Pipeline d’intégration continue',
    messages: qa(
      33 * DAY,
      'Mets en place la CI de l’application mobile.',
      'La CI exécute le lint, les tests et un build Android à chaque pull request.',
    ),
  },
  {
    project: 'Projet Alpha',
    agent: 'Accessibilité',
    title: 'Contraste et navigation clavier',
    messages: qa(
      37 * DAY,
      'Vérifie l’accessibilité du tunnel de commande.',
      'Deux boutons sous le seuil de contraste et un piège au clavier dans la modale de paiement. Correctifs proposés.',
    ),
  },
  {
    project: 'Projet Delta',
    agent: 'Agent Code Review',
    title: 'Prototype de tableau de bord',
    archived: true,
    messages: qa(
      55 * DAY,
      'Relis le prototype de tableau de bord.',
      'Prototype abandonné au profit du site vitrine.',
    ),
  },
];

const minutesAgo = (now: number, minutes: number) => new Date(now - minutes * 60_000).toISOString();

/** Ajoute les conversations d'exemple aux projets d'exemple (à appeler dans la transaction de chargement). */
export function insertExampleConversations(db: Db, now = Date.now()): number {
  const findAgent = db.prepare(
    `SELECT a.id, a.project_id FROM agents a JOIN projects p ON p.id = a.project_id
     WHERE p.name = ? AND a.name = ?`,
  );
  let count = 0;
  for (const c of EXAMPLE_CONVERSATIONS) {
    const agent = findAgent.get(c.project, c.agent) as { id: string; project_id: string } | undefined;
    if (!agent) continue;
    const first = c.messages[0]!;
    const conversationId = insertConversation(db, {
      projectId: agent.project_id,
      agentId: agent.id,
      title: c.title,
      pinned: c.pinned,
      status: c.archived ? 'archived' : 'active',
      createdAt: minutesAgo(now, first.minutesAgo),
    });
    for (const m of c.messages) {
      insertMessage(db, {
        conversationId,
        role: m.role,
        content: m.text,
        agentId: m.role === 'assistant' ? agent.id : null,
        createdAt: minutesAgo(now, m.minutesAgo),
      });
    }
    count++;
  }
  return count;
}

const STRESS_TOPICS = [
  'Déploiement de l’API',
  'Révision du schéma',
  'Sécurité des sessions',
  'Performance des requêtes',
  'Écrans mobiles',
  'Migration des données',
  'Tests de bout en bout',
  'Documentation utilisateur',
];

/**
 * Jeu volumineux : `total` conversations de 3 messages réparties sur tous les agents,
 * étalées sur deux ans. Titres « Sujet N : … » pour retrouver une conversation précise.
 */
export function insertStressConversations(db: Db, total = 10_000, now = Date.now()): number {
  const agents = db.prepare('SELECT id, project_id FROM agents ORDER BY id').all() as {
    id: string;
    project_id: string;
  }[];
  if (agents.length === 0) return 0;
  const insertConv = db.prepare(
    `INSERT INTO conversations (id, project_id, agent_id, title, title_search, pinned, created_at, updated_at, last_message_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertMsg = db.prepare(
    `INSERT INTO messages (id, conversation_id, parent_id, role, content, agent_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const setLeaf = db.prepare('UPDATE conversations SET current_leaf_id = ? WHERE id = ?');
  const span = 2 * 365 * DAY;
  db.transaction(() => {
    for (let i = 1; i <= total; i++) {
      const agent = agents[i % agents.length]!;
      const topic = STRESS_TOPICS[i % STRESS_TOPICS.length]!;
      const title = `Sujet ${i} : ${topic}`;
      const at = minutesAgo(now, Math.round(((total - i) / total) * span));
      const id = uuidv7();
      insertConv.run(
        id,
        agent.project_id,
        agent.id,
        title,
        foldText(title),
        i % 997 === 0 ? 1 : 0,
        at,
        at,
        at,
      );
      // Fil linéaire : chaque message a pour parent le précédent.
      const question = uuidv7();
      const answer = uuidv7();
      const thanks = uuidv7();
      insertMsg.run(
        question,
        id,
        null,
        'user',
        `Peux-tu traiter le sujet n° ${i} : ${topic.toLowerCase()} ?`,
        null,
        at,
      );
      insertMsg.run(
        answer,
        id,
        question,
        'assistant',
        `Voici une proposition pour ${topic.toLowerCase()}, étape par étape.`,
        agent.id,
        at,
      );
      insertMsg.run(thanks, id, answer, 'user', 'Merci, on valide et on passe à la suite.', null, at);
      setLeaf.run(thanks, id);
    }
  })();
  return total;
}
