# SLAB shell

The 3D UI for a portrait sampler. It draws the device, reports input and shows what it is told to show. It makes no sound and has no opinion about what a control does: no screen or light changes on its own. The sound lives in `src/engine/`.

```ts
import { createShell } from "./shell";
const shell = createShell(document.getElementById("stage")!, { skin: "field" }); // 'field' | 'gunmetal' | 'vintage' | 'pearl'
```

The container fills with a canvas (it gets `position: relative` if it was static).

## Input

```ts
shell.on("press" | "release", (id: ControlId, info: { velocity: number }) => void): () => void  // returns unsubscribe
shell.on("knob", (id: KnobId, value: number /* 0..1 */) => void)
shell.on("encoder", (delta: number /* +1 / -1 per click */) => void)
shell.on("bank", (bank: "A".."J") => void)   // a bank was selected, see Banks
```

- `press` fires on pointerdown, `release` on pointerup or pointercancel. A pressed control stays held until then, even when the pointer leaves it. A control held from several sources (mouse and keyboard) presses once and releases when the last one lets go.
- Pad velocity comes from the click position: centre 1, edge about 0.4. Keys, function pads and the encoder always give 1.
- A drag that starts on empty space orbits the camera and never presses anything. A drag that starts on a control does not orbit.
- Knobs: vertical drag (200 px = full range) and the wheel. The pointer line follows. `setKnob` moves a knob without emitting. Start values: volume 0.5, ctrl1 0.373, ctrl2 0.564, ctrl3 0.245.
- Encoder (PUSH ENTER): pointerdown emits `press` `encoder`; vertical drag (8 px per click) and the wheel emit `encoder` deltas; pointerup emits `release`.
- Keyboard (not while typing in an input): rows mirror the pad rows as drawn on the device.

| keys    | pads                                          |
| ------- | --------------------------------------------- |
| 1 2 3 4 | pad1 pad2 pad3 pad4 (row nearest the display) |
| Q W E R | pad5 pad6 pad7 pad8                           |
| A S D F | pad9 pad10 pad11 pad12                        |
| Z X C V | pad13 pad14 pad15 pad16                       |
| Space   | patternSelect                                 |

More keys (all ignored while typing in an input, or with Ctrl, Cmd or Alt held):

| key               | does                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------- |
| Shift (either)    | `shift` is held while the key is down (`press` on keydown, `release` on keyup)                                 |
| Arrow Up / Right  | encoder +1 (Shift: +10 in one event)                                                                           |
| Arrow Down / Left | encoder -1 (Shift: -10 in one event); arrows repeat while held                                                 |
| Enter             | encoder press (`press` / `release` `encoder`)                                                                  |
| Backspace         | `del`                                                                                                          |
| `[` / `]`         | previous / next of the ten banks A..J, wrapping: presses (and on keyup releases) that bank's key, emits `bank` |

Function controls (a key press is `press` on keydown, `release` on keyup; auto-repeat is ignored, so holding a key holds the control):

