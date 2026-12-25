---
title: Effects
---

Live audio effects, a mixer strip with send buses, an editable effect chain and an offline time-stretcher, all built on `@audiorective/core`. The [Reference](./effects-reference.md#reference) at the end lists every class, option, param and cell.

## Install

```bash
pnpm add @audiorective/effects@next
```

## Pages

| Page                                         | What it covers                                                        |
| -------------------------------------------- | --------------------------------------------------------------------- |
| [The Built-in Effects](./effects-builtin.md) | Filters, equalizers, delays, distortion, modulation, reverb, dynamics |
| [Writing Your Own](./effects-writing.md)     | The `Effect` base class, effects on the audio thread                  |
| [Pitch and Time](./effects-pitch.md)         | `PitchShift` engines and offline `TimeStretch`                        |
| [Mixing and DJ](./effects-mixing.md)         | Channel strips, send buses, effect chains, DJ recipes, offline export |
| [Reference](./effects-reference.md)          | Every signature, generated from the declarations                      |

## The contract

Every live effect extends `Effect`, an `AudioProcessor` with stable `input` and `output` gain nodes, so it drops into `defineGraph` or `connect()` like any processor. Each one has:

- `params.wet`, a linear dry/wet crossfade (default `1`, or `0.5` for `Chorus`), and `params.bypass`, which fades the effect out and keeps its settings.
- `cells.status`, `cells.error` and `ready`, for effects that load a worklet, an impulse response or a WASM engine. Until the status is `"ready"` only the dry share `1 − wet` passes, so a fully wet send return is silent.
- A latency in samples. The dry path is delay-compensated to match the wet arm.

Continuous controls are `SchedulableParam`s, and a write to one smooths over 10 ms, so a dragged slider never clicks. Live effects take a `BaseAudioContext`, so the same code runs live or through [`renderOffline`](./effects-mixing.md#offline-export). [`TimeStretch`](./effects-pitch.md#timestretch) is not an effect: it has no nodes, no context and no `wet`.

## Coming from Tone.js

| Tone usage                                          | Replacement                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| `Tone.PitchShift({ pitch, windowSize })`            | `PitchShift({ engine, pitch, windowSize })`                        |
| `Tone.Filter(f, type, -24)`                         | `Filter({ frequency: f, type, rolloff: -24 })`                     |
| `Tone.FrequencyShifter()`                           | `FrequencyShifter()`                                               |
| `Tone.Distortion(0.5)`                              | `Distortion({ distortion: 0.5 })`                                  |
| `Tone.Phaser({ frequency, baseFrequency, wet: 0 })` | `Phaser({ frequency, baseFrequency })`, `wet.value = 0`            |
| `Tone.PingPongDelay('4n', 0.2)`                     | `PingPongDelay({ delayTime: 0.5, feedback: 0.2 })`                 |
| `Tone.Convolver(url)`                               | `Convolver({ url })`                                               |
| `Tone.Limiter(-1)`                                  | `Limiter({ threshold: -1 })`                                       |
| `Tone.Channel` + `send`/`receive(key)`              | `Channel` + `SendBus.define(key)` / `channel.send(bus, key)`       |
| `channel.set({ volume: dB })` ramp                  | `send.params.gain.linearRampToValueAtTime(10 ** (dB / 20), t)`     |
| `effect.set({ wet })` / disconnect on min           | `effect.params.wet.linearRampToValueAtTime(v, t)`                  |
| `Tone.Offline(cb, s, 2, rate)`                      | `renderOffline({ seconds: s, channels: 2, sampleRate: rate }, cb)` |

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/effects`

```text
values: AutoWah, BitCrusher, Channel, Chorus, Compressor, Convolver, Distortion, Ducker, Effect, EffectChain, Equalizer,
  FeedbackDelay, Filter, FrequencyShifter, Limiter, Phaser, PingPongDelay, PitchShift, Reverb, Send, SendBus,
  SendReceive, Vibrato, reverbImpulse
types: AnyEffect, AutoWahOptions, BitCrusherOptions, ChannelOptions, ChorusOptions, CompressorOptions, ConvolverOptions,
  Disposer, DistortionOptions, DuckerOptions, EffectBuildHelpers, EffectBuildResult, EffectChainFromJSONOptions,
  EffectChainIssue, EffectChainJSON, EffectChainJSONEffect, EffectChainOptions, EffectChainRestoreOptions,
  EffectOptions, EffectStatus, EffectType, EqualizerOptions, FeedbackDelayOptions, FilterOptions,
  FrequencyShifterOptions, LimiterOptions, PhaserOptions, PingPongDelayOptions, PitchShiftEngine, PitchShiftOptions,
  ReverbOptions, StretchOptions, VibratoOptions, WetArm
```

### `@audiorective/effects/time-stretch`

```text
values: TimeStretch
types: TimeStretchAnchor, TimeStretchEngine, TimeStretchLoadOptions, TimeStretchOptions
```

### `@audiorective/effects/equalizer-bands`

```text
values: normalizeEqualizerBands
types: EqualizerBand
```

### `@audiorective/effects/modules`

```text
values: ChannelModule, DistortionModule, DynamicsCompressorModule, FeedbackDelayModule, FilterModule, VoiceFilterModule,
  VoicePanModule, createFeedbackDelayModule
types: FeedbackDelayModuleOptions
```

## Common errors

| Message                                                                                                                                             | Cause                                                                                                                                                                           | Fix                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PitchShift stretch engine needs the optional peer dependency "signalsmith-stretch": install it (npm i signalsmith-stretch).`                       | `engine: "stretch"` was requested and `signalsmith-stretch` could not be loaded; `ready` rejects                                                                                | Install `signalsmith-stretch`, or use the default `"granular"` engine                                                                            |
| `Effect: wet arm's input processor has no input node`                                                                                               | An `Effect` wet arm was given an `AudioProcessor` that exposes no `input`.                                                                                                      | Use a processor with an input node (an effect, not an instrument or player) as the arm input.                                                    |
| `"<type>" is not one of the choices: lowpass, highpass, ….`                                                                                         | A filter `type` from JavaScript or saved data is outside the filter's `params.type.choices` (core's `choices` refusal).                                                         | Use `lowpass`, `highpass`, `bandpass`, `lowshelf`, `highshelf`, `peaking`, `notch` or `allpass`; restore reports invalid saved values as issues. |
| `Phaser needs a baseFrequency that gives a finite sweep, got ….` / `Phaser needs octaves that give a finite sweep, got ….`                          | A NaN or infinite `baseFrequency` or `octaves` (or one so large that `baseFrequency * 2 ** octaves` overflows) was written. The write is refused and the param keeps its value. | Pass finite numbers; the UI range is `baseFrequency` 20–10000 Hz and `octaves` 0–10.                                                             |
| `PitchShift needs a finite pitch in semitones, got ….`                                                                                              | `pitch` was written as NaN or infinity. The write is refused and the param keeps its value.                                                                                     | Pass semitones; the UI range is -24..24.                                                                                                         |
| `reverbImpulse decay must be a finite number of seconds above 0.` / `reverbImpulse sampleRate must be a finite number above 0.`                     | `reverbImpulse(decay, sampleRate)` was called with a zero, negative, NaN or infinite value. `Reverb` clamps `decay` to 0.1..10 itself, so only a direct call can throw.         | Pass seconds above 0 and the context's `sampleRate`.                                                                                             |
| `Equalizer band count must match the constructed bank.`                                                                                             | `setBands()` received a different number of bands than the Equalizer was constructed with.                                                                                      | Pass exactly one band per constructed filter; construct a new Equalizer to change the count.                                                     |
| `Equalizer frequency response arrays must have the same length.`                                                                                    | `getFrequencyResponse()` received `magnitudes` or `phases` whose length differs from `frequencies`.                                                                             | Allocate all three `Float32Array`s with the same length.                                                                                         |
| `SendBus: no receive named "<name>" — call define("<name>") first`                                                                                  | `receive(name)` or a send referenced a bus name that was never defined.                                                                                                         | Call `define(name)` on the `SendBus` before sending to or receiving from it.                                                                     |
| `Distortion: curve(<x>) returned <y>; a curve must return a finite number for every input from -1 to 1.`                                            | `curve` returned NaN or an infinite value for one of the 4097 inputs it is sampled at (a division by zero, `Math.log` of 0).                                                    | Make the curve finite on -1..1, for example by clamping the input of `1 / x`.                                                                    |
| `Distortion: oversample must be "none", "2x" or "4x", got <value>.`                                                                                 | `oversample` from JavaScript or saved data was something else; the native `WaveShaperNode` value `"8x"` does not exist.                                                         | Use `"none"`, `"2x"` or `"4x"`.                                                                                                                  |
| `FeedbackDelay: maxDelay must be above 0 and at most 60 seconds, got ….` / `PingPongDelay: maxDelay must be above 0 and at most 60 seconds, got ….` | `maxDelay` was 0, negative, NaN or above 60: the delay line's length is fixed at construction and its `delayTime` param tops out at 60 s.                                       | Pass a `maxDelay` of 60 or less (the longest `delayTime` you will set).                                                                          |
| `AutoWah: type must be "bandpass" or "lowpass", got ….`                                                                                             | `type` from JavaScript or saved data was another filter type.                                                                                                                   | Use `"bandpass"` (the classic wah) or `"lowpass"`.                                                                                               |
| `Effect failed to load.`                                                                                                                            | An effect's `ready` promise rejected with a value that is not an `Error`; `cells.error` holds this wrapper with the original as `cause`.                                        | Read `error.cause`; fix the load (URL, decode, worklet support) and call `load()` again where the effect has one.                                |
| `EffectChain: effect is already in the chain.`                                                                                                      | `add()` (or the constructor's list) received an effect instance the chain already holds.                                                                                        | Add each instance once; `move()` it instead, or construct a second effect.                                                                       |
| `EffectChain: effect is not in this chain.`                                                                                                         | `remove()` or `move()` received an effect the chain does not hold.                                                                                                              | Pass an instance from `chain.cells.effects.value`.                                                                                               |
| `EffectChain restore was cancelled.` (`AbortError`)                                                                                                 | A newer restore, its job signal, or chain disposal cancelled pending preparation.                                                                                               | Ignore this cancelled load; the job signal leaves the chain alive. A newer request may still commit.                                             |
| `EffectChain is disposed.`                                                                                                                          | `add`, `remove`, `move` or `restore` ran after `dispose()` or an aborted `signal`.                                                                                              | Build a new chain.                                                                                                                               |
| `Equalizer needs valid bands with frequency 20–20000 Hz, gain ±24 dB, and Q 0.1–20.`                                                                | A band is outside the supported ranges.                                                                                                                                         | Supply one or more bands with values in the supported ranges.                                                                                    |
