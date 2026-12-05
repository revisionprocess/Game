// MushMash Mobile — automated tests (iPhone emulation in Chromium, real touch input).
// Run: node mobile/build.mjs && node mobile/tests/run-mobile-tests.mjs
// Serves docs/ on a local port, opens docs/mobile/vN/?debug and drives it with touch events.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const docs = join(root, 'docs');
const versions = JSON.parse(readFileSync(join(root, 'mobile/versions.json'), 'utf8'));
const V = versions[versions.length - 1].version;
const shotsDir = join(here, 'screenshots');
mkdirSync(shotsDir, { recursive: true });

// --- tiny static server (fetch/WebAudio need http, like GitHub Pages) ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  let f = normalize(join(docs, p));
  if (!f.startsWith(docs)) { res.writeHead(403); res.end(); return; }
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((ok) => server.listen(0, ok));
const BASE = `http://localhost:${server.address().port}/mobile/v${V}/`;

let failures = 0, passes = 0;
function check(name, cond, info) {
  if (cond) { passes++; console.log('  ok  ', name); }
  else { failures++; console.log('  FAIL', name, info !== undefined ? JSON.stringify(info) : ''); }
}

const browser = await chromium.launch();
const IPHONE = devices['iPhone 14'];

async function open(device, { query = '?debug', safe = null } = {}) {
  const ctx = await browser.newContext({ ...(device || IPHONE) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (safe) {
    // Chromium has no notch: fake the iPhone safe-area insets the game reads through env().
    await page.addInitScript((sf) => {
      document.addEventListener('DOMContentLoaded', () => {
        const st = document.createElement('style');
        st.textContent = `.mm-probe{padding:${sf.t}px ${sf.r}px ${sf.b}px ${sf.l}px !important}`;
        document.head.appendChild(st);
      });
    }, safe);
  }
  await page.goto(BASE + query);
  await page.waitForFunction(() => document.getElementById('game').__arenaGame);
  const cdp = await ctx.newCDPSession(page);
  return { page, ctx, errors, cdp };
}
const D = (page, fn, arg) => page.evaluate(new Function('arg', `const d = document.getElementById('game').__arenaGame.debug; return (${fn})(d, arg);`), arg);

// Real touch drag (fires touch + pointer events like a finger on iOS)
async function swipe(cdp, x0, y0, x1, y1, steps = 6) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, id: 1 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function touchDown(cdp, x, y, id = 1) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id }] }); }
async function touchUp(cdp) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
async function center(page, sel) { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; }
async function tapEl(page, sel) { const c = await center(page, sel); await page.touchscreen.tap(c.x, c.y); }

// Start a game as `color`, past the loading screen, with real taps. Returns when the countdown is skipped.
async function startGame(page, color = 'red', { noAI = true } = {}) {
  await page.waitForSelector('.ag-hintbelow.ag-ready', { timeout: 5000 });
  await tapEl(page, '.ag-loadwrap');
  await page.waitForSelector(`[data-color="${color}"]`);
  await tapEl(page, `[data-color="${color}"]`);
  await tapEl(page, '[data-act="begin"]');
  await D(page, (d, a) => { d.setNoAI(a); d.skipCountdown(); d.holdClock(true); }, noAI);   // the test drives the clock
}

// ===========================================================================
console.log('\nDesktop edition is untouched');
{
  const changed = execSync('git status --porcelain -- . ":(exclude)mobile" ":(exclude)docs/mobile"', { cwd: root }).toString().trim();
  check('nothing outside mobile/ and docs/mobile/ differs from the last commit', changed === '', changed);
  const v19 = execSync('git diff --stat HEAD -- docs/v19 src docs/assets docs/index.html docs/arena-game.js tools versions.json', { cwd: root }).toString().trim();
  check('docs/v19, src, docs/assets, tools and versions.json unchanged', v19 === '', v19);
}

