// Génère src/main/splash/wordmark.ts : le nom « Nucléus » du splashscreen, en blanc sur fond transparent.
// Le splash est dessiné par le processus principal, sans moteur de rendu de texte : le nom y est donc
// une image, teintée à la couleur du thème au moment de l'afficher.
// Usage : npm run splash-wordmark  (s'exécute dans Electron, qui sait rendre une page hors écran)
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

// Boîte du nom dans le splash (en pixels indépendants de l'écran), rendue à 3× pour rester nette.
const BOX = { width: 180, height: 40 };
const SCALE = 3;
const WIDTH = BOX.width * SCALE;
const HEIGHT = BOX.height * SCALE;

const font = readFileSync(
  join(
    __dirname,
    '..',
    'node_modules',
    '@fontsource-variable',
    'space-grotesk',
    'files',
    'space-grotesk-latin-wght-normal.woff2',
  ),
).toString('base64');

// Même typographie que le nom de la barre de titre : Space Grotesk, graisse 700, lettres un peu espacées.
const html = `<!doctype html><html><head><style>
@font-face { font-family: 'Space Grotesk'; font-weight: 300 700; src: url(data:font/woff2;base64,${font}) format('woff2'); }
html, body { margin: 0; background: transparent; overflow: hidden; }
body { width: ${WIDTH}px; height: ${HEIGHT}px; display: flex; align-items: center; justify-content: center; }
span { font: 700 ${26 * SCALE}px/1 'Space Grotesk'; letter-spacing: 0.01em; color: #fff; }
</style></head><body><span>Nucléus</span></body></html>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    useContentSize: true,
    webPreferences: { offscreen: true },
  });
  let latest = null;
  win.webContents.on('paint', (_event, _dirty, image) => {
    if (!image.isEmpty()) latest = image;
  });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => document.fonts.size)');
  win.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 800));
  if (!latest) throw new Error('Aucune image rendue');
  const png = latest.resize({ width: WIDTH, height: HEIGHT }).toPNG().toString('base64');
  const out = join(__dirname, '..', 'src', 'main', 'splash', 'wordmark.ts');
  writeFileSync(
    out,
    `// Généré par \`npm run splash-wordmark\` (scripts/generate-splash-wordmark.cjs) : ne pas modifier à la main.

/** Nom « Nucléus » en blanc sur fond transparent (Space Grotesk 700), pour une boîte de ${BOX.width} × ${BOX.height} rendue à ${SCALE}×. */
export const WORDMARK = {
  width: ${BOX.width},
  height: ${BOX.height},
  png: 'data:image/png;base64,${png}',
} as const;
`,
  );
  console.log(`src/main/splash/wordmark.ts généré (${Math.round(png.length / 1024)} Ko)`);
  app.quit();
});
