// Jeux de données : l'exemple de la maquette (chargé à la demande) et un jeu volumineux pour les tests.
import {
  DEFAULT_AGENT_TYPES,
  ROOT_AGENT_DEFAULTS,
  type ColorKey,
  type DefaultAgentTypeId,
  type Effort,
  type ProjectIcon,
} from '../../shared/catalog';
import { defaultSystemPrompt } from '../domain/agents';
import { ensureDefaultAgentTypes, getAgentType } from '../domain/agentTypes';
import type { Db } from './connection';
import { insertAgent } from './repositories/agents';
import { countProjects, insertProject } from './repositories/projects';
import { insertExampleUsage, insertStressUsage } from './repositories/usage';
import { insertExampleConversations, insertStressConversations } from './seedConversations';

interface SeedAgent {
  name: string;
  kind: DefaultAgentTypeId;
  role: string;
  model?: string;
  effort?: Effort;
  children?: SeedAgent[];
}

interface SeedProject {
  name: string;
  color: ColorKey;
  icon: ProjectIcon;
  description: string;
  agents: SeedAgent[];
}

const SONNET = 'claude-sonnet-5-5';

export const EXAMPLE_PROJECTS: SeedProject[] = [
  {
    name: 'Projet Alpha',
    color: 'violet',
    icon: 'atom',
    description:
      'Plateforme de gestion de commandes : API Node.js et interface React dans un monorepo TypeScript.',
    agents: [
      {
        name: 'Agent Développement',
        kind: 'dev',
        role: 'Coordonne le développement et répartit le travail entre ses sous-agents.',
        children: [
          {
            name: 'Développement Frontend',
            kind: 'dev',
            role: 'Interfaces React, état côté client et intégration des maquettes.',
            children: [
              {
                name: 'Composants UI',
                kind: 'dev',
                role: 'Bibliothèque de composants et cohérence visuelle.',
                model: SONNET,
              },
              {
                name: 'Accessibilité',
                kind: 'review',
                role: 'Contraste, navigation au clavier et lecteurs d’écran.',
                model: SONNET,
              },
            ],
          },
          {
            name: 'Développement Backend',
            kind: 'dev',
            role: 'API Node.js, authentification et accès aux données.',
          },
          {
            name: 'Code Review',
            kind: 'review',
            role: 'Relit le code produit par les agents de développement.',
          },
          {
            name: 'Tests',
            kind: 'tests',
            role: 'Écrit et maintient les tests unitaires et d’intégration.',
            model: SONNET,
          },
          {
            name: 'Refactoring',
            kind: 'dev',
            role: 'Simplifie le code existant sans changer son comportement.',
          },
        ],
      },
      {
        name: 'Agent Code Review',
        kind: 'review',
        role: 'Revue de code transverse sur l’ensemble du dépôt.',
        children: [
          { name: 'Sécurité', kind: 'review', role: 'Analyse les failles et les dépendances vulnérables.' },
          { name: 'Performance', kind: 'review', role: 'Mesure et améliore les temps de réponse.' },
        ],
      },
      {
        name: 'Agent Architecture',
        kind: 'arch',
        role: 'Garde la cohérence de l’architecture et documente les décisions.',
        children: [
          { name: 'Base de données', kind: 'arch', role: 'Modèle de données, migrations et index.' },
        ],
      },
      {
        name: 'Agent Documentation',
        kind: 'docs',
        role: 'Rédige la documentation technique et les notes de version.',
        model: SONNET,
        effort: 'medium',
      },
      {
        name: 'Agent Évolutions',
        kind: 'evo',
        role: 'Propose et chiffre les évolutions fonctionnelles.',
        model: SONNET,
        effort: 'medium',
      },
    ],
  },
  {
    name: 'Projet Beta',
    color: 'orange',
    icon: 'rocket',
    description: 'Application mobile de suivi d’activité avec synchronisation hors ligne.',
    agents: [
      {
        name: 'Agent Développement',
        kind: 'dev',
        role: 'Développement de l’application mobile.',
        children: [
          { name: 'Écrans mobiles', kind: 'dev', role: 'Écrans et navigation de l’application.' },
          { name: 'API de synchronisation', kind: 'dev', role: 'Synchronisation des données hors ligne.' },
        ],
      },
      { name: 'Agent Tests', kind: 'tests', role: 'Stratégie et automatisation des tests.', model: SONNET },
      {
        name: 'Agent Documentation',
        kind: 'docs',
        role: 'Documentation utilisateur et technique.',
        model: 'claude-haiku-5-5',
        effort: 'medium',
      },
    ],
  },
  {
    name: 'Projet Gamma',
    color: 'turquoise',
    icon: 'layers',
    description: 'Migration d’un ERP monolithique vers une architecture en services.',
    agents: [
      {
        name: 'Agent Architecture',
        kind: 'arch',
        role: 'Pilote le découpage de l’ERP en services.',
        children: [
          {
            name: 'Contrats de services',
            kind: 'arch',
            role: 'Conception des services et de leurs interfaces.',
          },
          { name: 'Migration des données', kind: 'arch', role: 'Plan et scripts de migration des données.' },
        ],
      },
      { name: 'Agent Développement', kind: 'dev', role: 'Implémente les services.' },
    ],
  },
  {
    name: 'Projet Delta',
    color: 'magenta',
    icon: 'globe',
    description: 'Site vitrine multilingue et blog technique.',
    agents: [
      {
        name: 'Agent Évolutions',
        kind: 'evo',
        role: 'Feuille de route et priorisation.',
        model: SONNET,
        effort: 'medium',
      },
      { name: 'Agent Code Review', kind: 'review', role: 'Qualité du code et revue des contributions.' },
      {
        name: 'Agent Contenu',
        kind: 'docs',
        role: 'Articles du blog et contenus multilingues.',
        model: SONNET,
        effort: 'medium',
      },
    ],
  },
];