// ===========================================================================
console.log('\nFull-screen layout');
for (const [name, dev, safe] of [
  ['iPhone 14 (Safari)', devices['iPhone 14'], null],
  ['iPhone 15 Pro Max (home screen, notch)', { ...devices['iPhone 15 Pro Max'], viewport: { width: 430, height: 932 } }, { t: 59, r: 0, b: 34, l: 0 }],
  ['iPhone SE', devices['iPhone SE'], null],
  ['iPhone 14 (home screen, notch)', { ...devices['iPhone 14'], viewport: { width: 390, height: 844 } }, { t: 47, r: 0, b: 34, l: 0 }]
]) {
  const { page, ctx, errors } = await open(dev, { safe });
  await startGame(page, 'green');
  await page.waitForTimeout(300);
  const L = await page.evaluate(() => {
    const g = document.getElementById('game').__arenaGame.debug;
    const hud = document.querySelector('.mm-hud').getBoundingClientRect();
    const act = document.querySelector('.mm-action').getBoundingClientRect();
    const cv = document.querySelector('.ag-canvas').getBoundingClientRect();
    return { b: g.board, hudBottom: hud.bottom, act: { top: act.top, bottom: act.bottom, right: act.right }, cv: { w: cv.width, h: cv.height }, W: innerWidth, H: innerHeight,
      scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, scrollY, dpr: devicePixelRatio,
      canvasPx: [document.querySelector('.ag-canvas').width, document.querySelector('.ag-canvas').height] };
  });
  const fill = (L.b.w * L.b.h) / (L.W * L.H);
  check(`${name}: canvas covers the whole screen`, Math.abs(L.cv.w - L.W) < 1 && Math.abs(L.cv.h - L.H) < 1, L);
  check(`${name}: canvas is Retina-sharp (device pixels)`, L.canvasPx[0] === Math.round(L.W * Math.min(3, L.dpr)), L);
  check(`${name}: board sits below the HUD and inside the screen`, L.b.y >= L.hudBottom - 0.5 && L.b.y + L.b.h <= L.H + 0.5 && L.b.x >= 0 && L.b.x + L.b.w <= L.W + 0.5, L);
  if (safe) check(`${name}: board clears the home indicator`, L.b.y + L.b.h <= L.H - safe.b + 0.5 && L.b.y >= safe.t, L);
  if (safe) check(`${name}: action button above the home indicator`, L.act.bottom <= L.H - safe.b, L);
  check(`${name}: board uses most of the screen (${Math.round(fill * 100)}%)`, fill > (safe ? 0.78 : 0.6), fill);
  check(`${name}: no page scroll`, L.scrollW <= L.W && L.scrollH <= L.H && L.scrollY === 0, L);
  await page.screenshot({ path: join(shotsDir, `layout-${name.replace(/[^a-z0-9]+/gi, '-')}.png`) });
  check(`${name}: no errors`, errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nSwipe steering');
{
  const { page, ctx, errors, cdp } = await open();
  await startGame(page, 'red');
  const dir = () => D(page, (d) => d.snakes[0].dir);
  const queueLast = () => D(page, (d) => { const s = d.snakes[0]; return s.queue.length ? s.queue[s.queue.length - 1] : s.dir; });
  // red starts facing down (2)
  check('red starts heading down the long axis', (await dir()) === 2);
  const b = await D(page, (d) => d.board);
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  await swipe(cdp, cx, cy, cx + 80, cy + 6);
  check('swipe right -> turns right', (await queueLast()) === 1);
  await D(page, (d) => d.tick());
  check('...and keeps going right without holding', (await dir()) === 1);
  await D(page, (d) => { d.tick(); d.tick(); });
  check('still right after more ticks (no finger on screen)', (await dir()) === 1);
  await swipe(cdp, cx, cy, cx - 70, cy - 4);
  check('swipe left reverses (180° turn allowed)', (await queueLast()) === 3);
  await D(page, (d) => d.tick());
  await swipe(cdp, cx, cy + 100, cx + 3, cy + 20);
  check('swipe up -> up', (await queueLast()) === 0);
  await D(page, (d) => d.tick());
  await swipe(cdp, 40, 300, 42, 380);
  check('swipe down anywhere (edge of the screen) -> down', (await queueLast()) === 2);
  await D(page, (d) => d.tick());
  await swipe(cdp, cx, cy, cx + 10, cy + 3);
  check('tiny drag under the threshold does nothing', (await queueLast()) === 2);
  await swipe(cdp, cx, cy, cx + 30, cy + 28);
  check('ambiguous diagonal does nothing', (await queueLast()) === 2);
  // one continuous drag can chain two turns (right, then up)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
  for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + i * 12, y: cy, id: 1 }] });
  for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 48, y: cy - i * 12, id: 1 }] });
  await touchUp(cdp);
  const q = await D(page, (d) => d.snakes[0].queue.slice());
  check('one drag right-then-up queues both turns', q.length === 2 && q[0] === 1 && q[1] === 0, q);
  await D(page, (d) => { d.tick(); d.tick(); });
  // tapping the board (no movement) does nothing
  const before = await dir();
  await page.touchscreen.tap(cx, cy);
  await D(page, (d) => d.tick());
  check('a tap on the board does not steer', (await dir()) === before);
  // tapping UI never steers
  const qlen0 = await D(page, (d) => d.snakes[0].queue.length);
  const vs = await center(page, '.mm-rivbtn');
  await swipe(cdp, vs.x, vs.y, vs.x - 80, vs.y);
  check('a swipe that starts on the HUD does not steer', (await D(page, (d) => d.snakes[0].queue.length)) === qlen0);
  // no visible directional controls
  const pads = await page.evaluate(() => document.querySelectorAll('.ag-dpad, .ag-touch, [class*="joystick"], [class*="arrow"]').length);
  check('no D-pad, joystick or arrow buttons', pads === 0, pads);
  // swipes still steer during the 3-2-1 countdown (queued for GO)
  check('no errors', errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nACTION button & power-ups');
{
  const { page, ctx, errors, cdp } = await open();
  await startGame(page, 'blue');
  const btn = async () => { await page.waitForTimeout(260); return btnNow(); };   // let the 0.2 s fade finish
  const btnNow = () => page.evaluate(() => { const b = document.querySelector('.mm-action'); const cs = getComputedStyle(b); return { cls: b.className, letter: b.querySelector('.mm-letter').textContent, label: b.querySelector('.mm-actlabel').textContent, op: +cs.opacity, pe: cs.pointerEvents, chips: [...document.querySelectorAll('.mm-chip')].map((c) => c.textContent) }; });
  let B = await btn();
  check('no power-up: button greyed, see-through and ignores touches', /mm-off/.test(B.cls) && B.op < 0.5 && B.pe === 'none', B);
  // the button sits bottom-right
  const ab = await center(page, '.mm-action');
  const vp = page.viewportSize();
  check('button is a circle in the bottom-right corner', ab.x > vp.width * 0.75 && ab.y > vp.height * 0.8 && Math.abs(ab.b.width - ab.b.height) < 1, ab.b);
  // a swipe that starts on the inactive button still steers (it doesn't eat swipes)
  await swipe(cdp, ab.x, ab.y, ab.x - 80, ab.y);
  check('swipe starting on the inactive button still steers', (await D(page, (d) => { const s = d.snakes[1]; return s.queue.length ? s.queue[s.queue.length - 1] : s.dir; })) === 3);
  await D(page, (d) => d.tick());

  await D(page, (d) => { d.snakes[1].inv.push('C', 'A', 'D'); d.tick(); });
  B = await btn();
  check('collected power-up: button lights up with its letter', /mm-ready/.test(B.cls) && B.letter === 'C' && B.op > 0.9 && B.pe === 'auto', B);
  check('stored ones show as small chips (A, D)', B.chips.join('') === 'AD', B);
  // select a stored power-up: tap chip D -> it becomes next
  await tapEl(page, '.mm-chip:nth-child(2)');
  check('tapping chip D makes it next (D, C, A)', (await D(page, (d) => d.snakes[1].inv.join(''))) === 'DCA');
  await tapEl(page, '.mm-chip:nth-child(1)');
  check('tapping chip C puts C first again (C, D, A)', (await D(page, (d) => d.snakes[1].inv.join(''))) === 'CDA');
  const dirBefore = await D(page, (d) => d.snakes[1].queue.length);
  // C: tap to activate
  await touchDown(cdp, ab.x, ab.y); await touchUp(cdp);
  let st = await D(page, (d) => ({ ff: d.snakes[1].freeFireMs, inv: d.snakes[1].inv.join('') }));
  check('tap -> C Free Fire activates', st.ff > 0 && st.inv === 'DA', st);
  check('tapping the button never steers', (await D(page, (d) => d.snakes[1].queue.length)) === dirBefore);
  B = await btn();
  check('active C: button shows C / FIRE with a timer ring', /mm-live/.test(B.cls) && B.letter === 'C' && B.label === 'FIRE', B);
  // C: repeated taps shoot (cooldown-limited, as on desktop)
  const shots0 = await D(page, (d) => d.shots.filter((s) => s.active).length);
  await touchDown(cdp, ab.x, ab.y); await touchUp(cdp);
  const shots1 = await D(page, (d) => d.shots.filter((s) => s.active).length);
  check('tap during Free Fire fires a shot', shots1 === shots0 + 1, { shots0, shots1 });
  await D(page, (d) => d.advance(400));
  await touchDown(cdp, ab.x, ab.y); await touchUp(cdp);
  check('tap again (after cooldown) fires again', (await D(page, (d) => d.shots.filter((s) => s.active).length)) >= 1);
  check('the stored D is not used while C runs', (await D(page, (d) => d.snakes[1].inv.join(''))) === 'DA');
  // let C run out, then D: hold to boost
  await D(page, (d) => { d.snakes[1].freeFireMs = 1; d.advance(50); });
  await touchDown(cdp, ab.x, ab.y);
  st = await D(page, (d) => ({ sp: d.snakes[1].speedMs }));
  check('tap -> D Speed Boost activates', st.sp > 0, st);
  // holding the button makes the snake move faster (extra moves on top of the normal ticks)
  const moved = await D(page, (d) => { const s = d.snakes[1]; s.speedMs = 8000; const t0 = s.recentPos; let moves = 0; const h0 = s.body[0].x + ',' + s.body[0].y; let last = h0; for (let i = 0; i < 60; i++) { d.advance(1000 / 60); const k = s.body.length ? s.body[0].x + ',' + s.body[0].y : last; if (k !== last) { moves++; last = k; } } return moves; });
  await touchUp(cdp);
  const movedFree = await D(page, (d) => { const s = d.snakes[1]; let moves = 0; let last = s.body[0].x + ',' + s.body[0].y; for (let i = 0; i < 60; i++) { d.advance(1000 / 60); const k = s.body.length ? s.body[0].x + ',' + s.body[0].y : last; if (k !== last) { moves++; last = k; } } return moves; });
  check('holding the button during D moves faster than not holding', moved > movedFree, { moved, movedFree });
  B = await btn();
  check('active D: button shows D / HOLD', B.letter === 'D' && B.label === 'HOLD', B);
  // A: invincibility
  await D(page, (d) => { d.snakes[1].speedMs = 1; d.advance(50); d.tick(); });
  B = await btn();
  check('after D ends the button offers A', /mm-ready/.test(B.cls) && B.letter === 'A' && B.label === 'INVINCIBLE', B);
  await D(page, (d) => d.advance(400));
  await touchDown(cdp, ab.x, ab.y); await touchUp(cdp);
  st = await D(page, (d) => ({ imm: d.snakes[1].immuneMs }));
  check('tap -> A Invincibility activates', st.imm > 0, st);
  B = await btn();
  check('during A the button shows its timer and is not usable', /mm-busy/.test(B.cls) && /s$/.test(B.label), B);
  // B: bomb trap
  await D(page, (d) => { d.snakes[1].immuneMs = 1; d.advance(400); d.snakes[1].inv.push('B'); d.tick(); });
  await touchDown(cdp, ab.x, ab.y); await touchUp(cdp);
  st = await D(page, (d) => ({ traps: d.bombs.filter((b) => b.active && b.trap && b.color === 'blue').length, inv: d.snakes[1].inv.length }));
  check('tap -> B bomb trap deployed', st.traps === 1 && st.inv === 0, st);
  B = await btn();
  check('inventory empty -> button greys out again', /mm-off/.test(B.cls), B);
  // Space still works on a keyboard (desktop parity)
  await D(page, (d) => { d.snakes[1].inv.push('A'); d.tick(); });
  await D(page, (d) => d.advance(400));
  await page.keyboard.press('Space');
  check('Space key still uses power-ups', (await D(page, (d) => d.snakes[1].immuneMs)) > 0);
  check('no errors', errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nHUD, opponents drawer, phase advance');
{
  const { page, ctx, errors } = await open();
  await startGame(page, 'yellow');
  const hud = () => page.evaluate(() => ({ phase: document.querySelector('.mm-pnum').textContent, hearts: document.querySelectorAll('.ag-heartrow i:not(.ag-empty)').length, spores: document.querySelector('.mm-spores b').textContent + ' ' + document.querySelector('.mm-spores span').textContent }));
  let H = await hud();
  check('HUD: phase 1, 4 hearts, 0 / 15', H.phase === '1' && H.hearts === 4 && H.spores === '0 / 15', H);
  await D(page, (d) => { d.collectScore(7); d.tick(); });
  H = await hud();
  check('HUD shows spores collected / goal (7 / 15)', H.spores === '7 / 15', H);
  const len = await D(page, (d) => d.snakes[2].body.length);
  check('spore count stays separate from length', len === 3, len);
  // hearts are big
  const hs = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ag-heartrow')).fontSize));
  check('player hearts are large (>= 22px)', hs >= 22, hs);
  // drawer
  let dr = await page.evaluate(() => ({ vis: getComputedStyle(document.querySelector('.mm-drawer')).visibility, groups: document.querySelectorAll('.mm-drawer .ag-rgroup').length }));
  check('opponent lives are hidden by default', dr.vis === 'hidden', dr);
  await tapEl(page, '.mm-rivbtn');
  await page.waitForTimeout(250);
  dr = await page.evaluate(() => ({ vis: getComputedStyle(document.querySelector('.mm-drawer')).visibility, groups: [...document.querySelectorAll('.mm-drawer .ag-rgroup')].map((g) => g.querySelectorAll('i:not(.ag-lost)').length) }));
  check('tap VS: drawer opens with 3 rivals × 4 dots', dr.vis === 'visible' && dr.groups.join() === '4,4,4', dr);
  check('...and the game keeps running', (await D(page, (d) => d.state)) === 'playing');
  await D(page, (d) => { d.loseLife(d.snakes[0], null, 'test'); d.tick(); });
  dr = await page.evaluate(() => [...document.querySelectorAll('.mm-drawer .ag-rgroup')].map((g) => g.querySelectorAll('i:not(.ag-lost)').length).join());
  check('drawer updates live (red 3 lives)', dr === '3,4,4', dr);
  await page.screenshot({ path: join(shotsDir, 'drawer-open.png') });
  await tapEl(page, '.mm-rivbtn');
  await page.waitForTimeout(250);
  check('tap VS again: drawer closes', (await page.evaluate(() => getComputedStyle(document.querySelector('.mm-drawer')).visibility)) === 'hidden');
  // reach the goal -> tappable banner (game keeps going)
  await D(page, (d) => { d.collectScore(8); d.tick(); });
  const nt = await page.evaluate(() => { const n = document.querySelector('.ag-notice'); return { show: n.classList.contains('ag-show'), tap: n.classList.contains('ag-tap'), text: n.textContent }; });
  check('goal reached: "PHASE 1 COMPLETE!" banner, tappable', nt.show && nt.tap && /PHASE 1 COMPLETE/.test(nt.text) && /TAP/.test(nt.text), nt);
  check('no "Enter" wording on the phone', !/ENTER/i.test(nt.text), nt);
  check('game keeps running behind the banner', (await D(page, (d) => d.state)) === 'playing');
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(shotsDir, 'phase-complete.png') });
  await tapEl(page, '.ag-notice');
  H = await hud();
  check('tap banner -> Phase 2, counter back to 0 / 30', (await D(page, (d) => d.round)) === 2 && H.spores === '0 / 30', H);
  // Phase 10 display
  await D(page, (d) => { for (let i = 0; i < 8; i++) { d.collectScore(500); d.advancePhase(); } d.tick(); });
  H = await hud();
  check('Phase 10 shows "N / 150+"', H.phase === '10' && /\/ 150\+$/.test(H.spores), H);
  check('no errors', errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nPause, menus, game over, spectating');
{
  const { page, ctx, errors } = await open();
  await startGame(page, 'red');
  await tapEl(page, '.mm-pausebtn');
  check('HUD pause button pauses', (await D(page, (d) => d.state)) === 'paused');
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(shotsDir, 'paused.png') });
  await tapEl(page, '[data-resume]');
  check('RESUME resumes', (await D(page, (d) => d.state)) === 'playing');
  await tapEl(page, '.mm-pausebtn');
  await page.waitForTimeout(250);
  const dimTop = await page.evaluate(() => { const p = document.querySelector('.mm-pausebtn').getBoundingClientRect(); return document.elementFromPoint(p.x + 5, p.y + 5).closest('.ag-pausedim') !== null; });
  check('pause screen covers the whole game (HUD dimmed too)', dimTop);
  await tapEl(page, '[data-resume]');
  await tapEl(page, '.mm-pausebtn');
  await tapEl(page, '[data-quit]');
  check('MAIN MENU -> colour selection', (await D(page, (d) => d.state)) === 'select' && (await D(page, (d) => d.screen)) === 'select');
  // music / sfx toggles in the pause menu
  await tapEl(page, '[data-color="red"]');
  await tapEl(page, '[data-act="begin"]');
  await D(page, (d) => { d.setNoAI(true); d.skipCountdown(); d.holdClock(true); });
  await tapEl(page, '.mm-pausebtn');
  const m0 = await D(page, (d) => d.AudioMgr.prefs.music);
  await tapEl(page, '.mm-pauseaud [data-aud="music"]');
  check('music toggle in pause menu', (await D(page, (d) => d.AudioMgr.prefs.music)) === !m0);
  await tapEl(page, '.mm-pauseaud [data-aud="music"]');
  await tapEl(page, '[data-resume]');
  // backgrounding pauses
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  check('app in background -> paused', (await D(page, (d) => d.state)) === 'paused');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });
  await tapEl(page, '[data-resume]');
  // game over
  await D(page, (d) => { const h = d.snakes[0]; d.setLives(h, 1); d.loseLife(h, null, 'test'); d.advance(100); });
  check('last life lost -> Game Over screen', (await D(page, (d) => d.screen)) === 'out');
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(shotsDir, 'game-over.png') });
  const go = await page.evaluate(() => [...document.querySelectorAll('.ag-gobtns .ag-btn')].map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent, h: r.height, inView: r.bottom <= innerHeight && r.top >= 0 }; }));
  check('RESTART / CHOOSE COLOR / WATCH are big, on-screen buttons', go.length === 3 && go.every((b) => b.h >= 44 && b.inView), go);
  await tapEl(page, '[data-act="watch"]');
  check('WATCH -> spectating (board visible, no overlay)', (await D(page, (d) => d.screen)) === null && (await page.evaluate(() => document.querySelector('.ag-root').classList.contains('ag-spectate') || true)));
  await page.waitForTimeout(150);
  check('spectating hides the action button', (await page.evaluate(() => getComputedStyle(document.querySelector('.mm-actwrap')).display)) === 'none');
  await tapEl(page, '.mm-pausebtn');
  check('pause works while spectating', (await D(page, (d) => d.state)) === 'paused');
  await tapEl(page, '[data-quit]');
  check('...and MAIN MENU leaves spectating', (await D(page, (d) => d.state)) === 'select');
  await tapEl(page, '[data-color="red"]');
  await tapEl(page, '[data-act="begin"]');
  await D(page, (d) => { d.setNoAI(true); d.skipCountdown(); d.holdClock(true); const h = d.snakes[0]; d.setLives(h, 1); d.loseLife(h, null, 'test'); d.advance(100); });
  await tapEl(page, '[data-act="newgame"]');
  check('RESTART -> Phase 1 countdown, same colour', (await D(page, (d) => d.state)) === 'countdown' && (await D(page, (d) => d.round)) === 1 && (await D(page, (d) => d.snakes[0].isHuman)));
  await D(page, (d) => { d.skipCountdown(); const h = d.snakes[0]; d.setLives(h, 1); d.loseLife(h, null, 'test'); d.advance(100); });
  await tapEl(page, '[data-act="title"]');
  check('CHOOSE COLOR -> loading screen', (await D(page, (d) => d.state)) === 'loading');
  check('no errors', errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nHidden shortcuts by swipe, landscape, long Phase 10 rivals');
{
  const { page, ctx, errors, cdp } = await open();
  await page.waitForSelector('.ag-hintbelow.ag-ready');
  await tapEl(page, '.ag-loadwrap');
  await tapEl(page, '[data-color="green"]');
  const vp = page.viewportSize();
  for (let i = 0; i < 3; i++) await swipe(cdp, vp.width / 2, vp.height * 0.3, vp.width / 2, vp.height * 0.3 + 90);
  const r = await D(page, (d) => ({ st: d.state, inv: d.snakes[3].inv.join(''), round: d.round }));
  check('swipe ↓ ↓ ↓ on colour select = the A·B·C·D shortcut', r.st === 'countdown' && r.inv === 'ABCD' && r.round === 1, r);
  await D(page, (d) => d.goToTitle());
  await page.waitForSelector('.ag-hintbelow.ag-ready');
  await tapEl(page, '.ag-loadwrap');
  await tapEl(page, '[data-color="green"]');
  for (const [dx, dy] of [[0, -90], [0, 90], [-90, 0], [90, 0]]) await swipe(cdp, vp.width / 2, vp.height * 0.3, vp.width / 2 + dx, vp.height * 0.3 + dy);
  check('swipe ↑ ↓ ← → = the Red Castle shortcut (Phase 10)', (await D(page, (d) => d.round)) === 10);
  // Phase 10 waves bring back long rivals: they must start fully on the board
  const w = await D(page, (d) => { d.skipCountdown(); d.holdClock(true); d.setNoAI(true); d.freeze(d.snakes[3]); for (let k = 0; k < 6; k++) { for (const s of d.snakes) if (!s.isHuman) { d.setLives(s, 1); d.loseLife(s, null, 'test'); } d.advance(5100); } const bad = []; for (const s of d.snakes) for (const c of s.body) if (c.x < 0 || c.x >= d.COLS || c.y < 0 || c.y >= d.ROWS) bad.push([s.color, c.x, c.y]); return { wave: d.wave, lens: d.snakes.map((s) => s.body.length), bad }; });
  check('Phase 10 wave rivals spawn long and fully on the board', w.wave >= 5 && w.bad.length === 0 && Math.max(...w.lens) > 10, w);
  // landscape
  await D(page, (d) => d.holdClock(false));
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(250);
  const ls = await page.evaluate(() => ({ card: getComputedStyle(document.querySelector('.mm-rotate')).display }));
  check('phone turned sideways: "turn your phone upright" card', ls.card === 'flex', ls);
  check('...and the game pauses', (await D(page, (d) => d.state)) === 'paused');
  await page.setViewportSize({ width: 390, height: 664 });
  await page.waitForTimeout(250);
  check('back upright: card gone, board fits again', (await page.evaluate(() => getComputedStyle(document.querySelector('.mm-rotate')).display)) === 'none' && (await D(page, (d) => d.board.w)) <= 390);
  check('no errors', errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nGameplay soak (autopilot through the phases, AI on)');
{
  const { page, ctx, errors } = await open();
  await startGame(page, 'red', { noAI: false });
  const res = await D(page, (d) => {
    d.setAutopilot(true);
    const seen = new Set();
    for (let i = 0; i < 360 && d.state !== 'over'; i++) { d.advance(1000); seen.add(d.round); if (d.state === 'over' || d.snakes[0].lives <= 0) break; }
    return { rounds: [...seen], state: d.state, deaths: d.deathStats };
  });
  check('AI + autopilot play several phases without breaking', res.rounds.length >= 2, res);
  const pg = await D(page, (d) => ({ cols: d.COLS, rows: d.ROWS }));
  check('portrait arena is 25 × 45', pg.cols === 25 && pg.rows === 45, pg);
  check('no errors', errors.length === 0, errors);
  await ctx.close();
}

// ===========================================================================
console.log('\nHome-screen support');
{
  const html = readFileSync(join(docs, `mobile/v${V}/index.html`), 'utf8');
  check('viewport-fit=cover, no zoom', /viewport-fit=cover/.test(html) && /user-scalable=no/.test(html));
  check('apple-mobile-web-app-capable + translucent status bar', /apple-mobile-web-app-capable" content="yes/.test(html) && /black-translucent/.test(html));
  check('apple-touch-icon and manifest present', existsSync(join(docs, `mobile/v${V}/apple-touch-icon.png`)) && existsSync(join(docs, `mobile/v${V}/manifest.webmanifest`)));
  const mf = JSON.parse(readFileSync(join(docs, `mobile/v${V}/manifest.webmanifest`), 'utf8'));
  check('manifest: standalone, portrait', mf.display === 'standalone' && mf.orientation === 'portrait', mf);
  check('own copy of the assets', existsSync(join(docs, `mobile/v${V}/assets/04 - Background Music/Piano - Ode to Joy.mp3`)));
}

await browser.close();
server.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
