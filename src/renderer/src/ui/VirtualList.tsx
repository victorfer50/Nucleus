import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface VirtualListProps<T> {
  items: readonly T[];
  /** Hauteur fixe de chaque élément (en pixels), connue sans le dessiner. */
  heightOf: (item: T) => number;
  keyOf: (item: T) => string;
  render: (item: T) => ReactNode;
  /** Appelée quand la fin de la liste approche (chargement de la page suivante). */
  onEndReached?: () => void;
  className?: string;
  label?: string;
  testId?: string;
}

/** Marge dessinée au-dessus et au-dessous de la zone visible. */
const OVERSCAN_PX = 400;

/**
 * Liste virtualisée : seuls les éléments visibles (et une marge) sont dans le DOM,
 * si bien que 10 000 éléments défilent aussi vite que 10.
 */
export function VirtualList<T>({
  items,
  heightOf,
  keyOf,
  render,
  onEndReached,
  className,
  label,
  testId,
}: VirtualListProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });

  // Position de chaque élément : sommes cumulées des hauteurs.
  const offsets = useMemo(() => {
    const out = new Float64Array(items.length + 1);
    for (let i = 0; i < items.length; i++) out[i + 1] = out[i]! + heightOf(items[i]!);
    return out;
  }, [items, heightOf]);
  const total = offsets[items.length] ?? 0;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, []);

  // Premier élément visible : recherche dichotomique dans les positions.
  const from = Math.max(0, view.top - OVERSCAN_PX);
  const to = view.top + view.height + OVERSCAN_PX;
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1]! <= from) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  let end = start;
  while (end < items.length && offsets[end]! < to) end++;

  const nearEnd = end >= items.length - 20;
  useEffect(() => {
    if (nearEnd) onEndReached?.();
  }, [nearEnd, items.length, onEndReached]);

  return (
    <div ref={ref} className={className} role="list" aria-label={label} data-testid={testId}>
      <div style={{ position: 'relative', height: total }}>
        {items.slice(start, end).map((item, i) => (
          <div
            key={keyOf(item)}
            role="listitem"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: offsets[start + i],
              height: heightOf(item),
            }}
          >
            {render(item)}
          </div>
        ))}
      </div>
    </div>
  );
}
