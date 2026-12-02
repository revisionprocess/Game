// Automated gameplay tests. Run: node tests/run-tests.mjs
// Uses the Playwright + Chromium available in the dev environment.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/arena-game.js'), 'utf8');
const shots = join(root, 'tests/screenshots');
mkdirSync(shots, { recursive: true });

// The test page lives in tests/.harness so the supplied artwork/audio (docs/assets) load like on the site.
const harnessDir = join(root, 'tests/.harness');
mkdirSync(harnessDir, { recursive: true });
const makePage = (name, mountOpts) => {
  const file = join(harnessDir, name + '.html');
  writeFileSync(file, `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>html,body{margin:0;height:100%;background:#000}#g{width:100vw;height:100vh}</style></head><body><div id="g"></div><script>${src}</script><script>window.G = ArenaGame.mount(document.getElementById('g'), ${JSON.stringify(mountOpts)});</script></body></html>`);
  return 'file://' + file;
};
const pageUrl = makePage('page', { standalone: true, debug: true, skipLoading: true, assetBase: '../../docs/assets/' });
const loadingUrl = makePage('loading', { standalone: true, debug: true, assetBase: '../../docs/assets/' });

let failures = 0, passes = 0;
function check(name, cond, info) {
  if (cond) { passes++; console.log('  ok  ', name); }
  else { failures++; console.log('  FAIL', name, info !== undefined ? JSON.stringify(info) : ''); }
}

const browser = await chromium.launch();

async function newPage(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts || { viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(pageUrl);
  await page.waitForTimeout(250);
  return { page, ctx, errors };
}

// ---------------------------------------------------------------------------
console.log('\nMechanics');
{
  const { page, ctx, errors } = await newPage();

  // color selection -> correct human
  for (const color of ['red', 'blue', 'yellow', 'green']) {
    const ok = await page.evaluate((c) => {
      const d = G.debug; d.chooseColor(c);
      const humans = d.snakes.filter((s) => s.isHuman);
      return humans.length === 1 && humans[0].color === c && d.state === 'countdown' && d.round === 1;
    }, color);
    check(`select ${color} -> human controls ${color} and Phase 1 starts`, ok);
  }

  // Start match -> countdown -> playing; round 1
  const r = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.startMatch();
    const s1 = d.state; d.skipCountdown();
    return { s1, s2: d.state, round: d.round, lives: d.snakes.map((s) => s.lives), lens: d.snakes.map((s) => s.body.length) };
  });
  check('countdown then playing', r.s1 === 'countdown' && r.s2 === 'playing', r);
  check('round starts at 1', r.round === 1, r);
  check('all start with 4 lives', r.lives.every((l) => l === 4), r);

  // Isolated rule tests: freeze AIs out of the way and hold their steering.
  const res = await page.evaluate(() => {
    const d = G.debug; d.setNoAI(true); const [red, blue, yellow, green] = d.snakes;
    const out = {};
    d.freeze(yellow); d.freeze(green); d.freeze(blue);
    d.clearSpores();
    // matching spore grows
    d.setBody(red, [[5, 3], [4, 3], [3, 3]], 1);
    d.placeSpore(6, 3, 'red');
    d.tick();
    out.growLen = red.body.length;
    // wrong spore shrinks
    d.placeSpore(7, 3, 'blue');
    d.tick();
    out.shrinkLen = red.body.length;
    // wrong spore at length 1 does not kill
    d.setBody(red, [[5, 5]], 1);
    d.placeSpore(6, 5, 'green');
    const livesBefore = red.lives; d.tick();
    out.len1WrongSpore = { len: red.body.length, lives: red.lives, livesBefore, state: red.state };
    // shooting removes exactly one segment
    d.setBody(red, [[5, 5], [4, 5], [3, 5], [2, 5], [1, 5], [0, 5], [40, 5]], 1);
    red.shotCd = 0;
    const fired = (red.freeFireMs = 1e6, d.fire(red));
    out.shoot = { fired, len: red.body.length, activeShots: d.shots.filter((s) => s.active).length };
    // cannot fire at length 1 and does not die
    d.shots.forEach((s) => (s.active = false));
    d.setBody(red, [[5, 7]], 1); red.shotCd = 0;
    const f1 = (red.freeFireMs = 1e6, d.fire(red));
    out.shoot1 = { fired: f1, len: red.body.length, state: red.state, lives: red.lives };
    // cooldown blocks spam
    d.setBody(red, [[5, 9], [4, 9], [3, 9], [2, 9]], 1); red.shotCd = 0;
    const a = (red.freeFireMs = 1e6, d.fire(red)), b = (red.freeFireMs = 1e6, d.fire(red));
    out.cooldown = { a, b, len: red.body.length };
    d.shots.forEach((s) => (s.active = false));
    return out;
  });
  check('matching spore grows +1', res.growLen === 4, res);
  check('wrong spore shrinks -1', res.shrinkLen === 3, res);
  check('wrong spore at length 1 never kills', res.len1WrongSpore.len === 1 && res.len1WrongSpore.lives === res.len1WrongSpore.livesBefore && res.len1WrongSpore.state === 'alive', res.len1WrongSpore);
  check('shooting does not shorten the shooter', res.shoot.fired && res.shoot.len === 7 && res.shoot.activeShots === 1, res.shoot);
  check('even a 1-segment player can shoot during Free Fire (no cost)', res.shoot1.fired && res.shoot1.len === 1 && res.shoot1.state === 'alive', res.shoot1);
  check('shot cooldown prevents spam', res.cooldown.a && !res.cooldown.b && res.cooldown.len === 4, res.cooldown);

  // projectile travel + damage
  const pr = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes;
    d.clearSpores();
    blue.lives = 4;
    d.setBody(blue, [[17, 3], [16, 3], [15, 3], [14, 3], [13, 3], [12, 3]], 1); // target ahead of red, moving away
    blue.invMs = 0;
    d.setBody(red, [[8, 3], [7, 3], [6, 3], [5, 3]], 1);
    red.shotCd = 0;
    (red.freeFireMs = 1e6, d.fire(red));
    d.setBody(red, [[5, 20], [4, 20], [3, 20]], 1); // move shooter out of the way
    // advance only shots: freeze snakes by marking them respawn-ish? just step time small amounts
    const before = blue.body.length;
    let hit = false, t = 0;
    while (t < 900) {
      d.advance(16.7); t += 16.7;
      if (blue.body.length < before || blue.state !== 'alive') { hit = true; break; }
    }
    return { hit, before, after: blue.body.length, blueState: blue.state, ms: Math.round(t) };
  });
  check('projectile travels and hits', pr.hit, pr);
  const sev = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes; d.clearSpores(); d.shots.forEach((s) => (s.active = false));
    const col = 30;
    const cells = []; for (let k = 0; k < 11; k++) cells.push([col, 12 - k]);   // head at (30,12), tail at (30,2)
    blue.invMs = 0; blue.lives = 4; d.setBody(blue, cells, 2);
    // shoot along row 7: that's body index 5 -> head + segments 1..4 remain
    d.setBody(red, [[24, 7], [23, 7], [22, 7]], 1); red.shotCd = 0; (red.freeFireMs = 1e6, d.fire(red));
    d.setBody(red, [[3, 22], [2, 22], [1, 22]], 1);
    let t = 0; while (t < 800 && blue.body.length === 11) { d.setBody(blue, cells, 2); d.advance(16); t += 16; }
    const body = blue.body.map((b) => b.x + ',' + b.y);
    const loose = d.spores.filter((sp) => sp.active && sp.color === 'blue' && sp.x === col && sp.y <= 7).map((sp) => sp.y).sort((a, b) => a - b);
    const anySpores = d.spores.filter((sp) => sp.active && sp.x === col && sp.y <= 7).length;
    const shotsLeft = d.shots.filter((s) => s.active).length;
    return { len: blue.body.length, body, lives: blue.lives, loose, anySpores, shotsLeft, t };
  });
  const keptYs = sev.body.map((b) => +b.split(',')[1]);
  check('a body shot severs at the struck segment (head side kept)', sev.len >= 4 && sev.len <= 6 && keptYs.every((y) => y > 7) && sev.lives === 4, sev);
  check('destroyed segments leave no spores behind', sev.loose.length === 0 && sev.anySpores === 0, sev);
  check('one projectile hits once (it disappears)', sev.shotsLeft === 0, sev);

  // Free Fire destroys from the hit to the tail: 20 long, hit on segment 8 -> 7 left; near-tail hits take less
  const ff = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(1); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.freeze(yellow); d.freeze(green); d.powerupTimer = 1e9;
    const col = 30; const cells = []; for (let k = 0; k < 20; k++) cells.push([col, 24 - k]);   // head (30,24) .. tail (30,5)
    const shoot = (row) => {
      d.clearSpores(); d.shots.forEach((s) => (s.active = false));
      red.invMs = 0; red.immuneMs = 0; d.setBody(red, cells, 0);
      d.setBody(blue, [[22, row], [21, row], [20, row]], 1); blue.invMs = 0; blue.shotCd = 0; blue.freeFireMs = 1e6;
      const blen = blue.body.length; d.fire(blue);
      d.setBody(blue, [[3, 1], [2, 1], [1, 1]], 1);
      let t = 0; while (t < 800 && red.body.length === 20) { d.setBody(red, cells, 0); d.advance(16); t += 16; }
      const spores = d.spores.filter((sp) => sp.active && sp.x === col && sp.y <= row).length;
      return { len: red.body.length, lives: red.lives, spores, shooterLen: blen };
    };
    for (let i = 0; i < 25; i++) d.collectScore();
    const score0 = d.phaseSpores, total0 = d.totalScore;
    const near = shoot(24 - 7);           // segment 8 from the head
    const score1 = d.phaseSpores, total1 = d.totalScore;
    const tail = shoot(24 - 17);          // segment 18
    // the cut-off cells are empty: walking a head through them collects nothing
    d.clearSpores(); d.setBody(blue, [[col - 1, 10], [col - 2, 10], [col - 3, 10]], 1); const bl = blue.body.length; d.advance(400);
    return { near, tail, score0, score1, total0, total1, blueGrew: blue.body.length - bl, shotLeftSpores: d.spores.filter((sp) => sp.active).length };
  });
  check('Free Fire: 20 long, hit on segment 8 -> segments 1–7 kept, 8–20 destroyed, no life lost', ff.near.len === 7 && ff.near.lives === 4, ff.near);
  check('destroyed segments never become spores', ff.near.spores === 0 && ff.tail.spores === 0, ff);
  check('a hit near the head destroys more than one near the tail', ff.tail.len === 17 && (20 - ff.near.len) > (20 - ff.tail.len), ff);
  check('getting shot never takes away earned score', ff.score1 === ff.score0 && ff.total1 === ff.total0, ff);
  check('nothing to collect where the tail was', ff.blueGrew <= 0, ff);

  // projectile hitting a length-1 target costs a life
  const p1 = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes;
    d.shots.forEach((s) => (s.active = false));
    blue.lives = 3; blue.invMs = 0;
    d.setBody(blue, [[14, 9]], 0);
    d.setBody(red, [[9, 9], [8, 9], [7, 9]], 1); red.shotCd = 0;
    (red.freeFireMs = 1e6, d.fire(red));
    d.setBody(red, [[5, 20], [4, 20], [3, 20]], 1);
    let t = 0; while (t < 400 && blue.state === 'alive') { if (blue.body.length) { blue.body[0].x = 14; blue.body[0].y = 9; d.rebuildOcc(); } d.advance(16.7); t += 16.7; }
    return { lives: blue.lives, state: blue.state };
  });
  check('projectile on a 1-segment rival costs a life', p1.lives === 2 && p1.state === 'respawn', p1);

  // projectile stops at the ring obstacle
  const po = await page.evaluate(() => {
    const d = G.debug; const [red] = d.snakes; d.setRingImmediate(true);
    d.shots.forEach((s) => (s.active = false));
    // row 13 = center row, x=12 heading right: ring at x 14..15? (gap rows are |dy|<=1 so use row 9)
    d.setBody(red, [[10, 9], [9, 9], [8, 9]], 1); red.shotCd = 0;
    (red.freeFireMs = 1e6, d.fire(red));
    let t = 0, maxX = 0; while (t < 800 && d.shots.some((s) => s.active)) { d.advance(16.7); t += 16.7; d.shots.forEach((s) => { if (s.active) maxX = Math.max(maxX, s.x); }); }
    let firstObstacle = -1; for (let x = 11; x < 41; x++) if (d.OBSTACLE[9 * 41 + x]) { firstObstacle = x; break; }
    return { maxX, firstObstacle, active: d.shots.some((s) => s.active) };
  });
  check('projectile stops at ring obstacle', !po.active && po.maxX < po.firstObstacle, po);

  // lives, respawn, invincibility
  const lr = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes;
    d.shots.forEach((s) => (s.active = false));
    red.lives = 4;
    d.setBody(red, [[10, 0], [9, 0], [8, 0]], 0); // facing up into top wall at x=10 (not a gate)
    d.tick();
    const afterWall = { lives: red.lives, state: red.state };
    d.advance(d.CONST.RESPAWN_DELAY_MS + 50);
    const afterRespawn = { state: red.state, inv: red.invMs > 0, len: red.body.length, head: red.body[0] };
    return { afterWall, afterRespawn };
  });
  check('wall costs a life, then respawn timer', lr.afterWall.lives === 3 && lr.afterWall.state === 'respawn', lr);
  check('respawns with invincibility and start length', lr.afterRespawn.state === 'alive' && lr.afterRespawn.inv && lr.afterRespawn.len === 3, lr);

  // invincible = collision protection
  const inv = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes;
    red.invMs = 2000; red.lives = 3; blue.lives = 4; blue.invMs = 0;
    d.setBody(blue, [[12, 20], [13, 20], [14, 20], [15, 20], [16, 20], [17, 20]], 3);
    d.setBody(red, [[14, 18], [14, 17]], 2); // red moves down into (14,19) then (14,20) blue body
    d.tick(); d.tick();
    return { redLives: red.lives, redState: red.state, blueLives: blue.lives };
  });
  check('invincible snakes pass through without combat', inv.redLives === 3 && inv.redState === 'alive' && inv.blueLives === 4, inv);

  // combat rules
  const cb = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes; const out = {};
    // longer wins: red len 6 hits blue (len 3) body
    red.invMs = 0; blue.invMs = 0; red.lives = 4; blue.lives = 4;
    d.setBody(blue, [[10, 22], [11, 22], [12, 22]], 3);
    d.setBody(red, [[11, 21], [11, 20], [11, 19], [11, 18], [11, 17], [11, 16]], 2);
    d.tick();
    out.longer = { redLives: red.lives, redLen: red.body.length, blueLives: blue.lives, blueState: blue.state };
    // tie: both lose a life
    blue.state = 'alive'; blue.invMs = 0; red.invMs = 0; red.lives = 4; blue.lives = 4;
    d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1);
    d.setBody(blue, [[7, 15], [8, 15], [9, 15]], 3);
    d.tick();
    out.tie = { red: red.lives, blue: blue.lives };
    // shorter attacker loses
    red.lives = 4; blue.lives = 4;
    d.setBody(red, [[5, 15], [4, 15]], 1);
    d.setBody(blue, [[6, 13], [6, 14], [6, 15], [6, 16], [6, 17]], 0);
    red.invMs = 0; blue.invMs = 0;
    d.tick();
    out.shorter = { red: red.lives, blue: blue.lives, blueLen: blue.body.length };
    // winner shrink never drops below 1 nor costs a life: red len 3 vs blue len 2
    red.lives = 4; blue.lives = 4;
    d.setBody(red, [[20, 22], [19, 22], [18, 22]], 1);
    d.setBody(blue, [[21, 21], [21, 20]], 2);
    red.invMs = 0; blue.invMs = 0;
    d.tick();
    out.minShrink = { red: red.lives, redLen: red.body.length, redState: red.state, blue: blue.lives };
    return out;
  });
  check('longer wins: loser -1 life', cb.longer.blueLives === 3 && cb.longer.blueState === 'respawn', cb.longer);
  check('longer wins: winner keeps lives, loses loser length', cb.longer.redLives === 4 && cb.longer.redLen === 3, cb.longer);
  check('equal length: both lose a life (once)', cb.tie.red === 3 && cb.tie.blue === 3, cb.tie);
  check('shorter attacker loses a life', cb.shorter.red === 3 && cb.shorter.blue === 4 && cb.shorter.blueLen === 3, cb.shorter);
  check('winner shrink floors at 1, no life lost', cb.minShrink.red === 4 && cb.minShrink.redLen === 1 && cb.minShrink.redState === 'alive' && cb.minShrink.blue === 3, cb.minShrink);

  // power-up +3 and respawn
  const pw = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes;
    d.freeze(blue);
    red.lives = 4; red.invMs = 0;
    d.setBody(red, [[d.CX, d.CY + 2], [d.CX, d.CY + 3], [d.CX, d.CY + 4]], 0);
    const avail0 = d.powerAvailable;
    d.tick(); d.tick();
    const len = red.body.length, avail1 = d.powerAvailable;
    d.setBody(red, [[3, 10], [2, 10], [1, 10]], 2);
    red.invMs = 1e9; // keep it safe while time passes
    d.snakes.forEach((s) => { if (s !== red) d.freeze(s); });
    let t = 0; while (t < d.CONST.POWER_RESPAWN_MS - 1000) { d.setBody(red, [[3, 10], [2, 10], [1, 10]], 2); d.advance(100); t += 100; }
    const stillGone = !d.powerAvailable;
    t = 0; while (t < 1500) { d.setBody(red, [[3, 10], [2, 10], [1, 10]], 2); d.advance(100); t += 100; }
    return { avail0, len, avail1, stillGone, back: d.powerAvailable };
  });
  check('power-up grants +3', pw.avail0 && pw.len === 6 && !pw.avail1, pw);
  check('power-up respawns after ~20s', pw.stillGone && pw.back, pw);

  // ring obstacle: bounce (no death), and reachability only via gaps
  const ring = await page.evaluate(() => {
    const d = G.debug; const [red] = d.snakes; d.setRingImmediate(true);
    red.invMs = 0; red.lives = 4;
    // heading right on row 9 toward ring (row 9 => dy=-4, not a gap row)
    let x0 = 11, firstObs = -1; for (let x = x0; x < 41; x++) if (d.OBSTACLE[9 * 41 + x]) { firstObs = x; break; }
    d.setBody(red, [[firstObs - 1, 9], [firstObs - 2, 9], [firstObs - 3, 9]], 1);
    d.tick();
    const afterBounce = { lives: red.lives, state: red.state, head: { ...red.body[0] }, dir: red.dir };
    // repeated bounces: ride into ring several ticks, should never die or overlap obstacle
    let insideObstacle = false;
    for (let i = 0; i < 30; i++) { d.tick(); if (red.state === 'alive' && d.OBSTACLE[red.body[0].y * 41 + red.body[0].x]) insideObstacle = true; }
    // BFS: interior reachable only through gap cells
    const COLS = 41, ROWS = 27, CX = d.CX, CY = d.CY;
    const inside = (x, y) => Math.hypot(x - CX, y - CY) < 4.55;
    const seen = new Uint8Array(COLS * ROWS); const q = [[0, 0]]; seen[0] = 1; let enteredViaGap = true, reachedCenter = false;
    while (q.length) {
      const [x, y] = q.shift();
      if (x === CX && y === CY) reachedCenter = true;
      for (let dd = 0; dd < 4; dd++) {
        const n = d.stepIdx(x, y, dd); if (n < 0 || d.OBSTACLE[n] || seen[n]) continue;
        const nx = n % COLS, ny = (n / COLS) | 0;
        if (inside(nx, ny) && !inside(x, y) && !(Math.abs(nx - CX) <= 1 || Math.abs(ny - CY) <= 1)) enteredViaGap = false;
        seen[n] = 1; q.push([nx, ny]);
      }
    }
    // symmetry of ring
    let symmetric = true;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const v = d.OBSTACLE[y * COLS + x];
      const mx = 2 * CX - x, my = 2 * CY - y;
      if (mx >= 0 && mx < COLS && v !== d.OBSTACLE[y * COLS + mx]) symmetric = false;
      if (my >= 0 && my < ROWS && v !== d.OBSTACLE[my * COLS + x]) symmetric = false;
    }
    return { firstObs, afterBounce, insideObstacle, enteredViaGap, reachedCenter, symmetric };
  });
  check('ring bounce does not kill', ring.afterBounce.lives === 4 && ring.afterBounce.state === 'alive' && ring.afterBounce.dir !== 1, ring.afterBounce);
  check('snake never occupies an obstacle cell', !ring.insideObstacle, ring);
  check('center reachable, only through the 4 openings', ring.reachedCenter && ring.enteredViaGap, ring);
  check('ring is symmetric', ring.symmetric, ring);

  // enter and leave ring
  const el = await page.evaluate(() => {
    const d = G.debug; const [red] = d.snakes; red.invMs = 0; red.lives = 4;
    d.setBody(red, [[d.CX, d.CY - 8], [d.CX, d.CY - 9], [d.CX, d.CY - 10]], 2);
    let reachedCenter = false; for (let i = 0; i < 9; i++) { d.tick(); if (red.body[0].x === d.CX && red.body[0].y === d.CY) reachedCenter = true; }
    for (let i = 0; i < 9; i++) d.tick();
    return { reachedCenter, y: red.body[0].y, state: red.state };
  });
  check('can enter the ring through a gap', el.reachedCenter, el);
  check('can leave the ring through the opposite gap', el.state === 'alive' && el.y > d_CY_plus(), el);
  function d_CY_plus() { return 13 + 6; }

  // wrapping
  const wr = await page.evaluate(() => {
    const d = G.debug; const [red] = d.snakes; red.invMs = 0; red.lives = 4;
    d.setBody(red, [[0, 5], [1, 5], [2, 5]], 3); d.tick();
    const left = { ...red.body[0] };
    d.setBody(red, [[40, 5], [39, 5], [38, 5]], 1); d.tick();
    const right = { ...red.body[0] };
    d.setBody(red, [[d.CX, 0], [d.CX, 1], [d.CX, 2]], 0); d.tick();
    const gateTop = { ...red.body[0] }, gateState = red.state;
    return { left, right, gateTop, gateState };
  });
  check('left edge wraps to right', wr.left.x === 40 && wr.left.y === 5, wr);
  check('right edge wraps to left', wr.right.x === 0 && wr.right.y === 5, wr);
  check('top gate wraps to bottom', wr.gateTop.y === 26 && wr.gateState === 'alive', wr);

  // reversing (180°) is allowed and safe
  const turn = await page.evaluate(() => {
    const d = G.debug; const [red] = d.snakes; red.invMs = 0; red.lives = 4; d.clearSpores();
    const cells = []; for (let k = 0; k < 8; k++) cells.push([12 - k, 10]);
    d.setBody(red, cells, 1);
    const before = red.body.length;
    d.queueTurn(3);
    const heads = [];
    let adjacentOk = true, uniqueSegs = true;
    for (let i = 0; i < 12; i++) {
      const h0 = { ...red.body[0] };
      d.tick();
      const h1 = red.body[0];
      heads.push(h1.x + ',' + h1.y);
      if (Math.abs(h1.x - h0.x) + Math.abs(h1.y - h0.y) !== 1) adjacentOk = false; // one cell per tick (no teleport)
      for (let k = 1; k < red.body.length; k++) { const a = red.body[k - 1], b2 = red.body[k]; if (Math.abs(a.x - b2.x) + Math.abs(a.y - b2.y) > 1) adjacentOk = false; }
      if (red.body.some((b2, idx) => red.body.indexOf(b2) !== idx)) uniqueSegs = false;
    }
    const after = { len: red.body.length, state: red.state, lives: red.lives, dir: red.dir, head: { ...red.body[0] } };
    // body straightened out behind the head, no overlap
    const set = new Set(red.body.map((b2) => b2.x + ',' + b2.y));
    d.queueTurn(0); d.queueTurn(3); d.tick(); const d1 = red.dir; d.tick(); const d2 = red.dir;
    return { before, after, adjacentOk, uniqueSegs, straight: set.size === red.body.length, d1, d2, heads };
  });
  check('reversing 180° does not kill', turn.after.state === 'alive' && turn.after.lives === 4 && turn.after.dir === 3, turn.after);
  check('reversing keeps every segment (no loss/duplication)', turn.after.len === turn.before && turn.uniqueSegs, turn);
  check('reversing moves smoothly (no teleport, body stays connected)', turn.adjacentOk, turn.heads);
  check('body unfolds behind the head after reversing', turn.straight, turn);
  check('quick turns are buffered over ticks', turn.d1 === 0 && turn.d2 === 3, turn);

  check('no runtime errors (mechanics)', errors.length === 0, errors);
  await ctx.close();
}


