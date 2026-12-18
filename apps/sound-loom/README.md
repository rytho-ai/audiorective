# Sound Loom

Scratch a song to knit a patterned scarf. Choose **Play song** or drop in an audio file. Press **Space** to toggle playback and hold **← / →** to scratch faster. Change the yarn or needle, then open **Take & textile** to replay the result.

[Open Sound Loom](https://audiorective-showroom.vercel.app/showroom/apps/sound-loom/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![A woven pattern beside the turntable](../web/public/showroom/thumbs/app-sound-loom.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages   | Role in Sound Loom                                                     |
| ---------- | ---------------------------------------------------------------------- |
| `core`     | Register the turntable audio worklet and encode recorded audio as WAV. |
| `recorder` | Keep the last 60 seconds of processed audio for replay and export.     |
| `effects`  | Set the output level of the loom’s mix.                                |

## How it works

**Loaded samples → platter motion and woven pattern**

[source](./src/stage.js) supplies the recording. In [loomScore](./src/main.js), the app analyzes the samples for the fabric. A separate [Platter](./src/platter.js) worklet reads audio at the requested speed and applies needle texture. Core’s `registerWorklet` loads the processor and `encodeWavBytes` encodes the recorded output.

## Patterns to Explore

### Let the song draw the pattern

The loom measures bass, high frequencies, and accents in 20 ms windows. Keeping those measurements indexed by song position lets a backward scratch revisit the same musical details.

[`loomScore()`](./src/main.js) · [Audio samples](../../docs/core-pcm.md)

### Accelerate independently of the keyboard

For an ordinary jog wheel, start with [LivePlayer](../../docs/player.md#scratch). Sound Loom needs the rendered audio after each needle effect. Its worklet counts held frames and writes the processed signal to [RollingAudioBuffer](../../docs/recorder.md#keep-recent-audio) for 60 seconds of replay. Pausing leaves the take intact.

[`Platter`](./src/platter.js) · [Audio worklets](../../docs/core-processors.md#worklet-backed-processors)

### Make one material control sound and texture

A wood needle softens the sound while a glass needle adds ringing overtones. The same needle selection changes the width and highlights of the stitches, so a listener can see where the tone changed.

[`pickNeedle()`](./src/main.js) · [`Platter.texture()`](./src/platter.js) · [Sound processing](../../docs/core-processors.md#worklet-backed-processors)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/sound-loom dev
```

[Open locally](http://127.0.0.1:5422/) · [Development and testing](./DEVELOPMENT.md)
