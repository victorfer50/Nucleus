// Animation du splashscreen : minutage et dessin image par image, sans moteur de rendu.
// Le splash s'affiche avant que Chromium n'ait démarré le processus de l'interface : chaque image est
// donc calculée ici, pixel par pixel. L'emblème n'est fait que de cercles, ce qui reste léger.
import type { Theme } from '../../shared/types';

/** Taille de la fenêtre du splash, en pixels indépendants de l'écran. */
export const SPLASH_SIZE = { width: 360, height: 300 } as const;
/** Durée minimale d'affichage, pour que le rassemblement des particules ne soit jamais coupé. */
export const SPLASH_MIN_MS = 900;
/** Fondu de sortie, une fois la fenêtre principale affichée. */
export const SPLASH_FADE_MS = 200;
/** Fondu de sortie quand les animations sont réduites. */
export const SPLASH_FADE_REDUCED_MS = 100;

/** Une couleur [rouge, vert, bleu]. */
export type Rgb = readonly [number, number, number];

interface Particle {
  x: number;
  y: number;
  r: number;
  color: Rgb;
}

/**
 * Les six particules de l'emblème, dans le repère 64 × 64 de NucleusMark (même dessin).
 * Ordre d'arrivée : violet, rose, orange, cyan, vert, puis le jaune au centre.
 */
export const EMBLEM: readonly Particle[] = [
  { x: 25, y: 25, r: 13, color: [0x7b, 0x61, 0xff] },
  { x: 40, y: 23, r: 11, color: [0xf2, 0x47, 0x9b] },
  { x: 38, y: 39.5, r: 12, color: [0xff, 0x8b, 0x3d] },
  { x: 23, y: 40.5, r: 10, color: [0x22, 0xc3, 0xee] },
  { x: 44.5, y: 31, r: 4.2, color: [0x16, 0xc7, 0x9a] },
  { x: 31.5, y: 31.5, r: 7, color: [0xff, 0xc5, 0x3d] },
];
const CORE = EMBLEM.length - 1;
const CENTER = 32;

/** Anneau de l'icône de l'application (ellipse inclinée), dans le même repère, et son électron. */
const RING = { rx: 35.7, ry: 13.7, angle: (-24 * Math.PI) / 180, width: 2, electron: 2.8 };
const ELECTRON: Rgb = [0x22, 0xc3, 0xee];

/** Mise en page du splash : emblème à 1,5× (96 pixels), nom centré dessous. */
const LAYOUT = { cx: 180, cy: 118, scale: 1.5, wordmarkCy: 206 };

/** Minutage de l'animation, en millisecondes. */
const TIMING = {
  stagger: 55,
  arrive: 560,
  ringFrom: 550,
  ringFade: 350,
  wordmarkFrom: 330,
  wordmarkFade: 380,
  breatheFrom: 700,
  /** Un tour d'électron et une respiration des particules. */
  period: 1600,
};

export interface SplashPalette {
  background: Rgb;
  ring: Rgb;
  text: Rgb;
}

/** Couleurs du splash, alignées sur le fond de la fenêtre principale et les jetons de thème. */
export const SPLASH_PALETTES: Record<Theme, SplashPalette> = {
  dark: { background: [0x0f, 0x0e, 0x1c], ring: [0x3a, 0x38, 0x60], text: [0xef, 0xee, 0xfb] },
  light: { background: [0xf3, 0xf2, 0xf8], ring: [0xcf, 0xcb, 0xe8], text: [0x16, 0x14, 0x2b] },
};