// ---------------------------------------------------------------------------
console.log('\nPhases & Boredom');
{
  const { page, ctx, errors } = await newPage();
  const cfg = await page.evaluate(() => {
    const d = G.debug; const out = {};
    const rs = []; for (let r = 1; r <= 40; r++) rs.push(d.roundSettings(r));
    out.r = rs.slice(0, 8).map((x) => ({ ai: x.aiLevel, name: x.ai.name, tick: x.tickMs, bombs: x.bombs.enabled, rad: +x.bombs.radius.toFixed(2), every: x.bombs.intervalMs, max: x.bombs.maxActive, cd: x.bombs.countdownMs }));
    const area = d.COLS * d.ROWS;
    out.maxFrac = Math.max(...rs.map((x) => Math.PI * x.bombs.radius ** 2 / area));
    out.monotonic = rs.every((x, i) => i === 0 || (x.aiLevel >= rs[i - 1].aiLevel && x.tickMs <= rs[i - 1].tickMs && x.bombs.radius >= rs[i - 1].bombs.radius && x.bombs.intervalMs <= rs[i - 1].bombs.intervalMs));
    out.minTick = Math.min(...rs.map((x) => x.tickMs));
    out.escapeOk = rs.every((x) => !x.bombs.enabled || x.bombs.countdownMs >= (Math.ceil(x.bombs.radius) + 1) * x.tickMs + 1000);
    out.ring = rs.map((x) => x.ring);
    out.goal1 = rs[0].goal;
    out.p10 = { name: d.roundSettings(10).ai.name, ai: d.roundSettings(10).aiLevel }; out.p9 = { ai: d.roundSettings(9).aiLevel };
    for (let o = 0; o <= 30; o++) { const x = d.roundSettings(10, o); if (Math.PI * x.bombs.radius ** 2 / area > out.maxFrac) out.maxFrac = Math.PI * x.bombs.radius ** 2 / area; if (x.bombs.countdownMs < (Math.ceil(x.bombs.radius) + 1) * x.tickMs + 1000) out.escapeOk = false; }
    return out;
  });
  const [r1, r2, r3, r4, r5] = cfg.r;
  console.log('   ', JSON.stringify(cfg.r.map((x) => [x.tick, +x.ai.toFixed(2), x.bombs ? `${x.max}x r${x.rad} every ${x.every / 1000}s cd ${x.cd / 1000}s` : '-'])));
  check('phase 1: no ring, no bombs, gentlest AI, goal 15', !cfg.ring[0] && !r1.bombs && r1.ai === 0 && r1.tick === 135 && cfg.goal1 === 15, { r1, ring: cfg.ring[0], goal: cfg.goal1 });
  check('phase 2: ring returns, still no bombs, slightly harder', cfg.ring[1] && !r2.bombs && r2.ai > r1.ai, r2);
  check('phase 3: Boredom starts with a generous countdown', r3.bombs && r3.cd >= 5000 && r3.max === 1, r3);
  check('phases 4–5 ramp gently (harder, a bit faster)', r4.ai > r3.ai && r5.ai > r4.ai && r4.tick <= r3.tick && r5.tick < r3.tick, { r3, r4, r5 });
  check('Phase 10 is the hardest phase', cfg.p10.ai > cfg.p9.ai && cfg.p10.name === 'Final', cfg);
  check('scaling is monotonic through phase 40 and capped', cfg.monotonic && cfg.minTick >= 80, cfg.minTick);
  check('a bomb never exceeds 20% of the arena', cfg.maxFrac <= 0.2 + 1e-9, cfg.maxFrac);
  check('every countdown leaves time to escape', cfg.escapeOk);

  // Round 1 in play: no bombs ever
  const noBombs = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setAutopilot(true); d.startMatch(); d.skipCountdown();
    let seen = 0, t = 0, reached = 1; while (t < 240000 && d.state === 'playing') { d.advance(200); t += 200; reached = Math.max(reached, d.round); if (d.round < 3) seen += d.bombs.filter((b) => b.active && !b.owner).length; }
    d.setAutopilot(false);
    return { seen, reached };
  });
  check('no Boredom in phases 1–2', noBombs.seen === 0 && noBombs.reached >= 2, noBombs);

  // Round 2 in play: bombs appear, respect max active, never overlap, inside arena
  const r2play = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(3); d.setAutopilot(true); d.startMatch(); d.skipCountdown();
    let firstAt = -1, maxActive = 0, overlap = false, outOfBounds = false, maxR = 0, t = 0;
    while (t < 60000 && d.state === 'playing') {
      d.advance(100); t += 100;
      const live = d.bombs.filter((b) => b.active && b.timer > 0 && !b.owner);
      if (live.length && firstAt < 0) firstAt = t;
      maxActive = Math.max(maxActive, live.length);
      for (const b of live) {
        maxR = Math.max(maxR, b.r);
        if (b.x - b.r < -0.5 || b.x + b.r > d.COLS - 0.5 || b.y - b.r < -0.5 || b.y + b.r > d.ROWS - 0.5) outOfBounds = true;
        for (const o of live) if (o !== b && Math.hypot(o.x - b.x, o.y - b.y) < o.r + b.r) overlap = true;
      }
    }
    d.setAutopilot(false);
    return { firstAt, maxActive, overlap, outOfBounds, maxR, allowed: d.settings.bombs.maxActive, round: d.round };
  });
  check('phase 3 spawns Boredom after the quiet start', r2play.firstAt >= 5000 && r2play.firstAt < 30000, r2play);
  check('bombs respect max active, stay in arena, never overlap', r2play.maxActive <= r2play.allowed && !r2play.overlap && !r2play.outOfBounds, r2play);

  // Detonation: inside dies, outside survives, body tail inside is cut
  const det = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(3); d.setNoAI(true); d.startMatch(); d.skipCountdown();
    const [red, blue, yellow, green] = d.snakes; d.clearBombs(); d.bombTimer = 1e9; d.clearSpores();
    d.freeze(green); d.freeze(yellow);
    red.invMs = 0; blue.invMs = 0; red.lives = 4; blue.lives = 4;
    // red head inside a bomb about to go off (head will still be inside after one step)
    d.setBody(red, [[10, 13], [9, 13], [8, 13]], 1);
    // blue entirely outside it
    d.setBody(blue, [[30, 22], [31, 22], [32, 22]], 3);
    d.spawnBomb(11, 13, 3, 60);
    d.advance(120);
    const inside = { lives: red.lives, state: red.state };
    const outside = { lives: blue.lives, state: blue.state, len: blue.body.length };
    // tail-only inside: head escapes, body inside is blown off
    d.clearBombs();
    d.setBody(blue, [[30, 10], [29, 10], [28, 10], [27, 10], [26, 10], [25, 10]], 1);
    d.spawnBomb(25.5, 10, 2, 40);
    d.advance(60);
    const tail = { lives: blue.lives, len: blue.body.length, state: blue.state };
    // temporary invincibility (A) and the spawn shield both protect
    d.clearBombs(); green.lives = 4; d.setBody(green, [[20, 22], [19, 22], [18, 22], [17, 22], [16, 22]], 1); green.invMs = 0; green.immuneMs = 5000;
    d.spawnBomb(19, 22, 3, 40); d.advance(60);
    const inv = { lives: green.lives, len: green.body.length };
    d.clearBombs(); green.immuneMs = 0; green.invMs = 5000; d.setBody(green, [[20, 22], [19, 22], [18, 22]], 1);
    d.spawnBomb(19, 22, 3, 40); d.advance(60);
    inv.shieldLives = green.lives;
    d.setNoAI(false);
    return { inside, outside, tail, inv };
  });
  check('player inside Boredom at detonation loses a life', det.inside.lives === 3 && det.inside.state === 'respawn', det.inside);
  check('player outside the circle survives untouched', det.outside.lives === 4 && det.outside.state === 'alive' && det.outside.len === 3, det.outside);
  check('head outside, tail inside: only the tail is blown off', det.tail.lives === 4 && det.tail.state === 'alive' && det.tail.len < 6 && det.tail.len >= 1, det.tail);
  check('immunity protects from Boredom (no life or length lost)', det.inv.lives === 4 && det.inv.len === 5, det.inv);
  check('spawn shield protects from Boredom', det.inv.shieldLives === 4, det.inv);

  // AI escapes Boredom when it has time
  const esc = await page.evaluate(() => {
    const d = G.debug; let survived = 0; const trials = 30;
    for (let i = 0; i < trials; i++) {
      d.chooseColor('red'); d.setRound(3); d.setNoAI(false); d.startMatch(); d.skipCountdown();
      const [red, blue, yellow, green] = d.snakes; d.clearBombs(); d.bombTimer = 1e9;
      d.freeze(red); d.freeze(yellow); d.freeze(green); d.clearSpores();
      blue.invMs = 0; blue.lives = 4;
      d.setBody(blue, [[10, 20], [11, 20], [12, 20], [13, 20]], 3);
      d.spawnBomb(10, 20, 4, d.settings.bombs.countdownMs);
      d.advance(d.settings.bombs.countdownMs + 300);
      if (blue.lives === 4) survived++;
    }
    return { survived, trials };
  });
  check('AI escapes Boredom when it has time', esc.survived / esc.trials >= 0.9, esc);

  // Death -> new game returns to a clean Round 1
  const reset = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(6); d.startMatch(); d.skipCountdown();
    const before = { round: d.round, ai: d.settings.aiLevel, tick: d.tickMs };
    d.spawnBomb(20, 13, 4, 3000);
    const [red] = d.snakes; red.lives = 1; red.invMs = 0;
    d.setBody(red, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); // into the wall: last life
    d.advance(50);
    const outScreen = d.screen;
    d.action('newgame');
    return { before, outScreen, after: { round: d.round, ai: d.settings.aiLevel, tick: d.tickMs, bombs: d.bombs.filter((b) => b.active).length, state: d.state, bombsEnabled: d.settings.bombs.enabled } };
  });
  check('losing the last life ends the run (game over screen)', reset.outScreen === 'out', reset);
  check('new game resets to Phase 1 with base AI, speed, no bombs', reset.after.round === 1 && reset.after.ai === 0 && reset.after.tick === 135 && reset.after.bombs === 0 && !reset.after.bombsEnabled, reset);
  check('phase 6 was harder & faster before reset', reset.before.ai > 0 && reset.before.tick < 135, reset.before);

  // human death clears active bombs
  const hd = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(3); d.startMatch(); d.skipCountdown();
    d.spawnBomb(20, 13, 3, 4000); const had = d.bombs.filter((b) => b.active).length;
    const [red] = d.snakes; red.invMs = 0; d.setBody(red, [[10, 0], [9, 0], [8, 0]], 0); d.tick();
    return { had, after: d.bombs.filter((b) => b.active).length };
  });
  check('player death clears active bombs', hd.had === 1 && hd.after === 0, hd);

  // Quit run resets the round
  const quit = await page.evaluate(() => { const d = G.debug; d.chooseColor('red'); d.setRound(4); d.startMatch(); d.pause(); d.action('quit'); return { round: d.round, tick: d.tickMs }; });
  check('quitting mid-run resets to Phase 1', quit.round === 1 && quit.tick === 135, quit);

  // Z pause: true freeze, no jump on resume
  await page.evaluate(() => { const d = G.debug; d.chooseColor('red'); d.setRound(5); d.startMatch(); d.skipCountdown(); d.snakes[0].invMs = 1e9; d.spawnBomb(30, 13, 3, 6000); });
  await page.waitForTimeout(300);
  await page.keyboard.press('KeyZ');
  const snap = async () => page.evaluate(() => { const d = G.debug; return { state: d.state, bomb: d.bombs.find((b) => b.active)?.timer, heads: d.snakes.map((s) => s.body[0] ? s.body[0].x + ',' + s.body[0].y : '-').join('|'), shots: d.shots.filter((s) => s.active).map((s) => s.x + ',' + s.y).join('|'), round: d.round, bombTimer: Math.round(d.bombTimer), pausedLabel: document.querySelector('.ag-pausedim.ag-show b')?.textContent, btn: document.querySelector('.ag-pausebtn').textContent }; });
  const p1 = await snap();
  await page.waitForTimeout(1500);
  const p2 = await snap();
  check('Z pauses with a PAUSED indicator and RESUME button', p1.state === 'paused' && p1.pausedLabel === 'PAUSED' && /RESUME/.test(p1.btn), p1);
  check('everything frozen while paused (bombs, movement, timers, round)', p1.bomb === p2.bomb && p1.heads === p2.heads && p1.shots === p2.shots && p1.round === p2.round && p1.bombTimer === p2.bombTimer, { p1, p2 });
  await page.keyboard.press('KeyZ');
  await page.waitForTimeout(200);
  const p3 = await snap();
  check('Z resumes without jumping ahead', p3.state === 'playing' && p1.bomb - p3.bomb > 50 && p1.bomb - p3.bomb < 600, { before: p1.bomb, after: p3.bomb });

  // screenshot of Boredom
  await page.evaluate(() => { const d = G.debug; d.clearBombs(); d.spawnBomb(12, 13, 4, 5000); d.spawnBomb(30, 8, 6, 2600); d.spawnBomb(31, 20, 3, 1200); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'boredom.png') });
  check('no runtime errors (phases & Boredom)', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nNo starting-phase selection');
{
  const { page, ctx, errors } = await newPage();
  const none = await page.evaluate(() => { const d = G.debug; d.chooseColor('red'); return { round: d.round, picker: !!document.querySelector('[data-step], .ag-roundsel'), state: d.state }; });
  check('no phase picker anywhere; color goes straight to Phase 1', none.round === 1 && !none.picker && none.state === 'countdown', none);
  check('no runtime errors (no picker)', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nPhases, scoring & power-ups');
{
  const { page, ctx, errors } = await newPage();
  const noSlider = await page.evaluate(() => !document.querySelector('.ag-mode, .ag-slider') && !/EASY|MEDIUM|HARD/.test(document.querySelector('.ag-overlay').innerText));
  check('difficulty selection is gone', noSlider);
  await page.click('.ag-pick[data-color="red"]');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3300);
  const p1 = await page.evaluate(() => {
    const d = G.debug;
    const red = d.snakes[0]; red.invMs = 1e9;
    const out = { ring: Array.from(d.OBSTACLE).some(Boolean), round: d.round, counter: document.querySelector('.ag-counter b').textContent, goal: document.querySelector('.ag-counter small').textContent, scoreShown: !!document.querySelector('.ag-score') };
    d.setNoAI(true); d.clearSpores();
    const eat = () => { d.setBody(red, [[5, 15], [4, 15], [3, 15]].concat(red.body.slice(3).map((b) => [b.x, b.y])), 1); d.placeSpore(6, 15, 'red'); d.tick(); };
    for (let i = 0; i < 14; i++) eat();
    out.before = { goalMet: d.goalMet, can: d.canAdvance(), spores: d.phaseSpores };
    // wrong-color spores never count
    d.setBody(red, [[5, 15], [4, 15], [3, 15]].concat(red.body.slice(3).map((b) => [b.x, b.y])), 1); d.placeSpore(6, 15, 'blue'); d.tick();
    out.wrong = { spores: d.phaseSpores, score: d.totalScore };
    eat();
    out.after = { state: d.state, screen: d.screen, spores: d.phaseSpores, score: d.totalScore, goalMet: d.goalMet, notice: document.querySelector('.ag-notice.ag-show')?.innerText.replace(/\s+/g, ' ').trim() };
    return out;
  });
  check('Phase 1 starts with counter 0 and GOAL: 15 (no separate score display)', p1.round === 1 && p1.counter === '0' && p1.goal === 'GOAL: 15' && !p1.scoreShown && !p1.ring, p1);
  check('only own-color spores count', p1.wrong.spores === 14 && p1.wrong.score === 14, p1.wrong);
  check('each spore adds exactly 1 (14 eaten = 14)', p1.before.spores === 14, p1.before);
  check('ENTER is locked before the goal', !p1.before.goalMet && !p1.before.can, p1.before);
  const indep = await page.evaluate(() => {
    const d = G.debug; const [red, blue] = d.snakes;
    const c0 = d.phaseSpores;
    // lose segments (shot by a rival) -> counter unchanged
    blue.state = 'alive'; d.setBody(blue, [[20, 22], [21, 22], [22, 22], [23, 22]], 3); blue.shotCd = 0;
    d.setBody(red, [[16, 22], [15, 22], [14, 22], [13, 22], [12, 22], [11, 22]], 2);
    red.invMs = 0; red.immuneMs = 0; (blue.freeFireMs = 1e6, d.fire(blue)); for (let i = 0; i < 20; i++) { d.setBody(red, red.body.length >= 6 ? [[16, 22], [15, 22], [14, 22], [13, 22], [12, 22], [11, 22]] : red.body.map((b) => [b.x, b.y]), 2); d.advance(16.7); }
    const afterShot = { len: red.body.length, c: d.phaseSpores };
    // lose a life -> counter unchanged
    red.lives = 3; d.setBody(red, [[10, 0], [9, 0], [8, 0]], 0); d.tick();
    const afterLife = { lives: red.lives, c: d.phaseSpores };
    d.advance(d.CONST.RESPAWN_DELAY_MS + 100); red.invMs = 1e9;
    return { c0, afterShot, afterLife, len: red.body.length };
  });
  check('losing segments does not reduce the counter', indep.afterShot.len < 6 && indep.afterShot.c === indep.c0, indep);
  check('losing a life does not reduce the counter', indep.afterLife.lives === 2 && indep.afterLife.c === indep.c0, indep);
  check('counter is independent of length (15 points, length 3 after respawn)', indep.c0 === 15 && indep.len === 3, indep);
  // Enter before goal does nothing (test on a fresh phase later); here goal is met:
  check('reaching 15 shows the bouncing notice and does NOT pause', p1.after.state === 'playing' && p1.after.screen === null && p1.after.goalMet && p1.after.notice === 'PHASE 1 COMPLETE! PRESS ENTER TO ADVANCE', p1.after);
  const anim = await page.evaluate(() => getComputedStyle(document.querySelector('.ag-notice')).animationName);
  check('notice bounces', anim === 'ag-bounce', anim);
  await page.screenshot({ path: join(shots, 'phase-complete-notice.png') });
  // keep playing: still phase 1, can keep scoring
  const keep = await page.evaluate(() => { const d = G.debug; const red = d.snakes[0]; const score0 = d.totalScore; for (let i = 0; i < 5; i++) { d.setBody(red, [[5, 15], [4, 15], [3, 15]].concat(red.body.slice(3).map((b) => [b.x, b.y])), 1); d.placeSpore(6, 15, 'red'); d.tick(); } return { round: d.round, spores: d.phaseSpores, gained: d.totalScore - score0, len: red.body.length }; });
  check('can keep playing; counter holds at the goal (total still counts)', keep.round === 1 && keep.spores === 15 && keep.gained === 5, keep);
  check('counter shows 15 after extra spores', (await page.textContent('.ag-counter b')) === '15');
  // lose a life, then advance with Enter: lives refill, spores reset, score kept
  await page.evaluate(() => { const d = G.debug; d.snakes[0].lives = 2; });
  await page.keyboard.press('Enter');
  const adv = await page.evaluate(() => { const d = G.debug; const red = d.snakes[0]; return { rivals: d.snakes.slice(1).map((s) => s.lives + ':' + s.body.length + ':' + s.state), bombs: d.bombs.filter((b) => b.active).length, round: d.round, spores: d.phaseSpores, score: d.totalScore, lives: red.lives, len: red.body.length, notice: !!document.querySelector('.ag-notice.ag-show'), counter: document.querySelector('.ag-counter b').textContent, goal: document.querySelector('.ag-counter small').textContent, state: d.state }; });
  check('ENTER advances to Phase 2', adv.round === 2 && adv.state === 'playing', adv);
  check('phase counter resets to 0 with GOAL: 30', adv.spores === 0 && adv.counter === '0' && adv.goal === 'GOAL: 30', adv);
  check('lives restored to the maximum', adv.lives === 4, adv);
  check('new phase resets the player to starting length; notice gone', adv.len === 3 && keep.len > 3 && !adv.notice, adv);
  check('new phase resets every rival to full lives and starting length', adv.rivals.every((r) => r === '4:3:alive') && adv.bombs === 0, adv);
  await page.keyboard.press('Enter');
  check('ENTER does nothing before the new goal', (await page.evaluate(() => G.debug.round)) === 2);
  const ringUp = await page.evaluate(() => { const d = G.debug; d.setNoAI(false); for (let i = 0; i < 60; i++) d.tick(); let underSnake = false; for (const s of d.snakes) for (const b of s.body) if (d.OBSTACLE[b.y * 41 + b.x]) underSnake = true; return { cells: Array.from(d.OBSTACLE).filter(Boolean).length, mask: Array.from(d.RING_MASK).filter(Boolean).length, underSnake }; });
  check('the ring rises in Phase 2 without trapping anyone', ringUp.cells === ringUp.mask && !ringUp.underSnake, ringUp);

  // permanent elimination within a phase; eliminating all three completes the phase
  const ko = await page.evaluate(() => {
    const d = G.debug; const [red, blue, yellow, green] = d.snakes; red.invMs = 1e9; d.setNoAI(true);
    const out = {};
    out.before = d.canAdvance();
    blue.lives = 1; blue.invMs = 0; d.setBody(blue, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(3000);
    out.oneOut = { state: blue.state, lives: blue.lives, can: d.canAdvance(), dots: document.querySelectorAll('.ag-rgroup')[0].querySelectorAll('i:not(.ag-lost)').length };
    [yellow, green].forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; });
    d.advance(300);
    out.all = { round: d.round, can: d.canAdvance(), spores: d.phaseSpores, notice: document.querySelector('.ag-notice.ag-show')?.innerText.replace(/\s+/g, ' ').trim() };
    d.advance(8000);
    out.stillOut = [blue, yellow, green].map((s) => s.state + ':' + s.lives);
    d.action('advance');
    out.next = { round: d.round, rivals: [blue, yellow, green].map((s) => s.state + ':' + s.lives) };
    d.setNoAI(false);
    return out;
  });
  check('a rival with 0 lives stays out (no respawn) and its dots empty', ko.oneOut.state === 'out' && ko.oneOut.lives === 0 && ko.oneOut.dots === 0 && !ko.oneOut.can, ko.oneOut);
  check('eliminating all three rivals completes the phase (any spore count)', !ko.before && ko.all.can && ko.all.spores < 30 && ko.all.notice === 'PHASE 2 COMPLETE! PRESS ENTER TO ADVANCE', ko.all);
  check('eliminated rivals stay out while you wait', ko.stillOut.every((r) => r === 'out:0'), ko.stillOut);
  check('next phase brings all three rivals back', ko.next.round === 3 && ko.next.rivals.every((r) => r === 'alive:4'), ko.next);

  // goals per phase and the endless final phase
  const goals = await page.evaluate(() => { const d = G.debug; const g = []; for (let r = 1; r <= 12; r++) g.push(d.roundSettings(r).goal); return g.map((x) => (Number.isFinite(x) ? x : 'inf')); });
  check('phase goals are 15…135, Phase 10 endless, no Phase 11', JSON.stringify(goals) === JSON.stringify([15, 30, 45, 60, 75, 90, 105, 120, 135, 'inf', 'inf', 'inf']), goals);
  const fin = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(9); d.startMatch(); d.skipCountdown();
    const red = d.snakes[0]; red.invMs = 1e9; d.setNoAI(true);
    for (let i = 0; i < 135; i++) d.collectScore();
    d.action('advance');
    const out = { round: d.round, counter: document.querySelector('.ag-counter b').textContent, goal: document.querySelector('.ag-counter small').textContent, notice: document.querySelector('.ag-notice.ag-show')?.innerText.replace(/\s+/g, ' ').trim(), score: d.totalScore };
    for (let i = 0; i < 400; i++) d.collectScore();
    out.can = d.canAdvance(); d.action('advance'); out.after = d.round; out.unlimited = d.phaseSpores; d.advance(300); out.counter2 = document.querySelector('.ag-counter b').textContent;
    d.advance(5600);
    out.noticeGone = !document.querySelector('.ag-notice.ag-show');
    const eff0 = d.settings.eff, cd0 = d.settings.bombs.countdownMs; d.setPhaseTime(d.BALANCE.finalRampEveryMs * 3 + 10); d.advance(20);
    out.ramp = { steps: d.overtimeSteps, eff0, eff1: d.settings.eff, cd0, cd1: d.settings.bombs.countdownMs };
    d.setNoAI(false);
    return out;
  });
  check('Phase 10 shows FINAL PHASE / SURVIVE AS LONG AS YOU CAN', fin.round === 10 && fin.notice === 'FINAL PHASE SURVIVE AS LONG AS YOU CAN', fin);
  check('Phase 10 shows GOAL: 150+ and keeps counting past it', fin.counter === '0' && fin.goal === 'GOAL: 150+' && fin.unlimited === 400 && fin.counter2 === '400', fin);
  check('no Phase 11', !fin.can && fin.after === 10, fin);
  check('the final-phase notice is one-time', fin.noticeGone, fin);
  check('Phase 10 keeps intensifying over time', fin.ramp.steps === 3 && fin.ramp.eff1 > fin.ramp.eff0 && fin.ramp.cd1 < fin.ramp.cd0, fin.ramp);

  // Phase 10 waves: clearing all three brings them back with full lives, stronger each time
  const waves = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(10); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, ...rivals] = d.snakes; red.invMs = 1e9; d.clearBombs(); d.bombTimer = 1e9;
    const ai1 = JSON.stringify(d.ai); const out = { w0: d.wave, waves: [] };
    for (let n = 0; n < 2; n++) {
      rivals.forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; });
      d.advance(300);
      const mid = { wave: d.wave, states: rivals.map((s) => s.state + ':' + s.lives), hud: document.querySelector('.ag-wave').textContent };
      d.advance(4800);
      for (let k = 0; k < 200 && !rivals.every((s) => s.state === 'alive'); k++) { d.clearSpores(); d.powerupTimer = 1e9; d.advance(10); }
      mid.after = rivals.map((s) => s.state + ':' + s.lives + ':' + s.body.length);
      mid.ai = JSON.stringify(d.ai);
      out.waves.push(mid);
    }
    out.ai1 = ai1; out.state = d.state;
    d.setRound(10); d.startMatch(); d.skipCountdown();
    out.reset = { wave: d.wave, hud: document.querySelector('.ag-wave').textContent, lens: d.snakes.slice(1).map((s) => s.body.length) };
    d.setNoAI(false);
    return out;
  });
  const [w2, w3] = waves.waves;
  check('Phase 10: clearing the rivals starts wave 2 with full lives', waves.w0 === 1 && w2.wave === 2 && w2.states.every((r) => r === 'respawn:4') && w2.hud === 'WAVE 2', waves);
  check('wave 2 rivals return longer (5 segments) after the pause', w2.after.every((r) => r === 'alive:4:5'), w2.after);
  check('wave 3 is longer again (7) and the game goes on', w3.wave === 3 && w3.after.every((r) => r === 'alive:4:7') && waves.state === 'playing', w3);
  check('each wave makes the rivals smarter', w2.ai !== waves.ai1 && w3.ai !== w2.ai, { a1: waves.ai1, a2: w2.ai, a3: w3.ai });
  check('a new game starts back at wave 1', waves.reset.wave === 1 && waves.reset.hud === '' && waves.reset.lens.every((l) => l === 3), waves.reset);

  // elimination rewards: +5 only for lives the player takes
  const kill = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(3); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.clearBombs(); d.bombTimer = 1e9; d.clearSpores(); d.powerupTimer = 1e9;
    red.invMs = 0; blue.invMs = 0; yellow.invMs = 0; green.invMs = 0;
    const out = {};
    // longer player rams blue's body -> +5
    d.setBody(blue, [[10, 22], [11, 22], [12, 22]], 3);
    d.setBody(red, [[11, 21], [11, 20], [11, 19], [11, 18], [11, 17], [11, 16]], 2);
    d.tick(); out.bump = d.phaseSpores; out.blueLives = blue.lives;
    // a second tick must not award the same elimination again
    d.tick(); out.bumpAgain = d.phaseSpores;
    // player's shot on a 1-segment rival -> +5
    d.setBody(red, [[5, 5], [4, 5], [3, 5], [2, 5]], 1); red.shotCd = 0;
    yellow.lives = 4; d.setBody(yellow, [[9, 5]], 0);
    (red.freeFireMs = 1e6, d.fire(red)); d.setBody(red, [[5, 20], [4, 20], [3, 20]], 1);
    for (let i = 0; i < 20 && yellow.state === 'alive'; i++) { if (yellow.body.length) { yellow.body[0].x = 9; yellow.body[0].y = 5; d.rebuildOcc(); } d.advance(16.7); }
    out.shot = d.phaseSpores; out.yellowLives = yellow.lives;
    // AI-vs-AI and Boredom eliminations give nothing
    green.lives = 4; green.invMs = 0; d.setBody(green, [[30, 10], [31, 10], [32, 10]], 3);
    blue.state = 'alive'; blue.lives = 4; blue.invMs = 0; d.setBody(blue, [[31, 9], [31, 8], [31, 7], [31, 6], [31, 5], [31, 4]], 2);
    d.tick(); out.aiKill = { pts: d.phaseSpores, green: green.lives };
    d.setBody(green, [[30, 20], [31, 20], [32, 20]], 3); green.invMs = 0; d.spawnBomb(30, 20, 2, 30); d.advance(60);
    out.bombKill = { pts: d.phaseSpores, green: green.lives };
    // tie: no reward
    d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); red.invMs = 0;
    yellow.state = 'alive'; yellow.invMs = 0; d.setBody(yellow, [[7, 15], [8, 15], [9, 15]], 3);
    d.tick(); out.tie = { pts: d.phaseSpores, red: red.lives, yellow: yellow.lives };
    d.setNoAI(false);
    return out;
  });
  check('taking a rival life by bumping awards +5', kill.bump === 5 && kill.blueLives === 3, kill);
  check('no duplicate reward for the same elimination', kill.bumpAgain === 5, kill);
  check('taking a rival life with a shot awards +5', kill.shot === 10 && kill.yellowLives === 3, kill);
  check('AI-vs-AI and Boredom eliminations give the player nothing', kill.aiKill.pts === 10 && kill.aiKill.green === 3 && kill.bombKill.pts === 10 && kill.bombKill.green === 2, kill);
  check('ties give no reward', kill.tie.pts === 10 && kill.tie.red < 4 && kill.tie.yellow < 4, kill.tie);

  // full moon: +3 at the center, respawns
  const moon = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, ...rest] = d.snakes; rest.forEach((s) => d.freeze(s)); red.invMs = 1e9;
    d.setBody(red, [[d.CX, d.CY + 2], [d.CX, d.CY + 3], [d.CX, d.CY + 4]], 0);
    d.tick(); d.tick();
    const len = red.body.length, gone = !d.powerAvailable, units = d.phaseSpores;
    d.setBody(red, [[3, 10], [2, 10], [1, 10]], 2);
    let t = 0; while (t < d.CONST.POWER_RESPAWN_MS + 500) { d.setBody(red, [[3, 10], [2, 10], [1, 10]], 2); d.advance(250); t += 250; }
    return { len, gone, units, back: d.powerAvailable };
  });
  check('full moon grants +3 length and +5 points', moon.len === 6 && moon.gone && moon.units === 5, moon);
  check('full moon respawns', moon.back, moon);

  // power-up mushrooms: valid random spawns, letters, frequency
  const gs = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(5); d.startMatch(); d.skipCountdown();
    d.spawnBomb(10, 13, 4, 1e9);
    const spots = new Set(); const bad = []; const types = {};
    for (let i = 0; i < 300; i++) {
      d.powerups.forEach((p) => (p.active = false));
      if (!d.spawnPowerup()) continue;
      const g = d.powerups.find((p) => p.active); spots.add(g.x + ',' + g.y); types[g.type] = (types[g.type] || 0) + 1;
      if (d.OBSTACLE[g.y * 41 + g.x] || d.RING_MASK[g.y * 41 + g.x]) bad.push('ring');
      if (g.x === d.CX && g.y === d.CY) bad.push('center');
      if (Math.hypot(g.x - 10, g.y - 13) <= 4) bad.push('bomb');
      for (const s of d.snakes) for (const b of s.body) if (b.x === g.x && b.y === g.y) bad.push('body');
    }
    d.powerups.forEach((p) => (p.active = false)); d.clearBombs();
    return { distinct: spots.size, bad: [...new Set(bad)], types, interval: d.BALANCE.powerups.intervalMs, heartInterval: d.BALANCE.hearts.intervalMs };
  });
  check('power-up mushrooms spawn at random valid spots', gs.distinct > 50 && gs.bad.length === 0, gs);
  check('all four letters (A–D) appear', ['A', 'B', 'C', 'D'].every((k) => gs.types[k] > 30), gs.types);
  check('power-ups 10% more frequent than before (30s -> ~27.3s)', Math.abs(gs.interval - 30000 / 1.1) < 1, gs.interval);
  check('hearts are much rarer than power-ups', gs.heartInterval >= gs.interval * 2, gs);
  const gt = await page.evaluate(() => {
    const d = G.debug; d.powerupTimer = 1e9; d.powerups.forEach((p) => (p.active = false)); d.advance(16);
    const t0 = d.powerups.some((p) => p.active); d.powerupTimer = 10; d.advance(50);
    return { before: t0, after: d.powerups.some((p) => p.active) };
  });
  check('power-up mushrooms appear periodically', !gt.before && gt.after, gt);

  // collecting -> inventory (not activated); Space activates in order
  const inv = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(4); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.freeze(yellow); d.freeze(green); d.clearSpores(); d.clearBombs(); d.bombTimer = 1e9; d.powerupTimer = 1e9;
    red.invMs = 0; blue.invMs = 0;
    const out = {};
    // Space with nothing stored does nothing (and can't shoot)
    d.setBody(red, [[10, 20], [9, 20], [8, 20], [7, 20]], 1);
    d.actionPress(); out.nothing = { len: red.body.length, shots: d.shots.filter((s) => s.active).length, imm: red.immuneMs };
    d.spawnPowerup('C', 11, 20); d.spawnPowerup('A', 12, 20);
    d.tick(); d.tick();
    out.collected = { inv: red.inv.join(''), ff: red.freeFireMs, imm: red.immuneMs, ui: document.querySelector('.ag-inv').innerText.replace(/\s+/g, ' ').trim(), imgs: document.querySelectorAll('.ag-inv img').length };
    d.advance(400);
    d.actionPress(); out.afterFirst = { inv: red.inv.join(''), ff: red.freeFireMs > 0 };
    // more Space presses during C: fire, never burn A
    d.setBody(red, [[10, 20], [9, 20], [8, 20], [7, 20], [6, 20]], 1); red.shotCd = 0;
    d.actionPress(); out.fire = { shots: d.shots.filter((s) => s.active).length, inv: red.inv.join(''), len: red.body.length };
    d.advance(350); d.actionPress(); d.advance(350); d.actionPress();
    out.stillA = red.inv.join('');
    out.ui2 = document.querySelector('.ag-inv').innerText.replace(/\s+/g, ' ').trim();
    // C expires after 10 s; then shooting is impossible
    d.setNoAI(true); red.invMs = 1e9;
    let t = 0; while (red.freeFireMs > 0 && t < 12000) { d.setBody(red, [[10, 20], [9, 20], [8, 20], [7, 20]], 1); d.advance(250); t += 250; }
    out.ffMs = t;
    d.shots.forEach((s) => (s.active = false));
    red.shotCd = 0; d.advance(400);
    out.noShot = d.fire(red) === false;
    return out;
  });
  check('Space with no power-up does nothing (no shooting by default)', inv.nothing.len === 4 && inv.nothing.shots === 0 && inv.nothing.imm === 0, inv.nothing);
  check('collecting stores in order and does not activate', inv.collected.inv === 'CA' && inv.collected.ff === 0 && inv.collected.imm === 0, inv.collected);
  check('inventory shows the stored power-up with a Space hint', /C · FREE FIRE/.test(inv.collected.ui) && /PRESS SPACE TO USE/.test(inv.collected.ui) && inv.collected.imgs === 2, inv.collected);
  check('Space activates the first stored power-up only', inv.afterFirst.inv === 'A' && inv.afterFirst.ff, inv.afterFirst);
  check('during Free Fire, Space fires and never uses the next power-up', inv.fire.shots >= 1 && inv.stillA === 'A', { fire: inv.fire, stillA: inv.stillA });
  check('inventory shows the active ability with a countdown', /FREE FIRE · \d+s/.test(inv.ui2) && /TAP SPACE TO FIRE/.test(inv.ui2), inv.ui2);
  check('Free Fire lasts about 10 s, then no more shooting', inv.ffMs + 700 >= 9300 && inv.ffMs + 700 <= 10500 && inv.noShot, inv);

  // A: invincibility from the inventory (rainbow, consume rivals, immune to damage, expires)
  const im = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(4); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.freeze(yellow); d.freeze(green); d.clearSpores(); d.clearBombs(); d.bombTimer = 1e9; d.powerupTimer = 1e9;
    red.invMs = 0; blue.invMs = 0; red.lives = 4; blue.lives = 4;
    d.setBody(red, [[10, 20], [9, 20], [8, 20]], 1);
    red.inv.push('A'); d.advance(400); d.actionPress();
    const granted = red.immuneMs;
    d.setBody(blue, [[14, 23], [14, 22], [14, 21], [14, 20], [14, 19], [14, 18], [14, 17], [14, 16]], 2);
    d.setBody(red, [[12, 20], [11, 20], [10, 20]], 1);
    d.tick(); d.tick();
    const bump = { red: red.lives, redLen: red.body.length, blue: blue.lives };
    blue.state = 'alive'; blue.invMs = 0; d.setBody(blue, [[20, 5], [21, 5], [22, 5], [23, 5]], 3); blue.shotCd = 0;
    d.setBody(red, [[16, 5], [15, 5], [14, 5]], 2);
    const lenBefore = red.body.length; (blue.freeFireMs = 1e6, d.fire(blue));
    d.setBody(blue, [[30, 22], [31, 22], [32, 22]], 3);
    for (let i = 0; i < 10; i++) { d.setBody(red, [[16, 5], [15, 5], [14, 5]], 2); d.advance(16.7); }
    const shot = { len: red.body.length, before: lenBefore, lives: red.lives };
    d.advance(red.immuneMs + 100);
    return { granted, bump, shot, expired: red.immuneMs === 0, dur: d.BALANCE.abilities.A.durationMs };
  });
  check('A grants 8 s of invincibility', im.granted === 8000 && im.dur === 8000, im);
  check('invincible player consumes a longer rival at no cost', im.bump.red === 4 && im.bump.redLen === 3 && im.bump.blue === 3, im.bump);
  check('invincible player takes no damage from shots', im.shot.len === im.shot.before && im.shot.lives === 4, im.shot);
  check('invincibility expires (back to normal)', im.expired, im);

  // B: persistent, player-colored proximity trap
  const bomb = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('blue'); d.setRound(4); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.freeze(yellow); d.freeze(green); d.clearSpores(); d.clearBombs(); d.bombTimer = 1e9; d.powerupTimer = 1e9;
    red.invMs = 0; blue.invMs = 0; red.lives = 4; blue.lives = 4;
    const park = () => { d.setBody(red, [[30, 4], [31, 4], [32, 4]], 3); };
    const out = {};
    blue.inv.push('B'); d.advance(400);
    d.setBody(blue, [[10, 20], [9, 20], [8, 20]], 0); park(); d.actionPress();
    const traps = () => d.bombs.filter((x) => x.active && x.trap);
    const b = traps()[0];
    out.placed = b ? { color: b.color, x: b.x, y: b.y, r: b.r, inv: blue.inv.length } : null;
    // waits: no timer, no detonation, stays put while the owner sits in it, reverses through it, then leaves
    for (let t = 0; t < 12000; t += 50) { d.setBody(blue, [[10 + (t / 50 % 3), 20], [9, 20], [8, 20]], 0); park(); d.advance(50); }
    out.afterWait = { n: traps().length, x: b.x, y: b.y, blue: blue.lives };
    d.setBody(blue, [[25, 10], [24, 10], [23, 10]], 0); d.advance(2000);
    out.ownerLeft = traps().length;
    // owner losing a life doesn't remove it
    d.loseLife(blue, null, 'test'); d.advance(4500); blue.invMs = 0;
    d.setBody(blue, [[25, 10], [24, 10], [23, 10]], 0);
    out.ownerLostLife = { n: traps().length, lives: blue.lives };
    // an invincible rival passes without setting it off
    red.lives = 4; red.invMs = 3000; d.setBody(red, [[11, 21], [12, 21], [13, 21]], 2); d.advance(100);
    out.invincible = { n: traps().length, red: red.lives };
    park(); d.advance(3200); red.invMs = 0; red.immuneMs = 0;
    // a vulnerable rival's head inside: boom, one life, +5 to the owner, trap consumed
    const pts0 = d.phaseSpores;
    d.setBody(red, [[11, 21], [12, 21], [13, 21]], 2); d.advance(50);
    out.trigger = { red: red.lives, pts: d.phaseSpores - pts0, n: traps().length };
    d.advance(1500);
    out.consumed = d.bombs.filter((x) => x.active).length;
    // two overlapping traps: one trigger takes exactly one life and leaves the other armed
    d.advance(2500); red.invMs = 0; d.setBody(blue, [[25, 10], [24, 10], [23, 10]], 0);
    d.placeTrap(blue, 10, 20); d.placeTrap(blue, 13, 20); park();
    d.advance(100);
    const r0 = red.lives;
    d.setBody(red, [[11, 20], [11, 21], [11, 22]], 3); d.advance(50);
    out.overlap = { lost: r0 - red.lives, left: traps().length };
    // a rival's trap (AI): its owner is safe, other colors (including the player) set it off
    d.advance(4000); red.invMs = 0; blue.invMs = 0; d.clearBombs();
    d.placeTrap(yellow, 20, 22); d.setBody(yellow, [[20, 22], [21, 22], [22, 22]], 2); d.advance(500);
    out.aiOwnerSafe = { n: traps().length, y: yellow.lives };
    out.pen = { blue: d.bombPenalty(20, 22, null) > 0, yellowOwn: d.bombPenalty(20, 22, yellow) };
    blue.lives = 4; blue.invMs = 0;
    const bl0 = blue.lives;
    d.setBody(yellow, [[30, 22], [31, 22], [32, 22]], 0);
    d.setBody(blue, [[21, 23], [22, 23], [23, 23]], 2); d.advance(50);
    out.aiTrapHitsPlayer = { lost: bl0 - blue.lives, n: traps().length };
    return out;
  });
  check('B places a trap in the player color at the head; B is used up', bomb.placed && bomb.placed.color === 'blue' && bomb.placed.x === 10 && bomb.placed.y === 20 && bomb.placed.r === 3.2 && bomb.placed.inv === 0, bomb.placed);
  check('the trap never goes off on its own and the owner is safe inside it', bomb.afterWait.n === 1 && bomb.afterWait.x === 10 && bomb.afterWait.blue === 4, bomb.afterWait);
  check('the trap stays when its owner moves away or loses a life', bomb.ownerLeft === 1 && bomb.ownerLostLife.n === 1 && bomb.ownerLostLife.lives === 3, bomb);
  check('an invincible rival passes without setting it off', bomb.invincible.n === 1 && bomb.invincible.red === 4, bomb.invincible);
  check('a rival entering sets it off: -1 life, +5 to the owner, trap gone', bomb.trigger.red === 3 && bomb.trigger.pts === 5 && bomb.trigger.n === 0 && bomb.consumed === 0, bomb);
  check('overlapping traps: one trigger takes one life, the other stays armed', bomb.overlap.lost === 1 && bomb.overlap.left === 1, bomb.overlap);
  check('a rival\'s trap spares its owner and catches the player', bomb.aiOwnerSafe.n === 1 && bomb.aiOwnerSafe.y === 4 && bomb.aiTrapHitsPlayer.lost === 1 && bomb.aiTrapHitsPlayer.n === 0, bomb);
  check('AI sees other colors\' traps as danger, its own as safe', bomb.pen.blue && bomb.pen.yellowOwn === 0, bomb.pen);

  // trap lifetime across the phase, spectating and new games
  const life = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('blue'); d.setRound(2); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; [red, blue, yellow, green].forEach((s) => d.freeze(s)); d.clearSpores(); d.clearBombs(); d.powerupTimer = 1e9;
    d.placeTrap(blue, 5, 5); d.placeTrap(red, 35, 20); d.placeTrap(green, 35, 5);
    const n = () => d.bombs.filter((x) => x.active && x.trap).length;
    const out = { start: n() };
    for (let i = 0; i < 30; i++) d.collectScore();
    d.advance(500); out.goal = { n: n(), can: d.canAdvance() };
    d.action('advance'); out.next = { round: d.round, n: n() };
    // Phase 10: traps stay; still there while you spectate
    d.setRound(10); d.startMatch(); d.skipCountdown(); d.setNoAI(true); d.snakes.forEach((s) => d.freeze(s));
    d.placeTrap(d.snakes[0], 4, 22); d.placeTrap(d.snakes[1], 30, 8);
    d.advance(60000); out.p10 = n();
    const me = d.snakes[1]; me.lives = 1; me.invMs = 0; d.loseLife(me, null, 'test'); d.advance(800);
    out.spectate = { screen: d.screen, n: n() };
    d.action('watch'); d.advance(500); out.watching = { screen: d.screen, n: n() };
    d.goToTitle(); out.title = n();
    return out;
  });
  check('reaching the goal keeps the traps; advancing clears every trap', life.start === 3 && life.goal.n === 3 && life.goal.can && life.next.round === 3 && life.next.n === 0, life);
  check('Phase 10 traps stay armed (60 s later)', life.p10 === 2, life);
  check('traps stay while you are out and spectating; leaving clears them', life.spectate.n === 2 && life.watching.n === 2 && life.title === 0, life);

  // AI picks up B, holds it briefly, then sets it down away from rivals
  const aiB = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('blue'); d.setRound(5); d.startMatch(); d.skipCountdown(); d.setNoAI(true); d.clearBombs();
    const y = d.snakes[2]; d.aiCollectPowerup(y, 'B'); y.bombHoldMs = 0;
    d.snakes.forEach((s) => { if (s !== y) d.setBody(s, [[s.idx * 3, 1], [s.idx * 3 + 1, 1], [s.idx * 3 + 2, 1]], 3); });
    d.setBody(y, [[20, 20], [21, 20], [22, 20]], 2); d.aiUseBomb(y);
    const t = d.bombs.find((b) => b.active && b.trap);
    return { inv: y.inv.length, color: t && t.color };
  });
  check('AI rivals set their B down as a trap', aiB.inv === 0 && aiB.color === 'yellow', aiB);

  // D: speed boost while holding Space
  const spd = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('red'); d.setRound(1); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, ...rest] = d.snakes; rest.forEach((s) => d.freeze(s)); d.clearSpores(); red.invMs = 1e9; d.powerupTimer = 1e9;
    const run = (ms) => { d.setBody(red, [[2, 10], [1, 10], [0, 10]], 1); let moved = 0; let last = red.body[0].x; for (let t = 0; t < ms; t += 16) { d.advance(16); if (red.body[0].x !== last) { moved++; last = red.body[0].x; } } return moved; };
    const normal = run(2000);
    red.inv.push('D'); d.advance(400); d.actionPress();
    d.setSpaceHeld(true); const boosted = run(2000);
    d.setSpaceHeld(false); const released = run(2000);
    return { normal, boosted, released, active: red.speedMs > 0 };
  });
  check('D speeds the player up while Space is held', spd.boosted >= spd.normal * 1.6, spd);
  check('D: releasing Space returns to normal speed', Math.abs(spd.released - spd.normal) <= 1 && spd.active, spd);

  // hearts: matching color only, +1 life (can exceed 4), no score/length change
  const hrt = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('green'); d.setRound(2); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.clearSpores(); green.invMs = 1e9; red.invMs = 1e9;
    d.setBody(green, [[10, 20], [9, 20], [8, 20]], 1);
    d.spawnHeart('red', 11, 20); d.tick();
    const wrong = { lives: green.lives, heart: d.heart.active };
    d.heart.active = false; d.spawnHeart('green', 12, 20); d.tick();
    const right = { lives: green.lives, heart: d.heart.active, len: green.body.length, pts: d.phaseSpores, hearts: document.querySelectorAll('.ag-heartrow i:not(.ag-empty)').length };
    d.heart.active = false; d.setBody(red, [[30, 5], [29, 5], [28, 5]], 1); d.spawnHeart('red', 31, 5); d.tick();
    return { wrong, right, rivalLives: red.lives };
  });
  check('hearts of another color can\'t be collected', hrt.wrong.lives === 4 && hrt.wrong.heart, hrt.wrong);
  check('matching heart gives +1 life (5 > start of 4) and updates the hearts display', hrt.right.lives === 5 && !hrt.right.heart && hrt.right.hearts === 5, hrt.right);
  check('hearts do not change length or spore points', hrt.right.len === 3 && hrt.right.pts === 0, hrt.right);
  check('rivals collect their own hearts too', hrt.rivalLives === 5, hrt);

  await page.evaluate(() => { const d = G.debug; d.chooseColor('green'); d.setRound(4); d.startMatch(); d.skipCountdown(); const g = d.snakes[3]; g.immuneMs = 6000; g.inv.push('B', 'D'); d.spawnPowerup('A', 30, 8); d.spawnPowerup('C', 8, 12); d.spawnHeart('green', 26, 20); d.spawnBomb(12, 13, 3.5, 4000); d.spawnBomb(30, 18, 3.2, 2000, d.snakes[0]); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, 'powerups.png') });

  // game over shows the score; no phase picker; restart is Phase 1 with the same color
  const go = await page.evaluate(() => { const d = G.debug; d.action('quit'); d.chooseColor('yellow'); d.setRound(4); d.startMatch(); d.skipCountdown(); for (let i = 0; i < 7; i++) d.collectScore(); const y = d.snakes[2]; y.lives = 1; y.invMs = 0; y.immuneMs = 0; d.setBody(y, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50); return { screen: d.screen, text: document.querySelector('.ag-overlay.ag-show').innerText, picker: !!document.querySelector('.ag-overlay.ag-show .ag-roundsel, .ag-overlay.ag-show [data-step]') }; });
  check('Game Over shows the final score and phase, with no phase picker', go.screen === 'out' && /Score 7/.test(go.text) && /Phase 4/.test(go.text) && !go.picker, go);
  await page.click('.ag-overlay.ag-show [data-act="newgame"]');
  const re = await page.evaluate(() => { const d = G.debug; return { round: d.round, score: d.totalScore, color: d.snakes.find((s) => s.isHuman).color, state: d.state, lives: d.snakes.map((s) => s.lives), bombs: d.bombs.filter((b) => b.active).length, tick: d.tickMs }; });
  check('PLAY AGAIN restarts at Phase 1 with the same color, all reset', re.round === 1 && re.score === 0 && re.color === 'yellow' && re.state === 'countdown' && re.lives.every((l) => l === 4) && re.bombs === 0 && re.tick === 135, re);

  // head size + solid color
  const head = await page.evaluate(() => G.debug.BALANCE.headScale);
  check('head is about one cell (segment-sized)', head >= 0.9 && head <= 1.25, head);
  check('no runtime errors (phases / scoring / power-ups)', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nArtwork, screens, sayings & the Red Castle');
{
  // loading screen first (fresh mount, not skipped)
  const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const lp = await ctx0.newPage(); const lerr = []; lp.on('pageerror', (e) => lerr.push(String(e)));
  await lp.goto(loadingUrl); await lp.waitForTimeout(600);
  const ld = await lp.evaluate(() => { const im = document.querySelector('.ag-overlay.ag-show .ag-loadimg'); return { screen: G.debug.screen, src: im && im.getAttribute('src'), w: im && im.naturalWidth, full: document.querySelector('.ag-overlay').classList.contains('ag-full'), level: G.debug.musicLevel }; });
  check('loading screen shows the supplied artwork full-screen', ld.screen === 'loading' && /Loading%20Screen\.svg$/.test(ld.src) && ld.w > 0 && ld.full && ld.level === 'loading', ld);
  const lm0 = await lp.evaluate(() => ({ ev: G.debug.AudioMgr.musicEvents, st: G.debug.AudioMgr.musicState() }));
  await lp.waitForTimeout(3300);
  check('loading screen waits for the player', (await lp.evaluate(() => G.debug.screen)) === 'loading');
  await lp.keyboard.press('Enter');
  check('Enter on the loading screen starts the journey (color selection)', (await lp.evaluate(() => G.debug.screen)) === 'select');
  const lm1 = await lp.evaluate(() => ({ ev: G.debug.AudioMgr.musicEvents, st: G.debug.AudioMgr.musicState(), level: G.debug.musicLevel }));
  check('no background music on the loading screen or character selection', lm0.ev === 0 && lm0.st === 'idle' && lm1.ev === 0 && lm1.st === 'idle', { lm0, lm1 });
  check('no runtime errors (loading)', lerr.length === 0, lerr);
  await ctx0.close();

  const { page, ctx, errors } = await newPage();
  const home = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('.ag-pick img')).map((i) => ({ src: i.getAttribute('src'), ok: i.naturalWidth > 0 }));
    const m = document.querySelector('.ag-controls'); const r = m.getBoundingClientRect(); const rr = document.querySelector('.ag-root').getBoundingClientRect();
    const pr = document.querySelector('.ag-panel').getBoundingClientRect();
    const tr = document.querySelector('.ag-overlay').getBoundingClientRect();
    const bb = document.querySelector('.ag-bottom').getBoundingClientRect();
    return { imgs, msg: m.textContent.replace(/\s+/g, ' '), visible: getComputedStyle(m).display !== 'none', center: (r.left + r.right) / 2, rootCenter: (rr.left + rr.right) / 2, above: r.bottom <= bb.top, belowPanel: r.top >= pr.bottom, level: G.debug.musicLevel };
  });
  check('character selection uses the four supplied character SVGs', home.imgs.length === 4 && home.imgs.every((i) => /01%20-%20Characters/.test(i.src) && i.ok), home.imgs);
  check('controls line sits under the character picker, centered (Red Castle line removed)', /ARROW KEYS/.test(home.msg) && /WASD/.test(home.msg) && /MOVE/.test(home.msg) && /SPACE/.test(home.msg) && /POWER-UP/.test(home.msg) && /Z/.test(home.msg) && /PAUSE/.test(home.msg) && /ENTER/.test(home.msg) && /NEXT PHASE/.test(home.msg) && !/Red Castle/.test(home.msg) && home.visible && Math.abs(home.center - home.rootCenter) < 3 && home.above && home.belowPanel, home);
  check('the controls never list the secret (no ↑↓←→ sequence)', !/↑|↓|←|→/.test(home.msg), home.msg);
  check('music level is 70% on color selection', home.level === 'select', home.level);
  const loaded = await page.evaluate(() => Object.keys(G.debug.IMAGES.img).sort());
  check('all supplied SVGs load', loaded.length === 10, loaded);
  await page.click('.ag-pick[data-color="red"]');
  const sel = await page.evaluate(() => ({ state: G.debug.state, picked: G.debug.pickedColor, cls: document.querySelector('.ag-pick[data-color="red"]').classList.contains('ag-sel'), begin: document.querySelector('.ag-begin:not([hidden])')?.textContent }));
  check('clicking a mushroom selects it (highlighted) without starting', sel.state === 'select' && sel.picked === 'red' && sel.cls && sel.begin === 'PRESS ENTER TO BEGIN', sel);
  await page.keyboard.press('Enter');
  check('the controls line hides once the game starts', await page.evaluate(() => getComputedStyle(document.querySelector('.ag-controls')).display === 'none' && G.debug.round === 1));
  await page.waitForTimeout(3300);
  const invImg = await page.evaluate(() => { const d = G.debug; d.snakes[0].inv.push('B'); d.advance(200); const i = document.querySelector('.ag-inv img'); return i && i.getAttribute('src'); });
  check('inventory shows the supplied power-up SVG', /02%20-%20Mushroom%20Power-Ups\/B\.svg$/.test(invImg || ''), invImg);

  // opponent dots centered over the purple corridor, and they don't shift
  const dots = await page.evaluate(() => {
    const d = G.debug; const c = document.querySelector('.ag-canvas').getBoundingClientRect();
    const u = c.width / d.COLS; const corridor = c.left + (d.CX + 0.5) * u;
    const groupX = () => Array.from(document.querySelectorAll('.ag-rgroup')).map((g) => Math.round(g.getBoundingClientRect().left));
    const r = document.querySelector('.ag-rivals').getBoundingClientRect();
    const before = groupX();
    const blue = d.snakes[1]; d.freeze(blue); blue.lives = 0; blue.state = 'out'; d.advance(300);
    const after = groupX();
    const ph = document.querySelector('.ag-phase').getBoundingClientRect(), lv = document.querySelector('.ag-lives').getBoundingClientRect();
    return { corridor, center: (r.left + r.right) / 2, before, after, clear: r.left > ph.right && r.right < lv.left, above: r.bottom <= c.top };
  });
  check('opponent dots centered above the purple corridor', Math.abs(dots.center - dots.corridor) < 2 && dots.above && dots.clear, dots);
  check('opponent groups stay put when one is eliminated', JSON.stringify(dots.before) === JSON.stringify(dots.after), dots);

  // sayings: game over rotates every 3 s, never twice in a row; spectator too; never during play
  const playQuote = await page.evaluate(() => getComputedStyle(document.querySelector('.ag-wisdombar')).display);
  check('no sayings during normal gameplay', playQuote === 'none', playQuote);
  const noRepeat = await page.evaluate(() => { const d = G.debug; let last = -1, dup = 0; for (let i = 0; i < 500; i++) { d.pickWisdom(); if (d.wisdomIdx === last) dup++; last = d.wisdomIdx; } return { dup, n: d.WISDOM.length }; });
  check('ten sayings, never the same one twice in a row', noRepeat.dup === 0 && noRepeat.n === 10, noRepeat);
  await page.evaluate(() => { const d = G.debug; const r = d.snakes[0]; r.lives = 1; r.invMs = 0; r.immuneMs = 0; d.setBody(r, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50); });
  await page.waitForTimeout(400);
  const goInfo = () => page.evaluate(() => {
    const q = document.querySelector('.ag-overlay.ag-show .ag-goquote'); const art = document.querySelector('.ag-overlay.ag-show .ag-goart img');
    const ar = art.getBoundingClientRect();
    const overlaps = Array.from(document.querySelectorAll('.ag-overlay.ag-show .ag-panel *')).filter((el) => el !== art && !el.contains(art) && !art.contains(el) && el.closest('.ag-goart') === null).some((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && r.top < ar.bottom - 1 && r.bottom > ar.top + 1 && r.left < ar.right && r.right > ar.left; });
    const btns = Array.from(document.querySelectorAll('.ag-overlay.ag-show .ag-gobtns button')).map((b) => ({ t: b.textContent, dis: b.disabled, cls: b.className }));
    return { text: q && q.textContent, art: art.getAttribute('src'), overlaps, quoteBelow: q.getBoundingClientRect().top >= ar.bottom, btns, level: G.debug.musicLevel };
  });
  const q1 = await goInfo();
  await page.waitForTimeout(3300);
  const q2 = await goInfo();
  const W = await page.evaluate(() => G.debug.WISDOM);
  check('Game Over shows the supplied artwork with nothing over it', /Game%20Over%20Screen\.svg$/.test(q1.art || '') && !q1.overlaps, q1);
  check('one saying, below the artwork', W.includes(q1.text) && q1.quoteBelow, q1);
  check('the Game Over saying stays the same (no rotation)', q2.text === q1.text, { q1: q1.text, q2: q2.text });
  check('exactly three options: RESTART | CHOOSE COLOR | WATCH, same style', JSON.stringify(q1.btns.map((b) => b.t)) === '["RESTART","CHOOSE COLOR","WATCH"]' && new Set(q1.btns.map((b) => b.cls)).size === 1 && !q1.btns[2].dis, q1.btns);
  check('music level is 70% on Game Over', q1.level === 'gameover', q1.level);
  await page.evaluate(() => G.debug.action('watch'));
  await page.waitForTimeout(300);
  const sp = await page.evaluate(() => ({ bar: getComputedStyle(document.querySelector('.ag-wisdombar')).display, text: document.querySelector('.ag-wisdombar').textContent, inv: getComputedStyle(document.querySelector('.ag-inv')).display, level: G.debug.musicLevel }));
  check('spectator mode shows sayings below the board (40% music)', sp.bar === 'flex' && W.includes(sp.text) && sp.inv === 'none' && sp.level === 'spectator', sp);
  await page.evaluate(() => { G.debug.chooseColor('red'); });
  await page.waitForTimeout(200);
  const gone = await page.evaluate(() => getComputedStyle(document.querySelector('.ag-wisdombar')).display);
  check('sayings stop when a new game starts', gone === 'none', gone);

  // the Red Castle
  const castle = await page.evaluate(() => {
    const d = G.debug; const out = {};
    d.setRound(9); d.startMatch(); d.skipCountdown();
    out.p9 = Array.from(d.OBSTACLE).every((v, i) => v === d.RING_MASK[i]);
    for (let i = 0; i < 135; i++) d.collectScore();
    d.action('advance'); d.setNoAI(true);
    for (let i = 0; i < 40; i++) d.tick();
    out.p10 = { round: d.round, castle: Array.from(d.OBSTACLE).every((v, i) => v === d.CASTLE_MASK[i]), walls: Array.from(d.CASTLE_MASK).filter(Boolean).length, box: (() => { let x0 = 99, x1 = -1, y0 = 99, y1 = -1; d.CASTLE_MASK.forEach((v, i) => { if (!v) return; const x = i % 41, y = (i / 41) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }); return (x1 - x0 + 1) * (y1 - y0 + 1); })(), layers: d.CASTLE_LAYERS, can: d.canAdvance(), reward: d.powerAvailable };
    // BFS from outside to the center: reachable, and the route winds
    const COLS = d.COLS, ROWS = d.ROWS; const dist = new Int32Array(COLS * ROWS).fill(-1); const q = [3 * COLS + 3]; dist[q[0]] = 0;
    while (q.length) { const c = q.shift(); const x = c % COLS, y = (c / COLS) | 0; for (let k = 0; k < 4; k++) { const n = d.stepIdx(x, y, k); if (n < 0 || d.OBSTACLE[n] || dist[n] >= 0) continue; dist[n] = dist[c] + 1; q.push(n); } }
    out.reach = dist[d.CY * COLS + d.CX];
    out.straight = Math.abs(d.CX - 3) + Math.abs(d.CY - 3);
    // bumping a castle wall slides, doesn't kill
    const red = d.snakes[0]; red.invMs = 0; red.lives = 4;
    d.setBody(red, [[20, 4], [20, 3], [20, 2]], 2); d.tick(); d.tick(); d.tick();
    out.bump = { lives: red.lives, state: red.state, head: red.body[0] && red.body[0].x + ',' + red.body[0].y };
    // golden key: +3 length, +100 points
    d.setBody(red, [[d.CX, d.CY + 1], [d.CX, d.CY + 2], [d.CX, d.CY + 3]], 0); red.invMs = 1e9;
    const p0 = d.phaseSpores; d.tick();
    out.gw = { len: red.body.length, pts: d.phaseSpores - p0, gone: !d.powerAvailable };
    d.setNoAI(false);
    return out;
  });
  check('phases before 10 keep the cornucopia ring', castle.p9, castle);
  check('Phase 10 turns the center into the Red Castle', castle.p10.round === 10 && castle.p10.castle && castle.p10.reward, castle.p10);
  check('the castle has two walls and a much smaller footprint (11x11, was 17x15)', castle.p10.layers === 2 && castle.p10.box === 121 && castle.p10.walls === 50, castle.p10);
  check('no next-phase prompt in Phase 10', !castle.p10.can, castle.p10);
  check('the castle interior is reachable along a winding route', castle.reach > 0 && castle.reach > castle.straight + 6, castle);
  check('castle walls are solid but bumping them doesn\'t kill', castle.bump.lives === 4 && castle.bump.state === 'alive', castle.bump);
  check('golden key: +3 length, +100 points', castle.gw.len === 6 && castle.gw.pts === 100 && castle.gw.gone, castle.gw);
  const aiNav = await page.evaluate(() => {
    const d = G.debug; d.setRound(10); d.startMatch(); d.skipCountdown(); d.setNoAI(false); d.clearBombs(); d.bombTimer = 1e9;
    const h = d.snakes.find((s) => s.isHuman); d.freeze(h);
    let takenBy = null, t = 0, inChamber = new Set();
    while (t < 90000 && !takenBy) {
      const avail = d.powerAvailable;
      d.advance(130); t += 130;
      for (const s of d.snakes) if (!s.isHuman && s.body.length && Math.abs(s.body[0].x - d.CX) <= 1 && Math.abs(s.body[0].y - d.CY) <= 1) inChamber.add(s.color);
      if (avail && !d.powerAvailable) takenBy = [...inChamber].join(',') || 'someone';
    }
    return { takenBy, seconds: Math.round(t / 1000), inChamber: [...inChamber] };
  });
  check('AI opponents navigate into the castle and take the reward', !!aiNav.takenBy && aiNav.inChamber.length >= 1, aiNav);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, 'red-castle.png') });
  check('no runtime errors (artwork/castle)', errors.length === 0, errors);
  await ctx.close();
}


