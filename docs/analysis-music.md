---
title: "Analysis: Beats, Key, Chords and Tags"
---

Analyzers that read musical structure from a piece of audio: onsets, beats and the beat grid, key, chords and tags.

## Onsets

`ddcOnsetsAnalyzer` (`onsets/ddc`, from `@audiorective/analysis/onsets`) is the default onset analyzer. It returns where sounds start: drum hits, plucks, note attacks. Use the times as suggestions for slicing or for markers on a waveform. They are not beats (see [Beat This!](#beat-this)), not notes and not a tempo.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm"; // the wasm entry: see "Host the ONNX Runtime files"
import { ddcOnsetsAnalyzer } from "@audiorective/analysis/onsets";

declare const audio: import("@audiorective/core").PCMData; // any sample rate, any channel count

const detect = ddcOnsetsAnalyzer({ ort, threshold: 0.2 }); // once; the model downloads on the first call
const { times } = await detect(audio, { onProgress: (fraction, stage) => console.log(stage, Math.round(fraction * 100)) }); // "model" | "frontend" | "inference"
const { result, native } = await detect.analyzeWithNative(audio); // one model run, both views
console.log(times.length, result.times[0], native.salience.frames, native.onsetFrames[0]);
await detect.dispose();
```

## Beat This!

`beatThisAnalyzer` (`beats/beat-this-small0`, from `@audiorective/analysis/beats`) tracks beats and downbeats and reads a `bpm` and `tempoCandidates` from them. The first call downloads a pinned model from Hugging Face. To serve the file yourself, pass `modelUrl` and `modelSha256`. See [Host the ONNX Runtime files](#host-the-onnx-runtime-files) for `ort`.

```typescript fragment: needs onnxruntime-web and a hosted model, which the doc check does not install
import * as ort from "onnxruntime-web/wasm"; // the wasm entry, not the default one: see "Host the ONNX Runtime files"
import { pcmFromAudioBuffer } from "@audiorective/core";
import { beatThisAnalyzer } from "@audiorective/analysis/beats";

declare const decoded: AudioBuffer;

const analyze = beatThisAnalyzer({
  model: "small0", // or "final0"; downloaded from Hugging Face on the first call and verified. Your own file: modelUrl and modelSha256
  ort,
});

const controller = new AbortController();
const { beats, downbeats, bpm, tempoCandidates } = await analyze(pcmFromAudioBuffer(decoded), {
  signal: controller.signal,
  onProgress: (fraction, stage) => console.log(stage, Math.round(fraction * 100)), // "model" | "spectrogram" | "inference"
});
console.log(beats.length, downbeats?.length, bpm, tempoCandidates); // e.g. 142 36 120 [{ bpm: 120, weight: 1 }, { bpm: 240, weight: 0.5 }, { bpm: 60, weight: 0.5 }]
await analyze.dispose(); // frees the model when you are done
```

### Peaks or DBN

`postprocessing` sets how the model's output becomes times. `"peaks"` (the default) takes local maxima of the logits and is instant. `"dbn"` decodes the same logits with a bar-and-tempo model. It gives steadier beats and downbeats, especially when the tempo drifts. Choose `"dbn"` when you need downbeats or bars, such as a bar counter or loops that start on bar 1. The mode is fixed when you create the analyzer, so make one analyzer per mode to compare them. `fitBeatGrid` ([Beat grid](#beat-grid)) still applies on top of either.

### Host the ONNX Runtime files

Import `onnxruntime-web/wasm`, not `onnxruntime-web`. The default entry is the WebGPU build and loads `ort-wasm-simd-threaded.jsep.mjs`, a file an app does not host. The `/wasm` entry is the CPU build. It needs `ort-wasm-simd-threaded.wasm` and `ort-wasm-simd-threaded.mjs` from `node_modules/onnxruntime-web/dist/`. Point `ort.env.wasm.wasmPaths` at them before the first call, and copy both files from the version you install.

In a Vite app, import both files as URLs, so they are served in dev and emitted as hashed assets in a build. The package's `exports` do not expose `dist`, so a small plugin resolves them (this is `apps/daw-studio/vite-ort.mjs`):

```js fragment: vite-ort.mjs, a Vite plugin; needs vite, which the doc check does not install
// vite-ort.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

const PREFIX = "ort-asset:";
const FILES = { wasm: "ort-wasm-simd-threaded.wasm", loader: "ort-wasm-simd-threaded.mjs" };

export function ortWasm() {
  const dist = dirname(createRequire(import.meta.url).resolve("onnxruntime-web"));
  let building = false;
  return {
    name: "ort-assets",
    config: () => ({ optimizeDeps: { exclude: ["onnxruntime-web"] } }),
    configResolved: (config) => void (building = config.command === "build"),
    resolveId: (id) => (id.startsWith(PREFIX) ? `\0${id}` : undefined),
    load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return undefined;
      const file = join(dist, FILES[id.slice(PREFIX.length + 1)]);
      if (!building) return `export default ${JSON.stringify(`/@fs${file}`)};`;
      const ref = this.emitFile({ type: "asset", name: basename(file), source: readFileSync(file) });
      return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
    },
  };
}
```

```js fragment: vite.config.ts of the app; needs vite and the plugin above, which the doc check does not install
// vite.config.ts
export default defineConfig({
  plugins: [ortWasm()],
  // onnxruntime-web splits into chunks: a module worker handles that, the default iife worker format does not
  worker: { format: "es", plugins: () => [ortWasm()] },
});
```

```typescript fragment: the worker side; needs onnxruntime-web and the plugin above, which the doc check does not install
// beat-worker.ts
import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "ort-asset:wasm";
import glueUrl from "ort-asset:loader";

ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(glueUrl, self.location.href).href };
ort.env.wasm.numThreads = 1; // see below for more
ort.env.wasm.proxy = false;
```

A single thread needs no special headers. `numThreads` above 1 needs a cross-origin isolated page: serve it with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`). Without isolation, ORT falls back to one thread.

