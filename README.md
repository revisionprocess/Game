# MushMash1 (4-player mushroom snake battle)

A rebuild of *MushMash: Roots*: a four-player, snake-style survival arena game. Vanilla HTML5 Canvas + JavaScript with no dependencies. The visible game has no branding.

## Play / files

| File | What it is |
|---|---|
| `docs/index.html` | **Standalone game.** One file you can open directly in a browser. GitHub Pages serves this. |
| `docs/arena-game.js` | **Embeddable script** for Squarespace, Shopify or any site. |
| `docs/embed-test.html` | Example host page showing the embed inside other content. |
| `src/arena-game.js` | Source. Edit this one, then run the build. |
| `assets/` | The supplied artwork and audio, unchanged (6 folders). The build publishes them to `docs/assets/`. |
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
- **Desktop:** Arrow keys or WASD to steer, including turning straight around. **Space** uses power-ups (see below). Without one it does nothing. **ENTER** moves to the next phase once you've reached the goal. **Z** (or P / Esc), or the PAUSE button under the arena, pauses and resumes. 1–4 picks a color.
- **Touch** (switches on automatically): a D-pad for the left thumb (or swipe the arena) and an **ACTION** button for the right thumb (same as Space). To move on, tap the bouncing **PHASE COMPLETE** banner or the **NEXT PHASE ▸** button under the arena.

## Artwork & audio (assets/)

**Folders**

| Folder | Used for |
|---|---|
| `01 - Characters` | Red / Yellow / Blue / Green heads: in-game heads, color picker, HUD |
| `02 - Mushroom Power-Ups` | A–D power-ups on the board and in the inventory |
| `03 - Screens` | Loading screen and Game Over screen, shown on their own with all text and buttons placed outside them |
| `04 - Background Music` | Ode to Joy, one continuous loop for the whole session |
| `05 - Power-up Sound Effects` | A–D sounds: on pickup and on use. C also plays on every shot fired |
| `06 - Spore Collection Sound Effects` | Played for each of your own-color spores |

- **Golden key:** the Phase 10 treasure is drawn in code (`keySprite`), so no extra asset file is needed.

**Music:** Ode to Joy is a **phase introduction only**. It plays once from the beginning at 25% when:
- Phase 1 starts (including RESTART)
- you press ENTER into the next phase
- the hidden shortcut starts Phase 10

It finishes on its own and then the game is silent. Rules:
- **Menus are silent.** That covers the loading screen, character selection, Game Over and spectating.
- **Losing your last life stops it immediately.**
- **Pause** holds its position, and **resume** continues it.
- **Advancing mid-song** restarts it, and only ever one copy plays.
- **Never restarts it:** spores, power-ups, losing a life, eliminations or reaching the goal.
- **Music toggle:** OFF pauses the current play-through, and ON resumes it if it hadn't finished.
- **Settings:** `AUDIO_CFG.musicVolume.playing`, `musicTrim`.

**Audio buttons** (bottom left, next to Pause): ♪ music and 🔊 sound effects switch on and off independently. The choice is saved in the browser.

## Opening, Game Over & spectating
**Loading screen → Enter → choose your mushroom → Enter → Phase 1.**

- **Loading screen:**
  - Your artwork stands alone.
  - **PRESS ENTER TO CONTINUE** pulses beneath it once the game is ready ("TAP TO CONTINUE" on touch).
  - Arrow keys do nothing here.
- **Character selection:**
  - Click or tap a mushroom (or press 1–4) to **select** it. It's highlighted and marked SELECTED.
  - Then **PRESS ENTER TO BEGIN**, or tap it on phones.
  - A compact controls line sits under the picker: Arrow keys / WASD — move · Space — power-up · Z — pause · Enter — next phase. Touch screens show touch equivalents.
  - Each step needs its own Enter.
