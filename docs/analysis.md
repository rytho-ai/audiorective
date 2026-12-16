---
title: Analysis
---

`@audiorective/analysis` turns a piece of audio into facts about it: where sounds start, the beat grid, the key, how loud it is, what it sounds like, which chord sounds when and the pitch of one voice or instrument. It has three layers, and each layer is its own import path.

| Layer       | What it is                                                                                                         | Import from                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Categories  | A whole piece of audio in, one result out. Each category is a kind with one result shape: its socket.              | `/onsets` `/beats` `/key` `/loudness` `/tags` `/chords` `/pitch` |
| Live meters | Measure while audio plays: an `AudioNode` in, levels or a tuner reading out. Not analyzers: no socket, no catalog. | `/live`                                                          |
| Parts       | What analyzers are made of: FFT, STFT, mel filters, windows, PCM preparation, verified download, a queue.          | `/dsp`                                                           |

The root (`@audiorective/analysis`) holds the socket: the result types, `Analyzer`, `normalizeAnalysis`, `httpAnalyzer`, `staticAnalyzer`, the errors, the `catalog` of analyzers, `createAnalyzer` to make any listed one by id, `registerAnalyzer` to list your own, `defineAnalyzer` and `defineModelAnalyzer` to write one, `defineAnalysisKind` to add a category of your own, and `withOptions` and `fallbackAnalyzer` to combine them. Importing the root, `/dsp`, `/loudness` or a catalog loads no model code and no `onnxruntime-web`: that optional peer is imported by your app and passed in, so an app that never runs a model never loads it. Every source of a kind (a built-in, your own, an HTTP server or a precomputed result) is a `DescribedAnalyzer<K>`: one shape, so code written against one analyzer of a kind works with any other, and your own is indistinguishable from a built-in.

## Pick an analyzer

Every category lists its analyzers in a catalog: licence of what runs, whether commercial use is allowed, sample rate and download size. Listing downloads nothing.

```typescript
import { catalog, defaultAnalyzerId } from "@audiorective/analysis";
import { beatsCatalog } from "@audiorective/analysis/beats";

for (const info of catalog("key")) console.log(info.id, info.license, info.commercialUse, info.sampleRate, info.downloadBytes);
console.log(defaultAnalyzerId("beats"), beatsCatalog.length); // "beats/beat-this-small0", 2
```

`catalog(kind)` lists the built-ins (the recommended default first), then the analyzers added with `registerAnalyzer`, in registration order; the built-ins of every category (`onsets`, `beats`, `key`, `loudness`, `tags`, `chords`, `pitch`) are plain data in the root, so they are listed without importing any category entry; only an analyzer you add with `registerAnalyzer` appears once the module that registers it has run. Each category entry also exports its own `<category>Catalog` (the built-ins only). Sizes are decimal MB everywhere (`downloadBytes / 1e6`: 10 557 237 bytes is 10.6 MB).

