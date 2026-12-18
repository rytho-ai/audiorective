# Guitar Studio — Classic Rig shell

The UI of Classic Rig: an input plate, up to ten pedals joined by cables, a "Duo 50" amp head on a 2x12 cab, a large editor for the selected gear, a library, latency and level displays. It draws the rig, reports input and shows what it is told to show. It **makes no sound, creates no AudioContext and imports no audiorective package**. The sound lives in `src/engine/` (the app), not in `src/shell/`.

```ts
import { createRig } from "./shell";
const rig = createRig(document.getElementById("root")!, { chain: ["compressor", "chorus", "echo", "reverb"], bypassed: ["echo"] }); // both optional
const off = rig.on("knob", (e) => engine.set(e.target, e.name, e.value)); // returns unsubscribe
rig.destroy();
```

`src/main.ts` wires it to the engine: events in, meters, latency and the tuner out.

The container gets class `rig` and is filled with the whole page. The shell's CSS is plain global CSS (`src/shell/styles.css`); it also styles `html, body`. Fonts come from Google Fonts via `index.html` (Archivo, Bungee, Syncopate, Fraunces, Josefin Sans, Bodoni Moda, Inter, Noto Sans TC, JetBrains Mono); keep that link.

## What the user can do

- **Input** (strip under the top bar): source switch Test source (`test`, default) / Guitar input (`live`); device picker (enabled only for `live`); input gain and noise gate knobs; a status line. The input meter and the output meter are in the top bar.
- **Pedals**: ten types, each at most once (id = type). Drag a knob vertically (160 px = full range; double-click = default; arrow keys nudge, Shift x10). Stomp the metal switch to bypass; the LED follows. Click a pedal or the amp to select it; the editor shows it large with the readout, move earlier/later, and remove.
- **Reorder**: drag a pedal along the floor; it lands where you drop it. Drop it off the floor (more than 30 px above or below) or press Escape to cancel: nothing is emitted.
- **Add / remove**: the library lists the types that are not on the floor; the editor has Remove from chain.
- **Amp**: gain, bass, middle, treble, master. **Cab mic**: select the amp; drag the orange mic over the grille (editor only).
- **Test input**: Pluck (Space) and Loop riff (toggle). Both are disabled while the source is `live`. Space plucks only when it is enabled, and never while typing in an input, select or textarea, or with Ctrl/Cmd/Alt held. A mouse click blurs the button it hit, so Space after a click still plucks.
- **Top bar and tuner card**: presets (prev / next / save), scenes S1..S4 and the tuner card. The shell draws them and has no events for them: the app wires the preset and scene buttons, and feeds the tuner with `setTuner`.

## Events

```ts
rig.on(event, (payload) => void | boolean | Promise<void | boolean>): () => void
```

