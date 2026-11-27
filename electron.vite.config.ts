import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

// Entrées par défaut d'electron-vite :
//   src/main/index.ts → out/main · src/preload/index.ts → out/preload · src/renderer/index.html → out/renderer
// Les dépendances de "dependencies" (better-sqlite3, zod) restent externes au bundle du processus principal.
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    build: {
      // Aucun fichier intégré en data: URL : la CSP de production n'autorise que les ressources de l'application.
      assetsInlineLimit: 0,
    },
  },
});
