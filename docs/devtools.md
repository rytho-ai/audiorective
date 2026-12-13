---
title: Devtools
---

`@audiorective/devtools` measures exact tone levels, clicks and processor latency.

```sh
npm install -D @audiorective/devtools
```

## Measure rendered samples

These synchronous functions take mono `Float32Array` samples in Node or the browser. Run them offline, outside the audio callback. Check `controls.passed` before trusting a reading. It combines `positive` (a known signal was detected) and `negative` (an untouched signal was clean). These probes test the meter. They cannot prove that a particular recording exposes every defect.

### Exact frequency

`measureTone` applies a Hann window and projects directly at the requested frequency with window gain compensation. Use a steady segment with several cycles and well-separated tones. A nearby component can leak into the reading. The positive control measures a unit sine at the same frequency and length within 0.01 dB. The negative measures silence. For harmonics, repeat at multiples of the fundamental below half the sample rate.

```ts
import { measureTone } from "@audiorective/devtools";

const sampleRate = 48000;
const hz = 437.25;
const samples = Float32Array.from({ length: sampleRate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate));
const level = measureTone(samples, { sampleRate, hz });
if (!level.controls.passed) throw new Error("Check the tone window");
console.log(level.amplitude, level.peakDbFS); // about 0.5 and -6.02
```

### Known linear crossfade

`analyzeCrossfade` compares the actual change with the expected blend of sample-aligned old-only and new-only renders. It flags a relative departure (`dRel`) above 0.05 or a blend fraction jump (`mStep`) above 0.2. The fraction is evaluated only where the two signals differ by more than a quarter of their maximum separation. Check `change` too. Nearly identical renders give little evidence. The diagnostic `briefRatio` compares maximum adjacent jumps and can miss a hard switch onto a steep wave.

```ts
import { analyzeCrossfade } from "@audiorective/devtools";

const oldOnly = new Float32Array(48000);
const newOnly = new Float32Array(48000).fill(0.4);
const actual = oldOnly.slice().fill(0.4, 12000);
const swap = analyzeCrossfade({ actual, oldOnly, newOnly, sampleRate: 48000, startSample: 12000, durationSamples: 240 });
if (!swap.controls.passed) throw new Error("Check the crossfade meter");
console.log(swap.click, swap.dRel); // true, 1
```

The internal checks score a known hard step and an unchanged copy. For a real engine, also render a deliberate hard switch and a no-change trial at several phases.

### Voice or pitch shifter

`scanClicks` looks for sharp edges without a matching edge one pitch period away (70–1100 Hz). It scans complete 128-sample frames that overlap the requested interval. A trailing partial frame cannot set the reference ceiling. Each frame chooses the period with the least unmatched second difference. A frame counts when its peak exceeds the background by more than `threshold` (default 0.2 full scale). Controls use a clean sine and a 0.4 step at the chosen threshold. Noise and consonants can cause false alarms. Small clicks can hide in noisy frames, especially when `blindShare` is high.

```ts
import { scanClicks } from "@audiorective/devtools";

const sampleRate = 48000;
const voice = Float32Array.from({ length: sampleRate }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / sampleRate));
const output = voice.map((x, i) => (i >= 24100 ? x + 0.4 : x));
const scan = scanClicks(output, { sampleRate, startSeconds: 0.3, threshold: 0.1 });
if (!scan.controls.passed) throw new Error("Check click sensitivity");
console.log(scan.peak, scan.timeSeconds, scan.framesAboveThreshold);
```

Omit references for a zero background. For a setting change, pass `references: [oldOnly, newOnly]` to subtract the largest aligned background across those renders and the two neighbouring frames. For a delayed live capture, use `dry: { samples: input, latencySamples: 1920, spreadSamples: 1920 }` instead. The search shifts back by the processor delay and covers the spread on each side plus one frame.

## Measure latency

`measureLatency(build, options)` creates an offline context, sends an impulse through the processor, and measures its first arrival and peak. The factory receives a `BaseAudioContext` and returns an `AudioProcessor` with both input and output.

```ts
import { measureLatency } from "@audiorective/devtools";
import { Filter } from "@audiorective/effects";

const report = await measureLatency((context) => new Filter(context, { frequency: 8000 }));
console.log(report.declared, report.runs);
```