### Which model

`model` is `"small0"` (the default, 10.6 MB) or `"final0"` (83.2 MB). Each downloads from a pinned revision and must match the SHA-256 pinned in the entry. Offer `final0` only where [a low grid confidence](#when-to-offer-final0) calls for it.

### Licence

The Beat This! code and weights are MIT. `catalog("beats")` lists the license, and its `notes` carry the upstream caveat: the README leaves the license review of some training data to you. Read it before you ship the model in a product.

### Tempo and the half-time caveat

Beat This! outputs beats, not a tempo. `bpm` and `tempoCandidates` are read from the gaps between beats, and the candidates include the double and the half of the main tempo. The network tracks the pulse it finds most natural, so music that can be felt at half or double speed can come out at either. The gate cannot tell. Show the candidates and let the user pick one. When they do, halve or double the beat list yourself: keep every second beat, or add the midpoints.

## Beat grid

A tracker's beats are not a DJ grid. Beat This! reports beat times on a 20 ms frame grid, with runs of irregular beats in breakdowns. `fitBeatGrid(beats, options?)` turns the beat list into a constant-tempo line you can sync, loop and quantize against. It is pure and synchronous, so call it right after the analyzer. It returns `null`, not a default tempo, when there is no steady grid. Show an empty state then.

```typescript
import { fitBeatGrid } from "@audiorective/analysis/beats";

declare const result: import("@audiorective/analysis").BeatsResult; // from beatThisAnalyzer

const grid = fitBeatGrid(result.beats, { downbeats: result.downbeats });
if (!grid) {
  // null is a normal answer: show an empty state ("no steady beat"), never a default tempo such as 120 BPM
  console.log("no steady beat: silence, a pure tone, or too few beats");
} else {
  const timeOfBeat = (k: number) => grid.t0 + k * grid.period; // beat k, in seconds of the source
  const timeOfBar = (n: number) => grid.firstDownbeat + n * grid.beatsPerBar * grid.period;
  console.log(grid.bpm, timeOfBeat(8), timeOfBar(2), grid.confidence);
}
```

### Confidence

`confidence` is a trust level for locking two tracks together. Below 0.5 the beats wander, and a sync or loop against the grid will slip. `octaveAmbiguous` is true when the tempo is outside `comfortableBpm`, where a tracker often counts half or double. It caps `confidence` at 0.75, so the line is still worth trusting. Show x2 and ÷2 readings and let the user pick: for x2 add the midpoints, and for ÷2 keep every second beat.

### When to offer `final0`

When the `small0` grid has `confidence` below 0.5, or the user reports a drifting sync, re-run that one track with `final0` ([Which model](#which-model)), fit again and keep the better `confidence`. The analysis is a one-time cost per track. Do not make the 83.2 MB model the default.

### Cross-check the tempo (a recipe)

The grid can be steady and still wrong, because the tracker may lock onto a pulse that is not the beat. An independent check is the tempo near the grid's at which the audio's spectral flux repeats most strongly. If it is a few percent away from the grid's tempo, treat the grid as less certain, or run `final0`. It checks the tempo near the grid's, not the octave. It is a few dozen lines, not API, so adapt it to your music.

```typescript
import { measureSpectrogram } from "@audiorective/analysis/dsp";
import type { BeatGrid } from "@audiorective/analysis/beats";

declare const decoded: import("@audiorective/core").PCMData;
declare const grid: BeatGrid;

/** The tempo within 15 % of `bpm` at which the spectral flux of `audio` repeats most strongly. */
function tempoNear(audio: typeof decoded, bpm: number): number {
  const hop = 512;
  const { frames, bins, data } = measureSpectrogram(audio, { fftSize: 1024, hop, scale: "mel", melBands: 40 });
  const flux = new Float32Array(frames);
  for (let t = 1; t < frames; t++) {
    let sum = 0;
    for (let b = 0; b < bins; b++) sum += Math.max(0, data[t * bins + b]! - data[(t - 1) * bins + b]!);
    flux[t] = sum;
  }
  const mean = flux.reduce((a, v) => a + v, 0) / Math.max(frames, 1);
  for (let t = 0; t < frames; t++) flux[t] = flux[t]! - mean;
  const at = (x: number) => {
    const i = Math.floor(x);
    return (flux[i] ?? 0) * (1 - (x - i)) + (flux[i + 1] ?? 0) * (x - i);
  };
  const frameRate = audio.sampleRate / hop;
  let best = { bpm, score: -Infinity };
  for (let candidate = bpm * 0.85; candidate <= bpm * 1.15; candidate += bpm * 0.002) {
    const lag = (60 / candidate) * frameRate; // one beat, in frames
    let score = 0;
    for (let t = 0; t + 4 * lag < frames; t++) score += flux[t]! * (at(t + lag) + at(t + 2 * lag) + at(t + 4 * lag));
    if (score > best.score) best = { bpm: candidate, score };
  }
  return best.bpm;
}

const off = Math.abs(tempoNear(decoded, grid.bpm) / grid.bpm - 1);
const trusted = off < 0.02 && grid.confidence >= 0.5;
console.log(off, trusted);
```

## Key

The key is one result per track: a `tonic`, a `mode`, a `confidence` from 0 to 1 and, optionally, `scores`. Two analyzers ship. Pick by whether you can download a model.

| Analyzer                        | Needs                                                  |
| ------------------------------- | ------------------------------------------------------ |
| `skeyAnalyzer` (S-KEY, default) | `onnxruntime-web` and a 328 KB model                   |
| `dspKeyAnalyzer` (no model)     | nothing: plain TypeScript, so it also runs in a Worker |

Pick S-KEY when the app can fetch the model. Pick `dspKeyAnalyzer()` when there must be no download and no dependency.

### The key result

`confidence` is not comparable across analyzers, and `0` means no key was found (`dspKeyAnalyzer` reports silence as C major with `0`). Only the order of `scores` is portable between analyzers: the number is a probability for S-KEY and a correlation for `dspKeyAnalyzer`. One key covers the whole track, so a track that modulates reads as its main key. To get the key of a section, analyze that section's audio.

### The built-in analyzer

`dspKeyAnalyzer()` (id `key/dsp`) needs no model and no dependency.

```typescript
import { pcmFromAudioBuffer } from "@audiorective/core";
import { dspKeyAnalyzer } from "@audiorective/analysis/key";

declare const decoded: AudioBuffer;

const analyze = dspKeyAnalyzer();
const controller = new AbortController();
const { tonic, mode, confidence, scores } = await analyze(pcmFromAudioBuffer(decoded), {
  signal: controller.signal,
  onProgress: (fraction) => console.log(Math.round(fraction * 100)),
});
console.log(tonic, mode, confidence.toFixed(2), scores?.[1]); // e.g. "F" "minor" "0.74" { tonic: "G#", mode: "major", score: 0.82 }
```

### S-KEY

`skeyAnalyzer` (`key/s-key`, from `@audiorective/analysis/key`) runs S-KEY (Deezer, ICASSP 2025) in your `onnxruntime-web`. Hosting the ONNX Runtime files works as for [Beat This!](#host-the-onnx-runtime-files).

```typescript fragment: needs onnxruntime-web and a hosted model, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { pcmFromAudioBuffer } from "@audiorective/core";
import { skeyAnalyzer } from "@audiorective/analysis/key";

declare const decoded: AudioBuffer;

const analyze = skeyAnalyzer({
  ort, // downloads the pinned model from Hugging Face on the first call; your own file: modelUrl and modelSha256
});

const controller = new AbortController();
const { tonic, mode, confidence, scores } = await analyze(pcmFromAudioBuffer(decoded), {
  signal: controller.signal,
  onProgress: (fraction, stage) => console.log(stage, Math.round(fraction * 100)), // "model" | "inference"
});
console.log(tonic, mode, confidence, scores?.length); // e.g. "A" "minor" 0.9 24
await analyze.dispose();
```

### Harmonic mixing notation (a recipe)

Camelot (and Open Key) notation is a relabelling of the 24 keys, so it is a table in your app, not an API. A key mixes with the same number, the number one up or down, and the same number in the other letter.

```typescript
import type { KeyResult } from "@audiorective/analysis";

const CAMELOT: Record<string, string> = {
  "G# minor": "1A",
  "B major": "1B",
  "D# minor": "2A",
  "F# major": "2B",
  "A# minor": "3A",
  "C# major": "3B",
  "F minor": "4A",
  "G# major": "4B",
  "C minor": "5A",
  "D# major": "5B",
  "G minor": "6A",
  "A# major": "6B",
  "D minor": "7A",
  "F major": "7B",
  "A minor": "8A",
  "C major": "8B",
  "E minor": "9A",
  "G major": "9B",
  "B minor": "10A",
  "D major": "10B",
  "F# minor": "11A",
  "A major": "11B",
  "C# minor": "12A",
  "E major": "12B",
};

const camelot = (key: Pick<KeyResult, "tonic" | "mode">): string => CAMELOT[`${key.tonic} ${key.mode}`]!;

/** The Camelot codes that mix with `code`: the same, one number up or down, and the other letter at the same number. */
function compatible(code: string): string[] {
  const number = Number.parseInt(code, 10);
  const letter = code.slice(-1);
  const wrap = (n: number) => ((n + 11) % 12) + 1;
  return [code, `${wrap(number + 1)}${letter}`, `${wrap(number - 1)}${letter}`, `${number}${letter === "A" ? "B" : "A"}`];
}

console.log(camelot({ tonic: "A", mode: "minor" }), compatible("8A")); // "8A" ["8A", "9A", "7A", "8B"]
```

## Chords

`lvChordiaAnalyzer` (`chords/lv-chordia`, from `@audiorective/analysis/chords`) says which chord sounds when: stretches of the audio, each with a label from a vocabulary of 301 chords in Harte syntax. The labels are never reduced to major and minor, and there is no confidence per chord.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm"; // the wasm entry: see "Host the ONNX Runtime files"
import { chordLabel, lvChordiaAnalyzer } from "@audiorective/analysis/chords";

declare const audio: import("@audiorective/core").PCMData; // any sample rate, any channel count

const chords = lvChordiaAnalyzer({ ort }); // once; the model downloads on the first call
const { segments, vocabulary } = await chords(audio, { onProgress: (fraction, stage) => console.log(stage, Math.round(fraction * 100)) }); // "model" | "tuning" | "cqt" | "inference" | "decoding"
console.log(
  vocabulary, // "lv-301"
  segments.slice(0, 4).map((s) => `${s.start.toFixed(2)}-${s.end.toFixed(2)} ${chordLabel(s.label)}`),
);
const { result, native } = await chords.analyzeWithNative(audio); // one model run, both views
console.log(result.segments.length, native.rawChords.length, native.probabilities.triad.classes); // the same count, 73
await chords.dispose();
```

`chordLabel(harte)` turns a label into the form a screen shows, such as `D:maj/3` into `D/F#`. The data keeps Harte syntax, so use `chordLabel` for display only.

```typescript
import { chordLabel } from "@audiorective/analysis/chords";

const shown = ["C:maj", "A:min7", "B:hdim7", "G:sus4(b7)", "D:maj/3", "C:min/b7", "N", "X"].map(chordLabel);
console.log(shown.join(" ")); // C Am7 Bm7b5 G7sus4 D/F# Cm/Bb N.C. ?
```

LV-Chordia runs a Soxr resampler that is LGPL-2.1-or-later. The package ships it as a separate, replaceable wasm next to the `/chords` entry. A bundler that follows `new URL(..., import.meta.url)` emits it for you. A host that does not, or a CDN that drops the file, passes `soxr: { wasmUrl }`:

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { lvChordiaAnalyzer } from "@audiorective/analysis/chords";

const chords = lvChordiaAnalyzer({
  ort,
  soxr: { wasmUrl: new URL("/vendor/soxr.wasm", location.href) }, // the same 99 386 bytes, served from your own origin
});
```

## Tags

`efficientAtAnalyzer` (`tags/efficientat`, from `@audiorective/analysis/tags`) says what the whole clip sounds like: a score for each of the 527 AudioSet labels (instruments, voices, genres, noises). There are no times. Several labels are high at once, and a score is not a probability.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm"; // the wasm entry: see "Host the ONNX Runtime files"
import { efficientAtAnalyzer } from "@audiorective/analysis/tags";

declare const audio: import("@audiorective/core").PCMData; // any sample rate, any channel count

const tagger = efficientAtAnalyzer({ ort }); // once; the model downloads on the first call
const { tags, vocabulary } = await tagger(audio, { onProgress: (fraction, stage) => console.log(stage, Math.round(fraction * 100)) }); // "model" | "frontend" | "inference"
console.log(
  vocabulary,
  tags.slice(0, 5).map((tag) => `${tag.label} ${tag.score.toFixed(2)}`),
); // "audioset-527", best five
const { result, native } = await tagger.analyzeWithNative(audio); // one model run, both views
console.log(result.tags.length, native.scores.classes, native.embedding.classes); // 527, 527, 384
await tagger.dispose();
```

`tags` lists every label of the vocabulary, sorted by score. Generic labels such as `Music` fit almost every track, so an app that shows tags skips them: `isGenericTag(tag)` says whether a tag is one, and `GENERIC_TAG_LABELS` is the set. Both come from the root, not from `/tags`. The model was trained on ten-second clips. Pass `padToSeconds: 10` to pad shorter audio with silence. The package never pads on its own. The AudioSet label list is CC BY-SA 4.0, so credit it where you show the labels.

## madmom (opt-in, non-commercial)

[madmom](https://github.com/CPJKU/madmom) is a music-information-retrieval toolbox. The package offers its networks as an alternative analyzer in four categories, next to the defaults and never instead of them.

| Category | Factory                | Catalog id      |
| -------- | ---------------------- | --------------- |
| `key`    | `madmomKeyAnalyzer`    | `key/madmom`    |
| `onsets` | `madmomOnsetsAnalyzer` | `onsets/madmom` |
| `chords` | `madmomChordsAnalyzer` | `chords/madmom` |
| `beats`  | `madmomBeatsAnalyzer`  | `beats/madmom`  |

The package ships only madmom's source code (BSD-2-Clause and MIT). The networks are madmom's own weights, **CC BY-NC-SA 4.0: non-commercial use only, with attribution and ShareAlike**, and they are downloaded at runtime. So the analyzers are opt-in:

- A madmom analyzer is never a default, and `catalog(kind)` lists it after the defaults with `commercialUse: false`.
- Nothing is downloaded until your code calls a madmom factory (or `createAnalyzer` on a madmom id) and then analyzes.
- Every factory needs `acceptNoncommercialLicense: true` and throws `TypeError` without it. `createAnalyzer` takes the same flag.
- Use them only where your use is non-commercial. The flag records your statement and grants no rights, so read the [license](https://creativecommons.org/licenses/by-nc-sa/4.0/).

Each task needs at least 6 s of audio (`info.minSeconds`).

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { createAnalyzer } from "@audiorective/analysis";
import { madmomKeyAnalyzer } from "@audiorective/analysis/key";

declare const audio: import("@audiorective/core").PCMData; // at least 6 s, any sample rate, any channel count

// A non-commercial project that wants to compare madmom with the defaults. The flag confirms the licence has been read.
const ACK = { acceptNoncommercialLicense: true } as const;
const key = madmomKeyAnalyzer({ ort, ...ACK }); // nothing downloads until the first call
const { tonic, mode, confidence, scores } = await key(audio); // KeyResult, all 24 keys in scores
const beats = await createAnalyzer("beats/madmom", { ort, ...ACK }); // the same thing by id
const { result, native } = await beats.analyzeWithNative(audio); // beats and downbeats, plus the 100 fps activations
console.log(tonic, mode, confidence, scores?.length, result.bpm, native.activations.classes); // classes: 2 (beat, downbeat)
await key.dispose();
await beats.dispose();
```
