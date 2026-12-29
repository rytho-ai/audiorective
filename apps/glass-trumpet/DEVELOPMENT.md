# Glass Trumpet development

[Back to Glass Trumpet](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

Select Continuous or hold Space. Use the up and down arrows for breath and 1, 2, 3 for valves. Hold the breath while changing valves to slur between notes.

## The sound

`src/voice.js` loads the model from `src/model.js` into an AudioWorklet. The two control inputs carry concert MIDI pitch and breath. The clock schedules both controls together for a piece. Manual playing updates the same pair of signals until release.

Use localhost or HTTPS so the browser can run the audio worklet. When the module is ready, `window.hornStatus().model` returns `"D"`.

## The player

| File               | Holds                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `src/score.js`     | The two pieces and the valves of each note.                                                   |
| `src/motion.js`    | What she does over time: a piece, live playing, the breath at a start, joining without jumps. |
| `src/trumpeter.js` | How she stands and holds the horn (`STANCE`, `GRIP`); puts every finger on its spot.          |
| `src/face.js`      | The rim pressed into her lips, the distance between them, and the dark inside an open mouth.  |
| `src/shirt.js`     | How ribs and shirt breathe, and a lower, round neckline laid on her skin as she stands.       |
| `src/light.js`     | The room behind her, the strength of her glass, and hands that stay readable on the brass.    |

A pose is a pure function of one frame. Fingertips are sized to the metal once at load, from the skin itself (the kit's `skinPad` alone leaves them 2 to 3 mm inside a flat button). The ring of the third slide (`RING` in `src/horn.js`) is placed around her left ring finger: move the hand and it has to be fitted again.

She reads as clear glass by contrast, not by brightness alone. When you change the light, compare the face with the wall beside it (about 55 of 255 levels apart) and keep the valve buttons under white, because fingertips that bend a burnt-out button burn out too.

## For film

`window.people` has `ready`, `views`, `show(view)`, `pieces`, `at(seconds, camera?, piece?)`, `release()` and `song()`. `at` draws that instant of a piece in full resolution and holds it, and returns the metres each touching finger and the lips are off the horn (while she breathes in, the upper lip alone). `camera` is `{ from, to, fov }` in metres. A negative second shows the breath before the first note. `song()` gives the song second belonging to an audio context time while a piece plays.

## Run locally

Run `pnpm --filter @audiorective/glass-trumpet dev` and open http://127.0.0.1:5420/ after building dependencies with `pnpm --filter "@audiorective/glass-trumpet^..." run build`.

## Build and test

Test the player in Node, without a browser, with `pnpm --filter @audiorective/glass-trumpet run test --run`: contacts and arms over both pieces, nothing jumping between pictures, fingering, breaths that keep clear of the notes, and the breath at a start.

Build with `pnpm --filter @audiorective/glass-trumpet build`. Serve `dist/` directly or run `pnpm --filter @audiorective/glass-trumpet smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.

The model tests measure pitch and output level at 44.1 and 48 kHz, including low notes, repeated attacks, connected valve changes, a fractional pitch bend and release.
