/*
 * MushMash Mobile — iPhone edition (portrait, full screen, swipe controls).
 * Forked from the desktop edition (v19), which stays frozen. Gameplay, AI, balance,
 * art and audio are the desktop game's; this file differs only where the phone needs it:
 *   - a portrait arena (25 x 45 cells, about the same area as the desktop's 41 x 27)
 *   - a full-screen canvas with the board fitted inside the iPhone safe area
 *   - swipe anywhere to steer, one circular power-up ACTION button, a compact top HUD
 *   - opponent lives in a collapsible drawer, touch versions of every keyboard command
 *
 * Usage: <div data-arena-game data-standalone></div> (auto-mounts), or MushMashMobile.mount(el, opts).
 * Only one global is created: window.MushMashMobile.
 */
(function (global) {
  'use strict';

  // ====================================================================
  // CONFIG
  // ====================================================================
  // Portrait arena. 25 x 45 = 1125 cells (desktop: 41 x 27 = 1107), so spore density,
  // Boredom coverage and pacing stay the same; the board just stands upright for a phone.
  const COLS = 25;
  const ROWS = 45;
  const N = COLS * ROWS;
  const CX = 12; // center cell
  const CY = 22;

  const STEP_MS = 1000 / 60;      // fixed simulation step
  // Snake step time is set per phase by roundSettings() (see BALANCE).
  const START_LEN = 3;
  const START_LIVES = 4;
  const RESPAWN_DELAY_MS = 1600;
  const INVINCIBLE_MS = 2400;

  const SHOT_SPEED = 26;          // cells per second (~3.4x snake speed)
  const SHOT_RANGE = 14;          // cells before fizzling
  const SHOT_DAMAGE = 2;          // segments removed on hit
  const SHOT_COOLDOWN_MS = 420;

  // Spore numbers live in BALANCE.spores (below).


  const RING_MIN = 4.55;          // central ring obstacle radius band (cells)
  const RING_MAX = 6.1;
  const GATE_HALF = 2;            // top/bottom wrap gate = columns CX-2..CX+2

  const COLORS = ['red', 'blue', 'yellow', 'green'];
  const DX = [0, 1, 0, -1];       // 0 up, 1 right, 2 down, 3 left
  const DY = [-1, 0, 1, 0];
  const OPP = [2, 3, 0, 1];

  // Same corners as the desktop (red top-left, blue top-right, yellow bottom-left, green bottom-right).
  // On the upright board everyone starts facing along the long axis, toward the far end.
  const SPAWNS = {
    red: { x: 4, y: 5, dir: 2 },
    blue: { x: 20, y: 5, dir: 2 },
    yellow: { x: 4, y: 39, dir: 0 },
    green: { x: 20, y: 39, dir: 0 }
  };

  const PAL = {
    red: { name: 'Red', main: '#ff4b4b', light: '#ff9d92', dark: '#a8162b', face: '#ffc2b8', spot: '#fff0ec' },
    blue: { name: 'Blue', main: '#3d8dff', light: '#9cc8ff', dark: '#163e9c', face: '#bcd9ff', spot: '#eef5ff' },
    yellow: { name: 'Yellow', main: '#ffd23f', light: '#ffe995', dark: '#a87d00', face: '#fff0b3', spot: '#fffbea' },
    green: { name: 'Green', main: '#37d06e', light: '#9eefb7', dark: '#127a3a', face: '#c3f5d2', spot: '#effff3' }
  };
  const GOLD = { name: 'Gold', main: '#ffc83a', light: '#fff0a8', dark: '#9a6400', face: '#fff3c9', spot: '#ffffff' };
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
  }
  const MOON = { main: '#f4ecc8', light: '#fffbe8', dark: '#c9bf98' };
  const OUTLINE = '#1b1016';

  // ====================================================================
  // BALANCE — every gameplay tuning value lives here.
  // A run moves through numbered PHASES. Phase 1 = Growth, 2 = Competition,
  // 3+ = Boredom; pressure then ramps smoothly up to phase 30 (and holds).
  // ====================================================================
  const BALANCE = {
    // --- phases: exactly 10. Goal = own-color spores collected in that phase. Phase 10 is endless. ---
    phaseGoals: [15, 30, 45, 60, 75, 90, 105, 120, 135],   // phases 1–9 (spore points)
    finalPhaseTarget: 150,        // Phase 10 shows "GOAL: 150+" but never caps the counter
    killPoints: 5,                // spore points for each life you take from a rival (not ties, not Boredom/AI kills)
    moonPoints: 5,                // spore points for collecting the full moon (plus moon.growth length)
    finalPhase: 10,
    // Reaching a goal unlocks ENTER (or the on-screen button) to move on; play continues meanwhile.

    // --- what each phase introduces ---
    ringFromPhase: 2,             // the center ring ("cornucopia") rises in this phase
    bombsFromPhase: 3,            // Boredom starts here
    phase1PassiveAI: true,        // Phase 1 rivals never shoot at or hunt the player

    // --- between phases ---
    resetPlayersEachPhase: true,  // every new phase: all four players back to start length, full lives, home corner
    // A rival with 0 lives stays out for the rest of the phase. Knocking out all three completes the phase.
    // Phase 10 is endless: clearing all three brings them back as a new, stronger wave.
    finalWaves: {
      returnDelayMs: 5000,       // pause before the next wave returns (countdown rings at their corners)
      aiStepsPerWave: 3,         // each wave moves the rivals' skill this far up the difficulty curve (it tops out at the curve's end)
      extraLengthPerWave: 2,     // each wave starts this many segments longer...
      maxStartLength: 15         // ...up to this length
    },

    // --- difficulty: one progression for everyone, driven by the phase ---
    // Each phase counts as `phaseWeight` steps on the internal 1..curvePhases difficulty curve
    // (Phase 1 = 1, Phase 10 = 19). In the endless Phase 10 pressure keeps building:
    phaseWeight: 2.0,
    finalRampEveryMs: 45000,      // every this long in Phase 10...
    finalRampStep: 1,             // ...the curve moves up this much...
    finalRampMax: 30,             // ...up to this point

    // --- spores ---
    spores: { max: 24, start: 14, spawnMs: 520, lifeMs: 30000 },

    // --- overall scaling: AI strength goes from `aiFrom` (phase 1) to `aiTo` (phase `curvePhases`) ---
    curvePhases: 30,
    curveExponent: 1.15,          // >1 = gentler early, steeper late
    aiFrom: { goldenRange: 6, shootChance: 0.05, shootRange: 6,  shootMinLen: 7, dodge: 0.30, mistake: 0.16, noise: 36, huntAdv: 10, huntMin: 14, humanShotFactor: 0.2, humanHuntPenalty: 120 },
    aiTo:   { goldenRange: 60, shootChance: 0.85, shootRange: 14, shootMinLen: 3, dodge: 0.99, mistake: 0.00, noise: 4,  huntAdv: 2,  huntMin: 5,  humanShotFactor: 1.0, humanHuntPenalty: 40 },
    aiRampEveryMs: 40000,         // within one phase, rivals get a little bolder every this long...
    aiRampMax: 2,                 // ...up to this many steps (stops stalemates)
    // labels shown in the phase picker (by phase number)
    bands: [[2, 'Gentle'], [4, 'Rising'], [6, 'Challenging'], [8, 'Difficult'], [9, 'Brutal'], [Infinity, 'Final']],

    // --- game speed: ms per snake step (lower = faster) ---
    baseTickMs: 135,
    gentlePhases: 3,              // no speed-up before this phase
    tickStepMs: 1.8,              // faster by this per curve step after that...
    minTickMs: 94,                // ...down to this top speed

    // --- Boredom Bombs ---
    bomb: {
      firstDelayMs: 7000,         // quiet time when bombs first switch on
      baseIntervalMs: 18000, intervalStepMs: 560, minIntervalMs: 4500,
      baseRadius: 2.8, radiusStep: 0.2,       // cells
      maxAreaFraction: 0.2,       // a single bomb never covers more than 20% of the arena
      radiusJitter: 0.25,         // each bomb is 75–100% of the phase's radius
      baseCountdownMs: 6000, countdownStepMs: 110, minCountdownMs: 2800,
      escapeMarginMs: 1300,       // countdown is always >= time to walk out from the center + this
      maxActiveBase: 1, maxActiveEveryPhases: 6, maxActiveCap: 4,
      detonationMs: 450
    },

    // --- Full Moon (center growth) ---
    moon: { growth: 3, respawnMs: 20000 },
    // --- Phase 10: the golden key replaces the moon inside the Red Castle ---
    goldenKey: { growth: 3, points: 100, respawnMs: 20000 },

    // --- Power-up mushrooms (white & gold, lettered). Collected into the inventory, used with Space. ---
    powerups: {
      firstDelayMs: 12000,
      intervalMs: Math.round(30000 / 1.1),   // 10% more often than the old golden mushroom (every 30 s)
      lifetimeMs: 14000,                     // fades if nobody takes it
      maxOnBoard: 2,
      weights: { A: 1, B: 1, C: 1, D: 1 },   // relative odds of each letter
      inventoryMax: 6
    },
    abilities: {
      A: { name: 'Invincibility', durationMs: 8000, warnMs: 2000 },
      B: { name: 'Bomb Trap', radius: 3.2, awareRollMs: 4000 },   // stays armed for the phase; a rival's head inside sets it off
      C: { name: 'Free Fire', durationMs: 10000, cooldownMs: 300, costsSegment: false },   // shots are free
      D: { name: 'Speed Boost', durationMs: 8000, speedFactor: 1.8 },   // hold Space while active
      activationLockMs: 350                  // stops one key press from using two power-ups
    },
    // --- Rare colored hearts: +1 life, only for the matching color ---
    hearts: { firstDelayMs: 45000, intervalMs: 75000, lifetimeMs: 15000 },

    // --- look ---
    headScale: 1.12               // head size in cells (a body segment is ~0.9)
  };
  const BOMB_MAX_RADIUS = Math.sqrt(BALANCE.bomb.maxAreaFraction * COLS * ROWS / Math.PI);

  function phaseGoal(phase) {
    return phase >= BALANCE.finalPhase ? Infinity : BALANCE.phaseGoals[Math.max(1, phase) - 1];
  }

  // One function turns a phase (plus any Phase-10 overtime) into every phase-dependent setting.
  // Used both for natural progression and for a chosen starting phase.
  function roundSettings(round, overtimeSteps) {
    const B = BALANCE, BB = B.bomb;
    const r = Math.min(B.finalPhase, Math.max(1, round | 0));
    const eff = Math.min(Math.max(B.finalRampMax, 1 + (r - 1) * B.phaseWeight), 1 + (r - 1) * B.phaseWeight + (overtimeSteps || 0) * B.finalRampStep);
    const t = Math.pow(Math.min(1, (eff - 1) / (B.curvePhases - 1)), B.curveExponent);
    const ai = {};
    for (const key in B.aiFrom) ai[key] = B.aiFrom[key] + (B.aiTo[key] - B.aiFrom[key]) * t;
    for (const key of ['shootRange', 'shootMinLen', 'huntAdv', 'huntMin', 'goldenRange']) ai[key] = Math.round(ai[key]);
    ai.name = B.bands.find((b) => r <= b[0])[1];
    if (r === 1 && B.phase1PassiveAI) { ai.humanShotFactor = 0; ai.humanHuntPenalty = 10000; }
    const tickMs = Math.round(Math.max(B.minTickMs, B.baseTickMs - Math.max(0, eff - B.gentlePhases) * B.tickStepMs));
    const k = Math.max(0, eff - (1 + (B.bombsFromPhase - 1) * B.phaseWeight));   // curve steps of Boredom so far
    const bombs = {
      enabled: r >= B.bombsFromPhase,
      intervalMs: Math.round(Math.max(BB.minIntervalMs, BB.baseIntervalMs - k * BB.intervalStepMs)),
      radius: Math.min(BOMB_MAX_RADIUS, BB.baseRadius + k * BB.radiusStep),
      maxActive: Math.min(BB.maxActiveCap, BB.maxActiveBase + Math.floor(k / BB.maxActiveEveryPhases)),
      countdownMs: 0
    };
    bombs.countdownMs = Math.round(Math.max(BB.minCountdownMs, BB.baseCountdownMs - k * BB.countdownStepMs,
      Math.ceil(bombs.radius + 1) * tickMs + BB.escapeMarginMs));
    return {
      round: r, phase: r, ai, aiLevel: t, tickMs, bombs, eff,
      ring: r >= B.ringFromPhase && r < B.finalPhase,
      castle: r >= B.finalPhase,
      goal: phaseGoal(r),
      powerupIntervalMs: B.powerups.intervalMs
    };
  }

  // ====================================================================
  // STATIC GRID HELPERS (shared by all instances)
  // ====================================================================
  const RING_MASK = new Uint8Array(N);   // cells of the center ring when it's up
  (function buildRing() {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const dx = x - CX, dy = y - CY;
        const d = Math.sqrt(dx * dx + dy * dy);
        const inGap = Math.abs(dx) <= 1 || Math.abs(dy) <= 1;
        if (d >= RING_MIN && d <= RING_MAX && !inGap) RING_MASK[y * COLS + x] = 1;
      }
    }
  })();
  const CENTER_IDX = CY * COLS + CX;
  // Cells in the middle of each ring opening; used to steer bounces toward a gap.
  const GAP_POINTS = [[CX, CY - 5], [CX + 5, CY], [CX, CY + 5], [CX - 5, CY]];

  // ---- Phase 10: the Red Castle. Two square walls around the center, openings on opposite sides. ----
  // Everything about its shape comes from CASTLE_CFG; the walls, collision, drawing and reward spot all derive from it.
  const CASTLE_CFG = {
    center: [CX, CY],            // also where the golden key appears
    layers: [                    // outermost first. half = distance from the center to the wall (cells)
      { half: 5, gap: 'bottom' },  // outer defensive wall: entrance at the bottom
      { half: 2, gap: 'top' }      // inner wall around the reward chamber: opening at the top
    ],
    gapWidth: 3,                 // opening width (cells)
    wallThickness: 1             // corridor width = outer.half - inner.half - wallThickness (= 2); chamber = 2*inner.half - 1 (= 3x3)
  };
  const CASTLE = (() => {
    const [cx, cy] = CASTLE_CFG.center;
    const hw = (CASTLE_CFG.gapWidth - 1) / 2;
    const walls = CASTLE_CFG.layers.map(({ half, gap }) => ({
      x0: cx - half, y0: cy - half, x1: cx + half, y1: cy + half,
      gap: { x0: cx - hw, x1: cx + hw, y: gap === 'top' ? cy - half : cy + half }
    }));
    const o = walls[0];
    return { walls, towers: [[o.x0, o.y0], [o.x1, o.y0], [o.x0, o.y1], [o.x1, o.y1]] };
  })();
  const CASTLE_MASK = new Uint8Array(N);
  (function buildCastle() {
    for (const w of CASTLE.walls) {
      for (let y = w.y0; y <= w.y1; y++) {
        for (let x = w.x0; x <= w.x1; x++) {
          const edge = x === w.x0 || x === w.x1 || y === w.y0 || y === w.y1;
          const inGap = y === w.gap.y && x >= w.gap.x0 && x <= w.gap.x1;
          if (edge && !inGap) CASTLE_MASK[y * COLS + x] = 1;
        }
      }
    }
  })();
  const CASTLE_GAPS = CASTLE.walls.map((w) => [CX, w.gap.y]);

  function isGateColumn(x) { return Math.abs(x - CX) <= GATE_HALF; }

  // Step from (x,y) in direction d. Returns the new cell index, or -1 for a deadly wall.
  // Left/right always wrap; top/bottom wrap only through the center gate columns.
  function stepIdx(x, y, d) {
    let nx = x + DX[d], ny = y + DY[d];
    if (nx < 0) nx = COLS - 1; else if (nx >= COLS) nx = 0;
    if (ny < 0 || ny >= ROWS) {
      if (!isGateColumn(nx)) return -1;
      ny = ny < 0 ? ROWS - 1 : 0;
    }
    return ny * COLS + nx;
  }
  const ix = (i) => i % COLS;
  const iy = (i) => (i / COLS) | 0;

  function wrapDist(ax, ay, bx, by) {
    const dx = Math.abs(ax - bx);
    return Math.min(dx, COLS - dx) + Math.abs(ay - by);
  }

  // ====================================================================
  // SCOPED CSS (injected once)
  // ====================================================================
  const CSS = `
.ag-root{--sat:0px;--sab:0px;--sal:0px;--sar:0px;--hud:46px;--act:68px;position:relative;display:block;width:100%;height:100%;min-height:300px;background:#120c08;color:#f4f1ea;font-family:ui-rounded,"SF Pro Rounded",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;outline:none;box-sizing:border-box;line-height:1.25;text-align:left;overscroll-behavior:none}
.ag-root *,.ag-root *::before,.ag-root *::after{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
.ag-root button{font-family:inherit;touch-action:manipulation}
.mm-probe{position:absolute;visibility:hidden;pointer-events:none;top:0;left:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
.ag-canvas{position:absolute;left:0;top:0;display:block}
/* ---------- top HUD ---------- */
.mm-hud{position:absolute;left:0;right:0;top:0;z-index:3;padding:var(--sat) calc(var(--sar) + 8px) 0 calc(var(--sal) + 8px);background:linear-gradient(rgba(10,7,5,.92),rgba(10,7,5,.78));box-shadow:0 1px 0 rgba(255,255,255,.07),0 6px 18px rgba(0,0,0,.35)}
.mm-hudrow{display:flex;align-items:center;gap:8px;height:var(--hud)}
.mm-phase{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;line-height:1}
.mm-phase small{font-size:9px;font-weight:900;letter-spacing:.16em;color:rgba(255,255,255,.62)}
.mm-phase b{font-size:22px;font-weight:900;color:#ffd23f;font-variant-numeric:tabular-nums;line-height:1}
.mm-phase b em{font-style:normal;font-size:11px;font-weight:900;letter-spacing:.06em;color:#ff8a8a;margin-left:3px}
.mm-lives{flex:0 1 auto;display:flex;align-items:center;gap:4px;min-width:0;line-height:1}
.ag-heartrow{display:flex;gap:1px;font-size:25px;color:var(--c,#ff4b4b);text-shadow:0 1px 0 rgba(0,0,0,.6)}
.ag-heartrow i{font-style:normal}
.ag-heartrow i.ag-empty{color:rgba(255,255,255,.17)}
.ag-heartrow b{font-size:15px;font-weight:900;color:#fff;align-self:center;margin-left:2px}
.ag-imm{color:#ffd23f;font-weight:900;font-size:12px;white-space:nowrap}
.mm-spores{flex:1 1 auto;display:flex;align-items:baseline;justify-content:center;gap:4px;min-width:0;line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap}
.mm-spores i{align-self:center;flex:0 0 auto;width:11px;height:11px;border-radius:50%;background:var(--c,#ffd23f);box-shadow:0 0 0 2px rgba(0,0,0,.55),0 0 8px var(--c,#ffd23f)}
.mm-spores b{font-size:24px;font-weight:900;color:#fff}
.mm-spores span{font-size:16px;font-weight:900;color:rgba(255,255,255,.62)}
.mm-spores.ag-met b,.mm-spores.ag-met span{color:#ffd23f}
.mm-hudbtn{flex:0 0 auto;height:34px;min-width:34px;padding:0 8px;border-radius:10px;border:1.5px solid rgba(255,255,255,.2);background:rgba(255,255,255,.07);color:#fff;display:flex;align-items:center;justify-content:center;gap:3px;font:900 11px system-ui,sans-serif;letter-spacing:.08em;cursor:pointer}
.mm-hudbtn svg{width:14px;height:14px;transition:transform .2s}
.mm-hudbtn[aria-expanded="true"]{background:rgba(255,210,63,.18);border-color:rgba(255,210,63,.6)}
.mm-hudbtn[aria-expanded="true"] svg{transform:rotate(180deg)}
.mm-hudbtn:active{transform:scale(.94)}
.mm-pausebtn{width:34px;padding:0;font-size:13px}
/* ---------- collapsible drawer: opponent lives + sound ---------- */
.mm-drawer{position:absolute;right:calc(var(--sar) + 8px);top:calc(var(--sat) + var(--hud) + 4px);z-index:3;display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:14px;background:rgba(14,10,8,.9);border:1px solid rgba(255,255,255,.12);box-shadow:0 10px 30px rgba(0,0,0,.5);transform-origin:top right;transform:scale(.9);opacity:0;visibility:hidden;transition:opacity .15s,transform .15s,visibility 0s linear .15s}
.mm-drawer.ag-show{opacity:1;visibility:visible;transform:none;transition:opacity .15s,transform .15s}
.ag-rivals{display:flex;flex-direction:column;gap:5px}
.ag-rgroup{display:flex;align-items:center;gap:4px;padding:4px 8px;border-radius:999px;background:rgba(255,255,255,.05)}
.ag-rgroup i{display:block;width:10px;height:10px;border-radius:50%;background:var(--c);box-shadow:0 0 0 1.5px rgba(0,0,0,.6)}
.ag-rgroup i.ag-lost{background:transparent;box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.22)}
.ag-rgroup.ag-elim{opacity:.5}
.mm-drawrow{display:flex;gap:6px;justify-content:flex-end}
.ag-audbtn{width:38px;height:34px;border-radius:10px;border:1.5px solid rgba(255,255,255,.22);background:rgba(255,255,255,.07);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.ag-audbtn svg{width:58%;height:58%}
.ag-audbtn.ag-off{color:rgba(255,255,255,.4);border-color:rgba(255,255,255,.12)}
.ag-audbtn .ag-slash{display:none}
.ag-audbtn.ag-off .ag-slash{display:inline}
/* ---------- in-game messages ---------- */
.ag-toast{position:absolute;left:50%;top:calc(var(--sat) + var(--hud) + 10px);z-index:2;transform:translate(-50%,-6px);max-width:min(88%,420px);padding:6px 14px;border-radius:999px;background:rgba(0,0,0,.74);font-size:13px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:0;transition:opacity .25s,transform .25s;pointer-events:none}
.ag-toast.ag-show{opacity:1;transform:translate(-50%,0)}
.ag-notice{position:absolute;left:50%;bottom:calc(var(--sab) + var(--act) + 40px);z-index:4;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:3px;min-width:min(78vw,320px);padding:14px 22px;border-radius:18px;background:rgba(12,14,20,.9);border:3px solid #ffd23f;box-shadow:0 0 0 4px rgba(255,210,63,.18),0 10px 30px rgba(0,0,0,.55);text-align:center;white-space:nowrap;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .25s,visibility 0s linear .25s}
.ag-notice.ag-show{opacity:1;visibility:visible;transition:opacity .25s;animation:ag-bounce 1.1s ease-in-out infinite}
.ag-notice.ag-tap{pointer-events:auto;cursor:pointer}
.ag-notice.ag-tap:active{filter:brightness(1.25)}
.ag-notice b{font-size:21px;font-weight:900;letter-spacing:.05em;color:#ffd23f}
.ag-notice span{font-size:14px;font-weight:900;letter-spacing:.12em;color:#fff}
.ag-notice.ag-tap span::before{content:"👆 "}
.ag-notice.ag-final{border-color:#ff6b5c;box-shadow:0 10px 30px rgba(0,0,0,.55)}
.ag-notice.ag-final b{color:#ff8a7a}
@keyframes ag-bounce{0%,100%{transform:translate(-50%,0)}50%{transform:translate(-50%,-8px)}}
@media (prefers-reduced-motion:reduce){.ag-notice.ag-show{animation:none}}
.ag-wisdombar{position:absolute;left:calc(var(--sal) + 16px);right:calc(var(--sar) + 16px);bottom:calc(var(--sab) + 18px);z-index:2;display:none;justify-content:center;text-align:center;font-size:14px;font-style:italic;color:#f2f2f3;text-shadow:0 1px 3px #000;line-height:1.3;pointer-events:none;transition:opacity 350ms ease}
.ag-spectate .ag-wisdombar{display:flex}
.ag-spectate .mm-actwrap{display:none}
/* ---------- the ACTION button (power-ups) ---------- */
.mm-actwrap{position:absolute;right:calc(var(--sar) + 14px);bottom:calc(var(--sab) + 14px);z-index:3;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
.mm-queue{display:flex;flex-direction:column-reverse;align-items:center;gap:5px}
.mm-chip{pointer-events:auto;width:34px;height:34px;border-radius:50%;border:2px solid rgba(255,210,63,.55);background:rgba(20,14,8,.78);color:#ffd23f;font:900 16px system-ui,sans-serif;display:flex;align-items:center;justify-content:center;padding:0;cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,.4)}
.mm-chip:active{transform:scale(.9)}
.mm-action{position:relative;pointer-events:auto;width:var(--act);height:var(--act);border-radius:50%;padding:0;border:none;background:radial-gradient(circle at 38% 32%,#6d6d72,#3a3a40);color:rgba(255,255,255,.75);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 4px 0 rgba(0,0,0,.45),inset 0 0 0 2px rgba(255,255,255,.12);transition:opacity .2s,transform .08s,box-shadow .08s,filter .2s}
.mm-action svg{position:absolute;inset:-5px;width:calc(100% + 10px);height:calc(100% + 10px);transform:rotate(-90deg);pointer-events:none}
.mm-action svg circle{fill:none;stroke-width:5;stroke-linecap:round}
.mm-action svg .mm-track{stroke:rgba(255,255,255,.12)}
.mm-action svg .mm-prog{stroke:#37d06e;transition:stroke-dashoffset .12s linear}
.mm-letter{font:900 30px system-ui,sans-serif;line-height:1;text-shadow:0 2px 0 rgba(0,0,0,.25)}
.mm-actlabel{font:900 9px system-ui,sans-serif;letter-spacing:.12em;margin-top:2px;line-height:1}
.mm-actlabel.mm-long{font-size:7px;letter-spacing:.04em}
.mm-action.mm-off{opacity:.3;filter:grayscale(1);pointer-events:none;box-shadow:0 2px 0 rgba(0,0,0,.3)}
.mm-action.mm-off .mm-letter{font-size:14px;letter-spacing:.1em}
.mm-action.mm-ready{background:radial-gradient(circle at 38% 30%,#ffe98a,#ffc21f 55%,#d99a00);color:#1a1305;box-shadow:0 4px 0 #8f6400,0 0 0 4px rgba(255,210,63,.28),0 0 24px rgba(255,210,63,.55);animation:mm-glow 1.4s ease-in-out infinite}
.mm-action.mm-live{background:radial-gradient(circle at 38% 30%,#9ef0b9,#37d06e 55%,#138a43);color:#06210f;box-shadow:0 4px 0 #0b5a2a,0 0 0 4px rgba(55,208,110,.25)}
.mm-action.mm-live.mm-warn svg .mm-prog{stroke:#ff6b5c}
.mm-action.mm-busy{background:radial-gradient(circle at 38% 30%,#fff3b0,#e9c24a 60%,#a47c00);color:#2a1d00;opacity:.8;box-shadow:0 3px 0 rgba(0,0,0,.4)}
.mm-action.mm-press{transform:translateY(3px) scale(.95);box-shadow:0 1px 0 rgba(0,0,0,.45)}
.mm-action.mm-fx::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:4px solid #fff;animation:mm-ripple .45s ease-out forwards;pointer-events:none}
@keyframes mm-ripple{from{transform:scale(.9);opacity:.95}to{transform:scale(1.6);opacity:0}}
@keyframes mm-glow{0%,100%{filter:brightness(1)}50%{filter:brightness(1.12)}}
/* ---------- pause ---------- */
.ag-pausedim{position:absolute;inset:0;z-index:6;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:calc(var(--sat) + 20px) 20px calc(var(--sab) + 20px);background:rgba(6,8,12,.72);opacity:0;visibility:hidden;transition:opacity .2s,visibility 0s linear .2s}
.ag-pausedim.ag-show{opacity:1;visibility:visible;transition:opacity .2s}
.ag-pausedim>b{font-size:40px;font-weight:900;letter-spacing:.16em}
.ag-pausedim .mm-pausehelp{font-size:13px;opacity:.75;text-align:center;line-height:1.5;max-width:320px}
.mm-pausebtns{display:flex;flex-direction:column;gap:12px;width:min(300px,80vw);margin-top:8px}
.mm-pausebtns .ag-btn{width:100%}
.mm-pauseaud{display:flex;gap:10px;justify-content:center;margin-top:6px}
.mm-pauseaud .ag-audbtn{width:52px;height:44px}
/* ---------- full screens: loading, colour select, game over ---------- */
.ag-overlay{position:absolute;inset:0;z-index:7;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;padding:calc(var(--sat) + 16px) calc(var(--sar) + 16px) calc(var(--sab) + 16px) calc(var(--sal) + 16px);background:rgba(10,7,5,.86);opacity:0;visibility:hidden;transition:opacity .25s,visibility 0s linear .25s;overflow:hidden}
.ag-overlay.ag-show{opacity:1;visibility:visible;transition:opacity .25s}
.ag-overlay:not(.ag-show),.ag-pausedim:not(.ag-show),.mm-drawer:not(.ag-show){pointer-events:none}
.ag-overlay.ag-full{background:#0b0e13}
.ag-panel{width:min(440px,100%);max-height:100%;overflow:auto;-webkit-overflow-scrolling:touch;text-align:center}
.ag-panel.ag-bare{width:100%;height:100%;max-height:none}
.ag-h{font-size:26px;font-weight:900;letter-spacing:.02em;margin-bottom:14px}
.ag-sub{font-size:15px;opacity:.78;margin-bottom:12px}
.ag-picks{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:0 auto 6px;max-width:340px}
.ag-pick{display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 6px 10px;border-radius:20px;border:3px solid transparent;background:rgba(255,255,255,.06);color:#fff;font:900 17px system-ui,sans-serif;cursor:pointer;transition:transform .12s,background .12s,border-color .12s}
.ag-pick:active{transform:scale(.96)}
.ag-pick img{width:64%;max-width:110px;height:auto}
.ag-pick.ag-sel{border-color:var(--c);background:rgba(255,255,255,.14);box-shadow:0 0 0 3px var(--c),0 10px 24px rgba(0,0,0,.4)}
.ag-pick .ag-check{font:900 11px system-ui,sans-serif;letter-spacing:.12em;color:var(--c);min-height:13px}
.ag-begin{display:block;width:min(300px,100%);min-height:58px;margin:18px auto 4px;border:none;border-radius:999px;background:#ffd23f;color:#1a1305;font:900 20px system-ui,sans-serif;letter-spacing:.1em;cursor:pointer;box-shadow:0 5px 0 #b08a12;animation:mm-glow 1.4s ease-in-out infinite}
.ag-begin:active{transform:translateY(3px);box-shadow:0 2px 0 #b08a12}
.ag-begin[hidden]{display:none}
.ag-controls{flex:0 0 auto;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px 12px;max-width:380px;font:800 11px system-ui,sans-serif;letter-spacing:.08em;color:rgba(255,255,255,.72);text-align:center}
.ag-controls span{white-space:nowrap}
.ag-controls kbd{display:inline-block;margin-right:5px;padding:3px 7px;border-radius:6px;border:1px solid rgba(255,255,255,.3);border-bottom-width:3px;background:rgba(255,255,255,.08);color:#fff;font:900 1em system-ui,sans-serif;letter-spacing:.04em}
.ag-controls i{font-style:normal;opacity:.35}
.ag-loadwrap{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;height:100%;cursor:pointer}
.ag-loadimg{display:block;max-width:100%;max-height:calc(100% - 70px);width:auto;height:auto;object-fit:contain}
.ag-hintbelow{flex:0 0 auto;margin-top:22px;text-align:center;font:900 18px system-ui,sans-serif;letter-spacing:.16em;color:#ffd23f;animation:ag-pulse 1.4s ease-in-out infinite;visibility:hidden}
.ag-hintbelow.ag-ready{visibility:visible}
@keyframes ag-pulse{0%,100%{opacity:.35}50%{opacity:.95}}
.ag-goart{position:relative;width:100%;margin:0 auto 10px}
.ag-goart img{display:block;width:100%;height:auto;border-radius:10px}
.ag-win{font-size:34px;font-weight:900;margin:4px 0 2px;color:#ffd23f}
.ag-goquote{margin:6px auto 18px;max-width:380px;font-size:15px;font-style:italic;line-height:1.4;color:#f2f2f3}
.ag-btns{display:flex;flex-direction:column;gap:12px;align-items:stretch;width:min(300px,100%);margin:0 auto}
.ag-btn{min-height:54px;padding:0 22px;border:none;border-radius:999px;background:#ffd23f;color:#1a1305;font:900 18px system-ui,sans-serif;letter-spacing:.05em;cursor:pointer;box-shadow:0 4px 0 #b08a12;transition:transform .08s,box-shadow .08s}
.ag-btn:active{transform:translateY(3px);box-shadow:0 1px 0 #b08a12}
.ag-btn.ag-ghost{background:rgba(255,255,255,.1);color:#fff;box-shadow:0 4px 0 rgba(0,0,0,.45)}
.ag-btn[disabled]{opacity:.35;cursor:default;transform:none;box-shadow:0 4px 0 rgba(0,0,0,.4)}
/* ---------- landscape: ask for portrait ---------- */
.mm-rotate{position:absolute;inset:0;z-index:20;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#0b0e13;text-align:center;font:900 18px system-ui,sans-serif;letter-spacing:.08em;padding:20px}
.mm-rotate svg{width:64px;height:64px;animation:mm-tilt 1.8s ease-in-out infinite}
.mm-rotate small{font-size:13px;font-weight:700;opacity:.6;letter-spacing:.04em}
.mm-landscape .mm-rotate{display:flex}
@keyframes mm-tilt{0%,30%{transform:rotate(-90deg)}60%,100%{transform:rotate(0)}}
`;

  function injectCSS() {
    if (document.getElementById('mm-style')) return;
    const style = document.createElement('style');
    style.id = 'mm-style';
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // ====================================================================
  // ART (canvas-drawn, pre-rendered to sprites)
  // ====================================================================
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  // Draw a mushroom creature centered at (0,0) with total size s.
  // look: -1..1 offsets for the eyes. horns: small mischievous nubs.
  function drawMushroom(g, s, pal, lookX, lookY, horns) {
    const lw = Math.max(1.2, s * 0.045);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = OUTLINE;
    g.lineWidth = lw;

    // stem / face
    const fw = s * 0.56, fh = s * 0.44, fx = -fw / 2, fy = s * 0.0;
    roundRectPath(g, fx, fy, fw, fh, s * 0.16);
    g.fillStyle = pal.face;
    g.fill();
    g.stroke();

    // horns
    if (horns) {
      g.fillStyle = pal.main;
      for (const side of [-1, 1]) {
        g.beginPath();
        g.moveTo(side * s * 0.25, -s * 0.33);
        g.quadraticCurveTo(side * s * 0.42, -s * 0.5, side * s * 0.36, -s * 0.6);
        g.quadraticCurveTo(side * s * 0.46, -s * 0.42, side * s * 0.4, -s * 0.24);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }

    // cap
    const capY = -s * 0.04;
    g.beginPath();
    g.moveTo(-s * 0.5, capY);
    g.bezierCurveTo(-s * 0.52, -s * 0.52, s * 0.52, -s * 0.52, s * 0.5, capY);
    g.quadraticCurveTo(0, capY + s * 0.13, -s * 0.5, capY);
    g.closePath();
    const grad = g.createLinearGradient(0, -s * 0.45, 0, capY + s * 0.06);
    grad.addColorStop(0, pal.light);
    grad.addColorStop(0.35, pal.main);
    grad.addColorStop(1, pal.dark);
    g.fillStyle = grad;
    g.fill();
    g.stroke();

    // spots
    g.fillStyle = pal.spot;
    g.lineWidth = lw * 0.7;
    const spots = [[-0.24, -0.2, 0.075], [0.02, -0.3, 0.06], [0.25, -0.18, 0.08], [-0.05, -0.12, 0.045]];
    for (const [sx, sy, sr] of spots) {
      g.beginPath();
      g.ellipse(sx * s, sy * s, sr * s * 1.15, sr * s, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // eyes
    const ex = lookX * s * 0.05, ey = lookY * s * 0.04;
    for (const side of [-1, 1]) {
      g.fillStyle = OUTLINE;
      g.beginPath();
      g.ellipse(side * s * 0.12 + ex, s * 0.17 + ey, s * 0.055, s * 0.075, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(side * s * 0.12 + ex + s * 0.018, s * 0.15 + ey, s * 0.02, 0, Math.PI * 2);
      g.fill();
    }
    // smile + tiny fang
    g.strokeStyle = OUTLINE;
    g.lineWidth = lw * 0.8;
    g.beginPath();
    g.moveTo(-s * 0.08 + ex, s * 0.3 + ey);
    g.quadraticCurveTo(ex, s * 0.36 + ey, s * 0.08 + ex, s * 0.3 + ey);
    g.stroke();
    if (horns) {
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(s * 0.02 + ex, s * 0.325 + ey);
      g.lineTo(s * 0.05 + ex, s * 0.37 + ey);
      g.lineTo(s * 0.065 + ex, s * 0.317 + ey);
      g.closePath();
      g.fill();
    }
  }

  function roundRectPath(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function mushroomSprite(pxSize, pal, lookX, lookY, horns) {
    const c = makeCanvas(pxSize * 1.1, pxSize * 1.1);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2 + pxSize * 0.03);
    drawMushroom(g, pxSize, pal, lookX, lookY, horns);
    return c;
  }

  function segmentSprite(px, pal, light) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    const r = px / 2 - Math.max(1, px * 0.05);
    const grad = g.createRadialGradient(px * 0.4, px * 0.36, r * 0.1, px / 2, px / 2, r);
    grad.addColorStop(0, light ? pal.light : pal.main);
    grad.addColorStop(0.65, pal.main);
    grad.addColorStop(1, pal.dark);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(px / 2, px / 2, r, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = Math.max(1, px * 0.07);
    g.strokeStyle = OUTLINE;
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,.55)';
    g.beginPath();
    g.arc(px * 0.38, px * 0.34, r * 0.2, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  function glowSprite(px, color) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, px, px);
    return c;
  }

  function sporeSprite(px, pal) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    const halo = g.createRadialGradient(px / 2, px / 2, 0, px / 2, px / 2, px / 2);
    halo.addColorStop(0, pal.main + 'aa');
    halo.addColorStop(1, pal.main + '00');
    g.fillStyle = halo;
    g.fillRect(0, 0, px, px);
    const r = px * 0.17;
    g.fillStyle = pal.main;
    g.beginPath();
    g.arc(px / 2, px / 2, r, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = Math.max(1, px * 0.04);
    g.strokeStyle = OUTLINE;
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,.8)';
    g.beginPath();
    g.arc(px / 2 - r * 0.35, px / 2 - r * 0.35, r * 0.32, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  // Solid single-color mushroom head (cap + stem + small horns), with tiny eyes that look where it's going.
  function drawSolidMushroom(g, s, color, lookX, lookY, horns) {
    const lw = Math.max(1.2, s * 0.07);
    g.lineJoin = 'round';
    g.strokeStyle = OUTLINE;
    g.lineWidth = lw;
    g.fillStyle = color;
    if (horns) {
      for (const side of [-1, 1]) {
        g.beginPath();
        g.moveTo(side * s * 0.22, -s * 0.3);
        g.quadraticCurveTo(side * s * 0.42, -s * 0.5, side * s * 0.38, -s * 0.62);
        g.quadraticCurveTo(side * s * 0.5, -s * 0.42, side * s * 0.4, -s * 0.22);
        g.closePath();
        g.fill(); g.stroke();
      }
    }
    // one silhouette: cap and stem as a single path
    const capY = -s * 0.02;
    g.beginPath();
    g.moveTo(-s * 0.52, capY);
    g.bezierCurveTo(-s * 0.54, -s * 0.56, s * 0.54, -s * 0.56, s * 0.52, capY);
    g.quadraticCurveTo(s * 0.4, capY + s * 0.1, s * 0.27, capY + s * 0.06);
    g.lineTo(s * 0.27, s * 0.36);
    g.quadraticCurveTo(s * 0.27, s * 0.48, s * 0.14, s * 0.48);
    g.lineTo(-s * 0.14, s * 0.48);
    g.quadraticCurveTo(-s * 0.27, s * 0.48, -s * 0.27, s * 0.36);
    g.lineTo(-s * 0.27, capY + s * 0.06);
    g.quadraticCurveTo(-s * 0.4, capY + s * 0.1, -s * 0.52, capY);
    g.closePath();
    g.fill(); g.stroke();
    // cap rim line keeps the mushroom shape readable at small sizes
    g.lineWidth = lw * 0.7;
    g.beginPath();
    g.moveTo(-s * 0.27, capY + s * 0.06);
    g.lineTo(s * 0.27, capY + s * 0.06);
    g.stroke();
    // eyes
    g.fillStyle = OUTLINE;
    const ex = lookX * s * 0.06, ey = lookY * s * 0.04;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.ellipse(side * s * 0.1 + ex, s * 0.24 + ey, s * 0.05, s * 0.07, 0, 0, Math.PI * 2);
      g.fill();
    }
  }

  function solidSprite(pxSize, color, lookX, lookY, horns) {
    const c = makeCanvas(pxSize * 1.25, pxSize * 1.25);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2 + pxSize * 0.04);
    drawSolidMushroom(g, pxSize, color, lookX, lookY, horns);
    return c;
  }

  function goldenSprite(pxSize) {
    const c = makeCanvas(pxSize * 1.25, pxSize * 1.25);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2 + pxSize * 0.04);
    drawMushroom(g, pxSize, GOLD, 0, 0.3, false);   // shiny, spotted — clearly not a player's head
    // sparkle on the cap
    g.fillStyle = '#ffffff';
    const sx = pxSize * 0.3, sy = -pxSize * 0.42, r = pxSize * 0.16;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, rr = i % 2 ? r * 0.35 : r;
      g.lineTo(sx + Math.cos(a) * rr, sy + Math.sin(a) * rr);
    }
    g.closePath(); g.fill();
    return c;
  }

  // The Phase 10 treasure: a bold golden key (round bow, shaft, two teeth), tilted.
  function keySprite(px) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    g.translate(px / 2, px / 2);
    g.rotate(-Math.PI / 4);
    const u = px / 100;
    const path = new Path2D();
    // bow (ring)
    path.arc(-24 * u, 0, 17 * u, 0, Math.PI * 2);
    path.moveTo(-24 * u + 7.5 * u, 0); path.arc(-24 * u, 0, 7.5 * u, 0, Math.PI * 2, true);
    // shaft + teeth
    path.rect(-8 * u, -5 * u, 50 * u, 10 * u);
    path.rect(22 * u, 4 * u, 7 * u, 13 * u);
    path.rect(34 * u, 4 * u, 8 * u, 17 * u);
    const grad = g.createLinearGradient(0, -20 * u, 0, 20 * u);
    grad.addColorStop(0, '#fff3b0'); grad.addColorStop(0.45, '#ffd23f'); grad.addColorStop(1, '#c98a12');
    g.lineJoin = 'round';
    g.lineWidth = 6 * u; g.strokeStyle = '#5a3700'; g.stroke(path);
    g.fillStyle = grad; g.fill(path, 'evenodd');
    // collar between bow and shaft
    g.fillStyle = '#e8a91c'; g.strokeStyle = '#5a3700'; g.lineWidth = 2.5 * u;
    g.beginPath(); g.rect(-9 * u, -8 * u, 6 * u, 16 * u); g.fill(); g.stroke();
    // shine
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 3 * u; g.lineCap = 'round';
    g.beginPath(); g.arc(-24 * u, 0, 12.5 * u, Math.PI * 1.1, Math.PI * 1.55); g.stroke();
    g.beginPath(); g.moveTo(0, -2.5 * u); g.lineTo(36 * u, -2.5 * u); g.stroke();
    return c;
  }

  function moonSprite(px) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    const r = px * 0.46, cx = px / 2, cy = px / 2;
    const grad = g.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    grad.addColorStop(0, MOON.light);
    grad.addColorStop(1, MOON.main);
    g.fillStyle = grad;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(170,160,120,0.35)';
    for (const [dx, dy, rr] of [[-0.3, -0.15, 0.18], [0.25, 0.2, 0.22], [0.1, -0.4, 0.1], [-0.15, 0.35, 0.12], [0.4, -0.1, 0.08]]) {
      g.beginPath(); g.arc(cx + dx * r, cy + dy * r, rr * r, 0, Math.PI * 2); g.fill();
    }
    g.lineWidth = Math.max(1, px * 0.03);
    g.strokeStyle = 'rgba(80,70,40,0.5)';
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    return c;
  }

  // Rasterize an SVG image into a square canvas (keeps its proportions, centered) at device resolution.
  function svgSprite(img, size) {
    const c = makeCanvas(size, size);
    const g = c.getContext('2d');
    const ar = img.naturalWidth / img.naturalHeight || 1;
    const w = ar >= 1 ? size : size * ar, h = ar >= 1 ? size / ar : size;
    g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    return c;
  }

  function castleTileSprite(px) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    const u = px;
    g.fillStyle = '#7c1520';
    roundRectPath(g, u * 0.02, u * 0.02, u * 0.96, u * 0.96, u * 0.14); g.fill();
    g.fillStyle = '#c2303a';
    roundRectPath(g, u * 0.07, u * 0.06, u * 0.86, u * 0.78, u * 0.1); g.fill();
    g.strokeStyle = 'rgba(70,8,14,.75)'; g.lineWidth = Math.max(1, u * 0.05);
    g.beginPath();
    g.moveTo(u * 0.07, u * 0.45); g.lineTo(u * 0.93, u * 0.45);
    g.moveTo(u * 0.5, u * 0.06); g.lineTo(u * 0.5, u * 0.45);
    g.moveTo(u * 0.28, u * 0.45); g.lineTo(u * 0.28, u * 0.84);
    g.moveTo(u * 0.72, u * 0.45); g.lineTo(u * 0.72, u * 0.84);
    g.stroke();
    g.fillStyle = 'rgba(255,200,190,.18)';
    g.fillRect(u * 0.1, u * 0.08, u * 0.36, u * 0.1);
    return c;
  }

  function castleTowerSprite(px) {
    const c = makeCanvas(px, px * 1.25);
    const g = c.getContext('2d');
    const u = px;
    g.fillStyle = '#5e0e17';
    g.fillRect(u * 0.12, u * 0.36, u * 0.76, u * 0.86);
    g.fillStyle = '#b52a35';
    g.fillRect(u * 0.18, u * 0.4, u * 0.64, u * 0.78);
    for (let k = 0; k < 3; k++) { g.fillStyle = '#5e0e17'; g.fillRect(u * (0.12 + k * 0.28), u * 0.18, u * 0.2, u * 0.22); g.fillStyle = '#b52a35'; g.fillRect(u * (0.15 + k * 0.28), u * 0.21, u * 0.14, u * 0.19); }
    g.fillStyle = '#2b0a0e'; g.fillRect(u * 0.42, u * 0.66, u * 0.16, u * 0.26);
    return c;
  }

  function tileSprite(px) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    const u = px;
    g.fillStyle = '#4b4b52';
    roundRectPath(g, u * 0.02, u * 0.02, u * 0.96, u * 0.96, u * 0.28); g.fill();
    g.fillStyle = '#7a7882';
    roundRectPath(g, u * 0.12, u * 0.1, u * 0.76, u * 0.6, u * 0.22); g.fill();
    g.fillStyle = 'rgba(255,240,210,0.12)';
    g.beginPath(); g.arc(u * 0.35, u * 0.32, u * 0.1, 0, Math.PI * 2); g.fill();
    return c;
  }

  const PU = { cap: '#fbf8ee', rim: '#e0a619', spot: '#f5c84a', letter: '#1b1016' };
  function powerupSprite(pxSize, letter) {
    const c = makeCanvas(pxSize * 1.25, pxSize * 1.25);
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2 + pxSize * 0.04);
    // plain white mushroom with a gold cap rim and gold stem band — the letter is the star of the show
    drawSolidMushroom(g, pxSize, PU.cap, 0, 0.6, false);
    g.lineWidth = Math.max(2, pxSize * 0.075);
    g.strokeStyle = PU.rim;
    g.beginPath();
    g.moveTo(-pxSize * 0.44, -pxSize * 0.08);
    g.bezierCurveTo(-pxSize * 0.46, -pxSize * 0.47, pxSize * 0.46, -pxSize * 0.47, pxSize * 0.44, -pxSize * 0.08);
    g.stroke();
    g.fillStyle = PU.rim;
    g.fillRect(-pxSize * 0.24, pxSize * 0.38, pxSize * 0.48, pxSize * 0.07);
    const fs = pxSize * 0.56;
    g.font = `900 ${fs}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = PU.letter;
    g.fillText(letter, 0, -pxSize * 0.2);
    return c;
  }

  function heartPath(g, cx, cy, s) {
    g.beginPath();
    g.moveTo(cx, cy + s * 0.38);
    g.bezierCurveTo(cx - s * 0.75, cy - s * 0.05, cx - s * 0.45, cy - s * 0.7, cx, cy - s * 0.28);
    g.bezierCurveTo(cx + s * 0.45, cy - s * 0.7, cx + s * 0.75, cy - s * 0.05, cx, cy + s * 0.38);
    g.closePath();
  }
  function heartSprite(px, color) {
    const c = makeCanvas(px, px);
    const g = c.getContext('2d');
    heartPath(g, px / 2, px / 2 + px * 0.06, px * 0.9);
    g.fillStyle = color; g.fill();
    g.lineWidth = Math.max(1.5, px * 0.06); g.strokeStyle = OUTLINE; g.stroke();
    g.fillStyle = 'rgba(255,255,255,.7)';
    g.beginPath(); g.ellipse(px * 0.36, px * 0.36, px * 0.08, px * 0.05, -0.6, 0, Math.PI * 2); g.fill();
    return c;
  }

  // HUD / menu images (size independent of arena), built once.
  const ICONS = {};
  function buildIcons() {
    if (ICONS.red) return;
    for (const c of COLORS) ICONS[c] = solidSprite(104, PAL[c].main, 0, 0.2, true).toDataURL();
    for (const L of ['A', 'B', 'C', 'D']) ICONS['pu' + L] = powerupSprite(72, L).toDataURL();
  }

  // ====================================================================
  // ASSETS — supplied artwork & audio (published unchanged under <assetBase>)
  // ====================================================================
  const ASSET_FILES = {
    characters: { red: '01 - Characters/Red.svg', yellow: '01 - Characters/Yellow.svg', blue: '01 - Characters/Blue.svg', green: '01 - Characters/Green.svg' },
    powerups: { A: '02 - Mushroom Power-Ups/A.svg', B: '02 - Mushroom Power-Ups/B.svg', C: '02 - Mushroom Power-Ups/C.svg', D: '02 - Mushroom Power-Ups/D.svg' },
    screens: { loading: '03 - Screens/Loading Screen.svg', gameOver: '03 - Screens/Game Over Screen.svg' },
    audio: {
      music: '04 - Background Music/Piano - Ode to Joy.mp3',
      A: '05 - Power-up Sound Effects/A.wav',
      B: '05 - Power-up Sound Effects/B.wav',
      C: '05 - Power-up Sound Effects/C.wav',
      D: '05 - Power-up Sound Effects/D.wav',
      spore: '06 - Spore Collection Sound Effects/Spore Collection.wav'
    }
  };
  // Where the "(insert quote)" placeholder sits in the Game Over artwork (percent of the 579.88 x 375.21 viewBox)
  const GAMEOVER_QUOTE_BOX = { left: 7, right: 7, top: 87.5, bottom: 2, bg: '#231f20' };
  const LOADING_MS = 0;                    // 0 = the loading screen waits for Enter/Return (or a tap). >0 = also moves on after this many ms
  // A secret shortcut, entered on the loading screen only (arrow keys, in order). Not shown anywhere.
  // Hidden shortcuts, typed on the character-selection screen after a mushroom is picked. Not shown anywhere.
  // Each entry: the arrow keys in order, the phase to start, and (optionally) power-ups the player starts with.
  // Add a new entry here to add another shortcut.
  const SECRET_CODES = [
    { id: 'redCastle', keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], phase: 10 },
    { id: 'allPowers', keys: ['ArrowDown', 'ArrowDown', 'ArrowDown'], phase: 1, inventory: ['A', 'B', 'C', 'D'] }
  ];
  const SECRET_KEYS = new Set(SECRET_CODES.flatMap((c) => c.keys));
  const SECRET_SEQUENCE = SECRET_CODES[0].keys;   // (kept for reference: the Red Castle code)
  const SECRET_PHASE = SECRET_CODES[0].phase;

  const SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';
  function resolveAssetBase(explicit) {
    if (explicit) return explicit.endsWith('/') ? explicit : explicit + '/';
    if (SCRIPT_SRC) return SCRIPT_SRC.replace(/[^/]*$/, '') + 'assets/';
    return 'assets/';
  }
  const assetUrl = (base, rel) => base + rel.split('/').map(encodeURIComponent).join('/');

  // Images are loaded once and shared by every game on the page. Instances watch `IMAGES.version` to re-rasterize.
  const IMAGES = { version: 0, base: null, img: {} };
  function loadImages(base) {
    if (IMAGES.base === base) return;
    IMAGES.base = base;
    const want = {};
    for (const c in ASSET_FILES.characters) want['char-' + c] = ASSET_FILES.characters[c];
    for (const L in ASSET_FILES.powerups) want['pu-' + L] = ASSET_FILES.powerups[L];
    want.loading = ASSET_FILES.screens.loading;
    want.gameOver = ASSET_FILES.screens.gameOver;
    for (const k in want) {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => { IMAGES.img[k] = im; IMAGES.version++; };
      im.onerror = () => { /* missing art: the built-in drawings stay in use */ };
      im.src = assetUrl(base, want[k]);
      IMAGES['url-' + k] = im.src;
    }
  }
  const imgReady = (k) => { const im = IMAGES.img[k]; return !!(im && im.complete && im.naturalWidth); };

  // ====================================================================
  // AUDIO — one shared manager: music, effects, toggles, autoplay unlock
  // ====================================================================
  const AUDIO_CFG = {
    musicVolume: { loading: 0.7, select: 0.7, playing: 0.25, paused: 0.25, spectator: 0.4, gameover: 0.7 },
    musicFadeMs: 900,                     // smooth volume transitions between game states
    musicTrim: { start: 0.66, end: 24.98 },   // each play-through skips the track's leading/trailing silence (seconds). No looping.
    sfxVolume: { A: 0.8, B: 0.85, C: 0.6, D: 0.8, spore: 0.45 },
    maxVoices: { A: 2, B: 2, C: 6, D: 2, spore: 5 },   // overlapping copies of one sound; oldest is cut beyond this
    prefsKey: 'mushmash.mobile.audio.v1'
  };

  const AudioMgr = (() => {
    const mgr = {
      prefs: { music: true, sfx: true },
      ready: false, mode: 'none', level: 'loading', events: [], unlocked: false, base: null
    };
    try { const p = JSON.parse(localStorage.getItem(AUDIO_CFG.prefsKey) || 'null'); if (p) { mgr.prefs.music = p.music !== false; mgr.prefs.sfx = p.sfx !== false; } } catch (_) { /* storage blocked */ }
    const savePrefs = () => { try { localStorage.setItem(AUDIO_CFG.prefsKey, JSON.stringify(mgr.prefs)); } catch (_) { /* ignore */ } };

    let ctx = null, musicGain = null, sfxBus = null, musicSrc = null;
    const buffers = {}, voices = {}, pools = {};
    let musicEl = null, elVol = 0;

    function target() { return mgr.prefs.music ? (AUDIO_CFG.musicVolume[mgr.level] ?? 0.5) : 0; }

    // ---- Music: one play-through per "music event" (loading screen, each phase start, Game Over). Never loops. ----
    // ev.state: idle | playing | paused | finished. Pauses come from the game being paused and/or the music toggle.
    const ev = { state: 'idle', offset: 0, holdGame: false, holdToggle: false };
    mgr.musicEvents = 0;                       // how many play-throughs have been started (tests/diagnostics)
    let startedAt = 0, startOffset = 0;

    function stopSource() {
      if (musicSrc) { const src = musicSrc; musicSrc = null; src.onended = null; try { src.stop(); } catch (_) { /* not started */ } try { src.disconnect(); } catch (_) { /* ignore */ } }
      if (musicEl && !musicEl.paused) { try { musicEl.pause(); } catch (_) { /* ignore */ } }
    }
    function position() {
      if (mgr.mode === 'webaudio' && musicSrc && ctx) return startOffset + (ctx.currentTime - startedAt);
      if (mgr.mode === 'element' && musicEl) return musicEl.currentTime;
      return ev.offset;
    }
    function finish() { stopSource(); ev.state = 'finished'; }

    // Actually make sound for the current event (if allowed right now). Safe to call any time.
    function startMusicIfPossible() {
      if (ev.state !== 'playing' || !mgr.prefs.music) return;
      const end = AUDIO_CFG.musicTrim.end;
      if (mgr.mode === 'webaudio' && buffers.music && !musicSrc && ctx && ctx.state === 'running') {
        const src = ctx.createBufferSource();
        src.buffer = buffers.music;
        src.loop = false;
        src.connect(musicGain);
        const stopAt = Math.min(end, buffers.music.duration);
        if (ev.offset >= stopAt) { finish(); return; }
        src.onended = () => { if (musicSrc === src) { musicSrc = null; ev.state = 'finished'; } };
        startedAt = ctx.currentTime; startOffset = ev.offset;
        src.start(0, ev.offset, stopAt - ev.offset);
        musicSrc = src;
      } else if (mgr.mode === 'element' && musicEl && musicEl.paused) {
        try { musicEl.currentTime = ev.offset; } catch (_) { /* not loaded yet */ }
        const pr = musicEl.play();
        if (pr && pr.catch) pr.catch(() => { /* blocked until the first tap/key */ });
      }
    }

    // A music event: restart Ode to Joy from the beginning, play it once at this level's volume.
    mgr.musicEvent = (lvl) => {
      stopSource();
      if (lvl) mgr.level = lvl;
      ev.holdGame = false;
      if (!mgr.prefs.music) { ev.state = 'idle'; return; }   // music off: this event stays silent
      ev.state = 'playing';
      ev.offset = AUDIO_CFG.musicTrim.start;
      ev.holdToggle = false;
      mgr.musicEvents++;
      mgr.apply(true);
      if (mgr.mode === 'element' && musicEl) { elVol = mgr.musicTarget(); try { musicEl.volume = elVol; } catch (_) { /* iOS */ } }
      startMusicIfPossible();
    };
    function holdChanged() {
      if (ev.state === 'playing' && (ev.holdGame || ev.holdToggle)) {
        ev.offset = position();
        stopSource();
        ev.state = 'paused';
      } else if (ev.state === 'paused' && !ev.holdGame && !ev.holdToggle) {
        ev.state = 'playing';
        startMusicIfPossible();          // continues from where it stopped
      }
    }
    mgr.pauseMusic = () => { ev.holdGame = true; holdChanged(); };
    mgr.resumeMusic = () => { ev.holdGame = false; holdChanged(); };
    mgr.stopMusic = () => { stopSource(); ev.state = 'idle'; ev.holdGame = false; };
    mgr.musicState = () => ev.state;
    mgr.musicLoops = () => !!((musicSrc && musicSrc.loop) || (musicEl && musicEl.loop));
    mgr.musicPosition = () => position();
    mgr.seekMusic = (sec) => {           // diagnostics/tests: jump within the current play-through
      if (ev.state !== 'playing') return;
      stopSource(); ev.offset = sec; startMusicIfPossible();
    };

    async function loadWebAudio(base) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) throw new Error('no WebAudio');
      ctx = new AC();
      musicGain = ctx.createGain();
      musicGain.gain.value = 0;
      musicGain.connect(ctx.destination);
      const comp = ctx.createDynamicsCompressor();   // keeps overlapping effects from clipping
      comp.threshold.value = -12; comp.ratio.value = 6;
      comp.connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.connect(comp);
      const names = Object.keys(ASSET_FILES.audio);
      await Promise.all(names.map(async (n) => {
        const res = await fetch(assetUrl(base, ASSET_FILES.audio[n]));
        if (!res.ok) throw new Error('missing ' + n);
        const data = await res.arrayBuffer();
        buffers[n] = await new Promise((ok, bad) => ctx.decodeAudioData(data, ok, bad));
      }));
      mgr.mode = 'webaudio';
    }

    function loadElements(base) {
      // Fallback (e.g. opened straight from disk, where fetch is blocked): HTML audio elements.
      if (ctx) { try { ctx.close(); } catch (_) { /* ignore */ } ctx = null; }
      musicEl = new Audio(assetUrl(base, ASSET_FILES.audio.music));
      musicEl.loop = false; musicEl.preload = 'auto'; musicEl.volume = 0;
      musicEl.addEventListener('ended', () => { if (ev.state === 'playing') ev.state = 'finished'; });
      musicEl.addEventListener('timeupdate', () => { if (ev.state === 'playing' && musicEl.currentTime >= AUDIO_CFG.musicTrim.end) finish(); });
      for (const n of Object.keys(ASSET_FILES.audio)) {
        if (n === 'music') continue;
        pools[n] = [];
        for (let i = 0; i < (AUDIO_CFG.maxVoices[n] || 2); i++) { const a = new Audio(assetUrl(base, ASSET_FILES.audio[n])); a.preload = 'auto'; pools[n].push(a); }
        pools[n].next = 0;
      }
      mgr.mode = 'element';
    }

    mgr.init = (base) => {
      if (mgr.base) return;
      mgr.base = base;
      const viaFetch = !/^file:/i.test(global.location && global.location.protocol || '') || /^https?:/i.test(base);
      const go = viaFetch ? loadWebAudio(base).catch(() => loadElements(base)) : Promise.resolve(loadElements(base));
      go.then(() => { mgr.ready = true; mgr.apply(true); startMusicIfPossible(); });
    };

    // Called on the first tap/click/key anywhere in the game (browsers block audio before that).
    // iOS Safari: resume() must run inside the gesture, and playing one silent buffer fully unlocks output.
    // Also called on every later tap, which revives audio that iOS suspended or interrupted in the background.
    mgr.unlock = () => {
      mgr.unlocked = true;
      if (ctx && ctx.state !== 'running') {
        try { const b = ctx.createBuffer(1, 1, 22050), src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(0); } catch (_) { /* ignore */ }
        ctx.resume().then(startMusicIfPossible).catch(() => {});
      } else startMusicIfPossible();
    };

    mgr.setLevel = (lvl) => { if (lvl !== mgr.level) { mgr.level = lvl; mgr.apply(false); } };

    mgr.apply = (instant) => {
      const v = target();
      if (mgr.mode === 'webaudio' && musicGain) {
        const now = ctx.currentTime;
        musicGain.gain.cancelScheduledValues(now);
        if (instant) musicGain.gain.setValueAtTime(v, now);
        else musicGain.gain.setTargetAtTime(v, now, AUDIO_CFG.musicFadeMs / 3000);
      }
    };

    // Element-mode volume fade (WebAudio fades on its own). Called from the game loop.
    mgr.update = (dt) => {
      if (mgr.mode !== 'element' || !musicEl) return;
      const v = target();
      const step = dt / AUDIO_CFG.musicFadeMs;
      elVol += Math.max(-step, Math.min(step, v - elVol));
      try { musicEl.volume = Math.max(0, Math.min(1, elVol)); } catch (_) { /* iOS: volume is read-only */ }
    };

    mgr.play = (name) => {
      if (!mgr.prefs.sfx) return false;
      mgr.events.push(name);
      if (mgr.events.length > 200) mgr.events.splice(0, 100);
      const vol = AUDIO_CFG.sfxVolume[name] ?? 0.7;
      if (mgr.mode === 'webaudio' && buffers[name] && ctx && ctx.state === 'running') {
        const list = voices[name] || (voices[name] = []);
        while (list.length >= (AUDIO_CFG.maxVoices[name] || 3)) { const old = list.shift(); try { old.stop(); } catch (_) { /* ended */ } }
        const src = ctx.createBufferSource();
        const g = ctx.createGain();
        g.gain.value = vol;
        src.buffer = buffers[name];
        src.connect(g); g.connect(sfxBus);
        src.onended = () => { const i = list.indexOf(src); if (i >= 0) list.splice(i, 1); src.disconnect(); g.disconnect(); };
        list.push(src);
        src.start();
      } else if (mgr.mode === 'element' && pools[name]) {
        const pool = pools[name];
        const a = pool[pool.next]; pool.next = (pool.next + 1) % pool.length;
        try { a.currentTime = 0; a.volume = vol; const pr = a.play(); if (pr && pr.catch) pr.catch(() => {}); } catch (_) { /* ignore */ }
      }
      return true;
    };

    // Music toggle: off pauses the current play-through; on resumes it if it hadn't finished (never starts a new one).
    mgr.setMusic = (on) => {
      mgr.prefs.music = !!on; savePrefs(); mgr.apply(false);
      if (!on) { ev.holdToggle = true; holdChanged(); if (ev.state === 'idle' || ev.state === 'finished') ev.holdToggle = false; }
      else { ev.holdToggle = false; holdChanged(); }
    };
    mgr.setSfx = (on) => { mgr.prefs.sfx = !!on; savePrefs(); };
    mgr.musicTarget = target;
    mgr.musicPlaying = () => (mgr.mode === 'webaudio' ? !!musicSrc : !!(musicEl && !musicEl.paused));
    mgr.musicInstances = () => (mgr.mode === 'webaudio' ? (musicSrc ? 1 : 0) : (musicEl && !musicEl.paused ? 1 : 0));
    return mgr;
  })();

  // ====================================================================
  // ANCIENT WISDOM — shown on Game Over and while spectating (rotates)
  // ====================================================================
  const WISDOM = [
    'Sometimes, going back the way you came is the safest route.',
    "Sometimes, you are your own worst enemy. Don't run into yourself.",
    'The bigger you become, the more vulnerable you are.',
    'Not everything worth having is worth chasing.',
    'Even the strongest must know when to retreat.',
    'There is more than one path to victory.',
    'Power is temporary. Wisdom is not.',
    'He who watches only his enemy forgets the ground beneath him.',
    'Growth without control is its own destruction.',
    'Boredom comes for those who stand still.'
  ];
  const WISDOM_ROTATE_MS = 3000;
  const WISDOM_FADE_MS = 350;

  // ====================================================================
  // GAME INSTANCE
  // ====================================================================
  function createGame(container, opts) {
    opts = opts || {};
    injectCSS();
    buildIcons();
    const assetBase = resolveAssetBase(opts.assetBase);
    loadImages(assetBase);
    AudioMgr.init(assetBase);
    let seenImgVersion = -1;
    // Supplied artwork when it has loaded, otherwise the built-in drawings
    const charIcon = (c) => (imgReady('char-' + c) ? IMAGES['url-char-' + c] : ICONS[c]);
    const puIcon = (L) => (imgReady('pu-' + L) ? IMAGES['url-pu-' + L] : ICONS['pu' + L]);

    // ------------------------------------------------------------------
    // DOM
    // ------------------------------------------------------------------
    const root = document.createElement('div');
    root.className = 'ag-root';
    root.tabIndex = 0;
    const AUDIO_BUTTONS = `<button class="ag-audbtn" tabindex="-1" data-aud="music" aria-label="Music on/off" title="Music"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="17" cy="16" r="3" fill="currentColor"/><path class="ag-slash" d="M3 3l18 18"/></svg></button><button class="ag-audbtn" tabindex="-1" data-aud="sfx" aria-label="Sound effects on/off" title="Sound effects"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/><path class="ag-slash" d="M3 3l18 18"/></svg></button>`;
    root.innerHTML = `
      <div class="mm-probe"></div>
      <canvas class="ag-canvas"></canvas>
      <div class="mm-hud"><div class="mm-hudrow">
        <div class="mm-phase" aria-label="Phase"><small>PHASE</small><b><span class="mm-pnum">1</span><em class="ag-wave"></em></b></div>
        <div class="mm-lives" aria-label="Lives"><span class="ag-heartrow"></span><span class="ag-imm"></span></div>
        <div class="mm-spores" aria-label="Spores this phase / goal"><i></i><b>0</b><span>/ 15</span></div>
        <button class="mm-hudbtn mm-rivbtn" tabindex="-1" aria-expanded="false" aria-label="Opponents and sound">VS<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>
        <button class="mm-hudbtn mm-pausebtn" tabindex="-1" aria-label="Pause">❚❚</button>
      </div></div>
      <div class="mm-drawer" aria-hidden="true"><div class="ag-rivals" aria-label="Opponents' lives"></div><div class="mm-drawrow">${AUDIO_BUTTONS}</div></div>
      <div class="ag-toast"></div>
      <div class="ag-notice" role="status"><b></b><span></span></div>
      <div class="ag-wisdombar" aria-live="polite"></div>
      <div class="mm-actwrap"><div class="mm-queue" aria-label="Stored power-ups"></div>
        <button class="mm-action mm-off" tabindex="-1" aria-label="Use power-up"><svg viewBox="0 0 100 100"><circle class="mm-track" cx="50" cy="50" r="46"/><circle class="mm-prog" cx="50" cy="50" r="46" stroke-dasharray="289.03" stroke-dashoffset="289.03"/></svg><span class="mm-letter"></span><small class="mm-actlabel"></small></button></div>
      <div class="ag-pausedim"><b>PAUSED</b><div class="mm-pausehelp"></div>
        <div class="mm-pausebtns"><button class="ag-btn" tabindex="-1" data-resume>RESUME</button><button class="ag-btn ag-ghost" tabindex="-1" data-quit>MAIN MENU</button></div>
        <div class="mm-pauseaud">${AUDIO_BUTTONS}</div></div>
      <div class="ag-overlay"><div class="ag-panel"></div><div class="ag-controls"></div></div>
      <div class="mm-rotate"><svg viewBox="0 0 24 24" fill="none" stroke="#ffd23f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18.5h2"/></svg>TURN YOUR PHONE UPRIGHT<small>MushMash Mobile plays in portrait</small></div>`;
    container.appendChild(root);

    const $ = (sel) => root.querySelector(sel);
    const probe = $('.mm-probe');
    const roundEl = $('.mm-pnum');
    const waveEl = $('.ag-wave');
    const heartsEl = $('.ag-heartrow');
    const immEl = $('.ag-imm');
    const rivalsEl = $('.ag-rivals');
    const drawer = $('.mm-drawer');
    const rivBtn = $('.mm-rivbtn');
    const canvas = $('.ag-canvas');
    const ctx = canvas.getContext('2d');
    const toastEl = $('.ag-toast');
    const overlay = $('.ag-overlay');
    const panel = $('.ag-panel');
    const actWrap = $('.mm-actwrap');
    const fireBtn = $('.mm-action');
    const fireLetter = $('.mm-letter');
    const fireLabel = $('.mm-actlabel');
    const fireProg = $('.mm-prog');
    const queueEl = $('.mm-queue');
    const pauseBtn = $('.mm-pausebtn');
    const counterBox = $('.mm-spores');
    const counterEl = $('.mm-spores b');
    const goalEl = $('.mm-spores span');
    const sporeDot = $('.mm-spores i');
    const pauseDim = $('.ag-pausedim');
    const noticeEl = $('.ag-notice');
    const wisdomBar = $('.ag-wisdombar');
    const audBtns = Array.from(root.querySelectorAll('.ag-audbtn'));
    function syncAudioButtons() {
      for (const b of audBtns) {
        const on = AudioMgr.prefs[b.dataset.aud];
        b.classList.toggle('ag-off', !on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.title = (b.dataset.aud === 'music' ? 'Music: ' : 'Sound effects: ') + (on ? 'ON' : 'OFF');
      }
    }

    // ------------------------------------------------------------------
    // STATE
    // ------------------------------------------------------------------
    let state = 'loading';         // loading | select | countdown | playing | paused | over
    let loadingStart = 0;
    let wisdomEl = null, wisdomIdx = -1, wisdomAt = 0, wisdomPhase = 0;
    let gameOverMusicDone = false;     // Game Over plays Ode to Joy once per game
    let secretProgress = 0;            // furthest any shortcut has been typed (for display/debug)
    const secretProg = SECRET_CODES.map(() => 0);   // per-shortcut progress, tracked independently
    let pendingStartInv = null;        // power-ups the player starts the next game with (shortcut only, one game)
    let secretArmed = false;           // (legacy) no longer used: the code now needs a color picked first
    let pickedColor = null;            // color highlighted on the character-selection screen (not started yet)
    let selectEnteredAt = 0;           // guards against one Enter press going through two screens
    let loadingReadyAt = 0;            // when the loading screen may be continued
    let gameOverQuote = '';            // the one static saying for this Game Over
    let wave = 1;                      // Phase 10 wave (1 = the rivals you met when the phase began)
    let waveAi = null, waveAiKey = '';
    let bannerText = '';
    let ignoreLoadingClick = false;    // embedded game: the click that focuses it doesn't also skip the loading screen
    let pausedFrom = null;
    let startRound = 1;            // value of the round picker (ready & game-over screens)
    let screen = null;             // which overlay is visible
    let selectedColor = null;
    let roundNumber = 1;           // = current PHASE
    let settings = roundSettings(1);
    let tickMs = settings.tickMs;
    let bombTimer = 0;
    let countdownMs = 0;
    let goFlashMs = 0;
    let tickAcc = 0;
    let simTime = 0;
    let sporeTimer = 0;
    let powerAvailable = true;     // full moon at the center
    let powerTimer = 0;
    let phaseSpores = 0;           // qualifying (own-color) spores the player collected this phase
    let totalScore = 0;            // qualifying spores collected over the whole game
    let goalMet = false;           // phase goal reached -> ENTER moves on
    let rivalsCleared = false;     // all three rivals eliminated this phase -> ENTER moves on
    let finalNoticeMs = 0;         // one-time "FINAL PHASE" message
    let overtimeSteps = 0;         // Phase 10 pressure build-up
    let rivalReturnMs = -1;
    let phaseTime = 0;             // ms spent in the current phase
    let phaseBannerMs = 0;
    let ringPending = false;       // ring is switching on: cells rise as they become free
    // Lettered power-up mushrooms on the board, and the rare colored heart
    const powerups = [];
    for (let i = 0; i < 4; i++) powerups.push({ active: false, x: 0, y: 0, age: 0, type: 'A' });
    let powerupTimer = 0;
    const heart = { active: false, x: 0, y: 0, age: 0, color: 'red' };
    let heartTimer = 0;
    let spaceHeld = false;         // Space / ACTION held (speed boost)
    let activationLock = 0;
    // Active obstacle cells (the center ring once it's up). Shadows the module-level mask on purpose.
    const OBSTACLE = new Uint8Array(N);
    let endTimer = -1;
    let winner = null;
    let humanOutShown = false;
    let watching = false;
    let shakeMs = 0;
    let destroyed = false;
    let engaged = !!opts.standalone;
    let touchMode = true;          // the mobile edition always speaks touch (a keyboard still works for testing)
    let drawerOpen = false;        // opponent-lives drawer under the HUD (collapsed by default)
    let autopilot = false;
    let lastNoAmmoToast = 0;

    // Snakes (fixed order red, blue, yellow, green)
    const snakes = COLORS.map((color, idx) => ({
      idx, color, pal: PAL[color], spawn: SPAWNS[color],
      isHuman: false, lives: START_LIVES, state: 'alive',
      body: [], from: [], dir: SPAWNS[color].dir, queue: [],
      respawnMs: 0, invMs: 0, immuneMs: 0, foldTicks: 0, shotCd: 0, flashMs: 0,
      inv: [], freeFireMs: 0, speedMs: 0, boostAcc: 0, bombHoldMs: 0, movedAt: 0, moveDur: 130,
      recent: new Int32Array(14).fill(-1), recentPos: 0,
      px: new Float32Array(N), py: new Float32Array(N),
      hud: null
    }));
    const byColor = {};
    snakes.forEach((s) => { byColor[s.color] = s; });

    // Spores: fixed pool
    const spores = [];
    for (let i = 0; i < BALANCE.spores.max + 80; i++) spores.push({ active: false, x: 0, y: 0, color: 'red', age: 0, phase: 0 });

    // Shots: fixed pool
    const shots = [];
    for (let i = 0; i < 48; i++) shots.push({ active: false, x: 0, y: 0, px: 0, py: 0, dir: 0, sub: 0, cells: 0, owner: null, age: 0 });

    // Boredom Bombs: fixed pool
    const bombs = [];
    for (let i = 0; i < 8; i++) bombs.push(newBombSlot());
    function newBombSlot() { return { active: false, x: 0, y: 0, r: 1, timer: 0, total: 1, blastMs: 0, owner: null, trap: false, color: '', aware: 0, awareMs: 0 }; }

    // Particles / effects: fixed pools
    const particles = [];
    for (let i = 0; i < 420; i++) particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, color: '#fff', size: 0.1 });
    let particleCursor = 0;
    const rings = [];
    for (let i = 0; i < 24; i++) rings.push({ active: false, x: 0, y: 0, r0: 0, r1: 1, life: 0, max: 1, color: '#fff', w: 0.2 });
    const floats = [];
    for (let i = 0; i < 24; i++) floats.push({ active: false, x: 0, y: 0, text: '', color: '#fff', life: 0, max: 1 });

    // Occupancy & AI scratch buffers (allocated once)
    const occOwner = new Int8Array(N);     // -1 empty, else snake idx (any segment)
    const blocked = new Uint8Array(N);
    const shotDanger = new Uint8Array(N);  // bitmask of shot owners
    const bfsDist = new Int16Array(N);
    const bfsFirst = new Int8Array(N);
    const bfsStamp = new Uint32Array(N);
    const fillStamp = new Uint32Array(N);
    const queue = new Int32Array(N);
    let bfsId = 0, fillId = 0;

    // Rendering resources
    let cs = 16;                  // cell size in CSS pixels
    let dpr = 1;
    let viewW = 0, viewH = 0;     // full-screen canvas size (CSS px)
    let boardX = 0, boardY = 0;   // where the arena sits inside it
    let landscape = false;
    let bg = null;
    let sprites = null;

    // ------------------------------------------------------------------
    // HUD
    // ------------------------------------------------------------------
    let hudKey = '';
    function updateHud() {
      const h = humanSnake();
      const lives = h ? h.lives : START_LIVES;
      const imm = h && h.immuneMs > 0 ? Math.ceil(h.immuneMs / 1000) : 0;
      const finite = Number.isFinite(settings.goal);
      const rivals = snakes.filter((s) => s !== h);
      const key = `${roundNumber}|${wave}|${lives}|${imm}|${phaseSpores}|${settings.goal}|${goalMet}|${h ? h.color : ''}|${rivals.map((s) => s.lives).join(',')}`;
      if (key !== hudKey) {
        hudKey = key;
        roundEl.textContent = String(roundNumber);
        waveEl.textContent = roundNumber === BALANCE.finalPhase && wave > 1 ? 'W' + wave : '';
        // big hearts: one per life (empty ones up to the starting 4); past 5 they collapse to "♥ ×N"
        let hs = '';
        if (lives > 5) hs = `<i>♥</i><b>×${lives}</b>`;
        else for (let i = 0; i < Math.max(START_LIVES, lives); i++) hs += `<i class="${i < lives ? '' : 'ag-empty'}">♥</i>`;
        heartsEl.innerHTML = hs;
        if (h) { heartsEl.style.setProperty('--c', h.pal.main); sporeDot.style.setProperty('--c', h.pal.main); }
        immEl.textContent = imm ? `★${imm}` : '';
        // spores collected this phase / the phase goal (length is shown on the board, above your head)
        counterEl.textContent = String(phaseSpores);
        goalEl.textContent = finite ? `/ ${settings.goal}` : `/ ${BALANCE.finalPhaseTarget}+`;
        counterBox.classList.toggle('ag-met', goalMet || (!finite && phaseSpores >= BALANCE.finalPhaseTarget));
        rivalsEl.innerHTML = h ? rivals.map((s) => {
          let dots = '';
          for (let i = 0; i < Math.max(START_LIVES, s.lives); i++) dots += `<i class="${i < s.lives ? '' : 'ag-lost'}"></i>`;
          return `<span class="ag-rgroup${s.lives <= 0 ? ' ag-elim' : ''}" style="--c:${s.pal.main}" title="${s.pal.name}: ${s.lives} ${s.lives === 1 ? 'life' : 'lives'}">${dots}</span>`;
        }).join('') : '';
      }
      updateInventory(h);
      updateNotice();
    }

    function setDrawer(open) {
      drawerOpen = !!open;
      drawer.classList.toggle('ag-show', drawerOpen);
      drawer.setAttribute('aria-hidden', drawerOpen ? 'false' : 'true');
      rivBtn.setAttribute('aria-expanded', drawerOpen ? 'true' : 'false');
    }

    let toastTimer = 0;
    function toast(text, color) {
      toastEl.textContent = text;
      toastEl.style.color = color || '#fff';
      toastEl.classList.add('ag-show');
      toastTimer = 1900;
    }

    // ------------------------------------------------------------------
    // OVERLAY SCREENS
    // ------------------------------------------------------------------
    function showScreen(name) {
      screen = name;
      overlay.classList.toggle('ag-full', name === 'loading');
      const ctl = overlay.querySelector('.ag-controls');
      if (ctl) { ctl.style.display = name === 'select' ? '' : 'none'; if (name === 'select') ctl.innerHTML = controlsHTML(); }
      if (!name) { overlay.classList.remove('ag-show'); return; }
      if (drawerOpen) setDrawer(false);
      panel.innerHTML = screenHTML(name);
      panel.classList.toggle('ag-bare', name === 'loading');
      overlay.classList.add('ag-show');
      wisdomEl = null;                 // re-attach the saying rotator to the new screen
    }

    // Compact controls line under the character picker. The hidden shortcuts are never listed.
    function controlsHTML() {
      const item = (k, label) => `<span><kbd>${k}</kbd>${label}</span>`;
      const dot = '<i>•</i>';
      return [item('SWIPE', 'MOVE'), item('●', 'POWER-UP'), item('❚❚', 'PAUSE'), item('TAP BANNER', 'NEXT PHASE')].join(dot);
    }

    function controlsText() {
      return 'Swipe anywhere to steer · the round button (bottom right) uses power-ups · VS shows your rivals\' lives';
    }

    // The ACTION button (bottom right) and the stored power-ups above it.
    //   off   — nothing to use: grey, see-through, ignores touches (swipes pass straight through it)
    //   ready — shows the next stored letter; tap to use it
    //   live  — C or D running: tap to fire (C) / hold to boost (D), with a ring for the time left
    //   busy  — A running: shows its timer; taps do nothing (as Space on desktop)
    // Stored power-ups keep their pickup order. Tapping a small chip makes that one the next to use.
    let invKey = '';
    const ACTION_LABELS = { A: 'INVINCIBLE', B: 'BOMB', C: 'FIRE', D: 'SPEED' };
    function activeAbility(h) {
      if (!h) return null;
      const A = BALANCE.abilities;
      if (h.freeFireMs > 0) return { L: 'C', left: h.freeFireMs, total: A.C.durationMs, text: 'FIRE', live: true };
      if (h.speedMs > 0) return { L: 'D', left: h.speedMs, total: A.D.durationMs, text: 'HOLD', live: true };
      if (h.immuneMs > 0) return { L: 'A', left: h.immuneMs, total: A.A.durationMs, text: Math.ceil(h.immuneMs / 1000) + 's', live: false };
      return null;
    }
    function updateInventory(h) {
      const alive = !!h && h.state === 'alive' && (state === 'playing' || state === 'countdown' || state === 'paused');
      const act = alive ? activeAbility(h) : null;
      const inv = h ? h.inv : [];
      const frac = act ? Math.max(0, act.left / act.total) : 0;
      const pct = Math.round(frac * 60);
      const key = `${alive}|${act ? act.L + act.text + ':' + pct : '-'}|${inv.join('')}`;
      if (key === invKey) return;
      invKey = key;
      const A = BALANCE.abilities;
      let mode = 'off', letter = '', label = '', queued = inv;
      if (act) { mode = act.live ? 'live' : 'busy'; letter = act.L; label = act.text; }
      else if (alive && inv.length) { mode = 'ready'; letter = inv[0]; label = ACTION_LABELS[inv[0]]; queued = inv.slice(1); }
      else { letter = ''; label = ''; queued = alive ? inv : []; }
      if (mode === 'off') letter = '●';
      fireBtn.className = 'mm-action mm-' + mode + (act && act.left < 2000 ? ' mm-warn' : '') + (fireBtn.classList.contains('mm-press') ? ' mm-press' : '');
      fireLetter.textContent = letter;
      fireLabel.textContent = label;
      fireLabel.classList.toggle('mm-long', label.length > 6);
      fireProg.style.strokeDashoffset = String(289.03 * (1 - (act ? frac : 0)));
      fireBtn.setAttribute('aria-label', mode === 'ready' ? `Use ${A[letter].name}` : mode === 'live' ? (letter === 'C' ? 'Fire' : 'Hold for speed') : 'No power-up ready');
      fireBtn.disabled = mode === 'off';
      const offset = mode === 'ready' ? 1 : 0;   // chip k is inventory slot k + offset
      queueEl.innerHTML = queued.map((L, k) => `<button class="mm-chip" tabindex="-1" data-slot="${k + offset}" aria-label="Use ${A[L].name} next" title="${L} · ${A[L].name}">${L}</button>`).join('');
    }

    // Tap a stored power-up chip: it becomes the next one the ACTION button uses (order of the rest is kept).
    function selectStored(slot) {
      const h = humanSnake();
      if (!h || slot <= 0 || slot >= h.inv.length) return;
      const [L] = h.inv.splice(slot, 1);
      h.inv.unshift(L);
      invKey = '';
      updateInventory(h);
    }

    // ---- starting-phase picker (Phases 1–10) ----
    function roundInfo(r) {
      const rs = roundSettings(r);
      const parts = [];
      parts.push(Number.isFinite(rs.goal) ? `Goal: ${rs.goal} spores` : 'Endless — survive!');
      if (r >= BALANCE.bombsFromPhase) parts.push(`Boredom: up to ${rs.bombs.maxActive} at once`);
      else parts.push(r >= BALANCE.ringFromPhase ? 'Ring up · no Boredom' : 'No ring · no Boredom');
      parts.push(`Rivals: ${rs.ai.name}`);
      return parts.join(' · ');
    }
    function roundPickerHTML() {
      const max = BALANCE.finalPhase;
      return `<div class="ag-roundsel"><div class="ag-rs-label">SELECT STARTING PHASE</div>
        <div class="ag-rs-row"><button class="ag-rs-btn" tabindex="-1" data-step="-1" aria-label="Lower starting phase"${startRound <= 1 ? ' disabled' : ''}>−</button>
        <div class="ag-rs-val">PHASE<b>${startRound}</b></div>
        <button class="ag-rs-btn" tabindex="-1" data-step="1" aria-label="Higher starting phase"${startRound >= max ? ' disabled' : ''}>+</button></div>
        <div class="ag-rs-info">${roundInfo(startRound)}</div></div>`;
    }
    function pickerVisible() { return false; }   // starting-phase selection was removed
    function pickerVisibleLegacy() {
      return screen === 'ready' || screen === 'out' || screen === 'over';
    }
    function setStartRound(r) {
      startRound = Math.min(BALANCE.finalPhase, Math.max(1, Math.floor(r) || 1));
      const val = panel.querySelector('.ag-rs-val b');
      if (!val) return;
      val.textContent = String(startRound);
      panel.querySelector('.ag-rs-info').textContent = roundInfo(startRound);
      panel.querySelector('[data-step="-1"]').disabled = startRound <= 1;
      panel.querySelector('[data-step="1"]').disabled = startRound >= BALANCE.finalPhase;
    }
    // press-and-hold on − / + repeats, speeding up
    let holdTimer = 0;
    function stopHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; } }
    function onStepDown(e) {
      const btn = e.target.closest('[data-step]');
      if (!btn || btn.disabled) return;
      e.preventDefault();
      const stepBy = +btn.dataset.step;
      setStartRound(startRound + stepBy);
      let delay = 420;
      const repeat = () => {
        if ((stepBy < 0 && startRound <= 1) || (stepBy > 0 && startRound >= BALANCE.finalPhase)) { stopHold(); return; }
        setStartRound(startRound + stepBy);
        delay = Math.max(60, delay * 0.8);
        holdTimer = setTimeout(repeat, delay);
      };
      stopHold();
      holdTimer = setTimeout(repeat, delay);
    }

    // Game Over artwork on its own (nothing drawn over it)
    function gameOverArt() {
      if (!imgReady('gameOver')) return `<div class="ag-h">Game over</div>`;
      return `<div class="ag-goart"><img alt="Game over" src="${IMAGES['url-gameOver']}"></div>`;
    }

    function rivalsLeft() { return snakes.filter((x) => !x.isHuman && x.lives > 0).length; }

    function screenHTML(name) {
      const human = humanSnake();
      if (name === 'loading') {
        const art = imgReady('loading') ? `<img class="ag-loadimg" alt="" src="${IMAGES['url-loading']}">` : '';
        return `<div class="ag-loadwrap" data-act="loaded">${art}<div class="ag-hintbelow">${touchMode ? 'TAP TO CONTINUE' : 'PRESS ENTER TO CONTINUE'}</div></div>`;
      }
      if (name === 'select') {
        return `<div class="ag-h">Choose your color</div>
          <div class="ag-picks">${COLORS.map((c, i) => `<button class="ag-pick${c === pickedColor ? ' ag-sel' : ''}" tabindex="-1" data-act="pick" data-color="${c}" aria-pressed="${c === pickedColor}" style="--c:${PAL[c].main}"><img alt="" src="${charIcon(c)}">${PAL[c].name}${touchMode ? '' : `<kbd>${i + 1}</kbd>`}<span class="ag-check">${c === pickedColor ? 'SELECTED' : ''}</span></button>`).join('')}</div>
          <button class="ag-begin" tabindex="-1" data-act="begin"${pickedColor ? '' : ' hidden'}>${touchMode ? 'TAP TO BEGIN' : 'PRESS ENTER TO BEGIN'}</button>`;
      }
      if (name === 'out') {
        // One Game Over screen: artwork, then score, then one static saying, then the three options
        const canWatch = state === 'playing' && rivalsLeft() >= 2;
        return `${gameOverArt()}
          <div class="ag-win">Score ${totalScore}</div>
          <div class="ag-sub" style="margin-bottom:8px">You reached Phase ${roundNumber}${roundNumber === BALANCE.finalPhase ? ' — the Red Castle' : ''}.</div>
          <div class="ag-goquote">${gameOverQuote}</div>
          <div class="ag-btns ag-gobtns"><button class="ag-btn" tabindex="-1" data-act="newgame">RESTART</button><button class="ag-btn ag-ghost" tabindex="-1" data-act="title">CHOOSE COLOR</button><button class="ag-btn ag-ghost" tabindex="-1" data-act="watch"${canWatch ? '' : ' disabled title="No opponents left to watch"'}>WATCH</button></div>`;
      }
      return '';
    }

    function onOverlayClick(e) {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      action(btn.dataset.act, btn.dataset.color);
    }

    function action(act, color) {
      if (act === 'pick') { pickColor(color); return; }
      if (act === 'begin') { beginFromSelect(); return; }
      if (act === 'loaded') { if (ignoreLoadingClick) { ignoreLoadingClick = false; return; } leaveLoading(); return; }
      if (act === 'title') { goToTitle(); return; }
      if (act === 'start') { startRun(1); return; }
      if (act === 'select' || act === 'quit') { if (state === 'paused' || act === 'quit') AudioMgr.stopMusic(); setPausedUI(false); newRun(); state = 'select'; resetMatchVisuals(); showScreen('select'); return; }
      if (act === 'resume') { resume(); return; }
      if (act === 'newgame' || act === 'again') { secretArmed = false; resetSecrets(); pendingStartInv = null; startRun(1); return; }   // Restart: Phase 1, same color
      if (act === 'watch') { if (state === 'playing' && rivalsLeft() >= 2) { watching = true; showScreen(null); } return; }
      if (act === 'advance') { if (canAdvanceManually()) advancePhase(); return; }
    }

    function gameOverMusic() {
      secretArmed = false; resetSecrets(); pendingStartInv = null;   // the shortcut only lasts for the game it started
      gameOverQuote = pickWisdom();              // one saying, kept for this whole Game Over screen
      if (gameOverMusicDone || autopilot) return;
      gameOverMusicDone = true;
      AudioMgr.stopMusic();                      // Game Over and spectating are silent: the phase music stops
    }

    function leaveLoading() {
      if (state !== 'loading') return;
      if (global.performance && global.performance.now() < loadingReadyAt) return;   // not ready yet
      AudioMgr.unlock();
      resetSecrets();
      pickedColor = selectedColor;     // a previous choice stays highlighted
      state = 'select';
      selectEnteredAt = global.performance ? global.performance.now() : 0;
      resetMatchVisuals();
      showScreen('select');
    }

    // Character selection: highlight a color (doesn't start). Changing it clears a half-typed secret.
    function pickColor(color) {
      if (state !== 'select' || !PAL[color]) return;
      if (color !== pickedColor) resetSecrets();
      pickedColor = color;
      showScreen('select');
    }
    function beginFromSelect() {
      if (state !== 'select' || !pickedColor) return;
      chooseColor(pickedColor);
    }

    // Back to the loading/title screen (from Game Over). Keeps the chosen color; the secret can be entered again.
    function goToTitle() {
      setPausedUI(false);
      watching = false;
      resetSecrets();
      secretArmed = false;
      newRun();
      resetMatchVisuals();
      state = 'loading';
      loadingStart = global.performance ? global.performance.now() : 0;
      loadingReadyAt = Infinity;       // the prompt appears (and Enter works) once the screen is ready
      AudioMgr.stopMusic();            // the loading screen has no music
      showScreen('loading');
    }

    // ↑ ↓ ← → on the loading screen. Repeats from a held key are ignored; a wrong key resets (it may start a new try).
    function resetSecrets() { secretProgress = 0; secretProg.fill(0); }
    function secretKey(code) {
      if (state !== 'select' || !pickedColor) { resetSecrets(); return false; }
      let hit = null;
      SECRET_CODES.forEach((c, i) => {
        if (code === c.keys[secretProg[i]]) secretProg[i]++;
        else secretProg[i] = code === c.keys[0] ? 1 : 0;
        if (!hit && secretProg[i] >= c.keys.length) hit = c;
      });
      secretProgress = Math.max(...secretProg);
      if (!hit) return false;
      resetSecrets();
      AudioMgr.unlock();
      chooseColor(pickedColor, hit.phase, hit.inventory);   // start at once with the highlighted color
      return true;
    }

    function chooseColor(color, phase, startInv) {
      if (!PAL[color]) return;
      pickedColor = color;
      selectedColor = color;
      newRun();
      startRound = 1;
      for (const s of snakes) s.isHuman = s.color === color;
      updateHud();
      secretArmed = false;
      resetSecrets();
      pendingStartInv = startInv ? startInv.slice() : null;
      startRun(phase || 1);            // Phase 1 (or a shortcut's phase)
    }

    function difficulty() {
      if (wave <= 1 || roundNumber !== BALANCE.finalPhase) return settings.ai;
      const key = wave + ':' + overtimeSteps;
      if (key !== waveAiKey) { waveAiKey = key; waveAi = roundSettings(roundNumber, overtimeSteps + (wave - 1) * BALANCE.finalWaves.aiStepsPerWave).ai; }
      return waveAi;
    }
    function rivalStartLength(s) {
      if (s.isHuman || wave <= 1 || roundNumber !== BALANCE.finalPhase) return START_LEN;
      const W = BALANCE.finalWaves;
      return Math.min(W.maxStartLength, START_LEN + (wave - 1) * W.extraLengthPerWave);
    }

    // Reset everything round-related back to Round 1 (no match started).
    function newRun() {
      roundNumber = 1;
      applyRound();
      clearBombs();
    }

    // Begin a brand-new run on the chosen round. Uses the same roundSettings() as natural progression.
    function startRun(round) {
      roundNumber = Math.max(1, Math.floor(round) || 1);
      applyRound();
      startMatch();
    }

    function applyRound() {
      settings = roundSettings(roundNumber, overtimeSteps);
      tickMs = settings.tickMs;
    }

    function canAdvanceManually() {
      const h = humanSnake();
      return state === 'playing' && (goalMet || rivalsCleared) && roundNumber < BALANCE.finalPhase && !!h && h.lives > 0;
    }

    // Bouncing banner: "PHASE N COMPLETE! / PRESS ENTER FOR PHASE N+1", or the one-time final-phase message.
    let noticeKey = '';
    function updateNotice() {
      let key = '', title = '', sub = '', cls = '';
      if (canAdvanceManually()) {
        key = 'next' + roundNumber + touchMode;
        title = `PHASE ${roundNumber} COMPLETE!`;
        sub = touchMode ? 'TAP HERE TO ADVANCE' : 'PRESS ENTER TO ADVANCE';
      } else if (finalNoticeMs > 0 && state === 'playing') {
        key = 'final'; title = 'FINAL PHASE'; sub = 'SURVIVE AS LONG AS YOU CAN'; cls = 'ag-final';
      }
      if (key === noticeKey) return;
      noticeKey = key;
      if (!key) { noticeEl.classList.remove('ag-show', 'ag-tap', 'ag-final'); return; }
      noticeEl.querySelector('b').textContent = title;
      noticeEl.querySelector('span').textContent = sub;
      noticeEl.classList.toggle('ag-final', cls === 'ag-final');
      noticeEl.classList.toggle('ag-tap', key.startsWith('next'));
      noticeEl.classList.add('ag-show');
    }

    // Move to the next phase inside the same game: length and score carry over, lives refill.
    function advancePhase() {
      if (roundNumber >= BALANCE.finalPhase) return;
      const prevRing = settings.ring, prevBombs = settings.bombs.enabled, prevCastle = settings.castle;
      roundNumber++;
      overtimeSteps = 0;
      applyRound();
      phaseSpores = 0;
      goalMet = false;
      rivalsCleared = false;
      phaseTime = 0;
      phaseBannerMs = 2200;
      bannerText = '';
      if ((settings.ring && !prevRing) || (settings.castle && !prevCastle)) ringPending = true;
      if (settings.castle && !prevCastle) { powerAvailable = true; powerTimer = 0; }
      if (settings.bombs.enabled && !prevBombs) bombTimer = BALANCE.bomb.firstDelayMs;
      // Fresh battle: everyone back to start length and full lives at their home corner (with the spawn shield).
      if (BALANCE.resetPlayersEachPhase) {
        for (const s of snakes) {
          s.lives = START_LIVES;
          s.immuneMs = 0; s.freeFireMs = 0; s.speedMs = 0; s.boostAcc = 0;
          spawnSnake(s, true);
          ring(s.spawn.x, s.spawn.y, s.pal.main, 0.3, 2.6, 450, 0.2);
        }
        for (const sh of shots) sh.active = false;
        clearBombs();
        rivalReturnMs = -1;
        rebuildOcc();
      }
      AudioMgr.musicEvent('playing');            // entering a new phase: restart Ode to Joy, play it once
      if (roundNumber === BALANCE.finalPhase) { finalNoticeMs = 5000; toast('The Red Castle rises…', '#ff8a8a'); }
      else if (settings.bombs.enabled && !prevBombs) toast(`Phase ${roundNumber} — Boredom is coming!`, '#c9d0e0');
      else if (settings.ring && !prevRing) toast(`Phase ${roundNumber} — Competition! The ring rises.`, '#ffd23f');
      else toast(`Phase ${roundNumber} — fresh battle!`, '#ffd23f');
      updateHud();
    }

    // Phase 10: the rivals come back with full lives, a bit smarter and longer each time.
    function nextWave() {
      wave++;
      waveAiKey = '';
      rivalsCleared = false;                       // the next full clear starts another wave
      reviveRivals(BALANCE.finalWaves.returnDelayMs);
      bannerText = 'WAVE ' + wave;
      phaseBannerMs = 2200;
      toast(`Wave ${wave}: they're back, stronger!`, '#ff8a8a');
    }

    function reviveRivals(delayMs) {
      for (const s of snakes) {
        if (s.isHuman || s.state !== 'out') continue;
        s.lives = START_LIVES;
        s.state = 'respawn';
        s.respawnMs = delayMs;
      }
    }

    // Raise the ring cell by cell as each one becomes free (never on top of a snake, spore or the moon).
    // The structure for this phase: the ring ("cornucopia") in phases 2–9, the Red Castle in Phase 10.
    function structureMask() { return settings.castle ? CASTLE_MASK : settings.ring ? RING_MASK : null; }
    function structureBlocks(i) { const m = structureMask(); return !!(m && m[i]); }
    function setObstaclesImmediate() {
      const m = structureMask();
      for (let i = 0; i < N; i++) OBSTACLE[i] = m ? m[i] : 0;
      ringPending = false;
    }

    function updateRing() {
      if (!ringPending) return;
      const mask = structureMask();
      let remaining = 0;
      for (let i = 0; i < N; i++) {
        if (OBSTACLE[i] && !(mask && mask[i])) { OBSTACLE[i] = 0; puff(ix(i), iy(i), '#9a978f', 1); }   // old structure goes away
        if (!mask || !mask[i] || OBSTACLE[i]) continue;
        if (occOwner[i] >= 0) { remaining++; continue; }
        OBSTACLE[i] = 1;
        for (const sp of spores) if (sp.active && sp.y * COLS + sp.x === i) sp.active = false;
        for (const pu of powerups) if (pu.active && pu.y * COLS + pu.x === i) pu.active = false;
        if (heart.active && heart.y * COLS + heart.x === i) heart.active = false;
        puff(ix(i), iy(i), '#9a978f', 2);
      }
      if (!remaining) ringPending = false;
    }

    function setRingImmediate(on) {
      for (let i = 0; i < N; i++) OBSTACLE[i] = on ? RING_MASK[i] : 0;
      ringPending = false;
    }

    // ------------------------------------------------------------------
    // MATCH LIFECYCLE
    // ------------------------------------------------------------------
    function resetMatchVisuals() {
      // Lay out snakes in their corners without starting play (background for menus).
      for (const s of snakes) {
        s.lives = START_LIVES;
        spawnSnake(s, false);
      }
      for (const sp of spores) sp.active = false;
      for (const sh of shots) sh.active = false;
      for (const p of particles) p.active = false;
      for (const r of rings) r.active = false;
      for (const f of floats) f.active = false;
      clearBombs();
      powerAvailable = true;
      powerTimer = 0;
      for (const pu of powerups) pu.active = false;
      heart.active = false;
      spaceHeld = false;
      activationLock = 0;
      for (const s of snakes) { s.immuneMs = 0; s.foldTicks = 0; s.inv.length = 0; s.freeFireMs = 0; s.speedMs = 0; s.boostAcc = 0; s.bombHoldMs = 0; }
      // ↓ ↓ ↓ shortcut: the player (only) starts this one game with the given power-ups, in order. Used once, never refilled.
      if (pendingStartInv) { const hs = snakes.find((x) => x.isHuman); if (hs) hs.inv.push(...pendingStartInv); pendingStartInv = null; }
      setObstaclesImmediate();
      winner = null;
      endTimer = -1;
      rebuildOcc();
    }

    function startMatch() {
      if (!selectedColor) { showScreen('select'); return; }
      wave = 1; waveAiKey = '';
      applyRound();
      resetMatchVisuals();
      bombTimer = BALANCE.bomb.firstDelayMs;
      powerupTimer = BALANCE.powerups.firstDelayMs;
      heartTimer = BALANCE.hearts.firstDelayMs;
      phaseSpores = 0;
      totalScore = 0;
      goalMet = false;
      rivalsCleared = false;
      overtimeSteps = 0;
      finalNoticeMs = roundNumber === BALANCE.finalPhase ? 5000 : 0;
      rivalReturnMs = -1;
      noticeKey = '';
      phaseTime = 0;
      phaseBannerMs = 0;
      for (let i = 0; i < BALANCE.spores.start; i++) spawnSpore();
      tickAcc = 0;
      simTime = 0;
      sporeTimer = 0;
      humanOutShown = false;
      watching = false;
      pausedFrom = null;
      setPausedUI(false);
      shakeMs = 0;
      stopHold();
      countdownMs = 3000;
      goFlashMs = 0;
      state = 'countdown';
      showScreen(null);
      updateHud();
      gameOverMusicDone = false;
      AudioMgr.musicEvent('playing');            // each phase begins with Ode to Joy, once
      if (Number.isFinite(settings.goal)) toast(`Phase ${roundNumber}: collect ${settings.goal} ${PAL[selectedColor].name.toLowerCase()} spores`, PAL[selectedColor].main);
      root.focus({ preventScroll: true });
      engaged = true;
    }

    function setPausedUI(on) {
      pauseDim.classList.toggle('ag-show', on);
      pauseBtn.textContent = on ? '▶' : '❚❚';
      pauseBtn.setAttribute('aria-label', on ? 'Resume' : 'Pause');
      if (on) { pauseDim.querySelector('.mm-pausehelp').textContent = controlsText(); if (drawerOpen) setDrawer(false); }
    }

    function pause() {
      if (state !== 'playing' && state !== 'countdown') return;
      pausedFrom = state;
      state = 'paused';
      setPausedUI(true);
      AudioMgr.pauseMusic();
    }

    function resume() {
      if (state !== 'paused') return;
      state = pausedFrom || 'playing';
      pausedFrom = null;
      setPausedUI(false);
      AudioMgr.resumeMusic();
      // Restore the "out" prompt if the human was already eliminated and not watching.
      const h = humanSnake();
      showScreen(h && h.state === 'out' && !watching ? 'out' : null);
    }

    function humanSnake() { return selectedColor ? byColor[selectedColor] : null; }

    function spawnSnake(s, withInvincibility) {
      const sp = s.spawn;
      s.body.length = 0;
      const startLen = rivalStartLength(s);
      for (let k = 0; k < startLen; k++) {
        s.body.push({ x: (sp.x - DX[sp.dir] * k + COLS) % COLS, y: Math.max(0, Math.min(ROWS - 1, sp.y - DY[sp.dir] * k)) });
      }
      syncFrom(s);
      s.dir = sp.dir;
      s.lastDir = sp.dir;
      s.foldTicks = 0;
      s.queue.length = 0;
      s.state = s.lives > 0 ? 'alive' : 'out';
      if (s.state === 'out') s.body.length = 0;
      s.invMs = withInvincibility ? INVINCIBLE_MS : 0;
      s.shotCd = 0;
      s.flashMs = 0;
      s.respawnMs = 0;
      s.recent.fill(-1);
    }

    function syncFrom(s) {
      const b = s.body, f = s.from;
      f.length = b.length;
      for (let i = 0; i < b.length; i++) {
        if (!f[i]) f[i] = { x: 0, y: 0 };
        f[i].x = b[i].x;
        f[i].y = b[i].y;
      }
    }

    const deathStats = {};
    const humanDeaths = {};
    function loseLife(s, killer, cause) {
      if (s.state !== 'alive') return false;
      deathStats[cause] = (deathStats[cause] || 0) + 1;
      if (s.isHuman) { const k = 'P' + roundNumber + ':' + cause; humanDeaths[k] = (humanDeaths[k] || 0) + 1; }
      s.lives = Math.max(0, s.lives - 1);
      s.immuneMs = 0; s.freeFireMs = 0; s.speedMs = 0; s.boostAcc = 0;
      s.foldTicks = 0;
      // Reward the player for a life they took directly (not ties, Boredom, walls or AI-vs-AI)
      if (killer && killer.isHuman && killer !== s && !s.isHuman && cause !== 'tie collision' && state === 'playing' && s.body.length) {
        collectScore(BALANCE.killPoints);
        floatText(s.body[0].x, s.body[0].y - 1, `+${BALANCE.killPoints}`, '#ffd23f');
        sparkle(s.body[0].x, s.body[0].y, '#ffd23f', 10);
      }
      // Burst along the body
      for (let i = 0; i < s.body.length; i += 1) {
        const seg = s.body[i];
        burst(seg.x, seg.y, s.pal.main, i === 0 ? 14 : 4, i === 0 ? 7 : 4);
      }
      if (s.body.length) ring(s.body[0].x, s.body[0].y, s.pal.main, 0.4, 3.2, 500, 0.25);
      s.body.length = 0;
      s.from.length = 0;
      s.queue.length = 0;
      if (s.lives <= 0) {
        s.state = 'out';
        toast(s.isHuman ? 'You are out of lives!' : `${s.pal.name} is eliminated!`, s.pal.main);
      } else {
        s.state = 'respawn';
        s.respawnMs = RESPAWN_DELAY_MS;
        if (s.isHuman) toast(`You lost a life${cause ? ' — ' + cause : ''}`, s.pal.main);
        else if (killer && killer.isHuman) toast(`You knocked out ${s.pal.name}!`, killer.pal.main);
      }
      if (s.isHuman) { shakeMs = 380; clearBoredomBombs(); }   // B traps stay where they are
      return true;
    }

    // Remove up to n tail segments (never below 1). Returns segments removed.
    function shrink(s, n) {
      let removed = 0;
      while (removed < n && s.body.length > 1) {
        const t = s.body.pop();
        burst(t.x, t.y, s.pal.main, 5, 3);
        removed++;
      }
      return removed;
    }

    // Cut a snake at body index k (k >= 1).
    // Free Fire body hit: the struck segment and everything behind it are destroyed for good.
    // Nothing drops as spores; the pop is decorative particles only (no collision, not collectible).
    function severAt(s, k) {
      if (k < 1 || k >= s.body.length) return 0;
      const lost = s.body.length - k;
      const per = Math.max(2, Math.min(6, Math.round(160 / lost)));   // keeps long tails within the particle budget
      for (let i = k; i < s.body.length; i++) {
        const b = s.body[i];
        burst(b.x, b.y, s.pal.main, per, 3.2);
        if ((i - k) % 3 === 0) burst(b.x, b.y, s.pal.light, 1, 1.5);
      }
      s.body.length = k;
      s.from.length = Math.min(s.from.length, k);
      return lost;
    }

    function dropSpore(x, y, color) {
      for (const sp of spores) if (sp.active && sp.x === x && sp.y === y) return false;
      const slot = spores.find((sp) => !sp.active);
      if (!slot) return false;
      slot.active = true; slot.x = x; slot.y = y; slot.color = color; slot.age = 0; slot.phase = Math.random() * 6.28;
      return true;
    }

    function grow(s, n) {
      for (let i = 0; i < n; i++) {
        const t = s.body[s.body.length - 1];
        s.body.push({ x: t.x, y: t.y });
      }
    }

    // ------------------------------------------------------------------
    // SIMULATION
    // ------------------------------------------------------------------
    function step(dt) {
      // True pause: nothing advances (no timers, effects, bombs or movement).
      if (state === 'paused') return;
      updateEffects(dt);
      if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) toastEl.classList.remove('ag-show'); }
      if (shakeMs > 0) shakeMs -= dt;
      if (goFlashMs > 0) goFlashMs -= dt;

      if (state === 'countdown') {
        countdownMs -= dt;
        if (countdownMs <= 0) {
          state = 'playing';
          goFlashMs = 700;
          updateHud();
        }
        return;
      }
      if (state !== 'playing') return;

      simTime += dt;
      phaseTime += dt;
      if (phaseBannerMs > 0) { phaseBannerMs -= dt; if (phaseBannerMs <= 0) bannerText = ''; }
      if (finalNoticeMs > 0) { finalNoticeMs -= dt; if (finalNoticeMs <= 0) updateNotice(); }
      // Endless Phase 10: Boredom and rivals keep intensifying
      if (roundNumber === BALANCE.finalPhase) {
        const steps = Math.floor(phaseTime / BALANCE.finalRampEveryMs);
        if (steps > overtimeSteps && settings.eff < BALANCE.finalRampMax) {
          overtimeSteps = steps;
          applyRound();
          toast('Boredom intensifies…', '#c9d0e0');
        }
      }
      for (const s of snakes) {
        if (s.invMs > 0) s.invMs -= dt;
        if (s.immuneMs > 0) {
          s.immuneMs -= dt;
          if (s.immuneMs <= 0) { s.immuneMs = 0; if (s.isHuman) toast('Invincibility wore off', GOLD.main); }
        }
        if (s.freeFireMs > 0) { s.freeFireMs -= dt; if (s.freeFireMs <= 0) { s.freeFireMs = 0; if (s.isHuman) toast('Free Fire is over', '#ff8a6b'); } }
        if (s.speedMs > 0) { s.speedMs -= dt; if (s.speedMs <= 0) { s.speedMs = 0; s.boostAcc = 0; if (s.isHuman) toast('Speed boost is over', '#9cc8ff'); } }
        if (s.bombHoldMs > 0) s.bombHoldMs -= dt;
        if (s.shotCd > 0) s.shotCd -= dt;
        if (s.flashMs > 0) s.flashMs -= dt;
        if (s.state === 'respawn') {
          s.respawnMs -= dt;
          if (s.respawnMs <= 0) {
            spawnSnake(s, true);
            ring(s.spawn.x, s.spawn.y, s.pal.main, 0.3, 2.6, 450, 0.2);
            if (s.isHuman) toast('Back in! Briefly invincible.', s.pal.main);
          }
        }
      }

      // spores
      sporeTimer += dt;
      if (sporeTimer >= BALANCE.spores.spawnMs) { sporeTimer = 0; spawnSpore(); }
      for (const sp of spores) {
        if (!sp.active) continue;
        sp.age += dt;
        if (sp.age >= BALANCE.spores.lifeMs) { sp.active = false; puff(sp.x, sp.y, PAL[sp.color].main, 4); }
      }

      // full moon respawn (center)
      if (!powerAvailable) {
        powerTimer -= dt;
        if (powerTimer <= 0) {
          powerAvailable = true;
          ring(CX, CY, MOON.light, 0.2, 3, 600, 0.2);
          toast('The full moon is back!', MOON.light);
        }
      }

      if (activationLock > 0) activationLock -= dt;
      // power-up mushrooms appear at random valid spots, then fade away
      for (const pu of powerups) {
        if (!pu.active) continue;
        pu.age += dt;
        if (pu.age >= BALANCE.powerups.lifetimeMs) { pu.active = false; puff(pu.x, pu.y, PU.rim, 6); }
      }
      powerupTimer -= dt;
      if (powerupTimer <= 0) {
        const onBoard = powerups.filter((p) => p.active).length;
        powerupTimer = onBoard < BALANCE.powerups.maxOnBoard ? (spawnPowerup() ? settings.powerupIntervalMs : 800) : 1000;
      }
      // rare colored heart
      if (heart.active) {
        heart.age += dt;
        if (heart.age >= BALANCE.hearts.lifetimeMs) { heart.active = false; puff(heart.x, heart.y, PAL[heart.color].main, 6); }
      } else {
        heartTimer -= dt;
        if (heartTimer <= 0) heartTimer = spawnHeart() ? BALANCE.hearts.intervalMs : 1000;
      }

      updateShots(dt);
      updateBombs(dt);

      tickAcc += dt;
      while (tickAcc >= tickMs) {
        tickAcc -= tickMs;
        gameTick();
        if (state !== 'playing') break;
      }
      // Speed boost (D): extra moves on top of the normal tick while boosting
      for (const s of snakes) {
        if (state !== 'playing') break;
        if (s.speedMs <= 0 || s.state !== 'alive' || !s.body.length) continue;
        const boosting = s.isHuman && !autopilot ? spaceHeld : true;
        if (!boosting) { s.boostAcc = 0; continue; }
        s.boostAcc += dt * (BALANCE.abilities.D.speedFactor - 1);
        while (s.boostAcc >= tickMs && s.state === 'alive' && state === 'playing') {
          s.boostAcc -= tickMs;
          extraMove(s);
        }
      }

      checkEnd(dt);
    }

    function gameTick() {
      rebuildOcc();
      updateRing();
      buildShotDanger();

      // 1) decide directions
      for (const s of snakes) {
        if (s.state !== 'alive' || !s.body.length) continue;
        if (s.isHuman && !autopilot) consumeHumanInput(s);
        else if (!s.noAI) aiThink(s);
      }

      // 2) move
      for (const s of snakes) {
        if (s.state !== 'alive') continue;
        if (!s.body.length) { loseLife(s, null, 'lost'); continue; } // safeguard
        moveSnake(s);
      }

      // 3) snake-vs-snake combat (each pair resolved at most once per tick)
      resolveAllCombat();

      // 4) pickups
      for (const s of snakes) pickupsFor(s);

      // 5) shots vs snakes that moved into them
      rebuildOcc();
      for (const sh of shots) if (sh.active) shotHitTest(sh);

      for (const s of snakes) {
        if (s.state === 'alive' && s.body.length) {
          s.recent[s.recentPos] = s.body[0].y * COLS + s.body[0].x;
          s.recentPos = (s.recentPos + 1) % s.recent.length;
        }
      }
      rebuildOcc();
      updateHud();
    }

    function resolveAllCombat() {
      for (let a = 0; a < 4; a++) {
        for (let b = a + 1; b < 4; b++) {
          const A = snakes[a], B = snakes[b];
          if (A.state !== 'alive' || B.state !== 'alive' || !A.body.length || !B.body.length) continue;
          if (!(headInBody(A.body[0], B.body) || headInBody(B.body[0], A.body))) continue;
          if (A.invMs > 0 || B.invMs > 0) continue; // spawn protection: pass through
          resolveCombat(A, B);
        }
      }
    }

    // One extra step for a boosted snake, with the same collision/pickup rules as a normal tick.
    function extraMove(s) {
      rebuildOcc();
      if (s.isHuman && !autopilot) consumeHumanInput(s);
      else if (!s.noAI) aiThink(s);
      moveSnake(s, tickMs / BALANCE.abilities.D.speedFactor);
      resolveAllCombat();
      pickupsFor(s);
      rebuildOcc();
      for (const sh of shots) if (sh.active) shotHitTest(sh);
      rebuildOcc();
      updateHud();
    }

    function pickupsFor(s) {
      if (s.state !== 'alive' || !s.body.length) return;
      const h = s.body[0];
      for (const sp of spores) {
        if (!sp.active || sp.x !== h.x || sp.y !== h.y) continue;
        sp.active = false;
        if (sp.color === s.color) {
          grow(s, 1);
          if (s.isHuman) { collectScore(1); AudioMgr.play('spore'); }
          sparkle(h.x, h.y, s.pal.light, 8);
          floatText(h.x, h.y - 0.6, '+1', s.pal.light);
        } else {
          const lost = shrink(s, 1);
          puff(h.x, h.y, '#8a8f98', 7);
          floatText(h.x, h.y - 0.6, lost ? '-1' : '0', '#c9ccd3');
        }
      }
      if (powerAvailable && h.x === CX && h.y === CY && settings.castle) {
        const GW = BALANCE.goldenKey;
        powerAvailable = false;
        powerTimer = GW.respawnMs;
        grow(s, GW.growth);
        if (s.isHuman) { collectScore(GW.points); floatText(CX + 0.9, CY - 1.4, `+${GW.points} pts`, '#ffd23f'); }
        sparkle(CX, CY, '#ffe9a8', 34);
        ring(CX, CY, '#ffd23f', 0.3, 4, 650, 0.35);
        floatText(CX, CY - 0.8, `+${GW.growth}`, '#fff4cf');
        toast(s.isHuman ? `The golden key! +${GW.growth} · +${GW.points}` : `${s.pal.name} took the golden key`, s.isHuman ? '#ffd23f' : s.pal.main);
      } else if (powerAvailable && h.x === CX && h.y === CY) {
        powerAvailable = false;
        powerTimer = BALANCE.moon.respawnMs;
        grow(s, BALANCE.moon.growth);
        if (s.isHuman) { collectScore(BALANCE.moonPoints); floatText(CX + 0.9, CY - 1.4, `+${BALANCE.moonPoints} pts`, '#ffd23f'); }
        sparkle(CX, CY, MOON.light, 26);
        ring(CX, CY, MOON.light, 0.3, 3.5, 550, 0.3);
        floatText(CX, CY - 0.8, `+${BALANCE.moon.growth}`, MOON.light);
        toast(s.isHuman ? `Full moon! +${BALANCE.moon.growth}` : `${s.pal.name} absorbed the full moon`, s.isHuman ? MOON.light : s.pal.main);
      }
      for (const pu of powerups) {
        if (!pu.active || pu.x !== h.x || pu.y !== h.y) continue;
        if (s.isHuman) {
          if (s.inv.length >= BALANCE.powerups.inventoryMax) { if (simTime - lastNoAmmoToast > 1500) { lastNoAmmoToast = simTime; toast('Power-up inventory is full'); } continue; }
          s.inv.push(pu.type);
          AudioMgr.play(pu.type);
          toast(`Got ${pu.type} · ${BALANCE.abilities[pu.type].name}! Tap the ${pu.type} button to use`, '#ffd23f');
        } else {
          if (s.inv.length) continue;                    // rivals carry at most one
          aiCollectPowerup(s, pu.type);
        }
        pu.active = false;
        sparkle(h.x, h.y, '#fff3c9', 16);
        ring(h.x, h.y, PU.rim, 0.3, 2.4, 420, 0.22);
        floatText(h.x, h.y - 0.8, pu.type, '#ffffff');
        updateHud();
      }
      if (heart.active && heart.x === h.x && heart.y === h.y && heart.color === s.color) {
        heart.active = false;
        s.lives++;
        sparkle(h.x, h.y, s.pal.light, 22);
        ring(h.x, h.y, s.pal.main, 0.3, 3, 520, 0.3);
        floatText(h.x, h.y - 0.9, '+1 ♥', s.pal.light);
        toast(s.isHuman ? 'Extra life! +1 ♥' : `${s.pal.name} got an extra life`, s.pal.main);
        updateHud();
      }
    }

    // ---- power-up abilities ----
    function activateAbility(s, L) {
      const A = BALANCE.abilities;
      const h = s.body[0];
      if (L === 'A') { s.immuneMs = A.A.durationMs; ring(h.x, h.y, GOLD.main, 0.3, 3, 500, 0.3); }
      else if (L === 'B') { placeTrap(s, h.x, h.y); }
      else if (L === 'C') { s.freeFireMs = A.C.durationMs; s.shotCd = 0; }
      else if (L === 'D') { s.speedMs = A.D.durationMs; s.boostAcc = 0; }
      sparkle(h.x, h.y, '#ffffff', 12);
      if (s.isHuman) AudioMgr.play(L);
      if (s.isHuman) toast(`${A[L].name}!${L === 'C' ? ' Tap to fire' : L === 'D' ? ' Hold to go fast' : L === 'B' ? ' Trap set' : ''}`, '#ffd23f');
      else if (L === 'A') toast(`${s.pal.name} is invincible! Stay away`, s.pal.main);
      updateHud();
    }

    // Space / ACTION: controls an active C or D; otherwise uses the next stored power-up; otherwise nothing.
    function actionPress() {
      if (state !== 'playing') return;
      const h = humanSnake();
      if (!h || h.state !== 'alive' || !h.body.length) return;
      if (h.freeFireMs > 0) { fire(h); return; }
      if (h.speedMs > 0 || h.immuneMs > 0) return;      // an ability is running: never burn the next one
      if (activationLock > 0 || !h.inv.length) return;
      activationLock = BALANCE.abilities.activationLockMs;
      activateAbility(h, h.inv.shift());
    }

    function aiCollectPowerup(ai, L) {
      if (L === 'B') { ai.inv.push('B'); ai.bombHoldMs = 2000 + Math.random() * 7000; }    // set down a little later, somewhere clear
      else activateAbility(ai, L);
    }

    // AI trap placement: after a short hold, set it down where no rival is already inside the radius
    // (so it waits as a trap instead of going off in someone's face).
    function aiUseBomb(ai) {
      if (ai.inv[0] !== 'B' || !ai.body.length || ai.bombHoldMs > 0) return;
      const h = ai.body[0];
      const r = BALANCE.abilities.B.radius;
      for (const e of snakes) {
        if (e === ai || e.state !== 'alive' || !e.body.length) continue;
        if (Math.hypot(h.x - e.body[0].x, h.y - e.body[0].y) <= r + 1.5) return;
      }
      ai.inv.shift(); activateAbility(ai, 'B');
    }

    function headInBody(h, body) {
      for (let i = 0; i < body.length; i++) if (body[i].x === h.x && body[i].y === h.y) return true;
      return false;
    }

    function resolveCombat(A, B) {
      const la = A.body.length, lb = B.body.length;
      const hit = A.body[0];
      const ai = A.immuneMs > 0, bi = B.immuneMs > 0;
      if (ai && bi) return;                       // two immune snakes just pass through each other
      burst(hit.x, hit.y, '#ffffff', 14, 6);
      ring(hit.x, hit.y, '#ffffff', 0.2, 2.2, 320, 0.18);
      if (ai || bi) {                             // immunity wins every bump, at no cost
        const W = ai ? A : B, L = ai ? B : A;
        loseLife(L, W, `${W.pal.name} was immune`);
        sparkle(hit.x, hit.y, GOLD.light, 12);
        if (W.isHuman) toast(`Immune smash! ${L.pal.name} loses a life`, GOLD.main);
        else if (L.isHuman) toast(`${W.pal.name} was immune`, W.pal.main);
        return;
      }
      if (la === lb) {
        loseLife(A, B, 'tie collision');
        loseLife(B, A, 'tie collision');
        if (!A.isHuman && !B.isHuman) toast(`${A.pal.name} and ${B.pal.name} collided — both lose a life`);
        else toast(`Equal length (${la}) — both lose a life`, '#fff');
        return;
      }
      const W = la > lb ? A : B, L = la > lb ? B : A;
      const lLen = Math.min(la, lb);
      const wLen = Math.max(la, lb);
      loseLife(L, W, `${W.pal.name} was longer`);
      const lost = shrink(W, lLen);
      W.flashMs = 200;
      if (W.body.length) floatText(W.body[0].x, W.body[0].y - 0.8, `-${lost}`, '#fff');
      if (W.isHuman) toast(`You beat ${L.pal.name} (${wLen} vs ${lLen}) — cost ${lost} length`, W.pal.main);
      else if (L.isHuman) toast(`${W.pal.name} was longer (${wLen} vs ${lLen})`, W.pal.main);
    }

    // A qualifying (own-color) spore: counts toward this phase's goal and the total score.
    // Spore points: own-color spores (+1), rival lives you take (+killPoints), the full moon (+moonPoints).
    function collectScore(n) {
      n = n || 1;
      phaseSpores = Number.isFinite(settings.goal) ? Math.min(settings.goal, phaseSpores + n) : phaseSpores + n;   // holds at the goal until you advance
      totalScore += n;
      if (!goalMet && phaseSpores >= settings.goal) {
        goalMet = true;
        if (autopilot) { advancePhase(); return; }   // test bot moves straight on
        const h = humanSnake();
        if (h && h.body.length) sparkle(h.body[0].x, h.body[0].y, '#ffd23f', 20);
      }
    }

    function checkEnd(dt) {
      if (endTimer >= 0) {
        endTimer -= dt;
        if (endTimer < 0) finishMatch();
        return;
      }
      let alive = 0, last = null;
      for (const s of snakes) if (s.lives > 0) { alive++; last = s; }
      // The player eliminated all three rivals: they stay out, and the phase is complete (ENTER to advance).
      if (alive === 1 && last.isHuman && state === 'playing') {
        if (!rivalsCleared) {
          rivalsCleared = true;
          if (roundNumber < BALANCE.finalPhase) toast('All rivals eliminated! Tap the banner when you\'re ready', last.pal.main);
          if (last.body.length) sparkle(last.body[0].x, last.body[0].y, '#ffd23f', 24);
          if (autopilot && roundNumber < BALANCE.finalPhase) advancePhase();
          if (roundNumber === BALANCE.finalPhase) nextWave();
          updateHud();
        }
        return;
      }
      if (alive <= 1) {
        winner = last;
        endTimer = 1100;
        if (winner) ring(winner.body.length ? winner.body[0].x : CX, winner.body.length ? winner.body[0].y : CY, winner.pal.main, 0.5, 6, 900, 0.3);
        return;
      }
      const h = humanSnake();
      if (h && h.state === 'out' && !humanOutShown && !autopilot) {
        humanOutShown = true;
        startRound = 1;
        gameOverMusic();
        showScreen('out');
      }
    }

    function finishMatch() {
      clearBombs(); // run over
      if (watching) { goToTitle(); return; }     // spectating ended: back to the start of the journey
      state = 'over';
      if (winner) {
        const w = winner;
        for (let i = 0; i < 4; i++) sparkle(w.body.length ? w.body[0].x : CX, w.body.length ? w.body[0].y : CY, w.pal.main, 10);
      }
      startRound = 1;
      if (screen !== 'out') gameOverMusic();      // first time this Game Over is shown
      showScreen('out');                          // same screen; WATCH is now disabled
      updateHud();
    }

    // ------------------------------------------------------------------
    // MOVEMENT
    // ------------------------------------------------------------------
    function queueTurn(d) {
      const h = humanSnake();
      if (!h || (state !== 'playing' && state !== 'countdown')) return;
      const last = h.queue.length ? h.queue[h.queue.length - 1] : h.dir;
      if (d === last) return;                 // 180° turns are allowed (the player can reverse)
      if (h.queue.length < 3) h.queue.push(d);
    }

    function consumeHumanInput(s) {
      while (s.queue.length) {
        const d = s.queue.shift();
        if (d !== s.dir) { s.dir = d; break; }
      }
    }

    function occupiesSelf(s, idx) {
      const x = ix(idx), y = iy(idx);
      // tail cell is vacated this move (unless duplicated by growth)
      for (let i = 0; i < s.body.length - 1; i++) if (s.body[i].x === x && s.body[i].y === y) return true;
      return false;
    }

    function moveSnake(s, dur) {
      s.movedAt = simTime;
      s.moveDur = dur || tickMs;
      const h = s.body[0];
      let d = s.dir;
      let n = stepIdx(h.x, h.y, d);
      if (n < 0) { wallFlash(h.x, h.y, d); loseLife(s, null, 'hit the wall'); return; }

      if (OBSTACLE[n]) {
        // Bounce: slide sideways toward the nearest opening; reverse if boxed in.
        bump(h.x + DX[d] * 0.5, h.y + DY[d] * 0.5);
        let best = -1, bestScore = Infinity;
        for (const nd of [(d + 1) % 4, (d + 3) % 4]) {
          const m = stepIdx(h.x, h.y, nd);
          if (m < 0 || OBSTACLE[m] || occupiesSelf(s, m)) continue;
          let sc = gapDistance(ix(m), iy(m));
          if (s.queue.length && s.queue[0] === nd) sc -= 100; // honor a pending player turn
          if (sc < bestScore) { bestScore = sc; best = nd; }
        }
        s.queue.length = 0;
        if (best < 0) { reverseSnake(s); return; }
        d = best;
        s.dir = d;
        n = stepIdx(h.x, h.y, d);
      }

      // Reversing: the head walks back along its own body and the body folds behind it
      // (a zero-width hairpin) until it has straightened out. No segments are added, lost or moved
      // out of order, and self-collision is ignored while folded.
      if (s.body.length > 1 && s.body[1].x === ix(n) && s.body[1].y === iy(n)) s.foldTicks = s.body.length;

      // record previous positions for interpolation
      syncFrom(s);
      const t = s.body.pop();
      if (!t) return;
      t.x = ix(n);
      t.y = iy(n);
      s.body.unshift(t);
      s.lastDir = d;
      if (s.foldTicks > 0) { s.foldTicks--; return; }

      for (let i = 1; i < s.body.length; i++) {
        if (s.body[i].x === t.x && s.body[i].y === t.y) {
          // ignore stacked growth duplicates at the very tail
          if (i === s.body.length - 1 && s.body.length > 1 && s.body[i - 1].x === t.x && s.body[i - 1].y === t.y) continue;
          loseLife(s, null, 'ran into yourself');
          return;
        }
      }
    }

    function reverseSnake(s) {
      if (s.body.length <= 1) { s.dir = OPP[s.dir]; return; }
      s.body.reverse();
      const a = s.body[0], b = s.body[1];
      let dx = a.x - b.x, dy = a.y - b.y;
      if (dx > 1) dx = -1; else if (dx < -1) dx = 1;
      if (dy > 1) dy = -1; else if (dy < -1) dy = 1;
      let nd = OPP[s.dir];
      for (let k = 0; k < 4; k++) if (DX[k] === dx && DY[k] === dy) nd = k;
      s.dir = nd;
      s.lastDir = nd;
      s.foldTicks = 0;
      syncFrom(s);
    }

    function gapDistance(x, y) {
      let best = Infinity;
      for (const g of (settings.castle ? CASTLE_GAPS : GAP_POINTS)) best = Math.min(best, wrapDist(x, y, g[0], g[1]));
      return best;
    }

    function rebuildOcc() {
      occOwner.fill(-1);
      for (const s of snakes) {
        if (s.state !== 'alive') continue;
        for (let i = s.body.length - 1; i >= 0; i--) {
          const b = s.body[i];
          occOwner[b.y * COLS + b.x] = s.idx;
        }
      }
    }

    // ------------------------------------------------------------------
    // SHOOTING
    // ------------------------------------------------------------------
    function fire(s) {
      if (!s || s.state !== 'alive' || !s.body.length) return false;
      if (!(s.freeFireMs > 0)) return false;              // shooting needs an active C (Free Fire)
      const costs = BALANCE.abilities.C.costsSegment;
      if (costs && s.body.length < 2) {
        if (s.isHuman && simTime - lastNoAmmoToast > 1500) { lastNoAmmoToast = simTime; toast('Too short to fire — eat your spores'); }
        return false;
      }
      if (s.shotCd > 0) return false;
      const h = s.body[0];
      const n = stepIdx(h.x, h.y, s.dir);
      if (n < 0 || OBSTACLE[n]) return false;
      let sh = null;
      for (const c of shots) if (!c.active) { sh = c; break; }
      if (!sh) return false;
      if (costs) { const tail = s.body.pop(); puff(tail.x, tail.y, s.pal.main, 4); }
      sh.active = true;
      sh.x = h.x; sh.y = h.y;
      sh.px = h.x; sh.py = h.y;
      sh.dir = s.dir;
      sh.sub = 0.3;
      sh.cells = 0;
      sh.owner = s;
      sh.age = 0;
      s.shotCd = BALANCE.abilities.C.cooldownMs;
      burst(h.x + DX[s.dir] * 0.6, h.y + DY[s.dir] * 0.6, s.pal.light, 5, 3);
      if (s.isHuman) AudioMgr.play('C');   // pew — one per projectile actually fired
      updateHud();
      return true;
    }

    function updateShots(dt) {
      const move = SHOT_SPEED * dt / 1000;
      for (const sh of shots) {
        if (!sh.active) continue;
        sh.age += dt;
        sh.sub += move;
        while (sh.active && sh.sub >= 1) {
          sh.sub -= 1;
          const n = stepIdx(sh.x, sh.y, sh.dir);
          if (n < 0 || OBSTACLE[n]) {
            explodeShot(sh, sh.x + DX[sh.dir] * 0.5, sh.y + DY[sh.dir] * 0.5, false);
            break;
          }
          sh.px = sh.x; sh.py = sh.y;
          sh.x = ix(n); sh.y = iy(n);
          sh.cells++;
          if (shotHitTest(sh)) break;
          if (sh.cells >= SHOT_RANGE) {
            sh.active = false;
            puff(sh.x, sh.y, sh.owner.pal.light, 6);
          }
        }
      }
      // shots cancel each other
      for (let i = 0; i < shots.length; i++) {
        const a = shots[i];
        if (!a.active) continue;
        for (let j = i + 1; j < shots.length; j++) {
          const b = shots[j];
          if (!b.active || a.owner === b.owner) continue;
          const same = a.x === b.x && a.y === b.y;
          const crossed = a.x === b.px && a.y === b.py && b.x === a.px && b.y === a.py;
          if (same || crossed) {
            explodeShot(a, (a.x + b.x) / 2, (a.y + b.y) / 2, false);
            b.active = false;
            break;
          }
        }
      }
    }

    function shotHitTest(sh) {
      const owner = occOwner[sh.y * COLS + sh.x];
      if (owner < 0) return false;
      const t = snakes[owner];
      if (t === sh.owner || t.state !== 'alive' || t.invMs > 0) return false;
      if (!headInBody({ x: sh.x, y: sh.y }, t.body)) return false;
      if (t.immuneMs > 0) { explodeShot(sh, sh.x, sh.y, false); sparkle(sh.x, sh.y, GOLD.light, 6); return true; } // bounces off
      explodeShot(sh, sh.x, sh.y, true);
      t.flashMs = 220;
      // Find the exact segment that was struck
      let k = 0;
      for (let i = 0; i < t.body.length; i++) if (t.body[i].x === sh.x && t.body[i].y === sh.y) { k = i; break; }
      if (k === 0) {
        // head shot: costs a life
        loseLife(t, sh.owner, 'shot in the head');
        if (t.isHuman) { toast(`Head shot from ${sh.owner.pal.name}!`, sh.owner.pal.main); shakeMs = 300; }
        else if (sh.owner.isHuman) toast(`Head shot on ${t.pal.name}!`, sh.owner.pal.main);
      } else {
        // body shot: sever at the struck segment; that segment and everything toward the tail is destroyed (no spores)
        const lost = severAt(t, k);
        floatText(t.body[0].x, t.body[0].y - 0.8, `-${lost}`, '#ffb4a2');
        if (t.isHuman) { toast(`${sh.owner.pal.name} severed you! -${lost}`, sh.owner.pal.main); shakeMs = 260; }
        else if (sh.owner.isHuman) toast(`Severed ${t.pal.name}! -${lost}`, sh.owner.pal.main);
      }
      rebuildOcc();
      updateHud();
      return true;
    }

    function explodeShot(sh, x, y, big) {
      sh.active = false;
      const c = sh.owner ? sh.owner.pal.main : '#fff';
      burst(x, y, c, big ? 22 : 8, big ? 8 : 4);
      burst(x, y, '#fff6d6', big ? 10 : 3, big ? 5 : 3);
      ring(x, y, c, 0.2, big ? 2.8 : 1.2, big ? 380 : 220, big ? 0.28 : 0.14);
    }

    function buildShotDanger() {
      shotDanger.fill(0);
      const look = Math.ceil(SHOT_SPEED * tickMs * 2.2 / 1000) + 1;
      for (const sh of shots) {
        if (!sh.active) continue;
        const bit = 1 << sh.owner.idx;
        let x = sh.x, y = sh.y;
        shotDanger[y * COLS + x] |= bit;
        for (let k = 0; k < look; k++) {
          const n = stepIdx(x, y, sh.dir);
          if (n < 0 || OBSTACLE[n]) break;
          shotDanger[n] |= bit;
          x = ix(n); y = iy(n);
        }
      }
    }

    // ------------------------------------------------------------------
    // BOREDOM BOMBS (reusable hazard: spawn -> countdown -> detonate)
    // ------------------------------------------------------------------
    function clearBombs() {
      for (const b of bombs) { b.active = false; b.trap = false; }
    }
    function clearBoredomBombs() {
      for (const b of bombs) if (!b.owner) b.active = false;
    }

    // B: a persistent trap in the owner's color, armed until a rival of another color puts its head inside.
    function placeTrap(owner, x, y) {
      let slot = bombs.find((b) => !b.active);
      if (!slot) { slot = newBombSlot(); bombs.push(slot); }   // no fixed limit on traps
      slot.active = true; slot.trap = true;
      slot.x = x; slot.y = y; slot.r = BALANCE.abilities.B.radius;
      slot.owner = owner; slot.color = owner.color;
      slot.timer = Infinity; slot.total = Infinity; slot.blastMs = 0;
      slot.aware = 0; slot.awareMs = 0;
      ring(x, y, owner.pal.main, 0.3, slot.r, 420, 0.3);
      return slot;
    }
    function trapTriggeredBy(b) {
      for (const s of snakes) {
        if (s.state !== 'alive' || !s.body.length || s.color === b.color) continue;
        if (s.immuneMs > 0 || s.invMs > 0) continue;     // invincible rivals pass without setting it off
        if (insideBomb(b, s.body[0].x, s.body[0].y)) return s;
      }
      return null;
    }
    // Each AI rolls now and then whether it "sees" each trap (better rivals see more), so traps stay useful.
    function rollTrapAwareness(b) {
      b.aware = 0;
      const sense = Math.min(0.97, 0.45 + 0.5 * difficulty().dodge);
      for (const s of snakes) if (!s.isHuman && Math.random() < sense) b.aware |= 1 << s.idx;
    }

    function activeBombCount() {
      let n = 0;
      for (const b of bombs) if (b.active && b.timer > 0 && !b.owner) n++;   // player bombs don't count toward Boredom
      return n;
    }

    function updateBombs(dt) {
      const cfg = settings.bombs;
      for (const b of bombs) {
        if (!b.active) continue;
        if (b.trap) {
          b.awareMs -= dt;
          if (b.awareMs <= 0) { b.awareMs = BALANCE.abilities.B.awareRollMs; rollTrapAwareness(b); }
          if (trapTriggeredBy(b)) detonateBomb(b);
          continue;
        }
        if (b.timer > 0) {
          b.timer -= dt;
          if (b.timer <= 0) detonateBomb(b);
        } else {
          b.blastMs -= dt;
          if (b.blastMs <= 0) b.active = false;
        }
      }
      if (!cfg.enabled) return;
      bombTimer -= dt;
      if (bombTimer <= 0) {
        if (activeBombCount() < cfg.maxActive && spawnBomb()) bombTimer = cfg.intervalMs;
        else bombTimer = 600; // no fair spot right now — try again shortly
      }
    }

    // Returns true when a bomb was placed. Placement keeps the circle inside the arena,
    // away from respawn corners and never overlapping another active bomb.
    function spawnBomb(fx, fy, fr, ftimer, owner) {
      const cfg = settings.bombs;
      let slot = null;
      for (const b of bombs) if (!b.active) { slot = b; break; }
      if (!slot) return false;
      const r = fr || Math.min(BOMB_MAX_RADIUS, cfg.radius * (1 - Math.random() * BALANCE.bomb.radiusJitter));
      for (let tries = 0; tries < 50; tries++) {
        const x = fx !== undefined ? fx : r - 0.5 + Math.random() * (COLS - 2 * r);
        const y = fy !== undefined ? fy : r - 0.5 + Math.random() * (ROWS - 2 * r);
        let ok = fx !== undefined;
        if (!ok) {
          ok = true;
          for (const c of COLORS) {
            const sp = SPAWNS[c];
            if (Math.hypot(x - sp.x, y - sp.y) < r + 2) { ok = false; break; }
          }
          for (const o of bombs) {
            if (ok && o.active && o !== slot && Math.hypot(x - o.x, y - o.y) < r + o.r + 1) ok = false;
          }
        }
        if (!ok) continue;
        slot.active = true;
        slot.x = x; slot.y = y; slot.r = r;
        slot.total = ftimer || cfg.countdownMs;
        slot.timer = slot.total;
        slot.blastMs = 0;
        slot.owner = owner || null;
        return true;
      }
      return false;
    }

    // A random free cell: not in the ring, a bomb, a body, a spore/item, the moon, or right next to a head.
    function randomItemCell() {
      for (let tries = 0; tries < 80; tries++) {
        const x = (Math.random() * COLS) | 0;
        const y = 1 + ((Math.random() * (ROWS - 2)) | 0);
        const i = y * COLS + x;
        if (OBSTACLE[i] || structureBlocks(i) || i === CENTER_IDX || occOwner[i] >= 0) continue;
        let bad = false;
        for (const b of bombs) if (b.active && Math.hypot(x - b.x, y - b.y) <= b.r + 1.5) { bad = true; break; }
        for (const sp of spores) if (!bad && sp.active && sp.x === x && sp.y === y) bad = true;
        for (const pu of powerups) if (!bad && pu.active && pu.x === x && pu.y === y) bad = true;
        if (!bad && heart.active && heart.x === x && heart.y === y) bad = true;
        for (const s of snakes) if (!bad && s.state === 'alive' && s.body.length && wrapDist(x, y, s.body[0].x, s.body[0].y) < 4) bad = true;
        if (!bad) return i;
      }
      return -1;
    }

    function pickPowerupType() {
      const w = BALANCE.powerups.weights;
      let total = 0;
      for (const k in w) total += w[k];
      let r = Math.random() * total;
      for (const k in w) { r -= w[k]; if (r < 0) return k; }
      return 'A';
    }

    function spawnPowerup(type, fx, fy) {
      const pu = powerups.find((p) => !p.active);
      if (!pu) return false;
      const i = fx !== undefined ? fy * COLS + fx : randomItemCell();
      if (i < 0) return false;
      pu.active = true; pu.x = ix(i); pu.y = iy(i); pu.age = 0; pu.type = type || pickPowerupType();
      ring(pu.x, pu.y, PU.rim, 0.2, 2, 500, 0.2);
      return true;
    }

    function spawnHeart(color, fx, fy) {
      const i = fx !== undefined ? fy * COLS + fx : randomItemCell();
      if (i < 0) return false;
      const live = snakes.filter((s) => s.lives > 0);
      heart.active = true; heart.x = ix(i); heart.y = iy(i); heart.age = 0;
      heart.color = color || (live.length ? live[(Math.random() * live.length) | 0].color : 'red');
      ring(heart.x, heart.y, PAL[heart.color].main, 0.2, 2, 500, 0.2);
      return true;
    }

    function insideBomb(b, x, y) {
      return Math.hypot(x - b.x, y - b.y) <= b.r;
    }

    function detonateBomb(b) {
      b.trap = false;
      b.timer = 0;
      b.blastMs = BALANCE.bomb.detonationMs;
      const own = b.owner;
      ring(b.x, b.y, own ? own.pal.light : '#ffd9a0', b.r * 0.3, b.r * 1.15, 520, 0.35);
      ring(b.x, b.y, '#ffffff', 0.2, b.r * 0.8, 360, 0.25);
      const count = Math.round(10 + b.r * 6);
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * b.r * 0.8;
        spawnParticle(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, Math.cos(a) * 3, Math.sin(a) * 3, 400 + Math.random() * 300, own ? (i % 3 ? own.pal.main : '#ffffff') : (i % 3 ? '#9aa3b5' : '#ffb36b'), 0.14 + Math.random() * 0.12);
      }
      const h = humanSnake();
      if (h && h.state === 'alive' && h.body.length && Math.hypot(h.body[0].x - b.x, h.body[0].y - b.y) < b.r + 4) shakeMs = 380;
      for (const s of snakes) {
        if (s.state !== 'alive' || !s.body.length) continue;
        if (s.immuneMs > 0 || s.invMs > 0) continue;   // temporary immunity / spawn shield protects completely
        if (own && s === own) continue;                 // your own bomb never hurts you
        if (insideBomb(b, s.body[0].x, s.body[0].y)) {
          loseLife(s, own, own ? `${own.pal.name}'s bomb` : 'caught in Boredom');
          if (!s.isHuman) toast(own ? `${own.isHuman ? 'Your' : own.pal.name + "'s"} bomb got ${s.pal.name}!` : `${s.pal.name} was caught in Boredom`, own ? own.pal.main : s.pal.main);
          continue;
        }
        // Head escaped: any part of the body still inside is blown off (from the first segment inside to the tail).
        for (let i = 1; i < s.body.length; i++) {
          if (!insideBomb(b, s.body[i].x, s.body[i].y)) continue;
          const lost = s.body.length - i;
          for (let k = i; k < s.body.length; k++) burst(s.body[k].x, s.body[k].y, s.pal.main, 3, 3);
          s.body.length = i;
          s.from.length = Math.min(s.from.length, i);
          floatText(s.body[0].x, s.body[0].y - 0.8, `-${lost}`, '#c9d0e0');
          if (s.isHuman) toast(`${own ? own.pal.name + "'s bomb" : 'Boredom'} blew off ${lost} segment${lost === 1 ? '' : 's'}`, '#c9d0e0');
          break;
        }
      }
      rebuildOcc();
      updateHud();
    }

    // Penalty for an AI stepping onto (x,y): 0 when safe, larger the deeper and the closer to detonation.
    function bombHarmlessFor(s, b) {
      if (b.trap) return b.color === s.color || Math.max(s.immuneMs, s.invMs) > 1500 || !(b.aware & (1 << s.idx));
      return b.owner === s || Math.max(s.immuneMs, s.invMs) > b.timer + 300;
    }

    function bombPenalty(x, y, ai) {
      let pen = 0;
      for (const b of bombs) {
        if (!b.active || b.timer <= 0 || (ai && bombHarmlessFor(ai, b))) continue;
        const d = Math.hypot(x - b.x, y - b.y);
        if (d > b.r + 0.6) continue;
        if (b.trap) { pen += 4000 * (0.5 + b.r + 0.6 - d); continue; }
        const depth = b.r + 0.6 - d;                    // cells from the edge
        const urgency = 1 - b.timer / b.total;           // 0 at spawn, 1 at detonation
        const tooLate = b.timer < (depth + 1.5) * tickMs;
        pen += (250 + 2500 * urgency) * (0.5 + depth) + (tooLate ? 20000 : 0);
      }
      return pen;
    }

    // ------------------------------------------------------------------
    // SPORES
    // ------------------------------------------------------------------
    function spawnSpore() {
      let slot = null, active = 0;
      const counts = [0, 0, 0, 0];
      for (const sp of spores) {
        if (sp.active) { counts[COLORS.indexOf(sp.color)]++; active++; }
        else if (!slot) slot = sp;
      }
      if (!slot || active >= BALANCE.spores.max) return false;
      // balanced: pick randomly among the least-represented colors
      const min = Math.min(counts[0], counts[1], counts[2], counts[3]);
      const pool = [];
      for (let i = 0; i < 4; i++) if (counts[i] === min) pool.push(i);
      const color = COLORS[pool[(Math.random() * pool.length) | 0]];
      for (let tries = 0; tries < 80; tries++) {
        const x = (Math.random() * COLS) | 0;
        const y = 1 + ((Math.random() * (ROWS - 2)) | 0);
        const i = y * COLS + x;
        if (OBSTACLE[i] || i === CENTER_IDX || occOwner[i] >= 0) continue;
        let bad = false;
        for (const sp of spores) if (sp.active && sp.x === x && sp.y === y) { bad = true; break; }
        if (bad) continue;
        for (const s of snakes) {
          if (s.state === 'alive' && s.body.length && wrapDist(x, y, s.body[0].x, s.body[0].y) < 3) { bad = true; break; }
          if (wrapDist(x, y, s.spawn.x, s.spawn.y) < 2) { bad = true; break; }
        }
        if (bad) continue;
        slot.active = true;
        slot.x = x; slot.y = y;
        slot.color = color;
        slot.age = 0;
        slot.phase = Math.random() * 6.28;
        return true;
      }
      return false;
    }

    // ------------------------------------------------------------------
    // AI
    // ------------------------------------------------------------------
    function aiThink(ai) {
      const diff = difficulty();
      const h = ai.body[0];
      const len = ai.body.length;
      const hIdx = h.y * COLS + h.x;

      // blocked map: obstacles + bodies (tails that will move are still treated as solid: safer)
      for (let i = 0; i < N; i++) blocked[i] = OBSTACLE[i] || (occOwner[i] >= 0 ? 1 : 0);
      // Boredom zones are treated as walls for path planning (unless we're already inside one — then we need a way out)
      for (const b of bombs) {
        if (!b.active || b.timer <= 0 || insideBomb(b, h.x, h.y) || bombHarmlessFor(ai, b)) continue;
        const x0 = Math.max(0, Math.floor(b.x - b.r)), x1 = Math.min(COLS - 1, Math.ceil(b.x + b.r));
        const y0 = Math.max(0, Math.floor(b.y - b.r)), y1 = Math.min(ROWS - 1, Math.ceil(b.y + b.r));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (insideBomb(b, x, y)) blocked[y * COLS + x] = 1;
      }
      // invincible snakes can be passed through by everyone, and the AI can pass others while invincible
      if (ai.invMs > 0) {
        for (const s of snakes) if (s !== ai && s.state === 'alive') for (const b of s.body) blocked[b.y * COLS + b.x] = OBSTACLE[b.y * COLS + b.x];
      }

      // BFS from head for path distances + first step
      bfsId++;
      let qh = 0, qt = 0;
      bfsStamp[hIdx] = bfsId;
      for (let d = 0; d < 4; d++) {
        if (d === OPP[ai.dir]) continue;
        const n = stepIdx(h.x, h.y, d);
        if (n < 0 || blocked[n] || bfsStamp[n] === bfsId) continue;
        bfsStamp[n] = bfsId; bfsDist[n] = 1; bfsFirst[n] = d; queue[qt++] = n;
      }
      while (qh < qt) {
        const c = queue[qh++];
        const cx = ix(c), cy = iy(c);
        for (let d = 0; d < 4; d++) {
          const n = stepIdx(cx, cy, d);
          if (n < 0 || blocked[n] || bfsStamp[n] === bfsId) continue;
          bfsStamp[n] = bfsId; bfsDist[n] = bfsDist[c] + 1; bfsFirst[n] = bfsFirst[c]; queue[qt++] = n;
        }
      }
      const reach = (i) => bfsStamp[i] === bfsId;

      // Choose a goal
      let goal = -1, goalU = -Infinity, hunting = false;
      for (const sp of spores) {
        if (!sp.active || sp.color !== ai.color) continue;
        const i = sp.y * COLS + sp.x;
        if (!reach(i)) continue;
        const remaining = BALANCE.spores.lifeMs - sp.age;
        if (remaining < bfsDist[i] * tickMs) continue; // will expire before we get there
        const u = 100 - bfsDist[i] * 3;
        if (u > goalU) { goalU = u; goal = i; }
      }
      for (const pu of powerups) {
        if (!pu.active || ai.inv.length) continue;
        const gi = pu.y * COLS + pu.x;
        // early on rivals only grab one when it's right in front of them; later they race for them
        if (reach(gi) && bfsDist[gi] <= diff.goldenRange && bfsDist[gi] * tickMs < BALANCE.powerups.lifetimeMs - pu.age) {
          const u = 140 - bfsDist[gi] * 2.5;
          if (u > goalU) { goalU = u; goal = gi; }
        }
      }
      if (heart.active && heart.color === ai.color) {
        const hi = heart.y * COLS + heart.x;
        if (reach(hi) && bfsDist[hi] * tickMs < BALANCE.hearts.lifetimeMs - heart.age) {
          const u = 150 - bfsDist[hi] * 2;
          if (u > goalU) { goalU = u; goal = hi; }
        }
      }
      if (powerAvailable && reach(CENTER_IDX)) {
        const u = 125 - bfsDist[CENTER_IDX] * 2.4;
        if (u > goalU) { goalU = u; goal = CENTER_IDX; }
      }
      // Aggression ramps up the longer a match lasts, so stalemates resolve.
      const ramp = Math.min(BALANCE.aiRampMax, Math.floor(phaseTime / BALANCE.aiRampEveryMs));
      const immune = ai.immuneMs > 0;
      const huntAdv = Math.max(1, diff.huntAdv - ramp);
      const huntMin = Math.max(4, diff.huntMin - ramp);
      let huntTarget = null;
      if (len >= huntMin || immune) {
        for (const e of snakes) {
          if (e === ai || e.state !== 'alive' || !e.body.length || e.invMs > 0 || e.immuneMs > 0) continue;
          if (!immune && len < e.body.length + huntAdv) continue;
          // Ramming any part of a shorter rival takes a life: aim for the closest reachable cell next to its body.
          let bestCell = -1, bestD = 1e9;
          for (let k = 0; k < e.body.length; k++) {
            const b = e.body[k];
            for (let d = 0; d < 4; d++) {
              const n = stepIdx(b.x, b.y, d);
              if (n < 0 || !reach(n)) continue;
              if (bfsDist[n] < bestD) { bestD = bfsDist[n]; bestCell = n; }
            }
          }
          if (bestCell < 0) continue;
          // the fight costs us their length; prefer short, close victims
          let u = 150 - bestD * 3 - e.body.length * 1.5 + ramp * 8;
          if (e.isHuman) u -= diff.humanHuntPenalty;
          if (u > goalU) { goalU = u; goal = bestCell; hunting = true; huntTarget = e; }
        }
      }
      const desired = goal >= 0 ? bfsFirst[goal] : -1;

      // Score each legal direction
      const dodging = Math.random() < diff.dodge;
      const myBit = 1 << ai.idx;
      let best = -1, bestS = -Infinity, second = -1, secondS = -Infinity;
      for (let d = 0; d < 4; d++) {
        if (d === OPP[ai.dir]) continue;
        const n = stepIdx(h.x, h.y, d);
        let sc = 0;
        if (n < 0) sc = -100000;
        else if (OBSTACLE[n]) sc = -20000;
        else {
          const o = occOwner[n];
          if (o === ai.idx) {
            const tail = ai.body[len - 1];
            const isTail = tail.y * COLS + tail.x === n && !(len > 1 && ai.body[len - 2].x === tail.x && ai.body[len - 2].y === tail.y);
            if (!isTail) sc = -100000;
          } else if (o >= 0) {
            const e = snakes[o];
            if (e.invMs > 0 || ai.invMs > 0) sc -= 60;
            else if (immune && e.immuneMs <= 0) sc += (!e.isHuman || e === huntTarget) ? 900 : -100;
            else if (e.immuneMs > 0) sc -= 50000;
            else if (len > e.body.length) sc += (hunting && e === huntTarget) || len >= e.body.length + huntAdv ? 900 : -150;
            else sc -= 50000;
          }
          if (sc > -10000) {
            if (d === desired) sc += 400;
            const cap = Math.min(160, len * 2 + 14);
            const area = floodArea(n, cap);
            if (area < len + 3) sc -= 6000 - area * 20; else sc += Math.min(area, cap) * 1.5;
            if (dodging && (shotDanger[n] & ~myBit)) sc -= 3000;
            sc -= bombPenalty(ix(n), iy(n), ai);
            for (const e of snakes) {
              if (immune || e === ai || e.state !== 'alive' || !e.body.length || e.invMs > 0) continue;
              if (e.body.length < len && e.immuneMs <= 0) continue;
              const eh = e.body[0];
              const dist = wrapDist(ix(n), iy(n), eh.x, eh.y);
              if (dist <= 1) sc -= 900;
              else if (dist <= 3 && len < e.body.length - 2) sc -= 120;
            }
            for (const sp of spores) {
              if (!sp.active || sp.y * COLS + sp.x !== n) continue;
              sc += sp.color === ai.color ? 220 : (len > 1 ? -700 : -60);
            }
            for (let k = 0; k < ai.recent.length; k++) if (ai.recent[k] === n) { sc -= 35; break; }
            if (d === ai.dir) sc += 6;
            const ny = iy(n);
            if ((ny === 0 || ny === ROWS - 1) && !isGateColumn(ix(n))) sc -= 25;
          }
        }
        sc += Math.random() * diff.noise;
        if (sc > bestS) { second = best; secondS = bestS; best = d; bestS = sc; }
        else if (sc > secondS) { second = d; secondS = sc; }
      }
      if (second >= 0 && secondS > -1000 && Math.random() < diff.mistake) best = second;
      if (best >= 0) ai.dir = best;

      aiMaybeShoot(ai, diff);
      aiUseBomb(ai);
    }

    function floodArea(start, cap) {
      fillId++;
      let qh = 0, qt = 0;
      queue[qt++] = start;
      fillStamp[start] = fillId;
      while (qh < qt && qt < cap) {
        const c = queue[qh++];
        const cx = ix(c), cy = iy(c);
        for (let d = 0; d < 4; d++) {
          const n = stepIdx(cx, cy, d);
          if (n < 0 || blocked[n] || fillStamp[n] === fillId) continue;
          fillStamp[n] = fillId;
          queue[qt++] = n;
        }
      }
      return qt;
    }

    function aiMaybeShoot(ai, diff) {
      if (!(ai.freeFireMs > 0) || ai.shotCd > 0) return;
      if (BALANCE.abilities.C.costsSegment && ai.body.length < Math.min(diff.shootMinLen, 3)) return;
      const h = ai.body[0];
      let x = h.x, y = h.y;
      for (let k = 0; k < diff.shootRange; k++) {
        const n = stepIdx(x, y, ai.dir);
        if (n < 0 || OBSTACLE[n]) return;
        x = ix(n); y = iy(n);
        const o = occOwner[n];
        if (o < 0 || o === ai.idx) continue;
        const t = snakes[o];
        if (t.state !== 'alive' || t.invMs > 0 || t.immuneMs > 0) return;
        let chance = diff.shootChance;
        if (t.isHuman) chance *= diff.humanShotFactor;
        if (Math.random() < chance) fire(ai);
        return;
      }
    }

    // ------------------------------------------------------------------
    // EFFECTS (pooled)
    // ------------------------------------------------------------------
    function spawnParticle(x, y, vx, vy, life, color, size) {
      const p = particles[particleCursor];
      particleCursor = (particleCursor + 1) % particles.length;
      p.active = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = life; p.max = life; p.color = color; p.size = size;
    }
    function burst(x, y, color, count, speed) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = speed * (0.4 + Math.random() * 0.8);
        spawnParticle(x, y, Math.cos(a) * v, Math.sin(a) * v, 300 + Math.random() * 350, color, 0.1 + Math.random() * 0.14);
      }
    }
    function sparkle(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = 1.5 + Math.random() * 2.5;
        spawnParticle(x, y, Math.cos(a) * v, Math.sin(a) * v - 1.5, 450 + Math.random() * 300, color, 0.08 + Math.random() * 0.1);
      }
    }
    function puff(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        spawnParticle(x, y, Math.cos(a) * 1.2, Math.sin(a) * 1.2 - 0.6, 380 + Math.random() * 200, color, 0.12 + Math.random() * 0.1);
      }
    }
    function bump(x, y) {
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2;
        spawnParticle(x, y, Math.cos(a) * 2.2, Math.sin(a) * 2.2, 240, '#d7b98a', 0.09);
      }
    }
    function wallFlash(x, y, d) { burst(x + DX[d] * 0.5, y + DY[d] * 0.5, '#ff7a5c', 10, 5); }
    function ring(x, y, color, r0, r1, life, w) {
      for (const r of rings) {
        if (r.active) continue;
        r.active = true; r.x = x; r.y = y; r.r0 = r0; r.r1 = r1; r.life = life; r.max = life; r.color = color; r.w = w;
        return;
      }
    }
    function floatText(x, y, text, color) {
      for (const f of floats) {
        if (f.active) continue;
        f.active = true; f.x = x; f.y = y; f.text = text; f.color = color; f.life = 800; f.max = 800;
        return;
      }
    }
    function updateEffects(dt) {
      const s = dt / 1000;
      for (const p of particles) {
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) { p.active = false; continue; }
        p.x += p.vx * s; p.y += p.vy * s;
        p.vx *= 0.92; p.vy *= 0.92;
      }
      for (const r of rings) { if (r.active) { r.life -= dt; if (r.life <= 0) r.active = false; } }
      for (const f of floats) { if (f.active) { f.life -= dt; f.y -= s * 1.2; if (f.life <= 0) f.active = false; } }
    }

    // ------------------------------------------------------------------
    // RENDERING
    // ------------------------------------------------------------------
    function buildSprites() {
      const px = Math.max(8, Math.round(cs * dpr));
      const out = { seg: {}, head: {}, spore: {}, power: null, glow: null, gold: null };
      const looks = [[0, -1], [1, 0.2], [0, 1], [-1, 0.2]];
      for (const c of COLORS) {
        out.seg[c] = [segmentSprite(px, PAL[c], false), segmentSprite(px, PAL[c], true)];
        out.head[c] = imgReady('char-' + c)
          ? [0, 1, 2, 3].map(() => svgSprite(IMAGES.img['char-' + c], px * BALANCE.headScale * 1.25))   // supplied artwork, upright
          : looks.map(([lx, ly]) => solidSprite(px * BALANCE.headScale, PAL[c].main, lx, ly, true));
        out.spore[c] = sporeSprite(px, PAL[c]);
      }
      out.power = moonSprite(px * 1.5);
      out.moonGlow = glowSprite(px * 4, 'rgba(225,232,255,0.5)');
      out.pu = {};
      for (const L of ['A', 'B', 'C', 'D']) out.pu[L] = imgReady('pu-' + L) ? svgSprite(IMAGES.img['pu-' + L], px * 1.75 * 1.25) : powerupSprite(px * 1.75, L);
      out.goldenKey = keySprite(px * 2.3);
      out.castleTile = castleTileSprite(px);
      out.tower = castleTowerSprite(px * 1.7);
      out.heart = {};
      for (const c of COLORS) out.heart[c] = heartSprite(px * 1.3, PAL[c].main);
      out.glow = glowSprite(px * 4, 'rgba(255,214,90,0.6)');
      out.tile = tileSprite(px);
      out.shield = glowSprite(px * 3, 'rgba(255,255,255,0.35)');
      return out;
    }

    function seeded(seed) {
      let s = seed >>> 0;
      return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    }

    function buildBoardBackground() {
      const W = Math.round(COLS * cs * dpr), H = Math.round(ROWS * cs * dpr);
      const c = makeCanvas(W, H);
      const g = c.getContext('2d');
      const u = cs * dpr;
      // dirt floor: dark earthy base, lighter toward the middle
      const grad = g.createRadialGradient(W / 2, H / 2, u * 2, W / 2, H / 2, W * 0.65);
      grad.addColorStop(0, '#4a3627');
      grad.addColorStop(1, '#2c1e15');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
      const rnd = seeded(7);
      // soft, irregular soil patches (lighter clay / darker damp earth)
      for (let i = 0; i < 90; i++) {
        const light = rnd() < 0.5;
        g.fillStyle = light ? `rgba(150,110,70,${0.05 + rnd() * 0.05})` : `rgba(20,12,6,${0.08 + rnd() * 0.08})`;
        g.beginPath();
        g.ellipse(rnd() * W, rnd() * H, u * (0.8 + rnd() * 2.6), u * (0.5 + rnd() * 1.6), rnd() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
      // grain: tiny speckles
      const grains = COLS * ROWS * 1.4;
      for (let i = 0; i < grains; i++) {
        const light = rnd() < 0.55;
        g.fillStyle = light ? `rgba(215,180,135,${0.10 + rnd() * 0.16})` : `rgba(15,8,4,${0.18 + rnd() * 0.2})`;
        const sz = u * (0.03 + rnd() * 0.06);
        g.fillRect(rnd() * W, rnd() * H, sz, sz);
      }
      // occasional pebbles
      for (let i = 0; i < 26; i++) {
        const x = rnd() * W, y = rnd() * H, rx = u * (0.1 + rnd() * 0.14);
        g.fillStyle = 'rgba(120,104,88,0.55)';
        g.beginPath(); g.ellipse(x, y, rx, rx * 0.75, rnd() * Math.PI, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(230,215,190,0.25)';
        g.beginPath(); g.arc(x - rx * 0.3, y - rx * 0.3, rx * 0.35, 0, Math.PI * 2); g.fill();
      }
      // grid (very faint, keeps the snake movement readable)
      g.strokeStyle = 'rgba(0,0,0,0.09)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = 1; x < COLS; x++) { g.moveTo(Math.round(x * u) + 0.5, 0); g.lineTo(Math.round(x * u) + 0.5, H); }
      for (let y = 1; y < ROWS; y++) { g.moveTo(0, Math.round(y * u) + 0.5); g.lineTo(W, Math.round(y * u) + 0.5); }
      g.stroke();

      // central pedestal
      g.fillStyle = 'rgba(255,210,90,0.05)';
      g.beginPath();
      g.arc((CX + 0.5) * u, (CY + 0.5) * u, u * 4.2, 0, Math.PI * 2);
      g.fill();

      // top/bottom walls (danger) and gates (wrap)
      const wallH = Math.max(3, u * 0.16);
      for (const top of [true, false]) {
        const y = top ? 0 : H - wallH;
        g.fillStyle = '#d9584a';
        g.fillRect(0, y, W, wallH);
        const gx = (CX - GATE_HALF) * u, gw = (GATE_HALF * 2 + 1) * u;
        g.clearRect(gx, y, gw, wallH);
        g.fillStyle = grad;
        g.fillRect(gx, y, gw, wallH);
        const pg = g.createLinearGradient(0, top ? 0 : H, 0, top ? u * 1.3 : H - u * 1.3);
        pg.addColorStop(0, 'rgba(176,124,255,0.75)');
        pg.addColorStop(1, 'rgba(176,124,255,0)');
        g.fillStyle = pg;
        g.fillRect(gx, top ? 0 : H - u * 1.3, gw, u * 1.3);
      }
      // left/right wrap edges: dashed glow + chevrons
      g.strokeStyle = 'rgba(120,220,255,0.35)';
      g.lineWidth = Math.max(2, u * 0.08);
      g.setLineDash([u * 0.5, u * 0.5]);
      g.beginPath();
      g.moveTo(g.lineWidth / 2, 0); g.lineTo(g.lineWidth / 2, H);
      g.moveTo(W - g.lineWidth / 2, 0); g.lineTo(W - g.lineWidth / 2, H);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = 'rgba(120,220,255,0.28)';
      for (const yy of [0.15, 0.3, 0.45, 0.55, 0.7, 0.85].map((f) => Math.round(ROWS * f) + 0.5)) {
        for (const left of [true, false]) {
          // small arrow pointing out of the arena (you come back on the other side)
          const tip = left ? u * 0.12 : W - u * 0.12;
          const back = left ? u * 0.42 : W - u * 0.42;
          g.beginPath();
          g.moveTo(back, yy * u - u * 0.3);
          g.lineTo(tip, yy * u);
          g.lineTo(back, yy * u + u * 0.3);
          g.closePath();
          g.fill();
        }
      }
      return c;
    }

    // The whole screen: darker soil around the arena (it runs behind the HUD and into the corners),
    // then the arena itself with a soft rim so its edges stay readable.
    function buildBackground() {
      const W = Math.max(1, Math.round(viewW * dpr)), H = Math.max(1, Math.round(viewH * dpr));
      const c = makeCanvas(W, H);
      const g = c.getContext('2d');
      const u = cs * dpr;
      const grad = g.createRadialGradient(W / 2, H / 2, u * 3, W / 2, H / 2, Math.max(W, H) * 0.7);
      grad.addColorStop(0, '#2e2117');
      grad.addColorStop(1, '#150e09');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
      const rnd = seeded(11);
      for (let i = 0; i < 70; i++) {
        g.fillStyle = rnd() < 0.5 ? `rgba(150,110,70,${0.03 + rnd() * 0.04})` : `rgba(0,0,0,${0.08 + rnd() * 0.08})`;
        g.beginPath();
        g.ellipse(rnd() * W, rnd() * H, u * (0.8 + rnd() * 2.6), u * (0.5 + rnd() * 1.6), rnd() * Math.PI, 0, Math.PI * 2);
        g.fill();
      }
      const grains = (W * H) / (u * u) * 1.2;
      for (let i = 0; i < grains; i++) {
        g.fillStyle = rnd() < 0.5 ? `rgba(215,180,135,${0.05 + rnd() * 0.08})` : `rgba(0,0,0,${0.15 + rnd() * 0.2})`;
        const sz = u * (0.03 + rnd() * 0.06);
        g.fillRect(rnd() * W, rnd() * H, sz, sz);
      }
      const bx = Math.round(boardX * dpr), by = Math.round(boardY * dpr);
      const bw = Math.round(COLS * cs * dpr), bh = Math.round(ROWS * cs * dpr);
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.7)';
      g.shadowBlur = u * 1.2;
      g.fillStyle = '#2c1e15';
      g.fillRect(bx, by, bw, bh);
      g.restore();
      g.drawImage(buildBoardBackground(), bx, by, bw, bh);
      return c;
    }

    // Safe-area insets (notch / Dynamic Island, rounded corners, home indicator), read from CSS env().
    function safeInsets() {
      const cst = global.getComputedStyle(probe);
      return { t: parseFloat(cst.paddingTop) || 0, r: parseFloat(cst.paddingRight) || 0, b: parseFloat(cst.paddingBottom) || 0, l: parseFloat(cst.paddingLeft) || 0 };
    }

    let layoutKey = '';
    function layout() {
      if (destroyed) return;
      const vv = global.visualViewport;
      const W = root.clientWidth, H = root.clientHeight;
      if (!W || !H) return;
      const ins = safeInsets();
      root.style.setProperty('--sat', ins.t + 'px');
      root.style.setProperty('--sab', ins.b + 'px');
      root.style.setProperty('--sal', ins.l + 'px');
      root.style.setProperty('--sar', ins.r + 'px');
      // Portrait only on phones: a sideways phone gets a "turn it upright" card (and the game pauses).
      const coarse = global.matchMedia && global.matchMedia('(pointer: coarse)').matches;
      const wasLandscape = landscape;
      landscape = coarse && W > H * 1.05;
      root.classList.toggle('mm-landscape', landscape);
      if (landscape && !wasLandscape) pause();

      const hud = Math.round(Math.max(42, Math.min(50, W * 0.12)));
      const act = Math.round(Math.max(60, Math.min(78, W * 0.18)));
      root.style.setProperty('--hud', hud + 'px');
      root.style.setProperty('--act', act + 'px');

      // The arena fills everything between the HUD and the home indicator, edge to edge.
      const top = ins.t + hud + 3;
      const bottom = H - Math.max(ins.b, 4) - 2;
      const left = ins.l + 2, right = W - ins.r - 2;
      const availW = Math.max(40, right - left), availH = Math.max(40, bottom - top);
      const newDpr = Math.min(3, global.devicePixelRatio || 1);
      const raw = Math.max(4, Math.min(availW / COLS, availH / ROWS));
      const snapped = Math.max(4, Math.floor(raw * newDpr) / newDpr);   // keep the cell grid on whole device pixels
      const bx = Math.round((left + (availW - COLS * snapped) / 2) * newDpr) / newDpr;
      const by = Math.round((top + (availH - ROWS * snapped) / 2) * newDpr) / newDpr;
      const key = [W, H, snapped, newDpr, bx, by].join('|');
      if (key !== layoutKey || !bg || !sprites) {
        layoutKey = key;
        cs = snapped; dpr = newDpr; viewW = W; viewH = H; boardX = bx; boardY = by;
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        sprites = buildSprites();
        bg = buildBackground();
      }
      if (vv && vv.scale && vv.scale > 1.01) global.scrollTo(0, 0);
    }

    // interpolated segment position
    function computePositions(s, alpha) {
      const b = s.body, f = s.from;
      for (let i = 0; i < b.length; i++) {
        const cur = b[i];
        const prev = f.length ? f[Math.min(i, f.length - 1)] : cur;
        let dx = cur.x - prev.x, dy = cur.y - prev.y;
        if (dx > 1) dx -= COLS; else if (dx < -1) dx += COLS;
        if (dy > 1) dy -= ROWS; else if (dy < -1) dy += ROWS;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) { dx = 0; dy = 0; }
        let x = prev.x + dx * alpha, y = prev.y + dy * alpha;
        if (dx === 0 && dy === 0) { x = cur.x; y = cur.y; }
        if (x < -0.5) x += COLS; else if (x > COLS - 0.5) x -= COLS;
        if (y < -0.5) y += ROWS; else if (y > ROWS - 0.5) y -= ROWS;
        s.px[i] = x; s.py[i] = y;
      }
    }

    function drawSnake(s, alpha, now) {
      if (s.state !== 'alive' || !s.body.length) return;
      const len = s.body.length;
      computePositions(s, state === 'playing' ? Math.min(1, Math.max(0, (simTime - s.movedAt) / (s.moveDur || tickMs))) : 1);
      const u = cs;
      ctx.save();
      if (s.invMs > 0) ctx.globalAlpha = 0.5 + 0.35 * Math.sin(now / 55);

      // immunity aura: rainbow shimmer (Starman-style); flickers in the last seconds
      if (s.immuneMs > 0) {
        const warn = s.immuneMs < BALANCE.abilities.A.warnMs;
        if (!warn || Math.floor(now / 90) % 2 === 0) {
          const prevA = ctx.globalAlpha;
          ctx.globalAlpha = warn ? 0.45 : 0.6;
          for (let i = 0; i < len; i++) {
            ctx.fillStyle = `hsl(${(now / 3 + i * 32) % 360},100%,62%)`;
            ctx.beginPath();
            ctx.arc((s.px[i] + 0.5) * u, (s.py[i] + 0.5) * u, u * (i === 0 ? 0.8 : 0.66), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = prevA;
        }
        if (state === 'playing' && Math.random() < 0.3) sparkle(s.px[0], s.py[0], GOLD.light, 1);
      }

      // connector "spine"
      ctx.strokeStyle = s.pal.dark;
      ctx.lineWidth = u * 0.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < len; i++) {
        const x = (s.px[i] + 0.5) * u, y = (s.py[i] + 0.5) * u;
        if (i === 0) ctx.moveTo(x, y);
        else {
          const jump = Math.abs(s.px[i] - s.px[i - 1]) > 1.5 || Math.abs(s.py[i] - s.py[i - 1]) > 1.5;
          if (jump) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      // body segments tail -> neck
      const segs = sprites.seg[s.color];
      for (let i = len - 1; i >= 1; i--) {
        const taper = 0.95 - 0.3 * (i / Math.max(len, 8));
        const sz = u * taper;
        ctx.drawImage(segs[i & 1], (s.px[i] + 0.5) * u - sz / 2, (s.py[i] + 0.5) * u - sz / 2, sz, sz);
      }

      // head
      const head = sprites.head[s.color][s.dir];
      const hs = u * BALANCE.headScale * 1.25;
      const bob = Math.sin(now / 120 + s.idx) * u * 0.02;
      const hx = (s.px[0] + 0.5) * u, hy = (s.py[0] + 0.5) * u + bob;
      ctx.drawImage(head, hx - hs / 2, hy - hs / 2, hs, hs);

      if (s.flashMs > 0) {
        ctx.globalAlpha = Math.min(1, s.flashMs / 200) * 0.7;
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = '#fff';
        for (let i = 0; i < len; i++) {
          ctx.beginPath();
          ctx.arc((s.px[i] + 0.5) * u, (s.py[i] + 0.5) * u, u * 0.45, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.restore();

      // spawn shield
      if (s.invMs > 0) {
        const r = u * (1.05 + 0.1 * Math.sin(now / 90));
        ctx.save();
        ctx.globalAlpha = Math.min(1, s.invMs / 400);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, u * 0.09);
        ctx.setLineDash([u * 0.35, u * 0.25]);
        ctx.lineDashOffset = -now / 30;
        ctx.beginPath();
        ctx.arc(hx, hy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      // immunity timer ring around the head
      if (s.immuneMs > 0) {
        const p = s.immuneMs / BALANCE.abilities.A.durationMs;
        ctx.save();
        ctx.strokeStyle = s.immuneMs < BALANCE.abilities.A.warnMs ? '#ff6b5c' : GOLD.main;
        ctx.lineWidth = Math.max(2, u * 0.14);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(hx, hy, u * 1.0, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // rival lives: one small dot per life, just above the length number
      if (!s.isHuman && s.lives > 0) {
        const r = Math.max(1.6, u * 0.13), gap = r * 2.7;
        const y = hy - u * 1.75;
        const x0 = hx - (gap * (s.lives - 1)) / 2;
        ctx.save();
        ctx.lineWidth = Math.max(1, r * 0.55);
        ctx.strokeStyle = 'rgba(0,0,0,.8)';
        ctx.fillStyle = s.pal.main;
        for (let k = 0; k < s.lives; k++) {
          ctx.beginPath();
          ctx.arc(x0 + k * gap, y, r, 0, Math.PI * 2);
          ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }

      // length badge
      const fs = Math.max(9, u * 0.62);
      ctx.font = `900 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, fs * 0.22);
      ctx.strokeStyle = 'rgba(0,0,0,.75)';
      const by = hy - u * 1.1;
      ctx.strokeText(String(len), hx, by);
      ctx.fillStyle = s.isHuman ? '#fff' : s.pal.light;
      ctx.fillText(String(len), hx, by);
      if (s.isHuman) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(hx - u * 0.22, by - fs * 0.95);
        ctx.lineTo(hx + u * 0.22, by - fs * 0.95);
        ctx.lineTo(hx, by - fs * 0.6);
        ctx.closePath();
        ctx.fill();
      }
    }

    function drawBombs(now) {
      const u = cs;
      for (const b of bombs) {
        if (!b.active) continue;
        const x = (b.x + 0.5) * u, y = (b.y + 0.5) * u, R = b.r * u;
        ctx.save();
        if (b.trap) {
          // B trap: owner-colored zone with a solid-dashed edge and a bomb at the center (no countdown)
          const pal = PAL[b.color];
          const pulse = 0.5 + 0.5 * Math.sin(now / 520);
          const g = ctx.createRadialGradient(x, y, R * 0.15, x, y, R);
          g.addColorStop(0, hexA(pal.main, 0.10));
          g.addColorStop(0.8, hexA(pal.main, 0.16 + 0.04 * pulse));
          g.addColorStop(1, hexA(pal.main, 0.26 + 0.06 * pulse));
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = hexA(pal.main, 0.85);
          ctx.lineWidth = Math.max(2, u * 0.13);
          ctx.setLineDash([u * 0.55, u * 0.3]);
          ctx.lineDashOffset = -now / 90;
          ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          // the bomb
          const br = u * 0.62;
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.beginPath(); ctx.ellipse(x, y + br * 0.85, br * 0.9, br * 0.3, 0, 0, Math.PI * 2); ctx.fill();
          const bg = ctx.createRadialGradient(x - br * 0.35, y - br * 0.35, br * 0.1, x, y, br);
          bg.addColorStop(0, pal.light); bg.addColorStop(0.55, pal.main); bg.addColorStop(1, pal.dark);
          ctx.fillStyle = bg;
          ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = Math.max(1, u * 0.07);
          ctx.beginPath(); ctx.arc(x, y, br, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = pal.dark;
          ctx.fillRect(x + br * 0.35, y - br * 1.05, br * 0.4, br * 0.35);
          ctx.strokeStyle = '#d8c7a0'; ctx.lineWidth = Math.max(1, u * 0.08); ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(x + br * 0.55, y - br * 1.05); ctx.quadraticCurveTo(x + br * 0.7, y - br * 1.6, x + br * 1.1, y - br * 1.45); ctx.stroke();
          const sp = u * (0.16 + 0.07 * Math.sin(now / 70));
          ctx.fillStyle = '#ffd23f';
          ctx.beginPath(); ctx.arc(x + br * 1.12, y - br * 1.47, sp, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fffbe0';
          ctx.beginPath(); ctx.arc(x + br * 1.12, y - br * 1.47, sp * 0.45, 0, Math.PI * 2); ctx.fill();
        } else if (b.timer > 0) {
          const t = 1 - b.timer / b.total;                    // 0 -> 1 as detonation approaches
          const pulse = 0.5 + 0.5 * Math.sin((b.total - b.timer) / (260 - 190 * t)); // pulses faster near the end
          // storm body (Boredom: grey; a player's bomb: their color)
          const g = ctx.createRadialGradient(x, y, R * 0.1, x, y, R);
          if (b.owner) {
            g.addColorStop(0, hexA(b.owner.pal.dark, 0.25 + 0.2 * t));
            g.addColorStop(0.85, hexA(b.owner.pal.main, 0.3 + 0.25 * t + 0.08 * pulse));
            g.addColorStop(1, hexA(b.owner.pal.light, 0.5 + 0.3 * t));
          } else {
            g.addColorStop(0, `rgba(70,76,96,${0.28 + 0.2 * t})`);
            g.addColorStop(0.85, `rgba(52,56,74,${0.42 + 0.25 * t + 0.08 * pulse})`);
            g.addColorStop(1, `rgba(150,160,190,${0.45 + 0.3 * t})`);
          }
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
          // closing inner ring shows remaining time
          ctx.strokeStyle = `rgba(220,226,240,${0.25 + 0.3 * t})`;
          ctx.lineWidth = Math.max(1, u * 0.08);
          ctx.beginPath(); ctx.arc(x, y, Math.max(u * 0.4, R * (1 - t)), 0, Math.PI * 2); ctx.stroke();
          // danger outline: grey -> red, rotating dashes
          const red = Math.round(200 + 55 * t), gb = Math.round(210 - 150 * t);
          ctx.strokeStyle = b.owner ? hexA(b.owner.pal.main, 0.8 + 0.2 * pulse) : `rgba(${red},${gb},${gb},${0.75 + 0.25 * pulse})`;
          ctx.lineWidth = Math.max(2, u * (0.12 + 0.1 * t + 0.05 * pulse));
          ctx.setLineDash([u * 0.6, u * 0.35]);
          ctx.lineDashOffset = -(b.total - b.timer) / 40;
          ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          // countdown
          const secs = Math.ceil(b.timer / 1000);
          const fs = Math.max(14, Math.min(R * 0.9, u * 2.4)) * (1 + 0.12 * pulse * t);
          ctx.font = `900 ${fs}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = fs * 0.14;
          ctx.strokeStyle = 'rgba(0,0,0,0.75)';
          ctx.strokeText(String(secs), x, y + fs * 0.04);
          ctx.fillStyle = t > 0.66 ? '#ff6b5c' : '#ffffff';
          ctx.fillText(String(secs), x, y + fs * 0.04);
        } else {
          // blast flash
          const k = Math.max(0, b.blastMs / BALANCE.bomb.detonationMs);
          const g = ctx.createRadialGradient(x, y, 0, x, y, R * (1.05 + 0.15 * (1 - k)));
          g.addColorStop(0, `rgba(255,250,230,${0.9 * k})`);
          g.addColorStop(0.6, `rgba(255,170,90,${0.6 * k})`);
          g.addColorStop(1, 'rgba(120,120,150,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(x, y, R * 1.2, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    }

    function render(now, alpha) {
      if (!bg || !sprites) return;
      const u = cs;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      let ox = 0, oy = 0;
      if (shakeMs > 0) { const m = (shakeMs / 380) * u * 0.25; ox = (Math.random() - 0.5) * m; oy = (Math.random() - 0.5) * m; }
      ctx.drawImage(bg, 0, 0, viewW, viewH);
      ctx.translate(boardX + ox, boardY + oy);   // everything below is drawn in arena coordinates

      // center structure — the ring ("cornucopia") in phases 2–9, the Red Castle in Phase 10
      let anyRing = false;
      const castle = settings.castle;
      if (castle) {
        ctx.fillStyle = 'rgba(120,20,30,0.16)';     // castle courtyard floor
        ctx.fillRect((CASTLE.walls[0].x0 + 0.5) * u, (CASTLE.walls[0].y0 + 0.5) * u, (CASTLE.walls[0].x1 - CASTLE.walls[0].x0) * u, (CASTLE.walls[0].y1 - CASTLE.walls[0].y0) * u);
      }
      for (let i = 0; i < N; i++) {
        if (!OBSTACLE[i]) continue;
        anyRing = true;
        ctx.drawImage(castle && CASTLE_MASK[i] ? sprites.castleTile : sprites.tile, ix(i) * u, iy(i) * u, u, u);
      }
      if (castle && anyRing) {
        for (const [tx, ty] of CASTLE.towers) {
          if (!OBSTACLE[ty * COLS + tx]) continue;
          const tw = u * 1.7;
          ctx.drawImage(sprites.tower, (tx + 0.5) * u - tw / 2, (ty + 0.5) * u - tw * 0.78, tw, tw * 1.25);
        }
        // pennant over the entrance
        const ex = (CX + 0.5) * u, ey = (CASTLE.walls[0].y1 + 0.5) * u;
        ctx.fillStyle = 'rgba(255,214,90,0.5)';
        for (const [gx, gy] of CASTLE_GAPS) { ctx.beginPath(); ctx.arc((gx + 0.5) * u, (gy + 0.5) * u, u * 0.12, 0, Math.PI * 2); ctx.fill(); }
        ctx.strokeStyle = 'rgba(255,214,90,0.55)'; ctx.lineWidth = Math.max(1, u * 0.08);
        ctx.beginPath(); ctx.moveTo(ex - u * 1.6, ey + u * 0.62); ctx.lineTo(ex + u * 1.6, ey + u * 0.62); ctx.stroke();
      } else if (anyRing) {
        ctx.fillStyle = 'rgba(255,214,90,0.35)';
        for (const [gx, gy] of GAP_POINTS) { ctx.beginPath(); ctx.arc((gx + 0.5) * u, (gy + 0.5) * u, u * 0.12, 0, Math.PI * 2); ctx.fill(); }
      }

      // full moon (center growth)
      const pcx = (CX + 0.5) * u, pcy = (CY + 0.5) * u;
      if (powerAvailable && settings.castle) {
        // golden key: golden glow, slow shimmer
        const pulse = 1 + 0.16 * Math.sin(now / 300);
        const gs = u * 3.4 * pulse;
        ctx.drawImage(sprites.glow, pcx - gs / 2, pcy - gs / 2, gs, gs);
        ctx.drawImage(sprites.glow, pcx - gs * 0.35, pcy - gs * 0.35, gs * 0.7, gs * 0.7);
        const ps = u * 2.3;
        const bob = Math.sin(now / 260) * u * 0.06;
        ctx.drawImage(sprites.goldenKey, pcx - ps / 2, pcy - ps / 2 + bob, ps, ps);
        if (state === 'playing' && Math.random() < 0.18) sparkle(CX + (Math.random() - 0.5) * 1.2, CY + (Math.random() - 0.5), '#fff1b8', 1);
      } else if (powerAvailable) {
        const pulse = 1 + 0.1 * Math.sin(now / 420);
        const gs = u * 3.6 * pulse;
        ctx.drawImage(sprites.moonGlow, pcx - gs / 2, pcy - gs / 2, gs, gs);
        const ps = u * 1.5;
        ctx.drawImage(sprites.power, pcx - ps / 2, pcy - ps / 2, ps, ps);
      } else if (state === 'playing' || state === 'paused') {
        const p = 1 - powerTimer / (settings.castle ? BALANCE.goldenKey.respawnMs : BALANCE.moon.respawnMs);
        ctx.save();
        ctx.strokeStyle = 'rgba(230,235,255,0.16)';
        ctx.lineWidth = u * 0.16;
        ctx.beginPath(); ctx.arc(pcx, pcy, u * 0.9, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(240,236,210,0.7)';
        ctx.beginPath(); ctx.arc(pcx, pcy, u * 0.9, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(250,246,225,0.85)';
        ctx.font = `800 ${Math.max(9, u * 0.6)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.ceil(powerTimer / 1000)), pcx, pcy + 1);
        ctx.restore();
      }

      // spores
      for (const sp of spores) {
        if (!sp.active) continue;
        const remaining = BALANCE.spores.lifeMs - sp.age;
        if (remaining < 3000 && Math.floor(now / 140) % 2 === 0) continue;
        const sc = 1 + 0.12 * Math.sin(now / 200 + sp.phase);
        const grow = Math.min(1, sp.age / 250);
        const sz = u * 1.15 * sc * grow;
        ctx.drawImage(sprites.spore[sp.color], (sp.x + 0.5) * u - sz / 2, (sp.y + 0.5) * u - sz / 2, sz, sz);
      }

      // power-up mushrooms (lettered)
      for (const pu of powerups) {
        if (!pu.active) continue;
        const left = BALANCE.powerups.lifetimeMs - pu.age;
        if (left < 3000 && Math.floor(now / 130) % 2 === 0) continue;
        const gx = (pu.x + 0.5) * u, gy = (pu.y + 0.5) * u;
        const pulse = 1 + 0.12 * Math.sin(now / 180 + pu.x);
        const gs = u * 3 * pulse;
        ctx.drawImage(sprites.glow, gx - gs / 2, gy - gs / 2, gs, gs);
        const ps = u * 1.75 * 1.25;
        const bob = Math.sin(now / 220 + pu.y) * u * 0.08;
        ctx.drawImage(sprites.pu[pu.type], gx - ps / 2, gy - ps / 2 + bob, ps, ps);
        if (state === 'playing' && Math.random() < 0.06) sparkle(pu.x + (Math.random() - 0.5), pu.y + (Math.random() - 0.5), '#fff3c9', 1);
      }
      // rare heart
      if (heart.active) {
        const left = BALANCE.hearts.lifetimeMs - heart.age;
        if (!(left < 3000 && Math.floor(now / 130) % 2 === 0)) {
          const hx2 = (heart.x + 0.5) * u, hy2 = (heart.y + 0.5) * u;
          const beat = 1 + 0.14 * Math.max(0, Math.sin(now / 140));
          const hs2 = u * 1.3 * beat;
          ctx.save(); ctx.globalAlpha = 0.5;
          const gs = u * 2.6; ctx.drawImage(sprites.shield, hx2 - gs / 2, hy2 - gs / 2, gs, gs);
          ctx.restore();
          ctx.drawImage(sprites.heart[heart.color], hx2 - hs2 / 2, hy2 - hs2 / 2, hs2, hs2);
        }
      }

      drawBombs(now);

      // respawn markers
      for (const s of snakes) {
        if (s.state !== 'respawn') continue;
        const x = (s.spawn.x + 0.5) * u, y = (s.spawn.y + 0.5) * u;
        const p = 1 - s.respawnMs / RESPAWN_DELAY_MS;
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = s.pal.main;
        ctx.lineWidth = u * 0.14;
        ctx.beginPath(); ctx.arc(x, y, u * 0.9, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 0.35 + 0.3 * p;
        const hs = u * BALANCE.headScale * 1.25;
        ctx.drawImage(sprites.head[s.color][s.spawn.dir], x - hs / 2, y - hs / 2, hs, hs);
        ctx.restore();
      }

      // snakes (human last so it's on top)
      for (const s of snakes) if (!s.isHuman) drawSnake(s, alpha, now);
      const h = humanSnake();
      if (h) drawSnake(h, alpha, now);

      // shots
      for (const sh of shots) {
        if (!sh.active) continue;
        const pal = sh.owner.pal;
        const x = (sh.x + DX[sh.dir] * sh.sub + 0.5) * u;
        const y = (sh.y + DY[sh.dir] * sh.sub + 0.5) * u;
        const tx = -DX[sh.dir] * u * 1.3, ty = -DY[sh.dir] * u * 1.3;
        const g = ctx.createLinearGradient(x, y, x + tx, y + ty);
        g.addColorStop(0, pal.light);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = u * 0.42;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + tx, y + ty); ctx.stroke();
        ctx.fillStyle = pal.main;
        ctx.beginPath(); ctx.arc(x, y, u * 0.36, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = Math.max(1, u * 0.07);
        ctx.strokeStyle = OUTLINE;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(x, y, u * 0.15, 0, Math.PI * 2); ctx.fill();
      }

      // rings
      for (const r of rings) {
        if (!r.active) continue;
        const t = 1 - r.life / r.max;
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = Math.max(1, r.w * u * (1 - t * 0.6));
        ctx.beginPath();
        ctx.arc((r.x + 0.5) * u, (r.y + 0.5) * u, (r.r0 + (r.r1 - r.r0) * t) * u, 0, Math.PI * 2);
        ctx.stroke();
      }
      // particles
      for (const p of particles) {
        if (!p.active) continue;
        ctx.globalAlpha = Math.max(0, p.life / p.max);
        ctx.fillStyle = p.color;
        const sz = p.size * u;
        ctx.fillRect((p.x + 0.5) * u - sz / 2, (p.y + 0.5) * u - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
      // floating numbers
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const f of floats) {
        if (!f.active) continue;
        const fs = Math.max(11, u * 0.8);
        ctx.font = `900 ${fs}px system-ui, sans-serif`;
        ctx.globalAlpha = Math.min(1, f.life / 300);
        ctx.lineWidth = Math.max(2, fs * 0.2);
        ctx.strokeStyle = 'rgba(0,0,0,.8)';
        ctx.strokeText(f.text, (f.x + 0.5) * u, (f.y + 0.5) * u);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, (f.x + 0.5) * u, (f.y + 0.5) * u);
      }
      ctx.globalAlpha = 1;

      // phase banner
      if (phaseBannerMs > 0 && state !== 'countdown') {
        const W = COLS * u, H = ROWS * u, k = phaseBannerMs / 2200;
        const fs = Math.min(W, H) * 0.14;
        ctx.save();
        ctx.globalAlpha = Math.min(1, k * 3);
        ctx.font = `900 ${fs}px system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = fs * 0.1; ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        const btxt = bannerText || `PHASE ${roundNumber}`;
        ctx.strokeText(btxt, W / 2, H * 0.3);
        ctx.fillStyle = '#ffd23f';
        ctx.fillText(btxt, W / 2, H * 0.3);
        ctx.restore();
      }

      // countdown / GO
      if (state === 'countdown' || goFlashMs > 0) {
        const W = COLS * u, H = ROWS * u;
        let text, t;
        if (state === 'countdown') {
          const n = Math.ceil(countdownMs / 1000);
          text = String(Math.max(1, n));
          t = 1 - (countdownMs - (n - 1) * 1000) / 1000;
        } else { text = 'GO!'; t = 1 - goFlashMs / 700; }
        const scale = 1.25 - 0.25 * Math.min(1, t * 3);
        const fs = Math.min(W, H) * 0.28 * scale;
        ctx.save();
        ctx.globalAlpha = state === 'countdown' ? 1 : Math.max(0, 1 - t);
        if (state === 'countdown') {
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.fillRect(-boardX - 20, -boardY - 20, viewW + 40, viewH + 40);
          const hm = humanSnake();
          if (hm && hm.body.length) {
            const hx = (hm.body[0].x + 0.5) * u, hy = (hm.body[0].y + 0.5) * u;
            ctx.strokeStyle = hm.pal.main;
            ctx.lineWidth = u * 0.15;
            ctx.beginPath(); ctx.arc(hx, hy, u * (1.6 + 0.3 * Math.sin(now / 120)), 0, Math.PI * 2); ctx.stroke();
            ctx.font = `900 ${Math.max(11, u * 0.75)}px system-ui, sans-serif`;
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.fillText('YOU', hx, hy + u * 2.6);
          }
        }
        ctx.font = `900 ${fs}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = fs * 0.08;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.strokeText(text, W / 2, H / 2);
        ctx.fillStyle = text === 'GO!' ? '#ffd23f' : '#ffffff';
        ctx.fillText(text, W / 2, H / 2);
        ctx.restore();
      }
    }

    // ------------------------------------------------------------------
    // MAIN LOOP (fixed timestep simulation, interpolated rendering)
    // ------------------------------------------------------------------
    let rafId = 0, lastTime = 0, acc = 0;
    let clockHeld = false;          // tests only: stop real-time simulation so steps can be driven by hand
    function frame(now) {
      if (destroyed) return;
      rafId = global.requestAnimationFrame(frame);
      if (!lastTime) lastTime = now;
      let dt = now - lastTime;
      lastTime = now;
      if (dt > 250) dt = 250; // tab was idle — don't fast-forward
      acc += clockHeld ? 0 : dt * (watching && state === 'playing' ? 2 : 1);
      let steps = 0;
      while (acc >= STEP_MS && steps < 30) { step(STEP_MS); acc -= STEP_MS; steps++; }
      if (IMAGES.version !== seenImgVersion) onImagesChanged();
      if (state === 'loading') {
        const hint = panel.querySelector('.ag-hintbelow');
        if (hint && !hint.classList.contains('ag-ready') && (imgReady('loading') || now - loadingStart > 1500)) { hint.classList.add('ag-ready'); loadingReadyAt = now; }
        if (LOADING_MS > 0 && now - loadingStart > LOADING_MS) leaveLoading();
      }
      AudioMgr.setLevel(musicLevel());
      AudioMgr.update(dt);
      updateWisdom(now);
      render(now, Math.min(1, tickAcc / tickMs));
    }

    // New artwork finished loading: re-rasterize sprites and refresh visible images.
    function onImagesChanged() {
      seenImgVersion = IMAGES.version;
      sprites = null; bg = null; layout();
      invKey = '';
      if (screen === 'loading' || screen === 'select') { const keep = wisdomIdx; showScreen(screen); wisdomIdx = keep; }
      else if ((screen === 'out' || screen === 'over') && !panel.querySelector('.ag-goart') && imgReady('gameOver')) showScreen(screen);
      updateHud();
    }

    function spectating() {
      const h = humanSnake();
      return watching && state === 'playing' && !screen && !!h && h.state === 'out';
    }

    function musicLevel() {
      if (state === 'loading') return 'loading';
      if (state === 'select') return 'select';
      if (state === 'paused') return 'paused';
      if (state === 'over' || screen === 'out' || screen === 'over') return 'gameover';
      if (spectating()) return 'spectator';
      return 'playing';
    }

    // One saying at a time, every 3 s, never the same twice in a row; only on Game Over and while spectating.
    function pickWisdom() {
      let i = Math.floor(Math.random() * WISDOM.length);
      if (WISDOM.length > 1 && i === wisdomIdx) i = (i + 1 + Math.floor(Math.random() * (WISDOM.length - 1))) % WISDOM.length;
      wisdomIdx = i;
      return WISDOM[i];
    }
    function updateWisdom(now) {
      const spect = spectating();
      root.classList.toggle('ag-spectate', spect);
      const el = spect ? wisdomBar : null;        // sayings rotate only while spectating
      if (!el) { wisdomEl = null; return; }
      if (el !== wisdomEl) {                 // newly shown: start with a fresh saying
        wisdomEl = el;
        el.textContent = pickWisdom();
        el.style.opacity = '1';
        wisdomAt = now; wisdomPhase = 0;
        return;
      }
      if (wisdomPhase === 0 && now - wisdomAt >= WISDOM_ROTATE_MS - WISDOM_FADE_MS) { el.style.opacity = '0'; wisdomPhase = 1; }
      else if (wisdomPhase === 1 && now - wisdomAt >= WISDOM_ROTATE_MS) { el.textContent = pickWisdom(); el.style.opacity = '1'; wisdomAt = now; wisdomPhase = 0; }
    }

    // ------------------------------------------------------------------
    // INPUT
    // ------------------------------------------------------------------
    const KEY_DIR = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };

    function onKeyDown(e) {
      if (!engaged) return;
      AudioMgr.unlock();
      if (state === 'loading') {
        const code = e.code;
        if (code.startsWith('Arrow')) { e.preventDefault(); return; }      // arrows do nothing here (and don't scroll)
        if (code === 'Enter' || code === 'NumpadEnter') { e.preventDefault(); if (!e.repeat) leaveLoading(); return; }
        return;
      }
      if (state === 'select') {
        const code = e.code, k = e.key;
        if (SECRET_KEYS.has(code)) { e.preventDefault(); if (!e.repeat) secretKey(code); return; }
        if (code === 'Enter' || code === 'NumpadEnter') { e.preventDefault(); if (!e.repeat) beginFromSelect(); return; }
        if (k >= '1' && k <= '4') { if (!e.repeat) pickColor(COLORS[+k - 1]); return; }
        if (!e.repeat) resetSecrets();              // any other key breaks the sequence
        return;
      }
      const code = e.code;
      const k = e.key;
      const inGame = state === 'playing' || state === 'countdown';
      if (code in KEY_DIR && (inGame || code.startsWith('Arrow'))) {
        if (inGame) { e.preventDefault(); queueTurn(KEY_DIR[code]); }
        else if (pickerVisible()) { e.preventDefault(); const d = KEY_DIR[code]; setStartRound(startRound + (d === 0 || d === 1 ? 1 : -1)); }
        return;
      }
      if (pickerVisible() && (k === '+' || k === '=' || k === '-' || k === '_')) { e.preventDefault(); setStartRound(startRound + (k === '+' || k === '=' ? 1 : -1)); return; }
      if (code === 'Space' || code === 'KeyJ') {
        e.preventDefault();
        if (state === 'playing') { spaceHeld = true; if (!e.repeat) actionPress(); }
        else if (!e.repeat) confirmKey();
        return;
      }
      if (code === 'Enter' || code === 'NumpadEnter') {
        e.preventDefault();
        if (e.repeat) return;
        if (state === 'playing') { if (canAdvanceManually()) action('advance'); return; }
        confirmKey();
        return;
      }
      if (code === 'KeyZ' || code === 'KeyP' || code === 'Escape') {
        if (state === 'paused') { e.preventDefault(); resume(); }
        else if (inGame) { e.preventDefault(); pause(); }
        return;
      }
      if (screen === 'out' && code === 'KeyW') { action('watch'); }
    }

    function onKeyUp(e) {
      if (e.code === 'Space' || e.code === 'KeyJ') spaceHeld = false;
    }

    function confirmKey() {
      if (state === 'ready') action('start');
      else if (state === 'paused') resume();
      else if (screen === 'out') action('newgame');
    }

    function onPointerDownDoc(e) {
      const inside = root.contains(e.target);
      if (inside) AudioMgr.unlock();
      if (inside && !engaged && state === 'loading') ignoreLoadingClick = true;
      if (!inside && engaged && !opts.standalone) {
        engaged = false;
        if (state === 'playing' || state === 'countdown') pause();
      } else if (inside) {
        engaged = true;
      }
    }

    function enableTouch() { /* always on in the mobile edition */ }

    // ---- SWIPE steering: anywhere on the screen, no buttons ----
    // A swipe turns as soon as the finger has travelled SWIPE_MIN px along one axis (it doesn't wait for the
    // finger to lift), then re-arms from that point, so one continuous drag can chain turns (e.g. → then ↓).
    // The snake keeps going that way on its own: there's nothing to hold. Several fingers are tracked separately,
    // so you can hold the ACTION button (Speed Boost) with one thumb and swipe with the other.
    const SWIPE_MIN = 18;            // CSS px before a drag counts as a swipe (stops accidental turns from taps/jitter)
    const SWIPE_DOMINANCE = 1.15;    // the main axis must beat the other by this much (diagonals wait for more travel)
    const swipes = new Map();
    const UI_SEL = 'button, .mm-hud, .mm-drawer, .ag-notice, .mm-actwrap, .ag-pausedim, .mm-rotate';
    function swipeDir(dx, dy) {
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (Math.max(ax, ay) < SWIPE_MIN) return -1;
      if (ax >= ay * SWIPE_DOMINANCE) return dx > 0 ? 1 : 3;
      if (ay >= ax * SWIPE_DOMINANCE) return dy > 0 ? 2 : 0;
      return -1;
    }
    function swipeDown(e) {
      const onOverlay = e.target.closest && e.target.closest('.ag-overlay');
      if (!(onOverlay && screen === 'select') && e.target.closest && e.target.closest(UI_SEL) && !(onOverlay && !screen)) return;   // taps on controls never steer
      if (state === 'paused' || landscape) return;
      const onMenu = !!screen;                       // a menu screen is up (a fading-out one doesn't count)
      if (onMenu && state !== 'select') return;
      swipes.set(e.pointerId, { x: e.clientX, y: e.clientY, menu: onMenu, used: false });
    }
    function swipeMove(e) {
      const sw = swipes.get(e.pointerId);
      if (!sw) return;
      const d = swipeDir(e.clientX - sw.x, e.clientY - sw.y);
      if (d < 0) return;
      sw.x = e.clientX; sw.y = e.clientY;
      if (sw.menu) {
        // Character selection: swipes stand in for the arrow keys of the hidden shortcuts (one per gesture).
        if (!sw.used) { sw.used = true; secretKey(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'][d]); }
        return;
      }
      queueTurn(d);
    }
    function swipeEnd(e) { swipes.delete(e.pointerId); }

    // ---- ACTION button: same as Space on desktop (tap = use/fire, hold = Speed Boost) ----
    let actionPointer = null;
    function fireDown(e) {
      e.preventDefault();
      e.stopPropagation();
      AudioMgr.unlock();
      actionPointer = e.pointerId;
      try { fireBtn.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      fireBtn.classList.add('mm-press');
      spaceHeld = true;
      if (state !== 'playing') return;
      const h = humanSnake();
      const before = h ? h.inv.length + ':' + h.freeFireMs + ':' + h.speedMs + ':' + h.immuneMs : '';
      const shotsBefore = shots.filter((x) => x.active).length;
      actionPress();
      const after = h ? h.inv.length + ':' + h.freeFireMs + ':' + h.speedMs + ':' + h.immuneMs : '';
      if (before !== after || shots.filter((x) => x.active).length !== shotsBefore) {
        fireBtn.classList.remove('mm-fx'); void fireBtn.offsetWidth; fireBtn.classList.add('mm-fx');
        if (global.navigator && navigator.vibrate) { try { navigator.vibrate(12); } catch (_) { /* ignore */ } }
      }
    }
    function fireUp(e) {
      if (e && actionPointer !== null && e.pointerId !== actionPointer) return;
      actionPointer = null;
      fireBtn.classList.remove('mm-press');
      spaceHeld = false;
    }
    fireBtn.addEventListener('animationend', () => fireBtn.classList.remove('mm-fx'));

    function onVisibility() { if (document.hidden) { spaceHeld = false; pause(); } }
    function onPageHide() { spaceHeld = false; pause(); }
    function onBlur() { spaceHeld = false; if (engaged) pause(); }
    function preventGesture(e) { e.preventDefault(); }
    // Block page scrolling, rubber-banding, double-tap zoom and pinch zoom; menus that are taller than the
    // screen (small phones) may still scroll inside their own panel.
    function onTouchMove(e) {
      if (e.touches && e.touches.length > 1) { e.preventDefault(); return; }
      const scroller = e.target.closest && e.target.closest('.ag-panel');
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) return;
      e.preventDefault();
    }
    function onTouchStart(e) { if (e.touches && e.touches.length > 1) e.preventDefault(); }
    let lastTouchEnd = 0;
    function onTouchEnd(e) {
      AudioMgr.unlock();                      // iOS: touchend is a reliable "user gesture" for audio
      const now = Date.now();
      if (now - lastTouchEnd < 350 && !(e.target.closest && e.target.closest('button, [data-act], .ag-notice'))) e.preventDefault();   // no double-tap zoom
      lastTouchEnd = now;
    }
    function onContextMenu(e) { e.preventDefault(); }

    overlay.addEventListener('click', onOverlayClick);
    pauseBtn.addEventListener('click', () => { AudioMgr.unlock(); if (state === 'paused') resume(); else pause(); });
    rivBtn.addEventListener('click', () => setDrawer(!drawerOpen));    // never pauses the game
    queueEl.addEventListener('pointerdown', (e) => {
      const chip = e.target.closest('[data-slot]');
      if (!chip) return;
      e.preventDefault(); e.stopPropagation();
      selectStored(+chip.dataset.slot);
    });
    for (const b of audBtns) {
      b.addEventListener('click', () => {
        AudioMgr.unlock();
        if (b.dataset.aud === 'music') AudioMgr.setMusic(!AudioMgr.prefs.music);
        else AudioMgr.setSfx(!AudioMgr.prefs.sfx);
        syncAudioButtons();
      });
    }
    pauseDim.querySelector('[data-resume]').addEventListener('click', () => resume());
    pauseDim.querySelector('[data-quit]').addEventListener('click', () => action('quit'));
    noticeEl.addEventListener('pointerdown', (e) => { if (canAdvanceManually()) { e.preventDefault(); e.stopPropagation(); AudioMgr.unlock(); action('advance'); } });
    fireBtn.addEventListener('pointerdown', fireDown);
    fireBtn.addEventListener('pointerup', fireUp);
    fireBtn.addEventListener('pointercancel', fireUp);
    fireBtn.addEventListener('lostpointercapture', fireUp);
    root.addEventListener('pointerdown', swipeDown);
    root.addEventListener('pointermove', swipeMove);
    root.addEventListener('pointerup', swipeEnd);
    root.addEventListener('pointercancel', swipeEnd);
    root.addEventListener('touchstart', onTouchStart, { passive: false });
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('touchend', onTouchEnd, { passive: false });
    root.addEventListener('gesturestart', preventGesture);
    root.addEventListener('gesturechange', preventGesture);
    root.addEventListener('dblclick', preventGesture);
    root.addEventListener('contextmenu', onContextMenu);
    global.addEventListener('keydown', onKeyDown);
    global.addEventListener('keyup', onKeyUp);
    document.addEventListener('pointerdown', onPointerDownDoc, true);
    document.addEventListener('visibilitychange', onVisibility);
    global.addEventListener('pagehide', onPageHide);
    global.addEventListener('blur', onBlur);

    let ro = null;
    if (global.ResizeObserver) { ro = new ResizeObserver(() => layout()); ro.observe(root); }
    global.addEventListener('resize', layout);
    global.addEventListener('orientationchange', layout);
    if (global.visualViewport) global.visualViewport.addEventListener('resize', layout);

    // ------------------------------------------------------------------
    // BOOT
    // ------------------------------------------------------------------
    resetMatchVisuals();
    layout();
    updateHud();
    syncAudioButtons();
    loadingStart = global.performance ? global.performance.now() : 0;
    loadingReadyAt = Infinity;
    if (opts.skipLoading) { state = 'select'; showScreen('select'); } else showScreen('loading');   // menus are silent
    rafId = global.requestAnimationFrame(frame);

    const instance = {
      root,
      destroy() {
        destroyed = true;
        stopHold();
        global.cancelAnimationFrame(rafId);
        global.removeEventListener('keydown', onKeyDown);
        global.removeEventListener('keyup', onKeyUp);
        document.removeEventListener('pointerdown', onPointerDownDoc, true);
        document.removeEventListener('visibilitychange', onVisibility);
        global.removeEventListener('blur', onBlur);
        global.removeEventListener('resize', layout);
        global.removeEventListener('orientationchange', layout);
        global.removeEventListener('pagehide', onPageHide);
        if (global.visualViewport) global.visualViewport.removeEventListener('resize', layout);
        if (ro) ro.disconnect();
        root.remove();
      }
    };

    // Test hooks (only when explicitly requested)
    if (opts.debug) {
      instance.debug = {
        get state() { return state; }, get screen() { return screen; }, get round() { return roundNumber; },
        snakes, spores, shots, OBSTACLE, COLS, ROWS, CX, CY, CONST: { START_LEN, START_LIVES, SHOT_DAMAGE, POWER_GROWTH: BALANCE.moon.growth, POWER_RESPAWN_MS: BALANCE.moon.respawnMs, INVINCIBLE_MS, RESPAWN_DELAY_MS },
        get tickMs() { return tickMs; }, get settings() { return settings; }, roundSettings, BALANCE, BOMB_MAX_RADIUS, bombs,
        spawnBomb, clearBombs, get bombTimer() { return bombTimer; }, set bombTimer(v) { bombTimer = v; },
        get powerAvailable() { return powerAvailable; }, get winner() { return winner; },
        chooseColor, startMatch, action, fire, queueTurn, pause, resume, stepIdx, spawnSpore,
        setAutopilot(v) { autopilot = !!v; },
        deathStats, humanDeaths,
        setNoAI(v) { for (const s of snakes) s.noAI = !!v; },
        setRound(v) { roundNumber = v; applyRound(); },
        AudioMgr, IMAGES, WISDOM, CASTLE_MASK, CASTLE_LAYERS: CASTLE_CFG.layers.length, get wave() { return wave; }, get ai() { return difficulty(); }, get musicLevel() { return musicLevel(); }, leaveLoading, get wisdomIdx() { return wisdomIdx; }, pickWisdom, goToTitle, get secretProgress() { return secretProgress; }, get secretArmed() { return secretArmed; }, pickColor, beginFromSelect, get pickedColor() { return pickedColor; }, get gameOverQuote() { return gameOverQuote; },
        setObstaclesImmediate,
        powerups, spawnPowerup, heart, spawnHeart, actionPress, activateAbility, placeTrap, loseLife, bombPenalty, aiCollectPowerup, aiUseBomb, setSpaceHeld(v) { spaceHeld = !!v; },
        get powerupTimer() { return powerupTimer; }, set powerupTimer(v) { powerupTimer = v; }, set heartTimer(v) { heartTimer = v; }, get phaseSpores() { return phaseSpores; }, get totalScore() { return totalScore; }, get goalMet() { return goalMet; },
        canAdvance: () => canAdvanceManually(), collectScore, advancePhase, get overtimeSteps() { return overtimeSteps; }, setPhaseTime(v) { phaseTime = v; },
        setRingImmediate, RING_MASK, get ringPending() { return ringPending; }, 
        get startRound() { return startRound; }, setStartRound,
        skipCountdown() { if (state === 'countdown') { countdownMs = 0; step(STEP_MS); } },
        advance(ms) { let t = 0; while (t < ms) { step(STEP_MS); t += STEP_MS; } },
        tick() { gameTick(); },
        rebuildOcc, clearSpores() { for (const sp of spores) sp.active = false; },
        placeSpore(x, y, color) { const sp = spores.find((p) => !p.active); sp.active = true; sp.x = x; sp.y = y; sp.color = color; sp.age = 0; },
        setBody(s, cells, dir) { s.body.length = 0; for (const c of cells) s.body.push({ x: c[0], y: c[1] }); s.dir = dir; s.lastDir = dir; s.foldTicks = 0; s.state = 'alive'; s.queue.length = 0; syncFrom(s); rebuildOcc(); },
        freeze(s) { s.state = 'respawn'; s.respawnMs = 1e12; s.body.length = 0; rebuildOcc(); },
        setLives(s, n) { s.lives = n; },
        enableTouch, layout, selectStored, holdClock(v) { clockHeld = !!v; }, setDrawer, get drawerOpen() { return drawerOpen; },
        get board() { return { x: boardX, y: boardY, cs, w: COLS * cs, h: ROWS * cs, viewW, viewH, dpr }; }, SPAWNS
      };
    }
    return instance;
  }

  // ====================================================================
  // PUBLIC API
  // ====================================================================
  const api = {
    mount(target, options) {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      if (!el) throw new Error('MushMashMobile.mount: container not found');
      if (el.__arenaGame) return el.__arenaGame;
      // Give an unsized container a sensible responsive height.
      if (!options || !options.standalone) {
        if (el.clientHeight < 200) {
          el.style.width = el.style.width || '100%';
          el.style.aspectRatio = el.style.aspectRatio || '9 / 19';
          el.style.maxHeight = el.style.maxHeight || '92vh';
          el.style.minHeight = el.style.minHeight || '340px';
        }
      }
      const inst = createGame(el, options || {});
      el.__arenaGame = inst;
      return inst;
    }
  };
  global.MushMashMobile = api;

  function autoMount() {
    document.querySelectorAll('[data-arena-game]').forEach((el) => {
      if (!el.__arenaGame) api.mount(el, { standalone: el.hasAttribute('data-standalone'), safeArea: el.hasAttribute('data-standalone'), assetBase: el.getAttribute('data-asset-base') || undefined, debug: /[?&]debug(=|&|$)/.test((global.location && global.location.search) || '') });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoMount);
  else autoMount();
})(window);
