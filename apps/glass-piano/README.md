# Glass Piano

A glass pianist sits at a black grand piano with its lid open and plays it. Choose **Play duet** to watch a score unfold, then switch to free play. Press **A W S E D** for five neighboring notes and hold **Space** to sustain them: his right foot takes the pedal down. The page on the music desk shows the piece you chose. Open **View** to look at his hands from the player's side, from above, or with the hammers showing.

[Open Glass Piano](https://audiorective.rytho.ai/showroom/apps/glass-piano/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![A glass pianist playing a black grand piano](../web/public/showroom/thumbs/app-glass-piano.jpg)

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

[Audio worklets](../../docs/core-processors.md#worklet-backed-processors) · [`PianoSound`](./src/sound.js)

### Release a key under sustain

Give each strike an ID so a release cannot silence a later strike of the same key. The pedal lifts the dampers, allowing other strings to ring in sympathy. Lifting the pedal damps released notes and leaves held notes alone.

[Audio worklets](../../docs/core-processors.md#worklet-backed-processors) · [`setPedal()`](./src/main.js)

### Draw what the listener hears

While a piece plays, the picture reads the clock's timeline at `engine.time.heard`, the audio time that is leaving the speakers now. The hands come down on a key when its note is heard, not when it was scheduled.

[Time](../../docs/core-time.md) · [`frame()`](./src/main.js)

### Keep a duet in time across slow frames

A `Clock` with a look-ahead of 2.5 seconds hands out the notes of the score. It takes back the ones still waiting when the song moves, stops or changes tempo. Both hands can play a chord together even if the next frame arrives late.

[Clock](../../docs/clock.md) · [`schedule()`](./src/main.js)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-piano dev
```

[Open locally](http://127.0.0.1:5419/) · [Development and testing](./DEVELOPMENT.md)
