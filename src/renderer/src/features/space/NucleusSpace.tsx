import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { typeLookup, useTypeOf } from '../../lib/agentTypes';
import { swatch, typeSwatch } from '../../lib/colors';
import { useConversations } from '../../stores/conversations';
import { usePage } from '../../stores/page';
import { useDialogs } from '../../stores/dialogs';
import { useSpace } from '../../stores/space';
import { useTheme } from '../../stores/theme';
import { Button } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { computeFanLayout, rotatePoint } from './fanLayout';
import { contextIds, focusIds, frameIds, pivotOf, rectAround, viewportFor } from './focus';
import { LinkEdge, type LinkEdgeType } from './LinkEdge';
import {
  CORE_SIZE,
  CoreNode,
  ParticleNode,
  particleSize,
  type CoreNodeType,
  type ParticleNodeType,
} from './nodes';
import styles from './Space.module.css';
import { CORE_ID, ancestorsOf, buildTree, childrenOf, nameOf, projectIdOf } from './tree';
import { ANIMATION_MS, easeOut, lerp, prefersReducedMotion, useOrbitAnimation } from './useOrbitAnimation';

const nodeTypes = { particle: ParticleNode, core: CoreNode };
/** Recadrage quand la place de l'espace change (panneau ouvert ou fermé, fenêtre redimensionnée). */
const RESIZE_MS = 300;
const edgeTypes = { link: LinkEdge };

export function NucleusSpace() {
  return (
    <ReactFlowProvider>
      <SpaceCanvas />
    </ReactFlowProvider>
  );
}