`createAnalyzer(id, options)` turns any id `catalog()` lists into the analyzer, with **one options type** for every id: `CreateAnalyzerOptions`, the `ModelOptions` (`{ ort?, fetch?, executionProviders?, modelUrl?, modelSha256? }`, `ort` optional here) plus the field of one analyzer: Beat This!'s `postprocessing`, DDC's `threshold`, EfficientAT's `padToSeconds`, LV-Chordia's `soxr`, madmom's `assets`, `pitch/dsp`'s `pitch` and `acceptNoncommercialLicense`. `ort` is required by the type, and checked at runtime, for every built-in that runs an ONNX model: `createAnalyzer("beats/beat-this-small0")` does not compile, and called without `ort` anyway (through a `string`) it rejects with a `TypeError` naming the id, before anything is imported or downloaded. An analyzer that needs no model (`"key/dsp"`, `"loudness/bs1770"`, `"pitch/dsp"`, and your own registered ids that wrap no ONNX model, such as a [wasm library](#3-wrap-a-third-party-wasm-library)) takes no `ort`: `createAnalyzer("key/dsp")` and `createAnalyzer("key/mine", {})` both work, and a factory you register that does need `ort` checks it itself. It loads a built-in's category entry with a dynamic `import()` when you call it, so the root still holds no model code, and returns a promise. A built-in id is typed exactly (`createAnalyzer("key/dsp")` is a `DescribedAnalyzer<"key", DspKeyNative>`); any other id is typed by its prefix. **An id is `"<kind>/<name>"`** (`"key/mine"`; `registerAnalyzer` throws `TypeError` for any other shape), so a literal `"key/mine"` or a variable typed `AnalyzerId<"key">` (that is `` `key/${string}` ``) returns a `DescribedAnalyzer<"key">`, and a plain `string` (an id read from a setting) returns a `DescribedAnalyzer<AnalysisKind>`. An id nobody listed rejects with `TypeError`, and so does one whose analyzer turns out to be of another kind than its prefix. `defaultAnalyzerId(kind)` returns the literal id of the recommended built-in (`"onsets/ddc"`, `"beats/beat-this-small0"`, `"key/s-key"`, `"loudness/bs1770"`, `"tags/efficientat"`, `"chords/lv-chordia"`, `"pitch/dsp"`), so it goes into `createAnalyzer` without a cast.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { createAnalyzer, defaultAnalyzerId } from "@audiorective/analysis";

declare const audio: import("@audiorective/core").PCMData;

const beats = await createAnalyzer(defaultAnalyzerId("beats"), { ort });
const key = await createAnalyzer("key/dsp"); // no model, no options
console.log((await beats(audio)).bpm, (await key(audio)).tonic, beats.info.name);
```

**Non-commercial analyzers are opt-in.** An entry with `commercialUse: false` (the four [madmom](#madmom-opt-in-non-commercial) analyzers, `onsets/madmom`, `beats/madmom`, `key/madmom` and `chords/madmom`, whose weights are CC BY-NC-SA 4.0) is never the default of its category, is listed after the defaults, downloads nothing until your code calls its factory, and needs `acceptNoncommercialLicense: true` (type `NoncommercialAcknowledgement`) in the options. Without it the factory, and `createAnalyzer` for any such id (including one you registered with `commercialUse: false`), throws `TypeError` before it imports or fetches anything. The flag says you have read the licence and your use is non-commercial; it changes nothing else.

**Copyleft is a separate flag.** `commercialUse` says "the licence forbids commercial use" (madmom's weights). `copyleft: true` (`AnalyzerInfo.copyleft`, absent or false by default) says "using this obliges your product to release its own source under the licence": an AGPL or GPL analyzer, for example a wrapped [Essentia.js](#3-wrap-a-third-party-wasm-library). AGPL allows commercial use, so such an entry has `commercialUse: true` **and** `copyleft: true`; the flag is for you to filter on, there is no acknowledgement gate and `createAnalyzer` builds it without one. None of the built-ins is copyleft. LV-Chordia's LGPL Soxr resampler is a separate, replaceable wasm with its own notices, not copyleft for your app in the AGPL or GPL sense, so its entry is not marked. A closed-source commercial product offers only `info.commercialUse && !info.copyleft`; an open-source product under a compatible licence can offer a copyleft entry, and says so in its menu.

**A settings menu.** List a kind, hide what you may not offer, and make the chosen id. `commercialUse: false` entries must not be offered in a commercial product, nor `copyleft: true` entries in a closed-source one: filter them out, as below. `downloadBytes` is for the label (`downloadBytes / 1e6` MB; 0 means nothing to download).

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { catalog, createAnalyzer, type AnalyzerInfo } from "@audiorective/analysis";

const COMMERCIAL_PRODUCT = true; // closed-source and commercial
const choices = (): readonly AnalyzerInfo[] => catalog("key").filter((info) => !COMMERCIAL_PRODUCT || (info.commercialUse && !info.copyleft));
const label = (info: AnalyzerInfo) => `${info.name}${info.downloadBytes ? ` (${(info.downloadBytes / 1e6).toFixed(1)} MB)` : ""}`;
console.log(choices().map(label));

const chosen = await createAnalyzer(choices()[0]!.id, { ort }); // a built-in or your own: one call
```

**Listing your own: register a factory.** `registerAnalyzer(info, factory)` adds an entry to `catalog(info.kind)` and lets `createAnalyzer(info.id, options)` build it. `info` is the `defineAnalyzer` info plus `kind`, and its `id` must be `"<kind>/<name>"` with that same kind. The factory takes the call's options (so it can use that call's `ort`) and returns the analyzer, or a promise of it. Nothing is built until `createAnalyzer` is called. Registering an id again **replaces** the earlier entry (info and factory, same place in the list), so a module that runs twice (HMR, tests) is safe; a built-in id throws `TypeError`.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { createAnalyzer, defineModelAnalyzer, registerAnalyzer, type CreateAnalyzerOptions } from "@audiorective/analysis";

const info = { id: "key/mine", kind: "key", name: "My key model", license: "MIT", sampleRate: 16000, downloadBytes: 5_000_000 } as const;

registerAnalyzer(info, ({ ort }: CreateAnalyzerOptions) =>
  defineModelAnalyzer("key", info, {
    load: () => ort.InferenceSession.create(new Uint8Array(0)), // see "Your own model" for a real load
    run: async () => ({}),
    toResult: () => ({ tonic: "C", mode: "major", confidence: 0 }),
    release: (session) => session.release(),
  }),
);

const mine = await createAnalyzer("key/mine", { ort }); // a DescribedAnalyzer<"key">: the prefix of the id gives the kind
```

| Category   | Built-in analyzers (default first)                                                                             | Entry       |
| ---------- | -------------------------------------------------------------------------------------------------------------- | ----------- |
| `onsets`   | `ddcOnsetsAnalyzer` (MIT); opt-in `madmomOnsetsAnalyzer` (CC BY-NC-SA)                                         | `/onsets`   |
| `beats`    | `beatThisAnalyzer` (MIT; `small0` or `final0`), plus `fitBeatGrid`; opt-in `madmomBeatsAnalyzer` (CC BY-NC-SA) | `/beats`    |
| `key`      | `skeyAnalyzer` (MIT), `dspKeyAnalyzer` (no model); opt-in `madmomKeyAnalyzer` (CC BY-NC-SA)                    | `/key`      |
| `loudness` | `loudnessAnalyzer`, plus the synchronous `measureLoudness`                                                     | `/loudness` |
| `tags`     | `efficientAtAnalyzer` (MIT)                                                                                    | `/tags`     |
| `chords`   | `lvChordiaAnalyzer` (MIT), plus `chordLabel`; opt-in `madmomChordsAnalyzer` (CC BY-NC-SA)                      | `/chords`   |
| `pitch`    | `dspPitchAnalyzer` (no model), plus `noteFromHz`; live: `LivePitch` in `/live`                                 | `/pitch`    |

Every analyzer is the same thing, a `DescribedAnalyzer<K, Native>`: a function from audio to the result of kind `K`, with `info` (what the catalog lists), `native()`, `analyzeWithNative()` and `dispose()`. `Native` is what the analyzer produced before the gate: a model's output arrays, the DSP key finder's pitch-class profile (`{ profile, ranked }`), the loudness measurement, an HTTP server's raw `result`. Model-backed analyzers take the same options: `{ ort, fetch?, executionProviders?, modelUrl?, modelSha256? }` (`ModelOptions`) plus their own fields (Beat This!: `model`, `postprocessing`; DDC: `threshold`; EfficientAT: `padToSeconds`), and every call takes the same options, `{ signal?, onProgress?(fraction, stage?) }`. **Create it once and reuse it**: the model downloads and loads on the first call, so an analyzer made per call reloads the model every time. Keep one for the life of the page (or Worker) and call `dispose()` when you are done; a later call loads it again. An analyzer that holds nothing (the DSP key finder, loudness, the HTTP and static plugs) resolves `dispose()` at once.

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

You never resample: each analyzer declares its rate in `info.sampleRate` (or `"native"`) and the audio is converted for you, once per source and rate. The socket result is checked and cut to the duration; `native()` is everything the model produced (raw times, logits, probabilities), unchecked, for research and debugging.

## The socket

An analyzer of kind `K` is a function from audio to a promise of that kind's result. `PCMData` is planar: `{ channels: Float32Array[], sampleRate }`. A Node object of that shape works as is; an `AudioBuffer` does not (it has `getChannelData`, not `channels`), so convert it with core `pcmFromAudioBuffer` first, as the example below does. All times are seconds of the source audio.

```typescript fragment: signature listing, not runnable code
interface AnalysisResults {
  onsets: { readonly times: readonly number[] };
  beats: {
    readonly beats: readonly number[];
    readonly downbeats?: readonly number[];
    readonly bpm?: number;
    readonly tempoCandidates?: readonly { readonly bpm: number; readonly weight: number }[];
  };
  loudness: { readonly integratedLUFS: number | null; readonly truePeakDbTP: number | null; readonly samplePeakDbFS: number | null };
  key: {
    readonly tonic: "C" | "C#" | "D" | "D#" | "E" | "F" | "F#" | "G" | "G#" | "A" | "A#" | "B";
    readonly mode: "major" | "minor";
    readonly confidence: number;
    readonly scores?: readonly { readonly tonic: string; readonly mode: "major" | "minor"; readonly score: number }[];
  };
  tags: { readonly tags: readonly { readonly label: string; readonly id: string; readonly score: number }[]; readonly vocabulary: string };
  chords: { readonly segments: readonly { readonly start: number; readonly end: number; readonly label: string }[]; readonly vocabulary: string };
  pitch: {
    readonly hop: number;
    readonly frames: readonly { readonly time: number; readonly hz: number | null; readonly clarity: number }[];
    readonly medianHz: number | null;
    readonly voicedRatio: number;
  };
}
type AnalysisKind = keyof AnalysisResults;
type AnalyzeOptions = { signal?: AbortSignal; onProgress?: (fraction: number, stage?: string) => void };
type Analyzer<K extends AnalysisKind> = (audio: PCMData, options?: AnalyzeOptions) => Promise<AnalysisResults[K]>;
```

A kind of your own extends `AnalysisResults` by declaration merging and is registered with `defineAnalysisKind` ([A new category](#5-a-new-category)); the socket does not change. Aborting through `signal` rejects with the platform `AbortError`. `onProgress` is called with the fraction done (0 to 1, within a stage never backward) and, for an analyzer with phases, the stage name (`"model"`, `"spectrogram"`, `"inference"`); an analyzer with nothing to report never calls it. `Analyzer<K>` is the minimal socket; what `httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer` and every built-in return is `DescribedAnalyzer<K, Native>`, which is an `Analyzer<K>` plus `info`, `native()`, `analyzeWithNative()` and `dispose()`. `httpAnalyzer`'s `native()` is the response's raw `result`, `staticAnalyzer`'s is the result you gave it.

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

`normalizeAnalysis(kind, raw, durationSeconds)` (`kind` is a name or the handle of `defineAnalysisKind`) checks any analyzer's output before the app sees it, and `httpAnalyzer` and `staticAnalyzer` call it for you. Write it into your own analyzers too. It returns a fresh result and never mutates `raw`.

| Rule                       | Behaviour                                                                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Times are finite numbers   | `NaN`, `Infinity` and non-numbers are rejected.                                                                                                                                                                                                                                 |
| Times are inside the audio | A time below 0 or above `durationSeconds` is rejected, never clipped, so a unit or sample-rate mix-up shows.                                                                                                                                                                    |
| Sorted, no duplicates      | Times are sorted ascending and exact duplicates are dropped. This is the only repair the gate makes.                                                                                                                                                                            |
| `downbeats` are beats      | Every downbeat must equal a time in `beats` (after sorting); a stray one is rejected.                                                                                                                                                                                           |
| `bpm` is usable            | Finite and above 0.                                                                                                                                                                                                                                                             |
| `tempoCandidates`          | Each `bpm` finite and above 0, each `weight` from 0 to 1, weights not increasing (most likely first).                                                                                                                                                                           |
| Loudness levels            | `integratedLUFS`, `truePeakDbTP` and `samplePeakDbFS` are `null` (or missing, which reads as `null`) or a finite number.                                                                                                                                                        |
| Key names                  | `tonic` is one of the 12 sharp names (`"A#"`, never `"Bb"`) and `mode` is `"major"` or `"minor"`; anything else is rejected.                                                                                                                                                    |
| Key `confidence`           | A number from 0 to 1.                                                                                                                                                                                                                                                           |
| Key `scores`               | Each entry a valid `tonic`, `mode` and finite `score`; no key twice; scores not increasing (best first); the first entry is the `tonic` and `mode` above.                                                                                                                       |
| Tags                       | Each tag has a non-empty `label` and `id`, `id`s are unique and `score` is a number from 0 to 1; the list comes back sorted by score, high to low (ties keep the order given). `vocabulary` is a non-empty string.                                                              |
| Chords                     | `segments` are `{ start, end, label }` with `0 <= start < end <= duration` and a non-blank `label` (Harte syntax; kept as given, never flattened); they come back sorted by `start` and must not overlap (touching is fine, gaps are fine). `vocabulary` is a non-empty string. |
| Pitch                      | `hop` is above 0; `frames` are `{ time, hz, clarity }` with `time` inside the audio and strictly increasing, `hz` `null` or above 0 and `clarity` from 0 to 1; `medianHz` is `null` or above 0 and `voicedRatio` from 0 to 1.                                                   |
| Unknown fields             | Dropped from the result.                                                                                                                                                                                                                                                        |

```typescript
import { AnalysisResultError, normalizeAnalysis } from "@audiorective/analysis";

console.log(normalizeAnalysis("onsets", { times: [2, 0.5, 2] }, 10)); // { times: [0.5, 2] }
try {
  normalizeAnalysis("beats", { beats: [0, 1], bpm: 0 }, 10);
} catch (error) {
  if (error instanceof AnalysisResultError) console.log(error.kind, error.field); // "beats" "bpm"
}
```

`AnalysisResultError` carries `kind` and `field` (`times[3]`, `downbeats[0]`, `bpm`, `tempoCandidates[1].weight`, `scores[2].tonic`, or `result` when the whole value is not an object).

## The HTTP contract

`httpAnalyzer(kind, { url, headers?, fetch?, bitDepth? })` talks to any server that follows this spec. `fetch` replaces the global one (tests, custom transports); `bitDepth` is 16 (default), 24 or 32.

**Request.** `POST` to `url` (one URL per kind; the server decides routing). Header `Content-Type: audio/wav`, plus any `headers` you pass. The body is the whole audio as a WAV file, with the sample rate and channel count of the input. There is no query string and no multipart. The kind is not sent; it is implied by the URL.

**Response.** Status 200 with a JSON body:

```json
{ "version": 1, "kind": "beats", "result": { "beats": [0.5, 1.0, 1.5], "downbeats": [0.5], "bpm": 120 } }
```

- `version` must be the number `1`.
- `kind` must equal the kind the client asked for.
- `result` has the shape in `AnalysisResults` for that kind, in seconds of the uploaded audio. The client runs it through the gate, so a server may return unsorted or duplicated times, but not out-of-range ones.

**Errors.** Any non-2xx status is a failure; the body is ignored, so servers can put a human message in it. CORS applies as for any `fetch`: a browser app needs the server to allow its origin and the `Content-Type` and any custom headers.

**Versioning.** `version` changes only when the envelope or an existing kind's result shape changes incompatibly. A client rejects a version it does not know. New kinds and new optional result fields do not bump it.

A minimal server therefore reads the WAV body, runs its engine, and answers with the envelope. A kind that the server does not implement answers 404 or 501.

## Live analysis

`LiveAnalyzer` is the realtime tap: an `AudioProcessor` that owns an `AnalyserNode` as a **pass-through** (`source → analyser.input`, `analyser.output → destination`) and reads the spectrum or waveform of what is playing now. It is not an `Analyzer<K>`: that socket takes finished `PCMData` and resolves a result once, while `LiveAnalyzer` is polled every frame and has no result type.

```typescript fragment: signature listing, not runnable code
import { LiveAnalyzer, type LiveAnalyzerOptions } from "@audiorective/analysis/live";

class LiveAnalyzer extends AudioProcessor {
  readonly node: AnalyserNode;
  override get input(): AudioNode; // === output; the pass-through node
  get output(): AudioNode;
  get binCount(): number; // fftSize / 2 — length of a frequency buffer
  get fftSize(): number; // length of a waveform buffer

  createFrequencyBuffer(): Uint8Array<ArrayBuffer>; // sized to binCount
  createWaveformBuffer(): Uint8Array<ArrayBuffer>; // sized to fftSize
  readFrequencies(out: Uint8Array): void; // 0–255 per bin (getByteFrequencyData)
  readWaveform(out: Uint8Array): void; // 0–255, 128 = silence (getByteTimeDomainData)
  createFloatWaveformBuffer(): Float32Array<ArrayBuffer>; // sized to fftSize
  readFloatWaveform(out: Float32Array): void; // -1..1, 0 = silence (getFloatTimeDomainData), what a level meter reads
  createFloatFrequencyBuffer(): Float32Array<ArrayBuffer>; // sized to binCount
  readFrequenciesDb(out: Float32Array): void; // decibels per bin, unclamped, -Infinity when silent (getFloatFrequencyData)

  constructor(context: BaseAudioContext, options?: LiveAnalyzerOptions);
}

interface LiveAnalyzerOptions {
  fftSize?: number; // default 2048
  smoothingTimeConstant?: number; // default 0.8
  minDecibels?: number;
  maxDecibels?: number;
}
```

```typescript
const analyser = new LiveAnalyzer(ctx, { fftSize: 256 });
synth.output.connect(analyser.input);
analyser.output.connect(ctx.destination);

const bins = analyser.createFrequencyBuffer();
// each render frame (ticker / requestAnimationFrame / useFrame):
analyser.readFrequencies(bins); // bins[i] = 0–255
```

`LivePitch` (a tuner reading) and `LiveLoudness` are the other taps; see [Live pitch](#live-pitch) and [Live loudness](#live-loudness).

**Live analyzer data is not reactive** — it changes every audio frame with no signal to subscribe to. Poll it from your render loop, **not** from an `effect()` or `useValue()`. See [pixijs.md](./pixijs.md) for the `effect`-vs-render-loop decision in a full app.

## Spectrum

`fft(frame)` and `measureSpectrogram(audio, options?)` are plain functions: pure TypeScript, synchronous, no DOM, no dependency, so they run in a Worker or in Node. The Beat This! front end runs the same transform, window and mel filters (its parity test against torchaudio holds at 8.6e-6).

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

**`fft(frame)`** takes any array-like of numbers and returns `{ real, imag, magnitude }`, each a `Float32Array` of `size / 2 + 1` values for bins 0 (DC) to `size / 2` (Nyquist). A real input mirrors its own upper half, so that half is not returned. The transform is `X[k] = sum x[n] e^(-2 pi i k n / size)` with no scaling, so a sine of amplitude `A` exactly on bin `k` reads `A * size / 2` in `magnitude[k]`, and Parseval holds as `sum x^2 = (|X0|^2 + 2 sum |Xk|^2 + |X(size/2)|^2) / size`. It is computed in 64-bit floats; the plan for each size is cached.

**`createStft(size, hop, window)`** is the transform behind `measureSpectrogram`, for your own front end. Frames are centred: frame `t` covers samples `t * hop - size / 2` to `t * hop + size / 2` (the signal is reflected at both ends) and is stamped with its centre, `stft.frameTime(t, sampleRate)` = `t * hop / sampleRate`; its start is that minus `size / 2 / sampleRate`. `stft.frameCount(samples)` gives `1 + floor(samples / hop)`, and `stft.magnitudes(signal, frame, out)` writes one frame's magnitudes into `out`. `melFilterbank({ sampleRate, fftSize, bands, fMin?, fMax? })` builds the Slaney mel filters; `apply(magnitude)` turns one spectrum into `bands` values.

**`windowFunction(kind, length, periodic = true)`** gives `"hann"`, `"hamming"`, `"blackman"` or `"rectangular"` as a `Float64Array`. The periodic form (default) is the one for spectral analysis; `periodic: false` is the symmetric form for filter design.

**`measureSpectrogram(audio, options)`** averages the channels to mono and returns a `Spectrogram`:

| Field         | Meaning                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `frames`      | `1 + floor(samples / hop)`, 0 for empty audio. Frames are centred: frame `t` is centred on sample `t * hop`, reflected at both ends. |
| `bins`        | Values per frame: `fftSize / 2 + 1` for `"linear"` and `"log"`, `melBands` for `"mel"`.                                              |
| `data`        | `Float32Array` of `frames * bins`, row-major: frame `t`, bin `b` is `data[t * bins + b]`.                                            |
| `times`       | The centre of every frame in seconds, `t * hop / sampleRate`.                                                                        |
| `frequencies` | The frequency of every bin in hertz: `b * sampleRate / fftSize`, or the centre of the mel triangle.                                  |

| Option     | Default     | Meaning                                                                                                                                  |
| ---------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `fftSize`  | 2048        | Power of two from 2 to 65536.                                                                                                            |
| `hop`      | `fftSize/4` | Samples between frame centres.                                                                                                           |
| `window`   | `"hann"`    | The window of each frame.                                                                                                                |
| `scale`    | `"linear"`  | `"linear"`: one row per FFT bin, values are **amplitudes**. `"log"`: the same bins in **decibels**. `"mel"`: mel bands, in **decibels**. |
| `melBands` | 128         | Mel rows for `scale: "mel"`.                                                                                                             |
| `minHz`    | 0           | Lowest mel edge.                                                                                                                         |
| `maxHz`    | Nyquist     | Highest mel edge, at most the Nyquist frequency.                                                                                         |

Amplitudes are scaled so a sine of amplitude `A` on a bin centre reads `A` (the window's coherent gain is divided out), so `"log"` values are decibels relative to a full-scale sine and a 0.5 sine reads -6.02 dB. Between bins the peak reads up to 1.4 dB lower (Hann scalloping). Decibels are floored at -120. The mel rows are unit-height triangles on the Slaney mel scale (the scale of librosa and torchaudio, `norm = None`), with corners evenly spaced in mel from `minHz` to `maxHz`; with a small `fftSize` and many bands the lowest triangles can fall between two FFT bins and read the floor, so raise `fftSize` or lower `melBands`. The first and last frames reach past the ends of the audio and see its reflection, so they are the least reliable.

The cost is linear in the length (a minute of mono at 48 kHz with `fftSize` 2048 and `hop` 512 is about 5600 frames). It runs in one synchronous call; for a long file run it in a Worker.

## Loudness

`measureLoudness(audio)` measures a piece of audio as ITU-R BS.1770-4 defines it and returns `{ integratedLUFS, truePeakDbTP, samplePeakDbFS }`. `loudnessAnalyzer` is the same measurement as an `Analyzer<"loudness">`, so loudness is requested like any kind and a server can answer it through `httpAnalyzer("loudness", ...)`. Both are pure TypeScript with no dependency and no DOM, synchronous in the core and cheap (a minute of stereo at 48 kHz takes well under a second).

```typescript
import { loudnessAnalyzer, measureLoudness } from "@audiorective/analysis/loudness";

declare const mix: import("@audiorective/core").PCMData;

const { integratedLUFS, truePeakDbTP, samplePeakDbFS } = measureLoudness(mix);
const same = await loudnessAnalyzer(mix); // the measurement through the gate
console.log(integratedLUFS, truePeakDbTP, samplePeakDbFS, same.integratedLUFS);
```

| Field            | Meaning                                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `integratedLUFS` | Gated integrated loudness: K-weighting, 400 ms blocks every 100 ms, the absolute gate at -70 LUFS and the relative gate 10 LU below. `null` for silence and for audio shorter than 400 ms.                         |
| `truePeakDbTP`   | The highest level of the signal between the samples, from 4 times oversampling with the interpolation filter of BS.1770-4 Annex 2, at every sample rate. Never below `samplePeakDbFS`. `null` for digital silence. |
| `samplePeakDbFS` | The highest absolute sample over all channels. `null` for digital silence.                                                                                                                                         |

Every channel counts with weight 1, which is right for mono and stereo; the extra weight of surround channels is not applied. A true peak above 0 dBTP means the signal clips between samples even when no sample does. The oversampling filter of the standard is deliberately cheap: its response is within about 0.2 dB, so the true peak can read up to about 0.2 dB off an ideal interpolator (on one real stereo mix it read 0.16 dB above, and on another 0.24 dB below, what `ffmpeg -af ebur128=peak=true` printed; integrated loudness agreed within 0.03 LU). The offline renders of `@audiorective/daw` (`renderMixRange`, `renderStems`) return this measurement for their audio.

### Loudness in a Worker (a recipe)

`measureLoudness` is one synchronous call: a minute of stereo takes well under a second, but an hour-long file blocks the thread that runs it. `PCMData` is plain `Float32Array`s, so move the work to a Worker and transfer the channels instead of copying them:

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

`LiveLoudness` is the realtime form of `measureLoudness`: an `AudioProcessor` that runs the BS.1770-4 meter in an AudioWorklet and reports momentary, short-term and integrated loudness and the true peak. Like `LiveAnalyzer` it is a pass-through tap (`source → meter.input`, `meter.output → destination`); the output may also stay unconnected, the meter keeps running.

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

`cells.levels` is a tracked `ReadonlyCell<LiveLoudnessLevels>`; each value is `number | null`:

| Field            | Meaning                                                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `momentaryLUFS`  | The last 400 ms, ungated. `null` until 400 ms of audio have passed since the start or `reset()`, and for silence.                                                    |
| `shortTermLUFS`  | The last 3 s, ungated. `null` until 3 s have passed since the start or `reset()`, and for silence.                                                                   |
| `integratedLUFS` | Gated integrated loudness since the start or the last `reset()`: the same two gates as `measureLoudness`. `null` until a block above -70 LUFS.                       |
| `truePeakDbTP`   | The highest true peak since the start or the last `reset()`: 4 times oversampling with the filter and coefficients of `measureLoudness`. `null` for digital silence. |

**How it differs from `measureLoudness`.** The numbers are the same: both run the same K-weighting coefficients, 400 ms blocks every 100 ms, gates and true-peak filter, and on a 997 Hz tone at -20 dBFS the live integrated, momentary and short-term values and the true peak equal the offline ones to 0.001 LU (tested on an `OfflineAudioContext` and a realtime one). The difference is time. `measureLoudness` reads a finished buffer in one call and gives one answer; `LiveLoudness` runs for as long as audio flows, keeps momentary and short-term over a sliding window, and holds the integrated value and true peak since a `reset()` you choose. The integrated gate is applied from a histogram of block powers in 0.05 LU steps, so memory stays constant however long it runs and the relative gate is quantized to 0.05 LU,.

The meter counts both channels of a stereo input with weight 1; the node has two channels, so a mono source is upmixed to both and reads 3 LU above its mono measurement (as it would on a speaker pair). The cost is about 0.7% of one CPU core per meter (measured on an `OfflineAudioContext` render in headless Chromium), so meter the master or a few buses, not every track. Read the values from the cell (an `effect`, `subscribe` or `useValue`); they change about every 100 ms, so they need no render-loop polling. `dispose()` ends the worklet.

## Onsets

`ddcOnsetsAnalyzer` is a ready `DescribedAnalyzer<"onsets", DdcOnsetsNative>` from `@audiorective/analysis/onsets`, and the default of the category (`createAnalyzer("onsets/ddc", { ort })`). It runs the onset network of [Dance Dance Convolution](https://github.com/chrisdonahue/ddc_onset) (Donahue, Lipton and McAuley, ICML 2017; MIT) in your `onnxruntime-web` and returns where sounds start: drum hits, plucks, note attacks. Use the times as **suggestions** for slicing or for markers on a waveform; they are not beats (that is [`/beats`](#beat-this)), not notes and not a tempo. The model, its front end and the peak picking are OpenMIRLab's [`ddc-onset-infer`](https://github.com/openmirlab/ddc-onset-infer) JavaScript entry, vendored unmodified under `packages/analysis/src/vendor/openmirlab/ddc-onset` (commit in its `PROVENANCE.md`). The model is the CHALLENGE-difficulty network, whose peak picker is tuned for music.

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

`ddcOnsetsAnalyzer({ ort, threshold?, fetch?, executionProviders?, modelUrl?, modelSha256? })` (the `ModelOptions` plus `threshold`) follows the lifecycle of the other model analyzers: the first call downloads the model (1 296 035 bytes) and the front-end table (290 398 bytes, the filter banks of the log-mel input), checks both SHA-256, creates the session, and later calls reuse it; calls and `dispose()` run one after another; a failed download rejects with `AnalysisRequestError` and the next call retries; no session is created from unverified bytes. Each call mixes the channels to mono and resamples to 44 100 Hz with core `resamplePCM`, computes three log-mel spectrograms (1024, 2048 and 4096-sample windows, 10 ms hop), runs the network once over the whole signal and picks the peaks of the salience curve.

- **`threshold`.** From 0 to 1, default 0.20 (the upstream music setting): a peak counts when its salience reaches it. Lower finds fainter hits and more false ones; higher keeps the clear ones. It is fixed when you create the analyzer and applies to every call; an out-of-range value throws `RangeError` then. The salience itself is a score, not a calibrated probability.
- **Past the end.** The network pads its input, so its last frames lie past the end of the audio (`ceil((samples + 512) / 441)` frames of 10 ms for 44 100 Hz samples). `{ times }` drops an onset past the duration, as `pastEnd: "clip"` does for every analyzer; `native()` keeps everything. An onset exactly at the end is kept. Audio with no samples gives `{ times: [] }`.
- **`native()`.** `{ salience, onsetFrames, onsets, fps: 100, threshold }`: `salience` is a `NativeArray` (`frames` values, `classes` 1; the value of frame `t` is at 10 ms times `t`), `onsetFrames` the picked frame indices and `onsets` the same in seconds, untouched.
- **Progress and abort.** `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads; 0 at the start and 1 at the end), then `"frontend"` and `"inference"`, each from 0 to 1. Aborting rejects with the signal's reason; it takes effect while downloading, between front-end blocks and between the stages, but not inside the network run or the (synchronous) peak picking. Run it in a Worker to keep a page responsive: the entry uses no DOM API, and the SHA-256 check needs Web Crypto (HTTPS or localhost).
- **Your own file.** Pass `modelUrl` **and** `modelSha256` (lowercase hex); `modelUrl` alone throws a `TypeError` when the analyzer is created. The model must take `features` of shape `[frames, 80, 3]` and return `salience` of shape `[frames]` (what `openmirlab/ddc-onset-onnx` does). The front-end table is always the pinned one.
- **Cost and quality.** On one wasm thread in headless Chromium a 277 s stereo track (48 kHz) took 11.4 s and a 306 s one 13.7 s, about 4 % of the track's length, most of it the front end and the network. On "Disco High" (277 s) it found 1 498 onsets (5.4 a second); on a sparse piece, "Friends Forever" (306 s), 1 338 (4.4 a second) with long gaps in quiet passages. On a rendered 120 s drum loop (kick, snare, quiet hats) every kick and snare was found within 50 ms and nothing outside the hits was reported, but only 16 % of the quiet hats between them were: the network is trained on music with steps, so it favours the clear hits. These are observations, not a benchmark against annotated onsets.