| key         | control                 | key       | control  |
| ----------- | ----------------------- | --------- | -------- |
| 5 6 7 8 9 0 | fx1 fx2 fx3 fx4 fx5 fx6 | G         | gate     |
| L           | loop                    | B         | reverse  |
| H           | latch (hold)            | J         | startEnd |
| M           | mark                    | K         | keep     |
| N           | bpmSync                 | T         | fxbus    |
| Y           | pitchSpeed              | U         | subpad   |
| I           | input                   | O         | recSetup |
| P           | patternEdit             | Esc       | exit     |
| `` ` ``     | rec                     | `-`       | resample |
| `=`         | roll                    | `,`       | copy     |
| Space       | patternSelect           | Backspace | del      |

### Banks

The device has five bank keys, A/F .. E/J. The shell keeps the bank model (A..J) and emits `bank` after the raw `press` of the key:

- a bank key selects that bank in A-E; pressing the lit key again toggles to the other half (A-E to F-J and back); Shift + bank key goes to the other half on that key.
- `[` `]` step through all ten banks (the bank key of the target is pressed and released, then `bank` fires).
- `shell.setBank("C")` sets the bank (no event): the bank key lights orange for A-E or blue for F-J (the other four dim in the same colour), and a `screen.top` that carries a `bank` shows the new letter. Call it from your `bank` handler.

The maps are `KEY_MAP`, `SPECIAL_KEYS`, `ARROW_KEYS` and `BANK_KEYS` in `src/shell/keyboard.ts`. Key events are read from `KeyboardEvent.code`, and from `key` when a synthetic event has no usable `code` (`agent-browser keydown c`, `new KeyboardEvent("keydown", { key: "c" })`), on `window`.

### Holding two controls with one mouse (latch)

Right-click, or Alt+click, on a control latches it: it stays down (`press` fires once) and wears an orange ring until you click it again (left or right; a plain left click lets go on release). Latch Shift or FX BUS, then play a pad: the combos are playable with one mouse. Latch works on every control including the encoder; it does not affect knobs.

## Controls

`ControlId`:

- pads `pad1`..`pad16` (pad1-4 is the row nearest the display, pad13-16 the front row), function pads `fxbus` `latch` `input` `subpad` (the right-hand column, top to bottom)
- effect keys `fx1`..`fx6`: FILTER+DRIVE, RESONANT, DELAY (left, top to bottom), ISOLATE, STUTTER LOOP, MORE FX (right)
- `patternSelect` `patternEdit` `recSetup` `startEnd` `pitchSpeed` `mark`
- `del` `rec` `resample` `bpmSync` `gate` `loop` `reverse` `roll`
- `exit` `copy` `keep` `bankA`..`bankE` (ids of the five keys; the bank letter comes with `bank`) `shift`
- `encoder`

`KnobId`: `volume` `ctrl1` `ctrl2` `ctrl3`.

## Output

```ts
shell.screen.top({ pad: "A-1", bank?: "A".."J", bus: "BUS-1", value: 94, pattern?: "P-1", extra?: ["VEL", "DC"] })
shell.screen.wave({ peaks /* 128 x 0..1 */, start?, end? /* 0..1 */, playhead? /* 0..1 | null; drawn inverted, 2 px with a triangle */, pad, markers? /* 0..1 */, selected?, mode?: "startend" | "chop", labels?: [c1, c2, c3], footer?: [left, centre, right] })
shell.screen.fx({ name, params: [a, b, c], values: [x, y, z], bus })
shell.screen.rec({ bpm, progress /* 0..1 */, level: [l, r] /* 0..1 */, label?: "rEC", hint?: "PRESS PAD TO SAVE" })
shell.screen.step({ steps /* 16 booleans */, swing /* percent */, pattern,
  playhead?: /* index | null, triangle above the step */, current?: /* alias of playhead */,
  cursor?: /* index | null, outline around the step; shown together with the playhead */,
  velocity?: /* 16 x 0..1, bars under the steps that are on (replaces the 1 2 3 4 numbers) */,
  page?, pages? /* bar n of m; footer "BAR 1/2" when pages > 1 */ })
shell.screen.skipback({ seconds /* window length */, peaks /* 128, oldest left */, mark?: /* 0..1 */, selection?: [from, to] /* 0..1, inverted */, label?, footer?: [left, centre, right] })
shell.screen.bus({ buses /* 4 x { name, effect, on } */, routing: "serial" | "parallel", selected, sidechain?, mute? })
shell.screen.chain({ patterns /* 16 names, "" = empty */, current, queued?, mode: "bar" | "now" })
shell.screen.menu({ title, items, selected }) // scrolls, selected row inverted, scrollbar when > 5 items
shell.screen.bank({ bank: "A".."J" }) // big "bn:A"
shell.screen.popup(text, ms = 1200)
```

The 128 x 64 OLED redraws only when you call one of these; the last call stays until the next. Text is upper-cased 3x5 pixel caps (A-Z 0-9 : ( ) - / + . % [ ]). The big seven-segment glyphs are 0-9 and r E C P t n b A d F G H I J L S U u o y h O M. `wave` takes `labels` (the three CTRL labels) and `footer` ([left box, centre, right box], null for an empty slot), so an editor can say what each knob and the encoder really do; `skipback` takes `footer` too, and `rec` a one-line `hint`. With `bank` set, `top` replaces the bank letter of `pad` ("A-1" becomes "C-1"; a bare "3" becomes "C-3"). `popup` is drawn over any of these screens. At start it shows `top({ pad: "A-1", bus: "BUS-1", value: 94 })`.

```ts
shell.light(id: ControlId, "off" | "on" | "blink" | "dim" | "level", color?: string, level?: number /* 0..1, for "level" */) // LED on a key (bar at its back edge) or a glow on a pad; off by default
shell.setBank("A".."J")
shell.setKnob(id, value)
shell.setSkin("gunmetal"); shell.view("screen") // 'angle' | 'top' | 'front' | 'side' | 'screen'
shell.destroy()
```

`"level"` lights a pad at a brightness (level 0 is dark, otherwise 0.12 to 1), enough for 16 velocity steps: `light("pad5", "level", undefined, 5 / 16)`. Pad LEDs default to the skin's pad ink, key LEDs to orange; pass `color` (any CSS colour) to change it.

## Files

- `shell/shell.ts` scene, input, loop; `shell/device.ts` the model; `shell/oled.ts` the display; `shell/skins.ts`; `shell/types.ts` the API types; `shell/keyboard.ts` the key map
- `main.ts` the page; `app.ts` wires it to `engine/`
