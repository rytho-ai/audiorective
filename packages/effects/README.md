# @audiorective/effects

Ready-made DSP effects with reactive parameters: filter, distortion, delays, equalizer, compressor, reverb and more. Use it when you want to chain effects onto a source, or stretch audio offline.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install @audiorective/effects@next @audiorective/core@next
npm install signalsmith-stretch   # optional peer, for TimeStretch and PitchShift's stretch engine
```

## Example

```ts
import { Filter, Distortion } from "@audiorective/effects";

const filter = new Filter(ctx, { frequency: 800, type: "highpass", rolloff: -24 });
const drive = new Distortion(ctx, { distortion: 0.6 });
source.connect(filter.input);
filter.output.connect(drive.input);
drive.output.connect(ctx.destination);

drive.params.wet.linearRampToValueAtTime(0, ctx.currentTime + 1); // fade to bypass over 1s
```

## What's inside

- Effects: `Filter`, `Distortion`, `Equalizer`, `FeedbackDelay`, `PingPongDelay`, `Compressor`, `Limiter`, `Ducker`, `Reverb` and more; each has `params.bypass`.
- `EffectChain`: order effects and edit them click-free while audio plays.
- `/time-stretch`: `TimeStretch`, an offline `AudioBuffer` in, `AudioBuffer` out stretcher (Signalsmith by default, Rubber Band if you host its wasm).
- `/equalizer-bands`: `normalizeEqualizerBands` for the equalizer's band settings.

## Docs

- [Effects guide](https://audiorective.rytho.ai/docs/effects/)
- [Player](https://audiorective.rytho.ai/docs/player/) for composing offline stretch with a selector

Part of [audiorective](https://github.com/rytho-ai/audiorective).
