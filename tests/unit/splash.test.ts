import { describe, expect, it } from 'vitest';
import {
  EMBLEM,
  SPLASH_MIN_MS,
  SPLASH_PALETTES,
  SPLASH_SIZE,
  drawSplashFrame,
  hex,
  revealDelay,
  splashScene,
  wordmarkMask,
  type FrameTarget,
  type Rgb,
} from '../../src/main/splash/frames';

/** Une respiration complète après le rassemblement : les particules sont exactement à leur place. */
const SETTLED = 700 + 1600;

function target(
  scale = 1,
  theme: 'dark' | 'light' = 'dark',
  wordmark: FrameTarget['wordmark'] = null,
): FrameTarget {
  return {
    width: Math.round(SPLASH_SIZE.width * scale),
    height: Math.round(SPLASH_SIZE.height * scale),
    scale,
    palette: SPLASH_PALETTES[theme],
    wordmark,
  };
}

function render(t: number, reduced: boolean, frame: FrameTarget): Uint8Array {
  return drawSplashFrame(splashScene(t, reduced), frame, new Uint8Array(frame.width * frame.height * 4));
}

/** Couleur [rouge, vert, bleu] du pixel (x, y) d'une image BGRA. */
function pixel(pixels: Uint8Array, frame: FrameTarget, x: number, y: number): Rgb {
  const i = (Math.round(y) * frame.width + Math.round(x)) * 4;
  return [pixels[i + 2]!, pixels[i + 1]!, pixels[i]!];
}

describe('animation du splashscreen', () => {
  it('commence vide : particules, anneau et nom encore invisibles', () => {
    const scene = splashScene(0, false);
    expect(scene.particles.every((p) => p.alpha === 0)).toBe(true);
    expect(scene.ring.alpha).toBe(0);
    expect(scene.wordmark.alpha).toBe(0);
  });

  it('rassemble les particules en l’emblème, puis fait tourner l’électron', () => {
    const scene = splashScene(SETTLED, false);
    const center = scene.particles[EMBLEM.length - 1]!;
    for (const [i, p] of scene.particles.entries()) {
      const model = EMBLEM[i]!;
      expect(p.alpha).toBe(1);
      expect(p.r).toBeCloseTo(model.r * 1.5, 5);
      // Même dessin que l'emblème : positions relatives au noyau à l'échelle 1,5.
      expect(p.x - center.x).toBeCloseTo((model.x - 31.5) * 1.5, 5);
      expect(p.y - center.y).toBeCloseTo((model.y - 31.5) * 1.5, 5);
    }
    expect(scene.ring.alpha).toBe(1);
    expect(scene.wordmark).toEqual({ alpha: 1, offsetY: 0 });

    // L'électron passe derrière puis devant le noyau au fil d'un tour.
    const sides = new Set(
      [0, 400, 800, 1200].map((dt) => splashScene(SETTLED + dt, false).ring.electron.front),
    );
    expect(sides).toEqual(new Set([true, false]));
  });

  it('les particules arrivent de plus loin, avec le nom qui apparaît en cours de route', () => {
    const early = splashScene(150, false);
    const late = splashScene(SETTLED, false);
    const spread = (scene: typeof early) =>
      Math.hypot(
        scene.particles[0]!.x - scene.particles[2]!.x,
        scene.particles[0]!.y - scene.particles[2]!.y,
      );
    expect(spread(early)).toBeGreaterThan(spread(late) * 1.4);
    const middle = splashScene(500, false).wordmark.alpha;
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(1);
  });

  it('reste dans la fenêtre à chaque instant', () => {
    for (let t = 0; t <= 4000; t += 20) {
      const scene = splashScene(t, false);
      for (const p of scene.particles) {
        expect(p.x - p.r).toBeGreaterThan(0);
        expect(p.x + p.r).toBeLessThan(SPLASH_SIZE.width);
        expect(p.y - p.r).toBeGreaterThan(0);
        expect(p.y + p.r).toBeLessThan(SPLASH_SIZE.height);
      }
    }
  });

  it('animations réduites : l’emblème complet et immobile, sans anneau', () => {
    const a = splashScene(0, true);
    const b = splashScene(1234, true);
    expect(a).toEqual(b);
    expect(a.particles.every((p) => p.alpha === 1)).toBe(true);
    expect(a.ring.alpha).toBe(0);
    expect(a.wordmark.alpha).toBe(1);
  });
});

