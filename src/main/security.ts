import { app, net, protocol, session, shell } from 'electron';
import { pathToFileURL } from 'node:url';
import {
  APP_HOST,
  APP_SCHEME,
  DEV_CSP,
  PROD_CSP,
  isSafeExternalUrl,
  originOf,
  resolveInside,
} from './policy';

/** À appeler avant `app.ready` : déclare app:// comme schéma sécurisé et standard. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Sert l'interface construite (out/renderer) sous app://nucleus/, avec la CSP de production. */
export function registerAppProtocol(rendererDir: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    const file = url.host === APP_HOST ? resolveInside(rendererDir, url.pathname) : null;
    if (!file) return new Response('Introuvable', { status: 404 });

    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', PROD_CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  });
}

/**
 * Règles appliquées à tout contenu web de l'application :
 * pas de nouvelle fenêtre, pas de navigation hors de l'interface, aucune permission accordée.
 */
export function applyContentSecurity(allowedOrigin: string, isDev: boolean): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (originOf(url) !== allowedOrigin) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);

  if (isDev) {
    ses.webRequest.onHeadersReceived((details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [DEV_CSP] } });
    });
  }
}