function insertTree(
  db: Db,
  projectId: string,
  projectName: string,
  agents: SeedAgent[],
  parentId: string | null,
  isRoot: boolean,
): number {
  let count = 0;
  agents.forEach((agent, position) => {
    const id = insertAgent(db, {
      projectId,
      parentId,
      name: agent.name,
      role: agent.role,
      kind: agent.kind,
      position,
      config: {
        // Les sous-agents sans modèle propre héritent de leur parent (décision D10).
        model: agent.model ?? (isRoot ? ROOT_AGENT_DEFAULTS.model : null),
        effort: agent.effort ?? (isRoot ? ROOT_AGENT_DEFAULTS.effort : null),
        maxTokens: isRoot ? ROOT_AGENT_DEFAULTS.maxTokens : null,
        systemPrompt: defaultSystemPrompt(agent.name, projectName, agent.role),
        tools: getAgentType(db, agent.kind).tools,
      },
    });
    count += 1 + insertTree(db, projectId, projectName, agent.children ?? [], id, false);
  });
  return count;
}

function kindsOf(agents: SeedAgent[]): DefaultAgentTypeId[] {
  return agents.flatMap((a) => [a.kind, ...kindsOf(a.children ?? [])]);
}

function insertProjects(db: Db, projects: SeedProject[], after?: () => void): void {
  db.transaction(() => {
    // Les types d'origine supprimés depuis sont recréés : l'exemple en a besoin.
    ensureDefaultAgentTypes(
      db,
      projects.flatMap((p) => kindsOf(p.agents)),
    );
    projects.forEach((p, position) => {
      const id = insertProject(db, {
        name: p.name,
        color: p.color,
        icon: p.icon,
        description: p.description,
        position,
      });
      insertTree(db, id, p.name, p.agents, null, true);
    });
    after?.();
  })();
}

/** Charge l'exemple de la maquette (projets, agents et conversations), uniquement dans une base sans projet. */
export function loadExample(db: Db): boolean {
  if (countProjects(db) > 0) return false;
  insertProjects(db, EXAMPLE_PROJECTS, () => {
    insertExampleConversations(db);
    // Consommation fictive, pour que la page Consommation ait de quoi montrer.
    insertExampleUsage(db);
  });
  return true;
}

/**
 * Jeu volumineux pour mesurer la fluidité : `total` agents répartis sur 6 projets,
 * chaque parent recevant jusqu'à 5 enfants, en largeur d'abord.
 */
export function buildStressProjects(total = 300): SeedProject[] {
  const colors: ColorKey[] = ['violet', 'orange', 'turquoise', 'magenta', 'cyan', 'jaune'];
  const icons: ProjectIcon[] = ['atom', 'rocket', 'layers', 'globe', 'cube', 'bolt'];
  const roots = [16, 10, 8, 8, 6, 6];
  const kinds = DEFAULT_AGENT_TYPES.map((t) => t.id);
  const perProject = Math.floor(total / roots.length);
  return roots.map((rootCount, p) => {
    const budget = p === roots.length - 1 ? total - perProject * (roots.length - 1) : perProject;
    let made = 0;
    const make = (label: string): SeedAgent => {
      made++;
      return {
        name: `Agent ${label}`,
        kind: kinds[made % kinds.length]!,
        role: 'Agent de test de charge.',
        children: [],
      };
    };
    const top = Array.from({ length: Math.min(rootCount, budget) }, (_, i) => make(`${p + 1}.${i + 1}`));
    const queue = [...top];
    while (made < budget && queue.length) {
      const parent = queue.shift()!;
      for (let c = 0; c < 5 && made < budget; c++) {
        const child = make(`${parent.name.slice(6)}.${c + 1}`);
        parent.children!.push(child);
        queue.push(child);
      }
    }
    return {
      name: `Projet ${p + 1}`,
      color: colors[p]!,
      icon: icons[p]!,
      description: 'Projet de test de charge.',
      agents: top,
    };
  });
}

/** Jeu de charge : `total` agents et `conversations` conversations (développement et tests uniquement). */
export function loadStressData(db: Db, total = 300, conversations = 10_000): boolean {
  if (countProjects(db) > 0) return false;
  insertProjects(db, buildStressProjects(total));
  db.transaction(() => {
    insertStressConversations(db, conversations);
    insertStressUsage(db);
  })();
  return true;
}
