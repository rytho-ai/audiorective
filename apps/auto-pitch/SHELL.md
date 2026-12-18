# Auto-pitch shell (Auto Pitch)

The UI of the live pitch-correction app, in the late-night recording booth look: ON AIR lamp, a scrolling pitch stage, an analog cents meter with a raw and a corrected needle, a correction-speed knob, a one-octave keyboard for the key, scale chips, dry/wet, bypass, three measured numbers and a "How latency and the numbers are measured" card. It **draws what it is told and emits what the user does**. It holds no AudioContext, makes no sound, imports no audiorective package, detects nothing, shifts nothing and measures nothing. All of that is the engine's job (`src/engine/`, the app). All UI text is English.

```ts
import { createShell } from "./shell";
const shell = createShell(document.getElementById("root")!);
const off = shell.on("scale", (s) => engine.setScale(s)); // returns unsubscribe
shell.destroy();
```

`src/main.ts` mounts the shell and marks where the engine gets wired. The CSS is plain global CSS (`src/shell/styles.css`, it also styles `html, body`). Fonts come from Google Fonts via `index.html` (Bricolage Grotesque, Noto Sans TC); keep that link. The shell is built for a 1440 x 900 window and stacks below 1100 px.

## Rules

- **Setters never emit.** Events come only from the user's clicks, drags, wheel and keys.
- **The user's own controls update the display at once, then emit.** After a click on `minor` the chip is already lit and `getState().scale` is `"minor"`. If the engine refuses a change it calls the setter to put the display right (for example `setSource(null)` after a failed microphone).
- **Events fire once per change.** The knob emits only when the value actually changes (so Home at the minimum and the wheel at the end emit nothing). A source button emits every time it is pressed, even when that source is already selected: it is the engine's call whether that means "restart" or "ignore".
- **Live data is for display.** The shell eases needles and the meter, scrolls the stage on its own wall clock, and never feeds anything back. Numbers in text are always the exact values you passed.
- A handler that throws is logged and does not break the shell.

## Events (`shell.on(event, handler)`)

| event    | payload                             | when                                                                                                                                                          |
| -------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source` | `'mic' \| 'test' \| 'vox'`          | a source segment (Microphone / Test voice / Vocal recording) or a button on the idle overlay is pressed. `test` is the synthesized phrase, `vox` is `vox.mp3` |
| `stop`   | `undefined`                         | the Stop button (only visible while running)                                                                                                                  |
| `key`    | `number` 0..11                      | a keyboard key is pressed; 0 = C ... 11 = B. The keyboard is dimmed and inert while the scale is `chromatic`                                                  |
| `scale`  | `'chromatic' \| 'major' \| 'minor'` | a scale chip                                                                                                                                                  |
| `speed`  | `number` ms                         | the knob. `0` = instant (robotic); otherwise 13..480 ms (see below)                                                                                           |
| `mix`    | `number` 0..1                       | the dry/wet slider (0 = all dry, 1 = all corrected). Emits on every slider step, 0.01 apart                                                                   |
| `bypass` | `boolean`                           | the Bypass correction button toggles; payload is the new state                                                                                                |

`stop` does not change the display by itself: call `setRunning(false)`.

### The speed knob

Drag (right or up raises, left or down lowers), mouse wheel (up raises), ArrowUp/Right (+2), ArrowDown/Left (-2), Shift+Arrow and PageUp/PageDown (+-10), Home (minimum, instant), End (maximum). It is `role="slider"` with `aria-valuenow` (position 0..100) and `aria-valuetext`. Position `p` (integer 0..100) maps to `ms = p <= 2 ? 0 : round(12 * 40^(p/100))`, so the range is 0 (instant), 13 .. 480 ms. `setSpeed(ms)` takes any ms and keeps it exactly in `getState().speedMs`; the dial only shows the nearest position. The readout says `Instant` for 0.

## State and setters (no events)

| method                 | does                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `shell.getState()`     | `{ source: Source \| null, key, scale, speedMs, mix, bypass, running }`. Defaults: `null, 0 (C), 'major', 25, 1, false, false` |
| `setSource(s \| null)` | highlight a source segment, or none                                                                                            |
| `setKey(pc)`           | 0..11                                                                                                                          |
| `setScale(s)`          | `'chromatic' \| 'major' \| 'minor'`; the keyboard shows the scale's notes lit and the tonic ringed                             |
| `setSpeed(ms)`         | knob, readout                                                                                                                  |
| `setMix(v)`            | 0..1                                                                                                                           |
| `setBypass(b)`         | button state and its wording                                                                                                   |

## Live data in

| method                             | shape and effect                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pushPitch(frame)`                 | `{ time: number, detectedMidi: number \| null, targetMidi: number \| null }`. One per detection frame, any rate. MIDI numbers are fractional (69 = A4). `null` = unvoiced; it breaks the line (so does a gap of more than 150 ms). `detectedMidi` is the cream line, `targetMidi` the thick amber ribbon (the corrected target; pass the gliding value to show the glide)                                          |
| `clearPitch()`                     | drop the plotted history                                                                                                                                                                                                                                                                                                                                                                                           |
| `setNote(info \| null)`            | `{ detectedMidi, cents, targetMidi }`: the big note name is `detectedMidi` rounded; `cents` is detected minus target, signed, positive = sharp (text Sharp / Flat, Spot on under 3 cents); `targetMidi` an integer note. Also fills Raw in the legend. `null` shows a dash                                                                                                                                         |
| `setNeedles({ raw, corrected })`   | cents off the scale note, each `number \| null`. The shell eases the needle and clamps it to +-50; the text under the meter (Raw / Corrected) shows the exact signed value, `–` for `null`. Convention: `raw` from the dry input, `corrected` from pitch detected on the output                                                                                                                                    |
| `setNumbers(n)`                    | `Partial<{ before: {median, p90}, after: {median, p90}, latency: { totalMs, parts: [{label, ms}], detail? } }>`; all numbers `number \| null` (`null`/`NaN` show `–`). Cents are rounded to whole numbers, latency to 0.1 ms. `parts` print as `label ms + label ms`, `ms: null` is shown as `–` (the platform cannot tell). `detail` is the fine print inside the exam card. Only the groups you pass are changed |
| `setRunning(b)`                    | `true`: ON AIR lamp lit, idle overlay hidden, Stop shown. `false`: lamp off, overlay back, stage frozen, note, needles and meter cleared. Turning it on from off clears the plotted history                                                                                                                                                                                                                        |
| `setInputLevel(v)`                 | 0..1, for the Input meter (14 segments, the top two red). Instant attack, slow release. You choose the scaling (a dBFS-to-0..1 map is usual); the shell does not convert                                                                                                                                                                                                                                           |
| `showMessage(kind, text)`          | a plain message on the stage (above the idle overlay), with a close button. `kind`: `'denied' \| 'no-device' \| 'unplugged' \| 'error' \| 'info'` (`info` is amber, the rest red; the kind is also on the element as `data-kind`). Empty text hides it. The shell never fills in wording itself                                                                                                                    |
| `clearMessage()`                   | hide it                                                                                                                                                                                                                                                                                                                                                                                                            |
| `setStageRange(lowMidi, highMidi)` | fix the vertical range of the stage. Default is automatic                                                                                                                                                                                                                                                                                                                                                          |
| `setStageAuto()`                   | back to following the voice: a 20-semitone window centred on the recent detected pitch                                                                                                                                                                                                                                                                                                                             |
| `setFootnote(text \| null)`        | extra text appended to the grey footer line (for example the microphone settings line). `null` clears                                                                                                                                                                                                                                                                                                              |
| `shell.destroy()`                  | removes listeners, the animation loop and the DOM                                                                                                                                                                                                                                                                                                                                                                  |

