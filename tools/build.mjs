// Build script — no dependencies. Run: node tools/build.mjs
// Produces the files GitHub Pages serves from /docs:
//   docs/index.html       standalone game (single file, script inlined) — open directly or link to it
//   docs/arena-game.js    embeddable script for Squarespace / Shopify / any site
//   docs/embed-test.html  example page showing the embed inside other page content
//   docs/vN/index.html    permanent snapshot of version N (N = last entry in versions.json)
//   docs/versions.html    list of every version with its link
// To release an update: add an entry to versions.json, then run the build.
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/arena-game.js'), 'utf8');
const out = join(root, 'docs');
mkdirSync(out, { recursive: true });

// Assets: published unchanged from /assets (the originals) to docs/assets.
const assetsOut = join(out, 'assets');
if (existsSync(assetsOut)) rmSync(assetsOut, { recursive: true });
cpSync(join(root, 'assets'), assetsOut, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });
// Generated (derived, never overwrites a source file): the Phase 10 golden-white mushroom =
// power-up A artwork with its letter removed and the cap tinted warm white-gold.
{
  const a = readFileSync(join(root, 'assets/02 - Mushroom Power-Ups/A.svg'), 'utf8');
  const letterPaths = a.match(/<path class="cls-1"[^>]*\/>/g) || [];
  let g = a;
  for (const lp of letterPaths) g = g.replace(lp, '');
  g = g.replace(/(\.cls-2\s*\{\s*fill:\s*)#e6e7e8/, '$1#fff4cf');
  mkdirSync(join(assetsOut, 'generated'), { recursive: true });
  writeFileSync(join(assetsOut, 'generated/golden-white-mushroom.svg'), g);
}

const standalone = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#0b0e13">
<title>Arcade</title>
<style>
  html, body { margin: 0; height: 100%; background: #0b0e13; overflow: hidden; overscroll-behavior: none; }
  #game { width: 100vw; height: 100vh; height: 100dvh; }
</style>
</head>
<body>
<div id="game" data-arena-game data-standalone data-asset-base="__ASSET_BASE__"></div>
<script>
${src}
</script>
</body>
</html>
`;

writeFileSync(join(out, 'index.html'), standalone.replace('__ASSET_BASE__', 'assets/'));
writeFileSync(join(out, 'arena-game.js'), src);

// Versioned snapshot + version list
const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'));
const latest = versions[versions.length - 1];
mkdirSync(join(out, `v${latest.version}`), { recursive: true });
writeFileSync(join(out, `v${latest.version}`, 'index.html'), standalone.replace('__ASSET_BASE__', '../assets/'));
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rows = versions.slice().reverse().map((v) => `<li><a href="v${v.version}/">Version ${v.version}</a>${v === latest ? ' <b>(latest)</b>' : ''}<br><small>${esc(v.date)} · ${esc(v.notes)}</small></li>`).join('\n');
writeFileSync(join(out, 'versions.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Versions</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0e13;color:#f4f1ea;max-width:640px;margin:40px auto;padding:0 16px}a{color:#ffd23f;font-weight:700;font-size:18px}li{margin:14px 0}small{opacity:.7}</style>
</head><body><h1>Versions</h1><p><a href="./">Play latest</a></p><ul>
${rows}
</ul></body></html>
`);

const embedTest = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Embed test</title>
<style>
  body { font-family: Georgia, serif; max-width: 1000px; margin: 40px auto; padding: 0 16px; color: #222; background: #f6f3ee; }
  p { line-height: 1.6; }
</style>
</head>
<body>
<h1>Host page heading</h1>
<p>This page simulates a website. The game below lives in its own container and should not change this page's fonts, colors or layout. Arrow keys only steer the game after you click into it; clicking outside pauses it.</p>

<!-- ===== Embed snippet (same as in the README) ===== -->
<div data-arena-game style="width:100%;max-width:1000px;margin:0 auto;"></div>
<script src="arena-game.js"></script>
<!-- ================================================ -->

<p>More host page content below the game. Scroll with arrow keys works normally when the game isn't active.</p>
<p style="height:800px"></p>
</body>
</html>
`;
writeFileSync(join(out, 'embed-test.html'), embedTest);
console.log(`Built docs/index.html, docs/arena-game.js, docs/embed-test.html, docs/v${latest.version}/, docs/versions.html`);
