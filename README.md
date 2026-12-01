# MushMash1 (4-player mushroom snake battle)

A rebuild of *MushMash: Roots*: a four-player, snake-style survival arena game. Vanilla HTML5 Canvas + JavaScript with no dependencies. The visible game has no branding.

## Play / files

| File | What it is |
|---|---|
| `docs/index.html` | **Standalone game.** One file you can open directly in a browser. GitHub Pages serves this. |
| `docs/arena-game.js` | **Embeddable script** for Squarespace, Shopify or any site. |
| `docs/embed-test.html` | Example host page showing the embed inside other content. |
| `src/arena-game.js` | Source. Edit this one, then run the build. |
| `tools/build.mjs` | Build: `node tools/build.mjs` regenerates everything in `docs/`. |
| `tests/run-tests.mjs` | Automated gameplay, mobile and embed tests: `node tests/run-tests.mjs` (needs Playwright). |

Live links:
- **Latest version (always up to date):** https://revisionprocess.github.io/MushMash1/
- **Each version, kept permanently:** `https://revisionprocess.github.io/MushMash1/vN/` (for example `/v2/`)
- **List of all versions:** https://revisionprocess.github.io/MushMash1/versions.html

To release an update, add an entry to `versions.json` and run `node tools/build.mjs`. That rebuilds the latest version and adds a new `docs/vN/` snapshot.

## Adding it to Squarespace

**Option 1: button that opens the game in a new tab (works on every plan, best on phones)**
Add a **Button** block and link it to `https://revisionprocess.github.io/MushMash1/`. Tick "open in new tab".

**Option 2: game embedded in the page**
Add a **Code** block (Squarespace only runs JavaScript in Code blocks on plans that allow custom code) and paste:

```html
<div data-arena-game style="width:100%;max-width:1100px;margin:0 auto;"></div>
<script src="https://revisionprocess.github.io/MushMash1/arena-game.js"></script>
```

Shopify works the same way: paste the snippet into a **Custom Liquid** section, or link a button to the standalone URL.

Embed safety: all CSS is scoped under `.ag-root`, and the only global is `window.ArenaGame`. Arrow keys only control the game after the visitor clicks into it. Clicking outside the game pauses it. If the container has no height, the script gives it a responsive one. To set the size yourself, give the div a height (for example `height:80vh`).

Mounting by hand: `ArenaGame.mount(element)` returns `{ destroy() }`.

## Controls
- **Desktop:** Arrow keys or WASD to steer · Space to fire · **Z** (or P / Esc) to pause and resume · 1–4 to pick a color · Enter to start or play again.
- **Touch** (switches on automatically): a D-pad for the left thumb (slide your thumb to change direction, or swipe on the arena) and a FIRE button for the right thumb.

## Rules (as implemented)
- Eat spores in your own color: +1 segment. Other colors: −1, but never below 1 and never fatal.
- Firing costs 1 segment and needs a length of at least 2. With only 1 segment the button does nothing. There is a 0.42 s cooldown.
- A shot strips **2 segments** from whoever it hits. A shot that hits a rival who is only a head costs that rival a life.
- **Collisions:** when two snakes touch (head into body, or head-on), the longer one wins. The loser loses a life, and the winner loses length equal to the loser's (never below 1, and never a life). Equal lengths: both lose a life. Each pair is resolved once per tick.
- Each snake has 4 lives. After losing one it respawns in its corner after 1.6 s, then is invincible for 2.4 s (shown by blinking and a dashed shield). While invincible it passes through others.
- **Golden mushroom** in the center: +3 segments, comes back after 20 s (a countdown ring is shown).
- **Center ring:** a symmetric ring with 4 openings. Running into it doesn't kill: you slide sideways toward the nearest opening, or reverse if you're boxed in.
- **Edges:** left and right wrap around. The top and bottom walls cost a life, except the purple gates in the middle, which wrap top↔bottom.
- The last snake standing wins.

