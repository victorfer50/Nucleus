import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  APP_ORIGIN,
  isSafeExternalUrl,
  isTrustedSenderUrl,
  originOf,
  rendererOrigin,
  resolveInside,
} from '../../src/main/policy';

describe('origine de l’interface', () => {
  it('utilise app://nucleus en production et le serveur Vite en développement', () => {
    expect(rendererOrigin(undefined)).toBe('app://nucleus');
    expect(rendererOrigin('http://localhost:5173/')).toBe('http://localhost:5173');
  });

  it('calcule l’origine du schéma personnalisé', () => {
    expect(originOf('app://nucleus/index.html')).toBe('app://nucleus');
    expect(originOf('pas une url')).toBeNull();
  });
});

describe('émetteurs IPC', () => {
  it('accepte uniquement l’interface de Nucléus', () => {
    expect(isTrustedSenderUrl('app://nucleus/index.html', APP_ORIGIN)).toBe(true);
    expect(isTrustedSenderUrl('app://autre/index.html', APP_ORIGIN)).toBe(false);
    expect(isTrustedSenderUrl('https://exemple.com/', APP_ORIGIN)).toBe(false);
    expect(isTrustedSenderUrl('file:///C:/index.html', APP_ORIGIN)).toBe(false);
    expect(isTrustedSenderUrl(undefined, APP_ORIGIN)).toBe(false);
  });
});

describe('liens externes', () => {
  it('n’ouvre que les liens https', () => {
    expect(isSafeExternalUrl('https://exemple.com')).toBe(true);
    expect(isSafeExternalUrl('http://exemple.com')).toBe(false);
    expect(isSafeExternalUrl('file:///C:/Windows/system32/calc.exe')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('fichiers servis par app://', () => {
  const root = join('C:', 'app', 'out', 'renderer');

  it('sert index.html à la racine et les fichiers du dossier', () => {
    expect(resolveInside(root, '/')).toBe(join(root, 'index.html'));
    expect(resolveInside(root, '/assets/index.js')).toBe(join(root, 'assets', 'index.js'));
  });

  it('refuse toute sortie du dossier de l’interface', () => {
    expect(resolveInside(root, '/../main/index.js')).toBeNull();
    expect(resolveInside(root, '/%2e%2e/%2e%2e/secret.txt')).toBeNull();
    expect(resolveInside(root, '/assets/..%5C..%5Cmain%5Cindex.js')).toBeNull();
    expect(resolveInside(root, '/%E0%A4%A')).toBeNull();
  });
});