- **Game Over:**
  - Your Game Over artwork, with nothing drawn over it.
  - Then your score and the phase you reached, then **one** saying, which stays the same.
  - Then three options:
    - **RESTART** — Phase 1, same mushroom.
    - **CHOOSE COLOR** — back to the loading screen.
    - **WATCH** — spectate the rest of the competition. It's disabled when nobody is left to watch.
- **Spectating:**
  - The sayings rotate below the board every 3 s.
  - When the competition ends you're taken back to the loading screen. It doesn't start a new game on its own.
- *(Developer note, not shown in the game:)* there are hidden shortcuts on the character-selection screen, used after a mushroom is selected. They're all defined in one table, `SECRET_CODES` (keys, starting phase, optional starting power-ups); add an entry to add another. One goes straight to Phase 10. The other starts a normal Phase 1 with one each of A, B, C and D in the player's inventory (used in order with Space, one use each; rivals get nothing). Each lasts only for the game it started: Restart and new games are normal, the powers are never refilled, and nothing is saved.

## Phases & scoring
There are exactly 10 phases. Each one has its own spore goal, and its counter starts at 0:

| Phase | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| Spore goal | 15 | 30 | 45 | 60 | 75 | 90 | 105 | 120 | 135 | 150+ (endless) |

- **Screen layout** (everything sits outside the arena):
  - Top: **PHASE** on the left, your **LIVES** (big hearts) on the right, and in the center each opponent's lives as small dots in its color. A lost life leaves an empty dot. A ★ timer appears next to your hearts while you're invincible.
  - Below the arena, in the center: the **power-up inventory**. It shows the active ability with its time left, then your stored power-ups in pickup order, with a "PRESS SPACE TO USE" or "TAP ACTION" hint. It shows "NO POWER-UPS" when empty.
  - Below the arena: the **PAUSE** button on the left (it turns into RESUME while paused) and the big **spore counter** on the right, with **GOAL: 25** under it. In Phase 10 it says **UNLIMITED** instead.
- **The spore counter** is its own number, separate from your length.
  - Every phase starts it at 0.
  - Each of your own-color spores adds exactly 1.
  - Taking a rival's life yourself adds **+5** (a bump you win, a shot, or an immune smash). Ties and lives lost to Boredom or to other rivals give nothing.
  - The full moon adds **+5** (and +3 length).
  - Losing segments or a life never lowers it.
  - It stops at the goal until you advance. In Phase 10 it keeps counting past 150 (the counter shows **GOAL: 150+**).
- Your **total score** (every own-color spore in the game) is kept separately and shown on the Game Over screen.
- Wrong-color spores count toward neither.
- **Rival lives** show as small dots in the rival's color above its head, one per life.
- **Two ways to complete a phase:** reach the spore goal, **or** eliminate all three opponents (every one of their lives). Either one shows the same banner.
- Reaching the goal **doesn't** move you on and doesn't pause the game. A bouncing **PHASE N COMPLETE! / PRESS ENTER TO ADVANCE** banner appears, and you can press ENTER whenever you like, or keep playing and scoring.
- Moving on:
  - increases the phase
  - resets the spore counter to 0
  - starts a **fresh battle**: all four players go back to their home corners at starting length (3) with full lives (4), and active bombs, B traps and shots clear
  - keeps your total score
  - raises the difficulty
- **Phase 10 is the final, endless phase, and it's set in the Red Castle.** The castle has two red walls with corner towers, an 11×11 footprint and 2-cell corridors. The outer entrance is at the bottom and the inner opening is at the top, so you go around to reach the 3×3 chamber holding the **golden key** (+3 length, +100 points, respawns after 20 s with a countdown ring, glows and bobs). Its shape is set by `CASTLE_CFG` (layers, entrance sides, opening width; corridor width and chamber size follow from them).
- In Phase 10 a one-time **FINAL PHASE / SURVIVE AS LONG AS YOU CAN** message appears, and Boredom and rivals keep intensifying every 45 s. There is no Phase 11.
- **Phase 10 waves:** eliminating all three rivals in Phase 10 doesn't end anything. After 5 s they return to their corners with **full lives** as a new wave ("WAVE 2", "WAVE 3"… on screen and next to the phase number). Each wave they're smarter (hunting, shooting, dodging, seeking power-ups, moved 3 steps up the difficulty curve until it tops out) and start 2 segments longer (up to 15). Each of their lives you take still gives +5. Speed and Boredom are not affected by waves. A new game starts back at wave 1.
- What each phase introduces:
  - Phase 1: no ring, passive rivals.
  - Phase 2: the stone ring rises.
  - Phase 3: Boredom storms start.
  - After that, rivals, speed and Boredom ramp up every phase.
