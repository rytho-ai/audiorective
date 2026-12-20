# @audiorective/analysis

Turns a piece of audio into facts about it: onsets, beat grid, key, loudness, tags, chords and pitch. Use it to analyze a decoded buffer or to meter a live signal.

Every analyzer of one kind returns the same result shape. So you can swap a built-in analyzer for your own or for an HTTP backend without changing the code that reads the result.

## Install

Not on npm yet (`npm view @audiorective/analysis` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/analysis... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/analysis @audiorective/core
npm install onnxruntime-web   # optional peer, only for model-backed analyzers
```

## Example

```ts
import { pcmFromAudioBuffer } from "@audiorective/core";
import { catalog, createAnalyzer, defaultAnalyzerId } from "@audiorective/analysis";

async function detectKey(decoded: AudioBuffer) {
  for (const info of catalog("key")) console.log(info.id, info.license, info.commercialUse); // downloads nothing
  const key = await createAnalyzer("key/dsp"); // no model, no options
  return (await key(pcmFromAudioBuffer(decoded))).tonic;
}
// Model analyzers also take onnxruntime-web: createAnalyzer(defaultAnalyzerId("beats"), { ort })
```

## What's inside

- Root: `Analyzer` (the shared result shape, the "socket" every analyzer plugs into), `catalog`, `createAnalyzer`, `httpAnalyzer`, `staticAnalyzer` and `defineAnalyzer` for writing your own.
- Categories, one import path each: `/onsets`, `/beats`, `/key`, `/loudness`, `/tags`, `/chords`, `/pitch`.
- `/live`: meters that measure an `AudioNode` while it plays (loudness, tuner).
- `/dsp`: the parts analyzers are built from (FFT, STFT, mel filters, verified downloads, a queue).
- License note: the opt-in `madmom*` analyzers use CC BY-NC-SA 4.0 weights and need `acceptNoncommercialLicense: true`; `catalog()` reports each analyzer's license and commercial use.

## Docs

- [Analysis guide](https://audiorective-showroom.vercel.app/docs/analysis/)

Part of [audiorective](https://github.com/audiorective/audiorective).
