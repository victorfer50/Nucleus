import { create } from 'zustand';
import type { RepositoryRequest } from '../../../shared/gitHosting';
import type {
  Agent,
  AgentConfigPatch,
  AgentPatch,
  AgentTeamInput,
  AgentType,
  AgentTypePatch,
  NewAgent,
  NewAgentType,
  NewProject,
  Project,
  ProjectPatch,
  SpaceData,
} from '../../../shared/types';
import { computeFanLayout, rotationToFocus } from '../features/space/fanLayout';
import { pivotOf } from '../features/space/focus';
import {
  CORE_ID,
  buildTree,
  expandedAfterSelect,
  isVisibleProject,
  projectIdOf,
} from '../features/space/tree';
import { errorMessage } from '../lib/errors';
import { useToast } from './toast';

interface SpaceState {
  data: SpaceData | null;
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  /** CORE_ID ou identifiant d'un projet / agent. */
  selectedId: string;
  expanded: ReadonlySet<string>;
  /**
   * Rotation de l'espace autour du noyau (degrés) : la branche regardée s'ouvre toujours vers la droite,
   * ce qui donne une lecture de gauche à droite (noyau → projet → agents → sous-agents).
   */
  rotation: number;
  load: () => Promise<void>;
  loadExample: () => Promise<void>;
  /** Sélectionne un nœud et déplie son chemin. Re-sélectionner un nœud ouvert le replie, sauf `toggle: false`. */
  select: (id: string, options?: { toggle?: boolean }) => void;
  foldAll: () => void;

  // Modifications (phase 4) : chaque action enregistre dans la base puis met l'espace à jour.
  /**
   * `git` : initialise un dépôt Git dans le dossier créé (local, ou créé aussi sur GitHub / GitLab et relié
   * comme origin) ; un échec est signalé sans annuler le projet.
   */
  createProject: (input: NewProject, options?: { git?: RepositoryRequest | null }) => Promise<Project | null>;
  updateProject: (id: string, patch: ProjectPatch) => Promise<void>;
  /** Remplace un projet par sa version enregistrée (dossier créé ou relié…). */
  replaceProject: (project: Project) => void;
  archiveProject: (id: string) => Promise<void>;
  restoreProject: (id: string) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  createAgent: (input: NewAgent) => Promise<Agent | null>;
  /** Agents retenus d'une proposition de l'IA, créés d'un coup ; leur branche s'ouvre dans l'espace. */
  createAgentTeam: (input: AgentTeamInput) => Promise<Agent[] | null>;
  updateAgent: (id: string, patch: AgentPatch) => Promise<void>;
  configureAgent: (id: string, patch: AgentConfigPatch) => Promise<void>;
  moveAgent: (id: string, parentId: string | null) => Promise<void>;
  removeAgent: (id: string) => Promise<void>;

  // Types d'agent (Réglages › Types d'agent et IA › instructions communes).
  createAgentType: (input: NewAgentType) => Promise<AgentType | null>;
  /** Renvoie false si la modification a été refusée (l'erreur est affichée). */
  updateAgentType: (id: string, patch: AgentTypePatch) => Promise<boolean>;
  moveAgentType: (id: string, offset: -1 | 1) => Promise<void>;
  removeAgentType: (id: string) => Promise<void>;
}

const api = () => window.nucleus;
const toast = () => useToast.getState();

