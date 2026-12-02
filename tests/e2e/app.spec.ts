import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Lance l'application construite (out/) avec un dossier de données jetable.
async function launch(
  userDataDir: string,
  extraEnv: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const env = Object.fromEntries(
    Object.entries({ ...process.env, NUCLEUS_USER_DATA: userDataDir, ...extraEnv }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== 'ELECTRON_RENDERER_URL',
    ),
  );
  const app = await electron.launch({ args: ['.'], env });
  running.push(app);
  const page = await app.firstWindow();
  await expect(page.getByTestId('app-ready')).toBeVisible();
  return { app, page };
}

/** Particule de l'espace dont le nom commence par `name`. */
function particle(page: Page, name: string) {
  return page.getByTestId('space').locator(`button[aria-label^="${name}"]`).first();
}

let dir: string;
const running: ElectronApplication[] = [];
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nucleus-e2e-'));
});
test.afterEach(async () => {
  // Ferme toujours l'application, même après un échec, avant de supprimer ses données.
  await Promise.all(running.splice(0).map((app) => app.close().catch(() => undefined)));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test.describe('socle desktop', () => {
  test('ouvre la fenêtre avec une base initialisée et une interface isolée', async () => {
    const { app, page } = await launch(dir);

    await expect(page).toHaveTitle('Nucléus');
    expect(page.url()).toBe('app://nucleus/index.html');

    // L'interface n'a accès ni à Node ni à ipcRenderer : seulement à l'API fermée.
    const exposed = await page.evaluate(async () => ({
      require: typeof (window as unknown as { require?: unknown }).require,
      process: typeof (window as unknown as { process?: unknown }).process,
      api: Object.keys(window.nucleus).sort(),
      schema: (await window.nucleus.app.getInfo()).database.schemaVersion,
    }));
    expect(exposed).toEqual({
      require: 'undefined',
      process: 'undefined',
      api: [
        'agents',
        'ai',
        'app',
        'conversations',
        'folders',
        'initialTheme',
        'messages',
        'projects',
        'settings',
        'space',
      ],
      schema: 4,
    });

    // Une valeur invalide est refusée par le processus principal.
    const rejected = await page.evaluate(() =>
      window.nucleus.settings.set('theme', 'rose' as never).then(
        () => false,
        () => true,
      ),
    );
    expect(rejected).toBe(true);

    await app.close();
    expect(existsSync(join(dir, 'nucleus.db'))).toBe(true);
    expect(existsSync(join(dir, 'backups'))).toBe(true);
  });

  test('conserve le thème et la disposition des panneaux après un redémarrage', async () => {
    let { app, page } = await launch(dir);
    const html = page.locator('html');

    await expect(html).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Passer au thème clair' }).click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: 'Afficher ou masquer les conversations' }).click();
    await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeHidden();
    await page.waitForTimeout(600); // enregistrement différé de la disposition
    await app.close();

    ({ app, page } = await launch(dir));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('complementary', { name: 'Conversations' })).toBeHidden();
    await expect(page.getByRole('complementary', { name: 'Informations' })).toBeVisible();
    await app.close();
  });
});

test.describe('espace Nucléus', () => {
  test('charge l’exemple puis navigue dans la hiérarchie', async () => {
    let { app, page } = await launch(dir);
    const inspector = page.getByTestId('inspector');
    const scope = page.getByTestId('conversation-scope');
    const crumbs = page.getByRole('navigation', { name: 'Fil d’Ariane' });

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    for (const name of ['Projet Alpha', 'Projet Beta', 'Projet Gamma', 'Projet Delta']) {
      await expect(particle(page, name)).toBeVisible();
    }

    // Projet → ses agents apparaissent, le panneau et la portée suivent.
    await particle(page, 'Projet Alpha').click();
    for (const name of ['Agent Développement', 'Agent Code Review', 'Agent Architecture']) {
      await expect(particle(page, name)).toBeVisible();
    }
    await expect(inspector.getByRole('heading', { name: 'Projet Alpha' })).toBeVisible();
    await expect(scope).toContainText('Projet Alpha');

    // Agent → ses sous-agents ; sous-agent → troisième niveau.
    await particle(page, 'Agent Développement').click();
    await expect(particle(page, 'Développement Frontend')).toBeVisible();
    await particle(page, 'Développement Frontend').click();
    await expect(particle(page, 'Composants UI')).toBeVisible();
    await expect(inspector).toContainText('Sous-agent · niveau 2');
    await inspector.getByRole('tab', { name: 'Modèle' }).click();
    await expect(inspector).toContainText('Modèle hérité de Agent Développement.');
    await expect(crumbs.getByRole('button')).toHaveText([
      'Nucléus',
      'Projet Alpha',
      'Agent Développement',
      'Développement Frontend',
    ]);

    // Retour au noyau : tout se replie.
    await crumbs.getByRole('button', { name: 'Nucléus' }).click();
    await expect(particle(page, 'Agent Développement')).toHaveCount(0);
    await expect(inspector.getByRole('heading', { name: 'Espace Nucléus' })).toBeVisible();

    // Les données sont bien en base : elles reviennent au redémarrage.
    await app.close();
    ({ app, page } = await launch(dir));
    await expect(particle(page, 'Projet Delta')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Charger l’exemple' })).toHaveCount(0);
    await app.close();
  });

  test('crée, modifie, déplace, archive et supprime projets et agents', async () => {
    let { app, page } = await launch(dir);
    const inspector = page.getByTestId('inspector');
    const dialog = page.getByRole('dialog');
    const space = page.getByTestId('space');

    // Premier projet, depuis l'espace vide.
    await space.getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom').fill('Projet Orion');
    await dialog.getByRole('button', { name: 'Couleur Cyan' }).click();
    await dialog.getByRole('button', { name: 'Icône Fusée' }).click();
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(dialog).toBeHidden();
    await expect(particle(page, 'Projet Orion')).toBeVisible();
    await expect(inspector.getByRole('heading', { name: 'Projet Orion' })).toBeVisible();

    // Un agent, puis un sous-agent qui hérite de sa configuration.
    await inspector.getByRole('button', { name: 'Ajouter un agent' }).click();
    await dialog.getByLabel('Nom').fill('Agent Build');
    await dialog.getByLabel('Type').selectOption('tests');
    await dialog.getByRole('button', { name: 'Créer l’agent' }).click();
    await expect(particle(page, 'Agent Build')).toBeVisible();
    await expect(inspector.getByRole('heading', { name: 'Agent Build' })).toBeVisible();

    await inspector.getByRole('button', { name: 'Sous-agent', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Nouveau sous-agent' })).toBeVisible();
    await dialog.getByLabel('Nom').fill('Lint');
    await dialog.getByRole('button', { name: 'Créer le sous-agent' }).click();
    await expect(particle(page, 'Lint')).toBeVisible();
    await expect(inspector).toContainText('Sous-agent · niveau 2');

    // Modifications enregistrées automatiquement et visibles dans l'espace.
    await inspector.getByLabel('Nom').fill('Lint et format');
    await expect(particle(page, 'Lint et format')).toBeVisible();
    await inspector.getByRole('tab', { name: 'Modèle' }).click();
    await expect(inspector.getByLabel('Modèle')).toHaveValue('');
    await expect(inspector).toContainText('Modèle hérité de Agent Build.');
    await inspector.getByLabel('Modèle').selectOption('claude-sonnet-5-5');
    await inspector.getByRole('button', { name: 'max', exact: true }).click();
    await inspector.getByRole('tab', { name: 'Outils' }).click();
    await inspector.getByRole('switch', { name: /Recherche web/ }).check();

    // Déplacement : le sous-agent devient un agent racine du projet.
    await inspector.getByRole('tab', { name: 'Profil' }).click();
    await inspector.getByLabel('Rattaché à').selectOption({ label: 'Projet Orion (agent racine)' });
    await expect(inspector.getByText('Sous-agent · niveau 2')).toHaveCount(0);
    await expect(inspector.getByText('Agent', { exact: true })).toBeVisible();

    // Suppression d'un agent, après confirmation.
    await particle(page, 'Agent Build').click();
    await inspector.getByRole('button', { name: 'Supprimer…' }).click();
    await expect(dialog.getByRole('heading', { name: 'Supprimer l’agent ?' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(particle(page, 'Agent Build')).toHaveCount(0);

    // Tout est en base : on retrouve les modifications au redémarrage.
    await app.close();
    ({ app, page } = await launch(dir));
    await particle(page, 'Projet Orion').click();
    await particle(page, 'Lint et format').click();
    await expect(page.getByTestId('inspector').getByText('Agent', { exact: true })).toBeVisible();
    await page.getByTestId('inspector').getByRole('tab', { name: 'Modèle' }).click();
    await expect(page.getByTestId('inspector').getByLabel('Modèle')).toHaveValue('claude-sonnet-5-5');
    await expect(
      page.getByTestId('inspector').getByRole('button', { name: 'max', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('inspector').getByRole('tab', { name: 'Outils' }).click();
    await expect(page.getByTestId('inspector').getByRole('switch', { name: /Recherche web/ })).toBeChecked();

    // Archivage annulable, restauration, puis suppression définitive avec sauvegarde préalable.
    const inspector2 = page.getByTestId('inspector');
    await particle(page, 'Projet Orion').click();
    await inspector2.getByRole('button', { name: 'Archiver' }).click();
    await expect(particle(page, 'Projet Orion')).toHaveCount(0);
    await page.getByTestId('toast').getByRole('button', { name: 'Annuler' }).click();
    await expect(particle(page, 'Projet Orion')).toBeVisible();
    await inspector2.getByRole('button', { name: 'Archiver' }).click();
    await expect(inspector2.getByTestId('archived-project')).toContainText('Projet Orion');
    await inspector2.getByRole('button', { name: 'Supprimer Projet Orion' }).click();
    await expect(page.getByRole('dialog')).toContainText('supprimés définitivement');
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer le projet' }).click();
    await expect(inspector2.getByTestId('archived-project')).toHaveCount(0);
    await expect(page.getByTestId('space').getByRole('button', { name: 'Nouveau projet' })).toBeVisible();
    await app.close();
    expect(readdirSync(join(dir, 'backups')).some((f) => f.endsWith('-pre-delete.db'))).toBe(true);
  });

  test('reste fluide avec 300 agents', async () => {
    const { app, page } = await launch(dir, { NUCLEUS_SEED: 'stress' });
    const info = await page.evaluate(async () => (await window.nucleus.space.get()).agents.length);
    expect(info).toBe(300);

    // Mesure des images pendant les animations : déploiement d'un projet de 16 agents,
    // puis d'un agent et de ses sous-agents.
    const measure = (label: string) =>
      page.evaluate(async (target) => {
        const button = document.querySelector<HTMLButtonElement>(
          `[data-testid="space"] button[aria-label^="${target}"]`,
        );
        if (!button) throw new Error(`Particule introuvable : ${target}`);
        const stamps: number[] = [];
        const start = performance.now();
        button.click();
        await new Promise<void>((resolve) => {
          const loop = (t: number) => {
            stamps.push(t);
            if (t - start < 1400) requestAnimationFrame(loop);
            else resolve();
          };
          requestAnimationFrame(loop);
        });
        const gaps = stamps.slice(1).map((t, i) => t - stamps[i]!);
        return { average: gaps.reduce((a, b) => a + b, 0) / gaps.length, worst: Math.max(...gaps) };
      }, label);

    // On attend la fin de l'animation d'ouverture (les projets jaillissent du noyau).
    await expect(particle(page, 'Projet 1,')).toBeEnabled();
    await page.waitForTimeout(1200);
    const project = await measure('Projet 1,');
    await expect(particle(page, 'Agent 1.16')).toBeVisible();
    const agent = await measure('Agent 1.1,');
    await expect(particle(page, 'Agent 1.1.5')).toBeVisible();

    test.info().annotations.push({
      type: 'fluidité',
      description: `projet : ${project.average.toFixed(1)} ms/image (pire ${project.worst.toFixed(0)} ms) · agent : ${agent.average.toFixed(1)} ms/image (pire ${agent.worst.toFixed(0)} ms)`,
    });
    // 30 images par seconde au minimum en moyenne, sans gel visible.
    for (const m of [project, agent]) {
      expect(m.average).toBeLessThan(34);
      expect(m.worst).toBeLessThan(250);
    }
    await app.close();
  });
});

test.describe('conversations', () => {
  test('crée, retrouve, organise et conserve les conversations', async () => {
    let { app, page } = await launch(dir);
    const panel = page.getByRole('complementary', { name: 'Conversations' });
    const list = page.getByTestId('conversation-list');
    const items = list.getByTestId('conversation-item');
    const chat = page.getByTestId('chat');
    const search = panel.getByRole('searchbox', { name: 'Rechercher dans les conversations' });
    const itemNamed = (title: string) => items.filter({ hasText: title });
    const menuOf = async (title: string, action: string) => {
      await itemNamed(title)
        .getByRole('button', { name: `Actions pour ${title}` })
        .click();
      await page.getByRole('menuitem', { name: action }).click();
    };

    // Exemple : 2 épinglées, 5 récentes, le reste derrière « Afficher toutes », 1 archivée.
    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await expect(items).toHaveCount(7);
    await expect(list.getByRole('button', { name: 'Afficher toutes les conversations (14)' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Conversations archivées (1)' })).toBeVisible();
    await list.getByRole('button', { name: 'Afficher toutes les conversations (14)' }).click();
    await expect(items).toHaveCount(16);
    await list.getByRole('button', { name: 'Réduire la liste' }).click();

    // La portée suit la sélection : un agent et ses sous-agents.
    await particle(page, 'Projet Alpha').click();
    await particle(page, 'Agent Développement').click();
    await expect(page.getByTestId('conversation-scope')).toContainText('Agent et sous-agents');
    await expect(items).toHaveCount(5);

    // Nouvelle conversation : créée à l'envoi du premier message, qui lui donne son titre.
    await panel.getByRole('button', { name: 'Nouvelle conversation avec Agent Développement' }).click();
    await expect(chat).toContainText('Nouvelle conversation avec Agent Développement');
    const composer = chat.getByRole('textbox', { name: 'Message' });
    await composer.fill('Préparer la migration TypeScript du module de facturation');
    await composer.press('Enter');
    await expect(
      chat.getByRole('heading', { name: 'Préparer la migration TypeScript du module de facturation' }),
    ).toBeVisible();
    await composer.fill('Première ligne');
    await composer.press('Shift+Enter');
    await composer.pressSequentially('seconde ligne');
    await composer.press('Enter');
    await expect(chat.getByTestId('message')).toHaveCount(2);
    await expect(chat.getByTestId('message').last()).toContainText('Première ligne\nseconde ligne');
    await expect(items).toHaveCount(6);
    await chat.getByRole('button', { name: 'Espace Nucléus' }).click();
    await expect(chat).toHaveCount(0);

    // Recherche sans accents dans le contenu, avec Ctrl + K.
    await page.keyboard.press('Control+K');
    await expect(search).toBeFocused();
    await search.fill('preparer facturation');
    await expect(items).toHaveCount(1);
    await expect(list.locator('mark').first()).toBeVisible();
    await search.fill('');

    // Renommer, épingler.
    await menuOf('Préparer la migration', 'Renommer');
    await page
      .getByRole('textbox', { name: 'Nouveau titre de la conversation' })
      .fill('Migration TypeScript');
    await page.keyboard.press('Enter');
    await expect(itemNamed('Migration TypeScript')).toHaveCount(1);
    await menuOf('Migration TypeScript', 'Épingler');
    await expect(itemNamed('Migration TypeScript').getByRole('img', { name: 'Épinglée' })).toBeVisible();

    // Archiver, annuler, archiver, retrouver dans les archives, désarchiver depuis la conversation.
    await menuOf('Migration TypeScript', 'Archiver');
    await expect(itemNamed('Migration TypeScript')).toHaveCount(0);
    await page.getByTestId('toast').getByRole('button', { name: 'Annuler' }).click();
    await expect(itemNamed('Migration TypeScript')).toHaveCount(1);
    await menuOf('Migration TypeScript', 'Archiver');
    await expect(itemNamed('Migration TypeScript')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Conversations archivées (1)' }).click();
    await itemNamed('Migration TypeScript')
      .getByRole('button', { name: /^Migration TypeScript/ })
      .click();
    await expect(chat).toContainText('Cette conversation est archivée.');
    await chat.getByRole('button', { name: 'Désarchiver' }).click();
    await expect(chat.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await panel.getByRole('button', { name: 'Revenir aux conversations actives' }).click();
    await chat.getByRole('button', { name: 'Espace Nucléus' }).click();

    // Supprimer après confirmation.
    await menuOf('Grille de composants responsive', 'Supprimer…');
    await expect(page.getByRole('dialog')).toContainText('ses 2 messages');
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(itemNamed('Grille de composants responsive')).toHaveCount(0);

    // Supprimer un agent conserve ses conversations, rattachées au projet.
    await particle(page, 'Code Review').click();
    await page.getByTestId('inspector').getByRole('button', { name: 'Supprimer…' }).click();
    await expect(page.getByRole('dialog')).toContainText('Sa conversation sera conservée');
    await page.getByRole('dialog').getByRole('button', { name: 'Supprimer', exact: true }).click();
    await expect(page.getByTestId('conversation-scope')).toContainText('Agent Développement');
    await particle(page, 'Projet Alpha').click();
    await expect(itemNamed('Revue de la PR 128')).toContainText('Code Review (supprimé)');

    // Tout est en base : on retrouve la conversation au redémarrage.
    await app.close();
    ({ app, page } = await launch(dir));
    const reopened = page.getByTestId('conversation-list').getByTestId('conversation-item');
    await expect(reopened.filter({ hasText: 'Migration TypeScript' })).toHaveCount(1);
    await reopened
      .filter({ hasText: 'Migration TypeScript' })
      .getByRole('button', { name: /^Migration TypeScript/ })
      .click();
    await expect(page.getByTestId('chat').getByTestId('message')).toHaveCount(2);
    await app.close();
  });

  test('reste fluide avec 10 000 conversations', async () => {
    const { app, page } = await launch(dir, { NUCLEUS_SEED: 'stress' });
    const list = page.getByTestId('conversation-list');
    const items = list.getByTestId('conversation-item');
    const stats = await page.evaluate(() => window.nucleus.conversations.stats({ kind: 'all' }));
    expect(stats.active).toBe(10_000);

    await list.getByRole('button', { name: /^Afficher toutes les conversations/ }).click();
    await expect(items.first()).toBeVisible();

    // Défilement rapide : 500 px par image pendant 120 images, pages chargées au fil de l'eau.
    const scroll = await page.evaluate(async () => {
      const el = document.querySelector<HTMLElement>('[data-testid="conversation-list"]')!;
      const stamps: number[] = [];
      await new Promise<void>((resolve) => {
        let n = 0;
        const loop = (t: number) => {
          stamps.push(t);
          el.scrollTop += 500;
          if (++n < 120) requestAnimationFrame(loop);
          else resolve();
        };
        requestAnimationFrame(loop);
      });
      const gaps = stamps.slice(1).map((t, i) => t - stamps[i]!);
      return {
        average: gaps.reduce((a, b) => a + b, 0) / gaps.length,
        worst: Math.max(...gaps),
        rendered: el.querySelectorAll('[data-testid="conversation-item"]').length,
      };
    });
    // La liste est virtualisée : quelques dizaines d'éléments dans le DOM, pas 10 000.
    expect(scroll.rendered).toBeLessThan(60);
    expect(scroll.average).toBeLessThan(34);
    expect(scroll.worst).toBeLessThan(250);
    // Les pages suivantes se chargent pendant le défilement.
    await expect
      .poll(() => page.evaluate(() => document.querySelector('[data-testid="conversation-list"]')!.scrollTop))
      .toBeGreaterThan(20_000);

    // Recherche plein texte sur 30 000 messages, sans accents.
    const searchMs = await page.evaluate(async () => {
      const t0 = performance.now();
      const result = await window.nucleus.conversations.search('deploiement', { kind: 'all' }, 'active');
      if (result.hits.length === 0) throw new Error('aucun résultat');
      return performance.now() - t0;
    });
    expect(searchMs).toBeLessThan(500);
    const search = page.getByRole('searchbox', { name: 'Rechercher dans les conversations' });
    await search.fill('sujet 4242');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText('Sujet 4242');

    test.info().annotations.push({
      type: 'fluidité',
      description: `défilement : ${scroll.average.toFixed(1)} ms/image (pire ${scroll.worst.toFixed(0)} ms), ${scroll.rendered} éléments dans le DOM · recherche : ${searchMs.toFixed(0)} ms`,
    });
    await app.close();
  });
});

test.describe('dossiers de conversations', () => {
  test('crée des dossiers, y range des conversations par glisser-déposer, replie les volets', async () => {
    let { app, page } = await launch(dir);
    const panel = page.getByRole('complementary', { name: 'Conversations' });
    const list = page.getByTestId('conversation-list');
    const items = list.getByTestId('conversation-item');
    const itemNamed = (title: string) => items.filter({ hasText: title });
    const folderNamed = (name: string) => list.getByTestId('folder').filter({ hasText: name });

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await expect(list.getByRole('button', { name: 'Afficher toutes les conversations (14)' })).toBeVisible();

    // Nouveau dossier, puis un sous-dossier depuis son menu.
    await panel.getByRole('button', { name: 'Nouveau dossier' }).click();
    await list.getByRole('textbox', { name: 'Nom du dossier' }).fill('Clients');
    await list.getByRole('textbox', { name: 'Nom du dossier' }).press('Enter');
    await expect(folderNamed('Clients')).toBeVisible();
    await expect(list.getByText('Glissez-y une conversation.')).toBeVisible();
    await folderNamed('Clients').getByRole('button', { name: 'Actions pour le dossier Clients' }).click();
    await page.getByRole('menuitem', { name: 'Nouveau sous-dossier' }).click();
    await list.getByRole('textbox', { name: 'Nom du sous-dossier' }).fill('Acme');
    await list.getByRole('textbox', { name: 'Nom du sous-dossier' }).press('Enter');
    await expect(folderNamed('Acme')).toBeVisible();

    // Glisser une conversation sur un dossier : elle quitte « Récentes ».
    await itemNamed('Guide d’installation').dragTo(folderNamed('Clients'));
    await expect(page.getByText('Rangée dans « Clients »')).toBeVisible();
    await expect(folderNamed('Clients')).toContainText('1');
    await expect(list.getByRole('button', { name: 'Afficher toutes les conversations (13)' })).toBeVisible();

    // Au clavier : « Déplacer vers… » depuis le menu de la conversation.
    await itemNamed('Plan de tests de bout en bout')
      .getByRole('button', { name: 'Actions pour Plan de tests de bout en bout' })
      .click();
    await page.getByRole('menuitem', { name: 'Déplacer vers…' }).click();
    await page.getByRole('menuitem', { name: 'Acme' }).click();
    await expect(folderNamed('Clients')).toContainText('2');

    // Replier un dossier et « Récentes » : l'état est retenu au redémarrage.
    await folderNamed('Clients')
      .getByRole('button', { name: /^Clients/ })
      .click();
    await expect(itemNamed('Guide d’installation')).toBeHidden();
    await expect(folderNamed('Acme')).toBeHidden();
    await list.getByTestId('section-recent').click();
    await expect(list.getByRole('button', { name: /^Afficher toutes les conversations/ })).toBeHidden();
    await page.waitForTimeout(300);
    await app.close();
    ({ app, page } = await launch(dir));
    const list2 = page.getByTestId('conversation-list');
    await expect(list2.getByTestId('folder').filter({ hasText: 'Clients' })).toBeVisible();
    await expect(list2.getByTestId('folder').filter({ hasText: 'Acme' })).toBeHidden();
    await expect(list2.getByTestId('section-recent')).toHaveAttribute('aria-expanded', 'false');
    await list2.getByTestId('section-recent').click();
    await list2
      .getByTestId('folder')
      .filter({ hasText: 'Clients' })
      .getByRole('button', { name: /^Clients/ })
      .click();

    // Glisser une conversation sur « Récentes » la sort de son dossier.
    await list2
      .getByTestId('conversation-item')
      .filter({ hasText: 'Guide d’installation' })
      .dragTo(list2.getByTestId('section-recent'));
    await expect(page.getByText('Retirée du dossier')).toBeVisible();
    await expect(list2.getByTestId('folder').filter({ hasText: 'Clients' })).toContainText('1');

    // Supprimer le dossier : ses sous-dossiers disparaissent, pas ses conversations.
    await list2
      .getByTestId('folder')
      .filter({ hasText: 'Clients' })
      .getByRole('button', { name: 'Actions pour le dossier Clients' })
      .click();
    await page.getByRole('menuitem', { name: 'Supprimer…' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('« Clients » et son sous-dossier seront supprimés.');
    await expect(dialog).toContainText('La conversation rangée dedans n’est pas supprimée');
    await dialog.getByRole('button', { name: 'Supprimer' }).click();
    await expect(list2.getByTestId('folder')).toHaveCount(0);
    await expect(list2.getByRole('button', { name: 'Afficher toutes les conversations (14)' })).toBeVisible();
    await app.close();
  });
});

test.describe('intégration IA', () => {
  // Fournisseur simulé : aucune requête réseau, aucune clé nécessaire.
  const FAKE_AI = { NUCLEUS_AI_PROVIDER: 'fake' };

  test('répond en continu, s’arrête à la demande, gère les erreurs et conserve tout', async () => {
    let { app, page } = await launch(dir, FAKE_AI);
    let chat = page.getByTestId('chat');
    const messages = () => chat.getByTestId('message');

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await particle(page, 'Projet Alpha').click();
    await particle(page, 'Agent Documentation').click();
    await page.getByRole('button', { name: 'Nouvelle conversation avec Agent Documentation' }).click();
    const composer = chat.getByRole('textbox', { name: 'Message' });

    // Réponse en continu, avec le modèle de l'agent et son raisonnement.
    await composer.fill('Rédige un plan de documentation');
    await composer.press('Enter');
    await expect(messages().nth(1)).toHaveAttribute('data-status', 'complete');
    await expect(messages().nth(1)).toContainText('Réponse simulée de claude-sonnet-5-5');
    await expect(messages().nth(1)).toContainText('Historique reçu : 1 message.');
    await messages().nth(1).getByTestId('reasoning').locator('summary').click();
    await expect(messages().nth(1).getByTestId('reasoning')).toContainText('Je relis la demande');

    // Le tour suivant envoie tout l'historique.
    await composer.fill('Et la suite ?');
    await composer.press('Enter');
    await expect(messages().nth(3)).toContainText('Historique reçu : 3 messages.');

    // Arrêter une réponse longue : le texte reçu est conservé.
    await composer.fill('[lent] Développe en détail');
    await composer.press('Enter');
    await expect(messages().nth(5)).toContainText('Réponse simulée');
    await chat.getByRole('button', { name: 'Arrêter la réponse' }).click();
    await expect(messages().nth(5)).toHaveAttribute('data-status', 'error');
    await expect(messages().nth(5)).toContainText('Réponse arrêtée.');
    await expect(messages().nth(5)).toContainText('Réponse simulée');

    // Erreur du fournisseur : message lisible et « Réessayer », sans accumuler les échecs.
    await composer.fill('[erreur] Encore');
    await composer.press('Enter');
    await expect(messages().nth(7)).toContainText('Limite de requêtes atteinte');
    await messages().nth(7).getByRole('button', { name: 'Réessayer' }).click();
    await expect(messages().nth(7)).toHaveAttribute('data-status', 'error');
    await expect(messages()).toHaveCount(8);

    // Tout est en base : on retrouve la conversation et ses réponses au redémarrage.
    await app.close();
    ({ app, page } = await launch(dir, FAKE_AI));
    chat = page.getByTestId('chat');
    await page
      .getByTestId('conversation-list')
      .getByRole('button', { name: /^Rédige un plan de documentation/ })
      .click();
    await expect(messages()).toHaveCount(8);
    await expect(messages().nth(1)).toContainText('Réponse simulée de claude-sonnet-5-5');
    await app.close();
  });

  test('copier, recommencer et modifier un message, avec navigation entre les versions', async () => {
    let { app, page } = await launch(dir, FAKE_AI);
    let chat = page.getByTestId('chat');
    const messages = () => chat.getByTestId('message');
    const version = (i: number) => messages().nth(i).getByTestId('version');

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await particle(page, 'Projet Alpha').click();
    await particle(page, 'Agent Documentation').click();
    await page.getByRole('button', { name: 'Nouvelle conversation avec Agent Documentation' }).click();
    await chat.getByRole('textbox', { name: 'Message' }).fill('Rédige un plan');
    await chat.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(messages().nth(1)).toHaveAttribute('data-status', 'complete');

    // Copier la réponse : le texte arrive dans le presse-papiers du système.
    await messages().nth(1).getByRole('button', { name: 'Copier la réponse' }).click();
    await expect(messages().nth(1).getByRole('button', { name: 'Copié' })).toBeVisible();
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toContain('Réponse simulée');

    // Recommencer : nouvelle version de la réponse, l'ancienne reste consultable.
    await messages().nth(1).getByRole('button', { name: 'Recommencer la réponse' }).click();
    await expect(version(1)).toHaveText('2/2');
    await expect(messages().nth(1)).toHaveAttribute('data-status', 'complete');
    await messages().nth(1).getByRole('button', { name: 'Version précédente' }).click();
    await expect(version(1)).toHaveText('1/2');
    await expect(messages().nth(1)).toContainText('Réponse simulée');

    // Modifier mon message : Échap annule, Entrée crée une version et relance la réponse.
    await messages().nth(0).getByRole('button', { name: 'Modifier le message' }).click();
    const editor = chat.getByRole('textbox', { name: 'Message modifié' });
    await expect(editor).toHaveValue('Rédige un plan');
    await editor.press('Escape');
    await expect(editor).toBeHidden();
    await messages().nth(0).getByRole('button', { name: 'Modifier le message' }).click();
    await editor.fill('Rédige un plan détaillé');
    await editor.press('Enter');
    await expect(version(0)).toHaveText('2/2');
    await expect(messages().nth(0)).toContainText('Rédige un plan détaillé');
    await expect(messages()).toHaveCount(2);
    await expect(messages().nth(1)).toHaveAttribute('data-status', 'complete');
    await expect(messages().nth(1)).toContainText('Historique reçu : 1 message.');
    // La réponse de la nouvelle version n'a pas d'autre version.
    await expect(version(1)).toHaveCount(0);

    // Revenir à la première version du message : son ancienne suite réapparaît.
    await messages().nth(0).getByRole('button', { name: 'Version précédente' }).click();
    await expect(messages().nth(0)).toContainText('Rédige un plan');
    await expect(messages().nth(0)).not.toContainText('détaillé');
    await expect(version(1)).toHaveText('1/2');

    // La version affichée est conservée au redémarrage.
    await app.close();
    ({ app, page } = await launch(dir, FAKE_AI));
    chat = page.getByTestId('chat');
    await page
      .getByTestId('conversation-list')
      .getByRole('button', { name: /^Rédige un plan/ })
      .click();
    await expect(version(0)).toHaveText('1/2');
    await expect(version(1)).toHaveText('1/2');
    await app.close();
  });

  test('Claude Code : moteur choisi dans les réglages, réponses en continu, limite du forfait', async () => {
    // Imitation de Claude Code (aucun quota) ; les variables de la session courante doivent être retirées.
    const FAKE_CC = {
      NUCLEUS_CLAUDE_CODE: process.execPath,
      NUCLEUS_CLAUDE_CODE_SCRIPT: join(__dirname, '../fixtures/fake-claude.cjs'),
      ANTHROPIC_API_KEY: 'sk-ant-ne-doit-pas-passer',
    };
    let { app, page } = await launch(dir, FAKE_CC);
    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await particle(page, 'Projet Alpha').click();
    await particle(page, 'Agent Documentation').click();

    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    let dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Claude Code (forfait)' }).click();
    await expect(dialog.getByTestId('ai-status')).toHaveText('Prêt · forfait team (Exemple SA)');
    await expect(dialog.getByTestId('claude-code-path')).toContainText('version 2.1.999');
    await dialog.getByRole('button', { name: 'Vérifier' }).click();
    await expect(dialog.getByRole('status')).toHaveText(
      'Claude Code est prêt : connecté au forfait team (Exemple SA).',
    );
    await dialog.getByRole('button', { name: 'Fermer' }).click();

    const inspector = page.getByRole('complementary', { name: 'Informations' });
    await inspector.getByRole('tab', { name: 'Modèle' }).click();
    await expect(inspector).toContainText('Non appliquée : Claude Code');

    await page.getByRole('button', { name: 'Nouvelle conversation avec Agent Documentation' }).click();
    const chat = page.getByTestId('chat');
    const messages = () => chat.getByTestId('message');
    const composer = chat.getByRole('textbox', { name: 'Message' });
    await composer.fill('Rédige un plan de documentation');
    await composer.press('Enter');
    await expect(messages().nth(1)).toHaveAttribute('data-status', 'complete');
    await expect(messages().nth(1)).toContainText('Réponse de Claude Code (claude-sonnet-5-5');
    await expect(messages().nth(1)).toContainText('Tours reçus : 1. Environnement propre.');

    // Nucléus renvoie l'historique à chaque tour.
    await composer.fill('Et la suite ?');
    await composer.press('Enter');
    await expect(messages().nth(3)).toContainText('Tours reçus : 3.');

    await composer.fill('[limite] Encore');
    await composer.press('Enter');
    await expect(messages().nth(5)).toContainText(
      'La limite d’utilisation de votre forfait est atteinte (fenêtre de 5 heures)',
    );

    // Le moteur choisi est conservé au redémarrage.
    await app.close();
    ({ app, page } = await launch(dir, FAKE_CC));
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Claude Code (forfait)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(dialog.getByTestId('ai-status')).toHaveText('Prêt · forfait team (Exemple SA)');
    await app.close();
  });

  test('sans clé, invite à la saisir ; la clé chiffrée ne revient jamais à l’interface', async () => {
    const { app, page } = await launch(dir);
    const chat = page.getByTestId('chat');
    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await particle(page, 'Projet Beta').click();
    await page.getByRole('button', { name: 'Nouvelle conversation avec Projet Beta' }).click();
    await chat.getByRole('textbox', { name: 'Message' }).fill('Bonjour');
    await chat.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(chat.getByRole('alert')).toContainText('Ajoutez votre clé API Anthropic dans les réglages');

    await chat.getByRole('button', { name: 'Ouvrir les réglages' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('ai-status')).toHaveText('Aucune clé enregistrée');
    // Clé de test fictive : enregistrée puis supprimée, jamais envoyée au réseau.
    await dialog.getByLabel('Clé API').fill('sk-ant-test-000000000000000000');
    await dialog.getByRole('button', { name: 'Enregistrer la clé' }).click();
    await expect(dialog.getByTestId('ai-status')).toHaveText('Clé enregistrée · …0000');
    await expect(dialog.getByLabel('Remplacer la clé API')).toHaveValue('');
    const exposed = await page.evaluate(() => window.nucleus.ai.status());
    expect(JSON.stringify(exposed)).not.toContain('sk-ant-test');
    await dialog.getByRole('button', { name: 'Supprimer la clé' }).click();
    await expect(dialog.getByTestId('ai-status')).toHaveText('Aucune clé enregistrée');
    await app.close();
  });
});