// ---------------------------------------------------------------------------
console.log('\nOpening, secret shortcut, Game Over & spectating');
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  const fresh = async () => { await page.goto(loadingUrl); await page.waitForTimeout(500); };
  const st = () => page.evaluate(() => ({ screen: G.debug.screen, state: G.debug.state, round: G.debug.round, prog: G.debug.secretProgress, picked: G.debug.pickedColor }));
  const code = async () => { for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(k); };
  const die = () => page.evaluate(() => { const d = G.debug; const h = d.snakes.find((s) => s.isHuman); h.lives = 1; h.invMs = 0; h.immuneMs = 0; d.setBody(h, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50); });

  // loading screen: artwork alone, prompt beneath it, Enter goes to selection (not into the game)
  await fresh();
  const ld = await page.evaluate(() => { const img = document.querySelector('.ag-loadimg'); const h = document.querySelector('.ag-hintbelow'); const ir = img.getBoundingClientRect(), hr = h.getBoundingClientRect(); return { hint: h.textContent, ready: h.classList.contains('ag-ready'), anim: getComputedStyle(h).animationName, below: hr.top >= ir.bottom, nothingOver: Array.from(document.querySelectorAll('.ag-overlay.ag-show *')).filter((el) => el !== img && !el.contains(img)).every((el) => { const r = el.getBoundingClientRect(); return !(r.width && r.height && r.top < ir.bottom - 1 && r.bottom > ir.top + 1 && r.left < ir.right - 1 && r.right > ir.left + 1); }) }; });
  check('loading artwork stands alone; PRESS ENTER TO CONTINUE pulses beneath it', ld.hint === 'PRESS ENTER TO CONTINUE' && ld.ready && ld.anim === 'ag-pulse' && ld.below && ld.nothingOver, ld);
  await code();
  check('the secret does nothing on the loading screen', (await st()).screen === 'loading');
  await page.keyboard.press('Enter');
  const s1 = await st();
  check('Enter goes to character selection (not into the game)', s1.screen === 'select' && s1.state === 'select' && !s1.picked, s1);
  await page.keyboard.press('Enter');
  check('Enter without a mushroom selected does nothing', (await st()).state === 'select');
  await code();
  check('the secret needs a mushroom selected first', (await st()).state === 'select');

  // pick, change, secret rules
  await page.keyboard.press('3');
  check('keys 1–4 select a mushroom without starting', (await st()).picked === 'yellow' && (await st()).state === 'select');
  for (const k of ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']) await page.keyboard.press(k);
  check('a wrong order does not activate it', (await st()).state === 'select');
  await page.keyboard.down('ArrowUp'); await page.keyboard.down('ArrowUp'); await page.keyboard.down('ArrowUp'); await page.keyboard.up('ArrowUp');
  await page.keyboard.down('ArrowDown'); await page.keyboard.down('ArrowDown'); await page.keyboard.up('ArrowDown');
  check('holding a key counts as one press', (await st()).prog === 2);
  await page.keyboard.press('1'); await page.keyboard.press('3');
  check('changing the mushroom clears a half-typed sequence', (await st()).prog === 0 && (await st()).picked === 'yellow');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('KeyX');
  check('any other key resets the sequence', (await st()).prog === 0);
  const sy = await page.evaluate(() => scrollY);
  await code();
  const p10 = await page.evaluate(() => { const d = G.debug; return { round: d.round, state: d.state, castle: Array.from(d.OBSTACLE).every((v, i) => v === d.CASTLE_MASK[i]), gw: d.powerAvailable, lives: d.snakes.map((s) => s.lives), lens: d.snakes.map((s) => s.body.length), score: d.totalScore, tick: d.tickMs, wantTick: d.roundSettings(10).tickMs, bombs: d.settings.bombs.enabled, color: d.snakes.find((s) => s.isHuman).color, music: d.AudioMgr.musicState(), level: d.musicLevel }; });
  check('↑ ↓ ← → after picking starts Phase 10 at once, with that color', p10.round === 10 && p10.state === 'countdown' && p10.color === 'yellow', p10);
  check('Phase 10 starts fresh and real (castle, golden-white mushroom, 4 lives, length 3, score 0, Boredom)', p10.castle && p10.gw && p10.lives.every((l) => l === 4) && p10.lens.every((l) => l === 3) && p10.score === 0 && p10.tick === p10.wantTick && p10.bombs && p10.music === 'playing' && p10.level === 'playing', p10);
  check('arrow keys never scroll the page here', sy === 0 && (await page.evaluate(() => scrollY)) === 0);
  await page.waitForTimeout(3300);
  await code();
  check('the secret does nothing during gameplay', (await st()).round === 10 && (await st()).state === 'playing');

  // Game Over -> RESTART: Phase 1, same color, no return to selection
  await die(); await page.waitForTimeout(200);
  await code();
  check('the secret does nothing on Game Over', (await st()).screen === 'out');
  await page.click('.ag-overlay.ag-show [data-act="newgame"]');
  const rs = await page.evaluate(() => ({ round: G.debug.round, state: G.debug.state, color: G.debug.snakes.find((s) => s.isHuman).color, score: G.debug.totalScore, lives: G.debug.snakes.map((s) => s.lives), music: G.debug.AudioMgr.musicState() }));
  check('RESTART: Phase 1 with the same color, everything reset', rs.round === 1 && rs.state === 'countdown' && rs.color === 'yellow' && rs.score === 0 && rs.lives.every((l) => l === 4) && rs.music === 'playing', rs);

  // Game Over -> CHOOSE COLOR: back to the loading screen, then the normal opening
  await page.evaluate(() => G.debug.skipCountdown());
  await die(); await page.waitForTimeout(200);
  await page.click('.ag-overlay.ag-show [data-act="title"]');
  await page.waitForTimeout(200);
  const cc = await page.evaluate(() => ({ screen: G.debug.screen, hint: document.querySelector('.ag-hintbelow')?.textContent, level: G.debug.musicLevel }));
  check('CHOOSE COLOR returns to the loading screen', cc.screen === 'loading' && cc.hint === 'PRESS ENTER TO CONTINUE' && cc.level === 'loading', cc);
  await page.keyboard.press('Enter');
  check('one Enter only moves one step (loading -> selection)', (await st()).state === 'select');
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  check('then pick + Enter starts Phase 1 with the new color', (await st()).round === 1 && (await page.evaluate(() => G.debug.snakes.find((s) => s.isHuman).color)) === 'blue');

  // WATCH: spectate, sayings rotate below the board, then back to the loading screen
  await page.evaluate(() => G.debug.skipCountdown());
  await die(); await page.waitForTimeout(200);
  await page.click('.ag-overlay.ag-show [data-act="watch"]');
  await page.waitForTimeout(150);
  const w1 = await page.evaluate(() => ({ overlay: !!document.querySelector('.ag-overlay.ag-show'), bar: document.querySelector('.ag-wisdombar').textContent, rivals: G.debug.snakes.filter((s) => !s.isHuman).map((s) => s.state + ':' + s.lives), humanBody: G.debug.snakes.find((s) => s.isHuman).body.length }));
  await page.waitForTimeout(3400);
  const w2 = await page.evaluate(() => document.querySelector('.ag-wisdombar').textContent);
  const W = await page.evaluate(() => G.debug.WISDOM);
  check('WATCH continues the same competition (no reset); you are out of it', !w1.overlay && w1.humanBody === 0 && w1.rivals.length === 3, w1);
  check('spectator sayings rotate below the board', W.includes(w1.bar) && W.includes(w2) && w1.bar !== w2, { a: w1.bar, b: w2 });
  await page.evaluate(() => { const d = G.debug; const rivals = d.snakes.filter((s) => !s.isHuman); rivals.slice(0, 2).forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; }); d.advance(2500); });
  await page.waitForTimeout(300);
  const end = await page.evaluate(() => ({ screen: G.debug.screen, state: G.debug.state, bar: getComputedStyle(document.querySelector('.ag-wisdombar')).display }));
  check('when the watched competition ends: back to the loading screen, sayings stop', end.screen === 'loading' && end.state === 'loading' && end.bar === 'none', end);

  // WATCH is disabled when nobody is left to watch
  await page.keyboard.press('Enter'); await page.keyboard.press('1'); await page.keyboard.press('Enter');
  await page.evaluate(() => { const d = G.debug; d.skipCountdown(); d.snakes.filter((s) => !s.isHuman).slice(0, 2).forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; }); });
  await die(); await page.waitForTimeout(1500);
  const nw = await page.evaluate(() => ({ screen: G.debug.screen, dis: document.querySelector('.ag-overlay.ag-show [data-act="watch"]').disabled }));
  check('WATCH is shown but disabled when no competition is left', nw.screen === 'out' && nw.dis, nw);
  await page.reload(); await page.waitForTimeout(400);
  check('nothing is remembered after a reload', (await st()).screen === 'loading');
  check('no runtime errors (opening/secret/game over)', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nSecret shortcut: all four powers (↓ ↓ ↓)');
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  const st = () => page.evaluate(() => { const d = G.debug; const h = d.snakes.find((s) => s.isHuman); return { screen: d.screen, state: d.state, round: d.round, prog: d.secretProgress, inv: h ? h.inv.join('') : '', color: h && h.color }; });
  const die = () => page.evaluate(() => { const d = G.debug; const h = d.snakes.find((s) => s.isHuman); h.lives = 1; h.invMs = 0; h.immuneMs = 0; d.setBody(h, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50); });
  const down3 = async () => { for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown'); };
  await page.goto(loadingUrl); await page.waitForTimeout(500);
  await down3();
  check('↓ ↓ ↓ does nothing on the loading screen', (await st()).screen === 'loading');
  await page.keyboard.press('Enter');
  await down3();
  check('↓ ↓ ↓ needs a mushroom selected first', (await st()).state === 'select');
  await page.keyboard.press('2');
  await page.keyboard.down('ArrowDown'); await page.keyboard.down('ArrowDown'); await page.keyboard.down('ArrowDown'); await page.keyboard.down('ArrowDown'); await page.keyboard.up('ArrowDown');
  const held = await st();
  check('holding ↓ counts as one press (no start)', held.state === 'select' && held.prog === 1, held);
  await page.keyboard.press('KeyX');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowLeft');
  check('a broken sequence resets and does not start', (await st()).state === 'select' && (await st()).prog === 0);
  const hiddenText = await page.evaluate(() => document.body.innerText);
  check('neither shortcut is shown anywhere', !/↓|↑|ArrowDown|cheat|secret/i.test(hiddenText));
  const sy = await page.evaluate(() => scrollY);
  await down3();
  const g = await page.evaluate(() => { const d = G.debug; const h = d.snakes.find((s) => s.isHuman); return { round: d.round, state: d.state, color: h.color, inv: h.inv.join(''), ai: d.snakes.filter((s) => !s.isHuman).map((s) => s.inv.length), lives: d.snakes.map((s) => s.lives), lens: d.snakes.map((s) => s.body.length), score: d.totalScore, spores: d.phaseSpores, tick: d.tickMs, want: d.roundSettings(1).tickMs, ring: d.settings.ring, music: d.AudioMgr.musicState(), prog: d.secretProgress, immune: h.immuneMs, ff: h.freeFireMs, speed: h.speedMs }; });
  check('↓ ↓ ↓ after picking starts Phase 1 at once, with that color', g.round === 1 && g.state === 'countdown' && g.color === 'blue' && g.prog === 0, g);
  check('the player starts with A, B, C, D (in order), nothing active yet', g.inv === 'ABCD' && !g.immune && !g.ff && !g.speed, g);
  check('rivals get nothing extra', g.ai.every((n) => n === 0), g);
  check('everything else is a normal Phase 1 (4 lives, length 3, score 0, speed, music)', g.lives.every((l) => l === 4) && g.lens.every((l) => l === 3) && g.score === 0 && g.spores === 0 && g.tick === g.want && !g.ring && g.music === 'playing', g);
  check('arrow keys never scroll the page', sy === 0 && (await page.evaluate(() => scrollY)) === 0);
  await page.evaluate(() => G.debug.skipCountdown());
  await page.waitForTimeout(100);
  const ui = await page.evaluate(() => ({ ready: document.querySelector('.ag-inv .ag-ready img')?.getAttribute('alt'), queued: Array.from(document.querySelectorAll('.ag-inv .ag-queued img')).map((i) => i.getAttribute('alt')).join(''), text: document.querySelector('.ag-inv .ag-invtext b')?.textContent, srcs: Array.from(document.querySelectorAll('.ag-inv img')).map((i) => i.getAttribute('src')) }));
  check('the four supplied mushrooms show beneath the board, A highlighted as next', ui.ready === 'A' && ui.queued === 'BCD' && /^A · INVINCIB/.test(ui.text) && ui.srcs.every((x) => /Mushroom%20Power-Ups\/[ABCD]\.svg|^data:/.test(x)), ui);
  // use them one by one with Space
  const use = async () => { await page.waitForTimeout(450); await page.keyboard.press('Space'); await page.waitForTimeout(60); };
  const h = () => page.evaluate(() => { const d = G.debug; d.setNoAI(true); const h = d.snakes.find((s) => s.isHuman); return { inv: h.inv.join(''), immune: h.immuneMs, ff: h.freeFireMs, speed: h.speedMs, traps: d.bombs.filter((b) => b.active && b.trap && b.color === h.color).length, shots: d.shots.filter((x) => x.active && x.owner === h).length, len: h.body.length }; });
  await page.evaluate(() => { const d = G.debug; d.setNoAI(true); d.powerupTimer = 1e9; d.bombTimer = 1e9; d.snakes.filter((s) => !s.isHuman).forEach((s) => d.freeze(s)); });
  await use(); const a = await h();
  await use(); const a2 = await h();
  check('Space uses A first (invincible); Space again during A does not burn B', a.immune > 0 && a.inv === 'BCD' && a2.inv === 'BCD', { a, a2 });
  await page.evaluate(() => { const d = G.debug; const h = d.snakes.find((s) => s.isHuman); d.advance(d.BALANCE.abilities.A.durationMs + 100); d.setBody(h, [[20, 20], [21, 20], [22, 20]], 3); });
  await use(); const b = await h();
  check('then B: a trap in the player color', b.traps === 1 && b.inv === 'CD', b);
  await use(); const c = await h();
  await use(); await use(); const c2 = await h();
  check('then C: Free Fire; Space fires and keeps D stored', c.ff > 0 && c.inv === 'D' && c2.inv === 'D' && c2.shots >= 1 && c2.len === 3, { c, c2 });
  await page.evaluate(() => { const d = G.debug; const h = d.snakes.find((s) => s.isHuman); d.advance(d.BALANCE.abilities.C.durationMs + 100); d.setBody(h, [[20, 10], [21, 10], [22, 10]], 3); });
  await use(); const dd = await h();
  check('then D: Speed Boost; the inventory is empty after one use each', dd.speed > 0 && dd.inv === '', dd);
  await page.evaluate(() => { const d = G.debug; d.advance(d.BALANCE.abilities.D.durationMs + 100); });
  await use(); const after = await h();
  check('no extra uses (nothing left to activate)', after.inv === '' && !after.immune && !after.ff && !after.speed, after);
  // next phase does not refill; Game Over -> RESTART gives a normal Phase 1
  await page.evaluate(() => { const d = G.debug; for (let i = 0; i < 15; i++) d.collectScore(); d.action('advance'); });
  check('advancing to Phase 2 does not refill the powers', (await st()).round === 2 && (await st()).inv === '');
  await page.evaluate(() => { const d = G.debug; d.skipCountdown(); });
  await die(); await page.waitForTimeout(200);
  await page.click('.ag-overlay.ag-show [data-act="newgame"]');
  const rs = await st();
  check('RESTART after the shortcut is a normal Phase 1 (no free powers)', rs.round === 1 && rs.inv === '' && rs.color === 'blue', rs);
  // the Red Castle shortcut still works, and the two don't interfere
  await page.evaluate(() => G.debug.goToTitle()); await page.waitForTimeout(500);
  await page.keyboard.press('Enter'); await page.keyboard.press('4');
  for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(k);
  const rc = await st();
  check('↑ ↓ ← → still starts Phase 10, with no free powers', rc.round === 10 && rc.inv === '' && rc.color === 'green', rc);
  await page.evaluate(() => G.debug.goToTitle()); await page.waitForTimeout(500);
  await page.keyboard.press('Enter'); await page.keyboard.press('3'); await page.keyboard.press('Enter');
  const en = await st();
  check('Enter still starts a normal Phase 1', en.round === 1 && en.inv === '' && en.state === 'countdown', en);
  check('no runtime errors (↓ ↓ ↓ shortcut)', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nAudio');
{
  const { page, ctx, errors } = await newPage();
  const a = await page.evaluate(() => {
    const d = G.debug, M = d.AudioMgr; const out = {};
    M.setSfx(true); M.setMusic(true);
    d.chooseColor('red'); d.skipCountdown(); d.setNoAI(true); d.clearSpores();
    const [red, blue] = d.snakes; red.invMs = 1e9; blue.invMs = 1e9; d.powerupTimer = 1e9;
    out.level = d.musicLevel;
    const ev = () => M.events.length;
    // own spore -> one spore sound; wrong spore -> none; rival's spore -> none
    let n0 = ev(); d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); d.placeSpore(6, 15, 'red'); d.tick(); out.spore = M.events.slice(n0);
    n0 = ev(); d.placeSpore(7, 15, 'blue'); d.tick(); out.wrong = M.events.slice(n0);
    n0 = ev(); d.setBody(blue, [[30, 10], [29, 10], [28, 10]], 1); d.placeSpore(31, 10, 'blue'); d.tick(); out.ai = M.events.slice(n0);
    // rapid spores: one sound each
    n0 = ev(); for (let i = 0; i < 5; i++) { d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); d.placeSpore(6, 15, 'red'); d.tick(); } out.rapid = M.events.slice(n0).length;
    // power-ups: collect -> letter; activate -> letter; Space with nothing -> nothing
    n0 = ev(); d.actionPress(); out.nothing = M.events.slice(n0);
    for (const L of ['A', 'B', 'D']) {
      d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); d.spawnPowerup(L, 6, 15); n0 = ev(); d.tick(); out['collect' + L] = M.events.slice(n0);
      red.immuneMs = 0; red.speedMs = 0; red.freeFireMs = 0; d.advance(400); n0 = ev(); d.actionPress(); out['use' + L] = M.events.slice(n0);
      red.immuneMs = 0; red.speedMs = 0;
    }
    // D held: no repeats
    red.inv.length = 0; red.inv.push('D'); d.advance(400); n0 = ev(); d.actionPress(); d.setSpaceHeld(true); for (let i = 0; i < 30; i++) { d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); d.advance(50); } d.setSpaceHeld(false); out.dHold = M.events.slice(n0);
    red.speedMs = 0;
    // C: collect, activate, then one sound per projectile actually fired
    d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); d.spawnPowerup('C', 6, 15); n0 = ev(); d.tick(); out.collectC = M.events.slice(n0);
    d.advance(400); n0 = ev(); d.actionPress(); out.useC = M.events.slice(n0);
    let fired = 0; n0 = ev();
    for (let i = 0; i < 6; i++) { d.advance(320); d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); const before = d.shots.filter((s) => s.active).length; d.actionPress(); if (d.shots.filter((s) => s.active).length > before) fired++; }
    out.shots = { fired, sounds: M.events.slice(n0).filter((e) => e === 'C').length };
    n0 = ev(); d.actionPress(); out.cooldown = M.events.slice(n0);   // pressed again inside the cooldown: no shot, no sound
    red.freeFireMs = 0; n0 = ev(); d.actionPress(); out.expired = M.events.slice(n0);
    // sound effects off -> silence; music unaffected
    M.setSfx(false); n0 = ev(); d.setBody(red, [[5, 15], [4, 15], [3, 15]], 1); d.placeSpore(6, 15, 'red'); d.tick(); out.muted = M.events.slice(n0); out.musicStill = M.prefs.music;
    // music levels
    d.pause(); out.paused = d.musicLevel; d.resume();
    d.setNoAI(false);
    return out;
  });
  await page.waitForTimeout(150);
  a.targets = await page.evaluate(() => G.debug.AudioMgr.musicTarget());
  check('music level is 25% during play', a.level === 'playing' && Math.abs(a.targets - 0.25) < 1e-9, a);
  check('own spore plays the spore sound once', JSON.stringify(a.spore) === '["spore"]', a.spore);
  check('wrong-color spores and rival pickups are silent', a.wrong.length === 0 && a.ai.length === 0, a);
  check('rapid spores: one sound each', a.rapid === 5, a.rapid);
  check('Space with no power-up makes no sound', a.nothing.length === 0, a.nothing);
  check('A/B/D: sound on collect and again on activation', ['A', 'B', 'D'].every((L) => JSON.stringify(a['collect' + L]) === `["${L}"]` && JSON.stringify(a['use' + L]) === `["${L}"]`), a);
  check('holding Space during D does not repeat the sound', JSON.stringify(a.dHold) === '["D"]', a.dHold);
  check('C: sound on collect and activation', JSON.stringify(a.collectC) === '["C"]' && JSON.stringify(a.useC) === '["C"]', a);
  check('C: one pew per projectile actually fired', a.shots.fired === 6 && a.shots.sounds === 6 && a.cooldown.length === 0 && a.expired.length === 0, a);
  check('sound effects can be switched off on their own', a.muted.length === 0 && a.musicStill, a);
  check('music stays at 25% while paused', a.paused === 'paused', a.paused);

  // one-shot music events
  const mus = await page.evaluate(() => {
    const d = G.debug, M = d.AudioMgr; const out = {};
    M.setMusic(true);
    const e = () => M.musicEvents;
    let n = e(); d.chooseColor('blue'); out.phase1 = { added: e() - n, st: M.musicState() };
    d.skipCountdown(); d.setNoAI(true); const blue = d.snakes[1]; blue.invMs = 0;
    n = e(); for (let i = 0; i < 15; i++) d.collectScore(); out.goal = { added: e() - n, met: d.canAdvance() };
    n = e(); blue.lives = 4; d.setBody(blue, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(2000); out.life = { added: e() - n, lives: blue.lives };
    n = e(); d.pause(); out.paused = M.musicState(); d.resume(); out.resumed = M.musicState(); out.pauseAdded = e() - n;
    n = e(); d.collectScore(); d.spawnPowerup('A', 3, 3); out.misc = e() - n;
    n = e(); d.action('advance'); out.phase2 = { added: e() - n, round: d.round, st: M.musicState() };
    // music toggle: off pauses, on resumes the same play-through; off during a phase change -> that phase stays silent
    n = e(); M.setMusic(false); out.off = M.musicState(); M.setMusic(true); out.on = M.musicState(); out.toggleAdded = e() - n;
    M.setMusic(false); for (let i = 0; i < 30; i++) d.collectScore(); n = e(); d.action('advance'); out.offPhase = { added: e() - n, st: M.musicState(), round: d.round };
    M.setMusic(true); out.onLater = M.musicState();
    // all ten phases get their own event, including Phase 10
    n = e(); for (let r = d.round; r < 10; r++) { for (let i = 0; i < 200; i++) d.collectScore(); d.action('advance'); } out.toTen = { added: e() - n, round: d.round };
    // Game Over: once, louder; spectating and the final screen don't restart it
    blue.invMs = 0; blue.immuneMs = 0;
    n = e(); blue.lives = 1; d.setBody(blue, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50); out.gameOver = { added: e() - n, st: M.musicState(), screen: d.screen };
    n = e(); d.action('watch'); out.watchSt = M.musicState(); const [r, , y, g] = d.snakes; [y, g].forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; }); r.invMs = 1e9; d.advance(1500); out.spectate = { added: e() - n, screen: d.screen }; out.spectateSt = M.musicState();
    out.loopFlag = M.musicLoops ? M.musicLoops() : false;
    d.setNoAI(false);
    return out;
  });
  check('Phase 1 start plays Ode to Joy once', mus.phase1.added === 1 && mus.phase1.st === 'playing', mus.phase1);
  check('reaching the spore goal does not restart music', mus.goal.added === 0 && mus.goal.met, mus.goal);
  check('losing a life does not restart music', mus.life.added === 0 && mus.life.lives === 3, mus.life);
  check('pause pauses the music, resume continues it (no restart)', mus.paused === 'paused' && mus.resumed === 'playing' && mus.pauseAdded === 0, mus);
  check('spores and power-ups never restart music', mus.misc === 0, mus.misc);
  check('pressing ENTER into the next phase restarts music exactly once', mus.phase2.added === 1 && mus.phase2.round === 2 && mus.phase2.st === 'playing', mus.phase2);
  check('music toggle pauses and resumes the same play-through', mus.off === 'paused' && mus.on === 'playing' && mus.toggleAdded === 0, mus);
  check('with music off, a new phase stays silent (and stays silent when turned back on)', mus.offPhase.added === 0 && mus.offPhase.st === 'idle' && mus.onLater === 'idle', mus);
  check('every phase through Phase 10 gets its own single play-through', mus.toTen.round === 10 && mus.toTen.added === 10 - 3, mus.toTen);
  check('losing the final life stops the music; Game Over is silent', mus.gameOver.added === 0 && mus.gameOver.st === 'idle' && mus.gameOver.screen === 'out', mus.gameOver);
  check('spectating and the return to the loading screen stay silent', mus.spectate.added === 0 && mus.spectate.screen === 'loading' && mus.spectateSt === 'idle', mus.spectate);
  // toggles + persistence
  await page.evaluate(() => { const d = G.debug; d.AudioMgr.setSfx(false); d.chooseColor('red'); d.skipCountdown(); });
  await page.click('.ag-audbtn[data-aud="music"]');
  const t1 = await page.evaluate(() => ({ music: G.debug.AudioMgr.prefs.music, sfx: G.debug.AudioMgr.prefs.sfx, off: document.querySelector('.ag-audbtn[data-aud="music"]').classList.contains('ag-off'), state: G.debug.state }));
  await page.reload(); await page.waitForTimeout(300);
  const t2 = await page.evaluate(() => ({ music: G.debug.AudioMgr.prefs.music, sfx: G.debug.AudioMgr.prefs.sfx, mOff: document.querySelector('.ag-audbtn[data-aud="music"]').classList.contains('ag-off'), sOff: document.querySelector('.ag-audbtn[data-aud="sfx"]').classList.contains('ag-off') }));
  check('music toggle works without interrupting play', t1.music === false && t1.off && t1.state === 'playing', t1);
  check('audio preferences persist after a reload', t2.music === false && t2.sfx === false && t2.mOff && t2.sOff, t2);
  await page.evaluate(() => { G.debug.AudioMgr.setMusic(true); G.debug.AudioMgr.setSfx(true); });
  check('no runtime errors (audio)', errors.length === 0, errors);
  await ctx.close();
}

