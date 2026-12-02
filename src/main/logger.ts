// Journal de diagnostic : les avertissements et erreurs du processus principal sont aussi écrits dans
// un fichier (Réglages › Données › « Ouvrir le journal »). Aucune clé ni aucun contenu de conversation
// n'y est écrit : seuls les messages déjà destinés à la console.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'node:util';

const MAX_BYTES = 1024 * 1024;

export function logFilePath(dataDir: string): string {
  return join(dataDir, 'logs', 'nucleus.log');
}

/** Ajoute une ligne horodatée ; au-delà de 1 Mo, le journal précédent est conservé sous nucleus.old.log. */
export function appendLog(file: string, level: string, args: unknown[]): void {
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    try {
      if (statSync(file).size > MAX_BYTES) renameSync(file, file.replace(/\.log$/, '.old.log'));
    } catch {
      // Pas encore de journal.
    }
    appendFileSync(file, `${new Date().toISOString()} ${level.padEnd(5)} ${format(...args)}\n`, 'utf8');
  } catch {
    // Le journal ne doit jamais faire échouer l'application.
  }
}

/** Recopie console.warn et console.error dans le journal, sans changer leur affichage. */
export function installFileLog(dataDir: string): string {
  const file = logFilePath(dataDir);
  for (const level of ['warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      appendLog(file, level.toUpperCase(), args);
      original(...args);
    };
  }
  appendLog(file, 'INFO', ['Démarrage de Nucléus']);
  return file;
}