| event    | fires when                                              | payload                                                                                                                                               |
| -------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain`  | reorder, add or remove committed                        | `{ order: {id, type}[], change }` with `change` = `{kind:"reorder", id, from, to}` / `{kind:"add", id, type, at}` / `{kind:"remove", id, type, from}` |
| `bypass` | a stomp                                                 | `{ id, type, on, bypassed }` (`on` = effect engaged, LED lit; `bypassed = !on`)                                                                       |
| `knob`   | a pedal or amp knob moved (every change while dragging) | `{ target, name, value, norm, unit }`; `target` is a pedal id or `"amp"`; `value` in the knob's unit, `norm` 0..1                                     |
| `mic`    | the cab mic moved (every change while dragging)         | `{ position, x, y }`; `position` 0 = at a cone centre .. 1 = grille edge (the tone cue); `x`,`y` 0..1 on the grille                                   |
| `input`  | source, device, gain or gate changed                    | `{ source: "live"\|"test", deviceId: string\|null, gain /* dB */, gate /* dBFS, -90 = off */, changed: "source"\|"device"\|"gain"\|"gate" }`          |
| `pluck`  | Pluck or Space                                          | `{ note: string \| null }` (always `null` in v0: the app picks the chord)                                                                             |
| `riff`   | Loop riff toggled                                       | `{ on }`                                                                                                                                              |
| `select` | a different gear became selected by the user            | `{ id }` (pedal id or `"amp"`)                                                                                                                        |

There is no mic distance in v0: position only.

### Refusing an action (rollback)

Emitting is optimistic: the UI changes first, then handlers run. A handler **refuses** by returning `false`, returning a promise that resolves `false` or rejects, or throwing. The shell then restores the state from before the action (for `chain`: order, selection and bypass; for `bypass`: the stomp; for `input` source/device and `riff`: the previous value) and shows a toast ("App refused; rolled back", or the error message). Continuous events (`knob`, `mic`, and `input` gain/gate) and `pluck`/`select` cannot be refused; if the engine rejects such a value, put the control back with `setKnob` / `setMic` / `setInput`. If several handlers are registered, one refusal rolls back once.

## Showing live state (setters never emit events)

```ts
rig.setMeter("in" | "out", level, { unit?: "dbfs" | "linear" })   // default dBFS; -Infinity = silent; out > -1 dBFS turns red, and its dB text updates
rig.setLatency({ input, processing, output, total })              // ms; null or missing = "not reported"; total is summed when all three parts are known and total is not given
rig.setInputDevices([{ id, label }])                              // the picker list; first row is always "System default" (deviceId null)
rig.setInputStatus(text, kind)                                    // kind: "info" | "ok" | "warn" | "error", e.g. the permission-denied message
rig.setLed(id, on | null)                                         // override a pedal LED (or the amp pilot, id "amp"); null returns to following bypass
rig.setTuner({ note, hz, cents } | null)
rig.toast(text)
```

`setLatency` replaces all four values each call. Call setMeter from a requestAnimationFrame loop; it only touches one element.

Move the shell without emitting (restore after a refusal, or load a state):

```ts
rig.setChain(types: PedalType[])        // ids = types; selection falls back to the amp when its gear left
rig.setBypass(id, on)
rig.setKnob(target, name, { value } | { norm })   // target: pedal id | "amp" | "input"
rig.setMic({ x, y } | { position })
rig.setInput({ source, deviceId, gain /* dB */, gate /* dBFS */ })
rig.select(id); rig.setRiff(on)
```

## Reading state

`rig.getState()` returns `{ chain: {id,type}[], pedals: { [id]: { type, on, knobs: { [name]: { value, norm, unit } } } }, amp: { [name]: {value,norm,unit} }, mic: { position, x, y }, input: { source, deviceId, gain, gate }, selected, riff }`. `pedals` has an entry for each pedal currently on the floor; removed pedals keep their knob values and come back with them.

## Knob units

Every knob maps its 0..1 position linearly to the range below. `value` in events is in the unit shown; `norm` is the position. The "default" is the position the knob starts at and double-click returns to. Ranges and defaults live in `src/shell/defs.ts` (`PEDALS`, `AMP`, `INPUT_KNOBS`); the mappings are the ones the approved mockup used for its synthesised sound, so use them as the audio mapping too.

| gear (id / target) | knob    | legend  | range      | unit                                           | default   |
| ------------------ | ------- | ------- | ---------- | ---------------------------------------------- | --------- |
| `compressor`       | sustain | SUSTAIN | 0 .. 10    | -                                              | 5.5       |
|                    | level   | LEVEL   | 0 .. 12    | dB (make-up)                                   | 5.4       |
| `overdrive`        | drive   | DRIVE   | 0 .. 10    | -                                              | 5.5       |
|                    | tone    | TONE    | 0 .. 10    | -                                              | 5.0       |
|                    | level   | LEVEL   | 0 .. 10    | -                                              | 6.0       |
| `fuzz`             | fuzz    | FUZZ    | 0 .. 10    | -                                              | 6.0       |
|                    | volume  | VOLUME  | 0 .. 10    | -                                              | 5.0       |
| `chorus`           | rate    | RATE    | 0.1 .. 4.1 | Hz                                             | 1.50      |
|                    | depth   | DEPTH   | 0 .. 6     | ms (delay sweep)                               | 3.0       |
|                    | mix     | MIX     | 0 .. 100   | %                                              | 50        |
| `echo`             | time    | TIME    | 60 .. 800  | ms                                             | 393       |
|                    | repeats | REPEATS | 0 .. 85    | % feedback                                     | 34        |
|                    | mix     | MIX     | 0 .. 100   | %                                              | 35        |
| `reverb`           | decay   | DECAY   | 0.4 .. 4.0 | s                                              | 2.20      |
|                    | mix     | MIX     | 0 .. 100   | %                                              | 30        |
| `tremolo`          | speed   | SPEED   | 1 .. 12    | Hz                                             | 6.5       |
|                    | depth   | DEPTH   | 0 .. 100   | %                                              | 50        |
| `autowah`          | sens    | SENS    | 0 .. 10    | - (how far the playing level opens the filter) | 5.5       |
|                    | range   | RANGE   | 1 .. 5     | octaves above 280 Hz                           | 3.0       |
|                    | release | RELEASE | 0.05 .. 1  | s (how slowly the filter closes)               | 0.30      |
| `vibrato`          | rate    | RATE    | 1 .. 10    | Hz                                             | 5.0       |
|                    | depth   | DEPTH   | 0 .. 100   | cents (peak pitch deviation)                   | 30        |
| `bitcrusher`       | bits    | BITS    | 1 .. 16    | bits                                           | 8         |
|                    | down    | DOWN    | 1 .. 24    | x (each sample held this many frames)          | 4.0       |
|                    | mix     | MIX     | 0 .. 100   | %                                              | 70        |
| `amp`              | gain    | GAIN    | 0 .. 10    | -                                              | 4.5       |
|                    | bass    | BASS    | -12 .. +12 | dB (low shelf)                                 | 0         |
|                    | middle  | MIDDLE  | -10 .. +10 | dB                                             | +1.0      |
|                    | treble  | TREBLE  | -10 .. +10 | dB (high shelf)                                | +1.0      |
|                    | master  | MASTER  | 0 .. 10    | -                                              | 6.0       |
| `input`            | gain    | GAIN    | -12 .. +24 | dB                                             | 0         |
|                    | gate    | GATE    | -90 .. -30 | dBFS threshold, **-90 = off**                  | -90 (off) |

Unit-less 0..10 knobs are the pedal's own scale (no physical unit); the engine decides what they do. Cab mic: `position` 0..1 from cone centre to grille edge; the mockup darkened the cab (low-pass ~7 kHz at the centre down to ~1.8 kHz at the edge) as position rose. The two cone centres are at x 0.27 and 0.73, y 0.5.

## Look

The page is a port of the approved mockup (`workspace/audiorective/mockups/guitar-rig/page.html`): CSS-only pedals with one typeface per pedal, English legends fitted to 82 % of the pedal width (`fitLabels`), English throughout (UI text and descriptions), a dark floor with a cable that follows the chain, 1440 px and 400 px layouts without page scroll.

## Files

`src/shell/`: `index.ts` (createRig, the handle), `types.ts` (public types), `defs.ts` (pedals, amp, input knobs, units), `ctx.ts` (internal state, event bus with refusal), `chain.ts` (reorder/add/remove), `row.ts` (floor row, cables, drag), `gear.ts` (pedal and amp elements, mic), `knob.ts`, `editor.ts`, `panels.ts` (skeleton, input strip, library, latency, tuner, meters), `styles.css`.