// Real web server (like GitHub Pages): decoded WebAudio, one music instance, seamless loop
{
  const http = await import('node:http');
  const { extname } = await import('node:path');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
  const server = http.createServer((req, res) => {
    const f = join(root, decodeURIComponent(req.url.split('?')[0]));
    try { const data = readFileSync(f); res.writeHead(200, { 'Content-Type': types[extname(f)] || 'application/octet-stream' }); res.end(data); } catch (_) { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => server.listen(0, ok));
  const port = server.address().port;
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${port}/docs/index.html`);
  await page.waitForTimeout(1500);
  const w0 = await page.evaluate(() => { const g = document.querySelector('[data-arena-game]').__arenaGame; return !!g; });
  await page.mouse.click(550, 380);                    // first interaction unlocks audio (and leaves the loading screen)
  await page.waitForTimeout(800);
  const w = await page.evaluate(() => ({ ok: true }));
  // the standalone page doesn't expose debug; read the shared manager through a debug mount on the same page
  const st = await page.evaluate(() => {
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:-9999px;width:600px;height:400px'; document.body.appendChild(host);
    const g = ArenaGame.mount(host, { debug: true, skipLoading: true, assetBase: 'assets/' });
    const M = g.debug.AudioMgr;
    const menu = { playing: M.musicPlaying(), state: M.musicState() };
    g.debug.chooseColor('red');
    return { mode: M.mode, ready: M.ready, menu, playing: M.musicPlaying(), instances: M.musicInstances() };
  });
  check('on a web server, audio decodes with WebAudio', st.mode === 'webaudio' && st.ready, st);
  check('menus are silent; a phase start plays music as a single instance', !st.menu.playing && st.playing && st.instances === 1, st);
  const end = await page.evaluate(async () => {
    const host = document.querySelectorAll('[data-arena-game], div')[0];
    const g = document.querySelector('body > div:last-child').__arenaGame; const d = g.debug, M = d.AudioMgr;
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    d.chooseColor('red'); d.skipCountdown();
    const a = { inst: M.musicInstances(), st: M.musicState() };
    for (let i = 0; i < 15; i++) d.collectScore(); d.action('advance');
    const b = { inst: M.musicInstances(), events: M.musicEvents };
    M.seekMusic(24.3); await sleep(1400);
    const c = { st: M.musicState(), inst: M.musicInstances() };
    await sleep(1500);
    return { a, b, c, d: { st: M.musicState(), inst: M.musicInstances(), events: M.musicEvents } };
  });
  check('a phase change keeps exactly one music instance', end.a.inst === 1 && end.b.inst === 1, end);
  check('the composition ends naturally and does not loop', end.c.st === 'finished' && end.c.inst === 0 && end.d.st === 'finished' && end.d.inst === 0 && end.d.events === end.b.events, end);
  check('no runtime errors (web server)', errors.length === 0 && w0 && w.ok, errors);
  await ctx.close();
  server.close();
}
// ---------------------------------------------------------------------------
console.log('\nSoak test (AI-driven player, accelerated)');
{
  const { page, ctx, errors } = await newPage();
  const soak = await page.evaluate(() => {
    const d = G.debug;
    const COLS = d.COLS, ROWS = d.ROWS;
    const stats = { runs: {}, invariantErrors: [], maxLen: 0 };
    for (const m of ['run']) {
      stats.runs[m] = [];
      for (let i = 0; i < 4; i++) {
        d.chooseColor(['red', 'blue', 'yellow', 'green'][i]); d.setRound(1 + i * 3); d.setAutopilot(true); d.startMatch(); d.skipCountdown();
        let t = 0;
        while (d.state === 'playing' && t < 5 * 60 * 1000) {
          d.advance(130); t += 130;
          for (const s of d.snakes) {
            if (s.state === 'alive') {
              if (!s.body.length) stats.invariantErrors.push('empty body while alive');
              for (const b of s.body) {
                if (!(b.x >= 0 && b.x < COLS && b.y >= 0 && b.y < ROWS)) stats.invariantErrors.push('out of bounds ' + JSON.stringify(b));
                if (!Number.isInteger(b.x) || !Number.isInteger(b.y)) stats.invariantErrors.push('non-int');
              }
              if (d.OBSTACLE[s.body[0].y * COLS + s.body[0].x]) stats.invariantErrors.push('head in obstacle');
              stats.maxLen = Math.max(stats.maxLen, s.body.length);
            }
            if (s.lives < 0) stats.invariantErrors.push('negative lives');
            if (s.immuneMs < 0) stats.invariantErrors.push('negative immunity');
          }
          for (const pu of d.powerups) if (pu.active && d.OBSTACLE[pu.y * COLS + pu.x]) stats.invariantErrors.push('power-up in obstacle');
        }
        stats.runs[m].push(d.round);
      }
    }
    d.setAutopilot(false);
    stats.invariantErrors = [...new Set(stats.invariantErrors)].slice(0, 10);
    return stats;
  });
  console.log('    phases reached in 5 min (starting at 1, 4, 7, 10):', JSON.stringify(soak.runs), 'maxLen', soak.maxLen);
  check('AI-driven player progresses from Phase 1', soak.runs.run[0] >= 2, soak.runs);
  check('no invariant violations during play', soak.invariantErrors.length === 0, soak.invariantErrors);
  check('snakes grow', soak.maxLen >= 8, soak.maxLen);
  check('no runtime errors (soak)', errors.length === 0, errors);

  // AI dodge test: shot fired straight at an AI with room to dodge
  const dodge = await page.evaluate(() => {
    const d = G.debug; let dodged = 0; const trials = 40;
    for (let i = 0; i < trials; i++) {
      d.chooseColor('red'); d.setRound(10); d.setAutopilot(false); d.setNoAI(false); d.startMatch(); d.skipCountdown();
      d.clearBombs(); d.bombTimer = 1e9;
      const [red, blue, yellow, green] = d.snakes;
      d.freeze(yellow); d.freeze(green); d.clearSpores();
      red.invMs = 0; blue.invMs = 0;
      // red fires along row 5; blue is heading down column 30 and would cross the shot's lane
      d.setBody(red, [[18, 5], [17, 5], [16, 5], [15, 5], [14, 5]], 1);
      d.setBody(blue, [[30, 2], [30, 1], [30, 0]], 2);
      red.shotCd = 0; (red.freeFireMs = 1e6, d.fire(red));
      const before = blue.body.length; let t = 0;
      while (t < 900) { d.setBody(red, [[3, 20], [2, 20], [1, 20]], 1); d.advance(16.7); t += 16.7; }
      if (blue.state === 'alive' && blue.body.length >= before) dodged++;
    }
    return { dodged, trials };
  });
  check('Phase 10 AI dodges a good share of incoming shots', dodge.dodged / dodge.trials >= 0.35, dodge);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nUI, branding, input & layout');
{
  const { page, ctx, errors } = await newPage();
  await page.screenshot({ path: join(shots, 'desktop-select.png') });
  const txt = await page.evaluate(() => document.body.innerText);
  const overlayTxt = await page.evaluate(() => document.querySelector('.ag-overlay').innerText);
  const panelTxt = await page.evaluate(() => document.querySelector('.ag-panel').innerText);
  check('character picker has no instructions in it (controls sit below)', !/arrow|space|power|spore|phase/i.test(panelTxt), panelTxt);
  // real click on a color, then keyboard
  const home = await page.evaluate(() => ({ text: document.querySelector('.ag-overlay.ag-show').innerText.replace(/\s+/g, ' ').trim(), picks: document.querySelectorAll('.ag-pick').length, extra: document.querySelectorAll('.ag-overlay.ag-show .ag-rules, .ag-overlay.ag-show .ag-roundsel, .ag-overlay.ag-show .ag-keys, .ag-overlay.ag-show .ag-sub').length }));
  check('character picker: "Choose your color" and the four colors', home.picks === 4 && home.extra === 0 && /^Choose your color/.test(home.text), home);
  await page.click('.ag-pick[data-color="blue"]');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3300);
  const st = await page.evaluate(() => ({ state: G.debug.state, human: G.debug.snakes.find((s) => s.isHuman).color, round: G.debug.round }));
  check('pick a color, then Enter starts Phase 1', st.state === 'playing' && st.human === 'blue' && st.round === 1, st);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  const dir = await page.evaluate(() => G.debug.snakes[1].dir);
  check('arrow key steers human', dir === 2, dir);
  const sp0 = await page.evaluate(() => { const b = G.debug.snakes[1]; b.invMs = 1e9; return { len: b.body.length }; });
  await page.keyboard.press('Space');
  const sp1 = await page.evaluate(() => ({ len: G.debug.snakes[1].body.length, shots: G.debug.shots.filter((s) => s.active).length }));
  check('Space without a power-up does nothing', sp1.len === sp0.len && sp1.shots === 0, { sp0, sp1 });
  await page.evaluate(() => { const b = G.debug.snakes[1]; b.inv.push('C'); while (b.body.length < 5) b.body.push({ ...b.body[b.body.length - 1] }); });
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  const lenBefore = await page.evaluate(() => { const b = G.debug.snakes[1]; b.shotCd = 0; G.debug.shots.forEach((s) => (s.active = false)); return b.body.length; });
  await page.keyboard.press('Space');
  const after = await page.evaluate(() => ({ len: G.debug.snakes[1].body.length, shots: G.debug.shots.filter((s) => s.active && s.owner.color === 'blue').length }));
  check('Space: C activates, then Space fires (no length cost)', after.shots === 1 && after.len === lenBefore, { lenBefore, after });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(shots, 'desktop-play.png') });
  await page.keyboard.press('KeyP');
  check('P pauses', (await page.evaluate(() => G.debug.state)) === 'paused');
  await page.keyboard.press('KeyP');
  check('P resumes', (await page.evaluate(() => G.debug.state)) === 'playing');
  await page.click('.ag-pausebtn');
  const pb1 = await page.evaluate(() => ({ state: G.debug.state, txt: document.querySelector('.ag-pausebtn').textContent }));
  await page.click('.ag-pausebtn');
  const pb2 = await page.evaluate(() => ({ state: G.debug.state, txt: document.querySelector('.ag-pausebtn').textContent }));
  check('pause button pauses, turns into RESUME, and resumes', pb1.state === 'paused' && /RESUME/.test(pb1.txt) && pb2.state === 'playing' && /PAUSE/.test(pb2.txt), { pb1, pb2 });
  const touchVisible = await page.evaluate(() => getComputedStyle(document.querySelector('.ag-touch')).display);
  check('desktop: no touch controls shown', touchVisible === 'none', touchVisible);
  const hud = await page.evaluate(() => {
    const R = (q) => document.querySelector(q).getBoundingClientRect();
    const c = R('.ag-canvas'), ph = R('.ag-phase'), lv = R('.ag-lives'), pb = R('.ag-pausebtn'), ct = R('.ag-counter');
    return { c: [c.left, c.top, c.right, c.bottom], phase: [ph.left, ph.bottom], lives: [lv.right, lv.bottom], pause: [pb.left, pb.top], counter: [ct.right, ct.top], counterFs: parseFloat(getComputedStyle(document.querySelector('.ag-counter b')).fontSize), phaseFs: parseFloat(getComputedStyle(document.querySelector('.ag-phase b')).fontSize) };
  });
  const near = (a, b) => Math.abs(a - b) <= 4;
  check('phase & lives above the arena, aligned to its edges', hud.phase[1] <= hud.c[1] && hud.lives[1] <= hud.c[1] && near(hud.phase[0], hud.c[0]) && near(hud.lives[0], hud.c[2]), hud);
  check('pause bottom-left and spore counter bottom-right, outside the arena', hud.pause[1] >= hud.c[3] && hud.counter[1] >= hud.c[3] && near(hud.pause[0], hud.c[0]) && near(hud.counter[0], hud.c[2]), hud);
  check('spore counter is the dominant number', hud.counterFs >= hud.phaseFs, hud);
  check('no runtime errors (desktop UI)', errors.length === 0, errors);
  await ctx.close();
}

for (const [name, dev] of [['iphone-portrait', devices['iPhone 13']], ['iphone-landscape', devices['iPhone 13 landscape']], ['iphone-se', devices['iPhone SE']]]) {
  const { page, ctx, errors } = await newPage({ ...dev });
  const tm = await page.evaluate(() => document.querySelector('.ag-root').classList.contains('ag-touchmode'));
  check(`${name}: touch controls auto-enabled`, tm);
  await page.screenshot({ path: join(shots, `${name}-home.png`) });
  await page.tap('.ag-pick[data-color="green"]');
  await page.tap('.ag-begin');
  await page.waitForTimeout(3400);
  const lay = await page.evaluate(() => {
    const c = document.querySelector('.ag-canvas').getBoundingClientRect();
    const p = document.querySelector('.ag-dpad').getBoundingClientRect();
    const f = document.querySelector('.ag-fire').getBoundingClientRect();
    const overlap = (a, b) => !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    return { canvas: [c.width, c.height], padOverlap: overlap(c, p), fireOverlap: overlap(c, f), padInView: p.left >= 0 && p.bottom <= innerHeight, fireInView: f.right <= innerWidth && f.bottom <= innerHeight, scrollW: document.documentElement.scrollWidth, w: innerWidth, padLeftOfFire: p.left < f.left };
  });
  check(`${name}: controls visible and not covering arena`, !lay.padOverlap && !lay.fireOverlap && lay.padInView && lay.fireInView && lay.padLeftOfFire, lay);
  check(`${name}: no horizontal overflow`, lay.scrollW <= lay.w, lay);
  // touch steering via the pad
  const box = await page.locator('.ag-dpad').boundingBox();
  const g = await page.evaluate(() => { const s = G.debug.snakes[3]; s.invMs = 1e9; return s.dir; });
  const target = g === 0 || g === 2 ? 'left' : 'up';
  const tx = target === 'left' ? box.x + box.width * 0.15 : box.x + box.width / 2;
  const ty = target === 'left' ? box.y + box.height / 2 : box.y + box.height * 0.15;
  await page.touchscreen.tap(tx, ty);
  await page.waitForTimeout(300);
  const nd = await page.evaluate(() => G.debug.snakes[3].dir);
  check(`${name}: d-pad steers`, nd === (target === 'left' ? 3 : 0), { g, nd, target });
  const l0 = await page.evaluate(() => { const s = G.debug.snakes[3]; s.inv.push('C'); while (s.body.length < 4) s.body.push({ ...s.body[s.body.length - 1] }); return s.body.length; });
  await page.waitForTimeout(400);
  await page.tap('.ag-fire');
  const act = await page.evaluate(() => ({ ff: G.debug.snakes[3].freeFireMs > 0, ui: document.querySelector('.ag-inv').innerText }));
  await page.waitForTimeout(100);
  await page.evaluate(() => { G.debug.snakes[3].shotCd = 0; G.debug.shots.forEach((s) => (s.active = false)); });
  await page.tap('.ag-fire');
  const l1 = await page.evaluate(() => ({ len: G.debug.snakes[3].body.length, shots: G.debug.shots.filter((s) => s.active && s.owner.color === 'green').length }));
  check(`${name}: ACTION button uses the power-up, then shoots`, act.ff && l1.shots === 1 && /TAP ACTION TO FIRE/.test(act.ui), { l0, l1, act });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(shots, `${name}-play.png`) });
  check(`${name}: no runtime errors`, errors.length === 0, errors);
  await ctx.close();
}

// Embed isolation test
{
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('file://' + join(root, 'docs/embed-test.html'));
  await page.waitForTimeout(300);
  const iso = await page.evaluate(() => ({ bodyFont: getComputedStyle(document.body).fontFamily, h1: getComputedStyle(document.querySelector('h1')).fontSize, globals: Object.keys(window).filter((k) => /arena/i.test(k)), h: document.querySelector('[data-arena-game]').getBoundingClientRect().height }));
  check('embed: host page styles untouched', /Georgia/.test(iso.bodyFont), iso);
  check('embed: only one global (ArenaGame)', iso.globals.length === 1 && iso.globals[0] === 'ArenaGame', iso.globals);
  check('embed: container gets a usable height', iso.h > 400, iso.h);
  // arrow keys shouldn't be hijacked before the user clicks into the game
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(200);
  const sy = await page.evaluate(() => scrollY);
  check('embed: arrow keys scroll host page until game is clicked', sy > 0, sy);
  await page.screenshot({ path: join(shots, 'embed.png') });
  check('embed: no runtime errors', errors.length === 0, errors);
  await ctx.close();
}

await browser.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
