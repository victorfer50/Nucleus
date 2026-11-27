import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useLayout } from '../../stores/layout';
import styles from './AppLayout.module.css';

const LIMITS = { left: [220, 560], right: [280, 640] } as const;

interface AppLayoutProps {
  left: ReactNode;
  center: ReactNode;
  right: ReactNode;
}

/** Trois zones : conversations, espace Nucléus, informations. Les panneaux se replient et se redimensionnent. */
export function AppLayout({ left, center, right }: AppLayoutProps) {
  const { leftOpen, rightOpen, leftWidth, rightWidth, update } = useLayout();
  const style = {
    '--left': `${leftOpen ? leftWidth : 0}px`,
    '--right': `${rightOpen ? rightWidth : 0}px`,
  } as CSSProperties;

  return (
    <div className={styles.layout} style={style}>
      <aside className={styles.left} aria-label="Conversations" hidden={!leftOpen}>
        {left}
        <Resizer side="left" width={leftWidth} onResize={(w) => update({ leftWidth: w })} />
      </aside>
      <main className={styles.center}>{center}</main>
      <aside className={styles.right} aria-label="Informations" hidden={!rightOpen}>
        <Resizer side="right" width={rightWidth} onResize={(w) => update({ rightWidth: w })} />
        {right}
      </aside>
    </div>
  );
}

function Resizer({
  side,
  width,
  onResize,
}: {
  side: 'left' | 'right';
  width: number;
  onResize: (w: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const [min, max] = LIMITS[side];

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, width };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const delta = (e.clientX - start.current.x) * (side === 'left' ? 1 : -1);
    onResize(Math.round(Math.min(max, Math.max(min, start.current.width + delta))));
  };
  const onPointerUp = () => {
    start.current = null;
  };

  return (
    <div
      className={`${styles.resizer} ${side === 'left' ? styles.resizerLeft : styles.resizerRight}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Redimensionner le panneau"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    />
  );
}