export const useSpace = create<SpaceState>()((set, get) => {
  /**
   * Recharge l'espace depuis la base après un changement de structure.
   * Les branches dépliées et la sélection qui n'existent plus sont oubliées.
   */
  async function refresh(): Promise<void> {
    const data = await api().space.get();
    const tree = buildTree(data);
    const { selectedId, expanded } = get();
    const projectId = projectIdOf(tree, selectedId);
    const selectionGone =
      selectedId !== CORE_ID &&
      (!tree.nodes.has(selectedId) || !isVisibleProject(tree.nodes.get(projectId!)));
    set({
      data,
      status: 'ready',
      error: null,
      selectedId: selectionGone ? CORE_ID : selectedId,
      expanded: new Set([...expanded].filter((id) => tree.nodes.has(id))),
    });
  }

  /** Exécute une modification ; en cas d'échec, affiche l'erreur et resynchronise avec la base. */
  async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (e) {
      toast().error(errorMessage(e));
      await refresh().catch(() => undefined);
      return null;
    }
  }

  /** Variante sans résultat. */
  const act = (run: () => Promise<unknown>): Promise<void> => attempt(run).then(() => undefined);

  /** Modification locale immédiate (l'espace et les panneaux réagissent sans attendre la base). */
  function patchData(update: (data: SpaceData) => SpaceData): void {
    const { data } = get();
    if (data) set({ data: update(data) });
  }

  const nameOf = (id: string) => {
    const data = get().data;
    return data?.projects.find((p) => p.id === id)?.name ?? data?.agents.find((a) => a.id === id)?.name ?? '';
  };

  return {
    data: null,
    status: 'loading',
    error: null,
    selectedId: CORE_ID,
    expanded: new Set(),
    rotation: 0,

    load: async () => {
      try {
        const data = await api().space.get();
        set({ data, status: 'ready', error: null });
      } catch (e) {
        set({ status: 'error', error: errorMessage(e) });
      }
    },

    loadExample: async () => {
      try {
        const data = await api().space.loadExample();
        set({ data, status: 'ready', error: null, selectedId: CORE_ID, expanded: new Set() });
      } catch (e) {
        toast().error(errorMessage(e));
      }
    },

    select: (id, options) => {
      const { data, selectedId, expanded, rotation } = get();
      if (!data) return;
      const tree = buildTree(data);
      if (id !== CORE_ID && !tree.nodes.has(id)) return;
      const toggle = (options?.toggle ?? true) && selectedId === id;
      const nextExpanded = expandedAfterSelect(tree, expanded, id, toggle);

      let nextRotation = rotation;
      const layout = computeFanLayout(tree, nextExpanded);
      const pivot = pivotOf(tree, layout, id);
      const placement = pivot === CORE_ID ? undefined : layout.placements.get(pivot);
      if (placement) nextRotation = rotationToFocus(rotation, (placement.out * 180) / Math.PI);

      set({ selectedId: id, expanded: nextExpanded, rotation: nextRotation });
    },

    foldAll: () => set({ selectedId: CORE_ID, expanded: new Set() }),

    createProject: (input, options) =>
      attempt(async () => {
        const project = await api().projects.create(input);
        // Le dépôt est prêt avant l'ouverture de la fiche, qui montre alors sa bulle (GitHub, GitLab ou local).
        let gitError: unknown = null;
        if (options?.git && project.folderPath) {
          await api()
            .projects.initRepository(project.id, options.git)
            .catch((e: unknown) => (gitError = e));
        }
        await refresh();
        get().select(project.id, { toggle: false });
        if (gitError) toast().error(`« ${project.name} » créé. ${errorMessage(gitError)}`);
        else toast().show(`« ${project.name} » créé`);
        return project;
      }),

    updateProject: (id, patch) =>
      act(async () => {
        patchData((d) => ({ ...d, projects: d.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
        await api().projects.update(id, patch);
      }),

    replaceProject: (project) =>
      patchData((d) => ({ ...d, projects: d.projects.map((p) => (p.id === project.id ? project : p)) })),

    archiveProject: (id) =>
      act(async () => {
        const project = await api().projects.archive(id);
        await refresh();
        toast().show(`« ${project.name} » archivé`, {
          label: 'Annuler',
          run: () => void get().restoreProject(id),
        });
      }),

    restoreProject: (id) =>
      act(async () => {
        await api().projects.restore(id);
        await refresh();
        get().select(id, { toggle: false });
        toast().dismiss();
      }),

    removeProject: (id) =>
      act(async () => {
        const name = nameOf(id);
        await api().projects.remove(id);
        await refresh();
        toast().show(`Projet « ${name} » supprimé`);
      }),

    createAgent: (input) =>
      attempt(async () => {
        const agent = await api().agents.create(input);
        await refresh();
        get().select(agent.id, { toggle: false });
        toast().show(`« ${agent.name} » ajouté à « ${nameOf(agent.parentId ?? agent.projectId)} »`);
        return agent;
      }),

    createAgentTeam: (input) =>
      attempt(async () => {
        const agents = await api().agents.createTeam(input);
        await refresh();
        const target = input.parentId ?? input.projectId;
        get().select(target, { toggle: false });
        const n = agents.length;
        toast().show(`${n} ${n > 1 ? 'agents créés' : 'agent créé'} dans « ${nameOf(target)} »`);
        return agents;
      }),

    updateAgent: (id, patch) =>
      act(async () => {
        patchData((d) => ({ ...d, agents: d.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
        await api().agents.update(id, patch);
        // Changer de type change le nombre d'agents de chaque type.
        if (patch.kind !== undefined) await refresh();
      }),

    configureAgent: (id, patch) =>
      act(async () => {
        patchData((d) => ({
          ...d,
          agents: d.agents.map((a) => (a.id === id ? { ...a, config: { ...a.config, ...patch } } : a)),
        }));
        await api().agents.configure(id, patch);
      }),

    moveAgent: (id, parentId) =>
      act(async () => {
        const agent = await api().agents.move(id, parentId);
        await refresh();
        get().select(id, { toggle: false });
        toast().show(`« ${agent.name} » rattaché à « ${nameOf(parentId ?? agent.projectId)} »`);
      }),

    removeAgent: (id) =>
      act(async () => {
        const agent = get().data?.agents.find((a) => a.id === id);
        const impact = await api().agents.remove(id);
        await refresh();
        if (agent) get().select(agent.parentId ?? agent.projectId, { toggle: false });
        const kept = impact.conversations
          ? ` · ${impact.conversations} conversation${impact.conversations > 1 ? 's' : ''} conservée${impact.conversations > 1 ? 's' : ''}`
          : '';
        toast().show(`« ${agent?.name ?? 'Agent'} » supprimé${kept}`);
      }),

    createAgentType: (input) =>
      attempt(async () => {
        const type = await api().agentTypes.create(input);
        await refresh();
        toast().show(`Type « ${type.name} » créé`);
        return type;
      }),

    updateAgentType: async (id, patch) => {
      const done = await attempt(async () => {
        patchData((d) => ({
          ...d,
          agentTypes: d.agentTypes.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        }));
        await api().agentTypes.update(id, patch);
        return true;
      });
      return done === true;
    },

    moveAgentType: (id, offset) =>
      act(async () => {
        const ids = get().data?.agentTypes.map((t) => t.id) ?? [];
        const from = ids.indexOf(id);
        const to = from + offset;
        if (from < 0 || to < 0 || to >= ids.length) return;
        [ids[from], ids[to]] = [ids[to]!, ids[from]!];
        patchData((d) => ({ ...d, agentTypes: ids.map((tid) => d.agentTypes.find((t) => t.id === tid)!) }));
        await api().agentTypes.reorder(ids);
      }),

    removeAgentType: (id) =>
      act(async () => {
        const name = get().data?.agentTypes.find((t) => t.id === id)?.name ?? 'Type';
        await api().agentTypes.remove(id);
        await refresh();
        toast().show(`Type « ${name} » supprimé`);
      }),
  };
});
