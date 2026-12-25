# Sound Loom

<!-- Generated from apps/sound-loom/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages   | Role in Sound Loom                                                     |
| ---------- | ---------------------------------------------------------------------- |
| `clock`    | Step through the pattern loom’s rows and place the shuttle.            |
| `core`     | Register the turntable audio worklet and encode recorded audio as WAV. |
| `recorder` | Keep the last 60 seconds of processed audio for replay and export.     |
| `effects`  | Set the output level of the loom’s mix.                                |

## How it works

**Loaded samples → platter motion and woven pattern**

[source](./src/stage.js) supplies the recording. In [loomScore](./src/main.js), the app analyzes the samples for the fabric. A separate [Platter](./src/platter.js) worklet reads audio at the requested speed and applies needle texture. Core’s `registerWorklet` loads the processor and `encodeWavBytes` encodes the recorded output.

## Patterns to Explore

### Let the song draw the pattern

The loom measures bass, high frequencies, and accents in 20 ms windows. Keeping those measurements indexed by song position lets a backward scratch revisit the same musical details.

[Audio samples](../../core-pcm.md) · [`loomScore()`](./src/main.js)

### Accelerate independently of the keyboard

For an ordinary jog wheel, start with [LivePlayer](../../player.md#scratch). Sound Loom needs the rendered audio after each needle effect. Its worklet counts held frames and writes the processed signal to [RollingAudioBuffer](../../recorder.md#keep-recent-audio) for 60 seconds of replay. Pausing leaves the take intact.

[Audio worklets](../../core-processors.md#worklet-backed-processors) · [`Platter`](./src/platter.js)

### Weave a row on every step

The pattern loom asks its `Clock` for the steps to queue and draws the shuttle from `clock.beat`. Sound and picture read one position, so the tempo slider moves both.

[Your own code on every step](../../clock.md#run-your-own-code-on-every-step) · [`patternLoom()`](./src/main.js)

### Make one material control sound and texture

A wood needle softens the sound while a glass needle adds ringing overtones. The same needle selection changes the width and highlights of the stitches, so a listener can see where the tone changed.

[Sound processing](../../core-processors.md#worklet-backed-processors) · [`pickNeedle()`](./src/main.js) · [`Platter.texture()`](./src/platter.js)
