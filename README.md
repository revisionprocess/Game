# Mushroom Arena (4-player snake battle)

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

Live URL (once GitHub Pages is on): `https://revisionprocess.github.io/mushroom-arena/`

## Adding it to Squarespace

**Option 1: button that opens the game in a new tab (works on every plan, best on phones)**
Add a **Button** block and link it to `https://revisionprocess.github.io/mushroom-arena/`. Tick "open in new tab".

**Option 2: game embedded in the page**
Add a **Code** block (Squarespace only runs JavaScript in Code blocks on plans that allow custom code) and paste:

```html
<div data-arena-game style="width:100%;max-width:1100px;margin:0 auto;"></div>
<script src="https://revisionprocess.github.io/mushroom-arena/arena-game.js"></script>
```

Shopify works the same way: paste the snippet into a **Custom Liquid** section, or link a button to the standalone URL.

Embed safety: all CSS is scoped under `.ag-root`, and the only global is `window.ArenaGame`. Arrow keys only control the game after the visitor clicks into it. Clicking outside the game pauses it. If the container has no height, the script gives it a responsive one. To set the size yourself, give the div a height (for example `height:80vh`).

Mounting by hand: `ArenaGame.mount(element)` returns `{ destroy() }`.

## Controls
- **Desktop:** Arrow keys or WASD to steer · Space to fire · P or Esc to pause · 1–4 to pick a color · Enter to start or play again.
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
- The last snake standing wins. **Play Again** starts the next round (the round counter is top-right).

## Changes from the original
- Full rewrite. Fixed-timestep simulation (60 Hz, snake step every 130 ms) with interpolated rendering. Pooled particles, shots and spores. Pre-rendered sprites.
- Characters are drawn in code instead of the large embedded PNGs (the file went from 460 KB to about 90 KB).
- Starting length is now **3** instead of 1, so you can fire right away.
- Shots now hit directly (2 segments) and no longer do area damage when they expire. Shots that collide cancel each other out.
- Bounces off the ring are a predictable slide instead of a backtrack.
- **Removed:** "boredom" explosions, bonus heart pickups and the loading/title splash (branding). The center ring and time-based AI aggression give the pressure instead. Either feature can be added back.
- **AI:** BFS pathfinding with flood-fill safety checks. It dodges shots, avoids longer rivals, hunts much shorter ones (any body part counts), goes for the golden mushroom and fires when a rival is in its line. Difficulty steps up with your win streak (Easy → Master). In a long match the AI gets more aggressive over time so it doesn't stall. Easy AI goes easier on the human player.
- Pauses automatically when the tab is hidden or the window loses focus.

## Still to test on real devices
- iPhone Safari by hand (automated tests emulate iPhone 13 and SE, in portrait and landscape).
- Portrait phones work, but the arena is small. Landscape plays better. A portrait-specific arena layout is the next mobile step.
- iPhone Safari doesn't support element fullscreen. "Add to Home Screen" on the standalone URL gives a full-screen experience.
- Balance: shot damage, tick speed and AI aggression are constants at the top of `src/arena-game.js`.
