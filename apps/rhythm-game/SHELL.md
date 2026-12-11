# Rhythm game shell (落拍)

The UI of the rhythm game: two layouts (a **drum line** and a perspective **highway**), each in two themes (深夜道路 night road, 紙雕立體 papercraft), plus the start, pause, calibration and results screens and a small timing readout. It **draws what it is told and emits what the user clicks**. It makes no sound, holds no AudioContext, imports no audiorective package, schedules nothing, judges nothing, keeps no game clock and does not read gameplay keys. All of that is the engine's job (`src/engine/`, the app).

```ts
import { createShell } from "./shell";
const shell = createShell(document.getElementById("root")!);
const off = shell.on("start", ({ layout, theme }) => engine.start(layout)); // returns unsubscribe
shell.destroy();
```

`src/main.ts` mounts the shell and has a marked place for the engine wiring. The container gets class `rg` and is filled with the whole page (position: fixed, full window). The CSS is plain global CSS (`src/shell/styles.css`, it also styles `html, body`). Fonts come from Google Fonts via `index.html` (Barlow Condensed, Noto Sans TC, Fredoka, LXGW WenKai TC); keep that link. All UI text is Traditional Chinese.

**The shell must not be edited by the engine's authors.** If it lacks something, work around it outside and log it.

## The one rule about time

The engine calls `shell.draw(nowSeconds)` once per animation frame. `nowSeconds` is **the time the listener is hearing right now, on the same clock the chart's `time` values use** (the engine's choice of clock; the shell only needs both to be the same). The shell turns `note.time - now` into a position. It never reads a clock for this.

The shell does use `performance.now()` for purely cosmetic decay: the judgement pop, particles, drum squash springs, key-press flashes, the combo sign wobble, the hit animation of a marked note (160 ms). None of it affects where a note is drawn, the beat, the scrolling road or the progress bar. When the game is paused, those effects still finish; the scene itself freezes because the engine passes the same `now`.

## Time to position

