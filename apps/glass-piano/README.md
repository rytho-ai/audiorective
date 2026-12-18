# Glass Piano

Play a sampled piano under a pair of transparent hands. Choose **Play duet** to watch a score unfold, then switch to free play. Press **A W S E D** for five neighboring notes and hold **Space** to sustain them.

[Open Glass Piano](https://audiorective-showroom.vercel.app/showroom/apps/glass-piano/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Transparent hands playing a piano keyboard](../web/public/showroom/thumbs/app-glass-piano.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Piano                                               |
| --------- | ----------------------------------------------------------------- |
| `core`    | Load and play pitched samples and shape the release of each note. |
| `threejs` | Connect the 3D piano renderer to the audio engine.                |

## How it works

**Key press → nearest sample → individual voice → pedal release**

[openAudio](./src/audio.js) provides the Audiorective engine context. In [strike](./src/main.js), `sampleKey` chooses a root and core’s `playSound` transposes it by the semitone difference. Keep a record per strike, even for repeated notes. `release` marks deferred releases and `setPedal` frees them when the pedal lifts.

## Patterns to Explore

### Cover a keyboard with fewer samples

Load each root with core’s `loadAudioBuffer`. Glass Piano spaces roots three semitones apart. Its `sampleKey` rounds to that grid and `playSound` receives the difference in semitones. For uneven spacing, search the actual root notes.

[`sampleKey()`](./src/main.js) · [Sample playback](../../docs/core-playback.md#how-a-sound-plays)

### Let the pedal outlive a key press

Store the voice returned by `playSound` for each strike. Glass Piano defers releases while the pedal is down, then fades only those voices with `express`. A second strike on the same key can still ring.

[`release()`](./src/main.js) · [Voice control](../../docs/core-playback.md#voices)

### Keep a duet in time across slow frames

The scheduler translates score positions into audio times and queues notes up to 2.5 seconds ahead. Both hands can play a chord together even if the next frame arrives late.

[`schedule()`](./src/main.js) · [Audio time](../../docs/core-time.md)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-piano dev
```

[Open locally](http://127.0.0.1:5419/) · [Development and testing](./DEVELOPMENT.md)
