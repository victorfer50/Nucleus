// Nom du dossier d'un projet : proposé à partir du nom du projet, vérifié pour Windows.
// Sans Node ni DOM : utilisé par l'interface (saisie) et par le processus principal (création).
import { foldText } from './text';

/** Longueur maximale d'un nom de dossier saisi. */
export const PROJECT_FOLDER_NAME_MAX = 80;

const FORBIDDEN = /[<>:"/\\|?*]/;
/** Caractères de contrôle (codes 0 à 31), interdits eux aussi. */
const hasControl = (name: string) => [...name].some((c) => c.charCodeAt(0) < 32);
/** Noms réservés par Windows, avec ou sans extension (« con », « nul.txt », « com1 »…). */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/**
 * Nom de dossier pratique pour le développement : minuscules, sans accents, mots séparés par des tirets.
 * « Projet Alpha » donne « projet-alpha ».
 */
export function projectFolderSlug(projectName: string): string {
  const slug = foldText(projectName)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  const name = slug || 'projet';
  return RESERVED.test(name) ? `${name}-projet` : name;
}

/** Ce qui empêche d'utiliser ce nom pour un dossier Windows ; null s'il convient. */
export function projectFolderNameProblem(name: string): string | null {
  if (!name.trim()) return 'Donnez un nom au dossier.';
  if (name !== name.trim()) return 'Le nom du dossier ne peut pas commencer ou finir par une espace.';
  if (name.length > PROJECT_FOLDER_NAME_MAX) return 'Ce nom de dossier est trop long.';
  if (FORBIDDEN.test(name) || hasControl(name))
    return 'Un nom de dossier ne peut pas contenir < > : " / \\ | ? *';
  if (/^\.+$/.test(name)) return 'Ce nom de dossier n’est pas valide.';
  if (name.endsWith('.')) return 'Un nom de dossier ne peut pas finir par un point.';
  if (RESERVED.test(name)) return `« ${name} » est un nom réservé par Windows.`;
  return null;
}
