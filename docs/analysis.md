---
title: Analysis
---

`@audiorective/analysis` turns a piece of audio into facts about it: where sounds start, the beat grid, the key, how loud it is, what it sounds like, which chord sounds when and the pitch of one voice or instrument. It has three layers, and each layer is its own import path.

| Layer       | What it is                                                                                                         | Import from                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Categories  | A whole piece of audio in, one result out. Each category is a kind with one result shape: its socket.              | `/onsets` `/beats` `/key` `/loudness` `/tags` `/chords` `/pitch` |
| Live meters | Measure while audio plays: an `AudioNode` in, levels or a tuner reading out. Not analyzers: no socket, no catalog. | `/live`                                                          |
| Parts       | What analyzers are made of: FFT, STFT, mel filters, windows, PCM preparation, verified download, a queue.          | `/dsp`                                                           |

The package never imports `onnxruntime-web`. Your app imports it and passes it in as `ort`, so an app that never runs a model never loads it. Every analyzer, built in or your own, is a `DescribedAnalyzer<K>`: one shape, so code written against one analyzer of a kind works with any other.

## Pick an analyzer

Every category lists its analyzers in a catalog: license, whether commercial use is allowed, sample rate and download size. Listing downloads nothing. `createAnalyzer(id, options)` builds a listed analyzer by id, and `defaultAnalyzerId(kind)` is the recommended id of a category.

```typescript
import { catalog, defaultAnalyzerId } from "@audiorective/analysis";
import { beatsCatalog } from "@audiorective/analysis/beats";

for (const info of catalog("key")) console.log(info.id, info.license, info.commercialUse, info.sampleRate, info.downloadBytes);
console.log(defaultAnalyzerId("beats"), beatsCatalog.length); // "beats/beat-this-small0", 2
```

A model analyzer needs `ort`. `key/dsp`, `loudness/bs1770` and `pitch/dsp` need no model and take no options.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { createAnalyzer, defaultAnalyzerId } from "@audiorective/analysis";

declare const audio: import("@audiorective/core").PCMData;

const beats = await createAnalyzer(defaultAnalyzerId("beats"), { ort });
const key = await createAnalyzer("key/dsp"); // no model, no options
console.log((await beats(audio)).bpm, (await key(audio)).tonic, beats.info.name);
```

Every model analyzer shares one lifecycle. The first call downloads the model, checks its SHA-256 and loads it. Calls and `dispose()` run one after another. A failed download rejects with `AnalysisRequestError`, and the next call retries. None uses a DOM API, so each runs in a Worker. The SHA-256 check needs Web Crypto, so serve the page over HTTPS or from localhost.

**Create an analyzer once and reuse it.** One made per call loads its model every time. Call `dispose()` when you are done; a later call loads it again.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { skeyAnalyzer } from "@audiorective/analysis/key";

declare const audio: import("@audiorective/core").PCMData; // any sample rate, any channel count

const key = skeyAnalyzer({ ort }); // once
const result = await key(audio); // KeyResult: checked, and cut to the audio's duration
const { result: same, native } = await key.analyzeWithNative(audio); // one model run, both views
console.log(result.tonic, same.confidence, native.probabilities.classes); // native: the model's output, untouched, as { data, frames, classes }
await key.dispose();
```

**Non-commercial and copyleft entries.** An entry with `commercialUse: false` (the four [madmom](#madmom-opt-in-non-commercial) analyzers) is never a default and needs `acceptNoncommercialLicense: true`. An entry with `copyleft: true` obliges your product to release its source under the license, as AGPL does. A closed-source commercial product offers only `info.commercialUse && !info.copyleft`:

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { catalog, createAnalyzer, type AnalyzerInfo } from "@audiorective/analysis";

const COMMERCIAL_PRODUCT = true; // closed-source and commercial
const choices = (): readonly AnalyzerInfo[] => catalog("key").filter((info) => !COMMERCIAL_PRODUCT || (info.commercialUse && !info.copyleft));
const label = (info: AnalyzerInfo) => `${info.name}${info.downloadBytes ? ` (${(info.downloadBytes / 1e6).toFixed(1)} MB)` : ""}`;
console.log(choices().map(label));

const chosen = await createAnalyzer(choices()[0]!.id, { ort }); // a built-in or your own: one call
```

To list your own analyzer, see [Write your own analyzer](#write-your-own-analyzer).

## The socket

An analyzer of kind `K` is a function from audio to a promise of that kind's result. The audio is planar `PCMData`: `{ channels: Float32Array[], sampleRate }`. Convert an `AudioBuffer` with core `pcmFromAudioBuffer` first, as below. Every time in a result is in seconds of the source audio. A kind of your own joins `AnalysisResults` by declaration merging ([A new category](#5-a-new-category)).

```typescript
import { pcmFromAudioBuffer } from "@audiorective/core";
import { httpAnalyzer, staticAnalyzer, type Analyzer } from "@audiorective/analysis";

declare const decoded: AudioBuffer;

// The channels share the AudioBuffer's memory; nothing is copied.
const buffer = pcmFromAudioBuffer(decoded);

// Times you already have, for tests and demos.
const known: Analyzer<"onsets"> = staticAnalyzer("onsets", { times: [0.5, 1.0, 1.5] });

// A backend that implements the HTTP contract below.
const remote: Analyzer<"beats"> = httpAnalyzer("beats", { url: "https://analysis.example/beats", headers: { Authorization: "Bearer token" } });

const controller = new AbortController();
const { beats, bpm } = await remote(buffer, { signal: controller.signal });
const { times } = await known(buffer);
console.log(beats.length, bpm, times.length);
```

## The gate

Every analyzer's output passes `normalizeAnalysis(kind, raw, durationSeconds)` before your app sees it. `httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer` and `defineModelAnalyzer` run it for you. It never clips: a time outside the audio is rejected, so a unit or sample-rate mix-up shows. Its only repair is to sort times and drop exact duplicates. A bad value throws `AnalysisResultError` with the `kind` and the `field`. The rules of each kind are on `normalizeAnalysis` in the [Reference](#reference).

```typescript
import { AnalysisResultError, normalizeAnalysis } from "@audiorective/analysis";

console.log(normalizeAnalysis("onsets", { times: [2, 0.5, 2] }, 10)); // { times: [0.5, 2] }
try {
  normalizeAnalysis("beats", { beats: [0, 1], bpm: 0 }, 10);
} catch (error) {
  if (error instanceof AnalysisResultError) console.log(error.kind, error.field); // "beats" "bpm"
}
```

## The HTTP contract

`httpAnalyzer(kind, { url })` talks to any server that follows this contract. The request is a `POST` of the whole audio as a WAV file, with `Content-Type: audio/wav`. A server answers one URL per kind, so the request does not name the kind. The response is a status 200 JSON envelope:

```json
{ "version": 1, "kind": "beats", "result": { "beats": [0.5, 1.0, 1.5], "downbeats": [0.5], "bpm": 120 } }
```

`version` must be `1` and `kind` must be the kind asked for. `result` has the shape of that kind in `AnalysisResults`, in seconds of the uploaded audio. A server may return unsorted or duplicated times, but not out-of-range ones. Any non-2xx status is a failure, and its body is ignored. A browser app needs the server to allow its origin and its headers (CORS).

## Live analysis

`LiveAnalyzer` is the realtime tap for drawing a spectrum or a waveform. Wire it between a source and the destination, then read it every frame. It is not an `Analyzer<K>`: that socket resolves a result once from finished audio, while `LiveAnalyzer` is polled and has no result type.

```typescript
const analyser = new LiveAnalyzer(ctx, { fftSize: 256 });
synth.output.connect(analyser.input);
analyser.output.connect(ctx.destination);

const bins = analyser.createFrequencyBuffer();
// each render frame (ticker / requestAnimationFrame / useFrame):
analyser.readFrequencies(bins); // bins[i] = 0–255
```

`LivePitch` (a tuner reading) and `LiveLoudness` are the other taps: see [Live pitch](#live-pitch) and [Live loudness](#live-loudness).

**Live analyzer data is not reactive.** Poll it from your render loop, not from an `effect()` or `useValue()`. See [pixijs.md](./pixijs.md) for the `effect`-versus-render-loop decision in a full app.

## Spectrum

`measureSpectrogram` turns a whole signal into a spectrogram, and `fft` transforms one frame. `createStft` and `melFilterbank` build your own front end. They are pure TypeScript, synchronous and free of DOM, so they run in a Worker or in Node. Run a long file in a Worker.

```typescript
import { fft, measureSpectrogram, windowFunction } from "@audiorective/analysis/dsp";

declare const decoded: import("@audiorective/core").PCMData;

// One frame: real input, a power-of-two length from 2 to 65536, no scaling. Apply a window yourself.
const frame = new Float32Array(1024);
const window = windowFunction("hann", 1024);
for (let i = 0; i < frame.length; i++) frame[i] = Math.sin((2 * Math.PI * 64 * i) / 1024) * window[i]!;
const { real, imag, magnitude } = fft(frame); // bins 0 ... 512, so 513 values each
console.log(real.length, imag.length, magnitude.length); // bin k is at k * sampleRate / 1024 hertz

// A whole signal: a mel spectrogram in decibels, one row per frame.
const { frames, bins, data, times, frequencies } = measureSpectrogram(decoded, { fftSize: 2048, hop: 512, scale: "mel", melBands: 96, maxHz: 12000 });
console.log(frames, bins, data[3 * bins + 10], times[3], frequencies[10]); // value of frame 3, band 10, with its time and centre frequency
```

## Loudness

`measureLoudness(audio)` measures integrated loudness, true peak and sample peak as ITU-R BS.1770-4 defines them. `loudnessAnalyzer` is the same measurement as an `Analyzer<"loudness">`, so loudness is requested like any kind and a server can answer it through `httpAnalyzer("loudness", ...)`. A true peak above 0 dBTP means the signal clips between samples even when no sample does.

```typescript
import { loudnessAnalyzer, measureLoudness } from "@audiorective/analysis/loudness";

declare const mix: import("@audiorective/core").PCMData;

const { integratedLUFS, truePeakDbTP, samplePeakDbFS } = measureLoudness(mix);
const same = await loudnessAnalyzer(mix); // the measurement through the gate
console.log(integratedLUFS, truePeakDbTP, samplePeakDbFS, same.integratedLUFS);
```

### Loudness in a Worker (a recipe)

`measureLoudness` is one synchronous call, so an hour-long file blocks the thread that runs it. `PCMData` is plain `Float32Array`s, so run the call in a Worker and transfer the channels instead of copying them:

```typescript
// loudness.worker.ts
import { measureLoudness } from "@audiorective/analysis/loudness";
import type { PCMData } from "@audiorective/core";

self.onmessage = (event: MessageEvent<{ id: number; audio: PCMData }>) => {
  const { id, audio } = event.data;
  (self as unknown as Worker).postMessage({ id, result: measureLoudness(audio) });
};
```

```typescript
// main thread
import type { LoudnessResult } from "@audiorective/analysis";
import type { PCMData } from "@audiorective/core";

const worker = new Worker(new URL("./loudness.worker.ts", import.meta.url), { type: "module" });
let nextId = 1;

function measureInWorker(audio: PCMData): Promise<LoudnessResult> {
  const id = nextId++;
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent<{ id: number; result: LoudnessResult }>) => {
      if (event.data.id !== id) return;
      worker.removeEventListener("message", onMessage);
      resolve(event.data.result);
    };
    worker.addEventListener("message", onMessage);
    // an AudioBuffer's channels cannot be transferred: copy them first (`pcmFromAudioBuffer(buffer)` then `.slice()` each channel)
    worker.postMessage(
      { id, audio },
      audio.channels.map((channel) => channel.buffer),
    );
  });
}
```

Transferring detaches the arrays on the calling side, so keep a copy if you still need the audio. The same shape runs `measureSpectrogram` and `fitBeatGrid`.

## Live loudness

`LiveLoudness` is the realtime form of `measureLoudness`. It is a pass-through tap that reports momentary, short-term and integrated loudness and the true peak while audio plays.

```typescript
import { effect } from "@audiorective/core";
import { LiveLoudness } from "@audiorective/analysis/live";

declare const ctx: AudioContext;
declare const master: GainNode;

const meter = new LiveLoudness(ctx);
await meter.ready; // the worklet loads asynchronously; audio passes through unmetered until then
master.connect(meter.input);
meter.output.connect(ctx.destination);

effect(() => {
  const { momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP } = meter.cells.levels.value; // reactive, about 10 times a second
  console.log(momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP);
});

meter.reset(); // start a new measurement: integrated and true peak begin again
```

`cells.levels` is a tracked cell, so read it from an `effect`, `subscribe` or `useValue`. It changes about 10 times a second and needs no render-loop polling. A mono source is upmixed to both channels and reads 3 LU above its mono measurement. `dispose()` ends the worklet.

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

## Pitch

`dspPitchAnalyzer` follows the fundamental frequency (F0) of one voice or instrument over time. `LivePitch` is the same detector as a tuner on a live `AudioNode`. Neither needs a model. Both read one sound at a time: a chord or a full mix has no single pitch, and no setting makes them read one.

| You want                                                | Use                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A tuner or a pitch readout from a microphone or a node  | `LivePitch`: `cells.reading` is `{ voiced, hz, note, midi, cents, clarity }` |
| The pitch curve of a recording (a melody line, a vocal) | `dspPitchAnalyzer()`: `frames` of `{ time, hz, clarity }`                    |
| A hummed tune as MIDI notes                             | the curve, then `noteFromHz` per frame and your own segmentation             |

`hz` is `null` for an unvoiced frame. `clarity` is given for every frame, so you can apply your own threshold.

```typescript
import { dspPitchAnalyzer, noteFromHz } from "@audiorective/analysis/pitch";

declare const take: import("@audiorective/core").PCMData; // a mono vocal, any sample rate

const analyze = dspPitchAnalyzer({ minHz: 70, maxHz: 1200 }); // a voice: a shorter window, no need to look above D6
const { frames, medianHz, voicedRatio } = await analyze(take);
const sung = frames.filter((frame) => frame.hz !== null && frame.clarity > 0.9);
console.log(medianHz, voicedRatio, sung[0] && noteFromHz(sung[0].hz!)); // e.g. 220.4 0.62 { midi: 57, note: "A3", cents: 3.1 }
```

### How it works, and the window you pay for

A frame is `2.25 / minHz` seconds long, and that window is also the latency of the live reading: 75 ms at the default 30 Hz, 32 ms at `minHz: 70`. A pitch below `minHz` reads an octave or more too high, and a pitch above `maxHz` is not looked for. Set `minHz` just below the lowest note you expect.

### Accuracy

The tests use synthetic tones only. A sine and a plucked string read within 1 cent, harder tones (a weak or missing fundamental, a sawtooth) within 3 cents, and a glide within 5 cents. Silence and white noise read as unvoiced. Judge a tuner with your own recordings.

### Limits

- **One sound at a time.** A chord gives whichever period dominates, and a mix gives the bass or the loudest voice. Separate the source first.
- **A louder layer an octave below wins**, and its `clarity` stays high. Clarity says how periodic the sound is, not that it is the pitch you meant.
- **Isolated octave errors** are removed by `smoothing` (default 5 frames).

### Live pitch

`LivePitch(context, options?)` is a pass-through tap like `LiveLoudness`. Wire `source → tuner.input`, then `tuner.output → destination`, or nothing: a dead-end branch keeps measuring, which is the usual way to add a tuner to a microphone you already play. `cells.reading` is a tracked cell.

```typescript
import { effect } from "@audiorective/core";
import { LivePitch } from "@audiorective/analysis/live";

declare const ctx: AudioContext;
declare const guitar: MediaStreamAudioSourceNode; // the microphone or the instrument input

const tuner = new LivePitch(ctx, { minHz: 70 }); // a guitar's low E is 82 Hz: a 32 ms window
await tuner.ready; // the worklet loads asynchronously; nothing is read until then
guitar.connect(tuner.input); // a dead end: no output needed

effect(() => {
  const reading = tuner.cells.reading.value; // reactive, up to 100 times a second
  // `voiced` narrows the reading: in this branch `note`, `cents` and `hz` are plain values, not `| null`
  console.log(
    reading.voiced
      ? `${reading.note} ${reading.cents.toFixed(0)} c (${reading.hz.toFixed(1)} Hz, clarity ${reading.clarity.toFixed(2)})`
      : "no pitch",
  );
});
```

`cells.reading` holds a `LivePitchReading`, a `PitchReading` plus `time`. After `if (reading.voiced)`, the fields `hz`, `midi`, `note` and `cents` are plain values, not `| null`.

`time` is in context time, the clock of `ctx.currentTime`. It is when the sound entered the tap, not when it is heard. To draw a reading where it is heard, keep it in context time and convert only at the end with `engine.time` (see [Page time and audio time](./core-time.md#page-time-and-audio-time-enginetime)). `tuner.detectionLatency` is the longest a sound waits before a reading reports it.

```typescript
import { effect } from "@audiorective/core";
import { LivePitch } from "@audiorective/analysis/live";

declare const ctx: AudioContext;
declare const voice: MediaStreamAudioSourceNode;

const tuner = new LivePitch(ctx, { minHz: 70, hold: 0 }); // a corrector or a measurement wants hold: 0, a display a longer one
await tuner.ready;
voice.connect(tuner.input);

const curve: { time: number; hz: number | null }[] = []; // the pitch curve of the take, on the audio clock
effect(() => {
  const reading = tuner.cells.reading.value;
  curve.push({ time: reading.time, hz: reading.hz });
});
// The readout of "how late is this": the longest delay from a sound to its reading, in seconds. No calibration run needed.
console.log(`detection ${(tuner.detectionLatency * 1000).toFixed(0)} ms (window ${tuner.window * 1000} ms, hop ${tuner.hop * 1000} ms)`);
```

`cells.reading` is replaced only when a pitch field changes, so a perfectly steady synthesized tone pushes no new reading. To get a value on every tick, poll `cells.reading.value` on your own clock. A display wants a longer `hold`, so the note stays readable while a string dies away. A pitch corrector or a measurement wants `hold: 0`, because a held reading is stale pitch carried into the next sound. In an offline graph, `await tuner.ready` before `startRendering()`. `dispose()` ends the worklet.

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

## Write your own analyzer

There are five levels. Use the lowest one that fits.

### 1. Your own method for an existing category

`defineAnalyzer(kind, info, run)` wraps a function. Before it runs, the audio is downmixed to mono and resampled to `info.sampleRate`. After it, the result passes `normalizeAnalysis`, so a broken result fails with `AnalysisResultError` naming the field. Pass `{ run, toResult }` when `run` produces something richer than the result. Then `native()` returns what `run` produced. `defineAnalyzer` registers nothing: to list the analyzer in `catalog` and let `createAnalyzer` build it, pass it to `registerAnalyzer(info, () => analyzer)`.

```typescript
import { defineAnalyzer } from "@audiorective/analysis";

