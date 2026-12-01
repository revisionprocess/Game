// Build script — no dependencies. Run: node tools/build.mjs
// Produces the files GitHub Pages serves from /docs:
//   docs/index.html       standalone game (single file, script inlined) — open directly or link to it
//   docs/arena-game.js    embeddable script for Squarespace / Shopify / any site
//   docs/embed-test.html  example page showing the embed inside other page content
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/arena-game.js'), 'utf8');
const out = join(root, 'docs');
mkdirSync(out, { recursive: true });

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
<div id="game" data-arena-game data-standalone></div>
<script>
${src}
</script>
</body>
</html>
`;

writeFileSync(join(out, 'index.html'), standalone);
writeFileSync(join(out, 'arena-game.js'), src);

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
console.log('Built docs/index.html, docs/arena-game.js, docs/embed-test.html');
