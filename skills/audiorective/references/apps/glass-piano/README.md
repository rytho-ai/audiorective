# Glass Piano

<!-- Generated from apps/glass-piano/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Piano                                        |
| --------- | ---------------------------------------------------------- |
| `clock`   | Keep both hands of a piece on one tempo and position.      |
| `core`    | Schedule strikes and releases on one stereo piano worklet. |
| `threejs` | Connect the 3D piano renderer to the audio engine.         |

## How it works

**Key press → hammer → strings → soundboard**

Choose **Felt**, **Studio** or **Bright** beside the piece. [The keyboard](./src/main.js) sends each strike and the current hammer setting to [the piano worklet](./src/sound.js). A soft hammer stays in contact with a string longer, reducing its high harmonics. The same strings and soundboard keep ringing when you change the action for the next strike.

## Patterns to Explore

### Play a physical keyboard

[The model](./src/piano-model.js) calculates a hammer pulse for each strike and the vibration of the strings it hits. All 88 keys share one stereo soundboard. [The worklet](./src/sound.js) splits a block at each event so chords start together.

[Audio worklets](../../core-processors.md#worklet-backed-processors) · [`PianoSound`](./src/sound.js)

### Release a key under sustain

Give each strike an ID so a release cannot silence a later strike of the same key. The pedal lifts the dampers, allowing other strings to ring in sympathy. Lifting the pedal damps released notes and leaves held notes alone.

[Audio worklets](../../core-processors.md#worklet-backed-processors) · [`setPedal()`](./src/main.js)

### Draw what the listener hears

While a piece plays, the picture reads the clock's timeline at `engine.time.heard`, the audio time that is leaving the speakers now. The hands come down on a key when its note is heard, not when it was scheduled.

[Time](../../core-time.md) · [`frame()`](./src/main.js)

### Keep a duet in time across slow frames

A `Clock` with a look-ahead of 2.5 seconds hands out the notes of the score. It takes back the ones still waiting when the song moves, stops or changes tempo. Both hands can play a chord together even if the next frame arrives late.

[Clock](../../clock.md) · [`schedule()`](./src/main.js)
