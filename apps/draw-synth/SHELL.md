# Draw-synth shell (DRAWN · a synth you draw)

The UI of the draw-a-synth app in the plugin-style look: a brushed-metal chassis, a black glass dish with the glowing waveform, a ceramic 16-step ring, four arc knobs, tool buttons, a preset pill, a Wave/Harmonics switch, a flat strip, an FM ratio pill and depth slider, three faders and a status line. It **draws what it is told and emits what the user does**. It holds no AudioContext, makes no sound, imports no audiorective package and does no maths on the wave: no brushes, no undo history, no presets, no harmonics or FM maths, no pattern state, no scheduler. All of that is the engine's job (`src/engine/`, the app). All UI text is Traditional Chinese.

```ts
import { createShell } from "./shell";
const shell = createShell(document.getElementById("root")!);
const off = shell.on("knob", ({ name, value }) => engine.setKnob(name, value)); // returns unsubscribe
shell.destroy();
```

`createShell(root, { variant: "plugin" })` is the window of a plugin: the ring is one octave of keys, an Echo fader takes the place of Tempo, and the chassis fills the window. The default is `"app"`.

`src/main.ts` mounts the shell and wires the engine (`src/app.ts`) to it. The CSS is plain global CSS (`src/shell/styles.css`, it also styles `html, body`). Fonts come from Google Fonts via `index.html` (Noto Sans TC, Saira Condensed); keep that link. The chassis is a fixed 640 x 834 box scaled to fit the window (`min(w/680, (h-40)/874, 1.25)`), so it works from 400 px wide up. The help line at the bottom is part of the shell (hidden when the window is under 640 px high).

