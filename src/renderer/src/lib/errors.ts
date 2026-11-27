/**
 * Message lisible d'une erreur, sans le préfixe technique ajouté par Electron
 * (« Error invoking remote method 'canal': Error: … »).
 */
export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
}