export function hex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** Ce qui est visible à un instant donné ; positions et tailles en pixels indépendants de l'écran. */
export interface SplashScene {
  particles: { x: number; y: number; r: number; color: Rgb; alpha: number }[];
  ring: { alpha: number; electron: { x: number; y: number; front: boolean } };
  wordmark: { alpha: number; offsetY: number };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** Arrivée avec un léger rebond. */
const easeOutBack = (t: number) => {
  const s = 1.6;
  const u = t - 1;
  return u * u * ((s + 1) * u + s) + 1;
};
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** Passe du repère de l'emblème à celui de la fenêtre. */
const toWindow = (x: number, y: number) => ({
  x: LAYOUT.cx + (x - CENTER) * LAYOUT.scale,
  y: LAYOUT.cy + (y - CENTER) * LAYOUT.scale,
});

/**
 * L'image à l'instant `t` (millisecondes depuis l'apparition du splash).
 * Les particules arrivent de l'extérieur et se rassemblent, le nom apparaît, puis l'électron tourne
 * autour du noyau tant que dure le chargement. Animations réduites : l'emblème complet, immobile.
 */
export function splashScene(t: number, reduced: boolean): SplashScene {
  const time = reduced ? Infinity : Math.max(0, t);
  const breathe = reduced
    ? 1
    : 1 + 0.025 * Math.sin((Math.max(0, time - TIMING.breatheFrom) / TIMING.period) * Math.PI * 2);

  const particles = EMBLEM.map((p, i) => {
    const k = reduced ? 1 : clamp01((time - i * TIMING.stagger) / TIMING.arrive);
    const eased = easeOutBack(k);
    const alpha = reduced ? 1 : clamp01(k * 2.2);
    if (i === CORE) {
      // Le noyau naît sur place.
      const { x, y } = toWindow(p.x, p.y);
      return { x, y, r: Math.max(0, p.r * eased * breathe * LAYOUT.scale), color: p.color, alpha };
    }
    const far = 3.2 - 2.2 * eased;
    const { x, y } = toWindow(
      CENTER + (p.x - CENTER) * far * breathe,
      CENTER + (p.y - CENTER) * far * breathe,
    );
    return {
      x,
      y,
      r: Math.max(0, p.r * (0.35 + 0.65 * eased) * breathe * LAYOUT.scale),
      color: p.color,
      alpha,
    };
  });

  const angle = reduced ? 0 : (time / TIMING.period) * Math.PI * 2;
  const ex = RING.rx * Math.cos(angle);
  const ey = RING.ry * Math.sin(angle);
  const cos = Math.cos(RING.angle);
  const sin = Math.sin(RING.angle);
  const electron = toWindow(CENTER + ex * cos - ey * sin, CENTER + ex * sin + ey * cos);

  const wordmark = reduced ? 1 : easeOutCubic(clamp01((time - TIMING.wordmarkFrom) / TIMING.wordmarkFade));
  return {
    particles,
    ring: {
      alpha: reduced ? 0 : clamp01((time - TIMING.ringFrom) / TIMING.ringFade),
      // Devant le noyau sur la moitié basse de l'ellipse, derrière sur la moitié haute.
      electron: { ...electron, front: Math.sin(angle) > 0 },
    },
    wordmark: { alpha: wordmark, offsetY: (1 - wordmark) * 6 },
  };
}

/** Nom « Nucléus » prêt à poser : couverture (0 à 255) de chaque pixel, à l'échelle de l'image. */
export interface WordmarkMask {
  width: number;
  height: number;
  coverage: Uint8Array;
}

export interface FrameTarget {
  /** Taille de l'image en pixels réels. */
  width: number;
  height: number;
  /** Pixels réels par pixel indépendant de l'écran (facteur d'échelle de Windows). */
  scale: number;
  palette: SplashPalette;
  wordmark: WordmarkMask | null;
}

/** Pose une couleur avec une opacité (0 à 1) sur le pixel `i` d'une image BGRA opaque. */
function blend(pixels: Uint8Array, i: number, color: Rgb, alpha: number): void {
  if (alpha <= 0) return;
  const a = alpha >= 1 ? 1 : alpha;
  pixels[i] = pixels[i]! + (color[2] - pixels[i]!) * a;
  pixels[i + 1] = pixels[i + 1]! + (color[1] - pixels[i + 1]!) * a;
  pixels[i + 2] = pixels[i + 2]! + (color[0] - pixels[i + 2]!) * a;
}

function drawDisc(
  pixels: Uint8Array,
  target: FrameTarget,
  cx: number,
  cy: number,
  r: number,
  color: Rgb,
  alpha: number,
) {
  if (r <= 0 || alpha <= 0) return;
  const { width, height } = target;
  const x0 = Math.max(0, Math.floor(cx - r - 1));
  const x1 = Math.min(width - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1));
  const y1 = Math.min(height - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      // Couverture du pixel : bord adouci sur un pixel.
      const coverage = r + 0.5 - Math.sqrt(dx * dx + dy * dy);
      if (coverage > 0) blend(pixels, (y * width + x) * 4, color, alpha * Math.min(1, coverage));
    }
  }
}

