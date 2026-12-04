// Fenêtre du splashscreen : petite fenêtre native, affichée avant que l'interface ne démarre.
// Elle n'a pas de page web : une ImageView montre les images calculées par frames.ts. Elle n'attend donc
// pas le processus de l'interface (souvent plus d'une seconde à lancer), seulement le processus GPU qui
// dessine les fenêtres.
import { app, BaseWindow, ImageView, nativeImage, screen, type Rectangle } from 'electron';
import type { Theme } from '../../shared/types';
import {
  SPLASH_FADE_MS,
  SPLASH_FADE_REDUCED_MS,
  SPLASH_PALETTES,
  SPLASH_SIZE,
  drawSplashFrame,
  hex,
  revealDelay,
  splashScene,
  wordmarkMask,
  type FrameTarget,
} from './frames';
import { WORDMARK } from './wordmark';

const FRAME_MS = 16;
/** Temps laissé au splash, encore transparent, pour peindre sa première image. */
const FIRST_PAINT_MS = 80;
/** L'animation commence un peu après son début : les particules sont déjà en route à la première image. */
const INTRO_HEAD_START_MS = 120;

/** Le processus GPU de Chromium, qui dessine toutes les fenêtres, est-il lancé ? */
const gpuRunning = () => app.getAppMetrics().some((metric) => metric.type === 'GPU');

export interface Splash {
  /** Moment où le splash est devenu visible, en ms depuis le lancement ; null s'il ne l'est pas (encore). */
  readonly shownAt: number | null;
  /**
   * L'interface est prête : `show` affiche la fenêtre principale (après la durée minimale du splash),
   * puis le splash s'efface en fondu et se ferme.
   */
  reveal(show: () => void): void;
  /** Ferme le splash tout de suite. */
  close(): void;
}

export interface SplashOptions {
  theme: Theme;
  /** Animations réduites (Réglages › Apparence ou Windows) : emblème immobile. */
  reduced: boolean;
  /** Position prévue de la fenêtre principale : le splash s'ouvre au centre de cet écran. */
  near?: Rectangle;
}

/** Ouvre le splash ; null si la fenêtre native ne peut pas être créée (Nucléus s'ouvre alors sans). */
export function openSplash({ theme, reduced, near }: SplashOptions): Splash | null {
  try {
    return createSplash(theme, reduced, near);
  } catch (error) {
    console.warn('Splashscreen indisponible', error);
    return null;
  }
}

function createSplash(theme: Theme, reduced: boolean, near: Rectangle | undefined): Splash {
  const display = near ? screen.getDisplayMatching(near) : screen.getPrimaryDisplay();
  const area = display.workArea;
  const scale = display.scaleFactor;
  const palette = SPLASH_PALETTES[theme];
  const background = hex(palette.background);

  const win = new BaseWindow({
    x: Math.round(area.x + (area.width - SPLASH_SIZE.width) / 2),
    y: Math.round(area.y + (area.height - SPLASH_SIZE.height) / 2),
    width: SPLASH_SIZE.width,
    height: SPLASH_SIZE.height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    show: false,
    title: 'Nucléus',
    backgroundColor: background,
  });

  const target: FrameTarget = {
    width: Math.round(SPLASH_SIZE.width * scale),
    height: Math.round(SPLASH_SIZE.height * scale),
    scale,
    palette,
    wordmark: loadWordmark(scale),
  };
  const pixels = Buffer.alloc(target.width * target.height * 4);
  const view = new ImageView();
  view.setBackgroundColor(background);
  const paint = (elapsed: number) => {
    drawSplashFrame(splashScene(elapsed, reduced), target, pixels);
    view.setImage(
      nativeImage.createFromBitmap(pixels, {
        width: target.width,
        height: target.height,
        scaleFactor: scale,
      }),
    );
  };

  paint(0);
  win.setContentView(view);

  /** Moment où le splash est devenu visible (Date.now()) ; 0 tant qu'il ne l'est pas. */
  let started = 0;
  let shownAt: number | null = null;
  let timer: NodeJS.Timeout | null = null;
  let fading: NodeJS.Timeout | null = null;
  let waiting: NodeJS.Timeout | null = null;
  let appearing: NodeJS.Timeout | null = null;
  let polling: NodeJS.Timeout | null = null;

  // Une fenêtre ne se dessine qu'une fois le processus GPU de Chromium lancé, ce qui prend plus d'une
  // seconde sur certains postes : affichée avant, elle resterait blanche. Le splash attend donc ce
  // processus, s'affiche d'abord transparent le temps de peindre sa première image, puis apparaît ; son
  // animation part de ce moment-là.
  const appear = () => {
    appearing = null;
    if (win.isDestroyed()) return;
    started = Date.now() - INTRO_HEAD_START_MS;
    shownAt = Math.round(process.uptime() * 1000);
    paint(INTRO_HEAD_START_MS);
    win.setOpacity(1);
    if (!reduced) timer = setInterval(() => paint(Date.now() - started), FRAME_MS);
  };
  const onGpuReady = () => {
    stopWatching();
    if (win.isDestroyed() || appearing || started) return;
    win.setOpacity(0);
    win.show();
    appearing = setTimeout(appear, FIRST_PAINT_MS);
  };
  const stopWatching = () => {
    app.off('gpu-info-update', onGpuReady);
    if (polling) clearInterval(polling);
    polling = null;
  };
  if (gpuRunning()) {
    onGpuReady();
  } else {
    app.on('gpu-info-update', onGpuReady);
    // Au cas où l'événement ne viendrait pas : le processus GPU apparaît aussi dans les métriques.
    polling = setInterval(() => {
      if (gpuRunning()) onGpuReady();
    }, 50);
  }

  const close = () => {
    stopWatching();
    for (const handle of [timer, fading, waiting, appearing]) if (handle) clearTimeout(handle);
    timer = fading = waiting = appearing = null;
    if (!win.isDestroyed()) win.destroy();
  };

  return {
    get shownAt() {
      return shownAt;
    },
    reveal(show) {
      if (waiting || fading || win.isDestroyed()) return;
      // Interface prête avant que le splash n'ait pu s'afficher : il n'a plus de raison d'être.
      if (!started) {
        close();
        show();
        return;
      }
      waiting = setTimeout(
        () => {
          waiting = null;
          show();
          // Fondu de sortie par l'opacité de la fenêtre, puis fermeture.
          const duration = reduced ? SPLASH_FADE_REDUCED_MS : SPLASH_FADE_MS;
          const from = Date.now();
          fading = setInterval(() => {
            const progress = (Date.now() - from) / duration;
            if (progress >= 1 || win.isDestroyed()) return close();
            win.setOpacity(1 - progress);
          }, FRAME_MS);
        },
        revealDelay(Date.now() - started, reduced),
      );
    },
    close,
  };
}

/** Le nom « Nucléus » à la taille voulue pour cet écran. */
function loadWordmark(scale: number) {
  const width = Math.round(WORDMARK.width * scale);
  const height = Math.round(WORDMARK.height * scale);
  const image = nativeImage.createFromDataURL(WORDMARK.png).resize({ width, height, quality: 'best' });
  if (image.isEmpty()) return null;
  const size = image.getSize();
  return wordmarkMask(image.toBitmap(), size.width, size.height);
}
