// MushMash Mobile build — no dependencies. Run: node mobile/build.mjs
// Writes ONLY inside docs/mobile/ (the desktop edition and its snapshots are never touched):
//   docs/mobile/vN/index.html             the game (one file, script inlined)  — N = last entry in mobile/versions.json
//   docs/mobile/vN/assets/                its own copy of the artwork and audio (from /assets, unchanged)
//   docs/mobile/vN/manifest.webmanifest   home-screen install info, plus the icons
//   docs/mobile/index.html                sends visitors to the latest mobile version
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const src = readFileSync(join(here, 'src/mushmash-mobile.js'), 'utf8');
const versions = JSON.parse(readFileSync(join(here, 'versions.json'), 'utf8'));
const latest = versions[versions.length - 1];
const outRoot = join(root, 'docs/mobile');
const out = join(outRoot, `v${latest.version}`);
mkdirSync(out, { recursive: true });

// Assets: this edition's own copy, so the desktop folders can never be affected by (or affect) it.
const assetsOut = join(out, 'assets');
if (existsSync(assetsOut)) rmSync(assetsOut, { recursive: true });
cpSync(join(root, 'assets'), assetsOut, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });

// Icons (made once by mobile/tools/make-icons.mjs from the supplied character art)
for (const f of readdirSync(join(here, 'icons'))) if (f.endsWith('.png')) copyFileSync(join(here, 'icons', f), join(out, f));

const manifest = {
  name: 'MushMash',
  short_name: 'MushMash',
  start_url: './',
  scope: './',
  display: 'standalone',
  orientation: 'portrait',
  background_color: '#0b0e13',
  theme_color: '#0b0e13',
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }
  ]
};
writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="MushMash">
<meta name="format-detection" content="telephone=no">
<meta name="theme-color" content="#0b0e13">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<link rel="manifest" href="manifest.webmanifest">
<title>MushMash</title>
<style>
  html, body { margin: 0; padding: 0; height: 100%; background: #0b0e13; overflow: hidden; overscroll-behavior: none; touch-action: none; -webkit-text-size-adjust: 100%; }
  body { position: fixed; inset: 0; }
  #game { position: fixed; inset: 0; width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="game" data-arena-game data-standalone data-asset-base="assets/"></div>
<script>
${src}
</script>
</body>
</html>
`;
writeFileSync(join(out, 'index.html'), html);

writeFileSync(join(outRoot, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="refresh" content="0; url=v${latest.version}/"><title>MushMash Mobile</title>
<style>body{margin:0;background:#0b0e13;color:#f4f1ea;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh}a{color:#ffd23f}</style>
</head><body><a href="v${latest.version}/">Play MushMash Mobile v${latest.version}</a></body></html>
`);
console.log(`Built docs/mobile/v${latest.version}/ (index.html, assets/, manifest, icons) and docs/mobile/index.html`);