function drawRing(pixels: Uint8Array, target: FrameTarget, color: Rgb, alpha: number) {
  if (alpha <= 0) return;
  const { width, height, scale } = target;
  const s = LAYOUT.scale * scale;
  const rx = RING.rx * s;
  const ry = RING.ry * s;
  const half = (RING.width * s) / 2;
  const cx = LAYOUT.cx * scale;
  const cy = LAYOUT.cy * scale;
  const cos = Math.cos(RING.angle);
  const sin = Math.sin(RING.angle);
  const reach = rx + half + 2;
  const x0 = Math.max(0, Math.floor(cx - reach));
  const x1 = Math.min(width - 1, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach));
  const y1 = Math.min(height - 1, Math.ceil(cy + reach));
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5 - cx;
      // Repère de l'ellipse, puis distance approchée au trait : f / |∇f|.
      const u = px * cos + py * sin;
      const v = -px * sin + py * cos;
      const f = (u * u) / (rx * rx) + (v * v) / (ry * ry) - 1;
      const gu = (2 * u) / (rx * rx);
      const gv = (2 * v) / (ry * ry);
      const distance = Math.abs(f) / Math.sqrt(gu * gu + gv * gv || 1);
      const coverage = half + 0.5 - distance;
      if (coverage > 0) blend(pixels, (y * width + x) * 4, color, alpha * Math.min(1, coverage));
    }
  }
}

function drawWordmark(pixels: Uint8Array, target: FrameTarget, color: Rgb, alpha: number, offsetY: number) {
  const mask = target.wordmark;
  if (!mask || alpha <= 0) return;
  const { width, height, scale } = target;
  const left = Math.round(LAYOUT.cx * scale - mask.width / 2);
  const top = Math.round((LAYOUT.wordmarkCy + offsetY) * scale - mask.height / 2);
  for (let y = 0; y < mask.height; y++) {
    const ty = top + y;
    if (ty < 0 || ty >= height) continue;
    for (let x = 0; x < mask.width; x++) {
      const tx = left + x;
      if (tx < 0 || tx >= width) continue;
      const coverage = mask.coverage[y * mask.width + x]!;
      if (coverage) blend(pixels, (ty * width + tx) * 4, color, (alpha * coverage) / 255);
    }
  }
}

/** Dessine une image du splash dans `pixels` (BGRA, opaque, `width × height × 4` octets). */
export function drawSplashFrame(scene: SplashScene, target: FrameTarget, pixels: Uint8Array): Uint8Array {
  const { palette, scale } = target;
  const [r, g, b] = palette.background;
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = b;
    pixels[i + 1] = g;
    pixels[i + 2] = r;
    pixels[i + 3] = 255;
  }
  const electron = scene.ring.electron;
  const electronRadius = RING.electron * LAYOUT.scale * scale;
  drawRing(pixels, target, palette.ring, scene.ring.alpha);
  if (!electron.front) {
    drawDisc(
      pixels,
      target,
      electron.x * scale,
      electron.y * scale,
      electronRadius,
      ELECTRON,
      scene.ring.alpha,
    );
  }
  for (const p of scene.particles)
    drawDisc(pixels, target, p.x * scale, p.y * scale, p.r * scale, p.color, p.alpha);
  if (electron.front) {
    drawDisc(
      pixels,
      target,
      electron.x * scale,
      electron.y * scale,
      electronRadius,
      ELECTRON,
      scene.ring.alpha,
    );
  }
  drawWordmark(pixels, target, palette.text, scene.wordmark.alpha, scene.wordmark.offsetY);
  return pixels;
}

/** Couverture du nom à partir d'une image BGRA de texte blanc sur fond transparent. */
export function wordmarkMask(bgra: Uint8Array, width: number, height: number): WordmarkMask {
  const coverage = new Uint8Array(width * height);
  for (let i = 0; i < coverage.length; i++) coverage[i] = bgra[i * 4 + 3]!;
  return { width, height, coverage };
}

/**
 * Délai avant d'afficher la fenêtre principale, une fois l'interface prête : le splash reste au moins
 * SPLASH_MIN_MS (sauf animations réduites, où il n'y a rien à laisser finir).
 */
export function revealDelay(elapsedMs: number, reduced: boolean): number {
  return reduced ? 0 : Math.max(0, SPLASH_MIN_MS - elapsedMs);
}
