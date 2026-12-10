---
title: Devtools
---

`@audiorective/devtools` measures processor latency and checks it against the processor's declaration. Use it in browser-based tests when writing effects or wrapping AudioWorklets.

```sh
npm install -D @audiorective/devtools
```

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

See the [latency guide in Core](/docs/core) for declarations and automatic graph compensation. Measurements require Web Audio support, such as Vitest browser mode; a Node-only test environment has no `OfflineAudioContext`.

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/devtools`

```text
values: assertLatency, measureLatency
types: BuildProcessor, LatencyReport, LatencyRun, MeasureOptions
```

## Common errors

| Message                                                                                 | Cause                                                                                                       | Fix                                                                                  |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `measureLatency: processor must expose input and output`                                | The processor has no `input` or no `output` node, so no impulse can be sent through it.                     | Measure an effect-shaped processor; sources and sinks have no round trip to measure. |
| `measureLatency: no output detected — is the processor audible in its default state? …` | The impulse never produced output, usually because the processor is silent by default (wet 0, gate closed). | Set the processor audible (wet, gate) inside the build factory before measuring.     |
