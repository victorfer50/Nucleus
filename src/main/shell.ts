// Intégration à Windows réglable depuis Réglages : démarrage avec Windows, zone de notification,
// raccourci global, zoom, thème de la fenêtre et notifications de fin de réponse.
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  globalShortcut,
  nativeImage,
  nativeTheme,
} from 'electron';
import type { AppearanceSettings, GeneralSettings, ThemePreference } from '../shared/types';
import { UserError } from './errors';
import type { SettingsStore } from './settings';
import { applyWindowTheme, resolveTheme } from './window';

export interface Shell {
  /** Rattache la fenêtre principale (fermeture vers la zone de notification, zoom). */
  attach(win: BrowserWindow): void;
  /** Applique un réglage ; lève une UserError s'il ne peut pas l'être (raccourci déjà pris…). */
  applyGeneral(general: GeneralSettings): void;
  applyAppearance(appearance: AppearanceSettings): void;
  applyTheme(preference: ThemePreference): void;
  showWindow(): void;
  /** Notification Windows, seulement si Nucléus n'est pas au premier plan. Le clic ouvre Nucléus. */
  notify(title: string, body: string, onClick: () => void): void;
  openAtLogin(): boolean;
  setOpenAtLogin(enabled: boolean): void;
}

export function createShell(options: { settings: SettingsStore; trayIconPath?: string }): Shell {
  const { settings } = options;
  let win: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let shortcut: string | null = null;
  let quitting = false;
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());

  const alive = () => (win && !win.isDestroyed() ? win : null);

  const showWindow = () => {
    const w = alive();
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  };

  const setTray = (enabled: boolean) => {
    if (!enabled) {
      tray?.destroy();
      tray = null;
      return;
    }
    if (tray) return;
    const icon = options.trayIconPath
      ? nativeImage.createFromPath(options.trayIconPath)
      : nativeImage.createEmpty();
    tray = new Tray(icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 }));
    tray.setToolTip('Nucléus');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Ouvrir Nucléus', click: showWindow },
        { type: 'separator' },
        { label: 'Quitter Nucléus', click: () => app.quit() },
      ]),
    );
    tray.on('click', showWindow);
  };

  const setShortcut = (accelerator: string | null) => {
    if (accelerator === shortcut) return;
    if (accelerator && !globalShortcut.register(accelerator, showWindow)) {
      throw new UserError(`Le raccourci ${accelerator} est déjà utilisé par une autre application.`);
    }
    if (shortcut) globalShortcut.unregister(shortcut);
    shortcut = accelerator;
  };

  const applyZoom = (zoom: number) => alive()?.webContents.setZoomFactor(zoom);

  const shell: Shell = {
    attach(w) {
      win = w;
      w.on('close', (event) => {
        // Fermer réduit dans la zone de notification ; « Quitter » (menu de l'icône) ferme vraiment.
        if (!quitting && settings.get('general').closeToTray) {
          event.preventDefault();
          w.hide();
        }
      });
      w.webContents.on('did-finish-load', () => applyZoom(settings.get('appearance').zoom));
      // Thème « suivre Windows » : le cadre natif suit les changements du système.
      nativeTheme.on('updated', () => {
        if (settings.get('theme') === 'system') shell.applyTheme('system');
      });
      const general = settings.get('general');
      setTray(general.closeToTray);
      try {
        setShortcut(general.globalShortcut);
      } catch (error) {
        console.warn('Raccourci global indisponible', error);
      }
    },
    applyGeneral(general) {
      setShortcut(general.globalShortcut);
      setTray(general.closeToTray);
    },
    applyAppearance(appearance) {
      applyZoom(appearance.zoom);
    },
    applyTheme(preference) {
      const w = alive();
      if (w) applyWindowTheme(w, resolveTheme(preference));
    },
    showWindow,
    notify(title, body, onClick) {
      const w = alive();
      if (!w || (w.isVisible() && w.isFocused()) || !Notification.isSupported()) return;
      const notification = new Notification({ title, body, silent: true });
      notification.on('click', () => {
        showWindow();
        onClick();
      });
      notification.show();
    },
    openAtLogin: () => app.getLoginItemSettings().openAtLogin,
    setOpenAtLogin(enabled) {
      if (!app.isPackaged) {
        throw new UserError('Disponible uniquement dans l’application installée.');
      }
      app.setLoginItemSettings({ openAtLogin: enabled });
    },
  };
  return shell;
}