| File            | Bytes     | sha256                                                             | Pinned URL                                                                                                        |
| --------------- | --------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `ddc.onnx`      | 1,296,035 | `083c62ab98d0baded129c26da13fbee21574190e17e53ebcb69c33ff2c7d6d2e` | `https://huggingface.co/openmirlab/ddc-onset-onnx/resolve/f30b26179313a7507fced84afd1767c138993314/ddc.onnx`      |
| `frontend.json` | 290,398   | `1d70a8e97c9528703aeb536aa280277243bd4f7a21f918ab503a07446d204717` | `https://huggingface.co/openmirlab/ddc-onset-onnx/resolve/f30b26179313a7507fced84afd1767c138993314/frontend.json` |

**Licence.** The model weights and the vendored code are MIT (`THIRD_PARTY_NOTICES.md` in the vendored folder names the DDC reference code, Donahue's MIT-licensed PyTorch port, and the FFT audiorective contributed). `catalog("onsets")` lists it with `commercialUse: true`.

**An opt-in alternative.** `madmomOnsetsAnalyzer` (`onsets/madmom`) runs madmom's CNN onset detector for comparison: 44 100 Hz, at least 6 s of audio, non-commercial weights. See [madmom](#madmom-opt-in-non-commercial).

## Beat This!

`beatThisAnalyzer` is a ready `DescribedAnalyzer<"beats", BeatThisNative>` from the separate entry `@audiorective/analysis/beats`. It runs [Beat This!](https://github.com/CPJKU/beat_this) (Foscarin, Schlüter and Widmer, ISMIR 2024), a transformer that tracks beats and downbeats, in your `onnxruntime-web`. The root entry stays free of ONNX: `onnxruntime-web` is an optional peer dependency that you import and pass in (the verified version is 1.23.2), so an app that never calls it never loads it. No model ships in the package: by default the first call downloads the pinned model from Hugging Face and checks its SHA-256, or you host a file and give its URL and checksum. The model code (front end, chunking, peak picking, DBN) is OpenMIRLab's [`beat-this-infer`](https://github.com/openmirlab/beat-this-infer) JavaScript entry, vendored unmodified under `packages/analysis/src/vendor/openmirlab/beat-this` (commit in its `PROVENANCE.md`).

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

`beatThisAnalyzer({ ort, model?, modelUrl?, modelSha256?, postprocessing?, fetch?, executionProviders? })` (the `ModelOptions` plus `model` and `postprocessing`) returns a `DescribedAnalyzer` (see [Pick an analyzer](#pick-an-analyzer)): the analyzer itself, plus `info`, `native()` (the logits as `{ data, frames, classes }` and the raw beat times), `analyzeWithNative()` and `dispose()`. The first call downloads the model, checks its SHA-256 and creates the session; later calls reuse it. Calls and `dispose()` run one after another, so a `dispose()` waits for the calls before it. Each call mixes the channels to mono, resamples to 22 050 Hz with core `resamplePCM`, computes the log-mel spectrogram, runs the network over 30 s chunks that overlap as in the reference implementation, and turns the beat and downbeat logits into times: by default it picks peaks (local maxima of a logit above 0, the maximum within 60 ms, with downbeats snapped to the nearest beat), or with `postprocessing: "dbn"` it decodes them with a bar-and-tempo model (see [Peaks or DBN](#peaks-or-dbn)). The result passes the gate. A longer piece costs more chunks, not more memory per chunk.

- **Progress and abort.** `onProgress(fraction, stage)` of a call (`analyze(audio, { signal, onProgress })`) reports each stage (`"model"`, `"spectrogram"`, `"inference"`) with a fraction from 0 to 1. It belongs to that call alone, so a queue of calls can each drive their own progress bar. Calls run one after another, and the call that downloads the model gets the `model` stage. The model stage reports its start and its end (0 and 1), not the bytes. Aborting rejects with the signal's reason; the network run itself cannot be interrupted, so an abort takes effect between chunks (a few seconds at most) and while downloading. The DBN is synchronous, so an abort that arrives while it runs takes effect when it ends (under half a second for a 5-minute track).
- **Peaks or DBN.** `postprocessing: "peaks"` (the default) takes local maxima of the logits and is instant. `postprocessing: "dbn"` runs the same model and then decodes the logits with madmom's dynamic Bayesian network, the option Beat This! itself offers: a hidden Markov model over the position in a bar of 3 or 4 beats and the tempo (55 to 215 BPM), decoded with Viterbi. Set it when you create the analyzer, `beatThisAnalyzer({ ..., postprocessing: "dbn" })`; it applies to every call. To compare both, make one analyzer per mode (each loads its own session; `dispose()` the one you no longer need). The result is the same `beats` kind through the same gate. See [Peaks or DBN](#peaks-or-dbn) for when to choose it.
- **Worker.** The entry uses no DOM API: the spectrogram, the chunking and the post-processing are plain JavaScript, and the resampler is core's. The SHA-256 check needs Web Crypto, so serve the page over HTTPS or localhost. Create the analyzer inside a Worker, post the `PCMData` channels in (transfer them), post `onProgress` events out, and call `controller.abort()` through a message. `onnxruntime-web` itself must be importable in the worker; its wasm files load from `ort.env.wasm.wasmPaths`, which you set before the first call. Set `ort.env.wasm.numThreads` as you like; with several threads the page needs cross-origin isolation.
- **Which model, and your own file.** `model` is `"small0"` (the default) or `"final0"`; each downloads from a pinned Hugging Face revision and must match the SHA-256 pinned in the entry, so a changed or truncated file never reaches `onnxruntime-web` (Hugging Face `resolve` URLs send CORS headers; cache the file or serve it yourself if you need it offline). To serve a file yourself, pass `modelUrl` **and** `modelSha256` (lowercase hex): `beatThisAnalyzer({ modelUrl, ... })` without `modelSha256` throws a `TypeError` when it is created. A checksum that does not match, a server answering an error status and a network failure all reject with `AnalysisRequestError`, and no session is created from unverified bytes. The model must take `spect` of shape `[batch, frames, 128]` with a free frame count and return `beat` and `downbeat` logits, which is what the published OpenMIRLab files do. A model with a fixed frame count only handles pieces of at least 30 s.
- **What a beat time marks.** A beat time is the network's estimate of where a listener taps, on a 20 ms frame grid, not the first sample of a sound's attack. Against the Ballroom beat annotations (`small0`, 24 excerpts, 1 513 beats matched within 70 ms) the offset, predicted minus annotated, has a median of +3 ms and a mean of +4 ms (standard deviation 14 ms); the pipeline adds no delay of its own. An onset detector marks the start of the attack and reads earlier than a beat on a sound with a slow attack, so a gap of some milliseconds between the two is expected. A fitted grid (a constant-tempo line through many beats) removes the 20 ms quantisation.

### Peaks or DBN

Peak picking trusts each frame on its own, so it can add a beat at an echo, drop one in a quiet bar, and mark far more downbeats than bars: on ten GiantSteps previews it returned 64 to 186 downbeats per 2 minutes where the DBN returned 52 to 71 (about one beat in four, as the music is). The DBN scores a whole path through bar position and tempo, so a missing beat is filled in on the tempo grid, a stray one is dropped, downbeats keep a steady bar length (3 or 4 beats, chosen per piece), and a drifting tempo is followed. Choose `"dbn"` when you need downbeats or bars (a bar counter, loops that must start on bar 1, phrase-aligned effects) or when the tempo drifts (live bands, a ramp, a rubato intro). Keep `"peaks"` when you want to see everything the model heard, when the music has no steady meter, or when 0.4 s is too much.

- **Cost.** The Viterbi step is synchronous (it cannot be interrupted) and runs on the thread of the analyzer after the network. It took 0.35 to 0.5 s for a 5-minute track (15 300 frames) in headless Chromium, about 70 ms per minute of audio, and about 5 MB of back-pointers while it runs. The network run itself takes many times longer (tens of seconds for such a track on one wasm thread), so the DBN is a small fraction of the total. Run the analyzer in a Worker as above and it costs nothing visible.
- **What differs from peaks.** It has no threshold on the logits beyond trimming the silent head and tail, always returns beats on the tempo grid of one bar length, and its tempo prior covers 55 to 215 BPM, so a piece slower or faster than that is read in another octave. Like any tracker with a tempo prior it can also read a sparse 100 BPM pulse as 200 BPM (madmom does the same on the same input). Downbeats are always one of the beats.
- **Same result type.** Beats are on the 20 ms frame grid in both modes, `bpm` and `tempoCandidates` are read from the gaps as before, and [`fitBeatGrid`](#beat-grid) still applies on top when you want a constant-tempo DJ grid: the DBN steadies the beats, it does not make them a line. On the ten GiantSteps previews the fitted rms residual stayed within about 3 ms of the peaks' result (better on some tracks, worse on others) and `confidence` rose on the tracks the peaks tracked worst (0.35 to 0.49 and 0.20 to 0.38 with `small0`), so run the fit on either.
- **Faithful port.** The code is OpenMIRLab's JavaScript port of madmom's `DBNDownBeatTrackingProcessor` with the parameters Beat This! uses (`beats_per_bar=[3, 4]`, `min_bpm=55`, `max_bpm=215`, `transition_lambda=100`, 50 fps), vendored with madmom's BSD licence in `packages/analysis/src/vendor/openmirlab/beat-this/THIRD_PARTY_NOTICES.md`. OpenMIRLab checks it against madmom's goldens and its own comparisons; none of madmom's models are used.

### Host the ONNX Runtime files

Import `onnxruntime-web/wasm`, not `onnxruntime-web`. The default entry is the WebGPU/JSEP build and asks for `ort-wasm-simd-threaded.jsep.mjs` next to the page, a file an app does not host; the `/wasm` entry is the plain CPU build, which needs two files from `node_modules/onnxruntime-web/dist/`: `ort-wasm-simd-threaded.wasm` and `ort-wasm-simd-threaded.mjs`. Point `ort.env.wasm.wasmPaths` at them (as URLs) before the first call. These file names are the same in `onnxruntime-web` 1.22 and 1.23.2, the version the model entries are verified with; copy both files from the version you install, since the loader and the wasm must match.

In a Vite app, import both files as URLs so they are served in dev and emitted as hashed assets in a build. The package's `exports` do not expose `dist`, so a small plugin resolves them next to the entry that node finds (this is `apps/daw-studio/vite-ort.mjs`, shared by its config and its beat worker):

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

A single thread needs no special headers. `numThreads` above 1 uses `SharedArrayBuffer`, which the browser only allows on a cross-origin isolated page: serve the page (and the worker script) with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`). Everything the page loads then has to allow it: the model file and the `.wasm` need `Cross-Origin-Resource-Policy: cross-origin` or CORS if they come from another origin. Without isolation ORT falls back to one thread.

### Which model

| Model    | File size | Measured on 30 s of audio | Pick it when                                                                                                                 |
| -------- | --------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `small0` | 10.6 MB   | about 5 s                 | The default: it fits a page load and loses little. On rendered songs and Ballroom it scored beat F 0.97 and downbeat F 0.96. |
| `final0` | 83.2 MB   | about 8 s                 | You want the best accuracy and can pay the download once (cache it). Beat F 0.98, downbeat F 0.97 on the same sets.          |

Timings are one 20-core Linux machine, headless Chromium, `onnxruntime-web` 1.22 (before the move to the OpenMIRLab entries and 1.23.2) on the WASM backend with one thread, including the first model fetch from localhost; a 3 minute song takes about 25 s with `small0`. The models are exported with fp32 weights.

**Get the models.** OpenMIRLab publishes both files on Hugging Face ([`openmirlab/beat-this-onnx`](https://huggingface.co/openmirlab/beat-this-onnx)), each compared with the unpatched PyTorch model before release (logits within 1e-3, identical beat times). `model: "small0"` and `model: "final0"` use these pinned revisions and checksums; with `modelUrl` you pass the checksum yourself:

| File                    | Bytes      | sha256                                                             | Pinned URL                                                                                                                |
| ----------------------- | ---------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `beat_this_small0.onnx` | 10,557,237 | `74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d` | `https://huggingface.co/openmirlab/beat-this-onnx/resolve/1677583e5382330c61ea206c5b84a1460f5cbe0a/beat_this_small0.onnx` |
| `beat_this_final0.onnx` | 83,164,295 | `44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d` | `https://huggingface.co/openmirlab/beat-this-onnx/resolve/1677583e5382330c61ea206c5b84a1460f5cbe0a/beat_this_final0.onnx` |

A page can also copy a file next to the app and pass it as `modelUrl` with its `modelSha256`. A new export gets a new revision, never a replaced file. How the files are made and verified is documented in the [`openmirlab/beat-this-infer`](https://github.com/openmirlab/beat-this-infer) repository and on the model card.

### Licence

The Beat This! code and its published weights are both MIT-licensed. The upstream README, section "License", says: "The code and the published model weights are released under the MIT license (LICENSE). Note that some of the training files are fully copyrighted or under limited Creative Commons licenses, and it is up to the user to assess whether this may impact their use case." Keep the copyright line (Institute of Computational Perception, JKU Linz) with a model you redistribute, and read the training-data note before shipping the model in a product. The converted ONNX files carry the same terms. This package contains no weights.

### Tempo and the half-time caveat

Beat This! outputs beats, not a tempo. `bpm` and `tempoCandidates` are derived from the gaps between neighbouring beats: the gaps are grouped, the largest group gives the main tempo (averaged over 8-beat spans so the 20 ms grid of the beat times washes out), and its weight is its share of all gaps. Up to two further groups holding 10% of the gaps or more are listed with their own shares, which is how a tempo change or a mix of levels shows. The x2 and x1/2 readings of every group are added at half that group's weight, unless a found group already sits within 7%; readings outside 30-300 BPM are left out. `bpm` is the first candidate. Downbeats are not used: the bar length does not say which octave a listener counts.

The caveat is real: the network tracks the pulse it finds most natural, and music that can be felt at half or double speed (a slow hip-hop beat with a snare on the third beat only, a fast drum and bass loop) can come out at either. The beats are then right for one reading and twice or half as dense as the other. The gate cannot tell. An app that needs the tempo should show the candidates and let the user pick one, and should halve or double the beat list itself (every second beat, or beats plus midpoints) when the user does. The tempo of music with a tempo change is the dominant one; read the beats for the rest.

**An opt-in alternative.** `madmomBeatsAnalyzer` (`beats/madmom`) runs madmom's eight-network downbeat tracker with its own 100 fps DBN for comparison: at least 6 s of audio, non-commercial weights. Its tempo candidates come from the same derivation as above. See [madmom](#madmom-opt-in-non-commercial).

## Key

The key of a piece is one result per track: a `tonic`, a `mode` (`"major"` or `"minor"`), a `confidence` from 0 to 1 and, optionally, the candidate keys in `scores`. It travels on the same socket as beats, so `httpAnalyzer("key", { url })`, `staticAnalyzer("key", result)` and `normalizeAnalysis("key", raw, duration)` work as they do for `beats`. Two analyzers ship; pick by whether you can download a model.

| Analyzer                    | Entry                        | Needs                             | GiantSteps Key (604 tracks) correct / MIREX score | Time for a 2 minute track            |
| --------------------------- | ---------------------------- | --------------------------------- | ------------------------------------------------- | ------------------------------------ |
| `skeyAnalyzer` (S-KEY)      | `@audiorective/analysis/key` | `onnxruntime-web`, a 328 KB model | 64.4 % / 0.721                                    | about 0.9 s (Node, WASM, one thread) |
| `dspKeyAnalyzer` (built-in) | `@audiorective/analysis/key` | nothing                           | 59.9 % / 0.684                                    | about 0.4 s (Node, one thread)       |

**Pick S-KEY** when the app can fetch a 328 KB file and load `onnxruntime-web`: on the same 604 tracks it names the right key on 65 tracks that the built-in analyzer misses and loses 38 that it gets (McNemar chi-square 6.6), and its `confidence` is a usable probability. **Pick `dspKeyAnalyzer()`** when there must be no download and no dependency, or the work runs where ONNX does not: it is plain TypeScript and runs in a Worker. S-KEY is the recommended default. The built-in's figure flatters it: its front end and its key profile were chosen while looking at these same 604 tracks (and the profile itself comes from Beatport tracks), while S-KEY was not tuned on them, so on other music expect the gap to be at least this wide. Neither is a perfect tagger. GiantSteps is electronic dance music with one annotated key per two-minute preview; roughly one track in six gets a key that is not even a fifth, relative or parallel of the annotation.

### The key result

```typescript fragment: signature listing, not runnable code
interface KeyResult {
  readonly tonic: "C" | "C#" | "D" | "D#" | "E" | "F" | "F#" | "G" | "G#" | "A" | "A#" | "B"; // sharps only: B flat is "A#"
  readonly mode: "major" | "minor";
  readonly confidence: number; // 0 to 1
  readonly scores?: readonly { tonic; mode; score }[]; // best first; the first entry is tonic and mode
}
```

`confidence` is not a probability you can compare across analyzers. `0` means no key was found (silence); the key is then `C` major. Only the order of `scores` is portable between analyzers; the number is a probability for S-KEY and a correlation for `dspKeyAnalyzer`. One key covers the whole track: a track that modulates reads as its main key, so a DJ app that needs the key of a section should analyze that section's audio.

### The built-in analyzer

`dspKeyAnalyzer()` returns a `DescribedAnalyzer<"key", DspKeyNative>` (id `"key/dsp"`) with no model and no dependency. `native()` is `{ profile, ranked }`: the 12 pitch-class energies from C to B (`null` for digital silence) and the correlation with all 24 keys, best first; `dispose()` resolves at once.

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

It mixes the channels to mono, cuts 0.19 s frames (half overlapping), takes the strongest 30 spectral peaks of each between 25 Hz and 3.5 kHz that persist into the neighbouring frames (which drops drum hits), spreads each peak onto a 36-bin pitch-class profile with its first four harmonics, sums the profiles over the track, corrects a tuning offset of up to a third of a semitone once for the whole track, and correlates the 12 pitch-class energies with the 24 rotations of the Beatport major and minor profiles of Faraldo et al. (2017). `confidence` is the correlation of the best key, mapped from 0.4 (0) to 0.9 (1); `scores` lists the five best keys by correlation. On the GiantSteps tracks the share of right keys is 32 % in the lowest fifth of confidence values and 74 % in the highest. A call yields to the event loop about every 25 ms, so `signal` takes effect while it runs and rejects with the signal's reason; `onProgress` reports the fraction done (no stage).

### S-KEY

`skeyAnalyzer` is a ready `DescribedAnalyzer<"key", SkeyNative>` from the separate entry `@audiorective/analysis/key`. It runs [S-KEY](https://github.com/deezer/skey) (Deezer, "S-KEY: Self-supervised Learning of Major and Minor Keys from Audio", ICASSP 2025), a small convolutional network over a variable-Q transform, in your `onnxruntime-web`. Everything about hosting the ONNX Runtime files is as for [Beat This!](#host-the-onnx-runtime-files).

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

`skeyAnalyzer({ ort, modelUrl?, modelSha256?, fetch?, executionProviders? })` takes exactly the `ModelOptions` and has `native()` (the 24 probabilities as `{ data, frames: 1, classes: 24 }`, in the S-KEY checkpoint order: 12 major keys from A, then 12 minor keys from B, sharp spellings), `analyzeWithNative()` and `dispose()` like every analyzer; the per-call `onProgress(fraction, stage)` stages are `"model"` and `"inference"`. The first call downloads the model, checks its SHA-256 and creates the session, later calls reuse it, and calls and `dispose()` run one after another. The network run is OpenMIRLab's [`skey-infer`](https://github.com/openmirlab/skey-infer) JavaScript entry, vendored unmodified under `packages/analysis/src/vendor/openmirlab/skey`. Each call mixes to mono, resamples to 22 050 Hz with core `resamplePCM` and runs the network once over the whole signal. `scores` holds all 24 keys by softmax probability and `confidence` is the probability of the best key: on GiantSteps the share of right keys was 37 % when it was below 0.42, 55 % from 0.42 to 0.65 and 79 % or better above 0.77. The network run cannot be interrupted, so an abort takes effect before it starts and after it ends; a 2 minute track takes about a second.

- **The model.** The file is 328,055 bytes (sha256 `3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88`). OpenMIRLab publishes it on Hugging Face ([`openmirlab/skey-onnx`](https://huggingface.co/openmirlab/skey-onnx)), checked against the unpatched PyTorch pipeline; the default is the pinned revision, `https://huggingface.co/openmirlab/skey-onnx/resolve/399b821bea196e8ec7b67e66604845a02cd209df/skey.onnx`, whose checksum above is checked before a session is created. To serve a copy yourself pass `modelUrl` **and** `modelSha256` (without the checksum `skeyAnalyzer` throws a `TypeError` when it is created). The same file is committed at [`packages/analysis/tests/fixtures/skey.onnx`](../packages/analysis/tests/fixtures/skey.onnx) with its licence, for the tests. The npm package contains no model. It takes `audio` of shape `[1, samples]` (mono, 22 050 Hz, any length) and returns `[1, 24]` probabilities (the order is documented in the `skey-infer` repository).
- **Licence.** The S-KEY code and weights are MIT, Copyright (c) 2019-present, Deezer SA (`packages/analysis/tests/fixtures/skey.LICENSE`). Keep that notice with a copy of the model you redistribute.
- **Memory and length.** The network sees the whole signal at once, so memory grows with the track: in Node with the WASM backend a 2 minute track peaked at about 0.4 GB, 10 minutes at 1.1 GB and 20 minutes at 2.2 GB (about 100 MB per minute) and took 1.1, 4.9 and 8.8 s. The WASM heap is limited to 4 GB, so analyze a mix longer than about 30 minutes in pieces and take the key of each.

**Opt-in alternative.** `madmomKeyAnalyzer` (`key/madmom`, CC BY-NC-SA 4.0, non-commercial, at least 6 s of audio) reads the key from madmom's CNN for comparison; it is not the default and was not measured on GiantSteps here. Its 24 labels are madmom's own order, not S-KEY's. See [madmom](#madmom-opt-in-non-commercial).

### How the numbers were measured

GiantSteps Key (Knees et al., ISMIR 2015): the 604 Beatport two-minute previews with the dataset's key annotations (every file checked against its md5), decoded to mono, scored with the MIREX weighting (correct 1, a perfect fifth 0.5, relative major or minor 0.3, parallel 0.2). Flat annotations are read as their sharp spelling.

| Analyzer or profile                            | Correct | Fifth | Relative | Parallel | Other | MIREX |
| ---------------------------------------------- | ------- | ----- | -------- | -------- | ----- | ----- |
| S-KEY                                          | 64.4 %  | 10.4  | 5.8      | 3.6      | 15.7  | 0.721 |
| `dspKeyAnalyzer`: Beatport profiles (shipped)  | 59.9 %  | 9.3   | 8.9      | 5.6      | 16.2  | 0.684 |
| `dspKeyAnalyzer` front end, Beatport gated     | 58.8 %  | 9.6   | 8.4      | 7.9      | 15.2  | 0.677 |
| `dspKeyAnalyzer` front end, EDM profile (EDMA) | 55.0 %  | 8.6   | 6.8      | 12.4     | 17.2  | 0.638 |
| `dspKeyAnalyzer` front end, Krumhansl-Kessler  | 49.3 %  | 7.6   | 7.0      | 16.4     | 19.7  | 0.585 |
| `dspKeyAnalyzer` front end, Temperley          | 41.4 %  | 8.1   | 14.9     | 10.3     | 25.3  | 0.520 |

The profile is the only difference between the five `dspKeyAnalyzer` rows. The dance-music profiles beat the concert-music ones because the annotations are mostly minor (about 85 %) with the tonic and fifth strong. The shipped front end and profile were chosen on these same 604 tracks, so the built-in figure is slightly optimistic; S-KEY was not tuned on them. Profiles that force every track into minor score higher here (Faraldo et al. report 64 % for that choice) and are wrong for any music that is not mostly minor, so they are not used.

### Harmonic mixing notation (a recipe)

Camelot (and Open Key) notation is a relabelling of the 24 keys, so it is a table in your app, not an API. A key is compatible with the same number, the number one up or down, and the same number in the other letter.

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

A tracker's beats are not a DJ grid. Beat This! reports beat times on a 20 ms frame grid, with runs of irregular beats in breakdowns, so a naive grid built from the first two beats drifted by seconds on 6 of 10 real tracks. `fitBeatGrid(beats, options?)` turns the beat list into a constant-tempo line you can sync, loop and quantize against. It is pure and synchronous like `measureLoudness` (a few milliseconds for a song), so call it right after the analyzer.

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

It finds the longest steady run of beats, fits `t0 + k * period` through it by least squares, then refits on every beat within a shrinking tolerance down to 35 ms; the beats that never come within 35 ms are the outliers (tempo drift, missed or extra beats). The result is `null`, never an exception and never `NaN`, when there is no grid: fewer than 8 usable beats (silence and a pure tone give none or one beat), fewer than 8 that survive the fit, or a tempo outside 30 to 300 BPM. Non-finite and negative times are ignored and the input need not be sorted.

| Field                                   | Meaning                                                                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bpm`, `period`                         | Tempo and seconds per beat, from the fitted slope (not the median gap, so the 20 ms frame grid washes out).                                                                                 |
| `t0`                                    | Beat 0 in seconds: the first grid line at or after time 0, so `0 <= t0 < period`.                                                                                                           |
| `barOffset`, `firstDownbeat`            | Which beat number (0 to `beatsPerBar - 1`) starts a bar, by vote of the `downbeats` option that sit within 50 ms of the line (0 without them), and its time.                                |
| `beatsPerBar`                           | The option, default 4. Downbeats are not used to find the metre.                                                                                                                            |
| `rmsResidual`, `maxResidual`            | Root-mean-square and largest distance in seconds between the line and the beats it was fitted on. On nine of the ten GiantSteps probe tracks the rms was 0.0076 to 0.0148 (7.6 to 14.8 ms). |
| `beatCount`, `outliers`, `outlierShare` | Input beats, beats off the line by 35 ms or more, and their ratio.                                                                                                                          |
| `confidence`, `octaveAmbiguous`         | Below.                                                                                                                                                                                      |

### Confidence

`confidence` is from 0 to 1: the smaller of `1 - 2 * outlierShare` and `1 - (rmsResidual * 1000 - 5) / 20` (the residual in milliseconds), clamped, and capped at 0.75 when `octaveAmbiguous`. So a 25% outlier share or a 15 ms rms residual gives 0.5, and a clean fit gives 1. **Below 0.5 is low**: the beats wander, so a sync or loop against the grid will audibly slip. `octaveAmbiguous` is true when the tempo is outside `comfortableBpm` (default 80 to 135 BPM), where the tracker often counts half or double: the line is fine but the app should show x2 and ÷2 readings (multiply or halve `bpm`; for ÷2 keep the beats on the downbeat parity, for x2 add the midpoints) and let the user pick. Octave ambiguity only caps the score at 0.75, so it never makes a good fit low by itself: show the x2 and ÷2 choice, but still trust the line.

Measured on the ten GiantSteps tracks with `small0`: nine fit within 15 ms rms and annotated tempo within 1 BPM; the tenth, 3787878, scores 0.20 (rms 17.8 ms) because the tracker's beats wander, and the tracker also reads it at 115.5 BPM against an annotated 130. Other tracks have a quarter or more of their beats off the line (confidence 0.35 to 0.57) but fit within 15 ms rms: the score is deliberately a trust level for locking two tracks together, not a quality mark for the tracker.

### When to offer `final0`

Offer the 83 MB model ([Which model](#which-model)) when the `small0` grid is low (`confidence < 0.5`) or the user reports a drifting sync: it is more accurate (beat F 0.98 against 0.97) and the analysis is a one-time cost per track, so re-run just that track with `final0`, fit again and keep the better `confidence`. Do not ship it as the default; the download costs more than the gain on a steady track.

### Cross-check the tempo (a recipe)

The grid can be steady and still wrong: the tracker may lock onto a pulse that is not the beat. A cheap, independent measurement catches that: look at the tempo near the grid's at which the audio's spectral flux (how fast the spectrum changes) repeats most strongly. If the grid's tempo is where the audio repeats, they agree; if the strongest repeat is a few percent away, the grid sits beside the real pulse. It is a few dozen lines, not API, so adapt it to your music. Treat a disagreement as a lower confidence, or as a prompt to run `final0`. It checks the tempo near the grid's, not the octave: a tracker that counts half or double is `octaveAmbiguous`'s job.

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

On the ten GiantSteps tracks the strongest repeat was within 0.2% of the grid's tempo on nine and 5.8% away on 3787878, the track whose grid reads 115.5 BPM against an annotated 130: that grid is not trusted whatever its fit. Run it in a Worker for a long track like any spectrogram.

## Tags

`efficientAtAnalyzer` is a ready `DescribedAnalyzer<"tags", EfficientAtNative>` from `@audiorective/analysis/tags`, and the default of the category (`createAnalyzer("tags/efficientat", { ort })`). It runs [EfficientAT](https://github.com/fschmid56/EfficientAT) (Schmid, Koutini and Widmer; the `mn04` size, trained on Google AudioSet) in your `onnxruntime-web` and says what the **whole clip sounds like**: a score for each of the 527 AudioSet labels (instruments, voices, genres, noises). There are no times (it does not say where the guitar plays) and no verdict: several labels are high at once, a score is an independent sigmoid, not a probability that sums to 1, and the top label of a list is not a claim that the track "is" that instrument. The model, its front end and the ranking are OpenMIRLab's [`efficientat-infer`](https://github.com/openmirlab/efficientat-infer) JavaScript entry, vendored unmodified under `packages/analysis/src/vendor/openmirlab/efficientat` (commit in its `PROVENANCE.md`).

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

**The result.** `TagsResult` is `{ tags, vocabulary }`. `tags` lists **every** label of the vocabulary as `{ label, id, score }`, sorted by `score` from high to low (ties keep the vocabulary's order); `id` is the label's stable identifier (for AudioSet its MID, such as `"/m/0342h"`), unique in the list; `score` is from 0 to 1. `vocabulary` names the label set (`"audioset-527"`): scores of two analyzers are only comparable when it is the same. Taking "the top few above a threshold" is the app's job, and the generic labels (`Music`, `Musical instrument`, noise and room descriptions) are on almost every track, so an app that shows tags skips them: `isGenericTag(tag)` from the root says whether a tag is one, and `GENERIC_TAG_LABELS` is the set of those AudioSet labels (both are plain data, importable without the `/tags` entry). Any analyzer of this kind, a server through `httpAnalyzer("tags", ...)` or your own through `defineAnalyzer("tags", ...)`, returns the same shape and passes the same gate.

`efficientAtAnalyzer({ ort, padToSeconds?, fetch?, executionProviders?, modelUrl?, modelSha256? })` (the `ModelOptions` plus `padToSeconds`) follows the lifecycle of the other model analyzers: the first call downloads the model (3 971 465 bytes) and three small tables (the front end, the label names and the MIDs), checks all four SHA-256, creates the session, and later calls reuse it; calls and `dispose()` run one after another; a failed download rejects with `AnalysisRequestError` and the next call retries; no session is created from unverified bytes. Each call mixes the channels to mono, resamples to 32 000 Hz with core `resamplePCM`, computes the log-mel features (a native port of the TorchAudio front end) and runs the network once over the **whole** clip: no windowing and no averaging over ten-second windows.

- **`padToSeconds`.** The network was trained on ten-second clips, and a short clip can rank labels differently from the same clip padded. The package never pads on its own; pass `padToSeconds: 10` to right-pad shorter audio with silence to that length (the padded clip is what is tagged). A value shorter than the audio rejects the call with `RangeError` (nothing is cut); a non-positive or non-finite one throws `RangeError` when the analyzer is created.
- **Short and empty audio.** The front end needs more than 513 samples at 32 000 Hz (16 ms) after padding. Audio with no samples, shorter than that without `padToSeconds`, or with a non-finite sample rejects with `RangeError` or `TypeError` before anything downloads.
- **`native()`.** `{ scores, labels, mids, embedding, audio, artifactSha256 }`, untouched: `scores` is a `NativeArray` (`frames` 1, `classes` 527) in the native AudioSet order, `labels` and `mids` the 527 names and identifiers in that order, `embedding` a `NativeArray` (`frames` 1, `classes` 384) of unnormalized pooled features (not aligned to text, not a CLAP embedding), `audio` the samples given, read (with padding) and `padToSeconds`, `artifactSha256` the hashes of the four files the result came from.
- **Progress and abort.** `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads the four files; 0 at the start and 1 at the end), then `"frontend"` and `"inference"`. Aborting rejects with the signal's reason; it takes effect while downloading and between the stages, not inside the front end or the network run. The entry uses no DOM API, so it runs in a Worker, and the SHA-256 check needs Web Crypto (HTTPS or localhost).
- **Your own file.** Pass `modelUrl` **and** `modelSha256` (lowercase hex); `modelUrl` alone throws a `TypeError` when the analyzer is created. The model must take `mel` of shape `[1, 128, frames]` and return `scores` (1 by 527) and `embedding` (1 by 384), as `openmirlab/efficientat-onnx` does. The three tables are always the pinned ones.
- **Cost and quality.** On one wasm thread in headless Chromium the whole clip took 1.2 s for 120 s of audio and 2.0 to 3.7 s for 195 to 306 s tracks (about 1 % of the track's length), plus the one-time download of 4.0 MB. On six Creative Commons dance tracks the top labels were `Music` (0.79 to 0.91) followed by genres (`Disco`, `House music`, `Electronic music`, `Dubstep`, `Afrobeat`, 0.14 to 0.37); instruments such as `Drum kit` appeared at about 0.1. Scores over a whole track are low for any one instrument, because the model was trained on ten-second clips. These are observations, not a benchmark.

| File                    | Bytes     | sha256                                                             | Pinned URL                                                                                                                  |
| ----------------------- | --------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `efficientat-mn04.onnx` | 3,971,465 | `9e0ae96a80492e8d0d1d80777cd2899490b5b463d4544f67be589533e8443e04` | `https://huggingface.co/openmirlab/efficientat-onnx/resolve/d6ba82db26b1edb479db7281f40ff839cf29d877/efficientat-mn04.onnx` |
| `frontend.json`         | 39,584    | `85a292543d0773a6b6602c902ea2b12619ceae3396a2af2dd11a3fb19237044a` | `https://huggingface.co/openmirlab/efficientat-onnx/resolve/d6ba82db26b1edb479db7281f40ff839cf29d877/frontend.json`         |
| `labels.json`           | 8,974     | `4b1d62bc36855a053d516caabf1d5c97904148778176f34bd6b1356de92f2399` | `https://huggingface.co/openmirlab/efficientat-onnx/resolve/d6ba82db26b1edb479db7281f40ff839cf29d877/labels.json`           |
| `mids.json`             | 7,900     | `a103aa5b915da2043010de5abcaff2f3c1b8403c785d029ff353c3ccd6fde524` | `https://huggingface.co/openmirlab/efficientat-onnx/resolve/d6ba82db26b1edb479db7281f40ff839cf29d877/mids.json`             |

**Licence.** The upstream repository is MIT; the checkpoint carries no separate licence file, and the author's written clarification (linked in the vendored `NOTICE`) is the documented basis for distributing and using it, including commercially. The vendored code is MIT with the TorchAudio-derived front-end maths noticed in `THIRD_PARTY_NOTICES.md`. The 527 label names come from the AudioSet ontology (CC BY-SA 4.0; credit it where you show them). `catalog("tags")` lists it with `commercialUse: true` and `downloadBytes` 4 027 923 (the model and the three tables).

## Chords

`lvChordiaAnalyzer` is a ready `DescribedAnalyzer<"chords", LvChordiaNative>` from `@audiorective/analysis/chords`, and the default of the category (`createAnalyzer("chords/lv-chordia", { ort })`). It runs [LV-Chordia](https://github.com/music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition) (Jiang, Chen, Li and Xia, ISMIR 2019; Music X Lab, MIT) in your `onnxruntime-web` and says **which chord sounds when**: stretches of the audio, each with a label from a vocabulary of 301 chords (major, minor, diminished, augmented, suspended, sevenths, ninths, elevenths, thirteenths, inversions and no chord). The labels are never reduced to major and minor, and the result has no confidence per chord: the model's six probability heads are not a chord confidence.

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

**The result.** `ChordsResult` is `{ segments, vocabulary }`. Each segment is `{ start, end, label }` in seconds of the source: ascending, not overlapping (touching is the usual case), inside the audio, with a non-blank `label` in [Harte syntax](https://ismir2005.ismir.net/proceedings/1080.pdf) (`root:quality(degrees)/bass`): `"C:maj"`, `"A:min7"`, `"G:sus4(b7)"`, `"D:maj/3"` (first inversion), `"N"` for no chord and `"X"` for a stretch the analyzer could not label. `vocabulary` names the label set (`"lv-301"`): compare it before comparing chords across analyzers. The gate keeps the labels as given, rejects overlapping or out-of-range stretches with the field named, and sorts by `start`. Any analyzer of this kind, a server through `httpAnalyzer("chords", ...)` or a precomputed result through `staticAnalyzer("chords", ...)`, goes through the same checks.

**`chordLabel(harte)`** is the display form, a pure function (no model; the data keeps Harte). The bass is spelled from the root's letter, `E#` and `B#` are written `F` and `C`, and a label it does not understand comes back unchanged so a vocabulary of your own still displays.

```typescript
import { chordLabel } from "@audiorective/analysis/chords";

const shown = ["C:maj", "A:min7", "B:hdim7", "G:sus4(b7)", "D:maj/3", "C:min/b7", "N", "X"].map(chordLabel);
console.log(shown.join(" ")); // C Am7 Bm7b5 G7sus4 D/F# Cm/Bb N.C. ?
```

| Harte                                                   | Display                                |
| ------------------------------------------------------- | -------------------------------------- |
| `C:maj`, `C:min`, `C:dim`, `C:aug`                      | `C`, `Cm`, `Cdim`, `Caug`              |
| `C:7`, `C:maj7`, `C:min7`, `C:dim7`, `C:hdim7`          | `C7`, `Cmaj7`, `Cm7`, `Cdim7`, `Cm7b5` |
| `C:9`, `C:maj9`, `C:min9`, `C:11`, `C:13`               | `C9`, `Cmaj9`, `Cm9`, `C11`, `C13`     |
| `C:sus2`, `C:sus4`, `C:sus4(b7)`                        | `Csus2`, `Csus4`, `C7sus4`             |
| `D:maj/3`, `D:min/b3`, `D:maj/5`, `D:min/b7`, `D:maj/2` | `D/F#`, `Dm/F`, `D/A`, `Dm/C`, `D/E`   |
| `N`, `X`                                                | `N.C.`, `?`                            |

`lvChordiaAnalyzer({ ort, soxr?, fetch?, executionProviders?, modelUrl?, modelSha256? })` (the `ModelOptions` plus `soxr`) follows the lifecycle of the other model analyzers: the first call downloads the model (9 595 856 bytes), the tuning index, the chord table and one tuning plan, loads the Soxr resampler, checks every SHA-256 and creates the session; later calls reuse them; calls and `dispose()` run one after another; a failed download rejects with `AnalysisRequestError` and the next call retries; no session is created from unverified bytes. Each call mixes the channels to mono, resamples to 22 050 Hz with core `resamplePCM`, estimates the tuning, computes the hybrid constant-Q features (resampling with Soxr), runs the five networks as one model and decodes the chords with an HMM, all in the vendored OpenMIRLab `createLVChordia` instance.

- **The end of the audio.** The networks pad their input, so the last stretch ends past the end of the audio (`native.analyzedDurationSeconds`, a multiple of 512 / 22 050 s). The socket view cuts it at the source duration (`pastEnd: "clip"`); `native()` keeps the padded endpoint. Only that endpoint differs: the times of the socket view are `rawChords` at native precision (not the two-decimal public form).
- **`native()`.** `{ rawChords, chords, probabilities, frames, frameDurationSeconds, durationSeconds, analyzedDurationSeconds, sampleRate, tuning, dictionary }`, untouched: `rawChords` is `[start, end, label][]` before rounding; `chords` is the rounded public form (`{ start_time, end_time, chord }`, two decimals) the upstream Python package returns; `probabilities` has the six heads `triad` (73 classes), `bass` (13), `seventh` (4), `ninth` (4), `eleventh` (3) and `thirteenth` (3), each a `NativeArray` of `frames` rows (frame-major, ensemble-averaged, not calibrated); `tuning` is the offset in semitones the front end estimated from the audio.
- **Short and bad audio.** Audio with fewer than 2 samples at 22 050 Hz rejects with `RangeError`, and a non-finite sample with `TypeError`, both before anything downloads. **Silence and very quiet audio were not part of what the model's JavaScript port was verified on** (upstream reports they differ numerically from the Python reference although the final chord lists matched, and a flat-spectrum impulse has an automatic-tuning round-off edge): silence comes back as one `N` stretch and an impulse as `N`, a very quiet progression is still read, and no numeric claim is made about the probabilities there. Check such input yourself.
- **Progress and abort.** `onProgress(fraction, stage)` reports `"model"` (only while the first call loads: 0 at the start and 1 at the end), then `"tuning"`, `"cqt"`, `"inference"` and `"decoding"`, each from 0 to 1. Aborting rejects with the signal's reason; it takes effect while downloading and between the stages, not inside the synchronous front end, the network run or the decode. Run it in a Worker: the entry uses no DOM API, and the SHA-256 check needs Web Crypto (HTTPS or localhost).
- **Your own file.** Pass `modelUrl` **and** `modelSha256` (lowercase hex); `modelUrl` alone throws a `TypeError` when the analyzer is created. The model must take `cqt` and return the six heads `triad`, `bass`, `seventh`, `ninth`, `eleventh` and `thirteenth`, as `openmirlab/lv-chordia-onnx` does. The tables and plans are always the pinned ones.
- **Cost and quality.** In headless Chromium on one wasm thread, three Creative Commons dance and house tracks of 195.8, 275.3 and 276.8 s took 24.1, 32.2 and 33.8 s inside a Worker (about 12 % of the track's length, the 9.6 MB download of the first one included) and came back as 28, 137 and 64 stretches; a rendered C - Am - F - G progression of 3 s a chord was read as exactly that. Most of the time is the network (87 % on two minutes of audio), then the constant-Q features (8 %) and the tuning (4 %). These are observations on a few tracks, not an accuracy benchmark, and not a statement about other browsers, phones or WebGPU.

**The Soxr resampler.** LV-Chordia's constant-Q front end resamples with Soxr compiled to WebAssembly, which is **LGPL-2.1-or-later** (`wasm-audio-resampler@2.0.0`: the wrapper is MIT, libsoxr is not relicensed). The package ships it (`dist/vendor/openmirlab/lv-chordia/assets/soxr.wasm`, 99 386 bytes, with `COPYING.LESSER`, `LICENSE.soxr`, `LICENSE.wrapper` and `DEPENDENCY.txt`, which names the corresponding source and the rebuild route) and loads it at the URL `new URL("./vendor/openmirlab/lv-chordia/assets/soxr.wasm", import.meta.url)` gives next to `chords.js`; its loader is a lazy chunk of the entry. The binary's SHA-256 is checked before it runs. A bundler that follows `new URL(..., import.meta.url)` (Vite, in the app and in a Worker) emits it as a hashed asset and rewrites the URL, so nothing else is needed; a host that does not (or that serves the package from a CDN that drops it) passes `soxr: { wasmUrl, wasmSha256?, factory? }`. `wasmUrl` is where `soxr.wasm` is served (the pinned binary from your own origin needs no checksum; a rebuilt one needs `wasmSha256`), and `factory` builds the module from the bytes: the `Soxr` factory of `wasm-audio-resampler`'s `soxr_wasm.js` as a default export (the vendored folder's `assets/soxr-factory.mjs`). To use a rebuilt or replacement resampler, rebuild it from the source named in `DEPENDENCY.txt` and pass both. Nothing is fetched from a CDN by default.

```typescript fragment: needs onnxruntime-web and a model download, which the doc check does not install
import * as ort from "onnxruntime-web/wasm";
import { lvChordiaAnalyzer } from "@audiorective/analysis/chords";

const chords = lvChordiaAnalyzer({
  ort,
  soxr: { wasmUrl: new URL("/vendor/soxr.wasm", location.href) }, // the same 99 386 bytes, served from your own origin
});
```

| File                       | Bytes                     | sha256                                                             | Pinned URL                                                                                                             |
| -------------------------- | ------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `lv_chordia.onnx`          | 9,595,856                 | `3ab5f4ca5c2a9434e7acba195ba268b9d6e3c6bd6fe801f3fb5351b42358bfc0` | `https://huggingface.co/openmirlab/lv-chordia-onnx/resolve/30ca3b290eeed981539a6c8a757da18613972b21/lv_chordia.onnx`   |
| `dsp/manifest.json`        | 38,851                    | `a3b8a5b7043c757e8718192ee974d63dd3c458b36b1b7263dbf9f416bb8cad9c` | `https://huggingface.co/openmirlab/lv-chordia-onnx/resolve/30ca3b290eeed981539a6c8a757da18613972b21/dsp/manifest.json` |
| `chords.json`              | 12,441                    | `8f5d25b694fc4e581e6a0d6cd9f07648dae2a2e1926a9d3287baaa4a76b62b0b` | `https://huggingface.co/openmirlab/lv-chordia-onnx/resolve/30ca3b290eeed981539a6c8a757da18613972b21/chords.json`       |
| `dsp/plan-NN.json`, `.bin` | 37,966 to 40,110 together | each in `dsp/manifest.json`                                        | one pair for the tuning the audio selects, next to the manifest (100 pairs exist; a track downloads one)               |
| `soxr.wasm`                | 99,386                    | `8ba2dbc5fcb132feb603ef0393b9bee4dba8bf7d5ce45ed6da21ec119586b207` | shipped in the package                                                                                                 |

**Licence.** The model and the vendored code are MIT (Music X Lab; OpenMIRLab's JavaScript port, with the librosa-derived constant-Q and tuning maths noticed in `THIRD_PARTY_NOTICES.md`). The Soxr resampler is LGPL-2.1-or-later and is kept as a separate, replaceable binary with its notices and source route, as above; a product that redistributes it keeps those notices and the way to replace it. `catalog("chords")` lists the analyzer with `commercialUse: true` and `downloadBytes` 9 786 644 (the model, the two tables, the Soxr wasm and the largest tuning plan, 40 110 bytes), and its `notes` name the LGPL component.

**An opt-in alternative.** `madmomChordsAnalyzer` (`chords/madmom`, CC BY-NC-SA 4.0) labels major, minor and no-chord (vocabulary `"majmin-25"`) on a 100 ms grid for comparison, when those 25 labels are enough: at least 6 s of audio, 44 100 Hz. `chordLabel` shows its labels (`A:min` is `Am`). See [madmom](#madmom-opt-in-non-commercial).

## Pitch

The pitch of a sound is its fundamental frequency, F0: 110 Hz for an A2 string, 440 Hz for A4. `dspPitchAnalyzer` (id `"pitch/dsp"`, entry `@audiorective/analysis/pitch`) follows it over time and returns a `PitchResult`: one frame every `hop` seconds with the frequency in Hz (`null` when nothing is pitched), and how clear the pitch was. It needs no model and no download, runs in a Worker, and works at the audio's own sample rate. `LivePitch` (entry `/live`) is the same detector as a tuner on a live `AudioNode`. Both are for **one voice or instrument at a time** (a guitar, a bass, a singer, a hummed tune): a chord or a full mix has no single pitch, and no setting makes them read one.

| You want                                                | Use                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A tuner or a pitch readout from a microphone or a node  | `LivePitch`: `cells.reading` is `{ voiced, hz, note, midi, cents, clarity }` |
| The pitch curve of a recording (a melody line, a vocal) | `dspPitchAnalyzer()`: `frames` of `{ time, hz, clarity }`                    |
| A hummed tune as MIDI notes                             | the curve, then `noteFromHz` per frame and your own segmentation             |

```typescript fragment: signature listing, not runnable code
interface PitchResult {
  readonly hop: number; // seconds between frames; frame i is at time i * hop, from 0 to the end of the audio
  readonly frames: readonly { readonly time: number; readonly hz: number | null; readonly clarity: number }[];
  readonly medianHz: number | null; // median of the voiced frames; null when none
  readonly voicedRatio: number; // the share of frames that are voiced, 0 to 1
}
```

`hz` is `null` for an unvoiced frame (silence, noise, speech consonants, a clarity below `minClarity`); `clarity` is given for every frame, 0 for noise and about 1 for a clean tone, so you can apply your own threshold. Each frame's window is centred on its `time` (a frame near either end is moved inside the audio), and every time is in seconds of the source.

```typescript
import { dspPitchAnalyzer, noteFromHz } from "@audiorective/analysis/pitch";

declare const take: import("@audiorective/core").PCMData; // a mono vocal, any sample rate

const analyze = dspPitchAnalyzer({ minHz: 70, maxHz: 1200 }); // a voice: a shorter window, no need to look above D6
const { frames, medianHz, voicedRatio } = await analyze(take);
const sung = frames.filter((frame) => frame.hz !== null && frame.clarity > 0.9);
console.log(medianHz, voicedRatio, sung[0] && noteFromHz(sung[0].hz!)); // e.g. 220.4 0.62 { midi: 57, note: "A3", cents: 3.1 }
```

`dspPitchAnalyzer(options?)` takes `{ minHz = 30, maxHz = 2000, hop = 0.01, minClarity = 0.8, minLevelDb = -60, smoothing = 5 }` and has `native()` (the raw per-frame `hz` (0 where no peak was found), `clarity` and `rms`, before the thresholds and the smoothing), `analyzeWithNative()` and `dispose()` like every analyzer. `createAnalyzer("pitch/dsp", { pitch: { minHz: 70 } })` makes it from the catalog. `noteFromHz(hz, a4 = 440)` returns `{ midi, note, cents }` (`noteFromHz(82.41)` is `{ midi: 40, note: "E2", cents: 0.0 }`, sharps only, middle C is `"C4"`); `hzFromMidi(midi, a4)` and `noteName(midi)` are the other two directions.

### How it works, and the window you pay for

The detector is the McLeod pitch method (McLeod and Wyvill, "A smarter way to find pitch", ICMC 2005), written from the paper. A frame is `2.25 / minHz` seconds long. Its normalised square difference function (the autocorrelation divided by the energy of the two overlapping parts, computed through an FFT) is 1 at a lag of one period for a periodic sound; the first peak within 7 % of the highest one is the period, and a parabola through the three points around it gives the fractional lag. `clarity` is the height of that peak. A frame is voiced when its clarity is at least `minClarity` and its level at least `minLevelDb`; a median over `smoothing` frames then removes isolated octave jumps. McLeod's method was chosen over YIN because its clarity is a natural 0 to 1, it is independent of level, and its first-peak rule avoids the sub-octave errors a deep-trough rule can make on harmonic-rich plucked tones; pYIN (a probabilistic YIN with a Viterbi pass) was measured against and not needed: the curve was already free of octave errors on the tones below, and a Viterbi pass would add latency.

**Low notes need a long window.** To hear a period the frame must hold a couple of them, so the window is set by the lowest pitch you ask for, and it is also the latency of the live reading:

| `minHz`      | Window | Reads down to                | Use                                               |
| ------------ | ------ | ---------------------------- | ------------------------------------------------- |
| 30 (default) | 75 ms  | B0 (30.9 Hz), 5-string bass  | everything                                        |
| 70           | 32 ms  | guitar low E (82 Hz), voices | guitar, voice (a 4-string bass at 41 Hz needs 35) |
| 160          | 14 ms  | violin, flute, soprano       | quick, high instruments                           |

A pitch below `minHz` has no full period in the window and reads an octave or more too high; a pitch above `maxHz` is not looked for. The upper limit is 2 kHz by default (C7 is 2093 Hz) and at most a quarter of the sample rate.

### Accuracy

Measured in Chromium on synthetic tones at 44.1 and 48 kHz, 100 frames (hop 10 ms) per note: a sine, and a Karplus-Strong plucked string (harmonic-rich, decaying, with the loop delay tuned so its true fundamental is exact). The error is `1200 log2(measured / true)` in cents.

| Note | Hz      | Sine: median error (max) | Plucked string: median error (max) | Octave errors |
| ---- | ------- | ------------------------ | ---------------------------------- | ------------- |
| B0   | 30.868  | 0.000 c (0.000)          | 0.006 to 0.010 c (0.026)           | 0             |
| E1   | 41.203  | 0.000 c (0.000)          | 0.003 to 0.041 c (0.100)           | 0             |
| E2   | 82.407  | 0.000 c (0.000)          | 0.000 to 0.007 c (0.024)           | 0             |
| A2   | 110     | 0.000 c (0.000)          | 0.001 to 0.034 c (0.126)           | 0             |
| E4   | 329.628 | 0.000 c (0.001)          | 0.003 to 0.013 c (0.052)           | 0             |
| A4   | 440     | 0.000 c (0.001)          | 0.002 to 0.005 c (0.026)           | 0             |
| C6   | 1046.5  | 0.007 to 0.010 c (0.020) | 0.007 to 0.009 c (0.023)           | 0             |

Every note is within 0.15 c of the truth in every frame (the ranges are the two sample rates), so a clean synthetic tone is far inside the 1 cent a tuner needs. More tests, same method: a weak fundamental, a sawtooth, odd harmonics only and a missing fundamental at 41, 110, 440 and 1047 Hz read the right pitch with no octave errors and within 3 cents; a glide from 110 to 220 Hz in 2 s is followed within 0.45 c of the instantaneous frequency; a 50 cent vibrato at 5.5 Hz stays inside its range and averages 440 Hz; silence, white noise and noise low-passed by a one-pole filter (0.9 and 0.98) are 0 % voiced (clarity at most 0.09, 0.26 and 0.46); a 2 kHz sine is within 1 c. **These are synthetic tones.** A real instrument adds noise, inharmonicity, a pick attack and room sound, so expect cents of scatter on a real string, and judge a tuner with your own recordings.

Cost: about 42 ms of computing per second of audio at the default `minHz` (24x faster than real time) and 18 ms at `minHz: 70`, hop 10 ms, one thread of Chromium on this development machine; `hop: 0.02` halves it.

### Limits

- **One sound at a time.** A chord gives whichever period dominates, a mix gives the bass or the loudest voice; there is no polyphonic mode and no model for it in this package. Separate the source first.
- **A louder layer an octave below wins.** A voice doubled an octave down, or a bass line under a melody, reads the lower pitch with a high `clarity`: clarity says how periodic the sound is, not that it is the pitch you meant. A weak or missing fundamental is the opposite case and is read correctly (the audible pitch, the period of the harmonics).
- **Octave errors on real voices** show as a frame an octave off in a run of correct ones; `smoothing` (default 5 frames) removes isolated ones, and keeping frames with `clarity > 0.9` removes most of the rest. Breathy voices, creaky voice and the first 30 ms of a pluck have low clarity: expect `null` there.
- **A note change can read an octave low for a few frames.** With a low `minHz` the window is long (75 ms at 30 Hz), so at a note change it holds the end of one note and the start of the next, and their mix can look most periodic at twice the period. On a real bass line compared against librosa's pYIN, about 7 % of voiced frames were an octave low this way, in runs of 1 to 3 frames at note changes (pYIN itself read an octave low on more frames, in the held notes). Set `minHz` just below the lowest note you expect, which shortens the window, and drop short runs that jump an octave and back. On a real vocal the same comparison found octave errors on 0.7 % of frames.
- **Below `minHz` and above `maxHz` is not looked for**; very low rumble (hum, wind) with a high level can read as a low pitch. Remove it with a high-pass filter first.
- The sound is judged by its period alone: a vibrato of 50 cents is smoothed by the 32 to 75 ms window, so the curve is a slightly blurred copy of the true one.

### Live pitch

`LivePitch(context, options?)` is a pass-through tap like `LiveLoudness`: `source → tuner.input`, then `tuner.output → destination`, or **nothing** (a dead-end branch keeps measuring, which is the usual way to add a tuner to a microphone you already play). `cells.reading` is a tracked `ReadonlyCell<PitchReading>`.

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

| Field     | Meaning                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------- |
| `voiced`  | A steady pitch is heard. When `false`, `hz`, `midi`, `note` and `cents` are `null`.                     |
| `hz`      | The pitch in Hz, smoothed.                                                                              |
| `note`    | The nearest note: `"E2"`, `"A#3"` (sharps only).                                                        |
| `midi`    | Its MIDI number (A4 is 69).                                                                             |
| `cents`   | How far `hz` is from that note, about -50 to 50 (up to 60 on a held note, see below); negative is flat. |
| `clarity` | 0 to 1, how periodic the latest frame was; also given while not voiced.                                 |
| `time`    | The audio time the reading describes: context seconds at the centre of its analysis window (see below). |

`cells.reading` holds a `LivePitchReading`, a `PitchReading` plus `time`. `PitchReading` is a union on `voiced`: after `if (reading.voiced)`, `hz`, `midi`, `note` and `cents` are `number` / `string`, with no null checks; in the other branch they are `null`. A `const { voiced, note } = reading` destructuring narrows too (TypeScript 4.6 and later), but only while the fields come from one `const` destructuring of the whole reading.

`LivePitch` options (all optional): `minHz` (30), `maxHz` (2000), `hop` (0.01 s), `minClarity` (0.8), `minLevelDb` (-55 dBFS), `hold` (0.06 s, see below) and `a4` (440 Hz, the tuning of `note` and `cents`).

**Which audio a reading describes (`time`).** `reading.time` is in **context time**: seconds on the clock of `ctx.currentTime`, the base of `start(when)` and of every anchor. It is the centre of the analysis window of the frame that produced the reading, which is also how a frame of `dspPitchAnalyzer` is timed, so a live reading lines up with the offline frame of the same `time` with no fitted lag (measured on a three-note melody: the starts and ends of every voiced run within 6.1 ms of the offline run, hop 10 ms, and the pitch at the same time within 0.12 cents). It is when the sound **entered the tap**, not when it is heard: it leaves out a microphone's input latency and the output delay. To draw a reading where it is heard, or to compare it with something scheduled, keep it in context time and convert only at the end with the shared map (`engine.time` or `timeMapOf(ctx)`, see [Page time and audio time](./core-time.md#page-time-and-audio-time-enginetime)); never read it against `performance.now()`. It is 0 before the first reading.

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

**Declared latency.** `tuner.window` (seconds of audio per reading, `2.25 / minHz` rounded to whole samples), `tuner.hop` (seconds between readings) and `tuner.detectionLatency` are numbers fixed by the options, readable at once. `detectionLatency` is `window + hop`: the longest a sound waits before a reading reports it, because a reading needs a window that holds the new sound and readings come once per hop (42 ms with `minHz: 70`, 76 ms with the default 30 Hz). It is a bound, not a typical delay: a note well above `minHz` is reported sooner, after about four periods (measured, onset to first reading with `minHz: 70`: 10 ms for 440 Hz, 20 ms for 220 Hz, 30 ms for 110 Hz and for 72 Hz; the bound is 42.2 ms). It leaves out the hand-off from the audio thread to the page and the input device's own latency. It is not the `latency` param of the processor, which is the delay the tap adds to the audio passing through, and that is 0.

**Rate and latency.** A reading comes every `hop` (100 a second by default; the cell changes only when a field changes, see below). A new note shows after about the window of the table above plus a few readings: measured on plucked strings with the live tracker, the reading was on the right note within 2 cents **70 ms** after the start of an E1 (window 75 ms, `minHz` 30), **30 ms** after an E2 and **20 ms** after an A4 (window 32 ms, `minHz` 70), and **60 ms** after a C6. The audio thread only copies samples; the detector runs on the page thread at about 0.25 ms per reading (2.5 % of a core at the defaults).

**Steady on a held note.** The reading is the median of the last 5 frames, so noise of a few cents does not move it (over 40 readings of a held string the cents moved by at most 0.7 c, and the note name never changed). A frame that disagrees with the held note by 80 cents or more is only followed when 3 in a row agree, so a one-frame octave error never shows. A dip in clarity shorter than `hold` (a decaying string, a pluck) keeps the last reading; longer than that, or silence, gives `voiced: false`. The note name sticks until the pitch is 60 cents away from it, so a note on the boundary between two names does not flicker (this is why `cents` can read up to ±60).

**When the cell changes.** `cells.reading` is replaced only when a field of the reading changes (`voiced`, `hz`, `note`, `cents` or `clarity`), not at every hop, and a change of `time` alone does not count. A perfectly steady note with a steady `clarity` (a synthesised tone) therefore pushes no new reading, and `reading.time` stays at the window of the latest change. Read the cell as "the latest value and when it was reached": a reading holds until the next one, so a curve built from the readings is a step function over `time`. A real voice or string changes `clarity` nearly every hop, so a new reading comes about every hop. An app that wants a frame on every tick polls `cells.reading.value` itself, on its own clock.

**How long a note is held.** `hold` is the number of seconds the last reading stays after the sound stops or loses its pitch (default 0.06). The held reading is the last one, with the `clarity` of the latest frame, and a new note during the hold replaces it as usual. A tuner display wants a longer hold so the note stays readable while a string dies away: `new LivePitch(ctx, { minHz: 70, hold: 1 })`. `hold: 0` drops the reading at the first frame that is not voiced. It must be a finite number of at least 0 (`RangeError` otherwise). **Pick `hold` for the job.** The default suits a display: a short dip in clarity does not blank the note. A pitch corrector, a pitch curve or a measurement wants `hold: 0`: the held reading keeps the old note for the first 60 ms of the next sound or silence, and that stale pitch is then read as the pitch of the new one (against `dspPitchAnalyzer` on a sung line, the 90th-percentile error was 12 cents with the default and 1.6 with `hold: 0`, and 0.81 against 0.87 of the frames agreed on voiced or not). Measured on a 220 Hz tone that stops, the reading went unvoiced 70 ms (`hold: 0`), 130 ms (default) and 1070 ms (`hold: 1`) after the sound stopped.

**In an offline graph.** `LivePitch` is safe to construct in a graph that is rendered with an `OfflineAudioContext`, also when the render starts at once. The audio passes through input to output unchanged. The worklet loads asynchronously, so a render that starts before `ready` has resolved does not run the tuner: the reading stays `voiced: false` and `ready` resolves after the render. To measure pitch in an offline render, `await tuner.ready` before `startRendering()`; to analyze a finished buffer, `dspPitchAnalyzer` needs no worklet. A context without AudioWorklet rejects `ready` (`WorkletUnavailableError`) and the tap still passes the audio.

`dispose()` ends the worklet. The tuner cannot read a pitch from a mix: connect it to one instrument.

## madmom (opt-in, non-commercial)

[madmom](https://github.com/CPJKU/madmom) (Böck, Korzeniowski, Schlüter, Krebs and Widmer; Johannes Kepler University Linz and OFAI) is a music-information-retrieval toolbox whose networks cover four of the categories above. The package offers each as an alternative analyzer in its own category, next to the defaults and never instead of them:

| Category | Factory                | Catalog id      | What it is                                                        | Download (bytes) |
| -------- | ---------------------- | --------------- | ----------------------------------------------------------------- | ---------------- |
| `key`    | `madmomKeyAnalyzer`    | `key/madmom`    | Whole-piece key, a CNN with 24 outputs                            | 3,171,263        |
| `onsets` | `madmomOnsetsAnalyzer` | `onsets/madmom` | Where sounds start, a CNN on 100 fps log-mel input                | 1,605,501        |
| `chords` | `madmomChordsAnalyzer` | `chords/madmom` | 12 major, 12 minor and no-chord (25 labels), DeepChroma and a CRF | 2,331,303        |
| `beats`  | `madmomBeatsAnalyzer`  | `beats/madmom`  | Beats and downbeats, eight BLSTMs and a 100 fps DBN over 3/4 bars | 3,476,641        |

**The licence, in plain terms.** audiorective ships only madmom's source code (BSD-2-Clause and MIT: OpenMIRLab's `madmom-infer` JavaScript entry, vendored unmodified, with its notices). The neural networks and the learned CRF are madmom's own weights, **CC BY-NC-SA 4.0: non-commercial use only, with attribution and ShareAlike**, and they are downloaded at runtime from OpenMIRLab's Hugging Face repository; no copy is in this package or its tests. So the analyzers are opt-in:

- A madmom analyzer is never a default (`defaultAnalyzerId` never returns it), and `catalog(kind)` lists it after the defaults with `commercialUse: false`, `license: "CC-BY-NC-SA-4.0"` and the licence in `notes`.
- Nothing is downloaded unless your code calls a madmom factory (or `createAnalyzer` on a madmom id) and then analyzes. Listing a catalog and creating the defaults never touch a madmom file.
- Every factory needs `acceptNoncommercialLicense: true` and throws `TypeError` without it; `createAnalyzer("key/madmom", { ort, acceptNoncommercialLicense: true })` takes the same flag and throws `TypeError` without it, before it imports or fetches anything.
- **What it means for your app.** You may use these analyzers where your use is non-commercial (a research tool, a free open-source hobby app, a classroom). A product you sell, a paid tier, an app that earns money, or a service for a company is not that: do not offer them there. If you redistribute the downloaded weights or a derivative (a converted or fine-tuned model) it must stay under CC BY-NC-SA 4.0 with attribution. The flag records your statement; it is not legal advice and it grants no rights, so read the [licence](https://creativecommons.org/licenses/by-nc-sa/4.0/) and madmom's [model notice](https://github.com/CPJKU/madmom_models/blob/7e3dc1b0cad499792767074d03c38b194b9b0a79/LICENSE). The apps in this repository that read `catalog()` filter on `commercialUse` (`dj-booth` and `daw-studio` offer only `commercialUse: true` entries), so a madmom entry never appears in their menus.

```typescript
import { catalog } from "@audiorective/analysis";

// What a commercial product may offer: the entries whose licence allows it. Every madmom entry is filtered out.
const COMMERCIAL_PRODUCT = true;
const offered = (kind: "key" | "onsets" | "chords" | "beats") => catalog(kind).filter((info) => info.commercialUse || !COMMERCIAL_PRODUCT);
console.log(offered("key").map((info) => info.id)); // ["key/s-key", "key/dsp"]
console.log(catalog("key").find((info) => info.id === "key/madmom")?.license); // "CC-BY-NC-SA-4.0"
```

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

**What each factory does.** `madmom<Task>Analyzer({ ort, acceptNoncommercialLicense: true, fetch?, executionProviders?, modelUrl?, modelSha256?, assets? })` (`MadmomOptions`: the `ModelOptions` plus the flag and `assets`) follows the lifecycle of the other model analyzers. Each call mixes the channels to mono and resamples to **44 100 Hz** with core `resamplePCM` (the rate madmom's front ends read), then hands the signal to one reusable instance of OpenMIRLab's `createMadmom` for the task: it computes the task's spectrogram features, runs the network and decodes (peak picking, CRF or DBN). The files of the task are downloaded, their SHA-256 checked and the session created on the first call (and again after `dispose()` or a failed load); later calls reuse them; calls and `dispose()` run one after another; a failed download rejects with `AnalysisRequestError` (`madmom model server answered HTTP <status>.`) and the next call retries; no session is created from unverified bytes. Each analyzer holds its own task instance, so keep one analyzer per task, as with the other categories. madmom's code is imported with a dynamic `import()` on the first call (a separate chunk in a bundler), so an app that never calls a madmom factory never fetches it; option mistakes (`modelUrl` without `modelSha256`, `assets` with `modelUrl`) still throw when the analyzer is created, while a malformed `assets` record is reported by the first call as `AnalysisRequestError`.

- **Six seconds.** madmom's tasks need at least 6 s of audio (`info.minSeconds` is 6). Shorter audio rejects with `RangeError` before anything is downloaded, and so does a non-finite sample (`TypeError`).
- **`key`.** The result is built from madmom's own 24-label map, not S-KEY's: index 0 to 11 are the major keys from A (`A`, `Bb`, `B`, `C`, `Db`, `D`, `Eb`, `E`, `F`, `F#`, `G`, `Ab`), 12 to 23 the minor keys from A (`A`, `Bb`, `B`, `C`, `C#`, `D`, `D#`, `E`, `F`, `F#`, `G`, `G#`); **index 12 is A minor** (S-KEY's index 12 is B minor), and the flat spellings become the sharp tonics the socket uses (`Bb` is `A#`). `scores` lists all 24 keys by the network's softmax probability, best first; `confidence` is the probability of the best key. `native()` is `{ key, keyIndex, probabilities, labels }` (`probabilities` is `{ data, frames: 1, classes: 24 }` in madmom's order, `labels` the 24 madmom spellings).
- **`onsets`.** `{ times }` is madmom's default picker on the 100 fps activation (a value of at least 0.5, onsets combined within 30 ms). `native()` is `{ activations, onsets, frameRate: 100 }` (`activations` is `{ data, frames, classes: 1 }`, one value per 10 ms frame).
- **`chords`.** `{ segments, vocabulary: "majmin-25" }` from madmom's `{ start, end, label }` stretches on its 100 ms grid: the labels are `A:maj` to `G#:maj`, `A:min` to `G#:min` (roots A, A#, B, C, C#, D, D#, E, F, F#, G, G#) and `N` for no chord; `chordLabel` shows them (`A:min` is `Am`, `A#:maj` is `A#`, `N` is `N.C.`). There is no confidence per chord: the chroma in `native()` is 12 independent activations, not a chord probability. `native()` is `{ chords, chroma, frameRate: 10 }` (`chroma` is `{ data, frames, classes: 12 }`).
- **`beats`.** The downbeat task: `{ beats, downbeats, bpm?, tempoCandidates? }`, with `bpm` and `tempoCandidates` from the same gap derivation as Beat This! (see [Tempo and the half-time caveat](#tempo-and-the-half-time-caveat)); the DBN runs on madmom's native 100 fps grid with its own tempo range and bars of 3 or 4 beats, and Beat This!'s logit transform does not apply. `native()` is `{ activations, beats, downbeats, frameRate: 100 }` (`activations` is `{ data, frames, classes: 2 }`: the beat probability at `data[2 * t]` and the downbeat probability at `data[2 * t + 1]`). Like any tracker it picks the pulse it finds most natural: on a rendered 100 BPM drum loop with a hat on every eighth it followed the hats at 200 BPM (the 100 BPM reading is the second tempo candidate), so show the candidates here too.
- **The end of the audio.** The networks pad their input, so the last chord stretch ends past the end of the audio (the padded endpoint is `ceil(samples / 4410) * 0.1` s); the socket views cut onsets, beats and chords at the source duration (`pastEnd: "clip"`), and `native()` keeps them untouched.
- **Progress and abort.** `onProgress(fraction, stage)` reports `"model"` (only while the first call downloads), then `"frontend"`, `"inference"` and `"decode"`. Aborting rejects with the signal's reason; it takes effect between the stages, not inside the synchronous front end, the network run or the CRF and DBN decodes. Run it in a Worker: the entry uses no DOM API (a Worker was not part of what the upstream delivery verified), and the SHA-256 check needs Web Crypto (HTTPS or localhost).
- **In a Web Worker.** All four analyzers were verified in a Chromium dedicated module Worker (the vendored chunk, the model and table fetches, and `onnxruntime-web`'s wasm all load there): results, native activations (within 1e-6; they were bit-identical), `dispose()` then re-analyse, and abort match the main thread. In a Worker, create the analyzers there and set the wasm location on the Worker's own `ort` import before the first call: `ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { mjs: loaderUrl, wasm: binaryUrl }` (the URLs of `ort-wasm-simd-threaded.mjs` and `.wasm`, for example Vite `?url` imports). Render with `OfflineAudioContext` on the main thread and transfer the PCM, since a Worker has none.
- **Your own files.** `modelUrl` **and** `modelSha256` replace the network file of the task only (the tables stay pinned); `modelUrl` alone throws `TypeError` when the analyzer is created. `assets` replaces every file of the task, each as `{ url, sha256 }` keyed by the file names below (a mirror or your own origin); give `assets` or `modelUrl`, not both.
- **Cost and quality.** In headless Chromium on one wasm thread (the model files read from local disk, so the times include loading them), on two Creative Commons tracks, "Disco High" (276.8 s) and "Soul House" (195.8 s). Onsets: DDC found 1 498 and 1 137, madmom 2 152 and 1 761 (10.2 and 6.7 s against 10.8 and 7.7 s). Beats: Beat This! and madmom both read 129 and 120 BPM with 585 and 386 against 584 and 387 beats and the same 146 and 97 downbeats (21.5 and 15.1 s against 12.9 and 9.5 s). Key: S-KEY and madmom both read D# minor and C minor (confidence 0.63 and 0.84 against 0.90 and 0.99; the numbers are each network's own softmax, not comparable). Chords: LV-Chordia 64 and 28 stretches in 31.6 and 22.5 s (301 labels), madmom 97 and 101 stretches in 1.1 and 0.9 s (25 labels, so it flips between close major and minor readings more often). These are observations on two tracks, not an accuracy benchmark, and not a statement about other browsers, phones or WebGPU.

The files each task downloads, from [`openmirlab/madmom-onnx`](https://huggingface.co/openmirlab/madmom-onnx/tree/2a4fa648509169294a8a024cc1f21a18c4ca62d5) at the pinned revision `2a4fa648509169294a8a024cc1f21a18c4ca62d5` (URL: `https://huggingface.co/openmirlab/madmom-onnx/resolve/2a4fa648509169294a8a024cc1f21a18c4ca62d5/<file>`):

| Task        | File                      | Bytes     | sha256                                                             |
| ----------- | ------------------------- | --------- | ------------------------------------------------------------------ |
| key         | `key.onnx`                | 2,731,261 | `3d614fc6460cfca1c32ea77c2a8aa862351bef955a7dde93d7f01bbda6f9bca8` |
| key, onsets | `cnn-frontend.json`       | 440,002   | `89a2f85f48ca1456d493808ba31ed0ee0abd3c5927f720469dfa6f890e4cb121` |
| onsets      | `onset.onnx`              | 1,165,499 | `4a122dff53d0e57a3e589382d920bebef9521b567cf80cbec43a69040232630e` |
| chords      | `deep-chroma.onnx`        | 2,153,033 | `23f2a055d6d906a857c47f3261936c347a22c645a20a616e6ddf745429d8235c` |
| chords      | `chords-frontend.json`    | 174,045   | `f967654a4a731a037a645e5159809af7ade2f27b6d36d240567eabdb5903cb72` |
| chords      | `crf-layout.json`         | 225       | `9bc32ad0d308817d56e32546167d4e6d9d56dffae4b914161d506796418ebc73` |
| chords      | `crf-weights.f32`         | 4,000     | `108d3149f933ea53123108d90b9516d6160d1db75ff5b9ac1707d5afb39c831b` |
| downbeats   | `downbeats.onnx`          | 3,208,503 | `c26ceee949dfcd0d252f15824e97e1f5d2d7ed9b45427fea0b2db21a75698e8a` |
| downbeats   | `downbeats-frontend.json` | 267,906   | `abecc95fdeccfeea9d0f1bf652bae19da5c9fe54e81c16c677a15a32dd068917` |
| downbeats   | `dbn-config.json`         | 232       | `7c9685ce01b664a210777784b98ca92dc1522015348eb5c0063d54a1670cbf68` |

A task's total is the `downloadBytes` of its catalog entry.

**Licence notices.** The vendored source (`packages/analysis/src/vendor/openmirlab/madmom`, commit in its `PROVENANCE.md`) is BSD-2-Clause (JKU and OFAI's madmom notice) with MIT parts (the FFT and the DBN port from audiorective); `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` ship in the package at `dist/vendor/openmirlab/madmom/`. The weights are a separate work: they stay CC BY-NC-SA 4.0 whatever the ONNX conversion or the code around them is licensed as.

## Write your own analyzer

There are five levels. Use the lowest one that fits.

### 1. Your own method for an existing category

`defineAnalyzer(kind, info, run)` wraps a function. Before your function runs, the audio is downmixed to mono and resampled to `info.sampleRate` (each rate once per source, cached); after it, the result passes `normalizeAnalysis` against the source duration, so a broken result fails with `AnalysisResultError` naming the field. Calls run one at a time per analyzer. What you get back is the full `DescribedAnalyzer`: `native()` returns what your function returned, `analyzeWithNative()` both views, `dispose()` resolves once the calls ahead of it have finished (there is no model to release). Pass `{ run, toResult }` instead of a function when `run` produces something richer than the result (a profile, scores): `native()` returns that, `toResult` turns it into the category's result for the gate (typed as that kind's result).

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

`info` needs `id`, `name`, `license` and `sampleRate` (a number or `"native"`); `commercialUse` defaults to true, `copyleft` to false, `downloadBytes` to 0. To list it in `catalog("onsets")` and let `createAnalyzer` build it, pass it to `registerAnalyzer(info, () => analyzer)`; `defineAnalyzer` itself registers nothing. The function gets `{ mono, sampleRate, duration, source }`: `mono` is shared and cached, so do not write to it. Times must lie within the audio: by default a time past the end fails with `AnalysisResultError`; `pastEnd: "clip"` drops onset and beat times past the end instead (a model that pads its input often reports a few). `minSeconds` rejects shorter audio with `RangeError`. Aborting rejects with the signal's reason, before the call and after your function returns; check `signal` inside it for a long loop.

### 2. Your own model

`defineModelAnalyzer(kind, info, { load, run, toResult?, release? })` is `defineAnalyzer` for a model. It owns what every model analyzer repeats: the lazy load (run on the first call, retried after a failure, a failure is never kept), the serial queue (calls and `dispose()` share it, so a release never lands in the middle of a run), `release` on `dispose()`, and the two views of one run. The result is the same `DescribedAnalyzer` as `defineAnalyzer` makes, with `native()` returning what `run` produced and `dispose()` calling `release`. Give your analyzer the `ModelOptions` field names (`ort`, `fetch`, `executionProviders`, `modelUrl`, `modelSha256`) when you wrap it in a factory, so it is built the same way as the built-ins. `run` returns what the model produced (this is `native()`); `toResult` turns it into the category's result (typed as that kind's result, so a wrong field is a compile error), which then passes the gate (omit it when the native output already has that shape). You pass no type arguments: the kind literal, what `load` returns and what `run` returns give `K`, `Model` and `Native`.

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

`registerAnalyzer` is the last step because the catalog lists info (it must not build anything), while the model analyzer needs `ort`, which only the caller of `createAnalyzer` has: the factory defers the build until then.

- **Probability to `confidence`.** A model that ends in a softmax reports the probability of its best class as `confidence` (a number from 0 to 1) and lists every class in `scores`, best first. The built-in S-KEY does exactly this. A model without a softmax maps its own score to 0 to 1; only the order of `scores` is portable across analyzers.
- **Native output.** Give array outputs as `{ data, frames, classes }`: row-major, the value of frame `t` and class `c` is `data[t * classes + c]` (`frames` is 1 for a clip-level output). Beat This! gives `beatLogits` and `downbeatLogits` this way, S-KEY gives `probabilities`.
- **Use it like any analyzer.** Create it once and reuse it for every file (the model above downloads and loads once); call `await myKey.dispose()` when done, and a later call loads it again. A rejection from `load` that is not an `AnalysisRequestError` becomes one; a checksum mismatch, an HTTP error or a network failure from `fetchVerified` is already one.
- **Parts in `/dsp`.** `preparePCM(audio, { sampleRate })` is the preparation `defineAnalyzer` runs (mean downmix, core `resamplePCM`, cached per source and rate). `fetchVerified(kind, url, sha256, options?)` downloads and checks the SHA-256 before returning bytes; `kind` (`"key"`, `"beats"`, ...) is the category the analyzer belongs to, and only labels the `AnalysisRequestError` a failed download throws (its message and `error.kind`), so that a caller can tell which analysis failed. `lazy(load, release?)` and `serialQueue()` are the holder and the queue the helper uses, for code that does not fit `defineModelAnalyzer`. `createStft`, `melFilterbank`, `windowFunction` and `fft` build a front end (see [Spectrum](#spectrum)).

### 3. Wrap a third-party wasm library

A library that analyses audio in its own WebAssembly (Essentia.js, a Rust or C++ build) is wrapped with the same two calls as a model: `defineModelAnalyzer` for the analyzer, `registerAnalyzer` to list it. It needs no `ort`, so `createAnalyzer("beats/essentia")` takes no options. Never add such a library to the package or make it a default: your app depends on it, registers it, and decides who sees it.

- **`load` and `release` with a wasm singleton.** A wasm module is process-wide: instantiate it once per Worker, in a module-level promise, and never again. `load` takes that module and creates an _instance_ of the library's class (cheap); `release` frees the instance. The wasm memory itself stays for the life of the Worker, so `dispose()` frees the instance, not the module, and a later call creates a new instance from the same module. A failed initialisation must not be kept: clear the promise when it rejects so the next call retries.
- **Free what the library allocates.** Embind-style wasm (Emscripten's `vector<float>` and friends) returns vectors that JavaScript's garbage collector does not free: call `.delete()` on every vector you create and every one it returns, in a `finally`, or each run leaks wasm memory.
- **Sample rate.** Set `info.sampleRate` to what the library needs (`44100` for Essentia); the audio arrives already downmixed and resampled.
- **Mark the licence.** Put the library's SPDX `license` in `info`, and `copyleft: true` for a copyleft one ([above](#2-your-own-model)). The catalog then tells a closed-source product not to offer it.
- **Run it in a Worker.** The calls are synchronous wasm. Create the analyzer inside a Worker (the module Worker `new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })`), post the PCM in and the result out, and transfer the channels.
- **tsconfig.** `@audiorective/core` types use `Symbol.dispose`, so `lib` needs `"ESNext"` (`"lib": ["ESNext", "DOM"]`). A Worker file next to the DOM lib has `self: Window`: do not cast `self` to `Worker`; declare a typed sender instead, `const post = (message: Reply): void => postMessage(message);`, and do not add the `WebWorker` lib beside `DOM` (hundreds of duplicate declarations).

The pattern, with a stand-in for the library's API (this block is type-checked):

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

**Worked example: Essentia.js (AGPL-3.0).** [Essentia.js](https://mtg.github.io/essentia.js/) is the MTG's Essentia compiled to wasm. This wraps two of its algorithms, `RhythmExtractor2013` (beats and tempo) and `KeyExtractor`, as `beats/essentia` and `key/essentia`. It was run in a Chromium module Worker on two music tracks (read as 128.99 BPM with D# minor, and 119.99 BPM with C minor), and `dispose()` followed by a new run gave identical results.

**The AGPL consequence, plainly.** Essentia.js is AGPL-3.0. A product that includes it (a web app that ships it to its users' browsers does) must offer the **complete source of the combined work under the AGPL** to every user, network users included. That is allowed for commercial products, so `commercialUse` stays true, but it is not possible for a closed-source product, so the entries say `copyleft: true`. Offer these two only in an app you are willing to release under the AGPL; a closed-source commercial app keeps them out of its menu (`info.commercialUse && !info.copyleft`). This is not legal advice: read [the licence](https://www.gnu.org/licenses/agpl-3.0.html), and ask the MTG whether a commercial licence is available if you need to stay closed.

Essentia's own quirks, none of them about audiorective: its ES builds ship **no types** (only `dist/core_api.d.ts` for the core class), so you declare the two modules you import; the wasm module **initialises asynchronously**, so `EssentiaJS` appears on it some time after the import resolves and you wait for it; every vector must be **freed** (`arrayToVector` and every vector an algorithm returns); and its algorithms return `any`, so you give the results their real shape with a cast at that one place.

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

Both helpers return the same `DescribedAnalyzer` shape, so the result goes wherever an analyzer goes.

`withOptions(analyzer, defaults | adjust)` gives every call default options, instead of rebuilding `info`, `native`, `analyzeWithNative` and `dispose` by hand: an object of defaults (the options of a call win field by field) or a function that gets the call's options and returns the ones to use. It covers `native()` and `analyzeWithNative()` too.

`fallbackAnalyzer(primary, fallback)` is "the server first, the built-in if it fails". `fallback` is an analyzer, or a function that makes one (sync or async; called on first need, so a model fallback loads only when used). It falls back on `AnalysisRequestError` and on `AnalysisResultError` (a server that answers garbage has failed too), and rethrows everything else: an abort of the call's `signal`, and `RangeError` and `TypeError`, which are about the audio or the call, not the primary. `info` is the primary's, `native()` is the native output of whichever analyzer answered, and `dispose()` disposes both.

An analyzer that sends the audio to a server must send it untouched: declare `sampleRate: "native"` and read `source` (the untouched `PCMData`) instead of `mono`, which `defineAnalyzer` has downmixed and resampled. `httpAnalyzer` already does this.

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

A result that fits no built-in kind (song sections, a transcription, a structure map) is a category of your own. Three steps: say what its result is, register its gate, then write analyzers of it exactly as for a built-in.

1. **The type.** Add it to `AnalysisResults` by declaration merging, in a module of your app (the declaration is global to your project once that file is part of it):

   ```ts
   declare module "@audiorective/analysis" {
     interface AnalysisResults {
       segments: { readonly segments: readonly { start: number; end: number; label: string }[] };
     }
   }
   ```

   `AnalysisKind` is `keyof AnalysisResults`, so `"segments"` is now a kind everywhere in the types.

2. **The gate.** `defineAnalysisKind(kind, gate)` registers the checker that every result of the kind passes (the `normalizeAnalysis` of your kind) and returns a **handle**. `gate(raw, ctx)` gets what an analyzer produced and returns the result as a fresh value, or rejects it. `ctx` is a `GateContext`: `duration` (the source's, in seconds), `fail(field, problem)` (throws `AnalysisResultError`), `times(field, value)` (finite times inside `[0, duration]`, returned sorted and de-duplicated), `spans(field, value)` (`{ start, end, label }` with `0 <= start < end <= duration` and a non-empty string `label`, returned sorted by `start`, and no two spans overlapping: one that starts before the previous one ends fails naming `<field>[i].start`, while spans that touch, `end == next start`, are allowed; a result of consecutive spans such as sections or chords uses this as is), `number(field, value, range?)` (a finite number, within `{ min?, max? }`) and `string(field, value)`. A gate that throws anything else rejects with `AnalysisResultError` too.

3. **Use the handle.** `httpAnalyzer`, `staticAnalyzer`, `defineAnalyzer`, `defineModelAnalyzer`, `registerAnalyzer`, `normalizeAnalysis` and `catalog` take the handle where they take a kind. Export the handle from the module that registers it and import it where you use it: importing runs the registration first, so a kind cannot be used before it exists (a kind name used before its registration throws `TypeError`). The plain name keeps working once it is registered. Ids stay `"<kind>/<name>"` (`"segments/halves"`).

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

Registering a kind again **replaces** its gate (a module that runs twice, HMR and tests are safe), for the old handle and the name too. A built-in kind (`onsets`, `beats`, `key`, `loudness`, `tags`, `chords`) cannot be replaced: `defineAnalysisKind` throws `TypeError`. `defaultAnalyzerId(handle)` throws `RangeError` (a kind of your own has no built-in analyzer), and `catalog(handle)` lists what you registered with `registerAnalyzer`. The built-in kinds are registered through the same function, so a result of your own kind is checked the way theirs are.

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