Run: `pnpm -C apps/draw-synth dev` (http://127.0.0.1:5406). `?demo` runs the shell on fake data (see below). `?debug` logs every event to the console (`[shell] name payload`).

## Rules

- **Setters never emit.** Events come only from the user's clicks, drags and presses.
- **Knobs, faders, FM depth, tool and mode update their own display at once, then emit** (optimistic). If the engine disagrees it calls the setter to put the display right. These controls emit only when the value actually changes.
- **Not optimistic:** play (the button flips only on `setPlaying`, so a failed audio start does not lie), the preset name, undo/redo enabled state, the FM ratio text, the ring (the step shows what the engine reports), the wave, the harmonics and the status line.
- **The shell draws whatever data it is given every frame** (requestAnimationFrame). Setters copy their arrays; the engine may reuse its buffers.
- A handler that throws is logged and does not break the shell.
- Nothing overlays the controls. The SVG layer takes pointer events only on its step segments and knob hit areas, and the tool row sits above it.

## Events (`shell.on(event, handler)`)

| event        | payload                                                       | when                                                                                                         |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `toggle`     | `undefined`                                                   | the centre ▶/■ button. A request: the engine answers with `setPlaying`                                      |
| `tool`       | `'pencil' \| 'fuzz' \| 'smooth' \| 'eraser'`                  | a tool button (pressed every time, even when already selected)                                               |
| `undo`       | `undefined`                                                   | the Undo button (inert while disabled)                                                                       |
| `redo`       | `undefined`                                                   | the Redo button (inert while disabled)                                                                       |
| `preset`     | `-1 \| 1`                                                     | the ◀ / ▶ arrows of the preset pill                                                                        |
| `mode`       | `'wave' \| 'harm'`                                            | the Wave / Harmonics switch                                                                                  |
| `stroke`     | `WaveStroke`                                                  | pointer on the dish in wave mode, or on the strip                                                            |
| `harmStroke` | `HarmStroke`                                                  | pointer on the dish in harmonics mode                                                                        |
| `step`       | `{ step: 0..15, secondary: boolean }`                         | pointer down on a ring segment; `secondary` = right button (the engine clears the step, primary advances it) |
| `knob`       | `{ name: 'fuzz'\|'smooth'\|'morph'\|'release', value: 0..1 }` | dragging a knob dot or its arc                                                                               |
| `fader`      | `{ name: 'drive'\|'volume'\|'tempo'\|'echo', value: 0..1 }`   | dragging a fader                                                                                             |
| `fmRatio`    | `-1 \| 1`                                                     | the FM ratio pill: left click = +1 (next), right click = -1 (previous). The shell does not know the ratios   |
| `fmDepth`    | `0..1`                                                        | the FM depth slider                                                                                          |
| `grab`       | a knob, a fader or `'fmDepth'`                                | a hand took it                                                                                               |
| `drop`       | the same                                                      | and let it go                                                                                                |
| `key`        | `{ key: 0..11, on: boolean }`                                 | plugin variant: a key of the ring, 0 = C, pressed or let go                                                  |

### Strokes

```ts
WaveStroke = { id: number; phase: 'begin'|'move'|'end'; surface: 'dish'|'strip'; index: 0..255; value: -1..1 }
HarmStroke = { id: number; phase: 'begin'|'move'|'end'; harmonic: 1..32; amplitude: 0..1 }
```

One gesture is `begin`, any number of `move`, then `end` (pointerup or cancel; `end` repeats the last position). `id` increments per gesture (dish and strip, wave and harmonics share one counter). The pointer is captured, so a drag that leaves the surface keeps reporting (clamped). One gesture at a time. The shell reports **raw pointer positions, one per pointer move**: it does not interpolate between them, so a fast drag can jump several indices; filling the gap (and wrapping the cycle) is the engine's job. The brush is the tool the engine already knows from the `tool` event.

Mappings (chassis units, centre `CX,CY = 320,406`):

- **Dish, wave mode**: angle clockwise from 12 o'clock gives `index = min(255, floor(angle / 2pi * 256))`; `value = clamp((distance - 118) / 52, -1, 1)` (R0 = 118, AMP = 52). The sine reference ring is at radius 118.
- **Strip** (left 196, top 684, 248 x 36): `index = clamp(floor((x - 8) / 232 * 256), 0, 255)`; `value = clamp(1 - 2 * (y - 4) / 28, -1, 1)`. The wave is drawn 8 px in from each side, midline at y 18, +-14 px.
- **Dish, harmonics mode**: 32 spokes, each 11.25 degrees wide. `harmonic = min(32, 1 + floor(angle / 2pi * 32))`; `amplitude = clamp((distance - 64) / 106, 0, 1) ^ 2` (H_IN = 64, H_LEN = 106). A spoke of amplitude `a` is drawn to radius `64 + 106 * sqrt(min(1.2, a))`.
- **Knobs** are arcs at radius 282 around the dish centre. Angles (degrees clockwise from 12 o'clock, start to end): fuzz 292-342, smooth 18-68, morph 198-248, release 112-162. `value = clamp((angle - start) / (end - start), 0, 1)` where the pointer angle is taken relative to the arc midpoint (so it works across the wrap). Dragging anywhere around the centre sets the value from the pointer angle.
- **Faders** (150 px track, thumb travel 116 px): `value = clamp((x - trackLeft - 17) / 116, 0, 1)`. **FM depth** (90 px track): `clamp((x - trackLeft - 10) / 70, 0, 1)`.

## Setters (engine to shell, no events)

| method                                     | does                                                                                                                                                                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setWave(points)`                          | 256 values -1..1 (copied). The dish (wave mode) and the strip's first (amber) line. Default before the first call: a sine                                                                                                               |
| `setPlayedWave(points \| null)`            | 256 values: the wave that is actually played (e.g. after FM). The strip's second thin white line. `null` hides it                                                                                                                       |
| `setHarmonics(amps)`                       | 32 values 0..1 (index 0 = harmonic 1). The spokes of the harmonics view (under 0.01 draws a dim stub)                                                                                                                                   |
| `setSidebands(amps \| null)`               | 32 values 0..1: FM sideband amplitudes, thin white spokes over the harmonics. `null` hides them                                                                                                                                         |
| `setRing(steps, current)`                  | `steps`: 16 x `{ heard: 0..6, pending: 0..6 }`; note slots 0 off, 1..6 = C D E G A Ċ. `heard !== pending` draws the step dashed with the pending note. `current`: the sounding step 0..15, or -1 (it glows only when it has a note)     |
| `setPlaying(b)`                            | the centre button shows ■ (playing) or ▶                                                                                                                                                                                               |
| `setKnob(name, value, label?)`             | value 0..1. `label` replaces the number beside the knob until the user next moves it. Default text: 0..100 for fuzz/smooth/morph, `Nms` for release (`round((0.06 + v * 1.1) * 1000)`)                                                  |
| `setFader(name, value, label?)`            | value 0..1; `label` replaces the text under the fader until the user next moves it. Defaults: `Drive`, `Volume`, `Tempo N` with `N = round(70 + v * 90)` (the tempo label can be set exactly, e.g. `Tempo 110`)                         |
| `setFmRatio(label)`                        | the pill text, e.g. `×3.5`                                                                                                                                                                                                              |
| `setFmDepth(v)`                            | 0..1; the number above the slider is `round(v * 100)`                                                                                                                                                                                   |
| `setPreset(name)`                          | the preset pill text, e.g. `Hand-drawn No.12`, `Hand-drawn No.12 *` when edited                                                                                                                                                         |
| `setUndoRedo(canUndo, canRedo)`            | enables or disables the two buttons (both disabled at start)                                                                                                                                                                            |
| `setTool(t)` / `setMode(m)`                | echo the selected tool / mode                                                                                                                                                                                                           |
| `setStatus(text \| null)`                  | the status line under the chassis; `null` restores the idle hint `Press ▶ in the centre to start · draw on the glass dish or the strip below`                                                                                          |
| `showNotice(kind, text)` / `clearNotice()` | a small banner at the top of the chassis (`'error'` red, `'info'` amber) with a close button, for things like "audio could not start". Empty text hides it                                                                              |
| `getState()`                               | `{ tool, mode, playing, knobs, faders, fmDepth, canUndo, canRedo }`. Defaults: `fuzz`, `wave`, not playing, knobs `0.7 / 0.25 / 0.62 / 0.4` (fuzz, smooth, morph, release), faders `0.27 / 0.66 / 0.44` (drive, volume, tempo), depth 0 |
| `setKeys(keys)`                            | plugin variant: a set of 0..11, the keys that sound                                                                                                                                                                                     |
| `destroy()`                                | removes listeners, the animation loop and the DOM                                                                                                                                                                                       |

While a wave stroke is in progress the dish shows a bright cursor dot at the last reported index of the wave the engine has set; if the engine does not echo the new wave the dot stays on the old line.

## `?demo`

`src/shell/demo.ts` is a fake-data driver, not an engine: it loads a preset wave, runs a playhead around the ring at the tempo fader, keeps one step pending until the bar wraps (every 16 steps it "hears" the pending notes), and answers the events with fakes (a bare pencil for strokes, a simple undo stack, preset cycling, a phase-modulated played wave and sidebands for FM). There is no sound. It is also a worked example of how an engine subscribes and which setters to call.

## What the shell does NOT do

- No AudioContext, no node, no worklet, no sound.
- No brush maths (pencil, fuzz, smooth, eraser), no sine pull-back, no interpolation of strokes, no undo or redo history, no presets (it only shows a name), no DFT or harmonic editing, no FM maths, no smoothing or morphing of the wave.
- No pattern state, no bar-line logic, no timing, no tempo (the fader is just a value 0..1 and a label), no measurements: every number in the status line is text the engine sends.
- It does not decide who is right: `toggle`, `preset`, `undo`, `fmRatio` are requests, the display follows the setters.