Both layouts draw in a 1440 x 900 design space and scale to the window. Screen px = design px scaled as below. `debugNoteScreenPos` returns screen px (CSS px, origin at the viewport's top-left, the canvas fills the viewport).

### Drum

```
SC  = min(W/1440, H/900)            uniform scale, centred:  OX = (W - 1440*SC)/2,  OY = (H - 900*SC)/2
PPS = (1440 - 232 + 90) / 1.7       = 763.5294 design px per second  (SHOW = 1.7 s of chart ahead of the drum)
x   = 232 + (note.time - now) * PPS     y = 476          (design px)
screen X = OX + x*SC                    screen Y = OY + y*SC
```

At `now === note.time`: x = 232, y = 476, the centre of the drum, the strike target. Notes are drawn while `-120 <= x <= 1640` (about 0.46 s after the strike point to 1.84 s before it). A note that was not marked keeps rolling left past the drum. A note marked `hit` is drawn pinned on the drum for 160 ms (growing/fading) and then disappears; marked `miss` it keeps rolling, dimmed to 28 %.

### Highway

```
F  = min(H/900, W/1100)             ox = W/2 - 720*F      oy = H - 900*F          (bottom-anchored, centred)
dt = note.time - now                (seconds until the note reaches the strike line; negative = past it)
s  = 1 / (1 + 7 * clamp(dt, -0.2, 4) / 1.6)       perspective scale: 1 at the strike line, 0.125 at dt = 1.6 s (horizon side)
Y0 = 300                            horizon (design y)
YS = 760 (night) | 774 (paper)      strike line (design y)
lw = 0.76667 * (YS - Y0) / 2.5      one lane's width at the strike line (night 141.07, paper 145.0)
y  = Y0 + (YS - Y0) * s
x  = 720 + (lane - 2) * lw * s      (lane 0..4, lane 2 is the road's centre)
screen X = ox + x*F                 screen Y = oy + y*F
```

At `now === note.time`: s = 1, so the note's centre is at `(720 + (lane-2)*lw, YS)`, the strike target of its lane. A tap is drawn from `dt = 1.6` s (fading in over the first 1/6 of that) until `dt = -0.19`; the note's card is `lw*s*0.7` (night) or `lw*s*0.72` (paper) wide. The strike bar is drawn under the notes, so a note sitting exactly on the line is visible.

A hold (`duration > 0`) also draws a body: a quad from the head's `s(dt)` back to the tail's `s(time + duration - now)`, in the lane. It is drawn until `time + duration - now < -0.19`. Marked `hit`, the head disappears and the body stays, lit, pinned at the strike line, until its tail passes; marked `miss` (including a hold dropped early) head and body dim to 35 %.

Pixel check done for this shell (1440 x 900, dpr 1): the drawn note's bounding-box centre against the formula was within 0.5 px in both layouts, at several `dt`, including `dt = 0` on the strike line.

### Beat decoration

`shell.setTempo(bpm, firstBeatTime)`; the beat phase is `frac((now - firstBeatTime) / (60 / bpm))`, 0 on the beat. Lamp pulses, hill sway, sun pulse, beat ticks on the drum road and the pulsing drum all derive from it and `now`. Without a tempo there is no pulse (0). The drum's road dashes and the highway's dashes/lamps stream with `now`, so they stop when the engine stops advancing `now`.

## Methods

Setters never emit events. Events come only from the user's clicks (and the T and Esc keys).

### Mount and choose

| method                     | what it does                                                                                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `createShell(root)`        | Mounts into `root`, returns `shell`. Draws once at `now = 0` so it is never blank. Reads the remembered layout/theme from `localStorage` (`rg-layout`, `rg-theme`; every access is in try/catch). Defaults: drum, night. |
| `shell.getState()`         | `{ layout, theme, phase, paused }`. `phase` is `"start" \| "calibrate" \| "play" \| "paused" \| "results"`. Read it right after mount: the remembered choice may differ from the default.                                |
| `shell.setLayout(l)`       | `"drum" \| "highway"`. Switches instantly, keeps all game state (marks, score, combo, chart, tempo) and redraws at once with the last `now`. Remembered. No event.                                                       |
| `shell.setTheme(t)`        | `"night" \| "paper"`. Same rules. No event.                                                                                                                                                                              |
| `shell.on(event, handler)` | Subscribe, returns an unsubscribe function. A handler that throws is logged and does not break the shell.                                                                                                                |
| `shell.destroy()`          | Removes listeners and DOM.                                                                                                                                                                                               |

### Chart and frame

| method                                       | what it does                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell.setChart(notes, layout?)`             | Stores the notes for `layout` (default: the active layout), sorted by time. The shell keeps **one chart per layout**, so the engine can set both once and a layout switch needs no new call. Replaces that layout's previous chart. Does not clear marks.                                                              |
| `shell.setTempo(bpm, firstBeatTime)`         | See beat decoration. `bpm <= 0` clears it.                                                                                                                                                                                                                                                                             |
| `shell.draw(nowSeconds)`                     | Draws one frame of the active layout at that time. Call every `requestAnimationFrame`, in every phase (the start, calibration, pause and results screens are overlays on this canvas; at rest pass a constant). The shell also redraws by itself with the last `now` on layout/theme change, resize and font load.     |
| `shell.markNote(id, "hit" \| "miss")`        | Marks a note judged. `hit` hides it (drum: 160 ms hit animation on the drum; highway hold: body stays lit until its end). `miss` dims it. Marks are keyed by `id` across both charts: if both charts use the same id for the same note, one mark serves both layouts.                                                  |
| `shell.debugNoteScreenPos(id, now, layout?)` | For verifiers. Returns `{ id, layout, x, y, targetX, targetY, errPx, inRange }` in screen px for the note with that id in that layout's chart (default: active) as drawn at `now`, or `null`. `errPx` is the distance to the strike target; it is 0 at `now === note.time`. It uses the same functions as the drawing. |
| `shell.reset()`                              | Clears marks, score, combo, progress, judgement, countdown, pressed keys, energy and running effects. Keeps chart, tempo, layout, theme, readout. Called by the shell itself on `start`, `restart`, `menu` and `showStart()`.                                                                                          |

Note shapes (one `id` per note, unique within a chart, number or string; `time` in seconds on the engine's clock):

```ts
type DrumNote = { id; time; type: "centre" | "rim"; big?: boolean }; // centre: keys F / J, rim: keys D / K, big: both keys of that type
type HighwayNote = { id; time; lane: number /* 0..4 = keys D F J K L */; duration?: number /* seconds; > 0 makes a hold */ };
```

Fields that do not belong to the layout are ignored, so one array may carry both. A note outside the drawn range simply is not drawn.

### Feedback

| method                                                  | what it does                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell.showJudgment({ kind, offsetMs?, text? })`        | `kind`: `"perfect" \| "good" \| "miss" \| "wrong"`. Only the latest shows (about 0.9 s). `offsetMs` signed, negative = early, shown as 早/晚 n ms; omit it for `miss`. `wrong` (drum: pressed the wrong type) shows `text` (default 按錯鍵). Labels follow the layout: drum 完美/好/漏拍, highway 完美/良好/失誤. A `miss` also flickers the drum's lamps.                                                |
| `shell.setCombo(n)`                                     | The combo sign (shown from 2). It pops when `n` rises, drops in when it first reaches 2 and celebrates on every multiple of 10 (and fires a confetti/spark burst on the highway). `n = 0` hides it.                                                                                                                                                                                                       |
| `shell.setScore(n)`                                     | Score display (drum night: 6-digit odometer; highway: odometer / paper card; drum paper: a small line, which the mockup lacked). 6 digits max.                                                                                                                                                                                                                                                            |
| `shell.setProgress(p)`                                  | 0..1 progress bar at the top (drum) or bottom (highway).                                                                                                                                                                                                                                                                                                                                                  |
| `shell.setCountdown(text \| null)`                      | Big text for the lead-in (準備 / 就位 ...). `null` clears it.                                                                                                                                                                                                                                                                                                                                             |
| `shell.hitFx(laneOrType, { kind?, big? })`              | Hit effects. Drum: `"centre"` or `"rim"` (sparks / confetti, drum flash, screen shake, lamp flicker, combo-tag sway); `big` makes it bigger, `kind: "good"` smaller than the default `"perfect"`. Highway: a lane `0..4` (lane beam, strike flare, particles, ring). Ignored if the target does not fit the active layout.                                                                                |
| `shell.keyDown(keyId, { big? })` / `shell.keyUp(keyId)` | Key-panel visuals. `keyId` is the letter (`"D" "F" "J" "K"` on the drum, `"D" "F" "J" "K" "L"` on the highway), case-insensitive; unknown ids are ignored. On the drum, `keyDown` also squashes the drum (F/J: head, D/K: rim wobble) and sends a ripple, so call it for every press, hit or not; pass `big` when the press is part of a big note. On the highway it lights the lane. Nothing is emitted. |
| `shell.setEnergy(level, active)`                        | The headlight (night) / paper-flower (paper) energy meter of the highway. See "Dropped or changed". `level` 0..1; `active` turns the bloom look on (lit road, sun rays, confetti rain). The meter appears only after the first call.                                                                                                                                                                      |

### Screens

| method                    | what it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `shell.showStart()`       | Back to the start screen (calls `reset()`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `shell.setPaused(paused)` | Shows or hides the pause overlay without emitting (use it for "tab hidden pauses the game"). Only acts when the phase is `play` / `paused`.                                                                                                                                                                                                                                                                                                                                                                                          |
| `shell.showResults(r)`    | `r = { perfect, good, miss, maxCombo, offsetsMs: number[], score? }`. Shows the results card: counts, max combo, score (when given), an early/late histogram (20 bins of 10 ms from -100 to +100, perfect band highlighted, dashed lines at +-40 ms; offsets outside are clamped into the end bins), mean and sigma (population standard deviation) of `offsetsMs`, styled per theme. Buttons: 再玩一次 -> `restart`, 回到開始 -> `menu`. Does not reset the score display, so call `setScore` first if you want it behind the card. |
| `shell.setReadout(rows)`  | `rows: { label, value }[]`. Fills the collapsible 時間實測 panel (drum: bottom right; highway: bottom left). Replaces all rows each call; an empty array hides the panel. The shell measures nothing itself. Call it at a few Hz.                                                                                                                                                                                                                                                                                                    |

### Calibration

The calibration card is opened by the start screen's 校準延遲 button. It has two tabs: 聽覺校準 (a click track; the engine plays it) and 視覺校準（選用） (a flash). The shell never knows what a tap is: the engine reads the key. The card tells the player to **press the space bar**, so the engine must accept Space for calibration taps (it may accept more).

| method                                            | what it does                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell.setCalibrationStatus(text)`                | One line on the card (e.g. "準備中…", "第 3 / 8 下").                                                                                                                                                                                                                                                                 |
| `shell.calibrationTap(index, offsetMs)`           | Shows tap `index` (0..7) with its signed offset, positive = the player was late. The card switches to "running" if it was not.                                                                                                                                                                                        |
| `shell.calibrationResult({ medianMs, spreadMs })` | Shows the result (median offset and spread) and the 套用 / 重試 buttons.                                                                                                                                                                                                                                              |
| `shell.visualFlashAt(timeSeconds)`                | Visual step: a disc in the upper centre of the canvas lights from `now >= timeSeconds` until `timeSeconds + 0.12` (as seen by `draw(now)`). It is drawn on the same canvas path and with the same `now` as the notes, so measuring against it measures the note-drawing path. Keep calling `draw` during calibration. |

Flow: the user clicks 開始校準 -> `calibrate:start` -> engine plays the click track, reads 8 taps, calls `calibrationTap` for each and `calibrationResult` -> the user clicks 套用 (`calibrate:apply` with the result, the card returns to idle with "已套用") or 重試 (`calibrate:retry`: the shell empties the taps and shows "running"; the engine treats it as a fresh start, **the shell does not also emit `calibrate:start`**). 取消 while running -> `calibrate:cancel`. 返回 leaves the card and emits nothing. The visual tab is identical with the `visual-calibrate:*` events and `visualFlashAt` in place of a click.

## Events

`shell.on(event, handler)`. Payloads are plain objects.

| event                     | fires when                                                                              | payload                                           |
| ------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `start`                   | the user clicked 開始. The shell has already reset itself and entered `play`.           | `{ layout, theme }`                               |
| `pause`                   | the 暫停 button or Esc during play. The shell has already shown the overlay.            | `{}`                                              |
| `resume`                  | 繼續 or Esc while paused. The overlay is already gone.                                  | `{}`                                              |
| `restart`                 | 重新開始 (pause card) or 再玩一次 (results). The shell reset itself and entered `play`. | `{}`                                              |
| `menu`                    | 回到開始 (pause card or results). The shell reset itself and shows the start screen.    | `{}`                                              |
| `layout`                  | the user chose a layout (start screen or the 版面 button). Already applied.             | `{ layout }`                                      |
| `theme`                   | the user chose a theme (start screen, the 主題 button or the T key). Already applied.   | `{ theme }`                                       |
| `calibrate:start`         | 開始校準 on the audio tab                                                               | `{}`                                              |
| `calibrate:apply`         | 套用 on the audio tab                                                                   | `{ medianMs, spreadMs }` (as the engine reported) |
| `calibrate:retry`         | 重試 on the audio tab                                                                   | `{}`                                              |
| `calibrate:cancel`        | 取消 while audio taps are running                                                       | `{}`                                              |
| `visual-calibrate:start`  | 開始視覺校準                                                                            | `{}`                                              |
| `visual-calibrate:apply`  | 套用 on the visual tab                                                                  | `{ medianMs, spreadMs }`                          |
| `visual-calibrate:retry`  | 重試 on the visual tab                                                                  | `{}`                                              |
| `visual-calibrate:cancel` | 取消 while visual taps are running                                                      | `{}`                                              |

Emitting is optimistic (the UI has already changed). The shell has no rollback: if the engine cannot honour an event, put the UI back with the setters (`setLayout`, `setTheme`, `setPaused`, `showStart`).

## What the shell listens to

Only its own UI: mouse clicks on its buttons, **T** (toggle the theme) and **Esc** (pause / resume), the latter two ignored with Ctrl/Cmd/Alt held, on key repeat, and while typing in an input. Everything else is the engine's. A button blurs itself after a click, so Space / Enter after a click do not re-press it. The shell never calls `preventDefault`, so the engine may do so for its own keys (D F J K L, Space).

## What the shell does NOT do

- **Audio**: no AudioContext, no sound, no click track, no hit sounds, no latency measurement. The readout panel only displays rows the engine gives it.
- **Clock and scheduling**: no game time, no tempo clock, no timers that move notes. It draws at the `now` it is passed.
- **Input**: no gameplay key listener, no key-to-lane or key-to-type mapping (suggested: D F J K L = lanes 0..4 on the highway; F and J = `centre`, D and K = `rim` on the drum), no `event.timeStamp` handling, no pointer input on the canvas.
- **Judging**: no windows, no combo or score logic, no big-note or hold bookkeeping, no energy logic. It shows the judgement, combo and score it is given.
- **Visibility**: it does not listen to `visibilitychange`; the engine pauses and calls `setPaused(true)`.

## A minimal wiring, in words

At startup the engine reads `getState()` to learn the remembered layout and theme, builds its song and derives **both** charts from one note list, and calls `setChart(drumNotes, "drum")`, `setChart(highwayNotes, "highway")` and `setTempo(120, firstBeatTime)`. It starts a `requestAnimationFrame` loop that calls `shell.draw(t)` every frame, where `t` is the audio-clock time the listener hears now (outside play it may pass a constant). It subscribes to `start`: create the audio context if needed (a click is a user gesture), schedule the song from a start time, begin the lead-in (`setCountdown`), and listen for the gameplay keys. On each key event it maps the key to a lane or type, converts `event.timeStamp` to the audio clock, judges against the chart, and then tells the shell: `keyDown`, `markNote`, `showJudgment`, `hitFx`, `setCombo`, `setScore`; on key up, `keyUp`. Each frame it also calls `setProgress` and now and then `setReadout`. On `pause` / `resume` it suspends and resumes the audio, on `restart` it reschedules from zero, on `layout` / `theme` it does nothing to the music (the shell already switched, and the other layout's chart was set at startup). On the hidden-tab event it pauses the audio and calls `setPaused(true)`. When the song ends it calls `showResults`. For calibration it implements the `calibrate:*` and `visual-calibrate:*` events as described above and keeps the applied offsets itself.

## Dev-only demo driver

`src/shell/demo.ts`, loaded **only** with `?shelldemo` (`http://127.0.0.1:5400/?shelldemo`). It feeds a fake 28-second chart in both layouts and a fake clock based on `performance.now()`, "hits" every note with a random offset (one note in 13 is a miss), fakes the calibration taps and shows the results screen at the end. It exposes the shell as `window.__shell` for checks. **It is not an engine**: no audio, no audio-clock time, no real key events, no judging. A banner (示範模式 · 非引擎 · 假時間) says so. Do not build the engine from it.

## Dropped or changed from the mockups

- All engine code (synth, scheduler, audio clock, judging, auto player, keyboard and pointer input, the projection self-check) is removed. The pause/hit/restart logic that lived in each mockup's `game.js` is now events and setters.
- **Energy meter** (the highway's headlight / paper-flower bar and its Space-bar bloom with a x2 score): kept as a display only, and only after the first `setEnergy` call. The brief's acceptance list has no use for it and the Space-bar trigger and the x2 would be extra engine work nobody measures, so the start screen no longer mentions it unless the engine opts in. An engine that does not call `setEnergy` shows no meter.
- A control cluster (主題 / 版面 / 暫停) replaces the single theme button: the brief needs layout switching and pause from the shell. The theme button keeps each mockup's look.
- The drum's start card now uses the highway mockup's card (layout picker, theme picker, key row) so both layouts share one start/pause/calibration/results card style. The drum's results are the same four-tile card as the highway's.
- Drum paper theme: a small score line (the mockup had no score there).
- The strike bar of the highway is drawn under the notes (the mockup drew it over, hiding a note exactly on the line).
- Hold notes keep their body for the whole hold (the mockup dropped the body 0.19 s after the head).
- Fx timing (particles, springs) uses the real frame delta instead of a fixed 1/60.
- Dropped: the highway's `MOCKUP` tag; clicking lanes with the mouse; the drum's "要用 F / J" wrong-key hint is now `showJudgment({ kind: "wrong", text })`.
