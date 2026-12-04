import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Environnement de l'application construite (out/), avec un dossier de données jetable. Taux de change
 * simulés : les tests ne téléchargent jamais le fichier de la BCE.
 */
function launchEnv(userDataDir: string, extraEnv: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(
    Object.entries({
      ...process.env,
      NUCLEUS_USER_DATA: userDataDir,
      NUCLEUS_EXCHANGE_RATES: 'fake',
      ...extraEnv,
    }).filter(
      (entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== 'ELECTRON_RENDERER_URL',
    ),
  );
}

// Lance l'application construite et attend que son interface soit prête.
async function launch(
  userDataDir: string,
  extraEnv: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ args: ['.'], env: launchEnv(userDataDir, extraEnv) });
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
        'agentTypes',
        'agents',
        'ai',
        'app',
        'conversations',
        'data',
        'folders',
        'gitHosts',
        'initialTheme',
        'integrations',
        'messages',
        'money',
        'projects',
        'settings',
        'sound',
        'space',
        'tickets',
        'usage',
      ],
      schema: 10,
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

  test('montre le splashscreen pendant l’ouverture, puis la fenêtre principale chargée', async () => {
    const app = await electron.launch({ args: ['.'], env: launchEnv(dir) });
    running.push(app);
    // Le splash est une fenêtre native (pas une page) ; la fenêtre principale se prépare cachée derrière.
    const windows = () =>
      app.evaluate(({ BaseWindow, BrowserWindow }) => {
        const splash = BaseWindow.getAllWindows().find((w) => !(w instanceof BrowserWindow));
        return {
          splash:
            splash && !splash.isDestroyed()
              ? { ...splash.getContentBounds(), visible: splash.isVisible() }
              : null,
          mainVisible: BrowserWindow.getAllWindows()[0]?.isVisible() ?? false,
          count: BaseWindow.getAllWindows().length,
        };
      });
    await expect
      .poll(async () => (await windows()).splash?.visible ?? false, { intervals: [20], timeout: 20_000 })
      .toBe(true);
    const during = await windows();
    expect(during.mainVisible).toBe(false);
    expect(during.splash!.width).toBeGreaterThanOrEqual(360);
    expect(during.splash!.height).toBeGreaterThanOrEqual(300);

    // L'interface prête, la fenêtre principale s'affiche et le splash se ferme.
    const page = await app.firstWindow();
    await expect(page.getByTestId('app-ready')).toBeVisible();
    await expect
      .poll(async () => {
        const state = await windows();
        return state.mainVisible && state.splash === null && state.count === 1;
      })
      .toBe(true);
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
    await dialog.getByLabel('Nom', { exact: true }).fill('Projet Orion');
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

test.describe('dossiers des projets', () => {
  test('emplacement choisi, dossier et dépôt Git créés avec le projet, section Dossier de la fiche', async () => {
    const { app, page } = await launch(dir);
    const settings = page.getByTestId('settings');
    const inspector = page.getByTestId('inspector');
    const dialog = page.getByRole('dialog');
    const crumbs = page.getByRole('navigation', { name: 'Fil d’Ariane' });
    // Le sélecteur de dossiers de Windows est remplacé par un chemin fixe.
    const pick = (path: string) =>
      app.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as never;
      }, path);
    const git = await page.evaluate(async () => (await window.nucleus.projects.root()).gitAvailable);

    // Réglages › Général : emplacement par défaut (à côté des données de test), puis un dossier choisi.
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    const rootPath = settings.getByTestId('projects-root');
    await expect(rootPath).toHaveText(join(dir, 'Projets'));
    await expect(settings).toContainText('(par défaut)');
    const chosen = join(dir, 'Mes projets');
    mkdirSync(chosen);
    await pick(chosen);
    await settings.getByRole('button', { name: 'Choisir…' }).click();
    await expect(rootPath).toHaveText(chosen);
    await expect(settings.getByRole('button', { name: 'Revenir à l’emplacement par défaut' })).toBeVisible();
    await settings.getByRole('button', { name: 'Retour' }).click();

    // Nouveau projet : dossier nommé d'après le projet, dépôt Git demandé.
    await page.getByTestId('space').getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom', { exact: true }).fill('Projet Été');
    await expect(dialog.getByLabel('Nom du dossier')).toHaveValue('projet-ete');
    await expect(dialog.getByTestId('folder-preview')).toHaveText(join(chosen, 'projet-ete'));
    const gitSwitch = dialog.getByRole('switch', { name: /Initialiser un dépôt Git/ });
    if (git) await gitSwitch.check();
    else await expect(gitSwitch).toBeDisabled();
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(dialog).toBeHidden();
    const first = join(chosen, 'projet-ete');
    await expect(inspector.getByTestId('project-folder')).toHaveText(first);
    expect(existsSync(first)).toBe(true);
    if (git) {
      await expect(inspector.getByTestId('repository-chip')).toHaveText('Dépôt Git local');
      expect(existsSync(join(first, '.git'))).toBe(true);
    }
    await inspector.getByRole('button', { name: 'Copier le chemin' }).click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(first);

    // Même nom : le dossier suivant est proposé ; un dossier existant ou un nom invalide est refusé.
    await crumbs.getByRole('button', { name: 'Nucléus' }).click();
    await inspector.getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom', { exact: true }).fill('Projet Été');
    await expect(dialog.getByLabel('Nom du dossier')).toHaveValue('projet-ete-2');
    await dialog.getByLabel('Nom du dossier').fill('projet-ete');
    await expect(dialog.getByRole('alert')).toHaveText('Ce dossier existe déjà : choisissez un autre nom.');
    await expect(dialog.getByRole('button', { name: 'Créer le projet' })).toBeDisabled();
    await dialog.getByLabel('Nom du dossier').fill('a:b');
    await expect(dialog.getByRole('alert')).toContainText('ne peut pas contenir');

    // Sans dossier, puis « Créer le dossier » depuis la fiche.
    await dialog.getByRole('switch', { name: /Créer un dossier pour ce projet/ }).uncheck();
    await expect(dialog.getByLabel('Nom du dossier')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(inspector).toContainText('Ce projet n’a pas de dossier sur le disque.');
    await inspector.getByRole('button', { name: 'Créer le dossier' }).click();
    const second = join(chosen, 'projet-ete-2');
    await expect(inspector.getByTestId('project-folder')).toHaveText(second);
    expect(existsSync(second)).toBe(true);

    // Dossier supprimé hors de Nucléus : signalé au retour dans la fenêtre, puis recréé.
    rmSync(second, { recursive: true });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(inspector).toContainText('Dossier introuvable');
    await inspector.getByRole('button', { name: 'Recréer' }).click();
    await expect(inspector.getByRole('button', { name: 'Ouvrir dans l’Explorateur' })).toBeVisible();
    expect(existsSync(second)).toBe(true);

    // « Changer… » relie un dossier existant.
    const other = join(dir, 'Ailleurs');
    mkdirSync(other);
    await pick(other);
    await inspector.getByRole('button', { name: 'Changer…' }).click();
    await expect(inspector.getByTestId('project-folder')).toHaveText(other);

    // Supprimer le projet laisse son dossier sur le disque, et la confirmation le dit.
    await inspector.getByRole('button', { name: 'Supprimer…' }).click();
    await expect(dialog).toContainText(`Son dossier reste sur le disque, intact : ${other}`);
    await dialog.getByRole('button', { name: 'Supprimer le projet' }).click();
    await expect(dialog).toBeHidden();
    expect(existsSync(other)).toBe(true);
    expect(existsSync(second)).toBe(true);

    // L'emplacement par défaut se rétablit.
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await settings.getByRole('button', { name: 'Revenir à l’emplacement par défaut' }).click();
    await expect(rootPath).toHaveText(join(dir, 'Projets'));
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

test.describe('page Réglages', () => {
  test('applique et retient les réglages des différents onglets', async () => {
    let { app, page } = await launch(dir, { NUCLEUS_AI_PROVIDER: 'fake' });
    const settings = page.getByTestId('settings');
    const tab = (name: string) => settings.getByRole('tab', { name });
    const root = () =>
      page.evaluate(() => ({
        brand: document.documentElement.style.getPropertyValue('--brand'),
        motion: document.documentElement.dataset.motion,
        density: document.documentElement.dataset.density,
      }));
    const zoom = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor());

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await expect(settings.getByRole('heading', { name: 'Général' })).toBeVisible();
    await expect(page.getByTestId('space')).toBeHidden();
    for (const name of [
      'Général',
      'Apparence',
      'Conversations',
      'IA et modèles',
      'Types d’agent',
      'Données',
      'Raccourcis clavier',
      'À propos',
    ]) {
      await expect(tab(name)).toBeVisible();
    }

    // Apparence : accent, taille, animations, densité.
    await tab('Apparence').click();
    await settings.getByRole('button', { name: 'Couleur Orange' }).click();
    await settings.getByRole('button', { name: '110 %' }).click();
    await settings.getByRole('switch', { name: /Réduire les animations/ }).check();
    await settings.getByRole('button', { name: 'Compacte' }).click();
    await expect.poll(root).toMatchObject({ motion: 'reduced', density: 'compact' });
    expect((await root()).brand).not.toBe('');
    await expect.poll(zoom).toBeCloseTo(1.1);

    // Conversations : touche d'envoi, nombre de « Récentes », réflexion masquée.
    await tab('Conversations').click();
    await settings.getByRole('button', { name: 'Ctrl + Entrée' }).click();
    await settings.getByLabel('Conversations dans « Récentes »').selectOption('3');
    await settings.getByRole('button', { name: 'Masquée' }).click();

    // IA : instructions communes et modèle des nouveaux agents.
    await tab('IA et modèles').click();
    await settings.getByLabel('Instructions communes à tous les agents').fill('Réponds en français.');
    await settings.getByLabel('Modèle', { exact: true }).selectOption('claude-sonnet-5-5');

    // Données : sauvegarde manuelle ; À propos : schéma de la base.
    await tab('Données').click();
    await settings.getByRole('button', { name: 'Sauvegarder maintenant' }).click();
    await expect(settings.getByTestId('backups')).toContainText('manuelle');
    await tab('À propos').click();
    await expect(settings.getByTestId('about-facts')).toContainText('schéma 10');
    await settings.getByRole('button', { name: 'Retour' }).click();
    await expect(settings).toBeHidden();

    // Effets visibles : 2 épinglées + 3 récentes, envoi par Ctrl + Entrée, pas de réflexion affichée.
    const list = page.getByTestId('conversation-list');
    await expect(list.getByTestId('conversation-item')).toHaveCount(5);
    await particle(page, 'Projet Alpha').click();
    await particle(page, 'Agent Documentation').click();
    await page.getByRole('button', { name: 'Nouvelle conversation avec Agent Documentation' }).click();
    const chat = page.getByTestId('chat');
    await expect(chat).toContainText('Ctrl + Entrée pour envoyer');
    const composer = chat.getByRole('textbox', { name: 'Message' });
    await composer.fill('Bonjour');
    await composer.press('Enter');
    await expect(chat.getByTestId('message')).toHaveCount(0);
    await composer.press('Control+Enter');
    await expect(chat.getByTestId('message').nth(1)).toHaveAttribute('data-status', 'complete');
    await expect(chat.getByTestId('reasoning')).toHaveCount(0);

    // Retenus au redémarrage.
    await page.waitForTimeout(300);
    await app.close();
    ({ app, page } = await launch(dir, { NUCLEUS_AI_PROVIDER: 'fake' }));
    await expect.poll(root).toMatchObject({ motion: 'reduced', density: 'compact' });
    await expect.poll(zoom).toBeCloseTo(1.1);
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await page.getByTestId('settings').getByRole('tab', { name: 'IA et modèles' }).click();
    await expect(
      page.getByTestId('settings').getByLabel('Instructions communes à tous les agents'),
    ).toHaveValue('Réponds en français.');
    await app.close();
  });
});

test.describe('types d’agent', () => {
  test('crée, utilise, modifie et supprime un type, avec ses instructions communes', async () => {
    let { app, page } = await launch(dir);
    const settings = page.getByTestId('settings');
    const inspector = page.getByTestId('inspector');
    const dialog = page.getByRole('dialog');
    const row = (name: string) => settings.getByTestId('agent-type').filter({ hasText: name });
    const openTypes = async () => {
      await page.getByRole('button', { name: 'Réglages', exact: true }).click();
      await page.getByTestId('settings').getByRole('tab', { name: 'Types d’agent' }).click();
      await expect(
        page.getByTestId('settings').getByRole('heading', { name: 'Types d’agent', exact: true }),
      ).toBeVisible();
    };

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await openTypes();
    await expect(settings.getByTestId('agent-type')).toHaveCount(6);
    // Les types de l'exemple sont utilisés : ils ne se suppriment pas.
    await expect(row('Code Review')).toContainText(/\d+ agents?/);
    await expect(settings.getByRole('button', { name: 'Supprimer « Code Review »' })).toBeDisabled();

    // Création d'un type : nom unique, couleur, icône, outils à la création.
    await settings.getByRole('button', { name: 'Nouveau type' }).click();
    const editor = settings.getByRole('form', { name: 'Type d’agent' });
    await editor.getByLabel('Nom').fill('tests');
    await editor.getByRole('button', { name: 'Créer le type' }).click();
    await expect(page.getByTestId('toast')).toContainText('s’appelle déjà « Tests »');
    await editor.getByLabel('Nom').fill('Sécurité');
    await editor.getByRole('button', { name: 'Couleur Magenta' }).click();
    await editor.getByRole('button', { name: 'Icône Bouclier' }).click();
    await editor.getByRole('button', { name: 'Recherche web' }).click();
    await editor.getByRole('button', { name: 'Créer le type' }).click();
    await expect(editor).toBeHidden();
    await expect(settings.getByTestId('agent-type')).toHaveCount(7);
    await expect(row('Sécurité')).toContainText('Aucun agent · Lecture des fichiers, Recherche web');
    await settings.getByRole('button', { name: 'Monter « Sécurité »' }).click();
    await expect(settings.getByTestId('agent-type').nth(5)).toContainText('Sécurité');

    // Instructions communes du type, depuis sa ligne : Réglages › IA s'ouvre sur ce type.
    await row('Sécurité').getByRole('button', { name: 'Ajouter des instructions communes' }).click();
    await settings
      .getByLabel('Instructions communes aux agents « Sécurité »')
      .fill('Cherche les failles OWASP.');
    await expect(settings).toContainText('Types avec des instructions communes : Sécurité.');
    await settings.getByLabel('S’appliquent à').selectOption({ label: 'Tous les agents' });
    await expect(settings.getByLabel('Instructions communes à tous les agents')).toHaveValue('');
    await settings.getByRole('button', { name: 'Retour' }).click();

    // Le type sert à créer un agent : il apparaît dans la liste, l'espace et la légende.
    await particle(page, 'Projet Alpha').click();
    await inspector.getByRole('button', { name: 'Ajouter un agent' }).click();
    await dialog.getByLabel('Nom').fill('Audit');
    await dialog.getByLabel('Type').selectOption({ label: 'Sécurité' });
    await dialog.getByRole('button', { name: 'Créer l’agent' }).click();
    await expect(particle(page, 'Audit')).toBeVisible();
    await expect(page.getByLabel('Légende des types d’agents')).toContainText('Sécurité');
    await inspector.getByRole('tab', { name: 'Outils' }).click();
    await expect(inspector.getByRole('switch', { name: /Recherche web/ })).toBeChecked();
    await expect(inspector.getByRole('switch', { name: /Terminal/ })).not.toBeChecked();
    await inspector.getByRole('tab', { name: 'Instructions' }).click();
    await expect(inspector).toContainText('puis celles du type « Sécurité »');
    await inspector.getByRole('button', { name: 'Les voir dans les réglages' }).click();
    await expect(settings.getByLabel('Instructions communes aux agents « Sécurité »')).toHaveValue(
      'Cherche les failles OWASP.',
    );
    await settings.getByRole('button', { name: 'Retour' }).click();

    // Utilisé : suppression impossible ; renommé : l'agent suit.
    await openTypes();
    await expect(row('Sécurité')).toContainText('1 agent');
    await expect(settings.getByRole('button', { name: 'Supprimer « Sécurité »' })).toBeDisabled();
    await settings.getByRole('button', { name: 'Modifier « Sécurité »' }).click();
    await editor.getByLabel('Nom').fill('Sécurité applicative');
    await editor.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(row('Sécurité applicative')).toBeVisible();
    await settings.getByRole('button', { name: 'Retour' }).click();
    await expect(inspector).toContainText('Sécurité applicative');

    // L'agent change de type : le type n'est plus utilisé et se supprime, après confirmation.
    await inspector.getByRole('tab', { name: 'Profil' }).click();
    await inspector.getByLabel('Type').selectOption({ label: 'Tests' });
    await expect(page.getByLabel('Légende des types d’agents')).not.toContainText('Sécurité');
    await openTypes();
    await expect(row('Sécurité applicative')).toContainText('Aucun agent');
    await settings.getByRole('button', { name: 'Supprimer « Sécurité applicative »' }).click();
    await expect(dialog).toContainText('avec ses instructions communes');
    await dialog.getByRole('button', { name: 'Supprimer le type' }).click();
    await expect(settings.getByTestId('agent-type')).toHaveCount(6);

    // Tout est en base.
    await page.waitForTimeout(300);
    await app.close();
    ({ app, page } = await launch(dir));
    await openTypes();
    await expect(page.getByTestId('settings').getByTestId('agent-type')).toHaveCount(6);
    await expect(page.getByTestId('settings')).not.toContainText('Sécurité');
    await app.close();
  });
});

test.describe('dossiers de conversations', () => {
  test('dossiers propres à chaque projet : création, rangement, glisser-déposer, volets repliés', async () => {
    let { app, page } = await launch(dir);
    const panel = page.getByRole('complementary', { name: 'Conversations' });
    const list = page.getByTestId('conversation-list');
    const items = list.getByTestId('conversation-item');
    const itemNamed = (title: string) => items.filter({ hasText: title });
    const folderNamed = (name: string) => list.getByTestId('folder').filter({ hasText: name });
    // Premier bouton d'un dossier : celui qui l'ouvre ou le replie (son nom commence par le projet dans « Tous les projets »).
    const newFolder = panel.getByRole('button', { name: 'Nouveau dossier' });

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await expect(list.getByRole('button', { name: 'Afficher toutes les conversations (14)' })).toBeVisible();

    // « Tous les projets » : un dossier naît dans un projet, il faut d'abord en choisir un.
    await expect(newFolder).toHaveAttribute('title', 'Sélectionnez un projet pour créer un dossier');
    await newFolder.click();
    await expect(list.getByText('Sélectionnez un projet pour créer un dossier.')).toBeVisible();
    await expect(list.getByRole('textbox', { name: 'Nom du dossier' })).toHaveCount(0);

    // Projet Beta : nouveau dossier, puis un sous-dossier depuis son menu.
    await particle(page, 'Projet Beta').click();
    await expect(page.getByTestId('conversation-scope')).toContainText('Projet Beta');
    await expect(list.getByText('Sélectionnez un projet pour créer un dossier.')).toHaveCount(0);
    await expect(newFolder).toHaveAttribute('title', 'Nouveau dossier dans « Projet Beta »');
    await newFolder.click();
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

    // Au clavier : « Déplacer vers… » depuis le menu de la conversation.
    await itemNamed('Plan de tests de bout en bout')
      .getByRole('button', { name: 'Actions pour Plan de tests de bout en bout' })
      .click();
    await page.getByRole('menuitem', { name: 'Déplacer vers…' }).click();
    await page.getByRole('menuitem', { name: 'Acme' }).click();
    await expect(folderNamed('Clients')).toContainText('2');

    // Projet Alpha : les dossiers de Beta n'y sont plus ; ceux d'Alpha n'accueillent que ses conversations.
    await particle(page, 'Projet Alpha').click();
    await expect(page.getByTestId('conversation-scope')).toContainText('Projet Alpha');
    await expect(list.getByTestId('folder')).toHaveCount(0);
    await newFolder.click();
    await list.getByRole('textbox', { name: 'Nom du dossier' }).fill('Interne');
    await list.getByRole('textbox', { name: 'Nom du dossier' }).press('Enter');
    await expect(folderNamed('Interne')).toBeVisible();
    await expect(list.getByTestId('folder')).toHaveCount(1);
    // Conversation épinglée : rangée, elle reste aussi dans « Épinglées » et ne comptait pas dans « Récentes ».
    await itemNamed('Refonte du middleware d’authentification')
      .getByRole('button', { name: 'Actions pour Refonte du middleware d’authentification' })
      .click();
    await page.getByRole('menuitem', { name: 'Déplacer vers…' }).click();
    const moveMenu = page.getByRole('menu', { name: 'Déplacer la conversation vers' });
    await expect(moveMenu.getByRole('menuitem', { name: 'Interne' })).toBeVisible();
    await expect(moveMenu.getByRole('menuitem', { name: /Clients|Acme/ })).toHaveCount(0);
    await moveMenu.getByRole('menuitem', { name: 'Interne' }).click();
    await expect(folderNamed('Interne')).toContainText('1');

    // « Tous les projets » : tous les dossiers, chacun avec la pastille de son projet.
    await panel.getByRole('button', { name: 'Revenir à tous les projets' }).click();
    await expect(folderNamed('Clients')).toBeVisible();
    await expect(folderNamed('Interne')).toBeVisible();
    await expect(folderNamed('Clients').getByRole('img', { name: 'Projet Beta' })).toBeVisible();
    await expect(folderNamed('Interne').getByRole('img', { name: 'Projet Alpha' })).toBeVisible();
    await expect(list.getByRole('button', { name: 'Afficher toutes les conversations (12)' })).toBeVisible();

    // Une conversation de Beta ne se dépose pas dans un dossier d'Alpha.
    await itemNamed('Guide d’installation').dragTo(folderNamed('Interne'));
    await expect(folderNamed('Interne')).toContainText('1');
    await expect(folderNamed('Clients')).toContainText('2');

    // Replier un dossier et « Récentes » : l'état est retenu au redémarrage.
    await folderNamed('Clients').getByRole('button').first().click();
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
    await list2.getByTestId('folder').filter({ hasText: 'Clients' }).getByRole('button').first().click();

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
    await expect(list2.getByTestId('folder')).toHaveCount(1);
    await expect(list2.getByTestId('folder').filter({ hasText: 'Interne' })).toBeVisible();
    await expect(list2.getByRole('button', { name: 'Afficher toutes les conversations (14)' })).toBeVisible();
    await app.close();
  });
});

test.describe('projet client à plusieurs dépôts', () => {
  test('une bulle par dépôt Azure DevOps du dossier, sans « Initialiser Git »', async () => {
    const { app, page } = await launch(dir);
    const inspector = page.getByTestId('inspector');
    const dialog = page.getByRole('dialog');
    // Dossier client déjà cloné (sans lancer Git) : un dossier .git et sa configuration par dépôt.
    const client = join(dir, 'Client Acme');
    const clone = (relative: string, origin?: string) => {
      const gitDir = join(client, ...relative.split('/'), '.git');
      mkdirSync(gitDir, { recursive: true });
      writeFileSync(
        join(gitDir, 'config'),
        '[core]\n\tbare = false\n' + (origin ? `[remote "origin"]\n\turl = ${origin}\n` : ''),
      );
    };
    clone('front', 'https://acme@dev.azure.com/acme/Client/_git/front');
    clone('back', 'git@ssh.dev.azure.com:v3/acme/Client/back');
    clone('docs/api', 'https://acme@dev.azure.com/acme/Client/_git/api-doc');
    clone('outils');
    clone('front/node_modules/paquet', 'https://github.com/inconnu/paquet.git');
    await app.evaluate(({ dialog, shell }, chosen) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as never;
      const opened: string[] = [];
      (globalThis as { opened?: string[] }).opened = opened;
      shell.openExternal = (async (url: string) => void opened.push(url)) as never;
    }, client);
    const opened = () => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []);

    // Projet sans dossier, puis relié au dossier du client.
    await page.getByTestId('space').getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom', { exact: true }).fill('Client Acme');
    await dialog.getByRole('switch', { name: /Créer un dossier pour ce projet/ }).uncheck();
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(dialog).toBeHidden();
    await inspector.getByRole('button', { name: 'Relier un dossier…' }).click();
    await expect(inspector.getByTestId('project-folder')).toHaveText(client);

    await expect(inspector).toContainText('4 dépôts Git dans ce dossier :');
    const chips = inspector.getByTestId('repository-chip');
    await expect(chips).toContainText([
      'Azure DevOps · back',
      'Azure DevOps · docs/api',
      'Azure DevOps · front',
      'Dépôt local · outils',
    ]);
    await expect(inspector.getByRole('button', { name: 'Initialiser Git' })).toHaveCount(0);

    await chips.filter({ hasText: 'Azure DevOps · back' }).click();
    await expect
      .poll(async () => (await opened()).at(-1))
      .toBe('https://dev.azure.com/acme/Client/_git/back');
    await chips.filter({ hasText: 'docs/api' }).click();
    await expect
      .poll(async () => (await opened()).at(-1))
      .toBe('https://dev.azure.com/acme/Client/_git/api-doc');
    expect(await opened()).toHaveLength(2);
    await app.close();
  });
});

test.describe('intégrations de tickets', () => {
  // Services simulés : aucune requête ne quitte le poste ; les jetons sont fictifs.
  const FAKE = { NUCLEUS_AI_PROVIDER: 'fake', NUCLEUS_INTEGRATIONS: 'fake' };

  test('connexion, source reliée, tickets filtrés et « Discuter de ce ticket »', async () => {
    const { app, page } = await launch(dir, FAKE);
    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await particle(page, 'Projet Beta').click();
    const inspector = page.getByTestId('inspector');
    await inspector.getByRole('tab', { name: 'Tickets' }).click();
    await inspector.getByRole('button', { name: 'Relier une source' }).click();
    // Aucune connexion : le lien mène aux réglages.
    await inspector.getByRole('button', { name: 'Réglages › Intégrations' }).click();
    const settings = page.getByTestId('settings');
    await expect(settings.getByRole('tab', { name: 'Intégrations' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await settings.getByRole('button', { name: 'Nouvelle connexion' }).click();
    await settings.getByRole('button', { name: /^Jira/ }).click();
    const form = settings.getByRole('form', { name: 'Nouvelle connexion Jira' });
    await form.getByLabel('Adresse du site').fill('acme');
    await form.getByLabel('E-mail du compte Atlassian').fill('vous@exemple.fr');
    // Jeton refusé par le service : rien n'est enregistré.
    await form.getByLabel('Jeton d’API').fill('jeton-refuse-0000');
    await form.getByRole('button', { name: 'Tester et enregistrer' }).click();
    await expect(form.getByRole('alert')).toContainText('Jira refuse les identifiants');
    await expect(settings.getByTestId('integration')).toHaveCount(0);

    await form.getByLabel('Jeton d’API').fill('ATATT-jeton-de-test-4321');
    await form.getByRole('button', { name: 'Tester et enregistrer' }).click();
    const row = settings.getByTestId('integration');
    await expect(row).toContainText('Jira · acme');
    await expect(row).toContainText('Connecté en tant que Vous (compte simulé) · jeton …4321');
    await expect(row.getByTestId('integration-status')).toHaveText('Connectée');
    const exposed = await page.evaluate(() => window.nucleus.integrations.list());
    expect(JSON.stringify(exposed)).not.toContain('ATATT');
    await row.getByRole('button', { name: 'Tester' }).click();
    await expect(page.getByText('Jira · acme : connexion réussie.')).toBeVisible();

    // Retour au projet : relier le projet Jira « Nucléus ».
    // Le formulaire resté ouvert propose maintenant la connexion créée.
    await settings.getByRole('button', { name: 'Retour' }).click();
    await inspector.getByRole('combobox', { name: 'Projet' }).selectOption({ label: 'Nucléus (NUC)' });
    await inspector.getByLabel('Filtre JQL supplémentaire (facultatif)').fill('');
    await inspector.getByRole('button', { name: 'Relier', exact: true }).click();
    await expect(inspector.getByTestId('ticket-source')).toContainText('8 tickets');

    const items = inspector.getByTestId('ticket-list').getByRole('listitem');
    // Par défaut, les tickets ouverts ; puis les miens, puis tous, puis une recherche.
    await expect(items).toHaveCount(6);
    await inspector.getByRole('button', { name: 'À moi', exact: true }).click();
    await expect(items).toHaveCount(4);
    await inspector.getByRole('button', { name: 'Tous', exact: true }).click();
    await expect(items).toHaveCount(8);
    await inspector.getByRole('searchbox', { name: 'Chercher un ticket' }).fill('csv');
    await expect(items).toHaveCount(1);
    await items.first().getByRole('button').click();

    const detail = inspector.getByTestId('ticket-detail');
    await expect(
      detail.getByRole('heading', { name: 'Exporter les rapports mensuels en CSV' }),
    ).toBeVisible();
    await expect(detail).toContainText('En tant que responsable');
    await detail.getByRole('button', { name: 'Discuter de ce ticket' }).click();

    // Le premier message est proposé, pas envoyé.
    const chat = page.getByTestId('chat');
    const composer = chat.getByRole('textbox', { name: 'Message' });
    await expect(composer).toHaveValue(/\*\*NUC-102 — Exporter les rapports mensuels en CSV\*\*/);
    await expect(composer).toHaveValue(/- Statut : En cours/);
    await expect(chat.getByTestId('conversation-ticket')).toHaveText('NUC-102');
    await expect(chat.getByTestId('message')).toHaveCount(0);

    await composer.press('Enter');
    await expect(
      chat.getByRole('heading', { name: 'NUC-102 · Exporter les rapports mensuels en CSV' }),
    ).toBeVisible();
    await expect(chat.getByTestId('message').nth(1)).toHaveAttribute('data-status', 'complete');
    await expect(chat.getByTestId('conversation-ticket')).toHaveText('NUC-102');

    // Supprimer la connexion retire la source ; la conversation garde son ticket.
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await settings.getByRole('tab', { name: 'Intégrations' }).click();
    await settings.getByRole('button', { name: 'Supprimer « Jira · acme »' }).click();
    await page.getByRole('button', { name: 'Supprimer la connexion' }).click();
    await expect(settings.getByTestId('integration')).toHaveCount(0);
    await settings.getByRole('button', { name: 'Retour' }).click();
    await expect(chat.getByTestId('conversation-ticket')).toHaveText('NUC-102');
    await chat.getByRole('button', { name: 'Espace Nucléus' }).click();
    await inspector.getByRole('tab', { name: 'Tickets' }).click();
    await expect(inspector.getByTestId('ticket-source')).toHaveCount(0);
    await app.close();
  });
});

test.describe('hébergement du code (GitHub, GitLab)', () => {
  // GitHub et GitLab simulés : aucune requête ne quitte le poste ; les jetons sont fictifs.
  const FAKE = { NUCLEUS_INTEGRATIONS: 'fake' };

  test('comptes reliés, dépôt créé sur GitHub ou GitLab, bulle qui ouvre le dépôt', async () => {
    const { app, page } = await launch(dir, FAKE);
    const git = await page.evaluate(async () => (await window.nucleus.projects.root()).gitAvailable);
    test.skip(!git, 'Git n’est pas installé sur ce poste.');
    // Le navigateur n'est jamais ouvert : les adresses sont relevées.
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      (globalThis as { opened?: string[] }).opened = opened;
      shell.openExternal = (async (url: string) => void opened.push(url)) as never;
    });
    const opened = () => app.evaluate(() => (globalThis as { opened?: string[] }).opened ?? []);
    const settings = page.getByTestId('settings');
    const inspector = page.getByTestId('inspector');
    const dialog = page.getByRole('dialog');
    const crumbs = page.getByRole('navigation', { name: 'Fil d’Ariane' });
    const hostRow = (name: string) =>
      settings.getByTestId('git-host').filter({ has: page.getByText(name, { exact: true }) });

    // Réglages › Intégrations › Hébergement du code : aucun compte relié.
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await settings.getByRole('tab', { name: 'Intégrations' }).click();
    await expect(settings.getByTestId('git-host')).toHaveCount(2);
    await expect(hostRow('GitHub')).toContainText('Non relié');

    // GitHub : page des jetons préremplie, jeton refusé, puis compte relié.
    await hostRow('GitHub').getByRole('button', { name: 'Relier mon compte' }).click();
    const github = settings.getByRole('form', { name: 'Relier un compte GitHub' });
    await github.getByRole('button', { name: 'Ouvrir la page des jetons' }).click();
    await expect
      .poll(opened)
      .toEqual(['https://github.com/settings/tokens/new?scopes=repo&description=Nucl%C3%A9us']);
    await github.getByLabel('Jeton d’accès personnel').fill('ghp_jeton-refuse-0000');
    await github.getByRole('button', { name: 'Vérifier et relier' }).click();
    await expect(github.getByRole('alert')).toContainText('GitHub refuse les identifiants');
    await github.getByLabel('Jeton d’accès personnel').fill('ghp_jeton-de-test-1234');
    await github.getByRole('button', { name: 'Vérifier et relier' }).click();
    await expect(hostRow('GitHub')).toContainText('Connecté en tant que compte-github-simule · jeton …1234');
    await expect(hostRow('GitHub').getByTestId('git-host-status')).toHaveText('Connecté');

    // GitLab : gitlab.com par défaut.
    await hostRow('GitLab').getByRole('button', { name: 'Relier mon compte' }).click();
    const gitlab = settings.getByRole('form', { name: 'Relier un compte GitLab' });
    await expect(gitlab.getByLabel('Serveur GitLab (facultatif)')).toHaveValue('');
    await gitlab.getByLabel('Jeton d’accès personnel').fill('glpat-jeton-de-test-5678');
    await gitlab.getByRole('button', { name: 'Vérifier et relier' }).click();
    await expect(hostRow('GitLab')).toContainText('Connecté en tant que compte-gitlab-simule · jeton …5678');
    const exposed = await page.evaluate(() => window.nucleus.gitHosts.list());
    expect(JSON.stringify(exposed)).not.toMatch(/ghp_|glpat-/);
    await hostRow('GitHub').getByRole('button', { name: 'Tester' }).click();
    await expect(page.getByText('GitHub : compte compte-github-simule vérifié.')).toBeVisible();
    await settings.getByRole('button', { name: 'Retour' }).click();

    // Nouveau projet avec dépôt : GitHub proposé d'abord, nom tiré du dossier, privé.
    await page.getByTestId('space').getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom', { exact: true }).fill('Échecs & Dames');
    await dialog.getByRole('switch', { name: /Initialiser un dépôt Git/ }).check();
    const where = dialog.getByRole('group', { name: 'Où créer le dépôt' });
    await expect(where.getByRole('button', { name: 'GitHub' })).toHaveAttribute('aria-pressed', 'true');
    await expect(where.getByRole('button')).toHaveText(['GitHub', 'GitLab', 'Local']);
    await expect(dialog.getByLabel('Nom du dépôt sur GitHub')).toHaveValue('echecs-dames');
    await expect(
      dialog.getByRole('group', { name: 'Visibilité du dépôt' }).getByRole('button', { name: 'Privé' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(dialog).toBeHidden();
    const chip = inspector.getByTestId('repository-chip');
    await expect(chip).toContainText('GitHub · compte-github-simule/echecs-dames');
    const first = join(dir, 'Projets', 'echecs-dames');
    expect(readFileSync(join(first, '.git', 'config'), 'utf8')).toContain(
      'url = https://compte-github-simule@github.com/compte-github-simule/echecs-dames.git',
    );
    // La bulle ouvre le dépôt dans le navigateur.
    await chip.click();
    await expect
      .poll(async () => (await opened()).at(-1))
      .toBe('https://github.com/compte-github-simule/echecs-dames');

    // « Initialiser Git » depuis la fiche : GitLab, nom déjà pris, puis un autre nom, public.
    await crumbs.getByRole('button', { name: 'Nucléus' }).click();
    await inspector.getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom', { exact: true }).fill('Outil');
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(dialog).toBeHidden();
    await inspector.getByRole('button', { name: 'Initialiser Git' }).click();
    const form = inspector.getByRole('form', { name: 'Initialiser Git' });
    await form
      .getByRole('group', { name: 'Où créer le dépôt' })
      .getByRole('button', { name: 'GitLab' })
      .click();
    await expect(form.getByLabel('Nom du dépôt sur GitLab')).toHaveValue('outil');
    await form.getByLabel('Nom du dépôt sur GitLab').fill('Mon outil');
    await expect(form.getByRole('button', { name: 'Créer sur GitLab' })).toBeDisabled();
    await form.getByLabel('Nom du dépôt sur GitLab').fill('existe-deja');
    await form.getByRole('button', { name: 'Créer sur GitLab' }).click();
    await expect(form.getByRole('alert')).toContainText(
      'un dépôt de ce nom existe déjà sur ce compte, choisissez un autre nom',
    );
    expect(existsSync(join(dir, 'Projets', 'outil', '.git'))).toBe(false);
    await form.getByLabel('Nom du dépôt sur GitLab').fill('outil');
    await form
      .getByRole('group', { name: 'Visibilité du dépôt' })
      .getByRole('button', { name: 'Public' })
      .click();
    await form.getByRole('button', { name: 'Créer sur GitLab' }).click();
    await expect(form).toBeHidden();
    await expect(chip).toContainText('GitLab · compte-gitlab-simule/outil');
    await expect(
      page.getByText('Dépôt compte-gitlab-simule/outil créé sur GitLab et relié au dossier'),
    ).toBeVisible();
    await chip.click();
    await expect
      .poll(async () => (await opened()).at(-1))
      .toBe('https://gitlab.com/compte-gitlab-simule/outil');

    // Dépôt local seulement, puis publié sur GitHub depuis sa bulle.
    await crumbs.getByRole('button', { name: 'Nucléus' }).click();
    await inspector.getByRole('button', { name: 'Nouveau projet' }).click();
    await dialog.getByLabel('Nom', { exact: true }).fill('Brouillon');
    await dialog.getByRole('switch', { name: /Initialiser un dépôt Git/ }).check();
    await dialog
      .getByRole('group', { name: 'Où créer le dépôt' })
      .getByRole('button', { name: 'Local', exact: true })
      .click();
    await expect(dialog.getByLabel('Nom du dépôt sur GitHub')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Créer le projet' }).click();
    await expect(dialog).toBeHidden();
    await expect(chip).toHaveText('Dépôt Git local');
    await chip.click();
    const publish = inspector.getByRole('form', { name: 'Publier le dépôt' });
    await expect(publish.getByRole('group', { name: 'Où créer le dépôt' }).getByRole('button')).toHaveText([
      'GitHub',
      'GitLab',
    ]);
    await publish.getByRole('button', { name: 'Créer sur GitHub' }).click();
    await expect(chip).toContainText('GitHub · compte-github-simule/brouillon');

    // Déconnecter GitHub : le jeton est retiré, les dépôts restent.
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await settings.getByRole('tab', { name: 'Intégrations' }).click();
    await settings.getByRole('button', { name: 'Déconnecter GitHub' }).click();
    await dialog.getByRole('button', { name: 'Déconnecter' }).click();
    await expect(hostRow('GitHub')).toContainText('Non relié');
    expect(existsSync(join(first, '.git'))).toBe(true);
    await app.close();
  });
});

test.describe('page Consommation', () => {
  test('montre la consommation, la filtre, l’exporte en CSV et mène aux conversations', async () => {
    const { app, page } = await launch(dir, { NUCLEUS_AI_PROVIDER: 'fake' });
    const titleBar = page.getByRole('banner');
    await page.getByRole('button', { name: 'Charger l’exemple' }).click();

    // Une réponse réelle (moteur simulé) s'ajoute à la consommation fictive de l'exemple.
    await particle(page, 'Projet Gamma').click();
    await particle(page, 'Agent Architecture').click();
    await particle(page, 'Migration des données').click();
    await page.getByRole('button', { name: 'Nouvelle conversation avec Migration des données' }).click();
    const chat = page.getByTestId('chat');
    const composer = chat.getByRole('textbox', { name: 'Message' });
    await composer.fill('Estime le volume à migrer');
    await composer.press('Enter');
    await expect(chat.getByTestId('message').nth(1)).toHaveAttribute('data-status', 'complete');

    await titleBar.getByRole('button', { name: 'Consommation' }).click();
    const usage = page.getByTestId('usage');
    await expect(usage.getByRole('heading', { name: 'Consommation' })).toBeVisible();
    await expect(titleBar.getByRole('button', { name: 'Consommation' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(usage.getByTestId('usage-stats')).toContainText('Tokens traités');
    await expect(usage.getByTestId('usage-stats')).toContainText('vs 30 j précédents');
    await expect(usage.getByTestId('usage-projects')).toContainText('Projet Alpha');
    await expect(usage.getByTestId('usage-agents').locator('li').first()).toBeVisible();
    await expect(usage.getByTestId('usage-limits')).toContainText('Limite atteinte');
    await expect(usage.getByTestId('usage-timeline').locator('svg')).toBeVisible();
    const rows = usage.getByTestId('usage-requests').locator('tbody tr');
    await expect(rows.filter({ hasText: 'Estime le volume à migrer' }).first()).toContainText(
      'Simulé (tests)',
    );

    // Filtre par moteur : seules les requêtes du moteur simulé restent, partout sur la page.
    await usage.getByLabel('Moteur', { exact: true }).selectOption({ label: 'Simulé (tests)' });
    await expect(usage.getByTestId('usage-projects').locator('li')).toHaveCount(1);
    await expect(usage.getByTestId('usage-projects')).toContainText('Projet Gamma');
    // L'exemple change avec la date du jour ; la réponse du test, elle, est seule avec ce moteur.
    await expect(usage.getByTestId('usage-agents')).toContainText('Migration des données');
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) await expect(rows.nth(i)).toContainText('Simulé (tests)');
    await usage.getByRole('button', { name: '7 j' }).click();
    await expect(usage.getByRole('button', { name: '7 j' })).toHaveAttribute('aria-pressed', 'true');
    await expect(usage.getByTestId('usage-stats')).toContainText('vs 7 j précédents');
    await usage.getByRole('button', { name: 'Retirer les filtres' }).click();
    await expect(usage.getByLabel('Moteur', { exact: true })).toHaveValue('');

    // Export CSV : la boîte d'enregistrement est remplacée par un chemin fixe.
    const file = join(dir, 'consommation.csv');
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never;
    }, file);
    await usage.getByRole('button', { name: 'Exporter en CSV' }).first().click();
    await expect(page.getByText(`Consommation exportée : ${file}`)).toBeVisible();
    const csv = readFileSync(file, 'utf8');
    expect(csv.startsWith('﻿Date;Requête;Moteur;Modèle;Projet;Agent;Conversation')).toBe(true);
    expect(csv).toContain('Estime le volume à migrer');

    // Volets masqués : la page occupe toute la largeur.
    await titleBar.getByRole('button', { name: 'Afficher ou masquer les conversations' }).click();
    await titleBar.getByRole('button', { name: 'Afficher ou masquer le panneau d’informations' }).click();
    expect((await usage.boundingBox())!.width).toBeGreaterThan(900);
    await titleBar.getByRole('button', { name: 'Afficher ou masquer les conversations' }).click();
    await titleBar.getByRole('button', { name: 'Afficher ou masquer le panneau d’informations' }).click();

    // Une conversation coûteuse s'ouvre d'un clic ; « Réglages » remplace la page, « Retour » la ferme.
    const top = usage.getByTestId('usage-conversations').getByRole('button').first();
    const title = (await top.locator('b').textContent())!;
    await top.click();
    await expect(usage).toBeHidden();
    await expect(chat.getByRole('heading', { name: title })).toBeVisible();
    const settings = page.getByTestId('settings');
    const usageButton = titleBar.getByRole('button', { name: 'Consommation' });
    const settingsButton = titleBar.getByRole('button', { name: 'Réglages', exact: true });

    // Un second clic sur le bouton de la page ouverte la referme : la conversation réapparaît.
    await usageButton.click();
    await expect(usage).toBeVisible();
    await usageButton.click();
    await expect(usage).toBeHidden();
    await settingsButton.click();
    await expect(settings).toBeVisible();
    await expect(settingsButton).toHaveAttribute('aria-pressed', 'true');
    await settingsButton.click();
    await expect(settings).toBeHidden();
    await expect(chat.getByRole('heading', { name: title })).toBeVisible();

    await usageButton.click();
    await settingsButton.click();
    await expect(settings).toBeVisible();
    await expect(usage).toBeHidden();
    await usageButton.click();
    await expect(settings).toBeHidden();
    await usage.getByRole('button', { name: 'Retour' }).click();
    await expect(usage).toBeHidden();

    // Une conversation choisie à gauche ferme la page ouverte et s'affiche.
    await settingsButton.click();
    const other = page
      .getByTestId('conversation-list')
      .locator('[data-testid="conversation-item"] > button:not([aria-current])')
      .first();
    const otherTitle = (await other.locator('[class*="itemTitle"]').textContent())!;
    await other.click();
    await expect(settings).toBeHidden();
    await expect(chat.getByRole('heading', { name: otherTitle })).toBeVisible();
    await app.close();
  });

  test('montre les montants dans la monnaie choisie, au taux de la BCE (simulé)', async () => {
    let { app, page } = await launch(dir, { NUCLEUS_AI_PROVIDER: 'fake' });
    const titleBar = () => page.getByRole('banner');
    const usage = () => page.getByTestId('usage');
    await page.getByRole('button', { name: 'Charger l’exemple' }).click();

    // Dollars par défaut : les tarifs d'origine, sans conversion.
    await titleBar().getByRole('button', { name: 'Consommation' }).click();
    await expect(usage().getByTestId('usage-stats')).toContainText('$');

    // Réglages › Général : euros, au taux de la BCE (fichier simulé du 3 décembre 2026).
    await titleBar().getByRole('button', { name: 'Réglages', exact: true }).click();
    const settings = page.getByTestId('settings');
    const currency = settings.getByRole('group', { name: 'Monnaie des montants' });
    await expect(currency.getByRole('button', { name: 'Dollar US ($)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(settings.getByTestId('money-rate')).toContainText('aucune conversion');
    await currency.getByRole('button', { name: 'Euro (€)' }).click();
    await expect(settings.getByTestId('money-rate')).toContainText(
      'taux de référence de la BCE du 3 décembre 2026 (1 $ = 0,859 €)',
    );

    // Toute la page Consommation passe en euros, notes et export compris.
    await titleBar().getByRole('button', { name: 'Consommation' }).click();
    await expect(usage().getByTestId('usage-stats')).toContainText('€');
    await expect(usage().getByTestId('usage-stats')).not.toContainText('$');
    await expect(usage().getByTestId('usage-conversations')).toContainText('€');
    await expect(usage().locator('footer')).toContainText(
      'convertis en euros au taux de référence de la BCE du 3 décembre 2026',
    );
    const file = join(dir, 'consommation-euros.csv');
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never;
    }, file);
    await usage().getByRole('button', { name: 'Exporter en CSV' }).first().click();
    await expect(page.getByText(`Consommation exportée : ${file}`)).toBeVisible();
    expect(readFileSync(file, 'utf8')).toContain(';Équivalent API (EUR, indicatif);');

    // Livres sterling, retenues au redémarrage.
    await titleBar().getByRole('button', { name: 'Réglages', exact: true }).click();
    await currency.getByRole('button', { name: 'Livre sterling (£)' }).click();
    await expect(settings.getByTestId('money-rate')).toContainText('1 $ = 0,751 £');
    await page.waitForTimeout(300);
    await app.close();
    ({ app, page } = await launch(dir, { NUCLEUS_AI_PROVIDER: 'fake' }));
    await titleBar().getByRole('button', { name: 'Consommation' }).click();
    await expect(usage().getByTestId('usage-stats')).toContainText('£');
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
    let dialog = page.getByTestId('settings');
    await dialog.getByRole('tab', { name: 'IA et modèles' }).click();
    await dialog.getByRole('button', { name: 'Claude Code (forfait)' }).click();
    await expect(dialog.getByTestId('ai-status')).toHaveText('Prêt · forfait team (Exemple SA)');
    await expect(dialog.getByTestId('claude-code-path')).toContainText('version 2.1.999');
    await dialog.getByRole('button', { name: 'Vérifier' }).click();
    await expect(dialog.getByRole('status')).toHaveText(
      'Claude Code est prêt : connecté au forfait team (Exemple SA).',
    );
    await dialog.getByRole('button', { name: 'Retour' }).click();
    await expect(dialog).toBeHidden();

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
    dialog = page.getByTestId('settings');
    await dialog.getByRole('tab', { name: 'IA et modèles' }).click();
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
    const dialog = page.getByTestId('settings');
    await expect(dialog.getByRole('tab', { name: 'IA et modèles' })).toHaveAttribute('aria-selected', 'true');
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

test.describe('agents proposés par l’IA', () => {
  test('propose, affine et crée une équipe d’agents, puis des sous-agents', async () => {
    const { page } = await launch(dir, { NUCLEUS_AI_PROVIDER: 'fake' });
    const inspector = page.getByTestId('inspector');
    const design = page.getByTestId('agent-design');
    const items = design.getByTestId('planned-agent');
    const box = (name: string) => design.getByRole('checkbox', { name: `Créer « ${name} »` });
    const button = (name: string) => design.getByRole('button', { name, exact: true });
    const request = design.getByLabel('Vos besoins');
    const asked = design.getByTestId('design-asked');

    await page.getByRole('button', { name: 'Charger l’exemple' }).click();
    await particle(page, 'Projet Alpha').click();
    await inspector.getByRole('button', { name: 'Créer des agents avec l’IA' }).click();
    await expect(design.getByRole('heading', { name: 'Créer des agents avec l’IA' })).toBeVisible();
    await expect(design).toContainText('Pour le projet « Projet Alpha »');
    await expect(button('Proposer des agents')).toBeDisabled();
    // La fenêtre ne se ferme pas par mégarde : Échap ne fait rien.
    await page.keyboard.press('Escape');
    await expect(design).toBeVisible();

    // Erreur du moteur : message lisible, la demande reste à corriger.
    await request.fill('[erreur] Une API REST');
    await button('Proposer des agents').click();
    await expect(design.getByRole('alert')).toContainText('Limite de requêtes atteinte');

    // Demande annulée pendant la rédaction : retour au formulaire, sans erreur.
    await request.fill('[lent] Une API REST, sa revue et ses tests');
    await button('Proposer des agents').click();
    const busy = design.getByTestId('agent-design-busy');
    await expect(busy).toContainText('L’IA prépare une proposition…');
    await expect(busy).toContainText('caractères reçus');
    await button('Annuler la demande').click();
    await expect(busy).toBeHidden();
    await expect(request).toHaveValue('[lent] Une API REST, sa revue et ses tests');
    await expect(design.getByRole('alert')).toBeHidden();

    // Proposition en arbre : agents, sous-agents et réglages proposés.
    await request.fill('Une API REST, sa revue et ses tests');
    await button('Proposer des agents').click();
    await expect(items).toHaveCount(5);
    await expect(design).toContainText('Une équipe resserrée');
    // La demande est rappelée en haut ; courte, elle n'a pas besoin de « Voir plus ».
    await expect(asked).toContainText('Une API REST, sa revue et ses tests');
    await expect(asked.getByRole('button', { name: 'Voir plus' })).toHaveCount(0);
    const names = [
      'Développement API',
      'Base de données',
      'Sécurité de l’API',
      'Revue de code',
      'Tests automatisés',
    ];
    for (const [i, name] of names.entries())
      await expect(items.nth(i).getByLabel('Nom', { exact: true })).toHaveValue(name);
    await expect(items.nth(0)).toContainText('modèle par défaut');
    await expect(items.nth(1)).toContainText('claude-haiku-5-5');
    await expect(items.nth(2)).toContainText('claude-opus-5-5 · effort élevé');
    await expect(items.nth(3)).toContainText('Lecture seule');
    await expect(items.nth(4)).toContainText('Demande confirmation');
    await expect(button('Créer les 5 agents')).toBeEnabled();

    // Affinage : l'IA ajoute un agent.
    await design.getByLabel('Affiner la proposition').fill('Ajoute la documentation');
    await button('Affiner').click();
    await expect(items).toHaveCount(6);
    await expect(items.nth(5).getByLabel('Nom', { exact: true })).toHaveValue('Documentation technique');
    await expect(asked).toContainText('Précision : Ajoute la documentation');

    // Sélection : décocher un agent décoche ses sous-agents, cocher un sous-agent recoche son agent.
    await box('Revue de code').uncheck();
    await expect(button('Créer les 5 agents')).toBeVisible();
    await box('Développement API').uncheck();
    await expect(box('Base de données')).not.toBeChecked();
    await expect(button('Créer les 2 agents')).toBeVisible();
    await box('Base de données').check();
    await expect(box('Développement API')).toBeChecked();
    await expect(box('Sécurité de l’API')).not.toBeChecked();
    await expect(button('Créer les 4 agents')).toBeVisible();

    // Nom et type modifiables ; un nom vide bloque la création.
    const testsName = items.nth(4).getByLabel('Nom', { exact: true });
    await testsName.fill('');
    await expect(button('Créer les 4 agents')).toBeDisabled();
    await testsName.fill('Tests de l’API');
    await items.nth(5).getByLabel('Type', { exact: true }).selectOption({ label: 'Architecture' });

    // Revenir à la demande ne perd pas la proposition.
    await button('Modifier la demande').click();
    await expect(request).toHaveValue('Une API REST, sa revue et ses tests');
    await button('Revenir à la proposition').click();
    await expect(items.nth(4).getByLabel('Nom', { exact: true })).toHaveValue('Tests de l’API');

    await button('Créer les 4 agents').click();
    await expect(design).toBeHidden();
    await expect(page.getByTestId('toast')).toContainText('4 agents créés dans « Projet Alpha »');
    await expect(inspector).toContainText('Tests de l’API');
    await expect(inspector).toContainText('Documentation technique');
    await expect(inspector).not.toContainText('Revue de code');
    await expect(particle(page, 'Tests de l’API')).toBeVisible();

    // Sous-agents d'un agent : un seul niveau, le modèle est hérité.
    await particle(page, 'Développement API').click();
    await expect(inspector).toContainText('Sous-agents (1)');
    await inspector.getByRole('button', { name: 'Créer des sous-agents avec l’IA' }).click();
    await expect(design.getByRole('heading', { name: 'Créer des sous-agents avec l’IA' })).toBeVisible();
    await expect(design).toContainText('Pour l’agent « Développement API »');
    await request.fill(
      [
        'Des spécialistes du schéma et des requêtes.',
        'Le schéma évolue souvent : migrations versionnées et données de test.',
        'Les requêtes doivent rester rapides sur de gros volumes.',
        'Dernière ligne de la demande.',
      ].join('\n'),
    );
    await button('Proposer des sous-agents').click();
    await expect(items).toHaveCount(2);
    // Demande longue : repliée sur deux lignes, « Voir plus » la montre en entier.
    await asked.getByRole('button', { name: 'Voir plus' }).click();
    await expect(asked.getByRole('button', { name: 'Voir moins' })).toHaveAttribute('aria-expanded', 'true');
    await expect(asked).toContainText('Dernière ligne de la demande.');
    await expect(items.nth(0).getByLabel('Nom', { exact: true })).toHaveValue('Schéma de données');
    await expect(items.nth(0)).toContainText('modèle hérité');
    await expect(items.nth(1)).toContainText('claude-haiku-5-5');
    await button('Créer les 2 sous-agents').click();
    await expect(design).toBeHidden();
    await expect(page.getByTestId('toast')).toContainText('2 agents créés dans « Développement API »');
    await expect(inspector).toContainText('Sous-agents (3)');
    await expect(particle(page, 'Requêtes SQL')).toBeVisible();

    // Chaque demande compte dans la consommation, sous le motif « Création d'agents ».
    await page.getByRole('banner').getByRole('button', { name: 'Consommation' }).click();
    const usage = page.getByTestId('usage');
    await usage.getByLabel('Moteur', { exact: true }).selectOption({ label: 'Simulé (tests)' });
    await expect(usage.getByTestId('usage-stats')).toContainText('créations d’agents');
    const rows = usage.getByTestId('usage-requests').locator('tbody tr');
    await expect(rows.filter({ hasText: 'Développement API' }).first()).toContainText('Création d’agents');
    await expect(rows.filter({ hasText: 'Agents du projet' }).first()).toContainText('Projet Alpha');
  });
});