## Rounds & difficulty
Flow: **choose a color → choose a starting round → PLAY**. The round picker (− ROUND N +) starts at Round 1. You can pick any higher round without unlocking it, and there's no maximum (hold + to count up fast, or use the arrow keys). The picker shows what that round's conditions will be.

Win a round to move on to the next one (**Next Round**). If you lose, the run is over. The Game Over screen shows the same picker, always reset to Round 1, and **PLAY** restarts with your current color. You don't have to pick it again.

A chosen starting round uses the same `roundSettings()` as natural progression. Starting on Round 5 is identical to reaching Round 5 by winning. Every new run starts from a clean state.

| Round | Boredom | Opponents | Speed (ms per step) |
|---|---|---|---|
| 1 | none | Easy | 130 |
| 2 | introduced (1 at a time, r 3.2) | Easy | 130 |
| 3 | active | Normal | 130 |
| 4 | up to 2 at once | Hard | 122 |
| 5 | up to 2 | Expert | 114 |
| 6 | up to 3 | Master | 106 |
| 7+ | bigger, more often | Legend (cap) | −8 per round, capped at 88 |

## Boredom
Storm circles appear with a countdown in the middle. As the timer runs down they pulse faster and the outline turns red. When the countdown hits zero the circle detonates:
- Any snake whose **head** is inside loses a life. This includes snakes that are briefly invincible after respawning.
- If the head got out but part of the body is still inside, that part of the body is blown off.
- Snakes outside the circle are untouched. The circle is only dangerous at the moment it detonates.

Fairness rules:
- One bomb never covers more than 20% of the arena.
- Bombs stay inside the arena and never overlap each other.
- Bombs never land on a respawn corner.
- Each round starts with a 6-second quiet period.
- The countdown is always long enough to walk out from the very center.
- When you lose a life, all active bombs are cleared.

## Tuning
Everything for round progression is in `ROUND_TUNING`, near the top of `src/arena-game.js`:

- `aiStartRound`
- `baseTickMs`, `speedStartRound`, `tickStepMs`, `minTickMs`
- `bomb.startRound`, `firstDelayMs`
- `baseIntervalMs`, `intervalStepMs`, `minIntervalMs`
- `baseRadius`, `radiusStep`, `maxAreaFraction`, `radiusJitter`
- `baseCountdownMs`, `countdownStepMs`, `minCountdownMs`, `escapeMarginMs`
- `maxActiveByRound`, `detonationMs`

AI skill levels are in the `DIFFICULTY` table. `roundSettings(round)` turns these values into the settings for each round.

## Changes from the original
- Full rewrite. Fixed-timestep simulation (60 Hz, snake step every 130 ms) with interpolated rendering. Pooled particles, shots and spores. Pre-rendered sprites.
- Characters are drawn in code instead of the large embedded PNGs (the file went from 460 KB to about 90 KB).
- Starting length is now **3** instead of 1, so you can fire right away.
- Shots now hit directly (2 segments) and no longer do area damage when they expire. Shots that collide cancel each other out.
- Bounces off the ring are a predictable slide instead of a backtrack.
- **Removed:** bonus heart pickups and the loading/title splash (branding). Boredom came back in a reworked form (see above).
- **AI:** BFS pathfinding with flood-fill safety checks. It dodges shots, avoids longer rivals, hunts much shorter ones (any body part counts), goes for the golden mushroom and fires when a rival is in its line. It avoids Boredom zones and walks out of them before they detonate. Difficulty is set by the round number. Within a single match the AI also gets more aggressive over time, so matches don't stall. The easier levels go easier on the human player.
- Pauses automatically when the tab is hidden or the window loses focus.

## Still to test on real devices
- iPhone Safari by hand (automated tests emulate iPhone 13 and SE, in portrait and landscape).
- Portrait phones work, but the arena is small. Landscape plays better. A portrait-specific arena layout is the next mobile step.
- iPhone Safari doesn't support element fullscreen. "Add to Home Screen" on the standalone URL gives a full-screen experience.
- Balance: shot damage, tick speed and AI aggression are constants at the top of `src/arena-game.js`.
