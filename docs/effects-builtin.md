---
title: "Effects: The Built-in Effects"
---

Ready-made effects: filters and equalizers, delays, distortion, modulation, reverb and dynamics.

## Effects

| Class              | Use it for                                      |
| ------------------ | ----------------------------------------------- |
| `Filter`           | Low-pass, high-pass, band-pass, shelf and notch |
| `Equalizer`        | A bank of peaking bands                         |
| `Distortion`       | Waveshaping, with optional oversampling         |
| `Chorus`           | Blend in a gently moving copy of the signal     |
| `Phaser`           | A sweeping notch filter                         |
| `FrequencyShifter` | Single-sideband shift by a number of hertz      |
| `FeedbackDelay`    | An echo with a tone filter in the loop          |
| `PingPongDelay`    | A stereo echo that alternates left and right    |
| `BitCrusher`       | Bit-depth and sample-rate reduction             |
| `AutoWah`          | A filter that follows the loudness of the input |
| `Vibrato`          | A pitch wobble                                  |
| `Reverb`           | Reverb that needs no impulse-response file      |
| `Convolver`        | Reverb from an impulse response you supply      |
| `PitchShift`       | Live pitch shifting, granular or stretch engine |
| `Compressor`       | Feedforward compression, with an optional key   |
| `Limiter`          | A brickwall ceiling                             |
| `Ducker`           | Lowering one signal while another is loud       |
| `Channel`          | Not an effect: a mixer strip (see below)        |

