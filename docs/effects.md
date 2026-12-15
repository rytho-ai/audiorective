---
title: Effects
---

Live audio effects, a mixer strip with send buses, an editable effect chain and an offline time-stretcher, all built on `@audiorective/core`. The [Reference](#reference) at the end lists every class, option, param and cell.

## Install

```bash
pnpm add @audiorective/effects
```

## The contract

Every live effect extends `Effect`, an `AudioProcessor` with stable `input` and `output` gain nodes, so it drops into `defineGraph` or `connect()` like any processor. Each one has:

- `params.wet`, a linear dry/wet crossfade (default `1`), and `params.bypass`, which fades the effect out and keeps its settings.
- `cells.status`, `cells.error` and `ready`, for effects that load a worklet, an impulse response or a WASM engine. Until the status is `"ready"` only the dry share `1 − wet` passes, so a fully wet send return is silent.
- A latency in samples. The dry path is delay-compensated to match the wet arm.

Continuous controls are `SchedulableParam`s, and a write to one smooths over 10 ms, so a dragged slider never clicks. Live effects take a `BaseAudioContext`, so the same code runs live or through [`renderOffline`](#offline-export). [`TimeStretch`](#timestretch) is not an effect: it has no nodes, no context and no `wet`.

## Writing your own effect

A custom effect extends `Effect` and passes `super()` a build callback. The callback creates the wet arm's nodes and returns them with the params: `{ input, output, params, cells?, latency?, loading? }`. Create every node through `own(node)`, so `dispose()` stops and disconnects it and the subclass needs no `dispose()` of its own. The callback also gets the `AudioProcessor` helpers (`param`, `schedulableParam`, `cell`, `worklet`). Set `static type` to the name `EffectChain.toJSON()` should write.

Declare `latency` when the arm delays the signal, and the effect delays the dry path to match. If the arm loads asynchronously, return `loading: true` and call `this.track(promise)` once.

A `min` or `max` on a param is a hint for a UI, not a limit ([Params](./core-params.md)). To refuse a bad value, give the param a `validate`. To bring a value into a safe range for a node, clamp in the `bind.map` or `bind.set` that feeds it.

```typescript
import type { SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "@audiorective/effects";

/** A slow vibrato: an LFO moves a short delay. `rate` (Hz) and `depth` (seconds) are continuous params bound to native AudioParams. */
class Wobble extends Effect<{ rate: SchedulableParam; depth: SchedulableParam }> {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    super(
      ctx,
      ({ param, own }) => {
        const delay = own(new DelayNode(ctx, { delayTime: 0.01, maxDelayTime: 0.1 }));
        const lfo = own(new OscillatorNode(ctx, { frequency: 2 }));
        const depth = own(new GainNode(ctx, { gain: 0.003 }));
        lfo.connect(depth).connect(delay.delayTime);
        lfo.start();
        return {
          input: delay, // the wet arm: what `wet` blends with the dry input
          output: delay,
          params: {
            rate: param({ default: 2, bind: lfo.frequency, min: 0.1, max: 12 }),
            depth: param({ default: 0.003, bind: depth.gain, min: 0, max: 0.009 }),
          },
        };
      },
      opts, // { wet?, bypass? }
    );
  }
}

/** A wet arm of plain nodes that delays by 256 frames declares it, so the dry path is delayed to match and bypass does not shift the sound. */
class Lookahead extends Effect {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    super(
      ctx,
      ({ own }) => {
        const delay = own(new DelayNode(ctx, { delayTime: 256 / ctx.sampleRate, maxDelayTime: 1 }));
        return { input: delay, output: delay, latency: 256 };
      },
      opts,
    );
  }
}

const audioContext = new AudioContext();
const wobble = new Wobble(audioContext, { wet: 0.5 });
wobble.params.rate.value = 5; // smoothed over 10 ms like the built-in effects
wobble.params.bypass.value = true; // fades to the dry input; settings stay
const lookahead = new Lookahead(audioContext);
wobble.dispose(); // stops the LFO and disconnects every node the callback passed to own()
```

The same class can be a track insert in a DAW `Project`: see [custom effects](./daw-mixing.md#custom-effects).

### An effect that runs on the audio thread

When the sound needs per-sample code that no built-in node provides, put it in an AudioWorklet. The built-in `BitCrusher`, `FeedbackDelay`, `AutoWah` and `Vibrato` are written this way. This bit crusher has `bits` (1 to 16) and `rate` (Hz, sample-and-hold) params. The pieces:

- **Register before you construct the node.** `registerWorklet(ctx, name, source)` takes the processor as a JavaScript string and loads it once per context. The module is not there yet when the constructor returns, so create the `AudioWorkletNode` when the promise resolves.
- **Wrap the node in an `AudioProcessor` that declares its latency.** A worklet node never joins the latency graph, so the wrapper states it (`latency: 0` here). Its `input` and `output` are the wet arm.
- **Mute the wet arm until the module is there.** `loading: true` plus `this.track(readyPromise)`.
- **Bind params to the node's `AudioParam`s.** The wrapper makes `schedulableParam`s at once, so `bits` and `rate` can be set before loading. `rebind` points them at `node.parameters` when the node exists.
- **Derive hold state from `currentFrame`.** State derived from a running counter drifts between renders, and two offline renders of the same song would differ.

```typescript
import { AudioProcessor, registerWorklet, type SchedulableParam } from "@audiorective/core";
import { Effect, type EffectOptions } from "@audiorective/effects";

const CRUSHER_NAME = "crusher";
// Plain JavaScript that runs on the audio thread. `currentFrame` and `sampleRate` are worklet globals.
const CRUSHER_SOURCE = `
class CrusherProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "bits", defaultValue: 8, minValue: 1, maxValue: 16, automationRate: "k-rate" },
      { name: "rate", defaultValue: 11025, minValue: 100, maxValue: 48000, automationRate: "k-rate" },
    ];
  }
  constructor() {
    super();
    this.held = [0, 0];
    this.lastPeriod = -1;
    this.done = false;
    this.port.onmessage = () => { this.done = true; };
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const steps = Math.pow(2, parameters.bits[0] - 1);
    const period = sampleRate / parameters.rate[0]; // frames each held sample lasts
    for (let i = 0; i < output[0].length; i++) {
      // The hold position comes from the frame number, not a running counter, so every render starts the same way.
      const slot = Math.floor((currentFrame + i) / period);
      const fresh = slot !== this.lastPeriod;
      this.lastPeriod = slot;
      for (let c = 0; c < output.length; c++) {
        if (fresh) this.held[c] = Math.round((input[c] ? input[c][i] : 0) * steps) / steps;
        output[c][i] = this.held[c];
      }
    }
    return !this.done;
  }
}
registerProcessor("crusher", CrusherProcessor);
`;

type CrusherParams = { bits: SchedulableParam; rate: SchedulableParam };

/** An `AudioWorkletNode` has unknowable latency, so the graph cannot wire it directly: this processor wraps it and declares `latency: 0`. */
class CrusherCore extends AudioProcessor<CrusherParams> {
  readonly ready: Promise<void>;
  private readonly gate = new GainNode(this.context);
  private readonly sink = new GainNode(this.context);
  private node: AudioWorkletNode | null = null;
  private disposed = false;

  constructor(ctx: BaseAudioContext) {
    super(ctx, ({ schedulableParam }) => ({
      params: {
        bits: schedulableParam({ default: 8, min: 1, max: 16 }),
        rate: schedulableParam({ default: 11025, min: 100, max: 48000 }),
      },
      latency: 0,
    }));
    // Registered once per context; a second effect on the same context shares the load.
    this.ready = registerWorklet(ctx, CRUSHER_NAME, CRUSHER_SOURCE).then(() => {
      if (this.disposed) return;
      const node = new AudioWorkletNode(ctx, CRUSHER_NAME, { outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
      // TypeScript's AudioParamMap only declares forEach; at runtime it is a ReadonlyMap.
      const nodeParams = node.parameters as unknown as ReadonlyMap<string, AudioParam>;
      this.params.bits.rebind(nodeParams.get("bits")!);
      this.params.rate.rebind(nodeParams.get("rate")!);
      this.gate.connect(node).connect(this.sink);
      this.node = node;
    });
    this.ready.catch(() => {}); // the Effect reports the failure through `cells.error`
  }

  override get input(): GainNode {
    return this.gate;
  }

  get output(): GainNode {
    return this.sink;
  }

  override dispose(): void {
    this.disposed = true;
    this.node?.port.postMessage("dispose"); // lets process() return false so the node can be collected
    this.node?.disconnect();
    super.dispose();
  }
}

/** Bit crusher: `bits` (1 to 16) is the resolution, `rate` (Hz) how often the signal is sampled and held. */
export class Crusher extends Effect<CrusherParams> {
  static override readonly type: string = "Crusher";
  private readonly core: CrusherCore;

  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    const core = new CrusherCore(ctx);
    // `loading: true` mutes the wet arm until `track()` settles; the dry share stays at 1 - wet.
    super(ctx, { input: core, output: core, loading: true }, () => ({ params: { ...core.params }, cells: {} }), opts);
    this.core = core;
    this.track(core.ready);
  }

  override dispose(): void {
    this.core.dispose();
    super.dispose();
  }
}
```

`packages/effects/tests/worklet-effect-example.browser.test.ts` runs this code in an `OfflineAudioContext`.

