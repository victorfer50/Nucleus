// Génère resources/icon.png (512 × 512) à partir de l'emblème Nucléus.
// Usage : npm run icon  (s'exécute dans Electron, qui sait rendre du SVG hors écran)
const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const SIZE = 512;
const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 512 512">
  <rect x="16" y="16" width="480" height="480" rx="112" fill="#15142A"/>
  <ellipse cx="256" cy="256" rx="214" ry="82" fill="none" stroke="#3A3860" stroke-width="12" transform="rotate(-24 256 256)"/>
  <g transform="translate(64 64) scale(6)">
    <circle cx="25" cy="25" r="13" fill="#7B61FF"/>
    <circle cx="40" cy="23" r="11" fill="#F2479B"/>
    <circle cx="38" cy="39.5" r="12" fill="#FF8B3D"/>
    <circle cx="23" cy="40.5" r="10" fill="#22C3EE"/>
    <circle cx="31.5" cy="31.5" r="7" fill="#FFC53D"/>
    <circle cx="44.5" cy="31" r="4.2" fill="#16C79A"/>
  </g>
  <circle cx="452" cy="170" r="16" fill="#22C3EE"/>
</svg>`;

const html = `<!doctype html><html><head><style>html,body{margin:0;background:transparent;overflow:hidden}</style></head>
<body>${svg}</body></html>`;

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });
  // On garde la dernière image peinte, puis on l'enregistre une fois la page chargée et stabilisée.
  let latest = null;
  win.webContents.on('paint', (_event, _dirty, image) => {
    if (!image.isEmpty()) latest = image;
  });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  win.webContents.invalidate();
  await new Promise((resolve) => setTimeout(resolve, 800));
  if (!latest) throw new Error('Aucune image rendue');
  const out = join(__dirname, '..', 'resources');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'icon.png'), latest.resize({ width: SIZE, height: SIZE }).toPNG());
  console.log('resources/icon.png généré');
  app.quit();
});
