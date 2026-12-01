---
title: Analysis
---

All audio analysis lives in `@audiorective/analysis`: the realtime `LiveAnalyzer` tap for visualizers and meters ([Live analysis](#live-analysis)), and one socket for offline analysis: onset times, beat grids and loudness today, more kinds later. The root entry ships the socket, a gate that checks every result, and two plugs (an HTTP client and a fixed result) and contains no analysis algorithm; you bring the engine, or use the Beat This! beat tracker from the `beat-this` entry.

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
}
type AnalysisKind = keyof AnalysisResults;
type Analyzer<K extends AnalysisKind> = (audio: PCMData, options?: { signal?: AbortSignal }) => Promise<AnalysisResults[K]>;
```

New kinds extend `AnalysisResults`; the socket does not change. Aborting through `signal` rejects with the platform `AbortError`.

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

`normalizeAnalysis(kind, raw, durationSeconds)` checks any analyzer's output before the app sees it, and `httpAnalyzer` and `staticAnalyzer` call it for you. Write it into your own analyzers too. It returns a fresh result and never mutates `raw`.

| Rule                       | Behaviour                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Times are finite numbers   | `NaN`, `Infinity` and non-numbers are rejected.                                                                          |
| Times are inside the audio | A time below 0 or above `durationSeconds` is rejected, never clipped, so a unit or sample-rate mix-up shows.             |
| Sorted, no duplicates      | Times are sorted ascending and exact duplicates are dropped. This is the only repair the gate makes.                     |
| `downbeats` are beats      | Every downbeat must equal a time in `beats` (after sorting); a stray one is rejected.                                    |
| `bpm` is usable            | Finite and above 0.                                                                                                      |
| `tempoCandidates`          | Each `bpm` finite and above 0, each `weight` from 0 to 1, weights not increasing (most likely first).                    |
| Loudness levels            | `integratedLUFS`, `truePeakDbTP` and `samplePeakDbFS` are `null` (or missing, which reads as `null`) or a finite number. |
| Unknown fields             | Dropped from the result.                                                                                                 |

```typescript
import { AnalysisResultError, normalizeAnalysis } from "@audiorective/analysis";

console.log(normalizeAnalysis("onsets", { times: [2, 0.5, 2] }, 10)); // { times: [0.5, 2] }
try {
  normalizeAnalysis("beats", { beats: [0, 1], bpm: 0 }, 10);
} catch (error) {
  if (error instanceof AnalysisResultError) console.log(error.kind, error.field); // "beats" "bpm"
}
```

`AnalysisResultError` carries `kind` and `field` (`times[3]`, `downbeats[0]`, `bpm`, `tempoCandidates[1].weight`, or `result` when the whole value is not an object).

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
import { LiveAnalyzer, type LiveAnalyzerOptions } from "@audiorective/analysis";

class LiveAnalyzer extends AudioProcessor {
  readonly node: AnalyserNode;
  override get input(): AudioNode; // === output; the pass-through node
  get output(): AudioNode;
  get binCount(): number; // fftSize / 2 — length of a frequency buffer
  get fftSize(): number; // length of a waveform buffer

  createFrequencyBuffer(): Uint8Array; // sized to binCount
  createWaveformBuffer(): Uint8Array; // sized to fftSize
  readFrequencies(out: Uint8Array): void; // 0–255 per bin (getByteFrequencyData)
  readWaveform(out: Uint8Array): void; // 0–255, 128 = silence (getByteTimeDomainData)
  createFloatWaveformBuffer(): Float32Array; // sized to fftSize
  readFloatWaveform(out: Float32Array): void; // -1..1, 0 = silence (getFloatTimeDomainData), what a level meter reads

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

**Live analyzer data is not reactive** — it changes every audio frame with no signal to subscribe to. Poll it from your render loop, **not** from an `effect()` or `useValue()`. See [pixijs.md](./pixijs.md) for the `effect`-vs-render-loop decision in a full app.

## Loudness

`measureLoudness(audio)` measures a piece of audio as ITU-R BS.1770-4 defines it and returns `{ integratedLUFS, truePeakDbTP, samplePeakDbFS }`. `loudnessAnalyzer` is the same measurement as an `Analyzer<"loudness">`, so loudness is requested like any kind and a server can answer it through `httpAnalyzer("loudness", ...)`. Both are pure TypeScript with no dependency and no DOM, synchronous in the core and cheap (a minute of stereo at 48 kHz takes well under a second).

```typescript
import { loudnessAnalyzer, measureLoudness } from "@audiorective/analysis";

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

## Beat This!

`beatThisAnalyzer` is a ready `Analyzer<"beats">` from the separate entry `@audiorective/analysis/beat-this`. It runs [Beat This!](https://github.com/CPJKU/beat_this) (Foscarin, Schlüter and Widmer, ISMIR 2024), a transformer that tracks beats and downbeats, in your `onnxruntime-web`. The root entry stays free of ONNX: `onnxruntime-web` is an optional peer dependency that you import and pass in, so an app that never calls it never loads it. No model ships in the package; you host a model file and give its URL.

```typescript fragment: needs onnxruntime-web and a hosted model, which the doc check does not install
import * as ort from "onnxruntime-web";
import { pcmFromAudioBuffer } from "@audiorective/core";
import { beatThisAnalyzer } from "@audiorective/analysis/beat-this";

declare const decoded: AudioBuffer;

const analyze = beatThisAnalyzer({
  modelUrl: "/models/beat_this_small0.onnx",
  ort,
  onProgress: ({ stage, fraction }) => console.log(stage, Math.round(fraction * 100)), // "model" | "spectrogram" | "inference"
});

const controller = new AbortController();
const { beats, downbeats, bpm, tempoCandidates } = await analyze(pcmFromAudioBuffer(decoded), { signal: controller.signal });
console.log(beats.length, downbeats?.length, bpm, tempoCandidates); // e.g. 142 36 120 [{ bpm: 120, weight: 1 }, { bpm: 240, weight: 0.5 }, { bpm: 60, weight: 0.5 }]
await analyze.dispose(); // frees the model when you are done
```

`beatThisAnalyzer({ modelUrl, ort, onProgress?, fetch?, executionProviders? })` returns the analyzer with one extra method, `dispose()`. The first call fetches the model and creates the session; later calls reuse it, and calls run one after another. Each call mixes the channels to mono, resamples to 22 050 Hz with core `resamplePCM`, computes the log-mel spectrogram, runs the network over 30 s chunks that overlap as in the reference implementation, and picks the peaks of the beat and downbeat logits (a logit above 0 that is the maximum within 60 ms; downbeats snap to the nearest beat). The result passes the gate. A longer piece costs more chunks, not more memory per chunk.

- **Progress and abort.** `onProgress` reports each stage with a fraction from 0 to 1. The model stage reports only while the first call downloads. Aborting rejects with the signal's reason; the network run itself cannot be interrupted, so an abort takes effect between chunks (a few seconds at most) and while downloading.
- **Worker.** The entry uses no DOM API: the spectrogram, the chunking and the peak picking are plain TypeScript, and the resampler is core's. Create the analyzer inside a Worker, post the `PCMData` channels in (transfer them), post `onProgress` events out, and call `controller.abort()` through a message. `onnxruntime-web` itself must be importable in the worker; its wasm files load from `ort.env.wasm.wasmPaths`, which you set before the first call. Set `ort.env.wasm.numThreads` as you like; with several threads the page needs cross-origin isolation.
- **Your own model URL.** `modelUrl` can be any URL your page can fetch: same origin, a release asset or a bucket with CORS. Serve it with a long cache lifetime, since the file never changes under its name. The model must take `spect` of shape `[batch, frames, 128]` with a free frame count and return the beat logits and then the downbeat logits, which is what the recipe in [`packages/analysis/scripts/convert-beat-this.md`](../packages/analysis/scripts/convert-beat-this.md) produces. A model with a fixed frame count only handles pieces of at least 30 s.

### Which model

| Model    | File size | Measured on 30 s of audio | Pick it when                                                                                                                 |
| -------- | --------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `small0` | 10.6 MB   | about 5 s                 | The default: it fits a page load and loses little. On rendered songs and Ballroom it scored beat F 0.97 and downbeat F 0.96. |
| `final0` | 83.2 MB   | about 8 s                 | You want the best accuracy and can pay the download once (cache it). Beat F 0.98, downbeat F 0.97 on the same sets.          |

Timings are one 20-core Linux machine, headless Chromium, `onnxruntime-web` 1.22 on the WASM backend with one thread, including the first model fetch from localhost; a 3 minute song takes about 25 s with `small0`. The models are exported with fp32 weights. Both files and the exact versions that produced them are in [the conversion recipe](../packages/analysis/scripts/convert-beat-this.md), with their sha256.

### Licence

The Beat This! code and its published weights are both MIT-licensed. The upstream README, section "License", says: "The code and the published model weights are released under the MIT license (LICENSE). Note that some of the training files are fully copyrighted or under limited Creative Commons licenses, and it is up to the user to assess whether this may impact their use case." Keep the copyright line (Institute of Computational Perception, JKU Linz) with a model you redistribute, and read the training-data note before shipping the model in a product. The converted ONNX files carry the same terms. This package contains no weights.

### Tempo and the half-time caveat

Beat This! outputs beats, not a tempo. `bpm` and `tempoCandidates` are derived from the gaps between neighbouring beats: the gaps are grouped, the largest group gives the main tempo (averaged over 8-beat spans so the 20 ms grid of the beat times washes out), and its weight is its share of all gaps. Up to two further groups holding 10% of the gaps or more are listed with their own shares, which is how a tempo change or a mix of levels shows. The x2 and x1/2 readings of every group are added at half that group's weight, unless a found group already sits within 7%; readings outside 30-300 BPM are left out. `bpm` is the first candidate. Downbeats are not used: the bar length does not say which octave a listener counts.

The caveat is real: the network tracks the pulse it finds most natural, and music that can be felt at half or double speed (a slow hip-hop beat with a snare on the third beat only, a fast drum and bass loop) can come out at either. The beats are then right for one reading and twice or half as dense as the other. The gate cannot tell. An app that needs the tempo should show the candidates and let the user pick one, and should halve or double the beat list itself (every second beat, or beats plus midpoints) when the user does. The tempo of music with a tempo change is the dominant one; read the beats for the rest.

## Wrapping a wasm or ONNX library

An analyzer is only a function, so any engine fits. Run the model, convert its output to seconds, and let the gate check it.

```typescript
import type { PCMData } from "@audiorective/core";
import { normalizeAnalysis, type Analyzer } from "@audiorective/analysis";

// Your engine: any wasm or ONNX wrapper that returns onset positions in frames.
declare function detectOnsetFrames(mono: Float32Array, sampleRate: number): Promise<number[]>;

const wasmOnsets: Analyzer<"onsets"> = async (audio: PCMData, options) => {
  options?.signal?.throwIfAborted();
  const mono = audio.channels[0]!;
  const frames = await detectOnsetFrames(mono, audio.sampleRate);
  options?.signal?.throwIfAborted();
  return normalizeAnalysis("onsets", { times: frames.map((frame) => frame / audio.sampleRate) }, mono.length / audio.sampleRate);
};
```

## Common errors

`normalizeAnalysis` throws `TypeError` for an unknown kind and `RangeError` for a bad duration; the other errors are `AnalysisResultError` (the analyzer's output broke a rule) and `AnalysisRequestError` (`httpAnalyzer` or `beatThisAnalyzer` got no valid answer; `status` is the HTTP status when a response arrived, `cause` the underlying error).

| Message                                                                                                                                  | Cause                                                           | Fix                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `Analysis result for "<kind>" is invalid: <field> must be an array of times in seconds.`                                                 | The result field is not an array                                | Return arrays of seconds.                                               |
| `Analysis result for "<kind>" is invalid: <field> must be a finite number.`                                                              | A time or `bpm` is `NaN`, `Infinity` or not a number            | Fix the engine's output or filter such values before returning.         |
| `Analysis result for "<kind>" is invalid: <field> must be within 0 and the audio duration (<n> s).`                                      | A time is negative or past the end of the audio                 | Convert frames to seconds with the audio's sample rate; check the unit. |
| `Analysis result for "<kind>" is invalid: <field> must also be one of the beats.`                                                        | A downbeat time is not in `beats`                               | Derive downbeats from the same beat list.                               |
| `Analysis result for "<kind>" is invalid: bpm must be a finite number above 0.`                                                          | `bpm` is 0, negative, `NaN` or not a number                     | Omit `bpm` when unknown.                                                |
| `Analysis result for "<kind>" is invalid: result must be an object.`                                                                     | The result is `null`, an array or a primitive                   | Return the object shape of the kind.                                    |
| `Analysis result for "<kind>" is invalid: tempoCandidates must be an array of { bpm, weight }.`                                          | `tempoCandidates` is not an array                               | Return a list of `{ bpm, weight }` or omit it.                          |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>] must be an object { bpm, weight }.`                                       | A candidate is not an object                                    | Return `{ bpm, weight }` objects.                                       |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>].bpm must be a finite number above 0.`                                     | A candidate's `bpm` is 0, negative, `NaN` or not a number       | Drop that candidate.                                                    |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>].weight must be a number from 0 to 1.`                                     | A weight is missing, negative, above 1 or `NaN`                 | Scale weights into 0 to 1.                                              |
| `Analysis result for "<kind>" is invalid: tempoCandidates[<i>].weight must not be larger than the weight before it (most likely first).` | The candidates are not sorted by weight                         | Sort with the largest weight first.                                     |
| `Beat This! model request failed: <reason>`                                                                                              | `beatThisAnalyzer` could not fetch `modelUrl` (offline, CORS)   | Check the URL and the server's CORS headers; the next call retries.     |
| `Beat This! model server answered HTTP <status>.`                                                                                        | The model URL answered a non-2xx status                         | Fix the path; `error.status` has the code.                              |
| `Beat This! model download failed: <reason>`                                                                                             | The connection broke while the model was downloading            | Retry; the next call downloads again.                                   |
| `Analysis result for "<kind>" is invalid: <field> must be null or a finite number.`                                                      | A loudness level is a string, `NaN` or infinite                 | Return `null` for a level that does not exist.                          |
| `Unknown analysis kind "<kind>".`                                                                                                        | `normalizeAnalysis` got a kind that is not in `AnalysisResults` | Use `onsets`, `beats` or `loudness`.                                    |
| `normalizeAnalysis: durationSeconds must be a finite number of at least 0`                                                               | The duration passed to the gate is `NaN`, infinite or negative  | Pass `frames / sampleRate` of the analysed audio.                       |
| `Analysis request for "<kind>" failed: <reason>`                                                                                         | The network request failed (offline, DNS, CORS, TLS)            | Check the URL, the server and its CORS headers; the `cause` has detail. |
| `Analysis server answered HTTP <status> for "<kind>".`                                                                                   | The server returned a non-2xx status                            | Read `error.status` and the server log.                                 |
| `Analysis server response for "<kind>" is not valid JSON.`                                                                               | The body is not JSON (often an HTML error page or a proxy)      | Return the JSON envelope with `Content-Type: application/json`.         |
| `Analysis server response for "<kind>" must be an object with version 1.`                                                                | Wrong or missing `version`                                      | Send `{ "version": 1, ... }`; update the client if the server moved on. |
| `Analysis server answered kind "<other>" for a "<kind>" request.`                                                                        | The envelope's `kind` differs from the requested kind           | Point each kind at the endpoint that serves it.                         |
| `Analysis server response for "<kind>" has no result.`                                                                                   | The envelope has no `result` field                              | Put the kind's result under `result`.                                   |

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/analysis`

```text
values: AnalysisRequestError, AnalysisResultError, LiveAnalyzer, httpAnalyzer, loudnessAnalyzer, measureLoudness,
  normalizeAnalysis, staticAnalyzer
types: AnalysisKind, AnalysisResults, AnalyzeOptions, Analyzer, BeatsResult, HttpAnalyzerOptions, LiveAnalyzerOptions,
  LoudnessResult, OnsetsResult, TempoCandidate
```

### `@audiorective/analysis/beat-this`

```text
values: beatThisAnalyzer
types: BeatThisAnalyzer, BeatThisOptions, BeatThisOrt, BeatThisProgress, BeatThisSession, BeatThisStage, BeatThisTensor
```
