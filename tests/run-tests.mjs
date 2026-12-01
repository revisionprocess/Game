// Automated gameplay tests. Run: node tests/run-tests.mjs
// Uses the Playwright + Chromium available in the dev environment.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/arena-game.js'), 'utf8');
const shots = join(root, 'tests/screenshots');
mkdirSync(shots, { recursive: true });

const html = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>html,body{margin:0;height:100%;background:#000}#g{width:100vw;height:100vh}</style></head><body><div id="g"></div><script>${src}</script><script>window.G = ArenaGame.mount(document.getElementById('g'), {standalone:true, debug:true});</script></body></html>`;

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
  await page.setContent(html);
  await page.waitForTimeout(150);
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
      return humans.length === 1 && humans[0].color === c && d.state === 'ready';
    }, color);
    check(`select ${color} -> human controls ${color}`, ok);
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
  check('shooting costs exactly 1 segment', res.shoot.fired && res.shoot.len === 6 && res.shoot.activeShots === 1, res.shoot);
  check('shooting at length 1 does nothing (no death)', !res.shoot1.fired && res.shoot1.len === 1 && res.shoot1.state === 'alive', res.shoot1);
  check('shot cooldown prevents spam', res.cooldown.a && !res.cooldown.b && res.cooldown.len === 3, res.cooldown);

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
  check('projectile removes 2 segments', pr.before - pr.after === 2 || pr.blueState !== 'alive', pr);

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
      const live = d.bombs.filter((b) => b.active && b.timer > 0);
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
console.log('\nStarting-phase selection');
{
  const { page, ctx, errors } = await newPage();
  const val = () => page.evaluate(() => document.querySelector('.ag-overlay.ag-show .ag-rs-val b')?.textContent);
  await page.click('.ag-pick[data-color="yellow"]');
  const s1 = await page.evaluate(() => ({ screen: G.debug.screen, start: G.debug.startRound }));
  check('choosing a color opens the round selector', s1.screen === 'ready' && (await val()) === '1' && s1.start === 1, s1);
  await page.click('[data-step="-1"]', { force: true });
  check('cannot go below Round 1 (minus disabled)', (await val()) === '1' && await page.evaluate(() => document.querySelector('[data-step="-1"]').disabled));
  await page.click('[data-step="1"]'); await page.click('[data-step="1"]'); await page.click('[data-step="1"]');
  check('+ raises the starting round', (await val()) === '4');
  await page.keyboard.press('ArrowRight');
  check('arrow keys adjust the round', (await val()) === '5');
  await page.keyboard.press('ArrowLeft');
  const info = await page.evaluate(() => document.querySelector('.ag-rs-info').textContent);
  check('selector shows the phase conditions', /Boredom/.test(info) && /Rivals: /.test(info), info);
  // hold to repeat
  const plus = await page.locator('[data-step="1"]').boundingBox();
  await page.mouse.move(plus.x + plus.width / 2, plus.y + plus.height / 2);
  await page.mouse.down(); await page.waitForTimeout(2200); await page.mouse.up();
  const held = +(await val());
  check('holding + repeats up to Phase 10', held === 10, held);
  await page.evaluate(() => G.debug.setStartRound(4));
  await page.click('[data-act="start"]');
  const st = await page.evaluate(() => { const d = G.debug; const want = d.roundSettings(4); return { round: d.round, state: d.state, ai: d.settings.aiLevel, tick: d.tickMs, bombs: JSON.stringify(d.settings.bombs), want: { ai: want.aiLevel, tick: want.tickMs, bombs: JSON.stringify(want.bombs) }, color: d.snakes.find((x) => x.isHuman).color }; });
  check('PLAY starts on the chosen round', st.round === 4 && st.state === 'countdown', st);
  check('chosen round uses exactly the natural-progression settings', st.ai === st.want.ai && st.tick === st.want.tick && st.bombs === st.want.bombs, st);
  check('HUD shows the chosen phase', (await page.textContent('.ag-phase b')) === '4');

  // natural progression from a chosen start
  const nxt = await page.evaluate(() => {
    const d = G.debug; d.skipCountdown();
    const y = d.snakes[2]; y.invMs = 1e9;
    for (let i = 0; i < d.settings.goal; i++) d.collectScore();
    const stillHere = d.round;
    d.action('advance');
    return { stillHere, round: d.round, ai: d.settings.aiLevel, want: d.roundSettings(5).aiLevel, tick: d.tickMs, wantTick: d.roundSettings(5).tickMs, state: d.state };
  });
  check('a chosen start progresses like normal (goal, then ENTER → next phase)', nxt.stillHere === 4 && nxt.state === 'playing' && nxt.round === 5 && nxt.ai === nxt.want && nxt.tick === nxt.wantTick, nxt);

  // death -> game over -> picker defaults to 1, color kept, clean start
  const death = await page.evaluate(() => {
    const d = G.debug; d.skipCountdown();
    d.spawnBomb(20, 13, 4, 3000);
    const y = d.snakes[2]; y.lives = 1; y.invMs = 0; y.shotCd = 0;
    while (y.body.length < 4) y.body.push({ ...y.body[y.body.length - 1] });
    (y.freeFireMs = 1e6, d.fire(y));
    d.setBody(y, [[10, 0], [9, 0], [8, 0]], 0); d.tick();
    d.advance(50);
    return { screen: d.screen, start: d.startRound, shown: document.querySelector('.ag-overlay.ag-show .ag-rs-val b')?.textContent, firstBtn: document.querySelector('.ag-overlay.ag-show .ag-btn')?.textContent };
  });
  check('dying shows Game Over with the round selector', death.screen === 'out' && death.shown === '1', death);
  check('Game Over selector defaults to Round 1 (not the round you died on)', death.start === 1, death);
  check('PLAY is the primary Game Over action', death.firstBtn === 'PLAY', death);
  await page.click('.ag-overlay.ag-show [data-step="1"]');
  await page.click('.ag-overlay.ag-show [data-act="newgame"]');
  const fresh = await page.evaluate(() => { const d = G.debug; return { round: d.round, state: d.state, color: d.snakes.find((x) => x.isHuman).color, lives: d.snakes.map((x) => x.lives), lens: d.snakes.map((x) => x.body.length), bombs: d.bombs.filter((b) => b.active).length, shots: d.shots.filter((x) => x.active).length, power: d.powerAvailable, ai: d.settings.aiLevel, tick: d.tickMs, wantAi: d.roundSettings(2).aiLevel, wantTick: d.roundSettings(2).tickMs, bombTimer: d.bombTimer, inv: d.snakes.map((x) => x.invMs) }; });
  check('restart keeps the character color', fresh.color === 'yellow', fresh);
  check('restart on the chosen round (2) with its settings', fresh.round === 2 && fresh.state === 'countdown' && fresh.ai === fresh.wantAi && fresh.tick === fresh.wantTick, fresh);
  check('nothing carries over (lives, bodies, bombs, shots, power-up, timers)', fresh.lives.every((l) => l === 4) && fresh.lens.every((l) => l === 3) && fresh.bombs === 0 && fresh.shots === 0 && fresh.power && fresh.bombTimer >= 5000 && fresh.inv.every((v) => v === 0), fresh);

  // pause state never carries over
  const pz = await page.evaluate(() => { const d = G.debug; d.skipCountdown(); d.pause(); d.action('quit'); d.chooseColor('yellow'); d.action('start'); return { state: d.state, round: d.round }; });
  check('pause state does not carry into a new run', pz.state === 'countdown' && pz.round === 1, pz);

  // loss via watching -> final screen also has the picker at 1
  const watch = await page.evaluate(() => {
    const d = G.debug; d.setStartRound(3); d.action('start'); d.skipCountdown();
    const y = d.snakes[2]; y.lives = 1; y.invMs = 0; d.setBody(y, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50);
    d.action('watch');
    const [r, b, , g] = d.snakes; [b, g].forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; }); r.invMs = 1e9;
    d.advance(1500);
    return { screen: d.screen, start: d.startRound, shown: document.querySelector('.ag-overlay.ag-show .ag-rs-val b')?.textContent };
  });
  check('final Game Over after watching also defaults to Round 1', watch.screen === 'over' && watch.start === 1 && watch.shown === '1', watch);
  await page.screenshot({ path: join(shots, 'gameover-picker.png') });
  await page.evaluate(() => { G.debug.action('select'); G.debug.chooseColor('blue'); G.debug.setStartRound(6); });
  await page.screenshot({ path: join(shots, 'round-select.png') });
  check('no runtime errors (round selection)', errors.length === 0, errors);
  await ctx.close();
}
{
  const { page, ctx, errors } = await newPage({ ...devices['iPhone 13'] });
  await page.tap('.ag-pick[data-color="red"]');
  await page.tap('[data-step="1"]'); await page.tap('[data-step="1"]');
  const v = await page.evaluate(() => G.debug.startRound);
  await page.screenshot({ path: join(shots, 'iphone-round-select.png') });
  await page.tap('[data-act="start"]');
  const r = await page.evaluate(() => G.debug.round);
  check('iPhone: tap − / + and PLAY works', v === 3 && r === 3, { v, r });
  check('iPhone: no runtime errors', errors.length === 0, errors);
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log('\nPhases, scoring & power-ups');
{
  const { page, ctx, errors } = await newPage();
  await page.click('.ag-pick[data-color="red"]');
  const noSlider = await page.evaluate(() => !document.querySelector('.ag-mode, .ag-slider') && !/EASY|MEDIUM|HARD/.test(document.querySelector('.ag-overlay').innerText));
  check('difficulty selection is gone', noSlider);
  await page.click('[data-act="start"]');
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

  // knocking out every rival doesn't end the phase; they come back
  const ko = await page.evaluate(() => {
    const d = G.debug; const [red, blue, yellow, green] = d.snakes; red.invMs = 1e9;
    [blue, yellow, green].forEach((s) => { d.freeze(s); s.lives = 0; s.state = 'out'; });
    d.advance(300);
    const mid = { round: d.round, rivals: [blue, yellow, green].map((s) => s.state) };
    d.advance(d.BALANCE.rivalReturnMs + 500);
    return { mid, back: [blue, yellow, green].map((s) => s.state + ':' + s.lives) };
  });
  check('all rivals out: phase continues, rivals return', ko.mid.round === 2 && ko.back.every((r) => r === 'alive:4'), ko);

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

  // B: player-colored bomb that hurts rivals, not its owner; credit +5
  const bomb = await page.evaluate(() => {
    const d = G.debug; d.chooseColor('blue'); d.setRound(4); d.startMatch(); d.skipCountdown(); d.setNoAI(true);
    const [red, blue, yellow, green] = d.snakes; d.freeze(yellow); d.freeze(green); d.clearSpores(); d.clearBombs(); d.bombTimer = 1e9; d.powerupTimer = 1e9;
    red.invMs = 0; blue.invMs = 0; red.lives = 4; blue.lives = 4;
    blue.inv.push('B'); d.advance(400);
    d.setBody(blue, [[10, 20], [9, 20], [8, 20]], 0); d.actionPress();
    const b = d.bombs.find((x) => x.active);
    const placed = b ? { owner: b.owner && b.owner.color, x: b.x, y: b.y, r: b.r, cd: b.total } : null;
    // keep blue sitting inside its own bomb, put red's head inside too
    const pts0 = d.phaseSpores;
    for (let t = 0; t < 2800; t += 50) { d.setBody(blue, [[10, 20], [9, 20], [8, 20]], 0); d.setBody(red, [[11, 21], [12, 21], [13, 21]], 1); d.advance(50); if (red.lives < 4) break; }
    return { placed, blue: blue.lives, red: red.lives, pts: d.phaseSpores - pts0 };
  });
  check('B drops a bomb in the player color with a countdown', bomb.placed && bomb.placed.owner === 'blue' && bomb.placed.cd === 2500, bomb);
  check('the bomb hurts rivals in range but not its owner', bomb.red === 3 && bomb.blue === 4, bomb);
  check('a bomb kill counts as the player taking a life (+5)', bomb.pts === 5, bomb);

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

  // game over shows the score; picker capped at 10
  const go = await page.evaluate(() => { const d = G.debug; d.action('quit'); d.chooseColor('yellow'); d.setStartRound(4); d.action('start'); d.skipCountdown(); for (let i = 0; i < 7; i++) d.collectScore(); const y = d.snakes[2]; y.lives = 1; y.invMs = 0; y.immuneMs = 0; d.setBody(y, [[10, 0], [9, 0], [8, 0]], 0); d.tick(); d.advance(50); return { screen: d.screen, start: d.startRound, text: document.querySelector('.ag-overlay.ag-show').innerText }; });
  check('Game Over shows the final score and phase', go.screen === 'out' && /Score 7/.test(go.text) && /Phase 4/.test(go.text) && go.start === 1, go);
  await page.evaluate(() => G.debug.setStartRound(50));
  const cap = await page.evaluate(() => ({ v: G.debug.startRound, plusOff: document.querySelector('.ag-overlay.ag-show [data-step="1"]').disabled }));
  check('starting-phase picker stops at Phase 10', cap.v === 10 && cap.plusOff, cap);
  await page.click('.ag-overlay.ag-show [data-act="newgame"]');
  const st10 = await page.evaluate(() => { const d = G.debug; d.skipCountdown(); return { round: d.round, score: d.totalScore, notice: document.querySelector('.ag-notice.ag-show')?.innerText.replace(/\s+/g, ' ').trim() }; });
  check('starting on Phase 10 works (score reset, final notice)', st10.round === 10 && st10.score === 0 && st10.notice === 'FINAL PHASE SURVIVE AS LONG AS YOU CAN', st10);

  // head size + solid color
  const head = await page.evaluate(() => G.debug.BALANCE.headScale);
  check('head is about one cell (segment-sized)', head >= 0.9 && head <= 1.25, head);
  check('no runtime errors (phases / scoring / power-ups)', errors.length === 0, errors);
  await ctx.close();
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
  check('no branding text visible', !/mushmash|roots|shroom/i.test(txt), txt.slice(0, 200));
  // real click on a color, then keyboard
  await page.click('.ag-pick[data-color="blue"]');
  await page.screenshot({ path: join(shots, 'desktop-ready.png') });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3300);
  const st = await page.evaluate(() => ({ state: G.debug.state, human: G.debug.snakes.find((s) => s.isHuman).color }));
  check('click to pick + Enter to start -> playing', st.state === 'playing' && st.human === 'blue', st);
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
  const lenBefore = await page.evaluate(() => { const b = G.debug.snakes[1]; b.shotCd = 0; return b.body.length; });
  await page.keyboard.press('Space');
  const lenAfter = await page.evaluate(() => G.debug.snakes[1].body.length);
  check('Space: C activates, then Space fires', lenAfter === lenBefore - 1, { lenBefore, lenAfter });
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
  await page.tap('.ag-pick[data-color="green"]');
  await page.screenshot({ path: join(shots, `${name}-ready.png`) });
  await page.tap('[data-act="start"]');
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
  await page.evaluate(() => { G.debug.snakes[3].shotCd = 0; });
  await page.tap('.ag-fire');
  const l1 = await page.evaluate(() => G.debug.snakes[3].body.length);
  check(`${name}: ACTION button uses the power-up, then shoots`, act.ff && l1 === l0 - 1 && /TAP ACTION TO FIRE/.test(act.ui), { l0, l1, act });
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
