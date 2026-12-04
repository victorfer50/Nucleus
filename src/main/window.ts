import { BrowserWindow, nativeTheme, screen, type Rectangle } from 'electron';
import { join } from 'node:path';
import type { Theme, ThemePreference } from '../shared/types';
import { APP_ORIGIN } from './policy';
import type { SettingsStore, WindowState } from './settings';

export const TITLE_BAR_HEIGHT = 44;

/** Couleurs du cadre natif, alignées sur les jetons de thème de l'interface. */
const CHROME: Record<Theme, { background: string; overlay: string; symbols: string }> = {
  dark: { background: '#0F0E1C', overlay: '#15142A', symbols: '#B6B4D8' },
  light: { background: '#F3F2F8', overlay: '#FFFFFF', symbols: '#46436B' },
};

const DEFAULT_SIZE = { width: 1440, height: 900 };

/** Thème effectif : celui de Windows quand l'utilisateur a choisi « suivre Windows ». */
export function resolveTheme(preference: ThemePreference): Theme {
  if (preference !== 'system') return preference;
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

/** Réutilise la position enregistrée seulement si elle est encore visible sur un écran. */
function initialBounds(saved: WindowState | undefined): Partial<Rectangle> {
  const work = screen.getPrimaryDisplay().workAreaSize;
  const fallback = {
    width: Math.min(DEFAULT_SIZE.width, work.width),
    height: Math.min(DEFAULT_SIZE.height, work.height),
  };
  if (!saved) return fallback;
  const display = screen.getDisplayMatching(saved);
  const area = display.workArea;
  const visible =
    saved.x < area.x + area.width - 100 &&
    saved.x + saved.width > area.x + 100 &&
    saved.y >= area.y - 10 &&
    saved.y < area.y + area.height - 50;
  return visible ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : fallback;
}

export interface MainWindowOptions {
  settings: SettingsStore;
  devServerUrl?: string;
  iconPath?: string;
  /**
   * La fenêtre reste cachée jusqu'à `revealMainWindow` (splashscreen : affichée une fois l'interface
   * chargée). Sinon, elle s'affiche à sa première image.
   */
  deferShow?: boolean;
}

/** Affiche la fenêtre principale, agrandie si elle l'était à la dernière fermeture. */
export function revealMainWindow(win: BrowserWindow, maximized: boolean): void {
  if (win.isDestroyed() || win.isVisible()) return;
  // maximize() affiche aussi la fenêtre : appelé seulement ici pour qu'elle ne paraisse pas trop tôt.
  if (maximized) win.maximize();
  win.show();
  win.focus();
}

export function createMainWindow({
  settings,
  devServerUrl,
  iconPath,
  deferShow,
}: MainWindowOptions): BrowserWindow {
  const theme = resolveTheme(settings.get('theme'));
  const saved = settings.getWindowState();
  const chrome = CHROME[theme];

  const win = new BrowserWindow({
    ...initialBounds(saved),
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Nucléus',
    icon: iconPath,
    backgroundColor: chrome.background,
    titleBarStyle: 'hidden',
    titleBarOverlay:
      process.platform === 'darwin'
        ? undefined
        : { color: chrome.overlay, symbolColor: chrome.symbols, height: TITLE_BAR_HEIGHT },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      additionalArguments: [`--nucleus-theme=${theme}`],
    },
  });

  if (!deferShow) {
    if (saved?.maximized) win.maximize();
    win.once('ready-to-show', () => win.show());
  }

  win.on('close', () => {
    const bounds = win.getNormalBounds();
    settings.setWindowState({ ...bounds, maximized: win.isMaximized() });
  });

  if (devServerUrl) {
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    });
    void win.loadURL(devServerUrl);
  } else {
    void win.loadURL(`${APP_ORIGIN}/index.html`);
  }
  return win;
}

/** Met à jour le fond et les boutons natifs de la fenêtre après un changement de thème. */
export function applyWindowTheme(win: BrowserWindow, theme: Theme): void {
  const chrome = CHROME[theme];
  win.setBackgroundColor(chrome.background);
  if (process.platform !== 'darwin') {
    win.setTitleBarOverlay({ color: chrome.overlay, symbolColor: chrome.symbols, height: TITLE_BAR_HEIGHT });
  }
}