- **An opponent with 0 lives stays out for the rest of the phase.** No respawn and no replacement. Everyone comes back when you start the next phase. Boredom and the other hazards keep running while you finish up.
- The game ends when you run out of lives.

## Rules
- Eat spores in your own color: +1 segment. Other colors: −1, but never below 1 and never fatal.
- **Shooting is only possible during Free Fire (C), and it's free.** It doesn't cost length or points.
  - A **body hit severs** the target where it was hit. It keeps its head and the segments before the hit, and the struck segment and everything behind it are **destroyed for good** (a quick pop in its color, no spores left behind), so it has to rebuild from normal spores. A hit near the head takes off much more than a hit near the tail. Score already earned is never taken away.
  - A body hit never costs a life. A **head hit** costs a life (+5 if it was your shot).
  - Each shot can only hit once.
- **Collisions:** the longer snake wins. The loser loses a life, and the winner loses length equal to the loser's (never below 1). Equal lengths: both lose a life.
- **Turning around:** the head walks back along its own body, which folds behind it and then straightens out. You don't lose, gain or skip any segments, and you can't crash into yourself while doing it.
- **Full moon** (center): +3 length. It comes back 20 s after someone takes it.
- **Power-up mushrooms** are white with a gold rim and a big letter. They appear at random safe spots about every 27 s, up to 2 at a time, and fade after 14 s. Picking one up only **stores** it (up to 6). Space uses them one at a time, in order:
  - **A – Invincibility** (8 s): rainbow shimmer. Rivals, shots and Boredom can't hurt you, and you win every bump at no cost. Walls and running into yourself still count.
  - **B – Bomb Trap:** Space sets a trap in your color where you are: a bomb inside a 3.2-cell circle. It has no timer and stays armed for the rest of the phase (in Phase 10, until it's triggered or the game ends), even if you lose a life or are out and spectating. You and anything your color are always safe inside it. When a vulnerable rival's head enters the circle it explodes once: that rival loses a life, body parts of other rivals inside are blown off (as with Boredom), the owner gets +5 per life the player takes, and the trap disappears. Invincible rivals pass through without setting it off. You can have any number of traps, they can overlap, and one exploding never sets off another. Rivals use B the same way (they set traps down away from others). They try to avoid other colors' traps but sometimes miss one, more often in early phases. Advancing to the next phase, a new game, Restart, Choose Color and returning to the title clear all traps; reaching the goal doesn't.
  - **C – Free Fire** (10 s): tap Space to shoot. Shots are free and sever where they hit.
  - **D – Speed Boost** (8 s): hold Space to move 1.8× faster.
  - While A, C or D is running, Space controls that ability and never uses the next stored one.
  - Stored power-ups carry over into the next phase. Active ones end when the phase changes or you lose a life.
  - Rivals collect power-ups too. They use A, C and D right away and save B until someone gets close. Rivals can only shoot during Free Fire as well.
- **Hearts:** a rare heart in one player's color appears about every 75 s and lasts 15 s. Only that player can take it, and it gives **+1 life**, even above 4. It doesn't change length or points. Each new phase still resets everyone to 4 lives.
- **Boredom:** storm circles with a countdown. When one detonates, a snake whose head is inside loses a life, and any body part still inside is blown off. Immunity and the brief shield after respawning both protect you.
  - Bombs never cover more than 20% of the arena, never overlap, and never land on a respawn corner.
  - The countdown always leaves time to walk out from the center.
  - All active bombs clear when you lose a life.
- **Edges:** left and right wrap around. The top and bottom walls cost a life, except the purple gates, which wrap top↔bottom.

## Tuning
Every balance value is in the **`BALANCE`** block near the top of `src/arena-game.js`:

| Area | Settings |
|---|---|
| Phases & points | `phaseGoals` (phases 1–9), `finalPhase`, `finalPhaseTarget`, `killPoints`, `moonPoints` |
| Phase features | `ringFromPhase`, `bombsFromPhase`, `phase1PassiveAI` |
| Between phases | `resetPlayersEachPhase`, `rivalReturnMs` |
| Difficulty curve | `phaseWeight` (how far each phase moves along the curve), `curvePhases`, `curveExponent`, `aiFrom` → `aiTo` |
| Endless Phase 10 | `finalRampEveryMs`, `finalRampStep`, `finalRampMax` |
| Phase 10 waves | `finalWaves` (`returnDelayMs`, `aiStepsPerWave`, `extraLengthPerWave`, `maxStartLength`) |
| Rival boldness within a phase | `aiRampEveryMs`, `aiRampMax` |
| Speed | `baseTickMs`, `gentlePhases`, `tickStepMs`, `minTickMs` |
| Spores | `spores.max`, `start`, `spawnMs`, `lifeMs` |
| Boredom | the `bomb.*` group |
| Power-ups | `moon.*`; `powerups.*` (`intervalMs`, `lifetimeMs`, `maxOnBoard`, `weights`, `inventoryMax`); `abilities.A/B/C/D` (durations, trap radius and `awareRollMs`, `speedFactor`, `costsSegment`, `cooldownMs`), `abilities.activationLockMs`; `hearts.*` |
| Look | `headScale` |
| Assets & castle | `ASSET_FILES` (file mapping), `LOADING_MS` (0 = wait for Enter), `CASTLE_CFG` (center = reward spot, layers, entrance sides, opening width, wall thickness), `BALANCE.goldenWhite` (growth, points, respawn) |
| Audio | `AUDIO_CFG` (music volume per screen, fade time, loop points, effect volumes, max overlapping voices, preferences key) |
| Sayings | `WISDOM` (the list), `WISDOM_ROTATE_MS`, `WISDOM_FADE_MS` |

`roundSettings(phase)` turns these values into one phase's settings. Both natural progression and a chosen starting phase use it.

## Changes from the original
- Full rewrite. Fixed-timestep simulation (60 Hz, snake step every 130 ms) with interpolated rendering. Pooled particles, shots and spores. Pre-rendered sprites.
- Characters are drawn in code instead of the large embedded PNGs (the file went from 460 KB to about 90 KB).
- Starting length is now **3** instead of 1, so you can fire right away.
- Shots now hit directly (2 segments) and no longer do area damage when they expire. Shots that collide cancel each other out.
- Bounces off the ring are a predictable slide instead of a backtrack.
- **Removed:** bonus heart pickups and the loading/title splash (branding). Boredom came back in a reworked form (see above).
- **AI:** BFS pathfinding with flood-fill safety checks. It dodges shots, avoids longer rivals, hunts much shorter ones (any body part counts), grabs power-ups (shooting only during its own Free Fire). It avoids Boredom zones and walks out of them before they detonate. Difficulty is set by the round number. Within a single match the AI also gets more aggressive over time, so matches don't stall. The easier levels go easier on the human player.
- Pauses automatically when the tab is hidden or the window loses focus.

## Still to test on real devices
- iPhone Safari by hand (automated tests emulate iPhone 13 and SE, in portrait and landscape).
- Portrait phones work, but the arena is small. Landscape plays better. A portrait-specific arena layout is the next mobile step.
- iPhone Safari doesn't support element fullscreen. "Add to Home Screen" on the standalone URL gives a full-screen experience.
- Balance: shot damage, tick speed and AI aggression are constants at the top of `src/arena-game.js`.