export const energyOnsets = defineAnalyzer(
  "onsets",
  { id: "onsets/energy", name: "Energy jumps", license: "MIT", sampleRate: 22050, pastEnd: "clip" },
  ({ mono, sampleRate }, { signal, onProgress }) => {
    const hop = 512;
    const times: number[] = [];
    let previous = 0;
    for (let start = 0; start + hop <= mono.length; start += hop) {
      signal?.throwIfAborted(); // between steps; the wrapper also checks before and after
      let energy = 0;
      for (let i = start; i < start + hop; i++) energy += mono[i]! * mono[i]!;
      if (energy > 4 * previous + 1e-4) times.push(start / sampleRate);
      previous = energy;
      if ((start / hop) % 256 === 0) onProgress(start / mono.length); // (fraction, stage?)
    }
    return { times };
  },
);
```

`info` needs `id`, `name`, `license` and `sampleRate` (a number or `"native"`). Your function gets `{ mono, sampleRate, duration, source }`. `mono` is shared and cached, so do not write to it. A time past the end fails with `AnalysisResultError` unless you set `pastEnd: "clip"`.

### 2. Your own model

`defineModelAnalyzer(kind, info, { load, run, toResult?, release? })` is `defineAnalyzer` for a model. It owns the lazy load, the serial queue, `release` on `dispose()` and the two views of one run. You pass no type arguments: the kind, what `load` returns and what `run` returns give the types.

```typescript
import { createAnalyzer, defineModelAnalyzer, registerAnalyzer, type KeyTonic, type OrtModule } from "@audiorective/analysis";
import { fetchVerified } from "@audiorective/analysis/dsp";

declare const ort: OrtModule; // the onnxruntime-web module your app imported
declare const MODEL_SHA256: string;

const info = { id: "key/mine", kind: "key", name: "My key model", license: "MIT", sampleRate: 16000, downloadBytes: 5_000_000 } as const;

