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
- **Desktop:** Arrow keys or WASD to steer, including **turning straight around**. Space fires. **Z** (or P / Esc) pauses and resumes. **N** moves on to Phase 2 after you chose "Continue playing". 1–4 picks a color, and Enter starts or plays again.
- **Touch** (switches on automatically): a D-pad for the left thumb (slide your thumb to change direction, or swipe on the arena) and a FIRE button for the right thumb.

## Setup
**Choose a color → difficulty (EASY · MEDIUM · HARD; Medium is the default) → starting phase (− PHASE N +; Phase 1 is the default) → PLAY.**
The Game Over screen has the same difficulty slider (it keeps your last choice) and the phase picker (always back at Phase 1). PLAY restarts with the same color.
Starting on a higher phase uses exactly the settings you'd have if you'd played up to it, and every new game starts from a clean state.

## Phases
| Phase | What happens |
|---|---|
| 1 – Growth | No center ring, no Boredom, passive rivals that never shoot at or hunt you. Collect **10** of your spores. Then the game pauses and shows **PHASE 1 COMPLETE**: *Enter Phase 2* or *Continue playing*. If you continue, a **PHASE 2 ▸** button (or N) is there whenever you're ready. |
| 2 – Competition | The stone ring (the "cornucopia") rises around the center, cell by cell as each spot becomes free. Rivals get a little bolder. |
| 3 – Boredom | Boredom storms start: one at a time, a 6 s countdown, small circles. |
| 4+ | Everything ramps smoothly: rival skill, speed, and bomb frequency, size, count and countdown. |

- **Phase goal** (shown top-right next to the phase number): collect your own-color spores. Phase 1 needs 10, Phase 2 needs 12, then +2 per phase up to 40. The full moon counts as 3.
- Being the last snake standing also completes a phase.
- Your length and lives carry over between phases. Eliminated rivals return with full lives at the start of each phase.
- You get +1 life every 5 phases (max 6).
- The game ends when you run out of lives.

Intended feel (bands shown in the phase picker):
- Phases 1–3: Gentle
- Phases 4–6: Rising
- Phases 7–10: Challenging
- Phases 11–15: Difficult
- Phases 16–20: Brutal
- Phases 21–25: Relentless
- Phases 26+: Legendary

Rival skill keeps rising until Phase 30, then holds.

## Rules
- Eat spores in your own color: +1 segment. Other colors: −1, but never below 1 and never fatal.
- Firing costs 1 segment and needs a length of at least 2. With only 1 segment the button does nothing. A shot strips 2 segments from whoever it hits, or costs a life if the target is only a head.
- **Collisions:** the longer snake wins. The loser loses a life, and the winner loses length equal to the loser's (never below 1). Equal lengths: both lose a life.
- **Turning around:** the head walks back along its own body, which folds behind it and then straightens out. You don't lose, gain or skip any segments, and you can't crash into yourself while doing it.
- **Full moon** (center): +3 length. It comes back 20 s after someone takes it.
- **Golden mushroom** (appears at random safe spots every ~24 s and fades after 12 s): **8 s of immunity**.
  - Rivals and Boredom can't hurt you.
  - Shots bounce off.
  - You win every bump at no cost.
  - A rainbow shimmer and a ring around your head count down your immunity, and both flicker in the last 2 seconds.
  - Walls and running into yourself still count.
- **Boredom:** storm circles with a countdown. When one detonates, a snake whose head is inside loses a life, and any body part still inside is blown off. Immunity and the brief shield after respawning both protect you.
  - Bombs never cover more than 20% of the arena, never overlap, and never land on a respawn corner.
  - The countdown always leaves time to walk out from the center.
  - All active bombs clear when you lose a life.
- **Edges:** left and right wrap around. The top and bottom walls cost a life, except the purple gates, which wrap top↔bottom.

## Tuning
Every balance value is in the **`BALANCE`** block near the top of `src/arena-game.js`:

| Area | Settings |
|---|---|
| Phase goals | `phase1Goal`, `phaseGoalBase` / `Step` / `Max` |
| Phase features | `ringFromPhase`, `bombsFromPhase`, `phase1PassiveAI` |
| Between phases | `reviveRivalsEachPhase`, `lifeBonusEveryPhases`, `maxLives` |
| Difficulty modes | `modes.easy` / `medium` / `hard`: `phaseScale` (how fast pressure grows), bomb countdown and interval multipliers, top speed, golden mushroom frequency |
| Rival strength | `curvePhases`, `curveExponent`, `aiFrom` → `aiTo` (aggression, shooting, dodging, how far they'll chase the golden mushroom), `aiRampEveryMs`, `aiRampMax` |
| Speed | `baseTickMs`, `gentlePhases`, `tickStepMs` |
| Boredom | the `bomb.*` group: interval, radius, 20% cap, countdown, max at once |
| Power-ups | `moon.growth`, `moon.respawnMs`, `golden.intervalMs`, `golden.lifetimeMs`, `golden.immunityMs`, `golden.warnMs` |
| Look | `headScale` |

`roundSettings(phase, mode)` turns these values into the settings for one phase. Both natural progression and a chosen starting phase use it.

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
