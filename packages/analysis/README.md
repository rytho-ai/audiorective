# @audiorective/analysis

Turns a piece of audio into facts about it: onsets, beat grid, key, loudness, tags, chords and pitch. Reach for it when you need to analyse a decoded buffer or meter a live signal, and swap analyzers (built-in, your own, or an HTTP backend) without changing result shapes.

## Install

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

- Root: the `Analyzer` socket, `catalog`, `createAnalyzer`, `httpAnalyzer`, `staticAnalyzer` and `defineAnalyzer` for writing your own.
- Categories, one import path each: `/onsets`, `/beats`, `/key`, `/loudness`, `/tags`, `/chords`, `/pitch`.
- `/live`: meters that measure an `AudioNode` while it plays (loudness, tuner).
- `/dsp`: the parts analyzers are built from (FFT, STFT, mel filters, verified downloads, a queue).
- Licence note: the opt-in `madmom*` analyzers use CC BY-NC-SA 4.0 weights and need `acceptNoncommercialLicense: true`; `catalog()` reports each analyzer's licence and commercial use.

## Docs

- [Analysis guide](https://audiorective-showroom.vercel.app/docs/analysis/)

Part of [audiorective](https://github.com/audiorective/audiorective).