const TONICS: readonly KeyTonic[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// A model that takes mono 16 kHz audio [1, samples] and returns 24 probabilities: 12 major keys from C, then 12 minor keys from C (this model's own order;
// the built-in S-KEY answers 12 major keys from A, then 12 minor keys from B).
export const myKeyAnalyzer = (ort: OrtModule) =>
  defineModelAnalyzer("key", info, {
    load: async ({ signal, onProgress }) => {
      const bytes = await fetchVerified("key", "/models/key.onnx", MODEL_SHA256, { signal, onProgress });
      return ort.InferenceSession.create(bytes); // typed: a session with run() and release(), no cast
    },
    run: async (session, { mono }) => {
      const out = await session.run({ audio: new ort.Tensor("float32", mono, [1, mono.length]) });
      return { probabilities: { data: out.probs!.data as Float32Array, frames: 1, classes: 24 } }; // native: { data, frames, classes }
    },
    toResult: ({ probabilities }) => {
      const scores = Array.from(probabilities.data, (score, i) => ({
        tonic: TONICS[i % 12]!,
        mode: i < 12 ? ("major" as const) : ("minor" as const),
        score,
      }));
      scores.sort((a, b) => b.score - a.score);
      const best = scores[0]!;
      return { tonic: best.tonic, mode: best.mode, confidence: best.score, scores }; // confidence: the top probability
    },
    release: (session) => session.release(),
  });

// Make it reachable by its catalog id, like the built-ins: it then shows up in catalog("key") and `createAnalyzer` builds it with the `ort` of the call.
registerAnalyzer(info, ({ ort }) => {
  if (!ort) throw new TypeError('"key/mine" runs an ONNX model: pass options.ort to createAnalyzer');
  return myKeyAnalyzer(ort);
});

export const myKey = await createAnalyzer("key/mine", { ort }); // or call myKeyAnalyzer(ort) yourself
```

`registerAnalyzer` comes last because the catalog lists info and must not build anything, while the model analyzer needs the `ort` of the `createAnalyzer` call.

- **Probability to `confidence`.** A model that ends in a softmax reports the probability of its best class as `confidence` and lists every class in `scores`, best first.
- **Native output.** Give array outputs as `{ data, frames, classes }`: the value of frame `t` and class `c` is `data[t * classes + c]`.
- **Parts in `/dsp`.** `preparePCM`, `fetchVerified`, `lazy` and `serialQueue` are the parts `defineModelAnalyzer` uses, for code that does not fit it. `fft`, `createStft`, `melFilterbank` and `windowFunction` build a front end (see [Spectrum](#spectrum)).

### 3. Wrap a third-party wasm library

A library that analyzes audio in its own WebAssembly (Essentia.js, a Rust or C++ build) is wrapped with the same two calls as a model: `defineModelAnalyzer` for the analyzer, `registerAnalyzer` to list it. It needs no `ort`, so `createAnalyzer("beats/essentia")` takes no options. Never add such a library to the package or make it a default: your app depends on it and decides who sees it.

- **Create the wasm module once per Worker**, in a module-level promise, and clear the promise when it rejects. `load` creates an instance from it, and `release` frees the instance.
- **Free what the library allocates.** Embind-style wasm returns vectors that JavaScript's garbage collector does not free. Call `.delete()` on every vector, in a `finally`, or each run leaks wasm memory.
- **Set `info.sampleRate`** to what the library needs. Put its SPDX `license` in `info`, and `copyleft: true` for a copyleft one.
- **Run it in a Worker.** The calls are synchronous wasm.

The pattern, with a stand-in for the library's API:

```typescript
import { defineModelAnalyzer, registerAnalyzer } from "@audiorective/analysis";

// What the library gives you: a wasm module you create instances from, and an instance with a method that returns a vector you must free.
interface Vector {
  delete(): void;
}
interface Engine {
  toVector(samples: Float32Array): Vector;
  tempo(signal: Vector): { bpm: number; ticks: Vector };
  toArray(vector: Vector): number[];
  delete(): void; // frees the instance
}
interface WasmModule {
  createEngine(): Engine;
}
declare function initWasm(): Promise<WasmModule>; // the library's own async start-up

let wasm: Promise<WasmModule> | undefined; // one per Worker
const loadWasm = (): Promise<WasmModule> => {
  const pending = (wasm ??= initWasm());
  pending.catch(() => (wasm = undefined)); // a failure is never kept
  return pending;
};

const info = { id: "beats/wasm-lib", name: "A wasm tempo library", license: "AGPL-3.0", copyleft: true, sampleRate: 44100 } as const;

const wasmBeats = () =>
  defineModelAnalyzer("beats", info, {
    load: async () => (await loadWasm()).createEngine(), // an instance, not the module
    release: (engine) => engine.delete(), // the wasm memory stays; the instance goes
    run: (engine, { mono }) => {
      const signal = engine.toVector(mono);
      try {
        const { bpm, ticks } = engine.tempo(signal);
        try {
          return { bpm, ticks: engine.toArray(ticks) }; // native(): what the library produced
        } finally {
          ticks.delete();
        }
      } finally {
        signal.delete(); // every vector, also when the run throws
      }
    },
    toResult: ({ bpm, ticks }) => ({ beats: ticks, bpm }), // typed as BeatsResult
  });

registerAnalyzer({ ...info, kind: "beats" }, () => wasmBeats());
// later, in the Worker: const beats = await createAnalyzer("beats/wasm-lib"); no options
```

Essentia.js is AGPL-3.0, so its entries set `copyleft: true`, and a closed-source commercial app keeps them out of its menu. This wraps its `RhythmExtractor2013` and `KeyExtractor`:

```typescript fragment: imports essentia.js, which the doc check does not install (AGPL-3.0, an app dependency, never a dependency of this repository)
// essentia-shims.d.ts: the ES builds have no types
declare module "essentia.js/dist/essentia-wasm.es.js" {
  /** The Emscripten module object; `EssentiaJS` appears once the inlined wasm has been instantiated. */
  export const EssentiaWASM: { EssentiaJS?: unknown };
}
declare module "essentia.js/dist/essentia.js-core.es.js" {
  import type Essentia from "essentia.js/dist/core_api";
  const EssentiaClass: new (wasm: unknown, isDebug?: boolean) => Essentia;
  export default EssentiaClass;
}

// essentia.ts
import { defineModelAnalyzer, registerAnalyzer, type KeyTonic } from "@audiorective/analysis";
import type Essentia from "essentia.js/dist/core_api";

const NOTES = "Essentia.js (wasm, AGPL-3.0: using it obliges your app to release its source under the AGPL). Needs 44.1 kHz.";
const base = { license: "AGPL-3.0", copyleft: true, sampleRate: 44100, downloadBytes: 1_900_000, notes: NOTES } as const;
const beatsInfo = { ...base, id: "beats/essentia", name: "Essentia RhythmExtractor2013" } as const;
const keyInfo = { ...base, id: "key/essentia", name: "Essentia KeyExtractor" } as const;

// The wasm module: imported and initialised once per Worker. It starts asynchronously, so wait for the runtime to appear.
let wasmReady: Promise<(typeof import("essentia.js/dist/essentia-wasm.es.js"))["EssentiaWASM"]> | undefined;
function loadWasm() {
  wasmReady ??= (async () => {
    const { EssentiaWASM } = await import("essentia.js/dist/essentia-wasm.es.js");
    for (let i = 0; i < 1000 && !EssentiaWASM.EssentiaJS; i++) await new Promise((r) => setTimeout(r, 10));
    if (!EssentiaWASM.EssentiaJS) throw new Error("Essentia wasm did not initialise");
    return EssentiaWASM;
  })();
  wasmReady.catch(() => (wasmReady = undefined)); // a failure is never kept
  return wasmReady;
}

// load: an Essentia instance on the shared wasm. release: free the instance (the wasm memory stays for the Worker).
async function loadEssentia(): Promise<Essentia> {
  const wasm = await loadWasm();
  const { default: EssentiaClass } = await import("essentia.js/dist/essentia.js-core.es.js");
  return new EssentiaClass(wasm);
}
function releaseEssentia(essentia: Essentia): void {
  essentia.shutdown();
  essentia.delete();
}

// Embind vectors are not garbage collected: free the one you made, and every one an algorithm hands back.
type Vector = { delete(): void };
function withVector<T>(essentia: Essentia, samples: Float32Array, fn: (vector: Vector) => T): T {
  const vector = essentia.arrayToVector(samples) as Vector;
  try {
    return fn(vector);
  } finally {
    vector.delete();
  }
}
function toArray(essentia: Essentia, vector: Vector): number[] {
  const out = Array.from(essentia.vectorToArray(vector));
  vector.delete();
  return out;
}

interface RhythmOutput {
  bpm: number;
  confidence: number;
  ticks: Vector;
  estimates: Vector;
  bpmIntervals: Vector;
}
interface EssentiaKeyNative {
  key: string;
  scale: string;
  strength: number;
}

// K ("beats"), Model (Essentia) and Native (what run returns) are inferred; toResult is checked against BeatsResult.
export const essentiaBeatsAnalyzer = () =>
  defineModelAnalyzer("beats", beatsInfo, {
    load: loadEssentia,
    release: releaseEssentia,
    run: (essentia, { mono }, { signal, onProgress }) => {
      signal?.throwIfAborted();
      onProgress(0, "rhythm");
      const r = withVector(essentia, mono, (v) => essentia.RhythmExtractor2013(v, 208, "multifeature", 40) as RhythmOutput);
      const ticks = toArray(essentia, r.ticks);
      r.estimates.delete();
      r.bpmIntervals.delete();
      onProgress(1, "rhythm");
      return { ticks, bpm: r.bpm, confidence: r.confidence }; // native(): everything Essentia said
    },
    toResult: ({ ticks, bpm }) => ({ beats: ticks, bpm }),
  });

// Essentia names keys with flats ("Eb"); KeyTonic spells sharps. A name we cannot map is an error, and the compiler checks the rest of the shape.
const FLAT_TO_SHARP: Readonly<Record<string, KeyTonic>> = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
const TONICS: readonly KeyTonic[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
function toTonic(name: string): KeyTonic {
  const tonic = TONICS.find((t) => t === name) ?? FLAT_TO_SHARP[name];
  if (!tonic) throw new RangeError(`Essentia returned a key name we cannot map: ${name}`);
  return tonic;
}

export const essentiaKeyAnalyzer = () =>
  defineModelAnalyzer("key", keyInfo, {
    load: loadEssentia,
    release: releaseEssentia,
    run: (essentia, { mono }, { signal }) => {
      signal?.throwIfAborted();
      return withVector(essentia, mono, (v) => essentia.KeyExtractor(v) as EssentiaKeyNative);
    },
    toResult: ({ key, scale, strength }) => ({
      tonic: toTonic(key),
      mode: scale === "minor" ? "minor" : "major",
      confidence: Math.min(1, Math.max(0, strength)),
    }),
  });

export function registerEssentiaAnalyzers(): void {
  registerAnalyzer({ ...beatsInfo, kind: "beats" }, () => essentiaBeatsAnalyzer());
  registerAnalyzer({ ...keyInfo, kind: "key" }, () => essentiaKeyAnalyzer());
}

// worker.ts: create by id with no options, run, dispose.
import { createAnalyzer } from "@audiorective/analysis";
import type { PCMData } from "@audiorective/core";
import { registerEssentiaAnalyzers } from "./essentia";

registerEssentiaAnalyzers();
type Reply = { type: "done"; bpm: number; tonic: string; mode: string } | { type: "error"; message: string };
const post = (message: Reply): void => postMessage(message); // typed, no cast of `self`

self.onmessage = async (event: MessageEvent<PCMData>) => {
  const beats = await createAnalyzer("beats/essentia"); // no `ort`: there is no ONNX model
  const key = await createAnalyzer("key/essentia");
  try {
    const tempo = await beats(event.data);
    const found = await key(event.data);
    post({ type: "done", bpm: tempo.bpm ?? 0, tonic: found.tonic, mode: found.mode });
  } catch (error) {
    post({ type: "error", message: String(error) });
  } finally {
    await beats.dispose(); // frees the Essentia instances; the next call makes new ones from the same wasm
    await key.dispose();
  }
};
```

### 4. Combine analyzers

`withOptions(analyzer, defaults | adjust)` gives every call default options. `fallbackAnalyzer(primary, fallback)` is "the server first, the built-in if it fails". `fallback` is an analyzer, or a function that makes one on first need. Both return a `DescribedAnalyzer`. An analyzer that sends the audio to a server must send it untouched: declare `sampleRate: "native"` and read `source` instead of `mono`.

```typescript fragment: needs a server and onnxruntime-web, which the doc check does not provide
import * as ort from "onnxruntime-web/wasm";
import { createAnalyzer, fallbackAnalyzer, withOptions, type DescribedAnalyzer } from "@audiorective/analysis";

declare const serverBeats: DescribedAnalyzer<"beats">; // e.g. defineAnalyzer("beats", { sampleRate: "native", ... }, ({ source }) => upload(source))

const beats = withOptions(
  fallbackAnalyzer(serverBeats, () => createAnalyzer("beats/beat-this-small0", { ort })),
  { onProgress: (fraction, stage) => console.log(stage, fraction) },
);
// beats(audio) asks the server and, if it is down, runs the built-in; dispose() releases both.
```

### 5. A new category

A result that fits no built-in kind (song sections, a transcription) is a category of your own. Say what its result is, register its gate, then write analyzers of it as for a built-in.

1. **The type.** Add it to `AnalysisResults` by declaration merging, as in the example below.
2. **The gate.** `defineAnalysisKind(kind, gate)` registers the checker every result of the kind passes and returns a **handle**. `gate(raw, ctx)` returns the result as a fresh value, or rejects it with `ctx.fail`. `ctx` is a `GateContext` with the checks `times`, `spans`, `number` and `string`.
3. **Use the handle.** Pass it where a kind goes: `httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer`, `registerAnalyzer`, `normalizeAnalysis` and `catalog`. Export it from the module that registers it and import it where you use it, so the registration runs first. A kind name used before its registration throws `TypeError`.

```typescript
import {
  catalog,
  createAnalyzer,
  defineAnalysisKind,
  defineAnalyzer,
  httpAnalyzer,
  normalizeAnalysis,
  registerAnalyzer,
} from "@audiorective/analysis";

declare module "@audiorective/analysis" {
  interface AnalysisResults {
    segments: { readonly segments: readonly { start: number; end: number; label: string }[] };
  }
}

export const segmentsKind = defineAnalysisKind("segments", (raw, ctx) => {
  const { segments } = (raw ?? {}) as { segments?: unknown };
  const list = ctx.spans("segments", segments); // ascending and non-overlapping; bad times, overlaps and empty labels fail with the field named
  if (list.length > 0 && list[0]!.start !== 0) ctx.fail("segments[0].start", "must be 0: the segments cover the whole piece");
  return { segments: list };
});

const halves = defineAnalyzer(segmentsKind, { id: "segments/halves", name: "Two halves", license: "MIT", sampleRate: "native" }, ({ duration }) => ({
  segments: [
    { start: 0, end: duration / 2, label: "first half" },
    { start: duration / 2, end: duration, label: "second half" },
  ],
}));
registerAnalyzer({ id: "segments/halves", kind: segmentsKind, name: "Two halves", license: "MIT", sampleRate: "native" }, () => halves);

console.log(catalog(segmentsKind).map((info) => info.id)); // ["segments/halves"]
const same = await createAnalyzer("segments/halves"); // no model, so no options
const server = httpAnalyzer(segmentsKind, { url: "https://analysis.example/segments" }); // the server answers { version: 1, kind: "segments", result }
console.log(
  normalizeAnalysis(
    segmentsKind,
    {
      segments: [
        { start: 4, end: 8, label: "chorus" },
        { start: 0, end: 4, label: "verse" },
      ],
    },
    8,
  ),
  same.info.kind,
  server.info.id,
);
```

## Common errors

`normalizeAnalysis` throws `TypeError` for an unknown kind and `RangeError` for a bad duration; `fft`, `windowFunction` and `measureSpectrogram` throw `SpectrumArgumentError` (a `RangeError` whose `argument` names the offender); the other errors are `AnalysisResultError` (the analyzer's output broke a rule) and `AnalysisRequestError` (`httpAnalyzer` or `beatThisAnalyzer` got no valid answer; `status` is the HTTP status when a response arrived, `cause` the underlying error).

| Message                                                                                                                                                   | Cause                                                                                                                                                                                                                          | Fix                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Analysis result for "<kind>" is invalid: <field> must be an array of times in seconds.`                                                                  | The result field is not an array                                                                                                                                                                                               | Return arrays of seconds.                                                                                                                                                        |
| `Analysis result for "<kind>" is invalid: <field> must be a finite number.`                                                                               | A time or `bpm` is `NaN`, `Infinity` or not a number                                                                                                                                                                           | Fix the engine's output or filter such values before returning.                                                                                                                  |
| `Analysis result for "<kind>" is invalid: <field> must be within 0 and the audio duration (<n> s).`                                                       | A time is negative or past the end of the audio                                                                                                                                                                                | Convert frames to seconds with the audio's sample rate; check the unit.                                                                                                          |
| `Analysis result for "<kind>" is invalid: <field> must also be one of the beats.`                                                                         | A downbeat time is not in `beats`                                                                                                                                                                                              | Derive downbeats from the same beat list.                                                                                                                                        |
| `Analysis result for "<kind>" is invalid: bpm must be a finite number above 0.`                                                                           | `bpm` is 0, negative, `NaN` or not a number                                                                                                                                                                                    | Omit `bpm` when unknown.                                                                                                                                                         |
| `Analysis result for "<kind>" is invalid: result must be an object.`                                                                                      | The result is `null`, an array or a primitive                                                                                                                                                                                  | Return the object shape of the kind.                                                                                                                                             |
| `Analysis result for "<kind>" is invalid: tempoCandidates must be an array of { bpm, weight }.`                                                           | `tempoCandidates` is not an array                                                                                                                                                                                              | Return a list of `{ bpm, weight }` or omit it.                                                                                                                                   |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>] must be an object { bpm, weight }.`                                                        | A candidate is not an object                                                                                                                                                                                                   | Return `{ bpm, weight }` objects.                                                                                                                                                |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>].bpm must be a finite number above 0.`                                                      | A candidate's `bpm` is 0, negative, `NaN` or not a number                                                                                                                                                                      | Drop that candidate.                                                                                                                                                             |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>].weight must be a number from 0 to 1.`                                                      | A weight is missing, negative, above 1 or `NaN`                                                                                                                                                                                | Scale weights into 0 to 1.                                                                                                                                                       |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>].weight must not be larger than the weight before it (most likely first).`                  | The candidates are not sorted by weight                                                                                                                                                                                        | Sort with the largest weight first.                                                                                                                                              |
| `Beat This! model request failed: <reason>`                                                                                                               | The model could not be fetched (offline, CORS), its SHA-256 did not match or the session could not be created                                                                                                                  | Check the URL, the server's CORS headers and `modelSha256`; the next call retries.                                                                                               |
| `Beat This! model server answered HTTP <status>.`                                                                                                         | The model URL answered a non-2xx status                                                                                                                                                                                        | Fix the path; `error.status` has the code.                                                                                                                                       |
| `postprocessing must be "peaks" or "dbn"`                                                                                                                 | `postprocessing` is another value                                                                                                                                                                                              | Pass `"peaks"` or `"dbn"`.                                                                                                                                                       |
| `A custom modelUrl requires its explicit modelSha256`                                                                                                     | `beatThisAnalyzer({ modelUrl })` without `modelSha256` (a `TypeError` at creation; `skeyAnalyzer` says `A custom modelUrl requires modelSha256`)                                                                               | Pass the lowercase hex SHA-256 of the file, or drop `modelUrl` to use the pinned download.                                                                                       |
| `Analysis result for "<kind>" is invalid: tonic must be one of "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B".`                          | A key's `tonic` (also `scores[<i>].tonic`) is a flat name (`"Bb"`), lower case or missing                                                                                                                                      | Spell the tonic with sharps: B flat is `"A#"`.                                                                                                                                   |
| `Analysis result for "<kind>" is invalid: mode must be "major" or "minor".`                                                                               | A key's `mode` (also `scores[<i>].mode`) is anything else                                                                                                                                                                      | Return `"major"` or `"minor"`.                                                                                                                                                   |
| `Analysis result for "<kind>" is invalid: confidence must be a number from 0 to 1.`                                                                       | `confidence` is missing, negative, above 1 or `NaN`                                                                                                                                                                            | Scale it into 0 to 1; use 0 for no key.                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: scores must be an array of { tonic, mode, score }.`                                                             | `scores` is not an array                                                                                                                                                                                                       | Return a list of candidates or omit it.                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: scores[<i>] must be an object { tonic, mode, score }.`                                                          | A candidate is not an object                                                                                                                                                                                                   | Return `{ tonic, mode, score }` objects.                                                                                                                                         |
| `Analysis result for "<kind>" is invalid: scores[<i>].score must be a finite number.`                                                                     | A candidate's score is `NaN`, infinite or not a number                                                                                                                                                                         | Drop the candidate or fix the score.                                                                                                                                             |
| `Analysis result for "<kind>" is invalid: scores[<i>] must not repeat a key listed before it.`                                                            | The same tonic and mode is listed twice                                                                                                                                                                                        | List each of the 24 keys once.                                                                                                                                                   |
| `Analysis result for "<kind>" is invalid: scores[<i>].score must not be larger than the score before it (best first).`                                    | The candidates are not sorted by score                                                                                                                                                                                         | Sort with the largest score first.                                                                                                                                               |
| `Analysis result for "<kind>" is invalid: scores[0] must be the same key as tonic and mode.`                                                              | The best candidate is another key than the top-level one                                                                                                                                                                       | Set `tonic` and `mode` from the first candidate.                                                                                                                                 |
| `S-KEY model request failed: <reason>`                                                                                                                    | The model could not be fetched (offline, CORS), its SHA-256 did not match or the session could not be created                                                                                                                  | Check the URL, the server's CORS headers and `modelSha256`; the next call retries.                                                                                               |
| `S-KEY model server answered HTTP <status>.`                                                                                                              | The model URL answered a non-2xx status                                                                                                                                                                                        | Fix the path; `error.status` has the code.                                                                                                                                       |
| `A custom modelUrl requires modelSha256`                                                                                                                  | `ddcOnsetsAnalyzer({ modelUrl })`, or `createAnalyzer("onsets/ddc", { modelUrl })`, without `modelSha256` (a `TypeError` at creation)                                                                                          | Pass the lowercase hex SHA-256 of the file, or drop `modelUrl` to use the pinned download.                                                                                       |
| `DDC model request failed: <reason>`                                                                                                                      | The model or its front-end table could not be fetched (offline, CORS), its SHA-256 did not match or the session could not be created                                                                                           | Check the URL, the server's CORS headers and `modelSha256`; the next call retries.                                                                                               |
| `DDC model server answered HTTP <status>.`                                                                                                                | The model URL answered a non-2xx status                                                                                                                                                                                        | Fix the path; `error.status` has the code.                                                                                                                                       |
| `S-KEY needs audio with at least one sample`                                                                                                              | The audio has no frames                                                                                                                                                                                                        | Skip empty clips.                                                                                                                                                                |
| `Download of <url> for "<kind>" answered HTTP <status>.`                                                                                                  | `fetchVerified` got a non-2xx status (an `AnalysisRequestError` with `status`)                                                                                                                                                 | Fix the URL or the server; a later call downloads again                                                                                                                          |
| `Download of <url> for "<kind>" failed: <reason>`                                                                                                         | The download failed (offline, CORS)                                                                                                                                                                                            | Check the network and CORS; a later call downloads again                                                                                                                         |
| `Download of <url> for "<kind>" has SHA-256 <actual>, expected <expected>.`                                                                               | The bytes do not match the checksum you gave                                                                                                                                                                                   | Re-download or fix the checksum; no session is made from unverified bytes                                                                                                        |
| `<name> model load failed: <reason>`                                                                                                                      | The `load` of a `defineModelAnalyzer` threw something that is not an `AnalysisRequestError`                                                                                                                                    | Fix `load`; the next call loads again                                                                                                                                            |
| `<name> needs at least <n> s of audio, got <m> s.`                                                                                                        | The audio is shorter than the analyzer's `minSeconds` (a `RangeError`)                                                                                                                                                         | Give it longer audio                                                                                                                                                             |
| `Analyzer "<id>" is of kind "<kind>", but its id says "<kind>".`                                                                                          | `createAnalyzer` built an analyzer whose `info.kind` differs from the id's prefix (a `TypeError`)                                                                                                                              | Make the factory return an analyzer of the kind in the id.                                                                                                                       |
| `Analyzer id "<id>" must be "<kind>/<name>": the category, a slash and a name.`                                                                           | `registerAnalyzer` got an id that does not start with its `kind` and a slash, or has no name (a `TypeError`)                                                                                                                   | Use an id such as `"key/mine"`.                                                                                                                                                  |
| `An analyzer needs a non-empty id.`                                                                                                                       | `defineAnalyzer` or `defineModelAnalyzer` got an empty `id` (a `TypeError`)                                                                                                                                                    | Give it an id such as `"onsets/mine"`                                                                                                                                            |
| `No analyzer with id "<id>" is in the catalog; catalog(kind) lists the ids.`                                                                              | `createAnalyzer` got an id that no built-in or `registerAnalyzer` call listed (a `TypeError`, as a rejection)                                                                                                                  | Use an id from `catalog(kind)`, or register yours with `registerAnalyzer`.                                                                                                       |
| `Analyzer "<id>": sampleRate must be a positive finite number or "native", got <value>`                                                                   | `info.sampleRate` is 0, negative, `NaN` or another string (a `RangeError`)                                                                                                                                                     | Pass the rate your function wants, or `"native"`                                                                                                                                 |
| `"<id>" is a built-in analyzer id; use another id.`                                                                                                       | `registerAnalyzer` got an id that a built-in has (a `TypeError`)                                                                                                                                                               | Use a unique id; registering your own id again just replaces it.                                                                                                                 |
| `preparePCM: sampleRate must be a positive finite number or "native", got <value>`                                                                        | `preparePCM` got an unusable rate (a `RangeError`)                                                                                                                                                                             | Pass a positive rate or `"native"`                                                                                                                                               |
| `The "<kind>" category has no built-in analyzer yet.`                                                                                                     | `defaultAnalyzerId` of a category with an empty catalog (none today; a `RangeError`)                                                                                                                                           | Define your own with `defineAnalyzer`, or pick from `catalog(kind)`                                                                                                              |
| `model must be "small0" or "final0"`                                                                                                                      | `beatThisAnalyzer({ model })` got another value (a `RangeError` at creation)                                                                                                                                                   | Use `"small0"` or `"final0"`, or `modelUrl` with `modelSha256`                                                                                                                   |
| `S-KEY reported <tonic> <mode>, which disagrees with the 24-key order of this package (<tonic> <mode>)`                                                   | A custom model answers in another key order than the pinned one (a `RangeError`)                                                                                                                                               | Use a model with the pinned output order.                                                                                                                                        |
| `Analysis result for "<kind>" is invalid: <field> must be null or a finite number.`                                                                       | A loudness level is a string, `NaN` or infinite                                                                                                                                                                                | Return `null` for a level that does not exist.                                                                                                                                   |
| `frame.length must be a power of two from 2 to 65536, got <n>.`                                                                                           | `fft` got a frame whose length is not a power of two                                                                                                                                                                           | Pad or cut the frame to a power of two.                                                                                                                                          |
| `fftSize must be a power of two from 2 to 65536, got <n>.`                                                                                                | `measureSpectrogram` got an invalid `fftSize`                                                                                                                                                                                  | Use 256, 512, 1024, 2048 ...                                                                                                                                                     |
| `hop must be a whole number of samples of at least 1, got <n>.`                                                                                           | `measureSpectrogram` got a `hop` that is 0, negative or fractional                                                                                                                                                             | Use a whole number of samples.                                                                                                                                                   |
| `melBands must be a whole number of at least 1, got <n>.`                                                                                                 | `measureSpectrogram` got an invalid `melBands`                                                                                                                                                                                 | Use a whole number from 1 up.                                                                                                                                                    |
| `minHz and maxHz must satisfy 0 <= minHz < maxHz <= <nyquist> (the Nyquist frequency), got <min> and <max>.`                                              | The mel range is empty or above the Nyquist frequency                                                                                                                                                                          | Keep `maxHz` at or below half the sample rate.                                                                                                                                   |
| `length must be a whole number of at least 1, got <n>.`                                                                                                   | `windowFunction` got a length below 1 or fractional                                                                                                                                                                            | Pass the window length in samples.                                                                                                                                               |
| `registerWorklet: this AudioContext has no audioWorklet, so "audiorective-live-loudness" cannot be loaded. ...`                                           | `LiveLoudness.ready` rejects: no AudioWorklet (insecure origin or old browser)                                                                                                                                                 | Serve over HTTPS or localhost; the meter then stays at `null` values.                                                                                                            |
| `Unknown analysis kind "<kind>": register it with defineAnalysisKind first, and use its handle so the registration runs before the use.`                  | A function that takes a kind got a name nobody registered (a `TypeError`): a typo, or a kind of your own used before its module ran                                                                                            | Use `onsets`, `beats`, `key`, `loudness`, `tags`, or register the kind and pass its handle.                                                                                      |
| `Unknown analysis kind: the value is neither a kind name nor a handle returned by defineAnalysisKind.`                                                    | A function that takes a kind got something else (a `TypeError`)                                                                                                                                                                | Pass the kind's name or the handle `defineAnalysisKind` returned.                                                                                                                |
| `"<kind>" is a built-in analysis kind; use another name.`                                                                                                 | `defineAnalysisKind` got `onsets`, `beats`, `key`, `loudness` or `tags` (a `TypeError`)                                                                                                                                        | Name your category differently; built-in kinds cannot be replaced.                                                                                                               |
| `An analysis kind needs a non-empty name without "/", got <name>.`                                                                                        | `defineAnalysisKind` got an empty name or one with a slash (a `TypeError`)                                                                                                                                                     | Use a name such as `"sections"`: ids are `"<kind>/<name>"`.                                                                                                                      |
| `defineAnalysisKind("<kind>"): the gate must be a function.`                                                                                              | The second argument is not a function (a `TypeError`)                                                                                                                                                                          | Pass `(raw, ctx) => result`.                                                                                                                                                     |
| `Analysis result for "<kind>" is invalid: result could not be checked: <reason>`                                                                          | A gate of your own threw something that is not an `AnalysisResultError` (a missing property of `null`, say)                                                                                                                    | Check the shape with `ctx.fail(...)` before reading it.                                                                                                                          |
| `Analysis result for "<kind>" is invalid: <field> must be at least <n>.`                                                                                  | `ctx.number` got a value below its `min`                                                                                                                                                                                       | Return a value inside the range.                                                                                                                                                 |
| `Analysis result for "<kind>" is invalid: <field> must be at most <n>.`                                                                                   | `ctx.number` got a value above its `max`, or a tag's `score` above 1                                                                                                                                                           | Return a value inside the range.                                                                                                                                                 |
| `Analysis result for "<kind>" is invalid: <field> must be a string.`                                                                                      | `ctx.string` got another type                                                                                                                                                                                                  | Return a string.                                                                                                                                                                 |
| `Analysis result for "<kind>" is invalid: <field> must be an array of { start, end, label }.`                                                             | `ctx.spans` got a value that is not an array                                                                                                                                                                                   | Return a list of spans.                                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: <field> must be an object { start, end, label }.`                                                               | A span is not an object                                                                                                                                                                                                        | Return `{ start, end, label }` objects.                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: <field> must be after start.`                                                                                   | A span ends at or before its start                                                                                                                                                                                             | Return spans with `start < end`.                                                                                                                                                 |
| `Analysis result for "<kind>" is invalid: <field> must be a non-empty string.`                                                                            | A span's `label`, or a tag's `label`, `id` or the result's `vocabulary`, is empty, blank or not a string                                                                                                                       | Give it a name.                                                                                                                                                                  |
| `Analysis result for "<kind>" is invalid: tags must be an array of { label, id, score }.`                                                                 | A tags result has no `tags` array                                                                                                                                                                                              | Return `{ tags: [...], vocabulary }`.                                                                                                                                            |
| `Analysis result for "<kind>" is invalid: tags[<i>] must be an object { label, id, score }.`                                                              | A tag is not an object                                                                                                                                                                                                         | Return `{ label, id, score }` objects.                                                                                                                                           |
| `Analysis result for "<kind>" is invalid: tags[<i>].id must be unique (<id> is listed before it).`                                                        | Two tags have the same `id`                                                                                                                                                                                                    | Give each label its own id.                                                                                                                                                      |
| `EfficientAT model request failed: <reason>`                                                                                                              | The model or one of its tables could not be fetched (offline, CORS), its SHA-256 did not match or the session could not be created                                                                                             | Check the URL, the server's CORS headers and `modelSha256`; the next call retries.                                                                                               |
| `EfficientAT model server answered HTTP <status>.`                                                                                                        | The model URL answered a non-2xx status                                                                                                                                                                                        | Fix the path; `error.status` has the code.                                                                                                                                       |
| `padToSeconds must be a positive finite number of seconds, got <value>`                                                                                   | `efficientAtAnalyzer({ padToSeconds })` got 0, a negative number, `NaN` or `Infinity` (a `RangeError` at creation)                                                                                                             | Pass seconds above 0, or leave it out.                                                                                                                                           |
| `padToSeconds (<n> s) is shorter than the audio (<m> s).`                                                                                                 | `padToSeconds` is below the clip's length (a `RangeError`); audio is never cut                                                                                                                                                 | Raise `padToSeconds`, or do not set it.                                                                                                                                          |
| `EfficientAT needs audio with at least one sample.`                                                                                                       | The audio has no frames (a `RangeError`)                                                                                                                                                                                       | Skip empty clips.                                                                                                                                                                |
| `EfficientAT needs more than 513 samples at 32000 Hz (0.016 s); pass padToSeconds to pad short audio.`                                                    | The clip is shorter than the front end accepts, padding included (a `RangeError`)                                                                                                                                              | Give it longer audio, or set `padToSeconds`.                                                                                                                                     |
| `EfficientAT needs finite samples (no NaN or Infinity).`                                                                                                  | A sample is `NaN` or infinite (a `TypeError`)                                                                                                                                                                                  | Fix the decoder output.                                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: segments must be an array of { start, end, label }.`                                                            | A chords result (or any kind whose gate uses `GateContext.spans`) has no `segments` array                                                                                                                                      | Return `{ segments: [...], vocabulary }`.                                                                                                                                        |
| `Analysis result for "<kind>" is invalid: segments[<i>] must be an object { start, end, label }.`                                                         | A chord stretch is not an object                                                                                                                                                                                               | Return `{ start, end, label }` objects.                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: segments[<i>].end must be after start.`                                                                         | A stretch ends at or before its start                                                                                                                                                                                          | Drop empty stretches; times are seconds.                                                                                                                                         |
| `Analysis result for "<kind>" is invalid: segments[<i>].label must be a non-empty string.`                                                                | A chord has an empty, blank or non-string label                                                                                                                                                                                | Use `"N"` for no chord and `"X"` for unknown, not an empty string.                                                                                                               |
| `Analysis result for "<kind>" is invalid: segments[<i>].start must not begin before the segment before it ends.`                                          | Two chord stretches overlap (after sorting by start)                                                                                                                                                                           | Cut the stretches so each begins where or after the one before it ends.                                                                                                          |
| `LV-Chordia model request failed: <reason>`                                                                                                               | The model or one of its tables could not be fetched (offline, CORS), its SHA-256 did not match, the Soxr wasm could not be loaded or the session could not be created                                                          | Check the URL, the server's CORS headers and `modelSha256`; for the resampler check that `soxr.wasm` is served beside `chords.js` or pass `soxr.wasmUrl`; the next call retries. |
| `LV-Chordia model server answered HTTP <status>.`                                                                                                         | The model URL answered a non-2xx status                                                                                                                                                                                        | Fix the path; `error.status` has the code.                                                                                                                                       |
| `LV-Chordia needs audio with at least 2 samples at 22 050 Hz.`                                                                                            | The audio has fewer than 2 samples after resampling (a `RangeError`)                                                                                                                                                           | Skip empty clips.                                                                                                                                                                |
| `LV-Chordia needs finite samples (no NaN or Infinity).`                                                                                                   | A sample is `NaN` or infinite (a `TypeError`)                                                                                                                                                                                  | Fix the decoder output.                                                                                                                                                          |
| `madmom <task> needs the licence acknowledgement: madmom's models are CC BY-NC-SA 4.0 (non-commercial use only); pass acceptNoncommercialLicense: true …` | A madmom factory (`madmomKeyAnalyzer`, `madmomOnsetsAnalyzer`, `madmomChordsAnalyzer`, `madmomBeatsAnalyzer`) was called without `acceptNoncommercialLicense: true` (a `TypeError` at creation; nothing is created or fetched) | Pass `acceptNoncommercialLicense: true` only if you have read the CC BY-NC-SA 4.0 licence and your use is non-commercial; otherwise use the default analyzer of the category.    |
| `Analyzer "<id>" (<licence>) is for non-commercial use only; pass acceptNoncommercialLicense: true …`                                                     | `createAnalyzer` was given an id whose `commercialUse` is false (the madmom ids, or one you registered so) without `acceptNoncommercialLicense: true` (a `TypeError`, before the entry is imported or anything is fetched)     | Same as above; filter such entries out of a commercial product's menu with `catalog(kind).filter((info) => info.commercialUse && !info.copyleft)`.                               |
| `Pass assets or modelUrl, not both`                                                                                                                       | A madmom factory got `assets` and `modelUrl` together (a `TypeError` at creation)                                                                                                                                              | `assets` replaces every file of the task, `modelUrl` only the network; pass one.                                                                                                 |
| `madmom model request failed: <reason>`                                                                                                                   | A file of the task could not be fetched (offline, CORS), its SHA-256 did not match, or the session could not be created                                                                                                        | Check the URLs, the server's CORS headers and the checksums (`modelSha256`, `assets`); the next call retries.                                                                    |
| `madmom model server answered HTTP <status>.`                                                                                                             | A file URL answered a non-2xx status                                                                                                                                                                                           | Fix the path; `error.status` has the code.                                                                                                                                       |
| `madmom <task> needs at least 6 s of audio at 44 100 Hz.`                                                                                                 | The audio is shorter than 6 s after resampling to 44 100 Hz (a `RangeError`; the catalog's `minSeconds` rejects shorter audio first, with `<name> needs at least 6 s of audio, got <n> s.`)                                    | Check `info.minSeconds` and skip or pad short clips yourself.                                                                                                                    |
| `madmom <task> needs finite samples (no NaN or Infinity).`                                                                                                | A sample is `NaN` or infinite (a `TypeError`)                                                                                                                                                                                  | Fix the decoder output.                                                                                                                                                          |
| `madmom's key output must have 24 labels and 24 probabilities`                                                                                            | The key network returned another number of outputs (a `RangeError`; a `modelUrl` or `assets` network that is not madmom's key model)                                                                                           | Serve the pinned `key.onnx`.                                                                                                                                                     |
| `madmom reported the key label "<label>", which this package cannot read`                                                                                 | The key label map holds a spelling outside `A` to `G#` with `major` or `minor` (a `RangeError`)                                                                                                                                | Use the pinned vendored entry; this package reads madmom's own 24 spellings.                                                                                                     |
| `madmom reported <label> (index <i>), which disagrees with its own probabilities (<tonic> <mode>)`                                                        | The entry's best key is not the key the 24 probabilities put first (a `RangeError`)                                                                                                                                            | Report it with the model files used; the pinned ones agree.                                                                                                                      |
| `soxr.factory must be a function`                                                                                                                         | `lvChordiaAnalyzer({ soxr: { factory } })` got something else (a `TypeError` at creation)                                                                                                                                      | Pass the `Soxr` factory of `wasm-audio-resampler` as a function, or leave it out.                                                                                                |
| `normalizeAnalysis: durationSeconds must be a finite number of at least 0`                                                                                | The duration passed to the gate is `NaN`, infinite or negative                                                                                                                                                                 | Pass `frames / sampleRate` of the analysed audio.                                                                                                                                |
| `Analysis request for "<kind>" failed: <reason>`                                                                                                          | The network request failed (offline, DNS, CORS, TLS)                                                                                                                                                                           | Check the URL, the server and its CORS headers; the `cause` has detail.                                                                                                          |
| `Analysis server answered HTTP <status> for "<kind>".`                                                                                                    | The server returned a non-2xx status                                                                                                                                                                                           | Read `error.status` and the server log.                                                                                                                                          |
| `Analysis server response for "<kind>" is not valid JSON.`                                                                                                | The body is not JSON (often an HTML error page or a proxy)                                                                                                                                                                     | Return the JSON envelope with `Content-Type: application/json`.                                                                                                                  |
| `Analysis server response for "<kind>" must be an object with version 1.`                                                                                 | Wrong or missing `version`                                                                                                                                                                                                     | Send `{ "version": 1, ... }`; update the client if the server moved on.                                                                                                          |
| `Analysis server answered kind "<other>" for a "<kind>" request.`                                                                                         | The envelope's `kind` differs from the requested kind                                                                                                                                                                          | Point each kind at the endpoint that serves it.                                                                                                                                  |
| `Analysis server response for "<kind>" has no result.`                                                                                                    | The envelope has no `result` field                                                                                                                                                                                             | Put the kind's result under `result`.                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------                  | ------------------------------------------------------------------------------------------------------------------------------------------------                                                                               | -------------------------------------------------------------------------------------------                                                                                      |
| `Analysis result for "<kind>" is invalid: <field> must not overlap <field>[j] (it ends at … s, this one starts at … s).`                                  | A span starts before an earlier span ends (touching is fine)                                                                                                                                                                   | Return spans that do not overlap.                                                                                                                                                |
| `Analysis result for "<kind>" is invalid: frames must be an array of { time, hz, clarity }.`                                                              | A pitch result's `frames` is not an array                                                                                                                                                                                      | Return one `{ time, hz, clarity }` per frame                                                                                                                                     |
| `Analysis result for "<kind>" is invalid: frames[<i>] must be an object { time, hz, clarity }.`                                                           | A frame is not an object                                                                                                                                                                                                       | Return `{ time, hz, clarity }`, with `hz: null` for an unvoiced frame                                                                                                            |
| `Analysis result for "<kind>" is invalid: frames[<i>].time must be after the frame before it.`                                                            | Frame times are not strictly increasing                                                                                                                                                                                        | Sort the frames and drop duplicates                                                                                                                                              |
| `Analysis result for "<kind>" is invalid: frames[<i>].hz must be null or above 0.`                                                                        | An unvoiced frame says `0` (or a negative number) instead of `null`                                                                                                                                                            | Use `null` for no pitch                                                                                                                                                          |
| `Analysis result for "<kind>" is invalid: hop must be above 0.`                                                                                           | A pitch result's `hop` is 0 or negative                                                                                                                                                                                        | Give the seconds between frames                                                                                                                                                  |
| `Analysis result for "<kind>" is invalid: medianHz must be null or above 0.`                                                                              | `medianHz` is 0 or negative                                                                                                                                                                                                    | Use `null` when no frame is voiced                                                                                                                                               |
| `minHz must be a positive number, got <n>.`                                                                                                               | `dspPitchAnalyzer` or `LivePitch` got a `minHz` of 0, negative or `NaN` (a `RangeError` at creation)                                                                                                                           | Pass the lowest pitch to look for, in Hz (30 or more)                                                                                                                            |
| `maxHz must be a number above minHz, got <n>.`                                                                                                            | `dspPitchAnalyzer`'s `maxHz` is not above `minHz`                                                                                                                                                                              | Raise `maxHz` or lower `minHz`                                                                                                                                                   |
| `maxHz (<n>) must be at most a quarter of the sample rate (<m>).`                                                                                         | The audio's sample rate is too low for `maxHz` (a `RangeError` from the call)                                                                                                                                                  | Lower `maxHz`, or analyze audio at a higher rate                                                                                                                                 |
| `maxHz must be above minHz and at most a quarter of the sample rate (<m>), got <n>.`                                                                      | `LivePitch`'s `maxHz` is out of range for the context                                                                                                                                                                          | Pass a `maxHz` between `minHz` and a quarter of `context.sampleRate`                                                                                                             |
| `hop must be a positive number of seconds, got <n>.`                                                                                                      | `hop` of `dspPitchAnalyzer` or `LivePitch` is 0, negative or `NaN`                                                                                                                                                             | Pass seconds, such as `0.01`                                                                                                                                                     |
| `hold must be a non-negative number of seconds, got <n>.`                                                                                                 | `hold` of `LivePitch` is negative or not finite                                                                                                                                                                                | Pass seconds, `0` or more, such as `1`                                                                                                                                           |
| `minClarity must be from 0 to 1, got <n>.`                                                                                                                | `minClarity` is outside 0 to 1                                                                                                                                                                                                 | Pass a value such as `0.8`                                                                                                                                                       |
| `minLevelDb must be a number in dBFS, got <n>.`                                                                                                           | `dspPitchAnalyzer`'s `minLevelDb` is `NaN` or infinite                                                                                                                                                                         | Pass a level such as `-60`                                                                                                                                                       |
| `smoothing must be an odd whole number of frames, got <n>.`                                                                                               | `smoothing` is even, fractional or below 1                                                                                                                                                                                     | Pass 1 (off), 3, 5, ...                                                                                                                                                          |
| `a4 must be a positive frequency in Hz, got <n>.`                                                                                                         | `LivePitch`'s `a4` is 0, negative or `NaN`                                                                                                                                                                                     | Pass the tuning, such as `440`                                                                                                                                                   |
| `noteFromHz needs a positive frequency in Hz, got <n>.`                                                                                                   | `noteFromHz` got 0, a negative number or `NaN` (an unvoiced frame's `null` must be skipped first)                                                                                                                              | Check `frame.hz !== null` before calling                                                                                                                                         |
| `noteFromHz needs a positive a4 in Hz, got <n>.`                                                                                                          | `noteFromHz`'s second argument is not a positive number                                                                                                                                                                        | Pass the tuning, such as `440`                                                                                                                                                   |

## Reference

### The socket and its results

<!-- api: analysis AnalysisResults AnalysisKind AnalyzeOptions Analyzer DescribedAnalyzer AnalyzerInfo OnsetsResult BeatsResult TempoCandidate LoudnessResult KeyResult KeyCandidate TagsResult Tag ChordsResult ChordSegment PitchResult PitchFrame -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

Maps each analysis kind to the result an analyzer of that kind returns. Every time is in seconds of the source audio. New kinds extend this interface; the socket itself does not change.

```typescript fragment: generated from the declarations
interface AnalysisResults {
  onsets: OnsetsResult;
  beats: BeatsResult;
  loudness: LoudnessResult;
  key: KeyResult;
  tags: TagsResult;
  chords: ChordsResult;
  pitch: PitchResult;
}
```

| Member     | What it does |
| ---------- | ------------ |
| `onsets`   | —            |
| `beats`    | —            |
| `loudness` | —            |
| `key`      | —            |
| `tags`     | —            |
| `chords`   | —            |
| `pitch`    | —            |

The name of an analysis, a key of `AnalysisResults`. A kind of your own joins it by declaration merging, then `defineAnalysisKind` registers its gate: `ts declare module "@audiorective/analysis" { interface AnalysisResults { sections: { sections: { start: number; end: number; label: string }[] }; } } `

```typescript fragment: generated from the declarations
type AnalysisKind = keyof AnalysisResults;
```

Options every analyzer call accepts, the same for every analyzer.

```typescript fragment: generated from the declarations
interface AnalyzeOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number, stage?: string) => void;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signal`     | Aborts the analysis; the returned promise then rejects with the platform `AbortError` (the signal's reason).                                                                                                                                                                                                                                                                     |
| `onProgress` | Called as the analysis advances. `fraction` is the fraction done, 0 to 1 (not time remaining); within one `stage` it does not go down. `stage` names the phase when the analyzer has several (Beat This!: `"model"`, `"spectrogram"`, `"inference"`; S-KEY: `"model"`, `"inference"`) and is `undefined` when it has one. An analyzer that has nothing to report never calls it. |

The socket: any function from audio to the result of kind `K` (a built-in, a wasm or ONNX wrapper, an HTTP plug). The minimal shape; see `DescribedAnalyzer` for what every analyzer in this package returns.

```typescript fragment: generated from the declarations
type Analyzer<K extends AnalysisKind> = (audio: PCMData, options?: AnalyzeOptions) => Promise<AnalysisResults[K]>;
```

The one shape every analyzer has, built-in or your own: calling it returns the category's result (the socket view: checked by `normalizeAnalysis` and cut to the source duration), and it carries `info`, `native()`, `analyzeWithNative()` and `dispose()`. It is an `Analyzer<K>`, so it goes wherever an analyzer goes. `Native` is what the analyzer produced before the gate: a model's output arrays, the DSP key finder's pitch-class profile, the loudness measurement, an HTTP server's raw `result`. `native()` and `analyzeWithNative()` run the same analysis as a call and are not checked by the gate (they may contain times past the end).

```typescript fragment: generated from the declarations
type DescribedAnalyzer<K extends AnalysisKind, Native = unknown> = Analyzer<K> & {
  readonly info: AnalyzerInfo<K>;
  native(audio: PCMData, options?: AnalyzeOptions): Promise<Native>;
  analyzeWithNative(
    audio: PCMData,
    options?: AnalyzeOptions,
  ): Promise<{
    result: AnalysisResults[K];
    native: Native;
  }>;
  dispose(): Promise<void>;
};
```

| Member              | What it does                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `info`              | What the analyzer says about itself; listed in `catalog(kind)` when registered.                                                                                          |
| `native`            | What the analyzer produced for `audio`, untouched.                                                                                                                       |
| `analyzeWithNative` | Both views from one run.                                                                                                                                                 |
| `dispose`           | Releases what the analyzer holds (a loaded model, caches) once the calls ahead of it have finished; a later call loads it again. Resolves at once when it holds nothing. |

What a catalog lists about one analyzer. Listing a catalog downloads nothing.

```typescript fragment: generated from the declarations
interface AnalyzerInfo<K extends AnalysisKind = AnalysisKind> {
  readonly id: string;
  readonly kind: K;
  readonly name: string;
  readonly license: string;
  readonly commercialUse: boolean;
  readonly copyleft?: boolean;
  readonly sampleRate: number | "native";
  readonly downloadBytes: number;
  readonly minSeconds?: number;
  readonly notes?: string;
}
```

| Member          | What it does                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | Unique id: the category and a name, such as `"beats/beat-this-small0"`.                                                                                                                                                                                                                                                                                                           |
| `kind`          | The category the analyzer belongs to.                                                                                                                                                                                                                                                                                                                                             |
| `name`          | Display name, such as `"Beat This! (small)"`.                                                                                                                                                                                                                                                                                                                                     |
| `license`       | SPDX licence of what runs: for a model, the weights' licence (it can differ from the code's).                                                                                                                                                                                                                                                                                     |
| `commercialUse` | False when the licence forbids commercial use (for example CC BY-NC-SA weights).                                                                                                                                                                                                                                                                                                  |
| `copyleft`      | True when using it obliges the product to release its own source under the licence (AGPL, GPL). Absent or false otherwise (none of the built-ins is copyleft). Not the same as `commercialUse`: an AGPL analyzer may be used commercially, in a product that is itself open source. Filter a closed-source commercial product's menu with `info.commercialUse && !info.copyleft`. |
| `sampleRate`    | The rate the analyzer works at; the audio is resampled to it for you. `"native"` takes the audio's own rate.                                                                                                                                                                                                                                                                      |
| `downloadBytes` | Bytes downloaded on first use (model and assets); 0 for pure code.                                                                                                                                                                                                                                                                                                                |
| `minSeconds`    | Shortest audio it accepts, in seconds; shorter audio rejects with `RangeError`.                                                                                                                                                                                                                                                                                                   |
| `notes`         | One line on what it is good and bad at.                                                                                                                                                                                                                                                                                                                                           |

Onset (transient) times of a piece of audio.

```typescript fragment: generated from the declarations
interface OnsetsResult {
  readonly times: readonly number[];
}
```

| Member  | What it does                                                      |
| ------- | ----------------------------------------------------------------- |
| `times` | Onset times in seconds of the source audio, ascending and unique. |

Beat grid of a piece of audio.

```typescript fragment: generated from the declarations
interface BeatsResult {
  readonly beats: readonly number[];
  readonly downbeats?: readonly number[];
  readonly bpm?: number;
  readonly tempoCandidates?: readonly TempoCandidate[];
}
```

| Member            | What it does                                                                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beats`           | Beat times in seconds of the source audio, ascending and unique.                                                                                                                                                                 |
| `downbeats`       | Times in seconds of the beats that start a bar; each one is also in `beats`.                                                                                                                                                     |
| `bpm`             | Tempo in beats per minute; finite and above 0. An analyzer that returns `tempoCandidates` sets it to the first candidate.                                                                                                        |
| `tempoCandidates` | Other readings of the tempo, most likely first: includes the double and the half of the main tempo, because a tracker often counts at the wrong octave. Each `weight` is from 0 to 1 and weights do not increase along the list. |

One reading of the tempo: beats per minute and how likely it is, from 0 to 1.

```typescript fragment: generated from the declarations
interface TempoCandidate {
  readonly bpm: number;
  readonly weight: number;
}
```

| Member   | What it does                                   |
| -------- | ---------------------------------------------- |
| `bpm`    | Tempo in beats per minute; finite and above 0. |
| `weight` | Likelihood from 0 to 1; higher is more likely. |

Loudness and peak level of a piece of audio, measured as ITU-R BS.1770-4 defines them. Each value is `null` when it is undefined for the audio.

```typescript fragment: generated from the declarations
interface LoudnessResult {
  readonly integratedLUFS: number | null;
  readonly truePeakDbTP: number | null;
  readonly samplePeakDbFS: number | null;
}
```

| Member           | What it does                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `integratedLUFS` | Gated integrated loudness in LUFS. `null` for silence and for audio shorter than one 400 ms block.                                                        |
| `truePeakDbTP`   | True peak in dBTP: the highest level of the signal between the samples, from 4 times oversampling. At least `samplePeakDbFS`. `null` for digital silence. |
| `samplePeakDbFS` | Sample peak in dBFS: the highest absolute sample over all channels. `null` for digital silence.                                                           |

The musical key of a piece of audio: one key for the whole piece.

```typescript fragment: generated from the declarations
interface KeyResult {
  readonly tonic: KeyTonic;
  readonly mode: KeyMode;
  readonly confidence: number;
  readonly scores?: readonly KeyCandidate[];
}
```

| Member       | What it does                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| `tonic`      | The tonic, a pitch class name with sharps. A flat key is its sharp spelling: `"A#"` for B flat.                     |
| `mode`       | The mode.                                                                                                           |
| `confidence` | How far to trust the key, from 0 to 1. Not a probability; 0 means no key could be found (silence).                  |
| `scores`     | Other readings, best first; the first entry is the key above. Scores are finite and do not increase along the list. |

One reading of the key and how well it fits.

```typescript fragment: generated from the declarations
interface KeyCandidate {
  readonly tonic: KeyTonic;
  readonly mode: KeyMode;
  readonly score: number;
}
```

| Member  | What it does                                                                                                                                               |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tonic` | The tonic, a pitch class name with sharps.                                                                                                                 |
| `mode`  | The mode.                                                                                                                                                  |
| `score` | Fit of this key; finite, larger is better. A probability for a model, a correlation for the built-in analyzer. Only the order across the list is portable. |

Whole-clip labels of a piece of audio: what it sounds like (instruments, voices, genres), with no times.

```typescript fragment: generated from the declarations
interface TagsResult {
  readonly tags: readonly Tag[];
  readonly vocabulary: string;
}
```

| Member       | What it does                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `tags`       | Every label of the vocabulary, with its score, sorted by `score` from high to low (ties keep the vocabulary's order).    |
| `vocabulary` | Names the label set the scores belong to, such as `"audioset-527"`; compare it before comparing scores across analyzers. |

One label of a tag vocabulary and how strongly the audio matches it.

```typescript fragment: generated from the declarations
interface Tag {
  readonly label: string;
  readonly id: string;
  readonly score: number;
}
```

| Member  | What it does                                                                                                                              |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `label` | The label, such as `"Guitar"`; non-empty.                                                                                                 |
| `id`    | The label's stable identifier in its vocabulary (for AudioSet, the MID such as `"/m/0342h"`); non-empty and unique within a result.       |
| `score` | How strongly the audio matches, from 0 to 1. Each label is scored on its own (several can be high at once); not a calibrated probability. |

The chords of a piece of audio over time: a chord for each stretch.

```typescript fragment: generated from the declarations
interface ChordsResult {
  readonly segments: readonly ChordSegment[];
  readonly vocabulary: string;
}
```

| Member       | What it does                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `segments`   | The chord stretches in time order. They do not overlap and lie within the audio; gaps between them mean no label was given there. |
| `vocabulary` | Names the label set the chords come from, such as `"lv-301"`; compare it before comparing chords across analyzers.                |

One stretch of the audio with one chord.

```typescript fragment: generated from the declarations
interface ChordSegment {
  readonly start: number;
  readonly end: number;
  readonly label: string;
}
```

| Member  | What it does                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start` | Start in seconds of the source audio; at least 0 and before `end`.                                                                                                                                                                                                                                                                                                                                         |
| `end`   | End in seconds of the source audio; after `start` and at most the audio duration.                                                                                                                                                                                                                                                                                                                          |
| `label` | The chord in Harte syntax (`root:quality(degrees)/bass`): `"C:maj"`, `"A:min7"`, `"D:maj/3"` (first inversion), `"N"` for no chord and `"X"` for a stretch the analyzer could not label. Non-empty. Never flattened to major or minor: extensions and the bass note stay in the label. `chordLabel` from `@audiorective/analysis/chords` turns it into the form a screen shows (`"C"`, `"Am7"`, `"D/F#"`). |

The fundamental frequency (F0) of a monophonic sound over time: one frame every `hop` seconds.

```typescript fragment: generated from the declarations
interface PitchResult {
  readonly hop: number;
  readonly frames: readonly PitchFrame[];
  readonly medianHz: number | null;
  readonly voicedRatio: number;
}
```

| Member        | What it does                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------- |
| `hop`         | Seconds between frames: frame `i` is at `time = i * hop`. Above 0.                              |
| `frames`      | The frames in time order, from time 0 to the end of the audio. Empty for audio with no samples. |
| `medianHz`    | The median of the voiced frames' `hz`; `null` when no frame is voiced.                          |
| `voicedRatio` | The share of frames that are voiced, from 0 to 1; 0 for no frames.                              |

One frame of a pitch curve.

```typescript fragment: generated from the declarations
interface PitchFrame {
  readonly time: number;
  readonly hz: number | null;
  readonly clarity: number;
}
```

| Member    | What it does                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `time`    | Centre of the analysis window in seconds of the source audio: `index * hop`; at least 0 and at most the audio duration.                       |
| `hz`      | The fundamental frequency in Hz (above 0), or `null` when the frame is unvoiced: silence, noise, or a clarity below the analyzer's threshold. |
| `clarity` | How periodic the frame is, from 0 (noise) to 1 (a clean tone). Also given for unvoiced frames, so a caller can apply its own threshold.       |

<!-- /api -->

### Catalog and creation

<!-- api: analysis catalog createAnalyzer defaultAnalyzerId registerAnalyzer CreateAnalyzerOptions ModelOptions MadmomOptions MadmomAssets SoxrOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

The analyzers of a kind, in a stable order: the built-ins first, the recommended default first among them, then the ones added with `registerAnalyzer`, in registration order. Listing downloads nothing. Throws `TypeError` for a kind that is not registered (a kind of your own needs `defineAnalysisKind` first).

```typescript fragment: generated from the declarations
function catalog<K extends AnalysisKind>(kindRef: KindRef<K>): readonly AnalyzerInfo[];
```

Makes the analyzer with catalog id `id`: any id `catalog(kind)` lists, a built-in or one you added with `registerAnalyzer`, with one options type (`CreateAnalyzerOptions`: the `ModelOptions` with `ort` optional, plus the fields of one analyzer: Beat This!'s `postprocessing`, DDC's `threshold`, EfficientAT's `padToSeconds`, LV-Chordia's `soxr`, madmom's `assets`). `ort` is required (and typed so) for every built-in that runs an ONNX model: without it the promise rejects with `TypeError` naming the id, before anything is imported or downloaded; an analyzer that needs no model (`key/dsp`, `loudness/bs1770`, `pitch/dsp`, a wrapped wasm library you registered) takes none, so `createAnalyzer(id)` and `createAnalyzer(id, {})` work for it. Call it once per analyzer and keep the result (a model analyzer loads its model on its first call). Ids are `"<kind>/<name>"`, and the type follows the prefix: a built-in id returns its exact type (`createAnalyzer("key/dsp")` is a `DescribedAnalyzer<"key", DspKeyNative>`; the ids that need no model take no `ort` (`pitch/dsp` reads its settings from `options.pitch`)), any other id typed `AnalyzerId<K>` (`"key/mine"`, or a variable you typed `` `key/${string}` ``) returns a `DescribedAnalyzer<K>`, and a plain `string` returns a `DescribedAnalyzer<AnalysisKind>`. A built-in's category entry is loaded with a dynamic `import()` on the call, so the root imports no model code until you ask for one, and the promise rejects with the entry's load error if it cannot load. Rejects with `TypeError` for an id that is not in the catalog, and when the analyzer built is of another kind than the id's prefix. An analyzer whose `commercialUse` is false (the four madmom ids, or one you registered so) needs `acceptNoncommercialLicense: true` in `options`: without it the promise rejects with `TypeError` before the entry is imported or anything is downloaded.

```typescript fragment: generated from the declarations
function createAnalyzer<Id extends ModelFreeAnalyzerId>(id: Id, options?: CreateAnalyzerOptions): Promise<CreatedAnalyzer<Id>>;
function createAnalyzer<Id extends NoncommercialAnalyzerId>(
  id: Id,
  options: WithOrt<CreateAnalyzerOptions> & NoncommercialAcknowledgement,
): Promise<CreatedAnalyzer<Id>>;
function createAnalyzer<Id extends Exclude<BuiltinAnalyzerId, NoncommercialAnalyzerId | ModelFreeAnalyzerId>>(
  id: Id,
  options: WithOrt<CreateAnalyzerOptions>,
): Promise<CreatedAnalyzer<Id>>;
function createAnalyzer<Id extends AnalyzerId>(id: Id, ...options: RegisteredOptions<Id>): Promise<DescribedAnalyzer<KindOfId<Id>>>;
function createAnalyzer<Id extends string>(id: Id, ...options: RegisteredOptions<Id>): Promise<DescribedAnalyzer<AnalysisKind>>;
```

The id of the recommended built-in analyzer of a kind: the first entry of its built-in catalog, typed as that literal (`"onsets/ddc"`, `"beats/beat-this-small0"`, `"key/s-key"`, `"loudness/bs1770"`, `"tags/efficientat"`, `"chords/lv-chordia"`, `"pitch/dsp"`) so `createAnalyzer(defaultAnalyzerId(kind), options)` needs no cast. Throws `RangeError` when the category has no built-in analyzer (a type of `never`), and `TypeError` for an unknown kind.

```typescript fragment: generated from the declarations
function defaultAnalyzerId<K extends AnalysisKind>(kindRef: KindRef<K>): DefaultAnalyzerId<K>;
```

Lists an analyzer in `catalog(info.kind)` and lets `createAnalyzer(info.id, options)` build it by calling `factory(options)`. The factory runs on every `createAnalyzer` call (so it can use the `ort` of that call) and may be asynchronous; it should return a new analyzer each time. Registering an id again replaces the earlier entry (info and factory, keeping its place in the list), so a module that runs twice (HMR, tests) is safe. The id must be `"<kind>/<name>"` with `kind` equal to `info.kind` and a non-empty name, so `createAnalyzer` can type it from the id; any other id, and a built-in id, throws `TypeError`. A bad `sampleRate` throws `RangeError`. Nothing is built or downloaded until `createAnalyzer` is called.

```typescript fragment: generated from the declarations
function registerAnalyzer<K extends AnalysisKind>(info: RegisterInfo<K>, factory: AnalyzerFactory<K>): void;
```

What `createAnalyzer` passes to a factory: the `ModelOptions`, plus `postprocessing` (only Beat This! reads it), `threshold` (only DDC reads it), `padToSeconds` (only EfficientAT reads it), `soxr` (only LV-Chordia reads it), `assets` (only madmom reads it) and `acceptNoncommercialLicense` (required by the analyzers whose licence forbids commercial use); others ignore them.

```typescript fragment: generated from the declarations
interface CreateAnalyzerOptions extends Omit<ModelOptions, "ort"> {
  readonly ort?: OrtModule;
  readonly postprocessing?: "peaks" | "dbn";
  readonly threshold?: number;
  readonly padToSeconds?: number;
  readonly soxr?: SoxrOptions;
  readonly pitch?: DspPitchOptions;
  readonly assets?: MadmomAssets;
  readonly acceptNoncommercialLicense?: true;
}
```

| Member                       | What it does                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ort`                        | The `onnxruntime-web` module. Optional here because an analyzer that needs no ONNX model (the DSP key finder, a wrapped wasm library) takes none; every built-in analyzer that runs a model needs it, and `createAnalyzer` rejects with a `TypeError` naming the id when it is missing. A factory you register that does need it checks it itself. |
| `postprocessing`             | Beat This! only: `"peaks"` (default) or `"dbn"`.                                                                                                                                                                                                                                                                                                   |
| `threshold`                  | `onsets/ddc` only: the salience a peak needs to count as an onset, 0 to 1; 0.20 by default.                                                                                                                                                                                                                                                        |
| `padToSeconds`               | `tags/efficientat` only: pad shorter audio with silence to this many seconds before tagging (the model was trained on 10 s clips); never done unless you set it.                                                                                                                                                                                   |
| `soxr`                       | `chords/lv-chordia` only: where its Soxr resampler comes from instead of the copy the package ships (see `SoxrOptions`).                                                                                                                                                                                                                           |
| `pitch`                      | `pitch/dsp` only: its range, hop and thresholds (see `DspPitchOptions`).                                                                                                                                                                                                                                                                           |
| `assets`                     | The madmom ids only: every file of the task as `{ url, sha256 }`, in place of the pinned Hugging Face files (see `MadmomAssets`).                                                                                                                                                                                                                  |
| `acceptNoncommercialLicense` | `true` confirms you have read the licence of the weights and that your use is non-commercial. `createAnalyzer` requires it for every analyzer whose `commercialUse` is false (the madmom ids) and throws `TypeError` without it, before it imports or downloads anything.                                                                          |

The options every ONNX-model analyzer factory takes (`ort` is required there). `createAnalyzer` and the factories you give `registerAnalyzer` take `CreateAnalyzerOptions`, the same fields with `ort` optional. A factory adds its own fields (Beat This!: `model`, `postprocessing`).

```typescript fragment: generated from the declarations
interface ModelOptions {
  readonly ort: OrtModule;
  readonly fetch?: typeof fetch;
  readonly executionProviders?: string[];
  readonly modelUrl?: string | URL;
  readonly modelSha256?: string;
}
```

| Member               | What it does                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ort`                | The `onnxruntime-web` module. Choose its wasm path and thread count on `ort.env.wasm` before the first call.                                           |
| `fetch`              | The `fetch` for model files; defaults to the global one.                                                                                               |
| `executionProviders` | ONNX execution providers; default `["wasm"]`.                                                                                                          |
| `modelUrl`           | URL of a model file to use instead of the pinned download (a mirror, or a copy served from your own origin). Requires `modelSha256`.                   |
| `modelSha256`        | Lowercase hex SHA-256 of the file at `modelUrl`; required with it, and checked before a session is created. The pinned models' checksums are built in. |

Options of the four madmom factories (`madmomKeyAnalyzer`, `madmomOnsetsAnalyzer`, `madmomChordsAnalyzer`, `madmomBeatsAnalyzer`): the `ModelOptions`, the licence acknowledgement and, optionally, every file of the task from your own origin.

```typescript fragment: generated from the declarations
interface MadmomOptions extends ModelOptions, NoncommercialAcknowledgement {
  readonly assets?: MadmomAssets;
}
```

| Member   | What it does                                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assets` | Every file of the task as `{ url, sha256 }`, in place of the pinned Hugging Face files; a complete replacement (see `MadmomAssets`). Not with `modelUrl`, which replaces the network file only. |

Where a madmom task gets its files: one entry per file of the task, each a `url` and the lowercase hex `sha256` of the bytes there (checked before the file is used). A complete replacement, so a mirror or a copy on your own origin needs every file of the task; `Object.keys` of the pinned set are the names (`key.onnx`, `cnn-frontend.json`; `onset.onnx`, `cnn-frontend.json`; `deep-chroma.onnx`, `chords-frontend.json`, `crf-layout.json`, `crf-weights.f32`; `downbeats.onnx`, `downbeats-frontend.json`, `dbn-config.json`).

```typescript fragment: generated from the declarations
type MadmomAssets = Readonly<
  Record<
    string,
    {
      readonly url: string;
      readonly sha256: string;
    }
  >
>;
```

Where LV-Chordia gets its Soxr resampler (the `wasm-audio-resampler@2.0.0` WebAssembly module and its loader). The package ships both and resolves the wasm next to its own entry, which works wherever the bundler or the server keeps that file beside the entry; set this when it does not (a host that rewrites asset URLs, a CDN or your own origin, a rebuilt resampler).

```typescript fragment: generated from the declarations
interface SoxrOptions {
  readonly factory?: (options: { wasmBinary: Uint8Array }) => Promise<unknown>;
  readonly wasmUrl?: string | URL;
  readonly wasmSha256?: string;
}
```

| Member       | What it does                                                                                                                                                                                                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `factory`    | Builds the resampler module from the wasm bytes: the `Soxr` factory of `wasm-audio-resampler`'s loader (its `soxr_wasm.js`) as an ES module default export. Default: the loader the package ships.                                     |
| `wasmUrl`    | URL of `soxr.wasm`. Default: the copy the package ships, next to its `/chords` entry.                                                                                                                                                  |
| `wasmSha256` | Lowercase hex SHA-256 of the file at `wasmUrl`; the binary is checked before it runs. Default: the pinned `wasm-audio-resampler@2.0.0` binary's, so a copy of it served from another URL needs none, and a different build needs this. |

<!-- /api -->

### The gate and the HTTP plug

<!-- api: analysis normalizeAnalysis httpAnalyzer HttpAnalyzerOptions staticAnalyzer AnalysisResultError AnalysisRequestError isGenericTag GENERIC_TAG_LABELS -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

The gate every analyzer's output passes before an app sees it. Returns a fresh result of kind `kind` with times sorted and de-duplicated (exact equality), and drops fields the kind does not define. Throws `AnalysisResultError` (naming the kind and field) when a time is not a finite number or lies outside `[0, durationSeconds]` (out-of-range values are rejected, never clipped, so a wrong sample-rate or unit mix-up shows up instead of being hidden), when `downbeats` are not a subset of `beats`, when `bpm` is not finite and above 0, when a loudness level is neither `null` nor a finite number, when a key has an unknown `tonic` or `mode`, a `confidence` outside 0 to 1, or `scores` that are malformed, repeat a key, increase, or do not start with the key itself, or when a tag has an empty `label` or `id`, a repeated `id` or a `score` outside 0 to 1 (the tags come back sorted by score, high to low), or when a chord stretch has an empty `label`, a time outside the audio, an `end` that is not after its `start`, or overlaps the stretch before it (the segments come back sorted by `start`). `kind` is a built-in kind's name, the name of a kind added with `defineAnalysisKind` or its handle; the gate of a kind of your own is the one you gave it. The rest of the rules: `tempoCandidates` each have a finite `bpm` above 0 and a `weight` from 0 to 1, with weights that do not increase; `tags` and `chords` carry a non-empty `vocabulary`; a pitch result has a `hop` above 0, `frames` whose `time` lies inside the audio and strictly increases, an `hz` that is `null` or above 0, a `clarity` from 0 to 1, a `medianHz` that is `null` or above 0 and a `voicedRatio` from 0 to 1. Throws `TypeError` for an unknown kind and `RangeError` when `durationSeconds` is not a finite number of at least 0.

```typescript fragment: generated from the declarations
function normalizeAnalysis<K extends AnalysisKind>(kind: KindRef<K>, raw: unknown, durationSeconds: number): AnalysisResults[K];
```

An analyzer that sends the audio to an HTTP server (`native()` is the response's raw `result`; `dispose()` does nothing). It POSTs the audio as WAV bytes (`Content-Type: audio/wav`, same sample rate and channels as the input) and expects JSON `{ "version": 1, "kind": "<kind>", "result": { ... } }`; `result` then passes `normalizeAnalysis`. A failed request, a non-2xx status, a body that is not JSON, or a wrong `version` or `kind` rejects with `AnalysisRequestError` (`status` when a response arrived, `cause` when there is an underlying error); an invalid `result` rejects with `AnalysisResultError`. Aborting through `options.signal` rejects with the platform `AbortError` (the signal's reason), not an `AnalysisRequestError`. The server answers one URL per kind: the request carries no kind, no query string and no multipart body. The body of a non-2xx answer is ignored. The server may return unsorted or duplicated times, which the gate repairs, but not times outside the audio, which it rejects.

```typescript fragment: generated from the declarations
function httpAnalyzer<K extends AnalysisKind>(kindRef: KindRef<K>, options: HttpAnalyzerOptions): DescribedAnalyzer<K>;
```

Options of `httpAnalyzer`.

```typescript fragment: generated from the declarations
interface HttpAnalyzerOptions {
  readonly url: string | URL;
  readonly headers?: HeadersInit;
  readonly fetch?: typeof fetch;
  readonly bitDepth?: 16 | 24 | 32;
}
```

| Member     | What it does                                                                          |
| ---------- | ------------------------------------------------------------------------------------- |
| `url`      | The endpoint that receives the POST.                                                  |
| `headers`  | Extra request headers, such as `Authorization`. `Content-Type` is always `audio/wav`. |
| `fetch`    | The `fetch` to use; defaults to the global one.                                       |
| `bitDepth` | Sample format of the uploaded WAV: 16 (default), 24 or 32.                            |

An analyzer that ignores the audio and returns `result` (`native()` is `result` as given; `dispose()` does nothing), checked by `normalizeAnalysis` against each call's audio duration. For tests, demos, and times you already have. Rejects with the signal's reason when `options.signal` is already aborted.

```typescript fragment: generated from the declarations
function staticAnalyzer<K extends AnalysisKind>(kindRef: KindRef<K>, result: AnalysisResults[K]): DescribedAnalyzer<K, AnalysisResults[K]>;
```

Thrown when an analyzer's output breaks the rules of its kind; `kind` and `field` name what was wrong (`times[3]`, `bpm`).

```typescript fragment: generated from the declarations
class AnalysisResultError extends Error {
  readonly kind: AnalysisKind;
  readonly field: string;
  constructor(kind: AnalysisKind, field: string, problem: string);
}
```

| Member  | What it does                                                                                             |
| ------- | -------------------------------------------------------------------------------------------------------- |
| `kind`  | The analysis kind whose result was rejected.                                                             |
| `field` | The offending field, for example `times[3]` or `bpm`; `result` when the whole value has the wrong shape. |

Thrown when `httpAnalyzer` could not get a valid response; `status` is the HTTP status when one arrived, `cause` the underlying error.

```typescript fragment: generated from the declarations
class AnalysisRequestError extends Error {
  readonly kind: AnalysisKind;
  readonly status: number | undefined;
  constructor(
    kind: AnalysisKind,
    message: string,
    options?: {
      status?: number;
      cause?: unknown;
    },
  );
}
```

| Member   | What it does                                                                     |
| -------- | -------------------------------------------------------------------------------- |
| `kind`   | The analysis kind that was requested.                                            |
| `status` | The HTTP status code, or `undefined` when no response arrived (network failure). |

Whether `tag` (a `Tag`, or any object with its AudioSet `label`) is one of `GENERIC_TAG_LABELS`.

```typescript fragment: generated from the declarations
function isGenericTag(tag: Pick<Tag, "label">): boolean;
```

The AudioSet labels of the `tags` kind that fit almost every track or are not about the sound of the music: broad parents ("Music", "Musical instrument"), noise and silence, and room or setting descriptions. An app that shows the best few tags of a track skips these (`isGenericTag`) so the list says something.

```typescript fragment: generated from the declarations
GENERIC_TAG_LABELS: ReadonlySet<string>;
```

<!-- /api -->

### Writing analyzers

<!-- api: analysis defineAnalyzer defineModelAnalyzer defineAnalysisKind withOptions fallbackAnalyzer GateContext -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

Wraps your function as an analyzer of a built-in category, in the full `DescribedAnalyzer` shape. Before your function runs, the audio is downmixed and resampled to `info.sampleRate` (each rate once per source, cached); after, the result passes `normalizeAnalysis` against the source duration, so a broken result fails with `AnalysisResultError` naming the field. Calls run one at a time per analyzer; a signal that is already aborted rejects with its reason before the function starts, and one aborted while the function runs rejects after it returns. With a function, what it returns is the raw result: the gate checks it and `native()` returns it as it came. Pass `{ run, toResult }` instead when the function produces something richer (a profile, scores, an embedding): `run` returns it, `native()` returns it untouched, and `toResult` turns it into the category's raw result for the gate. `dispose()` resolves once the calls ahead of it have finished (there is no model to release). Throws `RangeError` for a `sampleRate` that is not a positive number or `"native"`. It is not listed in the catalog: to list it and let `createAnalyzer` build it, pass it to `registerAnalyzer`.

```typescript fragment: generated from the declarations
function defineAnalyzer<K extends AnalysisKind>(
  kind: KindRef<K>,
  info: AnalyzerInfoInput,
  run: (audio: PreparedAudio, options: RunOptions) => AnalysisResults[K] | Promise<AnalysisResults[K]>,
): DescribedAnalyzer<K, AnalysisResults[K]>;
function defineAnalyzer<K extends AnalysisKind, Native>(
  kind: KindRef<K>,
  info: AnalyzerInfoInput,
  spec: {
    run(audio: PreparedAudio, options: RunOptions): Native | Promise<Native>;
    toResult(native: Native, audio: PreparedAudio): AnalysisResults[K];
  },
): DescribedAnalyzer<K, Native>;
```

Builds a model-backed analyzer from its parts, in the full `DescribedAnalyzer` shape. It owns what every model analyzer repeats: the lazy load (retried after a failure, never cached when it fails), the serial queue (calls and `dispose()` share it, so a release never lands in the middle of a run), the audio preparation and result checks of `defineAnalyzer`, and the two views of one run (`native`, `analyzeWithNative`). All share one loaded model: it loads on the first call, and `dispose()` releases it (a later call loads it again).

```typescript fragment: generated from the declarations
function defineModelAnalyzer<K extends AnalysisKind, Model, Native>(
  kindRef: KindRef<K>,
  info: AnalyzerInfoInput,
  spec: ModelSpec<Model, Native, K>,
): DescribedAnalyzer<K, Native>;
```

Adds a category of analysis. `gate` is the kind's result checker: it gets what an analyzer produced and a `GateContext`, and returns the result (a fresh value; the raw one is never given to the app) or rejects it with `context.fail(field, problem)`. A gate that throws anything else rejects with `AnalysisResultError` too. The returned handle goes wherever a kind goes (`httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer`, `registerAnalyzer`, `normalizeAnalysis`, `catalog`); the plain name keeps working once the kind is registered. Ids of analyzers of the kind stay `"<kind>/<name>"`. For the TypeScript type of the result, declare it on `AnalysisResults` first (declaration merging; see the guide). Registering a kind again replaces its gate (a module that runs twice is safe: HMR, tests); a built-in kind (`onsets`, `beats`, `key`, `loudness`, `tags`) throws `TypeError`, as does an empty `kind` or one with a `/`.

```typescript fragment: generated from the declarations
function defineAnalysisKind<K extends AnalysisKind>(kind: K, gate: KindGate<K>): AnalysisKindHandle<K>;
```

Wraps `analyzer` so every call uses default call options, in the same `DescribedAnalyzer` shape (`info` and `dispose()` are the analyzer's own; `native` and `analyzeWithNative` get the same options as a plain call). Pass an object of defaults (`{ onProgress }`, `{ signal }`): the options of a call win field by field. Pass a function to combine them yourself: it gets the call's options (`{}` when the call gave none) and returns the ones to use. `ts const logged = withOptions(analyzer, { onProgress: (fraction, stage) => console.log(stage, fraction) }); `

```typescript fragment: generated from the declarations
function withOptions<K extends AnalysisKind, Native>(
  analyzer: DescribedAnalyzer<K, Native>,
  defaultsOrAdjust: AnalyzeOptions | ((options: AnalyzeOptions) => AnalyzeOptions),
): DescribedAnalyzer<K, Native>;
```

An analyzer that tries `primary` and, when it cannot answer, runs `fallback`: "the server first, the built-in when it is down". `fallback` is an analyzer or a function that makes one (sync or async), called on first need and kept until `dispose()` (a later fallback call makes it again), so a fallback that loads a model costs nothing while the primary works. It falls back on `AnalysisRequestError` (offline, HTTP error, model load failure) and on `AnalysisResultError` (the primary answered with an invalid result, which is the primary failing too). It rethrows everything else: an abort (the call's `signal` aborted, whichever analyzer was running), `RangeError` and `TypeError`, which are about the audio or the call, not the primary. If the fallback fails, its error is thrown. `info` is the primary's, `native()` is the native output of whichever analyzer answered, and `dispose()` disposes both (the fallback only if it was made), even if one of them rejects (the first rejection is rethrown). Both must make the same kind; a custom analyzer that sends untouched audio to a server declares `sampleRate: "native"` and reads `source` in `defineAnalyzer`.

```typescript fragment: generated from the declarations
function fallbackAnalyzer<K extends AnalysisKind, N1, N2>(
  primary: DescribedAnalyzer<K, N1>,
  fallback: DescribedAnalyzer<K, N2> | (() => DescribedAnalyzer<K, N2> | Promise<DescribedAnalyzer<K, N2>>),
): DescribedAnalyzer<K, N1 | N2>;
```

What a kind's gate gets next to the raw value: the audio's duration and the checks every result of a new kind needs. Each check returns the checked (and, for lists, normalized) value, or throws `AnalysisResultError` naming the kind and `field`.

```typescript fragment: generated from the declarations
interface GateContext {
  readonly duration: number;
  fail(field: string, problem: string): never;
  times(field: string, value: unknown): number[];
  spans(field: string, value: unknown): Span[];
  number(field: string, value: unknown, range?: NumberRange): number;
  string(field: string, value: unknown): string;
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `duration` | Duration of the source audio in seconds.                                                                                                                                                                                                                                                                                                                                                                   |
| `fail()`   | Rejects the result: throws `AnalysisResultError(kind, field, problem)`; the message reads `Analysis result for "<kind>" is invalid: <field> <problem>.`                                                                                                                                                                                                                                                    |
| `times()`  | A list of times: finite numbers inside `[0, duration]`. Returns it sorted, with exact duplicates removed.                                                                                                                                                                                                                                                                                                  |
| `spans()`  | A list of `{ start, end, label }`: finite times with `0 <= start < end <= duration`, a non-empty string `label`, and no two spans overlapping (a span may start exactly where the previous one ends). Returns fresh objects sorted by `start`, so the result is ascending and non-overlapping. An overlap fails naming the later span's `start` by its position in the input, such as `segments[3].start`. |
| `number()` | A finite number, inside `range` when one is given.                                                                                                                                                                                                                                                                                                                                                         |
| `string()` | A string (it can be empty; use `spans` or your own check for labels that must not be).                                                                                                                                                                                                                                                                                                                     |

<!-- /api -->

### Spectrum and parts

<!-- api: analysis/dsp fft createStft windowFunction melFilterbank measureSpectrogram SpectrogramOptions Spectrogram fetchVerified preparePCM lazy serialQueue -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

The discrete Fourier transform of one real frame, `X[k] = sum x[n] e^(-2 pi i k n / size)`, with no scaling and no window (multiply the frame by {@link windowFunction} first). `frame.length` must be a power of two from 2 to 65536. Because the input is real, the upper half of the spectrum mirrors the lower, so only bins `0 ... size / 2` come back. Bin `k` is at `k * sampleRate / size` hertz. Parseval holds in this form: `sum x[n]^2 = (|X[0]|^2 + 2 sum_{k=1}^{size/2-1} |X[k]|^2 + |X[size/2]|^2) / size`. Computed in 64-bit floats, returned as 32-bit.

```typescript fragment: generated from the declarations
function fft(frame: ArrayLike<number>): FftResult;
```

Builds the transform for `size`, `hop` and `window` (a name, or the `size` samples to use).

```typescript fragment: generated from the declarations
function createStft(size: number, hop: number, window: WindowKind | Float64Array): Stft;
```

The samples of a window of `length` points. `periodic` (default `true`) is the form for spectral analysis, where the window repeats with period `length` (`0.5 - 0.5 cos(2 pi i / length)` for Hann); `false` is the symmetric form for filter design (period `length - 1`).

```typescript fragment: generated from the declarations
function windowFunction(kind: WindowKind, length: number, periodic?: boolean): Float64Array;
```

Builds a mel filterbank for magnitude spectra of `fftSize` at `sampleRate` (the same filters as `torchaudio.functional.melscale_fbanks(norm=None, mel_scale="slaney")`). Throws `SpectrumArgumentError` for a size that is not a power of two, `bands` below 1 or a frequency range that is not `0 <= fMin < fMax <= sampleRate / 2`.

```typescript fragment: generated from the declarations
function melFilterbank(options: MelFilterbankOptions): MelFilterbank;
```

The short-time Fourier magnitude spectrogram of `audio` (every channel averaged to mono). Frames are centred: frame `t` is centred on sample `t * hop`, with the signal reflected at both ends, so the first frame is centred on the first sample and there are `1 + floor(samples / hop)` frames (the framing of `torch.stft(center=True)` and of the Beat This! front end). Amplitudes are scaled so that a sine of amplitude `A` peaks at `A` in its bin whatever the window and size (the window's coherent gain is divided out). `"log"` and `"mel"` give decibels relative to a full-scale sine (0 dB), floored at -120 dB. The mel rows are triangular filters over the amplitude bins with unit height, so a sine on a filter's centre reads about its amplitude. Pure, synchronous and free of DOM.

```typescript fragment: generated from the declarations
function measureSpectrogram(audio: PCMData, options?: SpectrogramOptions): Spectrogram;
```

Options of {@link measureSpectrogram}.

```typescript fragment: generated from the declarations
interface SpectrogramOptions {
  fftSize?: number;
  hop?: number;
  window?: WindowKind;
  scale?: "linear" | "log" | "mel";
  melBands?: number;
  minHz?: number;
  maxHz?: number;
}
```

| Member     | What it does                                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fftSize`  | Transform size, a power of two from 2 to 65536. Default 2048.                                                                                                                                                 |
| `hop`      | Samples between the centres of neighbouring frames, at least 1. Default `fftSize / 4`.                                                                                                                        |
| `window`   | The window applied to each frame. Default `"hann"`.                                                                                                                                                           |
| `scale`    | `"linear"` (default): one row per FFT bin (`fftSize / 2 + 1`), values are amplitudes. `"log"`: the same bins in decibels. `"mel"`: `melBands` rows spaced evenly on the Slaney mel scale, values in decibels. |
| `melBands` | Mel rows for `scale: "mel"`, at least 1. Default 128.                                                                                                                                                         |
| `minHz`    | Lowest frequency of the mel rows in hertz. Default 0.                                                                                                                                                         |
| `maxHz`    | Highest frequency of the mel rows in hertz, at most the Nyquist frequency. Default the Nyquist frequency.                                                                                                     |

A spectrogram: `frames` rows in time, `bins` columns in frequency, row-major in `data`.

```typescript fragment: generated from the declarations
interface Spectrogram {
  readonly frames: number;
  readonly bins: number;
  readonly data: Float32Array;
  readonly times: Float32Array;
  readonly frequencies: Float32Array;
}
```

| Member        | What it does                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frames`      | Number of frames (time steps): `1 + floor(samples / hop)`, 0 for empty audio.                                                                                       |
| `bins`        | Values per frame: FFT bins for `"linear"` and `"log"`, `melBands` for `"mel"`.                                                                                      |
| `data`        | `frames * bins` values, frame after frame: the value of frame `t` and bin `b` is `data[t * bins + b]`. Amplitudes for `"linear"`, decibels for `"log"` and `"mel"`. |
| `times`       | The time of the centre of every frame in seconds: `t * hop / sampleRate`.                                                                                           |
| `frequencies` | The frequency of every bin in hertz: the FFT bin frequency, or the centre of the mel triangle.                                                                      |

Downloads a file and checks its SHA-256 before returning the bytes, so a session is never created from unverified bytes. A failed download, a non-2xx answer or a wrong checksum rejects with `AnalysisRequestError(kind, ...)` (`status` is the HTTP status when there was one); nothing is kept on failure, so a later call downloads again. `sha256` is lowercase hex.

```typescript fragment: generated from the declarations
function fetchVerified(kind: AnalysisKind, url: string | URL, sha256: string, options?: FetchVerifiedOptions): Promise<Uint8Array>;
```

Mono at a chosen rate: the mean of the channels, resampled with core's Kaiser-windowed sinc (`resamplePCM`), the same preparation the built-in analyzers use. `sampleRate: "native"` only downmixes. The result is cached per source object and rate, so a second analyzer of the same audio at the same rate does not resample again; pass a new `PCMData` object after changing the samples. Throws `RangeError` for a rate that is not a positive finite number.

```typescript fragment: generated from the declarations
function preparePCM(
  audio: PCMData,
  options: {
    readonly sampleRate: number | "native";
  },
): PreparedPCM;
```

Loads a value once, on first use, and keeps it. `get()` calls that arrive while the load runs share it. A failed load is not kept, so the next `get()` loads again. `reset()` forgets the value and passes it to `release` (waiting for a load that is still running), so a later `get()` loads a fresh one.

```typescript fragment: generated from the declarations
function lazy<T>(
  load: () => Promise<T>,
  release?: (value: T) => void | Promise<void>,
): {
  get(): Promise<T>;
  reset(): Promise<void>;
};
```

Runs tasks one after the other. A rejected task does not stop the ones behind it, so a failed model download can be retried. A model session must not run two calls at once, so every call to one goes through here.

```typescript fragment: generated from the declarations
function serialQueue(): <T>(task: () => Promise<T>) => Promise<T>;
```

<!-- /api -->

### Loudness

<!-- api: analysis/loudness measureLoudness loudnessAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

Measures the integrated loudness (BS.1770-4 with the two gates), the true peak (4 times oversampling with the interpolation filter of the standard's Annex 2, at every sample rate) and the sample peak of `audio`. Every channel counts with weight 1 (mono and stereo; surround weights are not applied). The true peak is at least the sample peak. Pure, synchronous and free of DOM, so it runs anywhere, including in a Worker; the cost is linear in the length (a minute of stereo at 48 kHz takes well under a second).

```typescript fragment: generated from the declarations
function measureLoudness(audio: PCMData): LoudnessResult;
```

The built-in loudness analyzer: `measureLoudness` behind the socket, so loudness can be requested like any other kind (and swapped for a server through `httpAnalyzer("loudness", ...)`). It measures every channel at the audio's own rate (id `"loudness/bs1770"`). `native()` is the measurement itself; `dispose()` resolves at once. Rejects with the signal's reason when `options.signal` is already aborted.

```typescript fragment: generated from the declarations
loudnessAnalyzer: DescribedAnalyzer<"loudness", LoudnessResult>;
```

<!-- /api -->

### Live taps

<!-- api: analysis/live LiveAnalyzer LiveAnalyzerOptions LiveLoudness LiveLoudnessLevels LivePitch LivePitchOptions LivePitchReading PitchReading -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

A pass-through tap that exposes the realtime spectrum and waveform of audio flowing through it. Wrap any node by wiring `source → analyser.input` and `analyser.output → destination`. LiveAnalyzer data is **not reactive** — it changes every audio frame with no signal to subscribe to. Poll it from your render loop (`app.ticker`, `requestAnimationFrame`, `useFrame`), not from an `effect()` or `useValue()`. `ts const analyser = new LiveAnalyzer(ctx, { fftSize: 256 }); synth.output.connect(analyser.input); analyser.output.connect(ctx.destination); const bins = analyser.createFrequencyBuffer(); // each frame: analyser.readFrequencies(bins); // bins[i] = 0–255 `

```typescript fragment: generated from the declarations
class LiveAnalyzer extends AudioProcessor {
  readonly node: AnalyserNode;
  constructor(context: BaseAudioContext, options?: LiveAnalyzerOptions);
  get input(): AudioNode;
  get output(): AudioNode;
  get binCount(): number;
  get fftSize(): number;
  createFrequencyBuffer(): Uint8Array<ArrayBuffer>;
  createWaveformBuffer(): Uint8Array<ArrayBuffer>;
  readFrequencies(out: Uint8Array<ArrayBufferLike>): void;
  readWaveform(out: Uint8Array<ArrayBufferLike>): void;
  createFloatFrequencyBuffer(): Float32Array<ArrayBuffer>;
  readFrequenciesDb(out: Float32Array<ArrayBufferLike>): void;
  createFloatWaveformBuffer(): Float32Array<ArrayBuffer>;
  readFloatWaveform(out: Float32Array<ArrayBufferLike>): void;
  dispose(): void;
}
```

| Member                         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node`                         | The underlying `AnalyserNode`, for `getByteFrequencyData` and the other native readers; it is both `input` and `output`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `input`                        | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `output`                       | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `binCount`                     | Number of frequency bins (`fftSize / 2`) — the length of a frequency buffer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `fftSize`                      | FFT window size — the length of a waveform buffer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `createFrequencyBuffer()`      | Allocate a byte buffer sized for {@link readFrequencies}.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `createWaveformBuffer()`       | Allocate a byte buffer sized for {@link readWaveform}.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `readFrequencies()`            | Fill `out` with per-bin frequency magnitudes (0–255). `out` may be typed `Uint8Array` (a field, a parameter); a view of a `SharedArrayBuffer` is refused by the browser. Poll once per frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `readWaveform()`               | Fill `out` with the time-domain waveform (0–255, 128 = silence). Poll once per frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `createFloatFrequencyBuffer()` | Allocate a float buffer sized for {@link readFrequenciesDb}.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `readFrequenciesDb()`          | Fill `out` with the per-bin magnitudes in decibels (`getFloatFrequencyData`): unclamped, so a silent bin reads `-Infinity` and `minDecibels` / `maxDecibels` do not apply, the form for a spectrum plot or a peak search. Smoothed over time by `smoothingTimeConstant`. Poll once per frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `createFloatWaveformBuffer()`  | Allocate a float buffer sized for {@link readFloatWaveform}.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `readFloatWaveform()`          | Fill `out` with the time-domain waveform as floats (-1..1 for in-range audio, 0 = silence), the form level meters and peak readouts need. Poll once per frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `dispose()`                    | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |

```typescript fragment: generated from the declarations
interface LiveAnalyzerOptions {
  fftSize?: number;
  smoothingTimeConstant?: number;
  minDecibels?: number;
  maxDecibels?: number;
}
```

| Member                  | What it does                                                 |
| ----------------------- | ------------------------------------------------------------ |
| `fftSize`               | FFT window size (power of two, 32–32768). Default 2048.      |
| `smoothingTimeConstant` | 0–1 time-averaging of frequency data. Default 0.8.           |
| `minDecibels`           | Lower bound of the dB range mapped onto byte frequency data. |
| `maxDecibels`           | Upper bound of the dB range mapped onto byte frequency data. |

A realtime loudness meter: ITU-R BS.1770-4 on the audio thread, a pass-through tap like {@link LiveAnalyzer}. Wire `source → meter.input` and `meter.output → destination` (the output may also stay unconnected: the meter keeps running). `cells.levels` is a tracked read-only cell that holds momentary (400 ms), short-term (3 s) and integrated (gated, since `reset()`) loudness and the true peak, and changes about 10 times a second. The worklet loads when `ready` resolves; audio passes through unmetered until then. Both channels of the stereo input count with weight 1 (a mono source is upmixed to both, so it reads 3 LU above its mono measurement, as it would on a stereo speaker pair). It differs from `measureLoudness` in time, not in numbers: `measureLoudness` reads a finished buffer in one call, while this runs for as long as audio flows, reports the loudness of the recent past, and holds its integrated value since a `reset()` of your choosing. The K-weighting, gating and true-peak filter are the same code, so on the same audio the integrated value and the true peak agree. `ts const meter = new LiveLoudness(ctx); await meter.ready; master.connect(meter.input); meter.output.connect(ctx.destination); effect(() => console.log(meter.cells.levels.value.momentaryLUFS)); `

```typescript fragment: generated from the declarations
class LiveLoudness extends AudioProcessor<
  {},
  {
    levels: ReadonlyCell<LiveLoudnessLevels>;
  }
> {
  readonly ready: Promise<void>;
  constructor(context: BaseAudioContext);
  get input(): GainNode;
  get output(): GainNode;
  reset(): void;
  dispose(): void;
}
```

| Member         | What it does                                                                                                                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ready`        | Resolves when the worklet is loaded and metering; rejects (`WorkletUnavailableError`) when the context has no AudioWorklet.                                                                                                          |
| `input`        | The node to connect audio into.                                                                                                                                                                                                      |
| `output`       | The metered audio, unchanged.                                                                                                                                                                                                        |
| `reset()`      | Forget everything measured so far: the integrated loudness, the true peak and the momentary and short-term windows start again, and `cells.levels` reads all `null`. The filters keep their state, so there is no click or settling. |
| `dispose()`    | Ends the worklet and disconnects the tap.                                                                                                                                                                                            |
| `cells.levels` | —                                                                                                                                                                                                                                    |

What a {@link LiveLoudness} meter reads right now. Each value is `null` while it is undefined: before enough audio has passed, and for silence.

```typescript fragment: generated from the declarations
interface LiveLoudnessLevels {
  readonly momentaryLUFS: number | null;
  readonly shortTermLUFS: number | null;
  readonly integratedLUFS: number | null;
  readonly truePeakDbTP: number | null;
}
```

| Member           | What it does                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `momentaryLUFS`  | Momentary loudness in LUFS: the last 400 ms, ungated. `null` until 400 ms have passed since the start or `reset()`.                                 |
| `shortTermLUFS`  | Short-term loudness in LUFS: the last 3 s, ungated. `null` until 3 s have passed since the start or `reset()`.                                      |
| `integratedLUFS` | Gated integrated loudness in LUFS since the start or the last `reset()`, as `measureLoudness` gates it. `null` until a block above -70 LUFS exists. |
| `truePeakDbTP`   | True peak in dBTP since the start or the last `reset()` (4 times oversampling, the filter of `measureLoudness`). `null` for digital silence.        |

A realtime tuner reading: the pitch of the monophonic sound flowing through it (a guitar, a bass, a voice), as a note and the cents off it. A pass-through tap like `LiveLoudness`: wire `source → tuner.input`, and either `tuner.output → destination` or nothing (a dead-end branch keeps measuring). `cells.reading` is a tracked read-only cell, a {@link LivePitchReading}: `voiced`, `hz`, `note`, `midi`, `cents`, `clarity` and `time` (the context time of the window the reading describes). The cell is replaced only when a pitch field changes, not at every hop. `window`, `hop` and `detectionLatency` are the declared timings in seconds. The worklet loads when `ready` resolves; audio passes through unmetered until then. In a graph rendered with an `OfflineAudioContext` the audio still passes through unchanged, but a render that starts before `ready` has resolved does not run the tuner and the reading stays `voiced: false`: `await tuner.ready` before `startRendering()`. **Rate and latency.** A reading comes every `hop` seconds (default 10 ms), and a change shows `2.25 / minHz` seconds after the sound starts (75 ms at the default 30 Hz, 32 ms with `minHz: 70`) plus a few readings to settle. The analysis is the code of `dspPitchAnalyzer` (McLeod pitch method), run on the page thread: about 0.25 ms per reading, 2.5 % of a core at the default settings. The reading is steady: it is the median of the last 5 frames, a jump of 80 cents or more is followed only after 3 frames agree (a one-frame octave error never shows), a dip in clarity shorter than `hold` (60 ms by default) keeps the last reading, and the note name stays until the pitch is 60 cents from it (so `cents` can read up to ±60 and a note on the edge between two names does not flicker). Silence and noise give `voiced: false`. ``ts const tuner = new LivePitch(ctx, { minHz: 70 }); await tuner.ready; guitar.connect(tuner.input); // no output needed effect(() => { const { voiced, note, cents } = tuner.cells.reading.value; console.log(voiced ? `${note} ${cents!.toFixed(0)} cents` : "-"); }); ``

```typescript fragment: generated from the declarations
class LivePitch extends AudioProcessor<
  {},
  {
    reading: ReadonlyCell<LivePitchReading>;
  }
> {
  readonly ready: Promise<void>;
  readonly window: number;
  readonly hop: number;
  readonly detectionLatency: number;
  constructor(context: BaseAudioContext, options?: LivePitchOptions);
  get input(): GainNode;
  get output(): GainNode;
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`            | Resolves when the worklet is loaded and listening; rejects (`WorkletUnavailableError`) when the context has no AudioWorklet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `window`           | Seconds of audio each reading analyses (`2.25 / minHz`, rounded to whole samples).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `hop`              | Seconds between readings (`hop`, rounded to whole samples).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `detectionLatency` | The longest it takes, in seconds, from the start of a sound to the reading that reports it: one analysis window (a reading needs a window that holds the new sound) plus one hop (readings are computed once per hop). A note well above `minHz` is reported sooner (about four periods: 10 ms for 440 Hz, 20 ms for 220 Hz, with the 32 ms window of `minHz: 70`), so this is the figure for a worst-case latency readout. It is declared from the options, not measured, and leaves out the hand-off from the audio thread to the page and the input device. `reading.time` is the window centre, so a reading is published about `window / 2` after its `time`. Not the `latency` param, which is the delay this tap adds to the audio passing through (0). |
| `input`            | The node to connect audio into.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `output`           | The audio, unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `dispose()`        | Ends the worklet and disconnects the tap.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cells.reading`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Options of {@link LivePitch}; every field is optional.

```typescript fragment: generated from the declarations
interface LivePitchOptions {
  minHz?: number;
  maxHz?: number;
  hop?: number;
  minClarity?: number;
  minLevelDb?: number;
  hold?: number;
  a4?: number;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minHz`      | Lowest pitch to track, in Hz. Default 30 (the low B of a 5-string bass). The analysis window is 2.25 periods of it, so it is also the latency: 75 ms at 30 Hz, 32 ms at 70 Hz (a guitar's low E is 82 Hz, a voice rarely goes below 80 Hz). Pitches below it read an octave or more too high.                                                                                                                                                                                                                                                            |
| `maxHz`      | Highest pitch to track, in Hz. Default 2000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `hop`        | Seconds between readings. Default 0.01 (100 readings a second).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `minClarity` | A frame counts as voiced from this clarity up, 0 to 1. Default 0.8.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `minLevelDb` | Frames quieter than this level in dBFS are not voiced. Default -55.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `hold`       | Seconds the last reading is kept after the sound stops or loses its pitch, before the reading goes `voiced: false`. Default 0.06: a dip in clarity (a decaying string, a pluck) shorter than that changes nothing. A tuner display wants about 1, so the note stays readable while a string dies away; a corrector or a measurement wants 0, because the held note is stale pitch carried into the next sound. 0 drops the reading at the first frame that is not voiced. While held, the reading is the last one, with the clarity of the latest frame. |
| `a4`         | Frequency of A4 in Hz, for the note names and cents. Default 440.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

A {@link PitchReading} with the audio time it describes. `time` is in **context time**, seconds on the clock of `ctx.currentTime` (the same base as `start(when)` and the anchors of `engine.time`): the centre of the analysis window of the frame that produced this reading, so it lines up with a frame of `dspPitchAnalyzer` run on the same audio (those are centred on their `time` too). It is when the sound **entered the tap**, not when it is heard: for a microphone it leaves out the input device's latency, and for a signal that goes on to the speakers, `engine.time` (`timeMapOf(ctx)`) turns it into the moment it is heard. The reading is published about `detectionLatency` seconds after `time`. Before the first reading it is 0.

```typescript fragment: generated from the declarations
type LivePitchReading = PitchReading & {
  readonly time: number;
};
```

What a tuner shows right now: a union on `voiced`, so `if (reading.voiced)` narrows `hz`, `midi`, `note` and `cents` to non-null values. A reading that is not voiced has `null` in all four.

```typescript fragment: generated from the declarations
type PitchReading =
  | {
      readonly voiced: true;
      readonly hz: number;
      readonly midi: number;
      readonly note: string;
      readonly cents: number;
      readonly clarity: number;
    }
  | {
      readonly voiced: false;
      readonly hz: null;
      readonly midi: null;
      readonly note: null;
      readonly cents: null;
      readonly clarity: number;
    };
```

<!-- /api -->

### Onsets

<!-- api: analysis/onsets ddcOnsetsAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

Dance Dance Convolution as an onset analyzer: the times where a sound starts (drum hits, plucks, note attacks), a suggestion layer for slicing, not a beat grid or a transcription. 1.3 MB model plus a 0.3 MB front-end table. Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createDDCOnset` instance: it computes three log-mel spectrograms (1024, 2048 and 4096-sample windows, 10 ms hop), runs the network once over the whole signal and picks the peaks of the salience curve. The model and the front-end table are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. The network pads the end of its input, so it can report onsets past the end of the audio: `{ times }` drops them (`pastEnd: "clip"`), `native()` keeps them. Audio with no samples gives no onsets. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads), `"frontend"` and `"inference"`, each from 0 to 1. Aborting through `options.signal` rejects with the signal's reason; it takes effect between the stages and while the front end runs in blocks, but not inside the synchronous picking or a running network. A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created; a custom model must take `features` of shape `[frames, 80, 3]` and return `salience` of shape `[frames]`, as `openmirlab/ddc-onset-onnx` does. The front-end table is always the pinned one.

```typescript fragment: generated from the declarations
function ddcOnsetsAnalyzer(options: DdcOnsetsOptions): DdcOnsetsAnalyzer;
```

<!-- /api -->

### Beats and the beat grid

<!-- api: analysis/beats beatThisAnalyzer BeatThisOptions BeatThisPostprocessing fitBeatGrid BeatGrid BeatGridOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

Beat This! as an analyzer: beats and downbeats of the audio, a `bpm` and `tempoCandidates` read from the gaps between beats. Each call downmixes to mono, resamples to 22 050 Hz and hands the signal to one reusable OpenMIRLab `createBeatThis` instance: it computes the log-mel spectrogram and runs the model over 30 s chunks the way the reference implementation does. The model is downloaded, its SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads the model), `"spectrogram"` and `"inference"`, each from 0 to 1. `postprocessing` is `"peaks"` (default) or `"dbn"`; the model run is the same, only the last step differs. Aborting through `options.signal` rejects with the signal's reason; it takes effect between chunks (one network run, a few seconds at most). The DBN runs synchronously, so an abort that arrives during it takes effect when it ends (under half a second for a 5-minute track). A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created. A custom model must take `spect` of shape `[batch, frames, 128]` with a free frame count and return `beat` and `downbeat` logits, as the OpenMIRLab models on Hugging Face (`openmirlab/beat-this-onnx`) do.

```typescript fragment: generated from the declarations
function beatThisAnalyzer(options: BeatThisOptions): BeatThisAnalyzer;
```

Options of `beatThisAnalyzer`: the `ModelOptions` every model-backed analyzer takes, plus the model and the post-processing.

```typescript fragment: generated from the declarations
interface BeatThisOptions extends ModelOptions {
  readonly model?: "small0" | "final0";
  readonly postprocessing?: BeatThisPostprocessing;
}
```

| Member           | What it does                                                                                                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `model`          | The pinned model to use: `"small0"` (default, 10.6 MB) or `"final0"` (83.2 MB; decimal MB, bytes / 1e6). Downloaded from Hugging Face on the first call and kept; its SHA-256 is checked before a session is created. |
| `postprocessing` | Post-processing of every call; `"peaks"` when absent. The model run is the same for both; make one analyzer per mode when you need both.                                                                              |

How the beat and downbeat logits become times. `"peaks"` picks the local maxima of a logit above 0, the maximum within 60 ms, with downbeats snapped to the nearest beat (fast, no musical model); `"dbn"` decodes them with madmom's dynamic Bayesian network, a model of bar position and tempo (steadier beats and downbeats, especially when the tempo drifts; under half a second for a 5-minute track). The DBN reads bars of 3 or 4 beats at 55 to 215 BPM, so a piece slower or faster than that is read in another octave. The beats come back on the 20 ms frame grid in both modes, and `fitBeatGrid` still applies on top of either.

```typescript fragment: generated from the declarations
type BeatThisPostprocessing = "peaks" | "dbn";
```

Fits a constant-tempo grid to beat times. Returns `null`, never throws and never returns NaN, when there is no grid to find: fewer than 8 usable beats (silence, a pure tone, a track with no pulse), fewer than 8 beats that survive the fit, or a tempo outside 30 to 300 BPM. Non-finite and negative times are ignored; the input need not be sorted. The work is a fixed number of passes over the beats, so it always ends. Read `confidence` before trusting the grid; see the "Beat grid" section of `docs/analysis.md` for when to offer a slower, more accurate model and how to cross-check the tempo.

```typescript fragment: generated from the declarations
function fitBeatGrid(beats: readonly number[], options?: BeatGridOptions): BeatGrid | null;
```

A constant-tempo beat grid: beat `k` is at `t0 + k * period`.

```typescript fragment: generated from the declarations
interface BeatGrid {
  readonly bpm: number;
  readonly period: number;
  readonly t0: number;
  readonly firstDownbeat: number;
  readonly beatsPerBar: number;
  readonly barOffset: number;
  readonly confidence: number;
  readonly octaveAmbiguous: boolean;
  readonly beatCount: number;
  readonly outliers: number;
  readonly outlierShare: number;
  readonly rmsResidual: number;
  readonly maxResidual: number;
}
```

| Member            | What it does                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bpm`             | Tempo in beats per minute: `60 / period`; finite.                                                                                                                                                                                                                                                                                                        |
| `period`          | Seconds per beat; finite, from 0.2 to 2 (30 to 300 BPM).                                                                                                                                                                                                                                                                                                 |
| `t0`              | Time of beat 0 in seconds: the first grid line at or after time 0 (from 0 up to, not including, `period`).                                                                                                                                                                                                                                               |
| `firstDownbeat`   | Time of the first downbeat in seconds: `t0 + barOffset * period`.                                                                                                                                                                                                                                                                                        |
| `beatsPerBar`     | —                                                                                                                                                                                                                                                                                                                                                        |
| `barOffset`       | Which beat number (from 0 to `beatsPerBar - 1`, counted from beat 0) starts a bar.                                                                                                                                                                                                                                                                       |
| `confidence`      | How far to trust the grid, from 0 to 1. The smaller of `1 - 2 * outlierShare` and `1 - (rmsResidual * 1000 - 5) / 20` (so an outlier share of 25 % or an `rmsResidual` of 15 ms (0.015) gives 0.5 and a clean fit gives 1), and at most 0.75 when `octaveAmbiguous`. Below 0.5 is low: do not trust a sync, loop or quantize against it without a check. |
| `octaveAmbiguous` | The tempo is outside `comfortableBpm`, where a tracker often counts half or double: check it, or offer x2 / ÷2.                                                                                                                                                                                                                                          |
| `beatCount`       | Input beats the fit used.                                                                                                                                                                                                                                                                                                                                |
| `outliers`        | Input beats further than 35 ms from the fitted line (tempo drift, missed or extra beats).                                                                                                                                                                                                                                                                |
| `outlierShare`    | `outliers / beatCount`, from 0 to 1.                                                                                                                                                                                                                                                                                                                     |
| `rmsResidual`     | Root-mean-square distance in seconds between the line and the beats it was fitted on.                                                                                                                                                                                                                                                                    |
| `maxResidual`     | Largest such distance in seconds.                                                                                                                                                                                                                                                                                                                        |

Options of `fitBeatGrid`.

```typescript fragment: generated from the declarations
interface BeatGridOptions {
  readonly beatsPerBar?: number;
  readonly downbeats?: readonly number[];
  readonly comfortableBpm?: readonly [number, number];
}
```

| Member           | What it does                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `beatsPerBar`    | Beats per bar; default 4. Must be a whole number from 1 to 16 (anything else uses 4).                                                |
| `downbeats`      | The tracker's downbeat times in seconds; the most common bar position among them becomes `barOffset`. Without them `barOffset` is 0. |
| `comfortableBpm` | BPM range outside which a tempo is flagged `octaveAmbiguous` (a tracker often counts it at half or double). Default `[80, 135]`.     |

<!-- /api -->

### Key

<!-- api: analysis/key skeyAnalyzer dspKeyAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

S-KEY as an analyzer: the key of the whole piece, from a 328 KB network (Deezer, ICASSP 2025, MIT). Each call downmixes to mono, resamples to 22 050 Hz and runs the network once over the whole signal through one reusable OpenMIRLab `createSKey` instance (a variable-time-constant-Q front end is part of the graph). `scores` lists all 24 keys by the network's softmax probability, best first; `confidence` is the probability of the best key. The model is downloaded, its SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse it. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. Audio shorter than a second, or silence, still returns the network's reading; check `confidence`; audio with no samples rejects with a `RangeError`. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads the model) and `"inference"` (0 when it starts, 1 when it ends). Aborting through `options.signal` rejects with the signal's reason; it takes effect before the run starts and after it ends, since a network run cannot be interrupted. A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created. A custom model must take `audio` of shape `[1, samples]` (mono, 22 050 Hz, free length) and return `probs`, 24 probabilities of shape `[1, 24]` in the order of the pinned model (see the OpenMIRLab `skey-infer` repository).

```typescript fragment: generated from the declarations
function skeyAnalyzer(options: SkeyOptions): SkeyAnalyzer;
```

The built-in key analyzer with no model and no dependency (a pure-TypeScript front end, so it runs in a Worker). It sums the pitch-class energy of the whole piece (spectral peaks of 0.19 s frames, a harmonic pitch class profile, a once-per-piece tuning correction) and correlates it with the 24 rotations of the Beatport major and minor profiles of Faraldo et al. (2017). `confidence` is the correlation of the best key, mapped from 0.4 to 0 and from 0.9 to 1; `scores` lists the five best keys by correlation. One key for the whole piece: a piece that modulates reads as its main key. Silence returns `C` major with `confidence` 0. It works at the audio's own rate (id `"key/dsp"`). Calls yield to the event loop about every 25 ms, so `options.signal` takes effect while it runs and rejects with the signal's reason; `options.onProgress(fraction)` reports 0 to 1 with no stage. Takes no options and holds nothing: `dispose()` resolves at once.

```typescript fragment: generated from the declarations
function dspKeyAnalyzer(): DescribedAnalyzer<"key", DspKeyNative>;
```

<!-- /api -->

### Tags

<!-- api: analysis/tags efficientAtAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

EfficientAT (mn04) as a tag analyzer: what the whole clip sounds like, as a score for each of the 527 AudioSet labels (instruments, voices, genres, noises). There are no times and no single "this is a guitar track" verdict: several labels are high at once, and a score is not a probability. 4.0 MB: the model and three small tables. Each call downmixes to mono, resamples to 32 000 Hz and hands the signal to one reusable OpenMIRLab `createEfficientAT` instance, which computes the log-mel features and runs the network once over the whole clip: no windowing, no padding unless you set `padToSeconds`. The model and tables are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The socket view `{ tags, vocabulary: "audioset-527" }` lists all 527 labels, best first, with the MID as `id`. Audio with no samples, with fewer than 514 samples at 32 000 Hz after padding, or with a non-finite sample rejects with `RangeError` or `TypeError` before anything is downloaded. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call downloads), `"frontend"` and `"inference"`, each from 0 to 1. Aborting through `options.signal` rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end or a running network. A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created; a custom model must read `mel` of shape `[1, 128, frames]` and return `scores` (1 by 527) and `embedding` (1 by 384), as `openmirlab/efficientat-onnx` does. The three tables are always the pinned ones.

```typescript fragment: generated from the declarations
function efficientAtAnalyzer(options: EfficientAtOptions): EfficientAtAnalyzer;
```

<!-- /api -->

### Chords

<!-- api: analysis/chords lvChordiaAnalyzer chordLabel -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

LV-Chordia as a chord analyzer: which chord sounds when, as stretches of the audio labelled in Harte syntax from a 301-label vocabulary: major, minor, diminished, augmented, suspended, sevenths, ninths, elevenths and thirteenths, first and later inversions (`"D:maj/3"`) and no chord (`"N"`). Chords are never reduced to major or minor. 9.8 MB: the model, two small tables, the Soxr resampler and one tuning plan. Each call downmixes to mono, resamples to 22 050 Hz and hands the signal to one reusable OpenMIRLab `createLVChordia` instance: it estimates the tuning, computes the constant-Q features (resampling with Soxr), runs the five networks as one ONNX model and decodes the chords with an HMM. The model, tables and resampler are downloaded or loaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. The networks pad the end of their input, so the last stretch ends past the end of the audio: `{ segments }` cuts it at the end (`pastEnd: "clip"`), `native()` keeps the padded endpoint. The decode is deterministic and has no confidence per chord (`probabilities` in `native()` are per-frame heads, not chord confidences). The run is synchronous DSP between the stages, so run it in a Worker. `onProgress(fraction, stage)` of a call reports the stages `"model"` (only while the first call loads), `"tuning"`, `"cqt"`, `"inference"` and `"decoding"`, each from 0 to 1. Aborting through `options.signal` rejects with the signal's reason; it takes effect between the stages and downloads, not inside the synchronous front end or a running network. A model that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` without `modelSha256` throws a `TypeError` when the analyzer is created; a custom model must take `cqt` and return the six heads `triad`, `bass`, `seventh`, `ninth`, `eleventh` and `thirteenth`, as `openmirlab/lv-chordia-onnx` does. The tables are always the pinned ones. Audio with fewer than 2 samples at 22 050 Hz rejects with `RangeError`, a non-finite sample with `TypeError`, both before anything is downloaded. Silence and very quiet audio were not part of what the model's JavaScript port was checked on and can decode differently from the Python reference; check such input yourself.

```typescript fragment: generated from the declarations
function lvChordiaAnalyzer(options: LvChordiaOptions): LvChordiaAnalyzer;
```

The display form of a Harte chord label, as a musician reads it on a lead sheet. The label syntax is `root:quality(degrees)/bass`; the vocabulary of the built-in analyzer (`"lv-301"`) uses these qualities: `maj`, `min`, `dim`, `aug`, `7`, `maj7`, `min7`, `dim7`, `hdim7`, `9`, `maj9`, `min9`, `11`, `13`, `sus2`, `sus4`, `sus4(b7)`, and the bass degrees `2`, `3`, `b3`, `5`, `b7`. | Harte | Display | | --- | --- | | `"C:maj"` | `"C"` | | `"A:min7"` | `"Am7"` | | `"B:hdim7"` | `"Bm7b5"` | | `"E:sus4(b7)"` | `"E7sus4"` | | `"D:maj/3"` | `"D/F#"` | | `"C:min/b7"` | `"Cm/Bb"` | | `"N"` (no chord) | `"N.C."` | | `"X"` (unknown) | `"?"` | A root alone (`"G"`) is the major triad. The bass is spelled from the root's letter, so `"D:maj/3"` is `D/F#` and `"Eb:maj/3"` is `Eb/G`; `E#` and `B#` are written `F` and `C`. A label this function does not understand comes back unchanged, so a vocabulary of your own still displays. The data keeps the Harte label: this is for display only, never for comparison.

```typescript fragment: generated from the declarations
function chordLabel(harte: string): string;
```

<!-- /api -->

### Pitch

<!-- api: analysis/pitch dspPitchAnalyzer noteFromHz hzFromMidi noteName -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

The built-in pitch analyzer with no model, no download and no dependency (so it runs in a Worker): the McLeod pitch method (McLeod and Wyvill, 2005; written from the paper) on frames every `hop` seconds. Each frame is `2.25 / minHz` seconds long and centred on its time (a frame near either end of the audio is moved inside it); its normalised square difference function is computed through an FFT, the first peak within 7 % of the highest is the period, and a parabola through the three points around it gives the fractional lag. `clarity` is the height of that peak. A frame is voiced when its clarity is at least `minClarity` and its level at least `minLevelDb`; a median filter over `smoothing` frames then removes isolated octave jumps. Id `"pitch/dsp"`, works at the audio's own rate. Monophonic only: a chord or a mix has no single pitch, and the result is then whichever period dominates. A fundamental that is weak or missing reads as its audible pitch (the period of the harmonics), and a louder layer an octave below wins. Calls yield to the event loop about every 25 ms, so `options.signal` takes effect while it runs and rejects with the signal's reason; `options.onProgress(fraction)` reports 0 to 1 with no stage. Takes no model and holds nothing: `dispose()` resolves at once. Throws `RangeError` when an option is out of range.

```typescript fragment: generated from the declarations
function dspPitchAnalyzer(options?: DspPitchOptions): DescribedAnalyzer<"pitch", DspPitchNative>;
```

The nearest note of a frequency in the equal-tempered scale, and how far off it is. `noteFromHz(82.41)` is `{ midi: 40, note: "E2", cents: 0.01 }`; `a4` is the tuning (default 440 Hz). Sharps only (`"A#3"`, never `"Bb3"`); the octave follows scientific pitch notation (middle C is `"C4"`, MIDI 60). Throws `RangeError` for a frequency that is not a positive finite number.

```typescript fragment: generated from the declarations
function noteFromHz(hz: number, a4?: number): PitchNote;
```

The frequency in Hz of a MIDI note number for a tuning where A4 is `a4` Hz: `hzFromMidi(69)` is 440.

```typescript fragment: generated from the declarations
function hzFromMidi(midi: number, a4?: number): number;
```

The name of a MIDI note number in scientific pitch notation: `noteName(69)` is `"A4"`, `noteName(61)` is `"C#4"`.

```typescript fragment: generated from the declarations
function noteName(midi: number): string;
```

<!-- /api -->

### madmom analyzers

<!-- api: analysis/key madmomKeyAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

madmom's genre-agnostic key CNN as a key analyzer: the key of the whole piece, an alternative to the default (`skeyAnalyzer`) for comparison. 3.2 MB: the model and a 0.4 MB front-end table. **Non-commercial and opt-in.** The source is BSD and MIT, but the network is madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is never a default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`, the statement that you have read the licence and your use is non-commercial. Each call downmixes to mono, resamples to 44 100 Hz and runs madmom's network once over the whole signal through one reusable OpenMIRLab `createMadmom` instance (`task: "key"`). The result is built from madmom's own label map (it is not S-KEY's: index 12 is A minor, and the flat spellings `Bb`, `Db`, `Eb` and `Ab` become the sharp tonics `A#`, `C#`, `D#` and `G#`). `scores` lists all 24 keys by probability, best first; `confidence` is the probability of the best key. The files are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with `RangeError` before anything is downloaded (`info.minSeconds`). `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end or a running network. A file that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` (the network only) needs `modelSha256`; `assets` replaces every file.

```typescript fragment: generated from the declarations
function madmomKeyAnalyzer(options: MadmomOptions): MadmomKeyAnalyzer;
```

<!-- /api -->

<!-- api: analysis/onsets madmomOnsetsAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

madmom's CNN onset detector as an onset analyzer: the times where a sound starts, an alternative to the default (`ddcOnsetsAnalyzer`) for comparison. 1.6 MB: the 1.2 MB model and a 0.4 MB front-end table. **Non-commercial and opt-in.** The source is BSD and MIT, but the network is madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is never a default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`, the statement that you have read the licence and your use is non-commercial. Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createMadmom` instance (`task: "onsets"`): it computes the three log-mel spectrograms, runs the network over the whole signal and picks the peaks of its 100 fps activation. The files are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with `RangeError` before anything is downloaded (`info.minSeconds`). The network pads the end of its input, so it can report an onset past the end of the audio: `{ times }` drops it (`pastEnd: "clip"`), `native()` keeps it. `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end or a running network. A file that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` (the network only) needs `modelSha256`; `assets` replaces every file.

```typescript fragment: generated from the declarations
function madmomOnsetsAnalyzer(options: MadmomOptions): MadmomOnsetsAnalyzer;
```

<!-- /api -->

<!-- api: analysis/chords madmomChordsAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

madmom's DeepChroma and CRF chord recognizer as a chord analyzer: major and minor chords and no-chord, an alternative to the default (`lvChordiaAnalyzer`) for comparison when its 25 labels are enough. 2.3 MB: the network, a 0.2 MB front-end table and the learned CRF. **Non-commercial and opt-in.** The source is BSD and MIT, but the network and the CRF are madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is never a default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`, the statement that you have read the licence and your use is non-commercial. Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createMadmom` instance (`task: "chords"`): it computes the context spectrogram, runs the network for the chroma and decodes the chords with madmom's CRF. The view `{ segments, vocabulary: "majmin-25" }` keeps the labels in Harte syntax (`chordLabel` shows them as `"A"`, `"Am"`). The files are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with `RangeError` before anything is downloaded (`info.minSeconds`). The last stretch ends past the end of the audio (the network pads its input): `{ segments }` cuts it at the end (`pastEnd: "clip"`), `native()` keeps the padded endpoint. The decode is deterministic and has no confidence per chord. `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end, a running network or the CRF. A file that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` (the network only) needs `modelSha256`; `assets` replaces every file.

```typescript fragment: generated from the declarations
function madmomChordsAnalyzer(options: MadmomOptions): MadmomChordsAnalyzer;
```

<!-- /api -->

<!-- api: analysis/beats madmomBeatsAnalyzer -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/analysis. Edit the JSDoc in packages/analysis/src, not this block. -->

madmom's RNN downbeat tracker as a beat analyzer: beats and downbeats of the audio, with a `bpm` and `tempoCandidates` read from the gaps between beats (the same derivation as Beat This!). An alternative to the default (`beatThisAnalyzer`) for comparison. 3.5 MB. **Non-commercial and opt-in.** The source is BSD and MIT, but the eight networks are madmom's own weights, CC BY-NC-SA 4.0: for non-commercial use only. The entry is never a default, nothing is downloaded until you call this factory and then analyze, and the factory throws `TypeError` unless `options.acceptNoncommercialLicense` is `true`, the statement that you have read the licence and your use is non-commercial. Each call downmixes to mono, resamples to 44 100 Hz and hands the signal to one reusable OpenMIRLab `createMadmom` instance (`task: "downbeats"`): it computes the 100 fps spectrogram features, runs the networks as one ONNX model and decodes the activations with madmom's own dynamic Bayesian network over bars of 3 or 4 beats. The DBN stays on madmom's native 100 fps grid with its own tempo range; Beat This!'s logit transform does not apply. The files are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them. Calls and `dispose()` run one after the other. The result passes `normalizeAnalysis`. Audio shorter than 6 seconds rejects with `RangeError` before anything is downloaded (`info.minSeconds`). The network pads the end of its input, so a beat can lie past the end of the audio: `{ beats }` drops it (`pastEnd: "clip"`), `native()` keeps it. `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end, a running network or the DBN. A file that cannot be fetched, whose checksum does not match or that cannot be loaded rejects with `AnalysisRequestError`, and no session is created from unverified bytes. `modelUrl` (the network only) needs `modelSha256`; `assets` replaces every file.

```typescript fragment: generated from the declarations
function madmomBeatsAnalyzer(options: MadmomOptions): MadmomBeatsAnalyzer;
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/analysis`

```text
values: AnalysisRequestError, AnalysisResultError, GENERIC_TAG_LABELS, catalog, createAnalyzer, defaultAnalyzerId,
  defineAnalysisKind, defineAnalyzer, defineModelAnalyzer, fallbackAnalyzer, httpAnalyzer, isGenericTag,
  normalizeAnalysis, registerAnalyzer, staticAnalyzer, withOptions
types: AnalysisKind, AnalysisKindHandle, AnalysisResults, AnalyzeOptions, Analyzer, AnalyzerFactory, AnalyzerId,
  AnalyzerInfo, AnalyzerInfoInput, BeatsResult, BuiltinAnalyzerId, ChordSegment, ChordsResult, CreateAnalyzerOptions,
  CreatedAnalyzer, DefaultAnalyzerId, DefaultAnalyzerIds, DescribedAnalyzer, GateContext, HttpAnalyzerOptions,
  KeyCandidate, KeyMode, KeyResult, KeyTonic, KindGate, KindRef, LoadContext, LoudnessResult, MadmomAssets,
  MadmomOptions, ModelFreeAnalyzerId, ModelOptions, ModelSpec, NativeArray, NoncommercialAcknowledgement,
  NoncommercialAnalyzerId, NumberRange, OnsetsResult, OrtModule, OrtSession, OrtTensor, PCMData, PitchFrame,
  PitchResult, PreparedAudio, RegisterInfo, RunOptions, SoxrOptions, Span, Tag, TagsResult, TempoCandidate
```

### `@audiorective/analysis/onsets`

```text
values: ddcOnsetsAnalyzer, madmomOnsetsAnalyzer, onsetsCatalog
types: DdcOnsetsAnalyzer, DdcOnsetsNative, DdcOnsetsOptions, MadmomOnsetsAnalyzer, MadmomOnsetsNative
```

### `@audiorective/analysis/beats`

```text
values: beatThisAnalyzer, beatsCatalog, fitBeatGrid, madmomBeatsAnalyzer
types: BeatGrid, BeatGridOptions, BeatThisAnalyzer, BeatThisNative, BeatThisOptions, BeatThisPostprocessing,
  MadmomBeatsAnalyzer, MadmomBeatsNative
```

### `@audiorective/analysis/key`

```text
values: dspKeyAnalyzer, keyCatalog, madmomKeyAnalyzer, skeyAnalyzer
types: DspKeyNative, MadmomKeyAnalyzer, MadmomKeyNative, SkeyAnalyzer, SkeyNative, SkeyOptions
```

### `@audiorective/analysis/loudness`

```text
values: loudnessAnalyzer, loudnessCatalog, measureLoudness
```

### `@audiorective/analysis/tags`

```text
values: efficientAtAnalyzer, tagsCatalog
types: EfficientAtAnalyzer, EfficientAtNative, EfficientAtOptions
```

### `@audiorective/analysis/chords`

```text
values: chordLabel, chordsCatalog, lvChordiaAnalyzer, madmomChordsAnalyzer
types: LvChordiaAnalyzer, LvChordiaNative, LvChordiaOptions, LvChordiaProbabilities, LvPublicChord, MadmomChord,
  MadmomChordsAnalyzer, MadmomChordsNative
```

### `@audiorective/analysis/pitch`

```text
values: dspPitchAnalyzer, hzFromMidi, noteFromHz, noteName, pitchCatalog
types: DspPitchNative, DspPitchOptions, PitchNote
```

### `@audiorective/analysis/live`

```text
values: LiveAnalyzer, LiveLoudness, LivePitch
types: LiveAnalyzerOptions, LiveLoudnessLevels, LivePitchOptions, LivePitchReading, PitchReading
```

### `@audiorective/analysis/dsp`

```text
values: SpectrumArgumentError, createStft, fetchVerified, fft, lazy, measureSpectrogram, melFilterbank, preparePCM,
  serialQueue, windowFunction
types: FetchVerifiedOptions, FftResult, MelFilterbank, MelFilterbankOptions, PreparedPCM, Spectrogram,
  SpectrogramOptions, Stft, WindowKind
```