function SpaceCanvas() {
  const data = useSpace((s) => s.data);
  const status = useSpace((s) => s.status);
  const selectedId = useSpace((s) => s.selectedId);
  const expanded = useSpace((s) => s.expanded);
  const rotation = useSpace((s) => s.rotation);
  const select = useSpace((s) => s.select);
  const theme = useTheme((s) => s.theme);
  const typeOf = useTypeOf();
  const { setViewport, getViewport } = useReactFlow();
  const container = useRef<HTMLDivElement>(null);
  const { zoom } = useViewport();

  const tree = useMemo(() => (data ? buildTree(data) : null), [data]);
  const layout = useMemo(() => (tree ? computeFanLayout(tree, expanded) : null), [tree, expanded]);
  const frames = useOrbitAnimation(tree, layout, rotation);

  // Chemin sélectionné : le nœud et ses ancêtres.
  const onPath = useMemo(() => {
    const set = new Set<string>([selectedId]);
    if (tree && selectedId !== CORE_ID) for (const a of ancestorsOf(tree, selectedId)) set.add(a);
    return set;
  }, [tree, selectedId]);
  const selectedProject = tree ? projectIdOf(tree, selectedId) : null;
  // Étiquettes permanentes : projets, chemin sélectionné et enfants de la branche regardée.
  const labelled = useMemo(() => {
    const set = new Set(onPath);
    if (tree && layout) for (const id of childrenOf(tree, pivotOf(tree, layout, selectedId))) set.add(id);
    return set;
  }, [tree, layout, selectedId, onPath]);

  const nodes = useMemo<Node[]>(() => {
    const core: CoreNodeType = {
      id: CORE_ID,
      type: 'core',
      position: { x: 0, y: 0 },
      width: CORE_SIZE,
      height: CORE_SIZE,
      data: { selected: selectedId === CORE_ID, onSelect: () => select(CORE_ID) },
    };
    if (!tree || !layout) return [core];

    const particles: ParticleNodeType[] = [];
    for (const [id, frame] of frames) {
      const node = tree.nodes.get(id);
      const placement = layout.placements.get(id);
      if (!node || !placement) continue;
      const kids = childrenOf(tree, id).length;
      const open = placement.visible && expanded.has(id) && kids > 0;
      const isProject = node.kind === 'project';
      const colors = isProject
        ? swatch(node.project.color, theme)
        : typeSwatch(typeOf(node.agent.kind), theme);
      const projectId = isProject ? node.id : node.agent.projectId;
      const agentCount = isProject ? (data?.agents.filter((a) => a.projectId === id).length ?? 0) : 0;
      const size = particleSize(placement.depth);
      particles.push({
        id,
        type: 'particle',
        position: { x: frame.x, y: frame.y },
        width: size,
        height: size,
        data: {
          kind: node.kind,
          label: nameOf(tree, id),
          sublabel: isProject ? `${agentCount} agent${agentCount > 1 ? 's' : ''}` : null,
          depth: placement.depth,
          icon: (isProject ? node.project.icon : typeOf(node.agent.kind).icon) as IconName,
          fill: colors.fill,
          ink: isProject ? colors.fill : colors.ink,
          on: colors.on,
          badge: open ? 0 : kids,
          selected: selectedId === id,
          showLabel: isProject || labelled.has(id),
          dimmed: !!selectedProject && projectId !== selectedProject,
          paused: !isProject && node.agent.status === 'paused',
          alpha: frame.alpha,
          ariaLabel:
            nameOf(tree, id) +
            (kids
              ? open
                ? ', branche dépliée'
                : `, branche repliée, ${kids} élément${kids > 1 ? 's' : ''}`
              : ''),
          onSelect: () => select(id),
        },
      });
    }
    return [core, ...particles];
  }, [frames, tree, layout, expanded, selectedId, selectedProject, labelled, theme, data, select, typeOf]);

  // Les connexions ne changent que lorsque l'ensemble des particules affichées change.
  const renderedKey = [...frames.keys()].join('|');
  const edges = useMemo<Edge[]>(() => {
    if (!tree) return [];
    const list: LinkEdgeType[] = [];
    for (const id of renderedKey ? renderedKey.split('|') : []) {
      const node = tree.nodes.get(id);
      if (!node) continue;
      const parent = node.parentId;
      const anchor = parent === CORE_ID ? null : (tree.nodes.get(parent)?.parentId ?? null);
      const colors =
        node.kind === 'project'
          ? swatch(node.project.color, theme)
          : typeSwatch(typeOf(node.agent.kind), theme);
      list.push({
        id: `link-${id}`,
        type: 'link',
        source: parent,
        target: id,
        data: {
          anchorId: anchor,
          active: onPath.has(id) || selectedId === parent,
          ink: node.kind === 'project' ? colors.fill : colors.ink,
          spark: colors.fill,
          delay: (layout?.placements.get(id)?.order ?? 0) * 420,
        },
      });
    }
    return list;
  }, [renderedKey, tree, layout, onPath, selectedId, theme, typeOf]);

  // Caméra « suiveuse » : elle cadre la branche regardée en suivant les particules pendant l'animation,
  // si bien que la rotation de l'espace semble se faire autour de la sélection et non du noyau.
  // Projet ou agent sélectionné : le noyau et tous les projets restent dans le cadre (voir focus.ts).
  const framesRef = useRef(frames);
  useLayoutEffect(() => {
    framesRef.current = frames;
  }, [frames]);
  // `manual` : l'utilisateur a déplacé ou zoomé la vue lui-même depuis le dernier cadrage.
  const camera = useRef({ raf: 0, first: true, manual: false });
  // Nœuds qui peuvent entrer dans le cadre : la branche regardée et le contexte (noyau, projets).
  const ids = useMemo(
    () =>
      tree && layout ? [...new Set([...focusIds(tree, layout, selectedId), ...contextIds(layout)])] : [],
    [tree, layout, selectedId],
  );

  const focus = useCallback(
    (options: { duration?: number } = {}) => {
      cancelAnimationFrame(camera.current.raf);
      camera.current.manual = false;
      const width = container.current?.clientWidth || 900;
      const height = container.current?.clientHeight || 700;
      if (camera.current.first) {
        camera.current.first = false;
        void setViewport({ x: width / 2, y: height / 2, zoom: 1 });
      }
      const end = (id: string) => {
        if (id === CORE_ID) return { x: 0, y: 0 };
        const p = layout?.placements.get(id);
        return p ? rotatePoint(p.x, p.y, rotation) : undefined;
      };
      // Le cadre se choisit une fois, d'après les positions finales des particules.
      const framed = tree && layout ? frameIds(tree, layout, selectedId, end, width, height) : [];
      const duration = prefersReducedMotion() ? 0 : (options.duration ?? ANIMATION_MS + 250);
      const from = getViewport();
      const fromCenter = { x: (width / 2 - from.x) / from.zoom, y: (height / 2 - from.y) / from.zoom };
      const t0 = performance.now();

      const tick = (now: number) => {
        const k = duration ? easeOut(Math.min(1, (now - t0) / duration)) : 1;
        // Suit les particules en mouvement, puis converge vers leurs positions finales.
        const points = framed.flatMap((id) => {
          const target = end(id);
          if (!target) return [];
          const current = (id !== CORE_ID && framesRef.current.get(id)) || target;
          return [{ x: lerp(current.x, target.x, k), y: lerp(current.y, target.y, k) }];
        });
        const to = viewportFor(rectAround(points), width, height);
        const zoom = Math.exp(lerp(Math.log(from.zoom), Math.log(to.zoom), k));
        const cx = lerp(fromCenter.x, (width / 2 - to.x) / to.zoom, k);
        const cy = lerp(fromCenter.y, (height / 2 - to.y) / to.zoom, k);
        void setViewport({ x: width / 2 - cx * zoom, y: height / 2 - cy * zoom, zoom });
        if (k < 1) camera.current.raf = requestAnimationFrame(tick);
      };
      camera.current.raf = requestAnimationFrame(tick);
    },
    [tree, layout, selectedId, rotation, getViewport, setViewport],
  );

  // On ne recadre que si le cadre change vraiment (sélection, branches, rotation, projets) :
  // renommer ou recolorer une particule ne déplace pas la caméra.
  const focusKey = useMemo(() => {
    const placed = ids.map((id) => {
      const p = layout?.placements.get(id);
      return p ? `${id}:${Math.round(p.x)},${Math.round(p.y)}` : id;
    });
    return `${placed.join('|')}@${rotation}`;
  }, [ids, layout, rotation]);
  const focusRef = useRef(focus);
  useLayoutEffect(() => {
    focusRef.current = focus;
  }, [focus]);
  useEffect(() => {
    focusRef.current();
  }, [focusKey]);

  useEffect(() => {
    const state = camera.current;
    return () => cancelAnimationFrame(state.raf);
  }, []);

  // La place de l'espace change (panneau ouvert, fermé ou redimensionné, fenêtre) : la vue se recadre
  // pour en profiter ; une vue déplacée à la main garde seulement le même point au centre.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let last = { width: el.clientWidth, height: el.clientHeight };
    const observer = new ResizeObserver(() => {
      const size = { width: el.clientWidth, height: el.clientHeight };
      if (!size.width || !size.height || (size.width === last.width && size.height === last.height)) return;
      const before = last;
      last = size;
      if (camera.current.first) return;
      if (camera.current.manual && before.width && before.height) {
        const view = getViewport();
        const cx = (before.width / 2 - view.x) / view.zoom;
        const cy = (before.height / 2 - view.y) / view.zoom;
        void setViewport({
          x: size.width / 2 - cx * view.zoom,
          y: size.height / 2 - cy * view.zoom,
          zoom: view.zoom,
        });
        return;
      }
      focusRef.current({ duration: RESIZE_MS });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [getViewport, setViewport]);

  const isEmpty = status === 'ready' && (data?.projects.length ?? 0) === 0;
  // Une conversation ouverte recouvre l'espace : on ne le peint plus (ni débordement, ni travail inutile).
  const chatOpen = useConversations((s) => s.open !== null);
  const pageOpen = usePage((s) => s.settings !== null || s.usage);
  const covered = chatOpen || pageOpen;

  return (
    <div
      ref={container}
      className={`${styles.space} ${zoom < 0.7 ? styles.far : ''} ${covered ? styles.covered : ''}`}
      data-testid="space"
      aria-hidden={covered || undefined}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodeOrigin={[0.5, 0.5]}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        zoomOnDoubleClick={false}
        minZoom={0.3}
        maxZoom={2.2}
        onlyRenderVisibleElements
        onMoveStart={(event) => {
          // L'utilisateur reprend la main (glisser, molette) : la caméra cesse de suivre.
          if (!event) return;
          cancelAnimationFrame(camera.current.raf);
          camera.current.manual = true;
        }}
      >
        <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} color="var(--dot)" />
      </ReactFlow>

      <Breadcrumbs />
      {isEmpty ? <EmptySpace /> : <Legend />}
      {!isEmpty && (
        <Toolbar
          onRecenter={() => focus()}
          onManual={() => {
            cancelAnimationFrame(camera.current.raf);
            camera.current.manual = true;
          }}
        />
      )}
      {!isEmpty && selectedId === CORE_ID && expanded.size === 0 && (
        <p className={styles.hint}>
          Cliquez sur une particule pour la déployer · Glissez pour vous déplacer · Molette pour zoomer
        </p>
      )}
    </div>
  );
}