Options, params, cells and latency of each effect are in the [Reference](./effects-reference.md#reference).

```typescript
import { Filter, Distortion } from "@audiorective/effects";

const filter = new Filter(ctx, { frequency: 800, type: "highpass", rolloff: -24 });
const drive = new Distortion(ctx, { distortion: 0.6 });
source.connect(filter.input);
filter.output.connect(drive.input);
drive.output.connect(ctx.destination);

drive.params.wet.linearRampToValueAtTime(0, ctx.currentTime + 1); // fade to bypass over 1s
```

### Choice params

`Filter`'s `params.type` is built with core `choices`: a write outside the eight `BiquadFilterType` names throws a `RangeError` naming them, and the filter keeps the type it plays ([Params](./core-params.md)).

### Filter Q

`Q` has a different unit for each filter `type`: decibels for `lowpass` and `highpass`, a linear quality factor for `bandpass`, `notch`, `allpass` and `peaking`, and nothing for shelves. The details are on `FilterOptions.Q` in the Reference. For a crossover, use two Butterworth stages: `rolloff: -24` with `Q: -3.0103`. A `lowpass` and a `highpass` at the same `frequency` then sum flat, as in [Three-band isolator with kill](#three-band-isolator-with-kill).

### Filter frequency response

`getFrequencyResponse` fills magnitude and phase arrays for a standalone [EQ editor](./widgets.md#spectrum-and-eq-editor). Its units are on the method in the Reference.

### Three-band isolator with kill

A DJ-style low, mid and high isolator cannot be built from [`Equalizer`](#parametric-equalizer): its bands are peaking filters that stop at ±24 dB, so no band can be removed completely. Split the signal with Linkwitz-Riley crossovers instead (a `Filter` pair with `rolloff: -24` and `Q` of −3.0103 dB, see [Filter Q](#filter-q)), put a `GainNode` on each band, and kill a band by setting its gain to 0.

```typescript
import { Filter } from "@audiorective/effects";

function createIsolator(ctx: BaseAudioContext, lowHz = 250, highHz = 2500) {
  const BUTTERWORTH_DB = 20 * Math.log10(Math.SQRT1_2); // lowpass/highpass Q in dB; two stages in series make an LR4 corner
  const lr4 = (type: "lowpass" | "highpass", frequency: number) => new Filter(ctx, { type, frequency, rolloff: -24, Q: BUTTERWORTH_DB });

  const input = new GainNode(ctx);
  const output = new GainNode(ctx);
  const gains = { low: new GainNode(ctx), mid: new GainNode(ctx), high: new GainNode(ctx) };

  const belowHigh = lr4("lowpass", highHz);
  const high = lr4("highpass", highHz);
  const low = lr4("lowpass", lowHz);
  const mid = lr4("highpass", lowHz);
  // the high band never crosses the low split, so give it that crossover's phase shift: a 2nd-order allpass at the same corner
  const align = new Filter(ctx, { type: "allpass", frequency: lowHz, Q: Math.SQRT1_2 });

  input.connect(belowHigh.input);
  input.connect(high.input);
  belowHigh.output.connect(low.input);
  belowHigh.output.connect(mid.input);
  high.output.connect(align.input);
  low.output.connect(gains.low).connect(output);
  mid.output.connect(gains.mid).connect(output);
  align.output.connect(gains.high).connect(output);

  return { input, output, gains, dispose: () => [belowHigh, high, low, mid, align].forEach((f) => f.dispose()) };
}

declare const ctx: AudioContext;
declare const source: AudioNode;

const iso = createIsolator(ctx);
source.connect(iso.input);
iso.output.connect(ctx.destination);

iso.gains.low.gain.setTargetAtTime(0, ctx.currentTime, 0.005); // kill the lows (a short ramp avoids a click)
iso.gains.mid.gain.value = 0.5; // −6 dB; any gain from 0 up works as a fader
```

With all three gains at 1 the sum is flat within 0.1 dB from 40 Hz to 10 kHz. A kill removes at least 50 dB at the centre of the low or high band and at least 30 dB at the centre of the mid band. `packages/effects/tests/isolator.test.ts` mirrors this recipe.

### Frequency-coloured waveform

A DJ waveform that shows where the energy sits (bass blue, mids amber, highs white) is the [isolator](#three-band-isolator-with-kill) run offline, one band per output channel, then [`summarizePeaks`](core-pcm.md#pcm-peak-summaries) on each channel. No analysis package is involved, and the layers match the mixer EQ: what the LOW kill removes is the blue layer.

```typescript
import { summarizePeaks } from "@audiorective/core/peaks";

declare function createIsolator(ctx: BaseAudioContext): {
  input: AudioNode;
  gains: { low: GainNode; mid: GainNode; high: GainNode };
  dispose(): void;
};

async function bandRms(buffer: AudioBuffer, framesPerPeak = 128): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext({ numberOfChannels: 3, length: buffer.length, sampleRate: buffer.sampleRate });
  const source = new AudioBufferSourceNode(ctx, { buffer });
  const iso = createIsolator(ctx);
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 3 }); // each merger input is mono: a band arrives as its downmix
  source.connect(iso.input);
  iso.gains.low.connect(merger, 0, 0);
  iso.gains.mid.connect(merger, 0, 1);
  iso.gains.high.connect(merger, 0, 2);
  merger.connect(ctx.destination);
  source.start();
  const rendered = await ctx.startRendering();
  iso.dispose();
  return [0, 1, 2].map((b) => summarizePeaks({ channels: [rendered.getChannelData(b)], sampleRate: rendered.sampleRate }, { framesPerPeak }).rms);
}
```

Draw the three `rms` arrays as layers, low at the back. Scale each band by its own loudest bin, because the high band carries far less energy than the bass.

### Parametric equalizer

`Equalizer` chains peaking `Filter` bands behind one `wet` mix. Each band has a center `frequency`, a `gain` and a `q`. The band controls are schedulable params, found in `equalizer.bands` and in `equalizer.params` as `band<i>Frequency`, `band<i>Gain` and `band<i>Q`. `setBands()` updates an existing bank with the same number of bands; a different count needs a new equalizer.

```ts
import { Equalizer } from "@audiorective/effects";

const eq = new Equalizer(context, {
  bands: [
    { frequency: 250, gain: -3, q: 0.7 },
    { frequency: 1000, gain: 6, q: 1 },
    { frequency: 4000, gain: 0, q: 0.8 },
  ],
});
source.connect(eq.input);
eq.output.connect(context.destination);
```

`getFrequencyResponse` works with [mountEqEditor](./widgets.md#spectrum-and-eq-editor).

### Notes on individual effects

Each effect's behavior is on its entry in the [Reference](./effects-reference.md#reference). The sections below cover the effects that need more than that: [Delays](#delays-feedbackdelay-and-pingpongdelay), [BitCrusher](#bitcrusher), [AutoWah](#autowah), [Chorus and Phaser](#chorus-and-phaser), [Vibrato](#vibrato), [Distortion](#distortion-curve-and-oversampling), [PitchShift](./effects-pitch.md#pitchshift-engines), [Reverb](#reverb), [Compressor and Limiter](#compressor-and-limiter) and [Ducker](#ducker).

## Delays: FeedbackDelay and PingPongDelay

`FeedbackDelay` is an echo: repeats `delayTime` apart, each `feedback` times the level of the one before. `PingPongDelay` is the same line cross-fed between the channels, so the repeats alternate left and right. Both run in an AudioWorklet. Await `ready` before an offline render.

```typescript
import { FeedbackDelay, PingPongDelay } from "@audiorective/effects";

const echo = new FeedbackDelay(ctx, { delayTime: 0.38, feedback: 0.45, tone: 4000, wet: 0.3 });
guitar.connect(echo.input);
echo.output.connect(ctx.destination);
await echo.ready; // the worklet module is loading; until then only the dry share passes

echo.params.delayTime.value = 0.5; // the line glides: the repeats bend in pitch and never click
echo.params.feedback.value = 0.7; // smooths over 10 ms
echo.params.tone.value = 1200; // each pass through the loop gets darker
```

## BitCrusher

`BitCrusher` reduces bit depth (`bits`) and sample rate (`downsample`), in an AudioWorklet.

```typescript
import { BitCrusher } from "@audiorective/effects";

const crush = new BitCrusher(ctx, { bits: 6, downsample: 3, wet: 0.7 });
synth.connect(crush.input);
crush.output.connect(ctx.destination);
await crush.ready;
crush.params.bits.value = 4; // the grid glides over about 10 ms
crush.params.downsample.value = 8; // a whole number of frames; fractions hold for 8 or 9 frames in turn
```

## AutoWah

`AutoWah` follows the loudness of what it hears and moves a filter with it: a pick opens the filter within the `attack` time, and it closes again over the `release` time.

```typescript
import { AutoWah } from "@audiorective/effects";

const wah = new AutoWah(ctx, { sensitivity: 0.5, baseFrequency: 250, octaves: 3, attack: 0.01, release: 0.3, Q: 5, wet: 0.8 });
guitar.connect(wah.input);
wah.output.connect(ctx.destination);
await wah.ready;
wah.params.sensitivity.value = 0.8; // plays harder, opens further
wah.params.release.value = 0.5; // half a second to close
```

## Chorus and Phaser

Use `Chorus` to thicken a voice or guitar. Keep some dry signal so the two copies play together. Use `Phaser` to sweep notches through the spectrum. Raise its feedback for a more pronounced sweep. Start with a low listening level because feedback can increase the output.

```typescript
import { Chorus, Phaser } from "@audiorective/effects";

const chorus = new Chorus(ctx, { rate: 1.5, depth: 3, wet: 0.35 });
const phaser = new Phaser(ctx, { frequency: 0.6, feedback: 0.25, wet: 0.5 });
chorus.output.connect(phaser.input);
phaser.output.connect(ctx.destination);
chorus.params.depth.linearRampToValueAtTime(5, ctx.currentTime + 2);
phaser.params.feedback.value = 0; // keep the moving notches, remove the return
```

Connect your source to `chorus.input`. Call `dispose()` on both effects when the instrument closes. To let an editable board own their connections and cleanup, put them in an `EffectChain` instead.

## Vibrato

`Vibrato` moves the pitch up and down. `depth` is in cents and stays right when `rate` changes. Use the full `wet` of 1 for a clean vibrato, because a partial `wet` mixes the pitch-moving copy with the dry one and they beat.

```typescript
import { Vibrato } from "@audiorective/effects";

const vibrato = new Vibrato(ctx, { rate: 5, depth: 30 });
guitar.connect(vibrato.input);
vibrato.output.connect(ctx.destination);
await vibrato.ready;
vibrato.params.rate.value = 7; // the depth stays 30 cents
vibrato.params.depth.value = 60; // glides over about 10 ms; the LFO phase never jumps
```

## Distortion: curve and oversampling

`Distortion` is a waveshaper: `distortion` is the drive, `curve` the transfer function and `oversample` how much it is band-limited against aliasing. Each option is described on `DistortionOptions` in the Reference.

```typescript
import { Distortion } from "@audiorective/effects";

// A tape-style asymmetric saturation: the offset adds even harmonics.
const tape = new Distortion(ctx, {
  distortion: 0.5,
  curve: (x) => Math.tanh(1.5 * x + 0.2) - Math.tanh(0.2),
  oversample: "4x",
});
await tape.ready; // the oversampled shaper loads an AudioWorklet module
```

Inputs are clamped to ±1, also at `distortion: 0`. A signal that peaks above 1 is flattened, so lower the level before the effect or use a custom `curve` that covers the range.

<a id="distortion-level"></a>**Level.** The default curve lifts a quiet signal, so a drive control on a fixed-level source changes loudness, not only tone. Gain of the fundamental of a 441 Hz sine (output component over input amplitude, dB; offline render, native path, 44.1 kHz; pinned in `packages/effects/tests/distortion-idle.browser.test.ts`):

| input peak | `0` | `0.1` | `0.27` | `0.4` (default) | `0.6` | `1`   |
| ---------- | --- | ----- | ------ | --------------- | ----- | ----- |
| 0.05       | 0   | +11.3 | +17.0  | +19.1           | +21.0 | +23.1 |
| 0.229      | 0   | +8.3  | +11.3  | +12.2           | +12.9 | +13.6 |
| 0.5        | 0   | +5.2  | +6.6   | +7.0            | +7.3  | +7.6  |
| 1          | 0   | +1.3  | +1.7   | +1.8            | +1.9  | +2.0  |

A level that must stay put needs a gain after the `Distortion` that the app sets from `distortion`. The `"2x"` and `"4x"` paths and a custom `curve` follow their own curves.

Pick `oversample` by what you can spend. `"none"` costs no CPU or latency, `"2x"` is the cheap middle, and `"4x"` suits a high-gain preamp. The strongest component that is not a harmonic of a 3 kHz sine through the default curve at `distortion = 1` (44.1 kHz, offline render in Chromium; asserted in `packages/effects/tests/distortion-oversample.test.ts`):

| `oversample` | Latency, samples | Alias level |
| ------------ | ---------------- | ----------- |
| `"none"`     | 0                | -21.7 dB    |
| `"2x"`       | 11               | -34.6 dB    |
| `"4x"`       | 19               | -47.0 dB    |

A guitar preamp: a custom curve at 4x, a dry DI track in parallel, and the engine lining the two up with the preamp's declared latency instead of a guessed delay:

```typescript
import { defineGraph } from "@audiorective/core";
import { Distortion, Filter } from "@audiorective/effects";

declare const guitar: AudioNode; // the live guitar input
declare const diRecorder: AudioNode; // the clean DI track
declare const ampRecorder: AudioNode; // the amp track

const preamp = new Distortion(ctx, {
  distortion: 0.8,
  curve: (x) => Math.tanh(3 * x + 0.1) - Math.tanh(0.1),
  oversample: "4x",
});
const cabinet = new Filter(ctx, { type: "lowpass", frequency: 5000 });
await preamp.ready;

defineGraph(
  () => [
    [guitar, preamp],
    [preamp, cabinet],
    [cabinet, ampRecorder],
    [guitar, diRecorder], // parallel dry path: delayed by preamp.latency.value (19) samples so both recordings line up
  ],
  { context: ctx },
);
```

## Reverb

`Reverb` is a convolution reverb that needs no impulse-response file: it generates one from `decay`. `reverbImpulse(decay, sampleRate)` returns the same samples on every machine, so a live context, an `OfflineAudioContext` render and another app agree. `params.decay` is not automatable, but a knob can bind to it directly. `params.preDelay` ramps like any other param.

```typescript
import { Reverb } from "@audiorective/effects";

const reverb = new Reverb(ctx, { decay: 2.5, preDelay: 0.03, wet: 0.3 });
source.connect(reverb.input);
reverb.output.connect(ctx.destination);
reverb.params.preDelay.linearRampToValueAtTime(0.1, ctx.currentTime + 1); // audio-rate
reverb.params.decay.value = 4; // builds a new impulse response and crossfades to it
```

## Compressor and Limiter

`Compressor` and `Limiter` share one worklet core. Use `Limiter` as a brickwall ceiling on a master and `Compressor` for dynamics. `Compressor` also takes an external key: with `external: true`, the detector follows the signal connected to `compressor.keyInputs.sidechain` (a kick that pumps a pad). Both expose `cells.reduction`, the gain reduction in dB, for a meter. Await `ready` before you schedule automation on their params, because automation scheduled earlier is not carried over.

```typescript
import { Compressor, Limiter } from "@audiorective/effects";

const comp = new Compressor(ctx, { threshold: -24, ratio: 4, attack: 0.003, release: 0.25 });
const limiter = new Limiter(ctx, { threshold: -1 });
await Promise.all([comp.ready, limiter.ready]);

source.connect(comp.input);
comp.output.connect(limiter.input);
limiter.output.connect(ctx.destination);

meterEl.textContent = `${limiter.cells.reduction.value.toFixed(1)} dB`;
```

## Ducker

`Ducker` lowers its audio by `depth` dB while a second signal, the sidechain, is above `threshold`: a music bed under a voice, a pad under a kick. Connect the trigger into `ducker.sidechain`. It only triggers and never reaches the output, so the voice goes to the speakers by its own path.

```typescript
import { Ducker } from "@audiorective/effects";

const ducker = new Ducker(ctx, { depth: 8, attack: 0.01, release: 0.3, threshold: -30 });
music.connect(ducker.input);
ducker.output.connect(ctx.destination);
mic.connect(ducker.sidechain); // keys the ducking
mic.connect(ctx.destination); // the voice itself, unchanged

const stopMeter = ducker.cells.reduction.subscribe(
  (db) => {
    duckingEl.textContent = `${db.toFixed(1)} dB`;
  },
  { immediate: true },
);
ducker.params.bypass.value = true; // auto-duck off: audio and meter recover together
// On teardown: stopMeter(); ducker.dispose();
```

`cells.reduction` is the actual output attenuation, including the wet/dry mix and the bypass fade, so read or subscribe to it and do not substitute `0` when the bypass changes. A DAW track's [sidechain](./daw-mixing.md#sidechains-between-tracks) connects to the effect's `keyInputs`.