To use it on a DAW track, wrap it in an effect definition ([custom effects](./daw-mixing.md#custom-effects)):

```typescript
import { Project, defineEffect } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";
import type { SchedulableParam } from "@audiorective/core";
import type { Effect, EffectOptions } from "@audiorective/effects";

/** The `Crusher` class from the example above. */
declare class Crusher extends Effect<{ bits: SchedulableParam; rate: SchedulableParam }> {
  constructor(ctx: BaseAudioContext, opts?: EffectOptions);
}

const crusher = defineEffect({
  id: "myapp.crusher",
  name: "Bit crusher",
  parameters: [
    { id: "bits", name: "Bits", min: 1, max: 16, default: 8, step: 1 },
    { id: "rate", name: "Rate", min: 100, max: 48000, default: 11025, unit: "Hz" },
  ],
  create: (context) => new Crusher(context),
});

const song = new Project({ bpm: 120 });
const drums = song.addTrack("Drums", "audio");
song.setTrackEffects(drums.id, [crusher.slot({ id: "crush", wet: 0.6, values: { bits: 5, rate: 8000 } })]);

const live = await Workspace.create(audioContext, song, { effects: [crusher] });
```

The same effect without the wrapper `AudioProcessor`, in the build-callback form that the built-in `BitCrusher` uses. The callback returns `loading: true` before the module is loaded, and makes the node through `own` once `registerWorklet` resolves. A flag set by an owned `{ dispose }` object stops a node that would arrive after `dispose()`.

```typescript
import { registerWorklet } from "@audiorective/core";
import { Effect, type EffectOptions } from "@audiorective/effects";
import type { SchedulableParam } from "@audiorective/core";

declare const CRUSHER_SOURCE: string; // the processor source from above, registered as "crusher"

class Crusher2 extends Effect<{ bits: SchedulableParam; rate: SchedulableParam }> {
  constructor(ctx: BaseAudioContext, opts: EffectOptions = {}) {
    let loaded!: Promise<void>; // set inside the callback, handed to `track()` once `this` exists
    super(
      ctx,
      ({ schedulableParam, own }) => {
        const gate = own(new GainNode(ctx));
        const sink = own(new GainNode(ctx));
        const params = { bits: schedulableParam({ default: 8, min: 1, max: 16 }), rate: schedulableParam({ default: 11025, min: 100, max: 48000 }) };
        let gone = false;
        own({ dispose: () => (gone = true) });
        loaded = registerWorklet(ctx, "crusher", CRUSHER_SOURCE).then(() => {
          if (gone) return;
          const node = own(new AudioWorkletNode(ctx, "crusher", { outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" }));
          const nodeParams = node.parameters as unknown as ReadonlyMap<string, AudioParam>;
          params.bits.rebind(nodeParams.get("bits")!);
          params.rate.rebind(nodeParams.get("rate")!);
          gate.connect(node).connect(sink);
        });
        return { input: gate, output: sink, params, loading: true, latency: 0 };
      },
      opts,
    );
    this.track(loaded);
  }
}
```

## Effects

| Class              | Use it for                                      |
| ------------------ | ----------------------------------------------- |
| `Filter`           | Low-pass, high-pass, band-pass, shelf and notch |
| `Equalizer`        | A bank of peaking bands                         |
| `Distortion`       | Waveshaping, with optional oversampling         |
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

Options, params, cells and latency of each effect are in the [Reference](#reference).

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

With all three gains at 1 the sum is flat within 0.1 dB from 40 Hz to 10 kHz. A kill removes at least 50 dB at the centre of the low or high band and at least 30 dB at the centre of the mid band, and the bands that stay on lose under 1.5 dB at their centres (250 Hz and 2.5 kHz corners). The mid band is two corners wide, so its kill is the shallowest. `packages/effects/tests/isolator.test.ts` mirrors this recipe.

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

Each effect's behavior is on its entry in the [Reference](#reference). The sections below cover the effects that need more than that: [Delays](#delays-feedbackdelay-and-pingpongdelay), [BitCrusher](#bitcrusher), [AutoWah](#autowah), [Vibrato](#vibrato), [Distortion](#distortion-curve-and-oversampling), [PitchShift](#pitchshift-engines), [Reverb](#reverb), [Compressor and Limiter](#compressor-and-limiter) and [Ducker](#ducker).

## Delays: FeedbackDelay and PingPongDelay

`FeedbackDelay` is an echo: repeats `delayTime` apart, each `feedback` times the level of the one before. `PingPongDelay` is the same line cross-fed between the channels, so the repeats alternate left and right. Both run their delay line in an AudioWorklet, because a native `DelayNode` inside a feedback loop adds a render quantum (128 samples) on every pass. The worklet keeps every repeat exactly `delayTime` after the one before. Await `ready` before an offline render.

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

How low the aliasing goes depends on the curve and the drive. A smooth curve at moderate drive reaches -60 dB at `"4x"`.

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

## PitchShift engines

`PitchShift` has one param, `pitch` in semitones, over two engines chosen with `engine`. `"granular"` (default) is two crossfaded delay lines of native nodes: it needs no setup, works offline and has a fixed latency of half `windowSize`. `"stretch"` is Signalsmith Stretch, a WASM worklet with formant handling. It needs the optional peer `signalsmith-stretch` and is silent until `ready`. `pitch` is a plain `Param`, not a `SchedulableParam`: set `pitch.value` from the main thread, and do not expect ramps on it.

```typescript
import { PitchShift } from "@audiorective/effects";

// low-latency, for a tight pad chain
const pad = new PitchShift(ctx, { engine: "granular", pitch: 7, windowSize: 0.02 });

// quality, for a one-shot export
const stretch = new PitchShift(ctx, { engine: "stretch", pitch: -5, stretch: { blockMs: 80 } });
await stretch.ready;
console.log(stretch.latency.value); // samples, known only after `ready`
```

### Stretch accuracy

The stretch engine realises the requested `pitch` only to within a fraction of its analysis bin, which is `1 / blockMs` wide (25 Hz at 40 ms, 12.5 Hz at 80 ms). The error shrinks with a longer block.

Error in cents (realised minus requested, so positive means sharp) of a 266 Hz tone shifted through `PitchShift`, offline at 48 kHz. "Harmonic" is 24 partials at 1/h:

| `blockMs` | latency | sine +30 c | sine -50 c | harmonic +30 c | harmonic -50 c |
| --------- | ------- | ---------- | ---------- | -------------- | -------------- |
| 20        | 20 ms   | -1.8       | +35.0      | -0.7           | +26.0          |
| 40        | 40 ms   | +0.5       | +26.2      | +0.9           | +25.9          |
| 80        | 80 ms   | +6.6       | +5.2       | +6.7           | +5.0           |

A -50 cent request at 40 ms lands near -24 cents: half corrected. Over fundamentals of 130, 196, 266, 330 and 440 Hz and eight shifts from 0.3 to 3.4 semitones, up and down, the typical and worst absolute error per block, in cents, is:

| `blockMs` | sine, mean / max | harmonic, mean / max |
| --------- | ---------------- | -------------------- |
| 20        | 27.9 / 102.3     | 33.8 / 127.0         |
| 30        | 19.5 / 74.2      | 24.2 / 121.7         |
| 40        | 14.9 / 54.0      | 16.2 / 57.0          |
| 60        | 9.9 / 34.8       | 9.6 / 30.9           |
| 80        | 6.8 / 27.0       | 6.8 / 26.7           |
| 120       | 5.6 / 19.4       | 5.6 / 18.6           |

Choose `blockMs` by tolerance: 40 ms is enough for a few tens of cents, and each extra 40 ms of block is 40 ms more delay in a live monitor. A held, nearly pure tone needs 80 ms. `packages/effects/tests/pitchShiftStretchAccuracy.browser.test.ts` pins the 266 Hz table, and `VITE_ACCURACY_SWEEP=<blockMs>:<sine|harmonic>` runs the sweep.

## TimeStretch

`TimeStretch` renders pitch-preserving duration and timing changes: an `AudioBuffer` in, an `AudioBuffer` out. Import `@audiorective/effects/time-stretch` to avoid loading the live effects. Choose the engine at `load`:

- **Signalsmith** (default, MIT): `await TimeStretch.load()`. It needs the optional peer `signalsmith-stretch` and no WASM file.
- **Rubber Band** (GPL): `await TimeStretch.load({ wasmUrl })`. The package ships no Rubber Band WASM; you host a `rubberband-wasm3.3` C-ABI build and pass its URL.

The Signalsmith engine does not limit its output, so a full-scale input can come back peaking above 1. Lower the gain (a `-3 dB` `GainNode` or a `Limiter`) before you play or encode the result at full scale.

```typescript
import { TimeStretch } from "@audiorective/effects/time-stretch";

const stretch = await TimeStretch.load(); // Signalsmith; Rubber Band: load({ wasmUrl: "/wasm/rubberband.wasm" })
try {
  // a 92 BPM loop at project tempo 120: ratio = fromBpm / toBpm
  const stretched = await stretch.process(loop, { ratio: 92 / 120, loop: true, signal });
  source.buffer = stretched;
  source.loop = true;
} finally {
  stretch.dispose();
}
```

`ratio` is output length divided by input length, so a tempo change from `fromBpm` to `toBpm` is `ratio = fromBpm / toBpm`. `loop: true` treats the input as one loop cycle, and `anchors` move transients locally; both are described on `TimeStretchOptions`. Every cancellation rejects with an `AbortError`, so `if (error.name === "AbortError") return;` is the whole cancellation check.

Where a stretcher plugs in:

- A DAW clip edit: [pitch-preserving clip stretch](./daw-arrange.md#pitch-preserving-clip-stretch).
- Audio that another DAW stretched: [stretched audio from another DAW](./daw-arrange.md#stretched-audio-from-another-daw).
- A `WavePlayer`: [WavePlayer composition](./player.md#compose-offline-stretch-and-a-selector).

## Reverb

`Reverb` is a convolution reverb that needs no impulse-response file: it generates one from `decay`. `reverbImpulse(decay, sampleRate)` returns the same samples on every machine, so a live context, an `OfflineAudioContext` render and another app agree. `params.decay` is not automatable, but a write no longer clicks, so a knob can bind to it directly. `params.preDelay` ramps like any other param.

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

`cells.reduction` is the actual output attenuation, including the wet/dry mix and the bypass fade: read or subscribe to it, and do not substitute `0` when the bypass changes. A DAW track's [sidechain](./daw-mixing.md#sidechains-between-tracks) connects to the effect's `keyInputs`.

## Channel and SendBus

`Channel` is a mixer strip: gain, pan, mute, an output gate and a level meter. `channel.send(bus, name, gain?)` taps it into a named receive point of a `SendBus` and returns a `Send`. Keep the `Send`: it is the only handle to change that send later. Create receive points with `bus.define(name)` and read them back with `bus.receive(name)`, which is a processor, so `bus.receive("hall").connect(reverb)` works like any `connect`. `Channel` gain is linear, not dB: convert with the recipe below.

Use processor `connect()` throughout a mixer that uses `Channel.send()`, including the upstream inserts and return routes. A separate `defineGraph()` solves only its own edges and cannot see a send's upstream arrival, so mixing the two across a send boundary can misalign tracks.

#### Recipe: decibels and linear gain

Both conversions are one line of arithmetic. Decide what a non-positive gain means in your app; this version reads it as silence:

```typescript
const dbToGain = (db: number): number => 10 ** (db / 20);
const gainToDb = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

dbToGain(-6); // 0.501
gainToDb(0.5); // -6.02
```

An FX chain, with five inserts in series, two sends to shared buses and a master limiter, composes with processor connections:

```typescript
import { AudioProcessor } from "@audiorective/core";
import { Channel, SendBus, Filter, Compressor, Distortion, Phaser, PingPongDelay, Limiter } from "@audiorective/effects";

const dbToGain = (db: number): number => 10 ** (db / 20);

class FxChain extends AudioProcessor<{}, {}> {
  private readonly _output: GainNode;
  readonly channel: Channel;
  readonly bus: SendBus;

  constructor(ctx: BaseAudioContext) {
    const output = new GainNode(ctx);
    const bus = new SendBus(ctx);
    bus.define("delay");
    bus.define("hall");

    const channel = new Channel(ctx, { gain: dbToGain(-6) });
    const filter = new Filter(ctx, { frequency: 400, type: "highpass" });
    const comp = new Compressor(ctx, { threshold: -18, ratio: 3 });
    const drive = new Distortion(ctx, { distortion: 0.2 });
    const phaser = new Phaser(ctx, { frequency: 0.3 });
    const master = new Limiter(ctx, { threshold: -1 });
    const delayFx = new PingPongDelay(ctx, { delayTime: 0.3, feedback: 0.35 });
    const hallFx = new Filter(ctx, { frequency: 3000, type: "lowpass" }); // stand-in for a reverb IR chain

    super(ctx, () => ({ params: {}, cells: {} }));
    this._output = output;
    this.channel = channel;
    this.bus = bus;

    channel.send(bus, "delay", 0.25);
    channel.send(bus, "hall", 0.15);
    bus.receive("delay").connect(delayFx);
    bus.receive("hall").connect(hallFx);

    channel.connect(filter).connect(comp).connect(drive).connect(phaser).connect(master);
    delayFx.connect(master);
    hallFx.connect(master);
    master.connect(output);
  }

  get output(): GainNode {
    return this._output;
  }

  get input(): GainNode {
    return this.channel.input;
  }
}
```

## DJ mixer recipes

A DJ mixer is a few lines of app maths over the pieces above: a `Channel` per deck, a send bus for shared effects and plain gains. Each recipe takes a `BaseAudioContext` and returns what the app keeps.

### Crossfader curves

A crossfader is two gains driven by one position `x` from 0 (all deck A) to 1 (all deck B). Put each gain on a node after the deck's channel, not on the channel fader that the user also moves, and set it with a short `setTargetAtTime` so a moving fader does not click.

```typescript
export type CrossfadeCurve = "linear" | "power" | "cut";

/** Gains for a crossfader at `x` (0 = full A, 1 = full B). */
export function crossfadeGains(x: number, curve: CrossfadeCurve): { a: number; b: number } {
  if (curve === "linear") return { a: 1 - x, b: x }; // -6 dB at the centre: a dip when one deck plays
  if (curve === "power") return { a: Math.cos((x * Math.PI) / 2), b: Math.sin((x * Math.PI) / 2) }; // -3 dB each: constant power for uncorrelated decks
  const knee = 0.08; // cut: full level until 8 % from either end, then a steep fade, for scratching
  return { a: Math.min(1, (1 - x) / knee), b: Math.min(1, x / knee) };
}

export function createCrossfader(ctx: BaseAudioContext) {
  const a = new GainNode(ctx);
  const b = new GainNode(ctx);
  const state = { position: 0.5, curve: "power" as CrossfadeCurve };
  const apply = () => {
    const gains = crossfadeGains(state.position, state.curve);
    a.gain.setTargetAtTime(gains.a, ctx.currentTime, 0.004);
    b.gain.setTargetAtTime(gains.b, ctx.currentTime, 0.004);
  };
  apply();
  return {
    /** connect deck A into `inputA` and deck B into `inputB` */
    inputA: a,
    inputB: b,
    set(position: number, curve = state.curve) {
      state.position = Math.min(1, Math.max(0, position));
      state.curve = curve;
      apply();
    },
  };
}
```

### A timed blend over N bars

A blend moves the crossfader from one end to the other over a number of bars. Convert bars to seconds with the master BPM and drive the position from the audio clock in a frame loop. A loop can be cancelled when the user touches the fader, and it follows the curve you chose.

```typescript
declare const ctx: AudioContext;
declare const crossfader: { set(position: number): void }; // the one from the crossfader recipe: set() writes both gains with a short setTargetAtTime
declare function masterBpm(): number;
declare function onFrame(fn: () => void): () => void;

export interface Blend {
  from: number;
  to: number;
  start: number; // context seconds
  duration: number; // context seconds
}

export function barsToSeconds(bars: number, bpm: number, beatsPerBar = 4): number {
  return (bars * beatsPerBar * 60) / Math.max(40, bpm);
}

/** Start a blend to `to` over `bars` bars at the current master tempo; returns a function that cancels it. */
export function startBlend(from: number, to: number, bars: number): () => void {
  const blend: Blend = { from, to, start: ctx.currentTime, duration: barsToSeconds(bars, masterBpm()) * (Math.abs(to - from) || 1) };
  const stop = onFrame(() => {
    const progress = Math.min(1, (ctx.currentTime - blend.start) / blend.duration);
    crossfader.set(blend.from + (blend.to - blend.from) * progress); // smoothed gains, never `gain.value = …` per frame
    if (progress >= 1) stop();
  });
  return stop;
}

startBlend(0, 1, 16); // A to B over 16 bars of the master tempo
```

Each frame must set the gains with a short `setTargetAtTime` or a ramp, never by assigning `gain.value`: a per-frame step is a staircase at the frame rate and sounds as zipper noise. The duration is fixed when the blend starts, so a tempo change during a blend does not stretch it.

### A delay time that follows the master BPM

Re-apply the delay time whenever the BPM changes: a note value in beats times the seconds per beat. `maxDelay` bounds the longest note value you can ask for at a slow tempo. A change of delay time bends the echoes that are ringing, so apply it on a beat when that matters.

```typescript
import { PingPongDelay } from "@audiorective/effects";

declare const ctx: AudioContext;

const echo = new PingPongDelay(ctx, { delayTime: 0.5, feedback: 0.45, maxDelay: 3 });

/** Call from wherever the master BPM changes (a frame loop that compares to the last value is enough). */
function followTempo(bpm: number, beats = 1): void {
  const seconds = beats * (60 / bpm);
  echo.params.delayTime.value = Math.min(3, seconds); // clamp to maxDelay
}

followTempo(124, 0.75); // a dotted eighth: 0.363 s
```

### Headphone cue: split output

A cue (pre-listen) is a second mix that only the DJ hears. With one stereo output and a splitter cable, put the cue in the left ear and the master in the right: sum the cue sends of the decks that have CUE on, merge two mono signals into one stereo pair and send that to the destination instead of the main output.

```typescript
declare const ctx: AudioContext;
declare const master: AudioNode; // the main mix, post-limiter
declare const cueSends: GainNode[]; // one pre-fader tap per deck, gain 1 when that deck's CUE is on

const cueSum = new GainNode(ctx);
for (const send of cueSends) send.connect(cueSum);

const mono = { channelCount: 1, channelCountMode: "explicit" } as const;
const cueMono = new GainNode(ctx, mono); // downmixes the cue to one channel
const masterMono = new GainNode(ctx, mono);
const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
const splitOut = new GainNode(ctx, { gain: 0 }); // 0 until the split is on
cueSum.connect(cueMono).connect(merger, 0, 0); // left ear: cue
master.connect(masterMono).connect(merger, 0, 1); // right ear: master
merger.connect(splitOut).connect(ctx.destination);

/** Route: the split replaces the main output while it is on. `mainOut` is the gain between the master and the destination. */
declare const mainOut: GainNode;
function setSplit(on: boolean): void {
  mainOut.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.01);
  splitOut.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.01);
}
```

A cue-to-master balance knob is an equal-power pair on the two mono gains (`cos` and `sin` of `mix * PI / 2`, the same maths as the crossfader above).

### Headphone cue: a second output device

With two audio interfaces, keep one `AudioContext` (a second one would not share the first one's clock), send the cue into a `MediaStreamAudioDestinationNode` and play that stream from an `<audio>` element whose output device you choose with `setSinkId`:

```typescript
declare const ctx: AudioContext;
declare const cueLevel: GainNode; // the summed cue

const stream = new MediaStreamAudioDestinationNode(ctx);
cueLevel.connect(stream);

/** Resolves with `null` when the cue plays on `deviceId`, or with the reason it did not (use the split route instead). */
async function routeCueToDevice(deviceId: string): Promise<string | null> {
  const audio = Object.assign(new Audio(), { autoplay: true, srcObject: stream.stream });
  const element = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (!element.setSinkId) return "setSinkId is not available in this browser";
  try {
    await element.setSinkId(deviceId);
    await audio.play();
    return null;
  } catch (error) {
    return String((error as Error).message ?? error);
  }
}
```

`setSinkId` is missing in some browsers. Keep the split route as the fallback, and tell the user why it was used.

### Per-deck effect sends

`channel.send(bus, name, gain)` returns a `Send`. Keep it: `send.params.gain` sets how much of that deck goes to the shared effect, and `send.params.enabled` gates the send without touching its gain, so an effect unit with a target selector is one boolean per deck.

```typescript
import { Channel, SendBus } from "@audiorective/effects";

declare const ctx: AudioContext;

const bus = new SendBus(ctx);
bus.define("fx");
const deckA = new Channel(ctx);
const deckB = new Channel(ctx);
const sends = { A: deckA.send(bus, "fx", 1), B: deckB.send(bus, "fx", 1) };

sends.A.params.enabled.value = true; // deck A feeds the effect
sends.B.params.enabled.value = false; // deck B stays dry
sends.A.params.gain.value = 0.5; // half level; writes smooth over 10 ms
```

## EffectChain

`EffectChain` is an ordered chain of any effects behind stable `input` and `output` nodes, so you can add, remove, reorder and reload effects while audio plays. The chain owns its effects: `remove()` and `dispose()` dispose them.

```typescript
import { EffectChain, Filter, PingPongDelay, Distortion } from "@audiorective/effects";

const chain = new EffectChain(ctx, [new Filter(ctx, { frequency: 2000 }), new PingPongDelay(ctx, { delayTime: 0.35, feedback: 0.4, wet: 0.3 })]);
guitar.connect(chain.input);
chain.output.connect(ctx.destination);

chain.add(new Distortion(ctx), 0); // insert at an index (default: the end)
const [filter] = chain.cells.effects.value;
chain.move(filter!, 2); // reorder; the same instance and its settings
chain.remove(filter!); // disposes it once its tail has faded
filter.params.bypass.value = true; // or just bypass it, keeping its place
```

`chain.toJSON()` saves each effect's type name and parameters. For a preset Load button, use `await chain.restore(json, { types, signal? })`. `types` maps saved names to effect classes or factories that create new instances (an `Equalizer` factory can supply its required `bands`). Restore validates everything first, and any issue leaves the live chain unchanged.

```typescript
const types = { Filter, PingPongDelay, Distortion, Equalizer: (c: BaseAudioContext) => new Equalizer(c, { bands }) };
localStorage.setItem("board", JSON.stringify(chain));
try {
  const issues = await chain.restore(JSON.parse(localStorage.getItem("board")!), {
    types,
    signal: loadController.signal,
  });
  if (issues.length) showMessage(issues.map((i) => `${i.path}: ${i.message}`).join("\n"));
} catch (error) {
  if (!(error instanceof DOMException && error.name === "AbortError")) showMessage(String(error));
}
```

The DAW's built-in track inserts are a [separate, data-driven effect list](./daw-mixing.md#effects) built on `EffectChain`.

## Offline export

`renderOffline` (from `@audiorective/core`) builds an `OfflineAudioContext`, runs an async `setup` callback and returns the rendered `AudioBuffer`. Await `ready` on every effect that loads inside `setup`, before rendering starts:

```typescript
import { renderOffline } from "@audiorective/core";
import { Limiter, Compressor } from "@audiorective/effects";

const wav = await renderOffline({ seconds: 8, channels: 2, sampleRate: 44100 }, async (ctx) => {
  const comp = new Compressor(ctx, { threshold: -18, ratio: 3 });
  const limiter = new Limiter(ctx, { threshold: -1 });
  await Promise.all([comp.ready, limiter.ready]);

  source.connect(comp.input);
  comp.output.connect(limiter.input);
  limiter.output.connect(ctx.destination);
});
```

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

## Advanced: pre-warming worklets

`registerWorklet(ctx, name, source)` lives in `@audiorective/core`. Call it ahead of first use, for example on a loading screen, so that constructing an effect does not wait for the module. A second call with the same `(ctx, name)` shares the first load.

## Reference

### Effect base class

<!-- api: effects Effect EffectOptions EffectStatus WetArm EffectBuildHelpers EffectBuildResult Disposer AnyEffect -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Base for every effect: stable `input`/`output` gains and a linear wet/dry crossfade. `wet` is one automation signal that drives the wet gain directly and the dry gain as `1 − wet`, so ramps land sample-accurately on both arms. `params.bypass` fades the effect out of the sound without a click and keeps its settings; while `cells.status` is not `"ready"` only the wet arm is muted: dry stays at `1 − wet`, so a fully wet return stays silent. Bypass always passes the full dry signal. Wet writes smooth over 10 ms automatically (`smoothing = 0.01`); scheduled ramps stay exact. The graph is compensated, so a latent wet arm delays the dry arm to match and the effect's own latency (when not declared) derives to the wet arm's. Continuous controls are `SchedulableParam`s; controls that must rebuild a node (a WaveShaper curve, a filter type) are plain `Param`s. A live effect takes a `BaseAudioContext`, so the same code runs live or through `renderOffline`.

```typescript fragment: generated from the declarations
abstract class Effect<P extends ParamRegistry = {}, C extends CellRegistry = {}> extends AudioProcessor<EffectParams<P>, EffectCells<C>> {
  static readonly type: string | undefined;
  get input(): GainNode;
  get output(): GainNode;
  get keyInputs(): Readonly<Record<string, AudioNode>>;
  get ready(): Promise<void>;
  dispose(): void;
}
```

| Member          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`          | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `input`         | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `output`        | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `keyInputs`     | The extra audio inputs this effect takes besides its main `input`, by name: a signal that steers the effect without passing through it (a ducker's `sidechain`, a compressor's key). A host that routes one track's signal to another effect's key connects to the node named here. Empty for an effect with none.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `ready`         | Resolves once `cells.status` is `"ready"`; rejects with the cause when loading failed. Already resolved for an effect that never loads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`     | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.wet`    | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass` | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`  | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`   | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface EffectOptions {
  wet?: number;
  bypass?: boolean;
}
```

| Member   | What it does                                                                 |
| -------- | ---------------------------------------------------------------------------- |
| `wet`    | Initial wet mix 0..1. Default 1; wet writes smooth over 10 ms automatically. |
| `bypass` | Start bypassed. Default false.                                               |

`"loading"` until the effect can process audio (an impulse response, worklet or wasm engine still arriving), `"error"` when that failed.

```typescript fragment: generated from the declarations
type EffectStatus = "loading" | "ready" | "error";
```

```typescript fragment: generated from the declarations
interface WetArm {
  input: AudioNode | AudioProcessor;
  output: AudioNode | AudioProcessor;
  loading?: boolean;
}
```

| Member    | What it does                                                                                                                                                                                                          |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`   | Entry point of the wet signal path; must share the effect's audio context. An `AudioWorkletNode` may be the entry directly: the effect puts a gain in front of it, because a bare worklet cannot be a graph endpoint. |
| `output`  | Exit point of the wet signal path; mixed with the dry share. An `AudioWorkletNode` may be the exit directly: the effect puts a gain behind it. One node can be both `input` and `output`.                             |
| `loading` | Start in `"loading"` with the wet arm muted until `track()` resolves. Default false.                                                                                                                                  |

The build helpers of `AudioProcessor` plus `own`, so the callback can create nodes itself.

```typescript fragment: generated from the declarations
interface EffectBuildHelpers extends BuildHelpers {
  own<T extends AudioNode | Disposer>(node: T): T;
}
```

| Member  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `own()` | Hands a node (or anything with a `dispose()`, such as an `AudioProcessor`) to the effect and returns it. `dispose()` then stops it when it is a source (oscillator, constant or buffer source), tells an `AudioWorkletNode`'s processor to stop (`{ dispose: true }` on its port, like `worklet`), calls `dispose()` on a processor or helper, and disconnects everything it owns. Create every node you wire into the wet arm through `own`; nodes made with `worklet` are already owned. |

What a build callback that creates its own nodes returns: the usual `params`, `cells` and `latency` plus the wet arm (`input`, `output`, `loading`). A declared `latency` (a number of samples or a `Param<number>`) also delays the dry path by what the wet arm's own processor does not already account for (the declared value minus that processor's `latency`; nothing for a declared `0`), so bypass and a partial `wet` stay aligned with the wet arm even when it is plain Web Audio nodes. Without a declared `latency`, the effect's latency derives from an `AudioProcessor` wet arm. An arm that loads asynchronously returns `loading: true` and calls `this.track(promise)` once after `super()`.

```typescript fragment: generated from the declarations
type EffectBuildResult<P extends ParamRegistry = {}, C extends CellRegistry = {}> = BuildResult<P, C> & WetArm;
```

| Member    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `params`  | Unavailable until the processor declares its parameter-registry generic; cannot be supplied in this branch. Empty parameter registry; may be omitted when the declared registry has no keys. Required parameter registry matching the processor's declared nonempty registry.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cells`   | Unavailable until the processor declares its cell-registry generic; cannot be supplied in this branch. Empty observable-state registry; may be omitted when the declared registry has no keys. Required observable-state registry matching the processor's declared nonempty registry.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `latency` | Processing delay in sample frames; defaults to 0. Give a fixed number, a number derived from the context (`Math.round(0.01 * ctx.sampleRate)` survives a sample-rate change), or a `Param<number>` for a delay that changes at run time, such as a limiter's lookahead. A param made with the `param()` helper but not also placed in `params` has nothing to dispose it, so track it in `params` yourself or declare a plain number. With no `latency` and a `defineGraph` in the processor, the latency is derived as the longest path in samples from `input` to `output` through that graph; a declared value always wins, so a worklet-backed processor may still use `defineGraph` for its surrounding wiring. |
| `input`   | Entry point of the wet signal path; must share the effect's audio context. An `AudioWorkletNode` may be the entry directly: the effect puts a gain in front of it, because a bare worklet cannot be a graph endpoint.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `output`  | Exit point of the wet signal path; mixed with the dry share. An `AudioWorkletNode` may be the exit directly: the effect puts a gain behind it. One node can be both `input` and `output`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `loading` | Start in `"loading"` with the wet arm muted until `track()` resolves. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Anything with a `dispose()`: an `AudioProcessor`, or a helper class that owns nodes.

```typescript fragment: generated from the declarations
interface Disposer {
  dispose(): void;
}
```

| Member      | What it does |
| ----------- | ------------ |
| `dispose()` | —            |

Common effect type for heterogeneous insert lists and shared wet/bypass controls.

```typescript fragment: generated from the declarations
type AnyEffect = Effect<Record<string, Param<any>>, Record<string, Cell<any> | ReadonlyCell<any>>>;
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_input`             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_output`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_sources`           | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_mixControl`        | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_mixCleanups`       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_owned`             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_dryDelay`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_status`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_error`             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_keys`              | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_ready`             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_resolveReady`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_token`             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_gone`              | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `connectMixControls` | Internal audio-rate mix coefficients for a subclass's applied-gain meter; these are the same signals that drive the audible mix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `dryMixValue`        | The native dry coefficient while no processing engine can report a meter yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `input`              | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `output`             | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `keyInputs`          | The extra audio inputs this effect takes besides its main `input`, by name: a signal that steers the effect without passing through it (a ducker's `sidechain`, a compressor's key). A host that routes one track's signal to another effect's key connects to the node named here. Empty for an effect with none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `declareKeyInputs`   | Names the extra audio inputs (`keyInputs`); a subclass calls it once after `super()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ready`              | Resolves once `cells.status` is `"ready"`; rejects with the cause when loading failed. Already resolved for an effect that never loads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `track`              | Marks the effect `"loading"` until `work` settles, then `"ready"` or `"error"`. The latest call wins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `setReady`           | Sets `"ready"` or `"loading"` directly, for effects whose readiness is a state rather than a promise.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `dispose`            | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources.                                                                                                                                                                                                                                                             |
| `context`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `params`             | Frozen registry of the processor's `Param`s, keyed as declared in the build callback and fully typed; frozen even when empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells`              | Frozen registry of the processor's cells, keyed as declared in the build callback and fully typed; frozen even when empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `latency`            | Processing delay in samples: the fixed delay before the earliest output for an impulse at the input. Delay compensation (PDC) adds it up along a graph path; 0 unless the build callback declares it (see `BuildResult`), and writable at run time. Intentional musical delay (a delay line, a reverb tail, chorus modulation) is not latency and declares 0. A native node adds none on its own, except a `WaveShaperNode` with `oversample` `"2x"` or `"4x"`, whose resampling delay the browser chooses and no API reports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `declaredLatency`    | Whether the build callback supplied `latency` itself, rather than defaulting to 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `_silencer`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_ownsLatency`       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_constantSources`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_effects`           | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_graphs`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_worklets`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_watched`           | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_settleSeq`         | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_settleWaiters`     | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_workletError`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workletError`       | The last error a watched `AudioWorkletNode` reported through `processorerror` (a throw in the processor's `process()`, after which it stays silent), or `null`. Tracked. Covers every node made by the `worklet` build helper and every node passed to `watchWorklet`; the error is also logged with `console.error`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `_nativeWires`       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `_disposed`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `computed`           | Derived value that re-evaluates only when the cells and params it read change; read it as `accessor()`. Call it after `super()` returns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `effect`             | Runs `fn` now and again after any cell or param it read changes; returns a stop function. `dispose()` stops it too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `watchWorklet`       | Reports a throw in the node's `process()` (its `processorerror` event) as `workletError` and with `console.error`, and, with `{ settles: true }`, makes `settled()` wait for the node. The `worklet` build helper does this for the nodes it makes; call it for an `AudioWorkletNode` the processor builds itself. The node stays the caller's: `dispose()` only stops watching it. It takes over the node's `onprocessorerror` handler (and calls the one already set), so assign your own before this call, not after. Returns the node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `unwatch`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `settled`            | Resolves when every settling worklet (`{ settles: true }`) has taken all messages posted to it before this call. A port message reaches a processor at no fixed time, and an offline render does not wait for it, so a render that starts first can pass the frames the message was meant for; `renderOffline` calls this after `setup`, and a hand-made `OfflineAudioContext` awaits it before `startRendering()`. The worklet answers `{ settle: n }` with `{ settled: n }`. Resolves at once with no settling worklet. Rejects after `timeoutMs` (default 2000) naming the node that did not answer.                                                                                                                                                                                                                                                                                                                                                                                                             |
| `defineGraph`        | Wires the reactive edge list `fn` returns inside an `effect()`; each re-run diffs the new list against the current one by endpoint identity and makes only the `connect`/`disconnect` calls that changed, then re-solves delay compensation. Call it after `super()`, like `effect()` and `computed()`, so the callback can read `this.params`. `{ compensate: false }` keeps the diffing but skips compensating delays. The graph is disposed with the processor. See the standalone `defineGraph` for the edge forms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `connect`            | Connects this processor's `output` to `destination` like `AudioNode.connect` and returns `destination`, so calls chain (`osc.connect(filter).connect(ctx.destination)`). The destination can be an `AudioNode`, an `AudioParam`, a `SchedulableParam` (its backing `AudioParam`), a module `Jack` or another processor (its `input`); `output` and `input` pick channel indices. Connecting the same edge twice is one connection. The edge joins the latency graph of the context, so delay compensation sees it; a bare `AudioWorkletNode` destination is connected directly and stays outside that graph, because its latency is unknown. Edges that nodes make among themselves (`node.connect(processor.input)`) are plain Web Audio and untouched. Do not wire the same pair through both `connect` and `defineGraph`: they share one physical connection, and removing it from one removes it for both. Throws when the processor is disposed, has no `output`, or the destination processor has no `input`. |
| `disconnect`         | Removes the connection made by `connect(destination, output, input)`, or every connection this processor made through `connect` when `destination` is omitted. With `output` and/or `input` given only the edge on those ports goes, so one of two edges that reach the same destination from different output ports can be removed while the other keeps carrying signal; an omitted port matches any. It covers latency-graph edges and wires to a bare `AudioWorkletNode` alike. `disconnect(processor)` and `disconnect(processor.input)` remove the same route, and a `SchedulableParam` and its underlying `AudioParam` identify the same destination.                                                                                                                                                                                                                                                                                                                                                        |

<!-- /api -->

### Filter and equalizer

<!-- api: effects Filter FilterOptions Equalizer EqualizerOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

`params.frequency`, `params.Q` and `params.gain` writes smooth over 10 ms automatically; scheduled ramps stay exact. Latency is 0.

```typescript fragment: generated from the declarations
class Filter extends Effect<{
  frequency: SchedulableParam;
  Q: SchedulableParam;
  gain: SchedulableParam;
  type: Param<BiquadFilterType>;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: FilterOptions);
  getFrequencyResponse(frequencies: Float32Array<ArrayBuffer>, magnitudes: Float32Array<ArrayBuffer>, phases: Float32Array<ArrayBuffer>): void;
  dispose(): void;
}
```

| Member                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                   | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `getFrequencyResponse()` | Fills equal-length `Float32Array` results from the current parameter values: frequencies in Hz, magnitudes as linear amplitude, phases in radians. Includes every stage selected by `rolloff` and the phase-sensitive wet/dry sum. Frequencies outside Nyquist follow the native NaN convention.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `dispose()`              | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.frequency`       | Cutoff in Hz; value writes already smooth over 10 ms by default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `params.Q`               | Resonance, -40..1000: dB for lowpass and highpass, linear and above 0 for bandpass, notch, allpass and peaking, ignored by shelves; the same value on every stage. Writes smooth over 10 ms by default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.gain`            | Gain in dB; value writes already smooth over 10 ms by default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `params.type`            | Response shape. A fixed list (core `choices`, also at `params.type.choices`): a write outside the eight `BiquadFilterType` names throws a `RangeError` naming them, and the filter keeps the type it plays.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `params.wet`             | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`          | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`           | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`            | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface FilterOptions extends EffectOptions {
  frequency?: number;
  type?: BiquadFilterType;
  Q?: number;
  gain?: number;
  rolloff?: -12 | -24 | -48;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frequency` | Cutoff in hertz, 10..22050; defaults to 350.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `type`      | Biquad response shape; defaults to "lowpass".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Q`         | Resonance, -40..1000; defaults to 1. For `lowpass` and `highpass` it is in decibels (Q_linear = 10^(Q/20); -3.0103 is Butterworth, 0.7071 linear; 0 is no resonance bump and the default 1 a slight +1 dB peak). For `bandpass`, `notch`, `allpass` and `peaking` it is linear and must stay above 0: at 0 or below the filter degenerates without throwing (`bandpass` and `allpass` pass the signal unchanged, `notch` is silent, `peaking` is a flat boost of `gain`). Shelves ignore it. With `rolloff` -24 or -48 every cascaded stage gets the same value. Two Butterworth stages (`Q: -3.0103`, `rolloff: -24`) make a Linkwitz-Riley 4th-order response (-6 dB at the corner), so a `lowpass` and a `highpass` at the same `frequency` sum flat within 0.1 dB and form a crossover. |
| `gain`      | Shelf or peaking boost in dB, -40..40; defaults to 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `rolloff`   | dB per octave; one biquad per 12 dB in series. Default -12.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

A serial peaking-filter bank with independent band Params and one global wet/dry mix around the whole chain. It owns its filters (`dispose()` disposes them) and borrows the context. Band frequency, gain and Q writes smooth over 10 ms automatically; scheduled ramps stay exact. Each band's Params are also registered in `params` as `band<i>Frequency`, `band<i>Gain` and `band<i>Q`.

```typescript fragment: generated from the declarations
class Equalizer extends Effect<Record<string, SchedulableParam>> {
  static readonly type: string;
  readonly bands: readonly Readonly<{
    frequency: Filter["params"]["frequency"];
    gain: Filter["params"]["gain"];
    q: Filter["params"]["Q"];
  }>[];
  constructor(context: BaseAudioContext, options: EqualizerOptions);
  setBands(bands: readonly EqualizerBand[]): void;
  getFrequencyResponse(frequencies: Float32Array<ArrayBuffer>, magnitudes: Float32Array<ArrayBuffer>, phases: Float32Array<ArrayBuffer>): void;
  dispose(): void;
}
```

| Member                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                   | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `bands`                  | Per-band `frequency` (Hz), `gain` (dB) and `q` params, in band order; `setBands` rebuilds them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `setBands()`             | Sets every band's frequency (Hz, 20-20000), gain (dB, +-24) and Q (0.1-20) in one batch; the count must equal the constructed band count, else throws RangeError.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `getFrequencyResponse()` | Fills `magnitudes` (linear gain) and `phases` (radians) with the whole bank's response, wet/dry mix included, at each of `frequencies` (Hz); the three arrays must have equal length.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `dispose()`              | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.wet`             | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`          | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`           | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`            | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface EqualizerOptions extends EffectOptions {
  bands: readonly EqualizerBand[];
}
```

| Member  | What it does                                                                       |
| ------- | ---------------------------------------------------------------------------------- |
| `bands` | Initial EQ bands in signal-flow order; each band is validated before construction. |

<!-- /api -->

<!-- api: effects/equalizer-bands EqualizerBand normalizeEqualizerBands -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Pure Equalizer band settings and validation; loads without Web Audio.

```typescript fragment: generated from the declarations
type EqualizerBand = Readonly<{
  frequency: number;
  gain: number;
  q: number;
}>;
```

| Member      | What it does                                                    |
| ----------- | --------------------------------------------------------------- |
| `frequency` | Band center or cutoff in hertz, 20..20000.                      |
| `gain`      | Band boost or cut in dB, -24..24; 0 leaves the level unchanged. |
| `q`         | Resonance amount, 0.1..20.                                      |

Validates `bands` (frequency 20-20000 Hz, gain +-24 dB, Q 0.1-20, at least one) and returns frozen copies; throws RangeError otherwise.

```typescript fragment: generated from the declarations
function normalizeEqualizerBands(bands: readonly EqualizerBand[]): readonly EqualizerBand[];
```

<!-- /api -->

### Distortion, modulation and reduction

<!-- api: effects Distortion DistortionOptions Phaser PhaserOptions FrequencyShifter FrequencyShifterOptions BitCrusher BitCrusherOptions AutoWah AutoWahOptions Vibrato VibratoOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Waveshaper distortion. `distortion` is the drive: with the default curve it sets the curve's hardness (0 passes the signal unchanged; above 0 a quiet signal also comes out louder, up to about +13 dB at 0.23 peak, see docs/effects.md), with a custom `curve` it is a pre-gain from 0 dB to +24 dB. Writes glide, so a drag never clicks. The default curve is normalized so its peak is 1 at every `distortion`: its slope at 0 is `1 + k / π` with `k = 100 × distortion`, so a small signal is lifted more than a large one and a drive control on a fixed-level source changes loudness, not only tone. A level that must stay put needs a gain after the effect that the app sets from `distortion`. Inputs are clamped to ±1 on every path, also at `distortion: 0`: a signal that peaks above 1 is flattened to ±1, so lower the level before it or use a custom `curve` that covers the range. Silence in is silence out (no DC offset) at every drive. A drive change stays click-free: the default curve on `"none"` crossfades between prebuilt shaper arms over 10 ms, a custom curve on `"none"` glides the pre-gain (time constant 3 ms), and the oversampled worklet glides the drive itself with the same 3 ms constant. `oversample: "2x" | "4x"` runs the shaper in the effect's own worklet at 2 or 4 times the sample rate with linear-phase half-band filters; `latency` is then 11 (2x) or 19 (4x) samples at any sample rate, and `ready` resolves when the worklet is loaded.

```typescript fragment: generated from the declarations
class Distortion extends Effect<{
  distortion: Param<number>;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: DistortionOptions);
  dispose(): void;
}
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`              | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`         | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.distortion` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.wet`        | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`     | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`      | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`       | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface DistortionOptions extends EffectOptions {
  distortion?: number;
  curve?: (x: number) => number;
  oversample?: "none" | "2x" | "4x";
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `distortion` | 0..1 drive. Default 0.4; writes glide on every path, so a drag never clicks. With the default curve it sets how hard the signal clips (0 passes a signal within ±1 unchanged, 1 is close to a square) and, with it, the level: see `Distortion`. With a custom `curve` it is a pre-gain in front of the curve, from 0 dB at 0 to +24 dB at 1 (`10 ** (24 * distortion / 20)`, so the default 0.4 gives +9.6 dB); the curve itself never changes. That pre-gain is never below 0 dB, so a stage that needs input gain below unity needs its own `GainNode` in front. Pass `distortion: 0` to hear the curve alone.                                                                                                                                                                                                           |
| `curve`      | The transfer function, input -1..1 → output; default a soft clip that approaches a square as drive grows (Tone.js's shape, normalized to unity peak). Sampled once at construction at 4097 points over -1..1 (both ends included) and read back with linear interpolation by the native `WaveShaperNode` and the oversampled worklet alike, so every `oversample` setting plays the same shape apart from aliasing. An input beyond ±1 is clamped to the ends of the table. Throws when the curve returns a non-finite number for any sampled input.                                                                                                                                                                                                                                                                        |
| `oversample` | Oversampling inside the effect, to keep high drive from aliasing. Default `"none"`: the native `WaveShaperNode`, latency 0, `ready` already resolved. `"2x"` and `"4x"` run in the effect's own AudioWorklet with linear-phase half-band filters (23 taps at 2x; 35 and 9 taps at 4x) and follow the input's channel count. They declare their exact latency, 11 (2x) or 19 (4x) samples at any sample rate, so a graph that sums a parallel dry path stays in phase. `cells.status` is `"loading"` until the module is in; only the dry share passes meanwhile, so await `ready` before the first sound. Stages in series add their latencies and resample separately; for a multi-stage nonlinearity where latency matters, write one custom worklet that oversamples once around all the stages. Any other value throws. |

`params.frequency` and `params.Q` writes smooth over 10 ms automatically; scheduled ramps stay exact. The wet arm sums the input with the phased signal at equal gain, which is what produces the notches; `wet` blends between the dry input and that phased mix.

```typescript fragment: generated from the declarations
class Phaser extends Effect<{
  frequency: SchedulableParam;
  Q: SchedulableParam;
  octaves: Param<number>;
  baseFrequency: Param<number>;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: PhaserOptions);
}
```

| Member                 | What it does                                                                                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                 | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                |
| `params.frequency`     | LFO rate in Hz, 0..20.                                                                                                                                                                                                                 |
| `params.Q`             | Allpass Q shared by every stage, 0.1..100.                                                                                                                                                                                             |
| `params.octaves`       | Sweep range above `baseFrequency`, in octaves, 0..10. A NaN or infinite value, or one that makes the sweep overflow, is refused and the param keeps its value.                                                                         |
| `params.baseFrequency` | Bottom of the sweep, Hz, 20..10000. A NaN or infinite value, or one that makes the sweep overflow, is refused and the param keeps its value.                                                                                           |
| `params.wet`           | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                |
| `params.bypass`        | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. |
| `cells.status`         | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                               |
| `cells.error`          | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                     |

```typescript fragment: generated from the declarations
interface PhaserOptions extends EffectOptions {
  frequency?: number;
  octaves?: number;
  baseFrequency?: number;
  Q?: number;
  stages?: number;
}
```

| Member          | What it does                                              |
| --------------- | --------------------------------------------------------- |
| `frequency`     | LFO rate, Hz. Default 0.5.                                |
| `octaves`       | Sweep range above `baseFrequency`, in octaves. Default 3. |
| `baseFrequency` | Bottom of the sweep range, Hz. Default 350.               |
| `Q`             | Allpass Q, shared by every stage. Default 10.             |
| `stages`        | Allpass stages per channel. Default 10.                   |

`params.frequency` writes smooth over 10 ms automatically; scheduled ramps stay exact. Single-sideband shifter: a Hilbert transform splits the input into two quadrature branches, each modulated by a cosine/sine at the shift frequency and summed, cancelling one sideband. A negative `frequency` flips the sine's sign and so selects the lower sideband instead of the upper.

```typescript fragment: generated from the declarations
class FrequencyShifter extends Effect<{
  frequency: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: FrequencyShifterOptions);
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`        | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.frequency` | Shift in Hz; negative selects the lower sideband.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.wet`       | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`    | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`     | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`      | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface FrequencyShifterOptions extends EffectOptions {
  frequency?: number;
}
```

| Member      | What it does                                                 |
| ----------- | ------------------------------------------------------------ |
| `frequency` | Shift in Hz; negative selects the lower sideband. Default 0. |

Bit depth and sample-rate reduction, on the audio thread. `bits` rounds every sample to a grid of 2^(bits-1) steps either side of zero (symmetric, so a sine gains no DC); `downsample` samples the signal once every N frames and holds it, with no anti-alias filter, which is the sound. `bits` glides over about 10 ms, so a knob turn moves the grid without a click, and the hold position is derived from the frame number, so two renders of the same signal are identical. `ready` resolves when the worklet has loaded; until then the wet arm is muted. `latency` is 0.

```typescript fragment: generated from the declarations
class BitCrusher extends Effect<{
  bits: SchedulableParam;
  downsample: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: BitCrusherOptions);
}
```

| Member              | What it does                                                                                                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`              | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                |
| `params.bits`       | Resolution in bits, 1..16; glides over about 10 ms, passing through fractional bit depths on the way.                                                                                                                                  |
| `params.downsample` | Frames each sample is held, 1..256; 1 is no reduction.                                                                                                                                                                                 |
| `params.wet`        | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                |
| `params.bypass`     | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. |
| `cells.status`      | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                               |
| `cells.error`       | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                     |

```typescript fragment: generated from the declarations
interface BitCrusherOptions extends EffectOptions {
  bits?: number;
  downsample?: number;
}
```

| Member       | What it does                                                                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bits`       | Resolution in bits, 1..16 (2^(bits-1) quantiser steps either side of zero); defaults to 8.                                                                               |
| `downsample` | Sample-and-hold factor, 1..256: each sample is held for this many frames, so the effective sample rate is the context's divided by it. 1 is no reduction. Defaults to 4. |

An envelope-controlled filter. A worklet follows the input level with separate `attack` and `release` time constants (native nodes can only follow at one speed both ways, so their release is as fast as their attack) and turns it into a frequency, `baseFrequency * 2^(octaves * clamp(level * sensitivity * 20, 0, 1))`, that sweeps a native band-pass (or low-pass) filter. A pick opens the filter within the attack time and it closes over the release time, whatever the playing does in between. `Q` is the filter's resonance, linear for both types. `wet` blends the filtered signal with the dry one; the wet arm is quieter than the dry signal (a band-pass keeps a slice of the spectrum). `ready` resolves when the worklet has loaded; until then the wet arm is muted. `latency` is 0.

```typescript fragment: generated from the declarations
class AutoWah extends Effect<{
  sensitivity: SchedulableParam;
  baseFrequency: SchedulableParam;
  octaves: SchedulableParam;
  attack: SchedulableParam;
  release: SchedulableParam;
  Q: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: AutoWahOptions);
}
```

| Member                 | What it does                                                                                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                 | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                |
| `params.sensitivity`   | How far the input level opens the filter, 0..1.                                                                                                                                                                                        |
| `params.baseFrequency` | Bottom of the sweep, Hz, 20..10000.                                                                                                                                                                                                    |
| `params.octaves`       | Sweep range above `baseFrequency`, in octaves, 0..8.                                                                                                                                                                                   |
| `params.attack`        | Envelope attack time constant, seconds, 0.001..1: the follower covers 63% of an upward step in that time.                                                                                                                              |
| `params.release`       | Envelope release time constant, seconds, 0.001..2: the follower covers 63% of a downward step in that time.                                                                                                                            |
| `params.Q`             | Filter resonance, linear, 0.1..30, for both filter types (the effect converts for a low-pass `BiquadFilterNode`, which takes decibels).                                                                                                |
| `params.wet`           | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                |
| `params.bypass`        | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. |
| `cells.status`         | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                               |
| `cells.error`          | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                     |

```typescript fragment: generated from the declarations
interface AutoWahOptions extends EffectOptions {
  sensitivity?: number;
  baseFrequency?: number;
  octaves?: number;
  attack?: number;
  release?: number;
  Q?: number;
  type?: "bandpass" | "lowpass";
}
```

| Member          | What it does                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `sensitivity`   | How far the input level opens the filter, 0..1; 0 leaves it at `baseFrequency`. At 0.5 a level of 0.1 opens it fully. Defaults to 0.5. |
| `baseFrequency` | Bottom of the sweep, Hz, 20..10000; defaults to 250.                                                                                   |
| `octaves`       | Sweep range above `baseFrequency`, in octaves, 0..8; defaults to 3.                                                                    |
| `attack`        | Envelope attack time constant, seconds, 0.001..1; defaults to 0.01.                                                                    |
| `release`       | Envelope release time constant, seconds, 0.001..2; defaults to 0.3.                                                                    |
| `Q`             | Filter resonance, linear, 0.1..30; defaults to 5.                                                                                      |
| `type`          | `"bandpass"` (default) is the classic wah vowel; `"lowpass"` sweeps a resonant low-pass. Fixed at construction.                        |

Pitch vibrato: a delay line swept by a sine LFO, in an AudioWorklet. `rate` is the LFO speed in Hz and `depth` the peak pitch deviation in cents; the sweep is sized from both on every sample, so the cents stay right when the rate changes and a knob turn never clicks (the LFO phase and the delay move continuously, and both glide over about 10 ms). A very low `rate` with a deep `depth` would need more than the resting delay and tops out there (depth 100 reaches its full cents from 1 Hz up). Mixed through `wet` the delayed copy beats against the dry one; use the full `wet` of 1 for a clean vibrato. `latency` is the resting delay, 10 ms (`Math.round(0.01 * sampleRate)` samples): it is declared, so the dry share of a partial `wet` is delayed to match. `ready` resolves when the worklet has loaded; until then the wet arm is muted.

```typescript fragment: generated from the declarations
class Vibrato extends Effect<{
  rate: SchedulableParam;
  depth: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: VibratoOptions);
}
```

| Member          | What it does                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`          | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                |
| `params.rate`   | LFO rate in Hz, 0.5..20.                                                                                                                                                                                                               |
| `params.depth`  | Peak pitch deviation in cents (100 is a semitone), 0..100; stays right when `rate` changes.                                                                                                                                            |
| `params.wet`    | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                |
| `params.bypass` | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. |
| `cells.status`  | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                               |
| `cells.error`   | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                     |

```typescript fragment: generated from the declarations
interface VibratoOptions extends EffectOptions {
  rate?: number;
  depth?: number;
}
```

| Member  | What it does                                                              |
| ------- | ------------------------------------------------------------------------- |
| `rate`  | LFO rate in Hz, 0.5..20; defaults to 5.                                   |
| `depth` | Peak pitch deviation in cents (100 = a semitone), 0..100; defaults to 30. |

<!-- /api -->

### Delays and reverbs

<!-- api: effects FeedbackDelay FeedbackDelayOptions PingPongDelay PingPongDelayOptions Reverb ReverbOptions reverbImpulse Convolver ConvolverOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

An echo whose repeats are exactly `delayTime` apart, to the sample, on every pass: the delay line runs in an AudioWorklet, because a native `DelayNode` in a feedback loop adds a render quantum (128 samples) on every pass and the repeats drift. Stereo in, stereo out; each channel has its own line. `ready` resolves when the worklet has loaded; until then the wet arm is muted. `delayTime` and `feedback` writes smooth over 10 ms and then glide in the line (a time change bends the repeats' pitch, it never clicks); `tone` darkens what recirculates, so the first repeat stays bright and later ones roll off. `feedback` is capped below 1 inside the loop, so a value of 1 or more still decays; near 1 the repeats last for minutes but never grow. `latency` is 0: the delay is the effect, and a `delayTime` of 0 with no feedback is a plain wire. `wet` is the echo level against the dry signal. A 5 Hz DC blocker sits in the loop, so a DC offset in the input cannot pile up. A `maxDelay` of 0 or less, above 60, or NaN throws; the line's length is fixed at construction.

```typescript fragment: generated from the declarations
class FeedbackDelay extends Effect<{
  delayTime: SchedulableParam;
  feedback: SchedulableParam;
  tone: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: FeedbackDelayOptions);
}
```

| Member             | What it does                                                                                                                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                |
| `params.delayTime` | Seconds between repeats, 0..`maxDelay`. Reads at a fractional position when the time is not a whole number of samples (cubic interpolation) and glides to a new value with a 15 ms time constant.                                      |
| `params.feedback`  | Linear level of each repeat against the one before, 0..0.99. Inside the loop it is capped at 0.999, so a written 1 or 1.5 still decays.                                                                                                |
| `params.tone`      | Low-pass cutoff in the loop, Hz, 20..20000 (20000 is off). The first repeat stays bright and later ones roll off; the loop reads the filter's low-frequency delay earlier, so the spacing holds with it in.                            |
| `params.wet`       | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                |
| `params.bypass`    | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. |
| `cells.status`     | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                               |
| `cells.error`      | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                     |

```typescript fragment: generated from the declarations
interface FeedbackDelayOptions extends EffectOptions {
  delayTime?: number;
  feedback?: number;
  tone?: number;
  maxDelay?: number;
}
```

| Member      | What it does                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `delayTime` | Time between repeats in seconds, 0..`maxDelay`; defaults to 0.3.                                                                    |
| `feedback`  | Recirculated linear level, 0..0.99; defaults to 0.35.                                                                               |
| `tone`      | Low-pass cutoff in the feedback loop, Hz, 20..20000; each repeat is darker than the last. 20000 is a plain wire. Defaults to 20000. |
| `maxDelay`  | Ceiling for `delayTime`, seconds, above 0 and at most 60. Default 1.                                                                |

`params.delayTime` and `params.feedback` writes smooth over 10 ms automatically. Stereo cross-fed delay with alternating left/right echoes. Input is summed to mono and enters on the left line, then bounces to the right and back through feedback. The delay line runs in an AudioWorklet, so every echo is exactly `delayTime` after the one before, to the sample; a native `DelayNode` loop would add 128 samples on every pass. `ready` resolves when the worklet has loaded; until then the wet arm is muted. A `delayTime` change glides the line (the repeats bend in pitch, they do not click). `latency` is 0. Unlike `FeedbackDelay`, the channels are not kept apart and there is no `tone`. A `maxDelay` of 0 or less, above 60, or NaN throws.

```typescript fragment: generated from the declarations
class PingPongDelay extends Effect<{
  delayTime: SchedulableParam;
  feedback: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: PingPongDelayOptions);
}
```

| Member             | What it does                                                                                                                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                |
| `params.delayTime` | Seconds between repeats, 0..`maxDelay`; glides to a new value with a 15 ms time constant.                                                                                                                                              |
| `params.feedback`  | Linear level of each repeat against the one before, 0..0.99; capped at 0.999 inside the loop, so a larger value still decays.                                                                                                          |
| `params.wet`       | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                |
| `params.bypass`    | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false. |
| `cells.status`     | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                               |
| `cells.error`      | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                     |

```typescript fragment: generated from the declarations
interface PingPongDelayOptions extends EffectOptions {
  delayTime?: number;
  feedback?: number;
  maxDelay?: number;
}
```

| Member      | What it does                                                       |
| ----------- | ------------------------------------------------------------------ |
| `delayTime` | Echo spacing in seconds; defaults to 0.25.                         |
| `feedback`  | Recirculated linear level, 0..0.99; defaults to 0.2.               |
| `maxDelay`  | Ceiling for delayTime, seconds, above 0 and at most 60. Default 1. |

Parametric convolution reverb with no audio file: its impulse response is generated from `decay` (see `reverbImpulse`), ready at once (`cells.status` is `"ready"`), no latency. `params.preDelay` is a delay before the convolver, so it is sample-accurate schedulable and writes smooth over 10 ms. `params.decay` is a plain `Param`, not audio-rate: a write (clamped to 0.1..10) builds a new impulse response in a second convolver and crossfades the input to it over 20 ms while the old convolver rings its tail out, so a drag does not click. Writes within 100 ms of the last swap coalesce into one swap with the latest value, and at most two older tails ring at once (an older one fades out over 50 ms). Before the context has run (`currentTime` 0) a write simply replaces the impulse response. The convolver normalizes the impulse response, so `wet` sets the reverb's level against the dry signal. It uses a `ConvolverNode` directly, not the `Convolver` effect, because it never loads anything.

```typescript fragment: generated from the declarations
class Reverb extends Effect<{
  decay: Param<number>;
  preDelay: SchedulableParam;
}> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: ReverbOptions);
  dispose(): void;
}
```

| Member            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`            | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`       | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.decay`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.preDelay` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.wet`      | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`   | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`    | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`     | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface ReverbOptions extends EffectOptions {
  decay?: number;
  preDelay?: number;
}
```

| Member     | What it does                                                 |
| ---------- | ------------------------------------------------------------ |
| `decay`    | Seconds for the tail to fall 60 dB, 0.1..10. Default 1.5.    |
| `preDelay` | Silence before the tail starts, seconds, 0..1. Default 0.01. |

The stereo impulse response `Reverb` convolves with: seeded white noise under an exponential envelope that falls 60 dB over `decay` seconds, `ceil(decay * sampleRate)` frames long. It is a pure function of `decay` and `sampleRate` (no `Math.random`), so a live context, an offline render and any other app that calls it get the same samples. The arithmetic is deterministic; only the last bit of `Math.exp` may differ between JavaScript engines, which rounding to 32-bit floats hides in practice.

```typescript fragment: generated from the declarations
function reverbImpulse(decay: number, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
```

Convolution reverb. The latest `load(url)` wins: a load superseded by a newer one, and one that settles after `dispose()`, is ignored silently. Each `load()` or `buffer` assignment re-arms `ready`. `cells.buffer` is the read-only cell behind the `buffer` accessor, so reading `convolver.buffer` inside an effect re-runs it when the buffer changes. Until an impulse response is in place (`cells.status` is `"loading"`, or `"error"` when `url` failed to load) only the `1 − wet` dry share passes; `wet: 1` stays silent. Bypass passes full dry.

```typescript fragment: generated from the declarations
class Convolver extends Effect<
  {},
  {
    buffer: ReadonlyCell<AudioBuffer | null>;
  }
> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: ConvolverOptions);
  get buffer(): AudioBuffer | null;
  set buffer(b: AudioBuffer | null);
  load(url: string): Promise<void>;
  dispose(): void;
}
```

| Member          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`          | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `buffer`        | The impulse response in use, or null before one loads; assigning replaces it and marks the effect ready.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `load()`        | Loads the impulse response at `url` (cached per context); rejects with the fetch or decode error, which `cells.error` also holds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dispose()`     | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.wet`    | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass` | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.buffer`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.status`  | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`   | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface ConvolverOptions extends EffectOptions {
  buffer?: AudioBuffer;
  url?: string;
  normalize?: boolean;
}
```

| Member      | What it does                                                                    |
| ----------- | ------------------------------------------------------------------------------- |
| `buffer`    | Optional impulse response; takes precedence over url when both are supplied.    |
| `url`       | Optional impulse-response URL loaded asynchronously when no buffer is supplied. |
| `normalize` | ConvolverNode.normalize. Default true.                                          |

<!-- /api -->

### Pitch shifting

<!-- api: effects PitchShift PitchShiftOptions PitchShiftEngine StretchOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Pitch shifter with two interchangeable engines behind one param, `pitch`. The `"stretch"` engine loads asynchronously; until ready only the `1 − wet` dry share passes (`wet: 1` is silent). The granular engine's one signed sweep rate, `(1 - 2^(pitch/12)) / windowSize` cycles a second, drives both sweeps and the crossfade, so steps and glides of `pitch.value`, also across 0, do not click; the realised shift is within 5 cents of `pitch` (tested). Setting `pitch` back to exactly 0 stops the sweep wherever it is, so the output stays that mix of two taps instead of a clean delay (a fresh `PitchShift` at 0 is the clean delay); move `pitch` off 0 by a few cents, or use the stretch engine, when a held 0 must be transparent. The stretch engine reads its latency back from the node in samples once it starts, so `latency` is a live `Param<number>` and the graph re-solves compensation when it changes; `stretch.blockMs` trades latency for quality (see the Stretch accuracy section of the effects guide).

```typescript fragment: generated from the declarations
class PitchShift extends Effect<{
  pitch: Param<number>;
}> {
  static readonly type: string;
  readonly engine: PitchShiftEngine;
  constructor(ctx: BaseAudioContext, opts?: PitchShiftOptions);
  dispose(): void;
}
```

| Member          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`          | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `engine`        | The pitch engine chosen at construction: `"granular"` (default) or `"stretch"`; it cannot change afterwards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `dispose()`     | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.pitch`  | Shift in semitones, -24..24. A plain `Param<number>`, not a `SchedulableParam`: the stretch engine applies it through an asynchronous worklet message and the granular engine retunes its sweep rate from the main thread, so neither can follow a sample-accurate ramp. Set `pitch.value` from the main thread; `setValueAtTime` and ramps do not exist on it. A NaN or infinite value is refused with a `RangeError` and the param keeps its value.                                                                                                                                                                                                                                                                                                   |
| `params.wet`    | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass` | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.status`  | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`   | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface PitchShiftOptions extends EffectOptions {
  pitch?: number;
  engine?: PitchShiftEngine;
  windowSize?: number;
  stretch?: StretchOptions;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pitch`      | Shift in semitones. Default 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `engine`     | `"granular"` (default): two delay lines swept by out-of-phase sawtooth LFOs and crossfaded; native nodes, no worklet, works everywhere including `OfflineAudioContext` with no setup, and `cells.status` is `"ready"` at once. `"stretch"`: Signalsmith Stretch, a polyphonic WASM AudioWorklet with formant handling; it needs the optional peer dependency `signalsmith-stretch` (`npm i signalsmith-stretch`), loaded lazily when the engine is created, so the other effects and the granular engine never touch it. If it cannot be loaded, `ready` rejects with an install hint and `cells.status` becomes `"error"`. |
| `windowSize` | Grain size for the granular engine, seconds. Default 0.1. Latency is half of it in samples, fixed for the processor's lifetime (50 ms by default). A short window (about 0.02 s or less) keeps latency low for chains that must stay tight against a beat, at the cost of an audible warble. The two grains are always `windowSize / 2` apart and are not pitch-synchronous, so a small shift is a slow crossfade between two copies of the input, which can sound as a doubling on a voice.                                                                                                                                |
| `stretch`    | Optional Signalsmith configuration; used only by the stretch engine.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

```typescript fragment: generated from the declarations
type PitchShiftEngine = "granular" | "stretch";
```

```typescript fragment: generated from the declarations
interface StretchOptions {
  tonalityHz?: number;
  formantCompensation?: boolean;
  formantSemitones?: number;
  blockMs?: number;
}
```

| Member                | What it does                                                                                                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tonalityHz`          | Optional Signalsmith tonal-frequency limit in hertz; omitted to use the engine default.                                                                                                                                                                                                                |
| `formantCompensation` | Optional formant preservation; omitted to use the Signalsmith default.                                                                                                                                                                                                                                 |
| `formantSemitones`    | Optional formant shift in semitones; omitted to use the Signalsmith default.                                                                                                                                                                                                                           |
| `blockMs`             | Optional Signalsmith processing block duration in milliseconds, matching its native configuration. A smaller block lowers latency and costs quality; a larger one (roughly 40 to 120 ms is the useful range) gets closer to offline quality. The latency in samples is read back once the node starts. |

<!-- /api -->

### Dynamics

<!-- api: effects Compressor CompressorOptions Limiter LimiterOptions Ducker DuckerOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Feedforward compressor. With `params.external` on, the detector follows the signal connected to `keyInputs.sidechain` (an external key: a kick that pumps a pad) instead of the audio; the key never reaches the output, and with `external` off (the default) the key input is ignored and the sound is the plain compressor's. The worklet loads asynchronously; only the `1 − wet` dry share passes until ready (`wet: 1` is silent). `cells.reduction` is the live gain reduction in dB (<= 0). It shares its gain computer and detector with `Limiter`: a feedforward gain-reduction curve with a windowed peak detector that looks `lookAhead` seconds ahead. They run in an AudioWorklet, not the browser's `DynamicsCompressorNode`, so the knee shape, lookahead and detector are the same in offline renders. `lookAhead` is fixed at construction (it sets the worklet's buffer size) and is declared as latency. The detector runs sample by sample, so the output gain on a steady sine settles close to what a static gain-computer formula predicts, with a slight ripple. Params are bound to placeholders until `ready` resolves: await `ready` before `setValueAtTime` or ramps (automation scheduled earlier is not carried over; plain `.value` writes are). If the context has no `audioWorklet`, `ready` rejects and `cells.status` becomes `"error"`; the rejection is handled internally, so only callers that await `ready` see it.

```typescript fragment: generated from the declarations
class Compressor extends Effect<
  P,
  {
    reduction: ReadonlyCell<number>;
  }
> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: CompressorOptions);
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`        | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.threshold` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.ratio`     | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.knee`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.attack`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.release`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.makeup`    | Output gain in dB; writes smooth over 10 ms automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `params.external`  | Where the detector listens: `false` (default) to the audio itself, `true` to the signal connected to `keyInputs.sidechain`. The gain it works out always applies to the audio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `params.wet`       | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`    | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.reduction`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.status`     | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`      | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface CompressorOptions extends EffectOptions {
  threshold?: number;
  ratio?: number;
  knee?: number;
  attack?: number;
  release?: number;
  makeup?: number;
  lookAhead?: number;
  external?: boolean;
}
```

| Member      | What it does                                                                      |
| ----------- | --------------------------------------------------------------------------------- |
| `threshold` | dBFS above which gain reduction starts. Default -24.                              |
| `ratio`     | Input:output slope above the threshold. Default 4.                                |
| `knee`      | Soft-knee width, dB. Default 6.                                                   |
| `attack`    | Seconds to reach the reduction. Default 0.003.                                    |
| `release`   | Seconds to let go of the reduction. Default 0.25.                                 |
| `makeup`    | Output gain after compression, dB. Default 0.                                     |
| `lookAhead` | Detector lookahead, seconds; the effect declares it as latency. Default 0.        |
| `external`  | Detect from the `keyInputs.sidechain` signal instead of the audio. Default false. |

Brickwall: infinite ratio, hard knee, 1 ms attack, windowed-peak detection over `lookAhead`; only `threshold`, `release` and `lookAhead` are options (ratio, knee and attack are fixed). The worklet loads asynchronously; only the `1 − wet` dry share passes until ready (`wet: 1` is silent). Output peaks never exceed `threshold`, from the first sample of a render (float rounding aside): each output sample is also held at or below the ceiling, so the residue the smoothing leaves on a sudden transient is removed too. Same worklet core, `ready` behavior and `cells.reduction` as `Compressor`; it has no key input. `lookAhead` is fixed at construction and declared as latency.

```typescript fragment: generated from the declarations
class Limiter extends Effect<
  {
    threshold: SchedulableParam;
    release: SchedulableParam;
  },
  {
    reduction: ReadonlyCell<number>;
  }
> {
  static readonly type: string;
  constructor(ctx: BaseAudioContext, opts?: LimiterOptions);
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`        | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.threshold` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.release`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.wet`       | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`    | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.reduction`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.status`     | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`      | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface LimiterOptions extends EffectOptions {
  threshold?: number;
  release?: number;
  lookAhead?: number;
}
```

| Member      | What it does                                                                      |
| ----------- | --------------------------------------------------------------------------------- |
| `threshold` | Ceiling, dBFS. Default -1.                                                        |
| `release`   | Seconds to let go of the reduction. Default 0.05.                                 |
| `lookAhead` | Peak-detection window, seconds; the effect declares it as latency. Default 0.005. |

Sidechain ducker: lowers the audio by `depth` dB while the signal connected to `sidechain` is above `threshold`. The sidechain only triggers; it never reaches the output. `cells.reduction` reports actual output attenuation including wet and bypass fades. The worklet loads asynchronously; only the `1 − wet` dry share passes until ready (`wet: 1` is silent). `attack` and `release` are the seconds a full-depth change takes, linear in dB (`release: 0.3` recovers 8 dB over 300 ms). `threshold` is the sidechain's peak level in dBFS; a peak follower with an instant attack and a 50 ms release keeps speech from chattering the gate. While loading or after a failure, an animation-frame poll reports the remaining dry path in `cells.reduction` (`wet: 1` is `-Infinity` dB, `wet: 0.5` about -6.02 dB, full bypass 0 dB); disposal stops the poll. A sidechain keyed by long audio, such as an 808 kick, stays ducked for as long as that audio is above `threshold`: raise `threshold` and shorten `release`, or key from a short signal. There is no hit-time input.

```typescript fragment: generated from the declarations
class Ducker extends Effect<
  {
    depth: SchedulableParam;
    attack: SchedulableParam;
    release: SchedulableParam;
    threshold: SchedulableParam;
  },
  {
    reduction: ReadonlyCell<number>;
  }
> {
  static readonly type: string;
  readonly sidechain: GainNode;
  constructor(ctx: BaseAudioContext, opts?: DuckerOptions);
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | Name `toJSON()` writes and `EffectChain.fromJSON` and `chain.restore` look up. Built-in effects set it; a custom subclass falls back to its class name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `sidechain`        | Connect the trigger signal here: `kick.connect(ducker.sidechain)`. Also listed as `keyInputs.sidechain`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `dispose()`        | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.depth`     | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.attack`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.release`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.threshold` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.wet`       | Linear wet/dry mix 0..1, default 1; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `params.bypass`    | Fades the effect out of the sound in about 15 ms and keeps its settings; the effect stays connected, so there is no connect/disconnect toggling. Passes the full dry signal, also while loading or after a failed load. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.reduction`  | Actual output attenuation in dB (≤ 0; silence = -Infinity), including wet and bypass fades. Updated every 512 audio frames (~12 ms); read or subscribe directly, without manually masking bypass. Loading/error refreshes from the dry path each animation frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.status`     | `"loading"`, `"ready"` or `"error"`; `"ready"` at once for an effect that loads nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.error`      | The cause when `status` is `"error"`, else `null`. A rejection that is not an `Error` is wrapped in one (`"Effect failed to load."`) with the original as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface DuckerOptions extends EffectOptions {
  depth?: number;
  attack?: number;
  release?: number;
  threshold?: number;
}
```

| Member      | What it does                                                            |
| ----------- | ----------------------------------------------------------------------- |
| `depth`     | Gain reduction while the sidechain is above `threshold`, dB. Default 8. |
| `attack`    | Seconds to reach the full `depth`. Default 0.01.                        |
| `release`   | Seconds to recover from the full `depth`. Default 0.3.                  |
| `threshold` | Sidechain peak level that triggers ducking, dBFS. Default -30.          |

<!-- /api -->

### Channel and send buses

<!-- api: effects Channel ChannelOptions Send SendBus SendReceive -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Channel strip: gain → pan → mute → output gate, with post-mute sends into a SendBus. Sends tap the post-mute node (`tap`), so `outputEnabled` gates only the main `output`. `params.gain` and `params.pan` writes smooth over 10 ms automatically; scheduled ramps stay exact. `cells.level` is the post-fader peak in dBFS (-Infinity when silent) over the last 2048 frames (about 45 ms at 44.1 kHz), refreshed every animation frame while the channel lives; bind a meter to it, no analyser needed. Not an `Effect`: it has no `wet`, no bypass and no declared latency. Sends and receive points join the context's latency graph, so a limiter's lookahead on one strip is compensated on the sends and the dry paths alike. The input is `channelCount` channels in `"explicit"` mode, so a mono source is upmixed before the panner.

```typescript fragment: generated from the declarations
class Channel extends AudioProcessor<
  {
    gain: SchedulableParam;
    pan: SchedulableParam;
    muted: Param<boolean>;
    outputEnabled: Param<boolean>;
  },
  {
    level: ReadonlyCell<number>;
  }
> {
  constructor(ctx: BaseAudioContext, opts?: ChannelOptions);
  get input(): GainNode;
  get output(): GainNode;
  get tap(): GainNode;
  send(bus: SendBus, name: string, gain?: number): Send;
  dispose(): void;
}
```

| Member                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`                | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `output`               | Main output, behind the `outputEnabled` gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `tap`                  | Post-pan, post-mute node ahead of the output gate: where sends tap and a post-fader meter reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `send()`               | Sends the post-mute signal into the bus at `gain` (linear) and returns the `Send`; keep it, because it is the only handle to change that send later. Use processor `connect()` for the upstream and return routes too: the send joins that context-wide latency graph, not a separate `defineGraph` solve.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `dispose()`            | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.gain`          | Linear gain (not dB), default 1; writes smooth over 10 ms automatically. Convert from dB with `10 ** (db / 20)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `params.pan`           | Stereo pan -1..1, default 0; writes smooth over 10 ms automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `params.muted`         | Silence the channel and its sends without changing gain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `params.outputEnabled` | `false` silences the main `output` (6 ms fade) while sends keep receiving the post-mute signal. Default `true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cells.level`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

```typescript fragment: generated from the declarations
interface ChannelOptions {
  gain?: number;
  pan?: number;
  muted?: boolean;
  channelCount?: number;
  channelCountMode?: "explicit" | "max";
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gain`             | Initial linear level, nonnegative with 1 as unity; defaults to 1.                                                                                                                                                                                                                                               |
| `pan`              | Initial stereo position, -1 left to 1 right; defaults to 0.                                                                                                                                                                                                                                                     |
| `muted`            | Silence the channel and its sends without changing gain. Default false.                                                                                                                                                                                                                                         |
| `channelCount`     | Output channel count; mono input is upmixed. Default 2.                                                                                                                                                                                                                                                         |
| `channelCountMode` | How the input resolves its channel count. `"explicit"` (default) forces `channelCount` channels, so a mono source is upmixed before the panner. `"max"` follows the connected sources, so a mono source reaches the panner as mono and gets the panner's mono equal-power law (about -3 dB per side at centre). |

One send from a Channel into a SendBus receive point; created by `Channel.send`. `params.gain` writes smooth over 10 ms automatically.

```typescript fragment: generated from the declarations
class Send extends AudioProcessor<
  {
    gain: SchedulableParam;
    enabled: Param<boolean>;
  },
  {}
> {
  constructor(context: BaseAudioContext, gain: number, release: (send: Send) => void);
  get input(): GainNode;
  get output(): GainNode;
  setCompensation(samples: number): void;
  dispose(): void;
}
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`             | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `output`            | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `setCompensation()` | Delays this send by `samples` (0 to one second of the context, clamped) so a host can line it up with other signals feeding the same bus. The delay sits between the level and the gate: `input` and `output` do not change, and a send that is never delayed has no delay node. Takes effect at once, without a ramp. Default 0.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dispose()`         | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.gain`       | Linear send level; writes smooth over 10 ms automatically, scheduled ramps stay exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `params.enabled`    | Gate for this send alone: `false` silences it without touching `gain`, fading over about 6 ms (time constant 0.006 s), so a toggle while playing does not click. Default `true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Named receive points a Channel can send into. Instance-scoped, not a global registry; one per rack. Sends and receives connect through `connect`, so delay compensation covers them.

```typescript fragment: generated from the declarations
class SendBus {
  constructor(ctx: BaseAudioContext);
  define(name: string): SendReceive;
  receive(name: string): SendReceive;
  has(name: string): boolean;
  undefine(name: string): void;
  dispose(): void;
}
```

| Member       | What it does                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `define()`   | Creates the receive point `name`, or returns the existing one; connect it onward with `bus.receive(name).connect(...)`.          |
| `receive()`  | The receive point `name`; throws when `define(name)` has not been called.                                                        |
| `has()`      | True when `define(name)` has been called and `undefine(name)` has not.                                                           |
| `undefine()` | Disconnect and forget one receive point; dispose its sends first. No-op for an undefined name.                                   |
| `dispose()`  | Disconnect all receives; call only after every dependent `Send` is disposed, since this cannot see the sends still feeding them. |

A named receive point on a `SendBus`: connect it onward like any processor, `bus.receive("hall").connect(reverb)`.

```typescript fragment: generated from the declarations
class SendReceive extends AudioProcessor<{}, {}> {
  constructor(context: BaseAudioContext);
  get input(): GainNode;
  get output(): GainNode;
}
```

| Member   | What it does                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------- |
| `input`  | Node that receives sound for `connect(processor)`; undefined (default) for a source.                        |
| `output` | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it. |

<!-- /api -->

### Effect chain

<!-- api: effects EffectChain EffectChainOptions EffectType EffectChainJSON EffectChainJSONEffect EffectChainIssue EffectChainFromJSONOptions EffectChainRestoreOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

An ordered chain of effects between `input` and `output`. The chain owns its effects: `remove` and `dispose` dispose them. Every edit is a short crossfade, so adding, removing or moving an effect never clicks, drops the signal or opens a feedback loop, and the other effects keep their state (a delay's echoes keep ringing). A move runs as a removal followed by an insertion, one after the other; edits made during a hand-over queue behind it. Effects inside a chain take stereo input (a mono source is upmixed). It is an `AudioProcessor` with stable `input` and `output` nodes, declares the sum of its effects' latency and borrows the caller's audio context. `cells.effects` is the current order; an effect or `useValue` that reads it re-runs after every edit. `new EffectChain(ctx, effects, { signal })` disposes the chain and its effects when `signal` aborts.

```typescript fragment: generated from the declarations
class EffectChain extends AudioProcessor<
  Record<never, never>,
  {
    effects: ReadonlyCell<readonly AnyEffect[]>;
  }
> {
  constructor(context: BaseAudioContext, effects?: readonly AnyEffect[], options?: EffectChainOptions);
  get input(): GainNode;
  get output(): GainNode;
  add(effect: AnyEffect, index?: number): void;
  remove(effect: AnyEffect): void;
  move(effect: AnyEffect, index: number): void;
  toJSON(): EffectChainJSON;
  static fromJSON(
    context: BaseAudioContext,
    json: unknown,
    options: EffectChainFromJSONOptions,
  ): {
    chain: EffectChain;
    issues: EffectChainIssue[];
  };
  restore(json: unknown, options: EffectChainRestoreOptions): Promise<EffectChainIssue[]>;
  dispose(): void;
}
```

| Member          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`         | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `output`        | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `add()`         | Inserts `effect` at `index` (default: the end; clamped to the chain's length).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `remove()`      | Takes `effect` out and disposes it once its tail has faded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `move()`        | Moves `effect` to `index` (clamped); the others keep their order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `toJSON()`      | The chain as plain data, `{ version: 1, effects: [{ type, params }] }`: each effect's type name (its class's `static type`) and every primitive parameter value, including `bypass` and `wet`, in order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `fromJSON()`    | Constructs a separate chain, recovering valid parts and reporting skipped bad data by `path`: unknown types, malformed entries and rejected params. Use it for a preview or a caller-composed two-chain morph. It does not await effect readiness, and its `signal` owns the new chain, as with the constructor. This factory does not replace an existing live chain; use its `restore()` method for that. Saved values initialize detached effects immediately; later writes retain normal smoothing.                                                                                                                                                                                                                                                                                                                                                                                   |
| `restore()`     | Transactionally loads a preset into this chain's stable input/output. It validates the complete JSON shape, types, parameter names, values and ranges, then awaits every candidate effect's `ready`. Malformed data or a readiness failure returns issues, disposes the candidate effects, and leaves the live order, settings and wiring unchanged. On success the chain keeps its `input` and `output` (no reconnecting) and publishes the whole target order once; its remove/insert crossfades queue as one batch behind earlier edits, and edits made afterwards queue behind the replacement. A restore's `signal` does not dispose the chain or cancel an already committed batch. The latest pending request wins; supersession, `signal`, or disposal rejects with AbortError. Resolves after the target list is published and its crossfades are queued, not after they finish. |
| `dispose()`     | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources.                                                                                                                                   |
| `cells.effects` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

```typescript fragment: generated from the declarations
interface EffectChainOptions {
  signal?: AbortSignal;
}
```

| Member   | What it does                                        |
| -------- | --------------------------------------------------- |
| `signal` | Aborting disposes the chain and every effect in it. |

What `EffectChain.fromJSON` and `chain.restore` build an effect from: an `Effect` class, or a function returning a configured instance.

```typescript fragment: generated from the declarations
type EffectType = (new (context: BaseAudioContext) => AnyEffect) | ((context: BaseAudioContext) => AnyEffect);
```

```typescript fragment: generated from the declarations
interface EffectChainJSON {
  version: 1;
  effects: EffectChainJSONEffect[];
}
```

| Member    | What it does                                                   |
| --------- | -------------------------------------------------------------- |
| `version` | Serialization schema discriminator; must be 1.                 |
| `effects` | Effects in signal-flow order; an empty list is a bypass chain. |

One effect's saved state: its type name and every primitive parameter value (`bypass` and `wet` included).

```typescript fragment: generated from the declarations
interface EffectChainJSONEffect {
  type: string;
  params: Record<string, number | string | boolean>;
}
```

| Member   | What it does                                                                                 |
| -------- | -------------------------------------------------------------------------------------------- |
| `type`   | Effect constructor identifier used during restoration; unknown identifiers produce an issue. |
| `params` | Serialized unformatted parameter values, in each effect's native units.                      |

A preset problem reported by `EffectChain.fromJSON` or `chain.restore`: `path` locates it in the JSON, e.g. `effects[2].params.frequency`.

```typescript fragment: generated from the declarations
interface EffectChainIssue {
  path: string;
  message: string;
}
```

| Member    | What it does                                                                     |
| --------- | -------------------------------------------------------------------------------- |
| `path`    | Location of invalid serialized data, using the chain's diagnostic path notation. |
| `message` | Human-readable validation explanation; accompanies the invalid data path.        |

```typescript fragment: generated from the declarations
interface EffectChainFromJSONOptions extends EffectChainOptions {
  types: Record<string, EffectType>;
}
```

| Member  | What it does                                                                     |
| ------- | -------------------------------------------------------------------------------- |
| `types` | Maps the `type` names in the JSON to the classes (or factories) that build them. |

One live-preset job; aborting leaves the chain alive and its current preset unchanged.

```typescript fragment: generated from the declarations
interface EffectChainRestoreOptions {
  types: Record<string, EffectType>;
  signal?: AbortSignal;
}
```

| Member   | What it does                                                                    |
| -------- | ------------------------------------------------------------------------------- |
| `types`  | Maps saved type names to effect classes or factories that create new instances. |
| `signal` | Cancels only this pending restore, not the chain.                               |

<!-- /api -->

### Time stretch

<!-- api: effects/time-stretch TimeStretch TimeStretchOptions TimeStretchLoadOptions TimeStretchAnchor TimeStretchEngine -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/effects. Edit the JSDoc in packages/effects/src, not this block. -->

Pitch-preserving offline time-stretch: `AudioBuffer` in, `AudioBuffer` out. `await TimeStretch.load()` uses Signalsmith Stretch (an `OfflineAudioContext` render, no wasm to host); `await TimeStretch.load({ wasmUrl })` uses Rubber Band rendered in a worker, the compiled module cached per URL. Every cancellation (an aborted `signal` or `dispose()`) rejects with an `AbortError`, so `error.name === "AbortError"` tells it from a failure. Importing the `@audiorective/effects/time-stretch` entry avoids evaluating the live effects and creates no nodes or DOM. Processing needs a browser: `OfflineAudioContext` and AudioWorklet for the default engine, Web Workers and WASM for Rubber Band. The Signalsmith engine renders in the page's audio thread, not a Worker, and a started render cannot be cancelled (an abort rejects at once and skips the remaining segments); each Rubber Band job owns its Worker and each Signalsmith job its `OfflineAudioContext`, so concurrent calls are independent. `dispose()` is idempotent, prevents further processing and owns no audio context; failure or cancellation of one job does not prevent another call on a live stretcher. Rubber Band is GPL: the package ships no Rubber Band WASM, you host a `rubberband-wasm3.3` C-ABI build and pass its URL (a `blob:` or object URL works for a file the user picks).

```typescript fragment: generated from the declarations
class TimeStretch {
  readonly engine: TimeStretchEngine;
  static load(options?: TimeStretchLoadOptions): Promise<TimeStretch>;
  process(input: AudioBuffer, options: TimeStretchOptions): Promise<AudioBuffer>;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`           | The engine chosen at `load`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `load()`           | Returns a stretcher on the chosen engine. `"signalsmith"` loads the optional peer `signalsmith-stretch` (rejects with an install hint when absent); `"rubberband"` fetches and compiles the wasm at `wasmUrl` (once per URL). Rejects with RangeError for `"rubberband"` without `wasmUrl` or `"signalsmith"` with one, or for an unknown `engine`; rejects with an `Error` when the wasm URL does not respond 200, and with an `AbortError` when `signal` aborts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `process()`        | Returns a new buffer of `round(input.length * ratio)` frames at the input's sample rate; `ratio` is output duration over input duration (2 plays twice as long). The Signalsmith engine does not limit its output: a full-scale input can come back peaking up to about 1.3 (+2.5 dB), which a float buffer holds but a destination clips; lower the gain (a `-3 dB` `GainNode` or `Limiter`) or limit it downstream if that matters. `process` returns the float samples as they are, so a stretched clip keeps its level relative to an unstretched one. `ratio` must be finite and positive and give a positive safe-integer frame count; the input needs finite samples. Private copies of the source are transferred to each job, so the caller's buffer stays attached and unchanged. Each job produces a complete render with variable processing time. Rejects with RangeError for a bad `ratio`, `anchors` or non-finite samples, with an `Error` for Rubber Band when `Worker` is missing, the module's ABI is unsupported or it lacks anchor support, and with `AbortError` on cancellation. |
| `dispose()`        | Cancels every running job (each rejects with an `AbortError`); later `process` calls throw.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `[Symbol.dispose]` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

```typescript fragment: generated from the declarations
interface TimeStretchOptions {
  ratio: number;
  anchors?: readonly TimeStretchAnchor[];
  loop?: boolean;
  signal?: AbortSignal;
}
```

| Member    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ratio`   | Output length divided by input length: 8 / 10.43 shortens a 92 BPM loop to 120 BPM, so `ratio = fromBpm / toBpm`.                                                                                                                                                                                                                                                                                                                                                                             |
| `anchors` | Optional interior correspondences that move transients locally, in frames. Both frame columns must be strictly increasing integers; `(0, 0)` and `(inputFrames, outputFrames)` are implicit. On a two-second 48 kHz input, `{ ratio: 1, anchors: [{ sourceFrame: 48000, outputFrame: 62400 }] }` moves a transient from 1.0 to 1.3 seconds and keeps the output two seconds long. Both engines honour anchors; a Rubber Band module must export `rb_set_key_frame_map` for jobs with anchors. |
| `loop`    | The input is one loop cycle: the stretcher sees the cycle wrapped with its own ends on both sides and the result is cut back to exactly `round(frames * ratio)` frames, so it wraps back to its start without a seam. Set the `AudioBufferSourceNode`'s `loop` to play it.                                                                                                                                                                                                                    |
| `signal`  | Aborting rejects `process` with an `AbortError`.                                                                                                                                                                                                                                                                                                                                                                                                                                              |

```typescript fragment: generated from the declarations
interface TimeStretchLoadOptions {
  engine?: TimeStretchEngine;
  wasmUrl?: string | URL;
  signal?: AbortSignal;
}
```

| Member    | What it does                                                                                                                                                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`  | The stretch engine. Default: `"rubberband"` when `wasmUrl` is given (existing callers keep their engine), else `"signalsmith"`. `"signalsmith"` renders in an `OfflineAudioContext` and needs no wasm; its output can overshoot full scale (see `process`). |
| `wasmUrl` | URL of the Rubber Band WebAssembly build (rubberband-wasm 3.3 C ABI). Fetched and compiled once per URL. Required by, and only valid with, the `"rubberband"` engine.                                                                                       |
| `signal`  | Aborting rejects `load` with an `AbortError`.                                                                                                                                                                                                               |

An interior correspondence in frames at the buffer's sample rate.

```typescript fragment: generated from the declarations
type TimeStretchAnchor = Readonly<{
  sourceFrame: number;
  outputFrame: number;
}>;
```

| Member        | What it does                                                                       |
| ------------- | ---------------------------------------------------------------------------------- |
| `sourceFrame` | Source position in sample frames per channel, measured from frame 0.               |
| `outputFrame` | Corresponding output position in sample frames per channel, measured from frame 0. |

`"signalsmith"` (MIT, no wasm to host, needs the optional peer `signalsmith-stretch`) or `"rubberband"` (GPL wasm you host).

```typescript fragment: generated from the declarations
type TimeStretchEngine = "signalsmith" | "rubberband";
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/effects`

```text
values: AutoWah, BitCrusher, Channel, Compressor, Convolver, Distortion, Ducker, Effect, EffectChain, Equalizer,
  FeedbackDelay, Filter, FrequencyShifter, Limiter, Phaser, PingPongDelay, PitchShift, Reverb, Send, SendBus,
  SendReceive, Vibrato, reverbImpulse
types: AnyEffect, AutoWahOptions, BitCrusherOptions, ChannelOptions, CompressorOptions, ConvolverOptions, Disposer,
  DistortionOptions, DuckerOptions, EffectBuildHelpers, EffectBuildResult, EffectChainFromJSONOptions, EffectChainIssue,
  EffectChainJSON, EffectChainJSONEffect, EffectChainOptions, EffectChainRestoreOptions, EffectOptions, EffectStatus,
  EffectType, EqualizerOptions, FeedbackDelayOptions, FilterOptions, FrequencyShifterOptions, LimiterOptions,
  PhaserOptions, PingPongDelayOptions, PitchShiftEngine, PitchShiftOptions, ReverbOptions, StretchOptions,
  VibratoOptions, WetArm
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
