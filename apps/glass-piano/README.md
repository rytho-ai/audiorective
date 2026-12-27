# Glass Piano

A glass pianist sits at a black grand piano with its lid open and plays it. Choose **Play duet** to watch a score unfold, then switch to free play. Press **A W S E D** for five neighboring notes and hold **Space** to sustain them: his right foot takes the pedal down. The page on the music desk shows the piece you chose. Open **View** to look at his hands from the player's side, from above, or with the hammers showing.

[Open Glass Piano](https://audiorective.rytho.ai/showroom/apps/glass-piano/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![A glass pianist playing a black grand piano](../web/public/showroom/thumbs/app-glass-piano.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Piano                                               |
| --------- | ----------------------------------------------------------------- |
| `clock`   | Keep both hands of a piece on one tempo and position.             |
| `core`    | Load and play pitched samples and shape the release of each note. |
| `threejs` | Connect the 3D piano renderer to the audio engine.                |

## How it works

**Key press → nearest sample → individual voice → pedal release**

[openAudio](./src/audio.js) provides the Audiorective engine context. In [strike](./src/main.js), `sampleKey` chooses a root and core’s `playSound` transposes it by the semitone difference. Keep a record per strike, even for repeated notes. `release` marks deferred releases and `setPedal` frees them when the pedal lifts.

## Patterns to Explore

### Cover a keyboard with fewer samples

Load each root with core’s `loadAudioBuffer`. Glass Piano spaces roots three semitones apart. Its `sampleKey` rounds to that grid and `playSound` receives the difference in semitones. For uneven spacing, search the actual root notes.

[Sample playback](../../docs/core-playback.md#how-a-sound-plays) · [`sampleKey()`](./src/main.js)

### Let the pedal outlive a key press

Store the voice returned by `playSound` for each strike. Glass Piano defers releases while the pedal is down, then fades only those voices with `express`. A second strike on the same key can still ring.

[Voice control](../../docs/core-playback.md#voices) · [`release()`](./src/main.js)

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