describe('dessin d’une image', () => {
  it('peint le fond du thème et les couleurs de l’emblème', () => {
    for (const theme of ['dark', 'light'] as const) {
      const frame = target(1, theme);
      const pixels = render(SETTLED, false, frame);
      expect(pixel(pixels, frame, 2, 2)).toEqual(SPLASH_PALETTES[theme].background);
      expect(pixel(pixels, frame, frame.width - 3, frame.height - 3)).toEqual(
        SPLASH_PALETTES[theme].background,
      );
      // Centre de la particule violette (non recouverte) et du noyau jaune, posé par-dessus.
      const scene = splashScene(SETTLED, false);
      const violet = scene.particles[0]!;
      expect(pixel(pixels, frame, violet.x - 6, violet.y - 6)).toEqual(EMBLEM[0]!.color);
      const core = scene.particles[EMBLEM.length - 1]!;
      expect(pixel(pixels, frame, core.x, core.y)).toEqual(EMBLEM[EMBLEM.length - 1]!.color);
      // Image opaque.
      for (let i = 3; i < pixels.length; i += 4 * 997) expect(pixels[i]).toBe(255);
    }
  });

  it('respecte le facteur d’échelle de l’écran', () => {
    const frame = target(1.5);
    expect(frame.width).toBe(540);
    const pixels = render(SETTLED, false, frame);
    const violet = splashScene(SETTLED, false).particles[0]!;
    expect(pixel(pixels, frame, (violet.x - 6) * 1.5, (violet.y - 6) * 1.5)).toEqual(EMBLEM[0]!.color);
  });

  it('teinte le nom à la couleur du texte du thème', () => {
    // Masque plein : 20 × 10 pixels entièrement couverts.
    const bgra = new Uint8Array(20 * 10 * 4).fill(255);
    const mask = wordmarkMask(bgra, 20, 10);
    expect(mask.coverage.every((c) => c === 255)).toBe(true);
    const frame = target(1, 'light', mask);
    const pixels = render(SETTLED, false, frame);
    // Le nom est centré horizontalement, sous l'emblème.
    const column = Array.from({ length: frame.height }, (_, y) => pixel(pixels, frame, frame.width / 2, y));
    const tinted = column.findIndex((c) => c.join() === SPLASH_PALETTES.light.text.join());
    expect(tinted).toBeGreaterThan(splashScene(SETTLED, false).particles[2]!.y);
    // Invisible au tout début.
    const start = render(0, false, frame);
    expect(
      Array.from({ length: frame.height }, (_, y) => pixel(start, frame, frame.width / 2, y).join()),
    ).not.toContain(SPLASH_PALETTES.light.text.join());
  });

  it('écrit les couleurs en hexadécimal pour le fond natif de la fenêtre', () => {
    expect(hex(SPLASH_PALETTES.dark.background)).toBe('#0f0e1c');
    expect(hex(SPLASH_PALETTES.light.background)).toBe('#f3f2f8');
  });
});

describe('fin du splashscreen', () => {
  it('reste affiché au moins le temps du rassemblement, sans attente ensuite', () => {
    expect(revealDelay(0, false)).toBe(SPLASH_MIN_MS);
    expect(revealDelay(400, false)).toBe(SPLASH_MIN_MS - 400);
    expect(revealDelay(SPLASH_MIN_MS + 1500, false)).toBe(0);
  });

  it('animations réduites : la fenêtre principale s’affiche dès qu’elle est prête', () => {
    expect(revealDelay(0, true)).toBe(0);
  });
});
