/**
 * Erreur attendue, au message lisible destiné à l'utilisateur (projet introuvable, agent en pause,
 * clé manquante…). Elle est renvoyée à l'interface sans être journalisée comme une panne.
 * Toute autre erreur est un défaut de l'application : elle est journalisée.
 */
export class UserError extends Error {
  override name = 'UserError';
}