function Breadcrumbs() {
  const data = useSpace((s) => s.data);
  const selectedId = useSpace((s) => s.selectedId);
  const select = useSpace((s) => s.select);
  const theme = useTheme((s) => s.theme);
  if (!data) return null;
  const tree = buildTree(data);
  const typeOf = typeLookup(data.agentTypes);
  const chain =
    selectedId === CORE_ID
      ? []
      : [
          ...ancestorsOf(tree, selectedId)
            .filter((id) => id !== CORE_ID)
            .reverse(),
          selectedId,
        ];

  return (
    <nav className={styles.crumbs} aria-label="Fil d’Ariane">
      <button
        type="button"
        className={styles.crumb}
        aria-current={selectedId === CORE_ID}
        onClick={() => select(CORE_ID)}
      >
        Nucléus
      </button>
      {chain.map((id) => {
        const node = tree.nodes.get(id)!;
        const color =
          node.kind === 'project'
            ? swatch(node.project.color, theme).fill
            : typeSwatch(typeOf(node.agent.kind), theme).fill;
        return (
          <span key={id} className={styles.crumbItem}>
            <Icon name="chevron" size={14} className={styles.crumbSep} />
            <button
              type="button"
              className={styles.crumb}
              aria-current={id === selectedId}
              onClick={() => select(id, { toggle: false })}
            >
              <span className={styles.crumbDot} style={{ background: color }} />
              {nameOf(tree, id)}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

function Toolbar({
  onRecenter,
  onManual,
}: {
  onRecenter: () => void;
  /** Zoom choisi à la main : la vue n'est plus recadrée d'office quand la place change. */
  onManual: () => void;
}) {
  const { zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  const foldAll = useSpace((s) => s.foldAll);
  return (
    <div className={styles.toolbar} role="toolbar" aria-label="Navigation dans l’espace">
      <button
        type="button"
        className={styles.tool}
        onClick={() => {
          onManual();
          void zoomOut({ duration: 250 });
        }}
        aria-label="Dézoomer"
      >
        <Icon name="zoomOut" />
      </button>
      <span className={styles.zoom}>{Math.round(zoom * 100)} %</span>
      <button
        type="button"
        className={styles.tool}
        onClick={() => {
          onManual();
          void zoomIn({ duration: 250 });
        }}
        aria-label="Zoomer"
      >
        <Icon name="zoomIn" />
      </button>
      <span className={styles.toolSep} />
      <button
        type="button"
        className={styles.tool}
        onClick={onRecenter}
        aria-label="Recentrer la vue"
        title="Recentrer"
      >
        <Icon name="target" />
      </button>
      <button
        type="button"
        className={styles.tool}
        onClick={foldAll}
        aria-label="Replier toutes les branches"
        title="Tout replier"
      >
        <Icon name="fold" />
      </button>
    </div>
  );
}

/** Légende : seulement les types portés par des agents des projets affichés, dans l'ordre de la liste. */
function Legend() {
  const theme = useTheme((s) => s.theme);
  const data = useSpace((s) => s.data);
  const shown = useMemo(() => {
    if (!data) return [];
    const active = new Set(data.projects.filter((p) => p.status === 'active').map((p) => p.id));
    const used = new Set(data.agents.filter((a) => active.has(a.projectId)).map((a) => a.kind));
    return data.agentTypes.filter((t) => used.has(t.id));
  }, [data]);
  if (!shown.length) return null;
  return (
    <div className={styles.legend} aria-label="Légende des types d’agents">
      <span className={styles.legendTitle}>Types d’agents</span>
      {shown.map((type) => (
        <span key={type.id} className={styles.legendRow}>
          <span className={styles.legendDot} style={{ borderColor: typeSwatch(type, theme).ink }} />
          {type.name}
        </span>
      ))}
    </div>
  );
}

function EmptySpace() {
  const loadExample = useSpace((s) => s.loadExample);
  const openDialog = useDialogs((s) => s.open);
  return (
    <div className={styles.empty}>
      <h2>Votre espace est encore vide</h2>
      <p>
        Créez votre premier projet : il apparaîtra en orbite autour du noyau. Vous pouvez aussi charger
        l’exemple de la maquette (4 projets, 27 agents) pour explorer l’espace.
      </p>
      <div className={styles.emptyActions}>
        <Button variant="primary" icon="plus" onClick={() => openDialog({ kind: 'project' })}>
          Nouveau projet
        </Button>
        <Button onClick={() => void loadExample()}>Charger l’exemple</Button>
      </div>
    </div>
  );
}
