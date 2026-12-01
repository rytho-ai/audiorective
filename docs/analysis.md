---
title: Analysis
---

One socket for audio analysis, from `@audiorective/analysis`: onset times and beat grids today, more kinds later. The package ships the socket, a gate that checks every result, and two plugs (an HTTP client and a fixed result). It contains no analysis algorithm; you bring the engine.

## The socket

An analyzer of kind `K` is a function from audio to a promise of that kind's result. `PCMData` is planar: `{ channels: Float32Array[], sampleRate }`. A Node object of that shape works as is; an `AudioBuffer` does not (it has `getChannelData`, not `channels`), so convert it first, as the example below does. All times are seconds of the source audio.

```typescript fragment: signature listing, not runnable code
interface AnalysisResults {
  onsets: { readonly times: readonly number[] };
  beats: { readonly beats: readonly number[]; readonly downbeats?: readonly number[]; readonly bpm?: number };
}
type AnalysisKind = keyof AnalysisResults;
type Analyzer<K extends AnalysisKind> = (audio: PCMData, options?: { signal?: AbortSignal }) => Promise<AnalysisResults[K]>;
```

New kinds extend `AnalysisResults`; the socket does not change. Aborting through `signal` rejects with the platform `AbortError`.

```typescript
import type { PCMData } from "@audiorective/core";
import { httpAnalyzer, staticAnalyzer, type Analyzer } from "@audiorective/analysis";

declare const decoded: AudioBuffer;

// An AudioBuffer exposes its channels through getChannelData; the views share memory, nothing is copied.
const buffer: PCMData = {
  sampleRate: decoded.sampleRate,
  channels: Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index)),
};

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

| Rule                       | Behaviour                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Times are finite numbers   | `NaN`, `Infinity` and non-numbers are rejected.                                                              |
| Times are inside the audio | A time below 0 or above `durationSeconds` is rejected, never clipped, so a unit or sample-rate mix-up shows. |
| Sorted, no duplicates      | Times are sorted ascending and exact duplicates are dropped. This is the only repair the gate makes.         |
| `downbeats` are beats      | Every downbeat must equal a time in `beats` (after sorting); a stray one is rejected.                        |
| `bpm` is usable            | Finite and above 0.                                                                                          |
| Unknown fields             | Dropped from the result.                                                                                     |

```typescript
import { AnalysisResultError, normalizeAnalysis } from "@audiorective/analysis";

console.log(normalizeAnalysis("onsets", { times: [2, 0.5, 2] }, 10)); // { times: [0.5, 2] }
try {
  normalizeAnalysis("beats", { beats: [0, 1], bpm: 0 }, 10);
} catch (error) {
  if (error instanceof AnalysisResultError) console.log(error.kind, error.field); // "beats" "bpm"
}
```

`AnalysisResultError` carries `kind` and `field` (`times[3]`, `downbeats[0]`, `bpm`, or `result` when the whole value is not an object).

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

`normalizeAnalysis` throws `TypeError` for an unknown kind and `RangeError` for a bad duration; the other errors are `AnalysisResultError` (the analyzer's output broke a rule) and `AnalysisRequestError` (`httpAnalyzer` got no valid answer; `status` is the HTTP status when a response arrived, `cause` the underlying error).

| Message                                                                                             | Cause                                                           | Fix                                                                     |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `Analysis result for "<kind>" is invalid: <field> must be an array of times in seconds.`            | The result field is not an array                                | Return arrays of seconds.                                               |
| `Analysis result for "<kind>" is invalid: <field> must be a finite number.`                         | A time or `bpm` is `NaN`, `Infinity` or not a number            | Fix the engine's output or filter such values before returning.         |
| `Analysis result for "<kind>" is invalid: <field> must be within 0 and the audio duration (<n> s).` | A time is negative or past the end of the audio                 | Convert frames to seconds with the audio's sample rate; check the unit. |
| `Analysis result for "<kind>" is invalid: <field> must also be one of the beats.`                   | A downbeat time is not in `beats`                               | Derive downbeats from the same beat list.                               |
| `Analysis result for "<kind>" is invalid: bpm must be a finite number above 0.`                     | `bpm` is 0, negative, `NaN` or not a number                     | Omit `bpm` when unknown.                                                |
| `Analysis result for "<kind>" is invalid: result must be an object.`                                | The result is `null`, an array or a primitive                   | Return the object shape of the kind.                                    |
| `Unknown analysis kind "<kind>".`                                                                   | `normalizeAnalysis` got a kind that is not in `AnalysisResults` | Use `onsets` or `beats`.                                                |
| `normalizeAnalysis: durationSeconds must be a finite number of at least 0`                          | The duration passed to the gate is `NaN`, infinite or negative  | Pass `frames / sampleRate` of the analysed audio.                       |
| `Analysis request for "<kind>" failed: <reason>`                                                    | The network request failed (offline, DNS, CORS, TLS)            | Check the URL, the server and its CORS headers; the `cause` has detail. |
| `Analysis server answered HTTP <status> for "<kind>".`                                              | The server returned a non-2xx status                            | Read `error.status` and the server log.                                 |
| `Analysis server response for "<kind>" is not valid JSON.`                                          | The body is not JSON (often an HTML error page or a proxy)      | Return the JSON envelope with `Content-Type: application/json`.         |
| `Analysis server response for "<kind>" must be an object with version 1.`                           | Wrong or missing `version`                                      | Send `{ "version": 1, ... }`; update the client if the server moved on. |
| `Analysis server answered kind "<other>" for a "<kind>" request.`                                   | The envelope's `kind` differs from the requested kind           | Point each kind at the endpoint that serves it.                         |
| `Analysis server response for "<kind>" has no result.`                                              | The envelope has no `result` field                              | Put the kind's result under `result`.                                   |

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/analysis`

```text
values: AnalysisRequestError, AnalysisResultError, httpAnalyzer, normalizeAnalysis, staticAnalyzer
types: AnalysisKind, AnalysisResults, AnalyzeOptions, Analyzer, BeatsResult, HttpAnalyzerOptions, OnsetsResult
```