The default sample rates are 44.1 kHz and 48 kHz. Options include `sampleRates`, `channels`, `windowSeconds`, and the detection `threshold`. For a processor that initializes asynchronously, pass `ready: (processor) => processor.ready` with the appropriate processor type.

### A processor that owns a worklet

The factory may return a promise (`(ctx) => AudioProcessor | Promise<AudioProcessor>`; `measureLatency` and `assertLatency` await it). A processor that makes a node with the `worklet()` build helper needs its module registered on the context before the constructor runs, and the measurement creates that context, so register inside the factory:

```ts fragment: InputStage is the reader's own worklet-owning processor
import { assertLatency } from "@audiorective/devtools";
import { registerWorklet } from "@audiorective/core";

await assertLatency(async (context) => {
  await registerWorklet(context, "noise-gate", noiseGateSource);
  return new InputStage(context); // owns worklet("noise-gate")
});
```

A synchronous factory works as before. Each sample rate builds its own context, so the factory runs once per rate and registers again on each.

### What "first arrival" means

The input is one sample of value 1, and `firstArrival` is the index of the first output sample, in any channel, whose absolute value is above `threshold`: an absolute amplitude, default `1e-4` (-80 dB below the impulse), not a level relative to the output's peak. `peak` is the index of the largest absolute sample. The two differ when the response rings before its peak: a linear-phase kernel (a polyphase or oversampling filter, a FIR) starts rising earlier than its centre, so its first arrival is earlier than its group delay. In the guitar rig exam three 4x `WaveShaperNode`s measured a first arrival of 560 samples with the peak at 587, and the same amp with `oversample: "none"` peaked at 11, so the kernels' group delay was 576. `assertLatency` compares the declaration with first arrival, within `tolerance` (default 1 sample), so a linear-phase kernel is declared at its first arrival (560 above) or the check is given a `tolerance` that covers the pre-ring. A `threshold` above the start of a quiet attack measures later, and one below the noise floor measures the noise.

## Assert a declaration

`assertLatency(build, options)` checks measured arrival against the declared latency and throws on a mismatch. Use a processor configuration that produces an audible response to an impulse; a fully dry effect does not measure its wet processing path.

See the [latency guide in Core](/docs/core) for declarations and automatic graph compensation. Latency measurements require Web Audio support, such as Vitest browser mode; a Node-only test environment has no `OfflineAudioContext`.

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/devtools`

```text
values: analyzeCrossfade, assertLatency, measureLatency, measureTone, scanClicks
types: BuildProcessor, ClickScan, CrossfadeOptions, CrossfadeResult, LatencyReport, LatencyRun, MeasureOptions,
  MeasurementControls, ScanOptions, ToneLevel
```

## Common errors

| Message                                                                                                                        | Cause                                                                                                       | Fix                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `measureLatency: processor must expose input and output`                                                                       | The processor has no `input` or no `output` node, so no impulse can be sent through it.                     | Measure an effect-shaped processor; sources and sinks have no round trip to measure.         |
| `measureLatency: no output detected — is the processor audible in its default state? …`                                        | The impulse never produced output, usually because the processor is silent by default (wet 0, gate closed). | Set the processor audible (wet, gate) inside the build factory before measuring.             |
| `devtools: expected at least three finite samples and a positive finite sample rate`                                           | Invalid PCM or rate                                                                                         | Supply finite mono samples and a rate in Hz.                                                 |
| `devtools: hz must be between zero and half the sample rate (exclusive)`                                                       | Frequency outside the usable range                                                                          | Choose a positive frequency below Nyquist.                                                   |
| `devtools: expected 8000–384000 Hz, threshold at least 0.01 and an interval overlapping a complete frame inside the recording` | Invalid scan settings                                                                                       | Include a complete 128-sample frame, 8000–384000 Hz and a finite threshold of at least 0.01. |
| `devtools: use aligned equal-length references or one dry input with nonnegative latency and spread`                           | Incompatible background                                                                                     | Choose one background mode, align reference lengths and supply at least 128 dry samples.     |
| `devtools: expected aligned equal-length renders, a fade inside the buffer and a nonnegative sample window`                    | Invalid transition coordinates                                                                              | Check the render lengths, fade start, duration and window in samples.                        |
