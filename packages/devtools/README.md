# @audiorective/devtools

Test helpers for audio code: check that a processor declares its latency correctly, and measure exact tone levels and clicks in offline recordings. Use it in tests, or as a regular dependency for in-app diagnostics.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install -D @audiorective/devtools@next @audiorective/core@next
```

## Example

```ts
import { measureTone } from "@audiorective/devtools";

const sampleRate = 48000;
const hz = 437.25;
const samples = Float32Array.from({ length: sampleRate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate));
const level = measureTone(samples, { sampleRate, hz });
if (!level.controls.passed) throw new Error("Check the tone window");
console.log(level.amplitude, level.peakDbFS); // about 0.5 and -6.02
```

## What's inside

- `assertLatency` and `measureLatency`: render an impulse offline and compare it with a processor's declared `latency`.
- `measureTone`: exact frequency, amplitude and peak level of a recorded tone.
- `analyzeCrossfade` and `scanClicks`: find clicks and check a crossfade for discontinuities.

## Docs

- [Devtools guide](https://audiorective.rytho.ai/docs/devtools/)

Part of [audiorective](https://github.com/rytho-ai/audiorective).