### Time on the stage

`pushPitch.time` is seconds on **any monotonic clock you choose, the same one for every call** (the audio clock is fine). The shell scrolls the stage on `performance.now()`: it aligns the engine's clock to it using the earliest-arriving frame, so frames delivered in bursts still land at their true spacing, and the newest frame sits at the "now" line. 8 seconds are visible. If `time` jumps back by more than a second the history is cleared. It is purely cosmetic and does not affect anything you measure.

The stage draws a row per semitone, the notes of the current key and scale brighter and labelled, and highlights the current target's label.

## What the shell does NOT do

- No AudioContext, no node, no sound, no microphone request (`getUserMedia` is the engine's), no file loading (`vox.mp3` is the engine's).
- No pitch detection, no shifting, no scale snapping (the engine decides the target; the shell only draws it), no correction glide, no statistics (median, p90), no latency measurement, no click or warble detection.
- It does not stop, start or reset anything by itself: `stop` is a request, `setRunning` is the answer. A `source` press does not set running.
- It does not remember anything between page loads (no storage).
- It does not translate error causes: the engine words the message (`denied`, `no-device`, `unplugged` are only labels).
- It does not read keyboard shortcuts other than on its own focused controls.

## Wiring example (plain words)

1. In `src/main.ts`, after `createShell`, build the engine (`src/engine/`) and subscribe: `source` starts that input (and stops the previous one), `stop` stops and the engine then calls `setRunning(false)`, `key` / `scale` / `speed` / `mix` / `bypass` change the processing live.
2. Once the input is flowing call `setRunning(true)`. If the microphone is refused call `showMessage('denied', '...')` and `setSource('test')` or `setSource(null)`; the other inputs still work.
3. Every detection frame call `pushPitch`, and, when the voice is voiced, `setNote` and `setNeedles`. Call `setInputLevel` from the input meter, about every frame.
4. About four times a second call `setNumbers` with the measured statistics and the latency parts you measured (`ms: null` for what the platform cannot tell).
5. At startup, read `shell.getState()` or call the setters so the engine and the display start from the same values.

## Dev demo (`?shelldemo`) — NOT an engine

`src/shell/demo.ts` is loaded by `src/main.ts` only with `?shelldemo`. It replays a made-up sung phrase as numbers (no audio, no detection, no shifting) so the shell can be viewed alone: pressing Test voice or Vocal recording "runs", pressing Microphone shows a fake denied message, Stop stops. Add `&autostart` to start already running. It also logs every emitted event to the console and to `window.__shellEvents`. The demo's numbers are invented; never reuse it as engine code.
