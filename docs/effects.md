---
title: Effects
---

DSP effects for audiorective — the Tone.js replacement set. Sixteen `Effect` classes (fifteen effects plus `Ducker`), a `Channel` strip, a `SendBus`, an [`EffectChain`](#effectchain) that orders any of them, and dB conversion helpers are built on `@audiorective/core`. [`TimeStretch`](#timestretch) provides separate offline processing of `AudioBuffer`s.

## Install

```bash
pnpm add @audiorective/effects
```

## The contract

Every live effect in this package is an `AudioProcessor` with a stable `input: GainNode` and `output: GainNode`, so it drops into `defineGraph` like any other processor. Continuous controls are `SchedulableParam`s (rampable, sample-accurate); controls that must rebuild a node (a WaveShaper curve, a filter type) are plain `Param`s. Every effect has `params.wet: SchedulableParam` (default `1`) — a linear crossfade between the dry input and the processed signal, computed from one automation signal so both arms land in step on a ramp. Writes to a continuous effect param (`wet`, gain, frequency, delay time, …) ramp over 10 ms (`smoothing`), so a dragged slider never clicks; scheduled ramps are exact. Every effect also has `params.bypass: Param<boolean>` (option `bypass`, default `false`): it fades the effect out of the sound in about 15 ms, keeps its settings and stays connected, so there is no connect/disconnect toggling. While an effect is loading or has failed, its wet arm is muted and the dry share stays at `1 − wet`: a fully wet send return is silent, so it cannot duplicate the original dry track. Bypass always passes the full dry signal, including while loading or after failure. Each effect declares `latency` (samples) or lets it derive from its internal `defineGraph` — unless documented otherwise below, an effect's latency is its wet arm's latency, since the dry arm is delay-compensated to match. Live processors accept a `BaseAudioContext`, so the same code runs live or through `renderOffline` (from `@audiorective/core`). Every effect has `cells.status: ReadonlyCell<"loading" | "ready" | "error">` (`"ready"` at once for an effect that loads nothing), `cells.error: ReadonlyCell<Error | null>`, and `ready: Promise<void>`, which resolves when the status is `"ready"` and rejects with the cause when loading fails. The separate `TimeStretch` class has no audio nodes, context, `wet`, or `Effect` inheritance.

## Writing your own effect

A custom effect extends `Effect` and passes `super()` one build callback. The callback creates the wet arm's nodes and returns them with the params: `{ input, output, params, cells?, latency?, loading? }`. `input` and `output` are the wet arm, what `wet` blends with the dry input; one node can be both. Create every node through `own(node)` (it returns the node): `dispose()` stops owned sources (`OscillatorNode`, `ConstantSourceNode`, `AudioBufferSourceNode`), calls `dispose()` on an owned `AudioProcessor` or any object with a `dispose()`, tells an owned `AudioWorkletNode`'s processor to stop and disconnects the rest, so the subclass needs no `dispose()` of its own. The callback gets the same helpers as `AudioProcessor`'s (`param`, `schedulableParam`, `cell`, `worklet`; a node made with `worklet(name)` is owned already), so there are no nodes to build before `super()` and no default-argument tricks. Wire the nodes with `.connect()` inside the callback; an `AudioWorkletNode` may be the arm's `input` or `output` directly (declare its `latency`; the effect puts a gain on each side because a bare worklet cannot be a graph endpoint).

A `min`/`max` on a param is information for a UI and for the parameter list, not a limit: a write outside it reaches the node. To refuse a bad value (NaN, a value no node can take) give the param a `validate`; to bring a value into a safe range for a node (a delay time below its `maxDelayTime`, a frequency below Nyquist), clamp in the `bind.map` or `bind.set` that feeds it ([core](./core.md) says why `min`/`max` are not enforced).

The callback may declare `latency` (a fixed number or a `Param<number>`) or leave it to derive from an `AudioProcessor` wet arm. A declared latency also delays the dry path by whatever the wet arm does not already account for (the declared value minus the arm processor's own `latency`, nothing for a declared `0`), so bypass and a partial `wet` stay aligned with the wet arm even when it is plain Web Audio nodes. An arm that loads asynchronously returns `loading: true` and calls `this.track(promise)` once; the wet arm stays muted until the promise resolves (the dry share remains `1 − wet`), and `cells.status`, `cells.error` and `ready` follow it. Set `static type` to the name `EffectChain.toJSON()` should write. `Effect`, `EffectStatus`, `WetArm`, `EffectOptions`, `EffectBuildHelpers`, `EffectBuildResult`, `Disposer` and `WorkletUnavailableError` are exported from `@audiorective/effects` for this purpose.

The earlier form, `super(ctx, { input, output }, ({ param }) => ({ params, cells }), opts)` with the nodes built as locals before `super()` and a hand-written `dispose()`, still works and is how the built-in effects written before this form are authored; new code should use the build-callback form.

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

`AnyEffect` is the exported common type for heterogeneous insert lists and shared controls over `params.wet`, `params.bypass`, `cells.status` and `ready`. Effect-specific params remain typed on each concrete effect.

### An effect that runs on the audio thread

When the sound needs per-sample code that no built-in node provides, put it in an AudioWorklet. The built-in [`BitCrusher`](#bitcrusher), [`FeedbackDelay`](#delays-feedbackdelay-and-pingpongdelay), [`AutoWah`](#autowah) and [`Vibrato`](#vibrato) are written this way, with the build-callback form. This bit crusher has `bits` (1 to 16) and `rate` (Hz, sample-and-hold) params. The pieces:

- **Register before you construct the node.** `registerWorklet(ctx, name, source)` takes the processor as a JavaScript string, loads it once per context and works on an `OfflineAudioContext`. The module is not there yet when the constructor returns, so the `AudioWorkletNode` is created when the promise resolves.
- **Wrap the node in an `AudioProcessor` that declares `latency: 0`.** An `AudioWorkletNode` can hide any amount of delay, so the graph cannot know it and refuses a bare one. The wrapper states the latency, and its `input` and `output` are the wet arm.
- **Mute the wet arm until the module is there.** `loading: true` plus `this.track(readyPromise)` keeps the wet arm silent (the dry share stays `1 − wet`) and drives `cells.status`, `cells.error` and `ready`.
- **Bind params to the node's `AudioParam`s.** The wrapper makes `schedulableParam`s at once, so `bits` and `rate` can be set before loading; `rebind` points them at `node.parameters` when the node exists and re-applies the current values.
- **Derive hold state from `currentFrame`.** The processor decides when to take a new sample from the frame number, not from a counter it increments, because state derived from an accumulator drifts between renders and two offline renders of the same song would differ.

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

`packages/effects/tests/worklet-effect-example.browser.test.ts` runs this code in an `OfflineAudioContext`: it checks the effect becomes `ready`, `bits: 3` quantises a sine, two renders are sample-identical, `latency` is 0 and bypass passes the input.

To use it on a DAW track, wrap it in an effect definition. `Workspace` waits for `ready` before it plays or renders, and bounces include the effect ([custom effects](./daw-mixing.md#custom-effects)):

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

The same effect without the wrapper `AudioProcessor`, in the build-callback form (this is how the built-in `BitCrusher` is written). The callback runs before the module is loaded, so it builds the arm from gain nodes, returns `loading: true`, declares the params with `schedulableParam` (unbound until the worklet exists) and finishes the job when `registerWorklet` resolves: it makes the node through `own`, points the params at `node.parameters` with `rebind`, and wires it between the gains. A node that arrives after `dispose()` must not be made, which a flag set by an owned `{ dispose }` object handles.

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

| Class              | Constructor options (defaults)                                                                                                     | Params                                                                                  | Cells                                                 | Latency                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `Filter`           | `frequency` (350), `type` (`"lowpass"`), `Q` (1), `gain` (0), `rolloff` (`-12`, one of `-12\|-24\|-48`)                            | `frequency`, `Q`, `gain`: `SchedulableParam`; `type`: `Param<BiquadFilterType>`         | —                                                     | 0                                                                                                                       |
| `Distortion`       | `distortion` (0.4, 0..1), `curve` (a soft clip), `oversample` (`"none"`, `"2x"` or `"4x"`)                                         | `distortion`: `Param<number>`                                                           | —                                                     | 0 (`"none"`), 11 (`"2x"`), 19 (`"4x"`) samples                                                                          |
| `Phaser`           | `frequency` (0.5 Hz), `octaves` (3), `baseFrequency` (350), `Q` (10), `stages` (10)                                                | `frequency`, `Q`: `SchedulableParam`; `octaves`, `baseFrequency`: `Param<number>`       | —                                                     | 0                                                                                                                       |
| `FrequencyShifter` | `frequency` (0 Hz)                                                                                                                 | `frequency`: `SchedulableParam`                                                         | —                                                     | 0                                                                                                                       |
| `PingPongDelay`    | `delayTime` (0.25 s), `feedback` (0.2), `maxDelay` (1 s)                                                                           | `delayTime`, `feedback`: `SchedulableParam`                                             | —                                                     | 0                                                                                                                       |
| `FeedbackDelay`    | `delayTime` (0.3 s), `feedback` (0.35), `tone` (20000 Hz), `maxDelay` (1 s)                                                        | `delayTime`, `feedback`, `tone`: `SchedulableParam`                                     | —                                                     | 0                                                                                                                       |
| `BitCrusher`       | `bits` (8, 1..16), `downsample` (4, 1..256)                                                                                        | `bits`, `downsample`: `SchedulableParam`                                                | —                                                     | 0                                                                                                                       |
| `AutoWah`          | `sensitivity` (0.5), `baseFrequency` (250 Hz), `octaves` (3), `attack` (0.01 s), `release` (0.3 s), `Q` (5), `type` (`"bandpass"`) | `sensitivity`, `baseFrequency`, `octaves`, `attack`, `release`, `Q`: `SchedulableParam` | —                                                     | 0                                                                                                                       |
| `Vibrato`          | `rate` (5 Hz, 0.5..20), `depth` (30 cents, 0..100)                                                                                 | `rate`, `depth`: `SchedulableParam`                                                     | —                                                     | `round(0.01 * sampleRate)` samples (the resting delay)                                                                  |
| `Reverb`           | `decay` (1.5 s, 0.1..10), `preDelay` (0.01 s, 0..1)                                                                                | `preDelay`: `SchedulableParam`; `decay`: `Param<number>`                                | —                                                     | 0                                                                                                                       |
| `Convolver`        | `buffer`, `url`, `normalize` (true)                                                                                                | —                                                                                       | `buffer: ReadonlyCell<AudioBuffer \| null>`           | 0                                                                                                                       |
| `PitchShift`       | `pitch` (0 semitones), `engine` (`"granular"`), `windowSize` (0.1 s, granular only), `stretch` (stretch-engine options)            | `pitch`: `Param<number>`                                                                | —                                                     | granular: `windowSize / 2 * sampleRate` samples, fixed; stretch: reported by the engine, updated as the node reports it |
| `Compressor`       | `threshold` (-24 dB), `ratio` (4), `knee` (6 dB), `attack` (0.003 s), `release` (0.25 s), `makeup` (0 dB), `lookAhead` (0 s)       | `threshold`, `ratio`, `knee`, `attack`, `release`, `makeup`: `SchedulableParam`         | `reduction: ReadonlyCell<number>` (dB, ≤ 0)           | `lookahead * sampleRate` samples, fixed at construction                                                                 |
| `Limiter`          | `threshold` (-1 dB), `release` (0.05 s), `lookAhead` (0.005 s)                                                                     | `threshold`, `release`: `SchedulableParam`                                              | `reduction: ReadonlyCell<number>` (dB, ≤ 0)           | `lookahead * sampleRate` samples, fixed at construction                                                                 |
| `Ducker`           | `depth` (8 dB), `attack` (0.01 s), `release` (0.3 s), `threshold` (-30 dBFS)                                                       | `depth`, `attack`, `release`, `threshold`: `SchedulableParam`                           | `reduction: ReadonlyCell<number>` (dB, ≤ 0)           | 0                                                                                                                       |
| `Channel`          | `gain` (1, linear), `pan` (0), `muted` (false), `outputEnabled` (true), `channelCount` (2), `channelCountMode` (`"explicit"`)      | `gain`, `pan`: `SchedulableParam`; `muted`, `outputEnabled`: `Param<boolean>`           | `level: ReadonlyCell<number>` (post-fader peak, dBFS) | not an `Effect` subclass — no `wet`, no declared latency                                                                |

Every effect except `Channel` also exposes `params.wet: SchedulableParam` (default 1), `params.bypass: Param<boolean>` and the `status`/`error` cells. `Channel` is a strip (gain → pan → mute → output gate) with a post-mute `tap` for sends and per-send `enabled` flags (see [Channel and SendBus](#channel-and-sendbus)), not a wet/dry effect, and sits outside the `Effect` base class.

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

`Filter`'s `params.type` is built with core `choices` (the eight `BiquadFilterType` names; `filter.params.type.choices` lists them), so a write outside the list throws a `RangeError` naming them and the filter keeps the type it plays. It is the only built-in effect param with a fixed list of non-numeric values: the other plain params are booleans (`bypass`, `Channel.enabled`, `muted`, `outputEnabled`), whose type already limits them, and the rest are numeric.

### Filter Q

`params.Q` runs from −40 to 1000 and means what Web Audio's `BiquadFilterNode.Q` means for the current `type`:

| `type`                                    | Unit of `Q`                                     | Notes                                                                                                                                                                                                  |
| ----------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lowpass`, `highpass`                     | decibels of resonance: `Q_linear = 10^(Q / 20)` | `0` is no resonance bump, `-3.0103` (`20·log10(√½)`) is Butterworth, flat to the corner; the default `1` is a slight +1 dB peak. Negative values are valid.                                            |
| `bandpass`, `notch`, `allpass`, `peaking` | linear quality factor, must stay above 0        | At 0 or below the filter degenerates without throwing or producing NaN: `bandpass` and `allpass` pass the signal unchanged, `notch` is silent, `peaking` is a flat boost of `gain` at every frequency. |
| `lowshelf`, `highshelf`                   | ignored                                         | The shelf slope is fixed.                                                                                                                                                                              |

With `rolloff` `-24` or `-48` the filter is two or four biquads in series and the same `Q` is applied to every stage. Two Butterworth stages (`Q: -3.0103`, `rolloff: -24`) make a Linkwitz-Riley 4th-order response (−6 dB at the corner), so a `lowpass` and a `highpass` at the same `frequency` sum flat (within 0.1 dB, tested) and form a crossover; see [Three-band isolator with kill](#three-band-isolator-with-kill).

### Filter frequency response

`filter.getFrequencyResponse(frequencies, magnitudes, phases)` fills equal-length `Float32Array` results. Use Hz for frequency, linear amplitude for magnitude and radians for phase. The snapshot includes all stages selected by `rolloff` and the phase-sensitive wet/dry sum. It reads the same current parameter values exposed to other observers. Use it with a standalone [EQ editor](./widgets.md#spectrum-and-eq-editor) or through an effect chain.

### Three-band isolator with kill

A DJ-style low, mid and high isolator cannot be built from [`Equalizer`](#parametric-equalizer): its bands are peaking filters that stop at ±24 dB and only cut around their centre frequency, so no band can be removed completely. Split the signal with Linkwitz-Riley crossovers instead (a `Filter` pair with `rolloff: -24` and `Q` of −3.0103 dB, see [Filter Q](#filter-q)), put a `GainNode` on each band, and kill a band by setting its gain to 0.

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

With all three gains at 1 the sum is flat within 0.1 dB from 40 Hz to 10 kHz (the two crossovers add up to an allpass). The kill is as deep as the neighbouring crossover slopes allow, since each band's edge leaks into the next: measured with sines at 250 Hz and 2.5 kHz corners, killing a band leaves −56 dB at 50 Hz (low), −34 dB at 790 Hz (mid) and −55 dB at 10 kHz (high), and the bands that stay on lose under 1.5 dB at their own centres. The mid band is two corners wide, so its kill is shallowest; spread the corners further apart for a deeper mid kill. The recipe is mirrored by `packages/effects/tests/isolator.test.ts`.

### Frequency-coloured waveform

A DJ waveform that shows where the energy sits (bass blue, mids amber, highs white) is the [isolator](#three-band-isolator-with-kill) run offline, one band per output channel, then [`summarizePeaks`](core-pcm.md#pcm-peak-summaries) on each channel. No analysis package is involved, and the layers match the mixer EQ exactly: what the LOW kill removes is the blue layer.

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

Draw the three `rms` arrays as layers, low at the back and tallest, high in front and shortest, so all three show where all three play. Scale each band by its own loudest bin rather than one shared scale: the high band carries far less energy than the bass and would otherwise be a thin line, and "the bass drops out here" is what the picture is for. For a whole-track overview, merge runs of fine bins (the RMS of equal-length bins is the root of their mean square) instead of summarising again. The colours describe frequency, not instruments: a vocal and a snare both land in the mid band.

Cost, measured in Chrome on a 4:35 stereo track at 44.1 kHz: the offline render takes about 4 s on the rendering thread and does not block the page; the three summaries are main-thread passes of under 100 ms each, so yield between them. Start it after the track is playable and draw a single-colour waveform until it lands.

### Parametric equalizer

`Equalizer(context, { bands, wet? })` chains peaking Filter bands. Give each band a center `frequency` in 20–20,000 Hz, `gain` from −24 to +24 dB and `q` from 0.1 to 20. The band controls on `equalizer.bands` are schedulable Params; the same Params are registered in `equalizer.params` as `band<i>Frequency`, `band<i>Gain` and `band<i>Q` (zero-based `i`). Call `setBands()` with the same number of bands to update an existing bank. `params.wet` controls one wet/dry mix around the entire chain.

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

`getFrequencyResponse(frequencies, magnitudes, phases)` uses the same equal-length arrays as Filter and includes the phase-sensitive global wet/dry mix. Use these bands and magnitudes with [mountEqEditor](./widgets.md#spectrum-and-eq-editor). The equalizer owns its filters and borrows the context.

If you see `Equalizer frequency response arrays must have the same length.`, allocate one magnitude and one phase entry for each frequency. If `setBands()` rejects a change in band count, create a new equalizer for the new topology.

### Notes on individual effects

- **Distortion.** See [Distortion: curve and oversampling](#distortion-curve-and-oversampling) below. The default curve is Tone's shape normalized to unity peak, so `distortion = 0` passes the signal unchanged (no coloration), and any `distortion` above 0 raises the level of a quiet signal a lot: see [Level](#distortion-level). Silence in is silence out (no DC offset) at every drive.
- **Phaser.** The wet arm sums the dry input with the phased signal at equal gain — that sum is what produces the notches, and `wet` blends between the plain dry input and that summed signal. With an even `stages` count, no notch sits exactly at `baseFrequency`.
- **PingPongDelay.** Input is summed to mono and enters on the left delay line, then bounces through the cross-feedback path to the right and back. The line runs in an AudioWorklet, so every echo is exactly `delayTime` after the one before, to the sample (a native `DelayNode` loop adds a render quantum, 128 samples, on every pass, and the repeats drift). It is `"loading"` until the worklet is in: `await ready` before an offline render. A `delayTime` change glides the line, so the repeats bend in pitch and never click. See [Delays: FeedbackDelay and PingPongDelay](#delays-feedbackdelay-and-pingpongdelay).
- **FeedbackDelay, BitCrusher, AutoWah, Vibrato.** Worklet effects with their own sections: [Delays](#delays-feedbackdelay-and-pingpongdelay), [BitCrusher](#bitcrusher), [AutoWah](#autowah) and [Vibrato](#vibrato).
- **Compressor / Limiter / Ducker.** See [Compressor and Limiter](#compressor-and-limiter) and [Ducker](#ducker) below.
- **PitchShift.** See [PitchShift engines](#pitchshift-engines) below.
- **Convolver.load().** The latest call to `load(url)` wins — an in-flight load that's superseded by a newer one is discarded silently. While no impulse response is in place (`cells.status` is `"loading"`, or `"error"` after a failed `load()`) only its `1 − wet` dry share passes; `wet: 1` stays silent. `load(url)` returns `ready`, which rejects with the fetch or decode error that `cells.error` also holds, and each `load()` or `buffer` assignment re-arms it. `cells.buffer` is the read-only cell behind the `buffer` accessor. A `load()` that settles after `dispose()` is ignored. The `buffer` accessor is a tracked read: an effect that reads `convolver.buffer` re-runs when the buffer changes (assignment or `load`).

## Delays: FeedbackDelay and PingPongDelay

`FeedbackDelay` is an echo: repeats `delayTime` apart, each `feedback` times the level of the one before. `PingPongDelay` is the same line cross-fed between the channels, so the repeats alternate left and right. Both run their delay line in an AudioWorklet, because a native `DelayNode` inside a feedback loop adds at least one render quantum (128 samples) on every pass: the repeats of a 380 ms echo then land 18240, 18368, 18240, 18368 samples apart at 48 kHz instead of 18240 each time. The worklet line makes every repeat exactly `delayTime` after the one before, to the sample, at any sample rate, with no `OfflineAudioContext` or graph-cycle workaround.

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

| Param       | Unit and range                                     | What it does                                                                                                                                                                              |
| ----------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delayTime` | seconds, 0..`maxDelay` (default 1, at most 60)     | Time between repeats. The line reads at a fractional position (cubic interpolation) when the time is not a whole number of samples, and glides to a new value with a 15 ms time constant. |
| `feedback`  | linear 0..0.99                                     | Level of each repeat against the one before. Inside the loop it is capped at 0.999, so a written 1 or 1.5 still decays; near 1 the repeats last for minutes and never grow.               |
| `tone`      | Hz, 20..20000 (`FeedbackDelay` only; 20000 is off) | A one-pole low-pass in the loop: the first repeat stays bright and later ones roll off. The loop reads that filter's low-frequency delay earlier, so the spacing holds with it in.        |

`PingPongDelay` has `delayTime` and `feedback` only. Its input is summed to mono and enters the left line: the first repeat is on the left at half the mono level of a one-channel impulse, the second on the right at `feedback` times that, and so on. `FeedbackDelay` keeps the channels apart (each has its own line) and takes stereo in, stereo out.

`latency` is 0 for both: the delay is the effect, and a `delayTime` of 0 with no feedback is a plain wire. `wet` is the echo level against the dry signal. A DC offset in the input cannot pile up in the loop (a 5 Hz DC blocker sits in it), and a `feedback` change, a `tone` change and a `delayTime` glide are all continuous, so none of them clicks. `maxDelay` above 60 seconds or not above 0 throws.

## BitCrusher

`BitCrusher` reduces bit depth and sample rate, in an AudioWorklet. `bits` rounds every sample to a grid of 2^(bits − 1) steps either side of zero: at 4 bits a sine takes 17 levels at multiples of 1/8, with no DC offset, because the grid is symmetric about zero. `downsample` samples the signal once every N frames and holds it, with no anti-alias filter (that is the sound): at 48 kHz a `downsample` of 8 behaves like 6 kHz sampling.

```typescript
import { BitCrusher } from "@audiorective/effects";

const crush = new BitCrusher(ctx, { bits: 6, downsample: 3, wet: 0.7 });
synth.connect(crush.input);
crush.output.connect(ctx.destination);
await crush.ready;
crush.params.bits.value = 4; // the grid glides over about 10 ms
crush.params.downsample.value = 8; // a whole number of frames; fractions hold for 8 or 9 frames in turn
```

`bits` is 1..16 and glides with a 10 ms time constant, so a knob turn moves the quantiser grid without a click (it passes through fractional bit depths on the way). `downsample` is 1..256, 1 being no reduction. The hold position comes from the frame number, not a counter, so two renders of the same signal are sample-identical. Silence in is silence out. `latency` is 0.

## AutoWah

`AutoWah` follows the loudness of what it hears and moves a filter with it: a pick opens it, and it closes again over the `release` time. A worklet follows the input level with separate `attack` and `release` time constants (a native node follows at one speed both ways, so its release is as fast as its attack) and turns the level into a cutoff, which sweeps a native band-pass (default) or low-pass `BiquadFilterNode`.

```typescript
import { AutoWah } from "@audiorective/effects";

const wah = new AutoWah(ctx, { sensitivity: 0.5, baseFrequency: 250, octaves: 3, attack: 0.01, release: 0.3, Q: 5, wet: 0.8 });
guitar.connect(wah.input);
wah.output.connect(ctx.destination);
await wah.ready;
wah.params.sensitivity.value = 0.8; // plays harder, opens further
wah.params.release.value = 0.5; // half a second to close
```

The cutoff is `baseFrequency * 2^(octaves * sweep)` with `sweep = clamp(level * sensitivity * 20, 0, 1)`, where `level` is the followed absolute level of the input (1 is full scale). Sensitivity 0 leaves the filter at `baseFrequency`; at 0.5 a level of 0.1 opens it fully. `attack` and `release` are time constants in seconds (the follower covers 63% of a step in that time): a 0.05 s attack opened to 63% in 0.050 s and a 0.4 s release closed to 37% in 0.400 s in the measurement. `Q` is linear for both types (a low-pass `BiquadFilterNode` takes decibels; the effect converts). `type` (`"bandpass"` or `"lowpass"`) is fixed at construction. Sensitivity, `baseFrequency` and `octaves` glide over 10 ms. The wet arm is quieter than the dry signal (a band-pass keeps a slice of the spectrum); blend with `wet`. `latency` is 0.

## Vibrato

`Vibrato` moves the pitch up and down: a short delay line whose delay a sine LFO sweeps, in an AudioWorklet. `rate` is the LFO speed in hertz and `depth` is the peak pitch deviation in cents (100 is a semitone). The sweep is sized from both on every sample, so the cents stay right when `rate` changes (a delay sweep of fixed length would double the depth when the rate doubles).

```typescript
import { Vibrato } from "@audiorective/effects";

const vibrato = new Vibrato(ctx, { rate: 5, depth: 30 });
guitar.connect(vibrato.input);
vibrato.output.connect(ctx.destination);
await vibrato.ready;
vibrato.params.rate.value = 7; // the depth stays 30 cents
vibrato.params.depth.value = 60; // glides over about 10 ms; the LFO phase never jumps
```

Measured at 44.1 and 48 kHz on a 440 Hz sine, `depth: 50` gives 50 cents of peak deviation (up and down within a cent and a half of each other) at 3 Hz and at 8 Hz, at the rate asked within 2%, centred on 440 Hz. A very low `rate` with a deep `depth` needs more sweep than the delay line has and tops out there (depth 100 reaches its full cents from 1 Hz up). Use the full `wet` of 1 for a clean vibrato: a partial `wet` mixes the pitch-moving copy with the dry one and they beat.

`latency` is the line's resting delay, 10 ms (`Math.round(0.01 * sampleRate)` samples): it is declared, so the dry share of a partial `wet` is delayed to match and a graph keeps parallel paths aligned. An impulse crosses the line at exactly that delay while the sweep is at zero (`depth: 0`, or at the start of a note).

## Distortion: curve and oversampling

`Distortion` is a waveshaper: `distortion` (0..1, default 0.4) is the drive, `curve` the transfer function, `oversample` how much it is band-limited against aliasing. Writes to `params.distortion` glide on every path, so a dragged knob never clicks.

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

- **`curve`** maps an input from -1 to 1 to an output. It is sampled once at construction, at 4097 points over -1..1 (both ends included), and read back with linear interpolation by the native `WaveShaperNode` and by the oversampled worklet alike, so `"none"` and `"2x"`/`"4x"` play the same shape apart from aliasing. An input beyond ±1 is clamped to the ends of the table. A curve that returns a non-finite number for any sampled input throws.
- **`distortion` with the default curve** sets how hard it clips (Tone's shape; `0` passes the signal unchanged, `1` is close to a square) and, with it, the level: `0` is unity for every input within ±1, but the curve's slope at the origin grows with `distortion`, so a quiet signal comes out louder, not only more distorted ([Level](#distortion-level)). **With a custom `curve`** it is a pre-gain in front of the curve, from 0 dB at `0` to +24 dB at `1` (`10 ** (24 * distortion / 20)`), so the default `0.4` pushes the curve with +9.6 dB; the curve itself never changes. Pass `distortion: 0` to hear the curve alone. The pre-gain is never below 0 dB, so a custom curve cannot be driven by a signal quieter than the one it receives: a stage that needs input gain below unity (a hot signal that must be attenuated before a clipper) needs its own `GainNode` in front of the `Distortion`.
- **Inputs are clamped to ±1, also at `distortion: 0`.** The curve is defined on -1..1, so a sample beyond that is held at the curve's end value: `0` is unity only for a signal that stays within ±1. Measured (offline, 48 kHz, constant input, `distortion: 0`): inputs 0.5, 1, 1.5, -1.5 and 3 come out 0.5, 1.0, 1.0, -1.0 and 1.0 on `"none"`, `"2x"` and `"4x"` alike. A signal that peaks above 1 (a sum of voices, a boosted input) is flattened to ±1 by a `Distortion` set to `0`, so lower the level before it or use a custom `curve` that covers the range.
- **How a drive change stays click-free.** The default curve on `"none"` crossfades between prebuilt shaper arms over 10 ms (a curve is replaced only on a silent arm). A custom curve on `"none"` glides the pre-gain (time constant 3 ms). The oversampled worklet glides the drive itself, per sample, with the same 3 ms time constant, so the curve is never swapped.
- **`oversample`** is `"none"` (default), `"2x"` or `"4x"`. `"none"` is the native `WaveShaperNode` with no worklet: latency 0, `ready` already resolved. `"2x"` and `"4x"` run in the effect's own worklet with linear-phase half-band filters (23 taps at 2x; 35 and 9 taps at 4x) and declare their exact latency, so a graph that sums a parallel dry path stays in phase. `cells.status` is `"loading"` until the module is in, then `"ready"` (or `"error"` with `ready` rejecting, as for every worklet effect); only the dry share passes meanwhile, so `await ready` before the first sound. The worklet follows the input's channel count.

<a id="distortion-level"></a>**Level.** The default curve is normalized so its peak is `1` at every `distortion`, which makes `0` unity gain and every other value louder than the input for any signal below full scale: the curve's slope at 0 is `1 + k / π` with `k = 100 × distortion` (1 at `0`, 4.2 at `0.1`, 9.6 at `0.27`, 32.8 at `1`), so a small signal is lifted more than a large one, and a signal that peaks at `1` only has its tops flattened. Gain of the fundamental of a 441 Hz sine (output component over input amplitude, dB; offline render, native path, 44.1 kHz; the same table is pinned in `packages/effects/tests/distortion-idle.browser.test.ts`):

| input peak | `0` | `0.1` | `0.27` | `0.4` (default) | `0.6` | `1`   |
| ---------- | --- | ----- | ------ | --------------- | ----- | ----- |
| 0.05       | 0   | +11.3 | +17.0  | +19.1           | +21.0 | +23.1 |
| 0.229      | 0   | +8.3  | +11.3  | +12.2           | +12.9 | +13.6 |
| 0.5        | 0   | +5.2  | +6.6   | +7.0            | +7.3  | +7.6  |
| 1          | 0   | +1.3  | +1.7   | +1.8            | +1.9  | +2.0  |

The output peak of the 0.229 sine at `0.27` is 0.74 (+10.2 dB peak, +11.3 dB fundamental), and its third harmonic is 16 dB below the fundamental. So a drive control on a fixed-level source changes loudness by up to +13 dB, not only tone; a level that must stay put needs a gain after the `Distortion` that the app sets from `distortion` (or from a measurement like the one above). The `"2x"` and `"4x"` paths and a custom `curve` follow their own curves: a custom `curve` adds its pre-gain (0 to +24 dB) before the curve, so its level is whatever `curve(gain × x)` gives.

Measured on a 3 kHz sine through the default curve at `distortion = 1` at 44.1 kHz (the strongest component that is not a harmonic of the tone, relative to the fundamental; offline render in Chromium). The native shaper's own `oversample` (no longer used) is listed for comparison:

| `oversample` | Latency, samples (any sample rate) | Alias, default curve at drive 1 | Alias, `tanh(3x)` at drive 0.5 | Native `WaveShaperNode` oversample (before) |
| ------------ | ---------------------------------- | ------------------------------- | ------------------------------ | ------------------------------------------- |
| `"none"`     | 0                                  | -21.7 dB                        | -20.9 dB                       | 0 samples, -21.7 dB                         |
| `"2x"`       | 11 (0.25 ms at 44.1 kHz)           | -34.6 dB                        | -40.0 dB                       | 128 samples, -33.7 dB                       |
| `"4x"`       | 19 (0.43 ms at 44.1 kHz)           | -47.0 dB                        | -61.9 dB                       | 192 samples, -46.5 dB                       |

The latency is the peak of the impulse response, which is also its first arrival above half the peak (the linear-phase filters ring a few samples before it at a level far below audibility); `assertLatency(build, { threshold: 0.5, tolerance: 0, ready })` from `@audiorective/devtools` confirms it at 44.1 and 48 kHz. How low the aliasing goes depends on the curve: a near-square shape (the default at full drive, or a hard `tanh` at +24 dB) puts energy far above the oversampled band that no 4x stage can remove, so it stops improving near -47 to -59 dB; a smoother curve or a lower drive reaches -60 dB and beyond at `"4x"`. Pick `"none"` when CPU and latency matter more than aliasing, `"2x"` as the cheap middle, `"4x"` for a high-gain preamp.

**Stacking oversampled stages.** Each `"2x"` or `"4x"` `Distortion` adds its own declared latency (11 or 19 samples) and resamples on its own, so stages in series add their latencies and their resampling filters. A three-stage preamp made of three 4x `Distortion`s measured 57 samples (3 x 19) of latency, and its aliasing was higher than a single worklet that oversamples once around all three stages: -65.9 dB against -72.0 dB for a 3 kHz sine at full gain at 44.1 kHz, and -79.4 dB against -134.7 dB at 48 kHz (one measurement of one preamp, offline render in Chromium; other curves and gains will differ). For a multi-stage nonlinearity where latency matters, write one custom worklet that oversamples once around all the stages (see the `audio-processor-authoring` skill) rather than chaining oversampled `Distortion`s; chain them when each stage is separate by design, such as a distortion pedal before an amp, and the extra latency is declared and compensated anyway.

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

`PitchShift` has one param surface — `pitch` in semitones (-24..24) — over two interchangeable engines, chosen with `engine`. `pitch` is a JS-rate `Param<number>`, not a `SchedulableParam`: the stretch engine applies it through an asynchronous worklet message, and the granular engine retunes its sweep rate from the main thread, so neither can follow a sample-accurate ramp. Set `pitch.value` from the main thread; do not expect `setValueAtTime` or ramps on it. This is a deliberate exception to the schedulable-by-default rule for audio-rate params.

- **`"granular"` (default).** Two delay lines swept by out-of-phase sawtooth LFOs and crossfaded — native nodes, no worklet, works everywhere including `OfflineAudioContext` with no setup. Latency is half of `windowSize` (default 0.1 s, so 50 ms) converted to samples, fixed for the processor's lifetime: the grains sweep the whole window with the crossfade centred on it. Both sweeps and the crossfade run from one signed rate, `(1 - 2^(pitch/12)) / windowSize` cycles a second (about 2.5 Hz at -5 semitones, 10 Hz at +12, with the default window), so a delay moves at exactly `1 - ratio` seconds per second and the realised shift is within 0.1 cent of `pitch` on a steady tone, up and down. A change of `pitch`, including one that crosses 0, only changes that rate: the delays stay continuous and no grain jumps, so steps and glides of `pitch.value` do not click. A grain's crossfade lasts half a sweep cycle, which shortens as the shift grows: at +12 semitones it is 50 ms, so a very steep waveform shows a small amplitude ripple at the grain rate (orphan-edge height up to about 0.05 of full scale at +12 on a 200 Hz tone of 20 harmonics, against 0.1 as the click threshold; up to ±3 semitones it is under 0.02). The grains are not pitch-synchronous: the two taps are always `windowSize / 2` apart, so a small shift is a slow crossfade between two copies of the input 50 ms apart, which is audible as a doubling on a voice, not as a click. After a shift, setting `pitch` back to exactly 0 stops the sweep wherever it is, and the output stays that mix of two taps instead of a clean 50 ms delay (a fresh `PitchShift` at 0 is the clean delay); move `pitch` off 0 by a few cents, or use the stretch engine, when a held 0 must be transparent. A short window (`windowSize` at or below ~0.02 s) keeps latency low for pad chains that must stay tight against a beat, at the cost of an audible warble and a faster crossfade. `cells.status` is `"ready"` immediately and `ready` resolves right away — there's nothing to load.
- **`"stretch"`.** Backed by [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch), a polyphonic WASM AudioWorklet with real formant handling. Construct with `engine: "stretch"`; it needs the optional peer dependency `signalsmith-stretch` (`npm i signalsmith-stretch`), loaded lazily when the engine is created, so the root entry, the other effects and the granular engine never touch it. The node is silent until its worklet module loads and starts — only the `1 − wet` dry share passes until `cells.status` is `"ready"` (`wet: 1` is silent; await `ready` to know when). `stretch.blockMs` trades latency for quality: a smaller block lowers latency and stresses quality more, a larger one (the useful range runs roughly 40–120 ms) gets closer to offline-quality pitch shifting; [Stretch accuracy](#stretch-accuracy) has the measured pitch error per block size. `latency` is read back from the node in samples once it starts and is exposed as a `Param<number>` that updates live, so the graph re-solves compensation when it changes. Every stretch-node method (`configure`, `schedule`, `start`, `latency`) is an async round-trip to the worklet thread; `PitchShift` awaits each of them internally before resolving `ready`. If `signalsmith-stretch` cannot be loaded, `ready` rejects with the install error below and `cells.status` becomes `"error"`.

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

The stretch engine realises the requested `pitch` only to within a fraction of its analysis bin, which is `1 / blockMs` wide (25 Hz at 40 ms, 12.5 Hz at 80 ms), and the error is not a constant offset: it depends on where the shifted partial lands between bins. It is zero when the shifted frequency sits on a bin centre and largest in between, so it repeats every bin width as the shift changes, and a held tone is pulled back toward the nearest bin centre. The error shrinks with a longer block; it does not depend on the amount requested, on `tonalityHz` or on the sample rate. The detected pitch and the requested ratio are not at fault: `pitch` reaches the worklet unrounded, and the latency stays exactly `blockMs`.

Error in cents (realised minus requested, so positive means the shift came out sharp of the request) of a 266 Hz tone shifted through `PitchShift`, offline at 48 kHz, FFT peak with interpolation over a steady 5 s stretch:

| `blockMs` | latency | sine +30 c | sine -50 c | harmonic +30 c | harmonic -50 c |
| --------- | ------- | ---------- | ---------- | -------------- | -------------- |
| 20        | 20 ms   | -1.8       | +35.0      | -0.7           | +26.0          |
| 40        | 40 ms   | +0.5       | +26.2      | +0.9           | +25.9          |
| 80        | 80 ms   | +6.6       | +5.2       | +6.7           | +5.0           |

"Harmonic" is 24 partials at 1/h. A -50 cent request at 40 ms lands near -24 cents: half corrected. The table is one fundamental; the same sweep over fundamentals of 130, 196, 266, 330 and 440 Hz and eight shifts from 0.3 to 3.4 semitones, up and down, gives the typical and worst error per block:

| `blockMs` | sine, mean / max | harmonic, mean / max |
| --------- | ---------------- | -------------------- |
| 20        | 27.9 / 102.3     | 33.8 / 127.0         |
| 30        | 19.5 / 74.2      | 24.2 / 121.7         |
| 40        | 14.9 / 54.0      | 16.2 / 57.0          |
| 60        | 9.9 / 34.8       | 9.6 / 30.9           |
| 80        | 6.8 / 27.0       | 6.8 / 26.7           |
| 120       | 5.6 / 19.4       | 5.6 / 18.6           |

Absolute cents, mean / max. The lowest fundamentals are the worst, because their harmonics sit only a few bins apart. A real voice does better than the sweep on steady voiced frames: `apps/web/public/stems/vox.mp3`, first 27 s of singing, constant shifts of +30, -50, +100, -170, +70 and -90 cents, pitch tracked on input and output by YIN, median error 1.3 cents (p90 3.1) at 40 ms and 0.6 cents (p90 2.0) at 80 ms. A closed loop that corrects toward a target note while the pitch moves adds the lag of its own detection to this; measure it in the app, not from these tables.

Choosing `blockMs`: 40 ms is enough when a few tens of cents of tolerance is fine, and each extra 40 ms of block is 40 ms more delay in a live monitor. A held, nearly pure tone (a whistle, a soft vowel, a sine) at 40 ms can come out with half of a small correction missing; use 80 ms, or let the app detect its own output and trim the request, since the error is steady for a steady tone.

What was tried, at the same latency (`blockMs` 40, 266 Hz and the sweep above): `tonalityHz` (2000, 16000, 22000), `formantBaseHz` (300) and `splitComputation` left the error unchanged (`splitComputation` also added 10 ms of latency), and 44.1 kHz gave the same size of error (sine mean 11.8, max 40.5 over the sweep). Signalsmith's `intervalMs` (the hop between blocks, `blockMs / 4` by default) is the one knob that moves the error: at `blockMs / 16` the sine sweep falls from a mean of 14.9 to 4.5 cents (max 54.0 to 14.5), but the harmonic sweep stays at 18.0 (max 46.4) and the cost is about 2.3 times the CPU (an 8 s mono render took 283 ms against 124 ms). It is therefore not exposed: it helps only tones that are nearly pure. The bound is the algorithm's frequency resolution, not a setting here, and `blockMs` is the lever. `tests/pitchShiftStretchAccuracy.browser.test.ts` pins the 266 Hz table, and `VITE_ACCURACY_SWEEP=<blockMs>:<sine|harmonic>` runs the sweep.

## TimeStretch

`TimeStretch` renders pitch-preserving duration and timing changes: an `AudioBuffer` in, an `AudioBuffer` out. Import `@audiorective/effects/time-stretch` to avoid evaluating the live effects/audio-runtime implementations. Importing it creates no nodes or DOM. Processing needs a browser (`OfflineAudioContext` and AudioWorklet for the default engine; Web Workers and WASM for Rubber Band). Pass a loaded `TimeStretch` as the `stretch` option of `openWorkspace` (see [DAW](./daw-arrange.md#stretched-audio-from-another-daw)) to keep the pitch of audio a `.dawproject` from another DAW stretches by its warp markers.

Two engines render the same `process` contract; choose one at `load`:

| Engine                  | Load                                                                       | Licence and install                                                                                                                                                                                           | Warp anchors                      | Measured (Chromium, 44.1 kHz)                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"signalsmith"` default | `await TimeStretch.load()`                                                 | Signalsmith Stretch, MIT. Install the optional peer `signalsmith-stretch`; no wasm file to host. Rejects with an install hint when the peer is missing.                                                       | yes                               | Anchors within 3 ms on clicks across 0.55x-1.9x segments; pitch within 2.1 cents per segment; a 30 s render takes about 0.6 s (0.02x realtime) plus about 70 ms setup. |
| `"rubberband"`          | `await TimeStretch.load({ wasmUrl })` (or `engine: "rubberband", wasmUrl`) | Rubber Band is GPL: the package ships **no** Rubber Band WASM or third-party wrapper; you host a `rubberband-wasm3.3` C-ABI build and pass its URL (a `blob:` or object URL works for a file the user picks). | yes, needs `rb_set_key_frame_map` | Rendered in a Worker; compiled module cached per URL.                                                                                                                  |

Without `engine`, a `wasmUrl` selects `"rubberband"` (so code written for the Rubber Band-only `load({ wasmUrl })` is unchanged) and no `wasmUrl` selects `"signalsmith"`. `engine: "rubberband"` without `wasmUrl`, or `engine: "signalsmith"` with one, rejects with a `RangeError`. `stretch.engine` reports the choice. The Signalsmith engine drives an `OfflineAudioContext` and schedules each warp segment between render quanta, so it renders in the page's audio thread rather than a Worker, and a started render cannot be cancelled (an abort rejects at once and skips the remaining segments).

**Headroom:** the Signalsmith engine does not limit its output. A full-scale input can come back peaking up to about 1.3 (+2.5 dB), as every stretcher that overlaps and adds windows can. `process` returns the float samples as they are, because a gain or limiter here would silently change the level of every stretched clip relative to an unstretched one and clip nothing a float buffer cannot hold; the clipping happens at a destination or a 16-bit export. Lower the gain (a `-3 dB` `GainNode` or `Limiter`) when you play or encode the result at full scale.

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

`process(input, { ratio, anchors?, loop?, signal? }): Promise<AudioBuffer>` renders the whole buffer offline (Rubber Band: a two-pass study/process render). `ratio` is output length divided by input length, so a tempo change from `fromBpm` to `toBpm` is `ratio = fromBpm / toBpm` (92 BPM to 120 BPM gives 0.767: the result is shorter). The result has exactly `Math.round(input.length * ratio)` frames, the input's sample rate and channel count. Each job produces a complete render with variable processing time.

`loop: true` treats the input as one loop cycle: the stretcher sees the cycle wrapped with its own ends on both sides, and the result is cut back to exactly one cycle, so it wraps back to its start without a seam. Set the `AudioBufferSourceNode`'s `loop` to play it.

Pass interior `{ sourceFrame, outputFrame }` pairs to move transients locally. Both frame columns must be strictly increasing integers. The first and last frames of the whole interval are implicit at `(0, 0)` and `(inputFrames, outputFrames)`. For example, on a two-second 48 kHz input, use `{ ratio: 1, anchors: [{ sourceFrame: 48000, outputFrame: 62400 }] }` to move a transient from 1.0 to 1.3 seconds and keep the output two seconds long. Anchors are honoured by both engines; a Rubber Band module must export `rb_set_key_frame_map` for jobs with anchors, and the Signalsmith engine follows each segment's own rate, so an anchor lands within about 3 ms.

The input needs finite samples, and the ratio must be finite and positive and yield a positive safe-integer frame count. Private source copies are transferred to each job; the caller's buffer stays attached and unchanged.

Each call owns its own Worker (Rubber Band) or `OfflineAudioContext` (Signalsmith), so concurrent calls remain independent. **Every cancellation rejects with an `AbortError`** (`error.name === "AbortError"`): an already-aborted or later-aborted `signal` on `load` or `process`, and `dispose()` for jobs still running. Anything else that rejects is a real failure, so `if (error.name === "AbortError") return;` is the whole cancellation check. `dispose()` is idempotent and prevents further processing; it owns no audio context. Failure or cancellation of one job does not prevent another valid call on a live stretcher. A [`WavePlayer`](./player.md) accepts a `TimeStretch` as its `stretch` processor.

| Error                                                                                                                              | Cause and fix                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `TimeStretch signalsmith engine needs the optional peer dependency "signalsmith-stretch": install it (npm i signalsmith-stretch).` | The default engine loads the optional peer on `load`; install it, or pass `wasmUrl` to use Rubber Band.                                   |
| `TimeStretch engine "rubberband" needs a wasmUrl.`                                                                                 | Pass `wasmUrl`, or drop `engine: "rubberband"` to use Signalsmith.                                                                        |
| `TimeStretch wasmUrl belongs to the "rubberband" engine.`                                                                          | Drop `wasmUrl` for Signalsmith, or drop `engine: "signalsmith"`.                                                                          |
| `TimeStretch engine must be "signalsmith" or "rubberband".`                                                                        | `engine` takes one of the two names.                                                                                                      |
| `TimeStretch.load: <url> responded <status>.`                                                                                      | The WASM URL did not return 200; host the file at that URL.                                                                               |
| `TimeStretch ratio must be positive and produce at least one frame.`                                                               | Supply a finite positive ratio whose rounded output frame count is a positive safe integer.                                               |
| `TimeStretch needs finite samples.`                                                                                                | Check the input buffer for NaN or infinite samples.                                                                                       |
| `TimeStretch requires Web Workers.`                                                                                                | The Rubber Band engine: run processing in a browser environment with Worker support.                                                      |
| `TimeStretch: unsupported Rubber Band WASM ABI.`                                                                                   | Supply the compatible C-ABI module, including memory, allocation and `rb_*` exports.                                                      |
| `TimeStretch anchors need strictly increasing interior source and output frames.`                                                  | Supply integer interior frame pairs in increasing order on both axes.                                                                     |
| `TimeStretch: Rubber Band WASM does not support warp anchors.`                                                                     | Supply a compatible module that exports `rb_set_key_frame_map`.                                                                           |
| `TimeStretch processing was aborted.` / `TimeStretch.load was aborted.` (`AbortError`)                                             | The caller cancelled the job; create a fresh signal to retry.                                                                             |
| `TimeStretch is disposed.`                                                                                                         | Calling `process` after `dispose()` throws this; a job running at `dispose()` rejects with it as an `AbortError`. Load another stretcher. |
| `TimeStretch produced an unexpected frame count.` / `TimeStretch produced nonfinite PCM.`                                          | The supplied module did not produce the required finite output; check module compatibility and input.                                     |
| `TimeStretch allocation failed.` / `TimeStretch could not create a Rubber Band state.`                                             | The supplied module could not allocate its processing resources.                                                                          |
| `TimeStretch worker failed.` / `Rubber Band exited: <code>`                                                                        | Worker execution or the supplied module failed; inspect the browser's worker error and module compatibility.                              |

For DAW clip edits, pass the loaded processor to `workspace.prepareAudioClipStretch(clipId, ratio, processor, { anchors, signal })`, call the prepared edit's `apply()`, then await `workspace.flush()`; see [pitch-preserving clip stretch](./daw-arrange.md#pitch-preserving-clip-stretch) for ownership and undo. The rendered WAV provides standard DAWproject playback. The original window, ratio and anchors are Audiorective-private entries that other DAWs may drop. Use streaming `saveWorkspaceTo(workspace, writableStream)` when playback or a retained original source is file-backed.

See [WavePlayer composition](./player.md#compose-offline-stretch-and-a-selector) for module loading, audio routing, selection mapping, and cleanup with a waveform selector.

## Reverb

`Reverb` is a convolution reverb that needs no impulse-response file: it builds its own. The impulse response is stereo noise from a small seeded generator (integer arithmetic, no `Math.random`), shaped by an exponential envelope that falls 60 dB over `decay` seconds and is `ceil(decay * sampleRate)` frames long. `reverbImpulse(decay, sampleRate)` returns it as two `Float32Array`s: the same `decay` and sample rate give the same samples on every machine, so a live context, an `OfflineAudioContext` render and another app that calls the function agree (only the last bit of `Math.exp` can differ between JavaScript engines, below what a 32-bit float keeps).

```typescript
import { Reverb } from "@audiorective/effects";

const reverb = new Reverb(ctx, { decay: 2.5, preDelay: 0.03, wet: 0.3 });
source.connect(reverb.input);
reverb.output.connect(ctx.destination);
reverb.params.preDelay.linearRampToValueAtTime(0.1, ctx.currentTime + 1); // audio-rate
reverb.params.decay.value = 4; // builds a new impulse response and crossfades to it
```

`params.preDelay` is a `SchedulableParam` on a delay in front of the convolver, so it ramps and automates like any other and writes smooth over 10 ms; it never rebuilds the impulse response. `params.decay` is a plain `Param`, **not audio-rate and not automatable**, but a write (clamped to 0.1..10) no longer clicks or cuts the tail: the new impulse response is built in a second convolver, the input crossfades to it over 20 ms, and the old convolver keeps ringing its own tail out, so a knob drag is safe to bind directly. Writes inside 100 ms of the last swap coalesce: the first applies at once, the rest collapse into one swap with the latest value 100 ms after the previous one, so a drag builds an impulse response about every 100 ms, not one per event (60 writes over 300 ms built 5 impulse responses in the test, 62 before). Up to two older tails ring out in full at once; a third older one fades out over 50 ms, and a convolver whose tail has finished drops its buffer. Before the context has run (`currentTime` 0) a write simply replaces the impulse response. Measured on an offline render of looping noise through `wet: 1`: the largest sample step around a change to 1.5 s was 0.178 against 0.182 steady (0.186 before), and a change to 0.1 s mid-tail kept 100% of the tail's energy over the next 300 ms (0% before). The effect is ready as soon as it is constructed (`cells.status` is `"ready"`) and declares no latency. The convolver normalises the impulse response, so `wet` sets the reverb's level against the dry signal. It uses a `ConvolverNode` directly, not the `Convolver` effect, because it never loads anything.

## Compressor and Limiter

Both share one internal gain-computer/detector core (`DynamicsCore`, not exported — construct `Compressor` or `Limiter` directly): threshold, ratio, knee, attack, and release feed a feedforward gain reduction curve, and a windowed peak detector looks `lookahead` seconds ahead to catch transients before they clip. The core runs in an `AudioWorkletNode` rather than the browser's built-in `DynamicsCompressorNode` so behavior — knee shape, lookahead, detector — is identical across browsers and in offline renders, where a promise made about export bytes can't depend on Chrome, Firefox, and Safari agreeing.

`Limiter` is the same core preset to a brickwall: ratio `Infinity`, knee `0`, attack `1 ms`, and only `threshold`, `release`, and `lookAhead` are exposed as constructor options (`threshold` and `release` as params) — ratio, knee, and attack are fixed. Output peaks never exceed `threshold`: the windowed peak detector over `lookahead` and the attack/release smoothing still shape the gain curve, and each output sample is additionally held at or below the ceiling, so the small residue the smoothing leaves on a sudden transient is removed too. The guarantee holds for the whole render, including the first lookahead, with float rounding as the only slack.

Both expose `cells.reduction: ReadonlyCell<number>` — the current gain reduction in dB (≤ 0) — for a meter, and, like every effect, `cells.status` and `ready`: `ready` resolves once the worklet has loaded and the node is wired in, and until then only the `1 − wet` dry share passes (`wet: 1` is silent). Both cells are written only by the effect. If the context has no `audioWorklet`, `ready` rejects with the `registerWorklet` error and `cells.status` becomes `"error"`; the rejection is handled internally, so only callers that await `ready` see it. `lookahead` is fixed at construction for both classes; it sets the worklet's internal buffer size and cannot be changed live. Because the detector runs sample-by-sample rather than block-by-block, `Compressor`'s output gain on a steady sine settles to within about half a dB of the value a static gain-computer formula would predict — the sample-level detector ripples slightly around it.

`Compressor` also has an external key: with `params.external` on (`external: true` as an option), the detector follows the signal connected to `compressor.keyInputs.sidechain` instead of the audio, and the gain it works out still applies to the audio (a kick that pumps a pad). The key never reaches the output. With `external` off (the default) the key input is ignored and the sound is the plain compressor's. `Limiter` has no key.

Params are bound to placeholders until `ready` resolves; automation scheduled before that is not carried over, so await `ready` before calling `setValueAtTime`/ramps on these params (plain `.value` writes are carried over).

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

`Ducker` lowers its audio by `depth` dB while a second signal, the sidechain, is above `threshold`: a music bed under a voice, a pad under a kick. Connect the trigger into `ducker.sidechain`; it only triggers and never reaches the output, so the voice goes to the speakers by its own path.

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

`cells.reduction` is the actual output attenuation in dB (≤ 0), including the wet/dry mix and the complete bypass fade. Read it each frame or subscribe directly; do not substitute `0` when the bypass checkbox changes. The worklet refreshes the meter every 512 audio frames (about 12 ms at 44.1 kHz), even when the detector envelope is steady. While loading or after failure, an animation-frame poll reports the remaining dry path: `wet: 1` is silent (`-Infinity` dB), `wet: 0.5` is about −6.02 dB, and full bypass is `0` dB. Disposal stops the poll and worklet reports.

**Keying from a long-tailed kick.** A `Ducker` keyed by the kick's own audio stays ducked for as long as that audio is above `threshold`. An 808's tail sits above the default −30 dBFS for most of the beat, so the duck never lets go between kicks. Raise `threshold` until only the body of the hit crosses it and shorten `release`: −12 dBFS with `release: 0.12` recovers between kicks in a groovebox with 808s. Or key from a signal that is short by design, a click or transient-only copy of the hit, and leave the long audio out of `sidechain`. For an exact duck per hit, or one a retracted sequenced hit must take back, the app schedules its own gain envelope on a `GainNode` from the hit times (`setTargetAtTime` down at each `when`, back up after it) and rebuilds that list when a hit is retracted; `Ducker` has no hit-time input.

A host that routes one signal to another's effect reads the effect's extra inputs by name from `keyInputs` (`Ducker`: `{ sidechain }`; `Compressor`: `{ sidechain }`; an effect with none: `{}`); a DAW track's [sidechain](./daw-mixing.md#sidechains-between-tracks) connects there.

`attack` and `release` are the seconds a full-depth change takes (linear in dB), so `release: 0.3` recovers 8 dB over 300 ms. `threshold` is the sidechain's peak level in dBFS; a 50 ms peak follower keeps speech from chattering the gate. `depth`, `attack`, `release` and `threshold` are `SchedulableParam`s. The core runs in an `AudioWorkletNode`, so, like `Compressor`, only the `1 − wet` dry share passes until `cells.status` is `"ready"` (`wet: 1` is silent).

## Channel and SendBus

`Channel` is a gain → pan → mute → output-gate strip: `gain` and `pan` are `SchedulableParam`s that ramp over 10 ms (`gain` is linear, not dB — convert with the [recipe](#recipe-decibels-and-linear-gain) below), `muted` is a boolean `Param`. `channel.cells.level` is the post-fader peak in dBFS over the last ~45 ms (`-Infinity` when silent), refreshed every animation frame while the channel lives: bind a meter to it, no analyser needed. `channel.send(bus, name, gain?)` taps the channel's post-mute `tap` node into a named receive point on a `SendBus` and returns a `Send`, an `AudioProcessor` with `params.gain: SchedulableParam` (linear) and `params.enabled: Param<boolean>` (default `true`, gates that one send without touching its gain, fading over about 6 ms (time constant 0.006 s) like `outputEnabled`, so a toggle while playing does not click); `send.dispose()` removes it. A `SendBus` is instance-scoped — define receive points with `bus.define(name)`, read them back with `bus.receive(name)` (throws if undefined) — not a global registry. A receive point is a processor too, so `bus.receive(name).connect(reverb)` works like any `connect`. Sends and receive points join the context's latency graph, so a limiter's lookahead on one strip is compensated on the sends and the dry paths alike. `SendBus.dispose()` disconnects every receive node; it cannot see the sends still feeding them, so call it only after every dependent `Send` has been disposed. `channel.params.outputEnabled` (default `true`) gates only the main `output`, with the same 6 ms fade; sends tap `channel.tap` ahead of that gate, so each edge is controllable on its own. The input is `channelCount` channels in `"explicit"` mode, so a mono source is upmixed before the panner. Pass `channelCountMode: "max"` to follow the connected sources: a mono source reaches the panner as mono and gets its equal-power law (about -3 dB per side at centre), while a stereo source is unchanged. `bus.undefine(name)` disconnects and forgets one receive point.

#### Recipe: decibels and linear gain

Both conversions are one line of arithmetic. Decide what a non-positive gain means in your app; this version reads it as silence:

```typescript
const dbToGain = (db: number): number => 10 ** (db / 20);
const gainToDb = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

dbToGain(-6); // 0.501
gainToDb(0.5); // -6.02
```

Use processor `connect()` throughout a mixer that uses `Channel.send()`, including the upstream inserts and return routes. These edges share one context-wide latency solve. A separate `defineGraph()` solves only its own edges and cannot see a send's upstream arrival, so mixing the two across a send boundary can misalign tracks. Keep `defineGraph()` for a self-contained processor's internal graph.

An FX chain — five inserts in series, two sends to shared buses, a master limiter — composes with processor connections:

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

A DJ mixer is a few lines of app maths over the pieces above: a `Channel` per deck, a send bus for shared effects and plain gains where the package has no model. No package has a crossfader, a tempo-following delay or a cue bus; these recipes are those lines. Each takes a `BaseAudioContext` and returns what the app keeps.

### Crossfader curves

A crossfader is two gains driven by one position `x` from 0 (all deck A) to 1 (all deck B). The curve is the pair of functions of `x`. Put each gain on a node after the deck's channel (not on the channel fader, which the user also moves) and set them with a short `setTargetAtTime` so a moving fader does not click.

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

At the centre with one deck playing, the measured level is -4.3 dB for `power`, -6.8 dB for `linear` and 0 dB for `cut` (the sum of two decks differs, since correlated material adds in amplitude). A per-deck assign switch (A, B or through) is one more branch in `apply`: a deck that is "through" keeps gain 1.

### A timed blend over N bars

A blend moves the crossfader from one end to the other over a number of bars, so the length depends on the tempo. Convert bars to seconds with the **master BPM** (`bars * beatsPerBar * 60 / bpm`, four beats per bar here) and drive the position from the audio clock. Run it from a frame loop rather than scheduling a long ramp on the gains: a loop can be cancelled when the user touches the fader, and it follows the curve you chose.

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

Each frame must set the two gains with a short `setTargetAtTime` (about 4 ms, as `crossfader.set` does) or a ramp, never by assigning `gain.value`: a per-frame step is a staircase at the frame rate, and it is heard as zipper noise. The duration is fixed when the blend starts: a tempo change during a blend does not stretch it. To let the blend yield to a hand on the fader, remember the last position you wrote and cancel when the crossfader's position differs from it.

### A delay time that follows the master BPM

No package follows a tempo, so re-apply the delay time whenever the BPM changes: a note value in beats times the seconds per beat. `delayTime` is a `SchedulableParam`; the delay has a `maxDelay` that bounds the longest note value you can ask for at a slow tempo.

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

The same line sets any tempo-locked time: an LFO rate of `1 / (beats * 60 / bpm)` hertz, a reverb pre-delay, a ducker release. A change in time while the line carries sound bends the echoes' pitch; ramp the parameter, or apply it on a beat, when that matters.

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

With two audio interfaces, play the cue out of the second one. A second `AudioContext` would not share the first one's clock, so keep one context, send the cue into a `MediaStreamAudioDestinationNode` and play that stream from an `<audio>` element whose output device you choose with `setSinkId`:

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

Limits: `setSinkId` is missing in some browsers, and the device list (`navigator.mediaDevices.enumerateDevices()`) shows labels and ids only after the page has permission; the stream path adds buffering, so the cue lags the main output by tens of milliseconds (fine for pre-listening, not for beat matching by ear against the master). Keep the split route as the fallback and tell the user why it was used.

### Per-deck effect sends

`channel.send(bus, name, gain)` returns a `Send`. Keep it: `send.params.gain` sets how much of that deck goes to the shared effect, and `send.params.enabled` gates the send without touching its gain (it fades over about 6 ms, so a toggle during playback is click-free), so an effect unit with a target selector is one boolean per deck. An app that discards the return value has no way to change the send later.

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

`EffectChain` is an ordered chain of any effect instances behind stable `input` and `output` nodes. It is an `AudioProcessor`, so `source.connect(chain.input)` and `chain.connect(destination)` work, it declares the sum of its effects' latency, and it borrows the caller's audio context. The chain owns its effects: `remove()` and `dispose()` dispose them.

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

`cells.effects: ReadonlyCell<readonly Effect[]>` is the current order; an effect or `useValue` that reads it re-runs after every edit. Every edit is a crossfade of about 15 ms between per-edge gains, never a hard reconnect: adding, removing or moving an effect does not click or drop out, and the other effects keep their state, so a delay's echoes keep ringing while a neighbour moves. A move runs as a removal followed by an insertion (about 70 ms in all), which is what keeps the graph free of feedback loops at every instant; edits made during a hand-over queue behind it. Effects inside a chain take stereo input (a mono source is upmixed). `new EffectChain(ctx, effects, { signal })` disposes the chain and its effects when `signal` aborts.

`chain.toJSON()` returns `{ version: 1, effects: [{ type, params }] }`: each effect's type name (its class's `static type`) and every primitive parameter, including `bypass` and `wet`. `AnyEffect` is the common type for a heterogeneous list and its shared controls.

For a preset Load button, use `await chain.restore(json, { types, signal? })` on the existing chain. `types` maps saved names to effect classes or factories that create new instances (for example, an `Equalizer` factory can supply its required `bands`). Restore validates the complete JSON shape, types, parameter names, values and ranges, then awaits every candidate effect's `ready`. Any issue disposes the candidates and leaves the live order, settings and wiring unchanged. Saved values initialize detached effects immediately; later knob writes keep normal smoothing.

A successful restore publishes the complete target order once and queues its existing remove/insert crossfades as one batch behind earlier edits. The chain keeps the same `input` and `output`, so the caller does not reconnect audio, run timers, or write a second fade engine. The promise resolves when that target is committed and queued; the audio handovers can still be running. Edits made by subscribers or after the restore queue behind the whole replacement.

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

Only the latest pending restore may commit. A newer request, the job's `signal`, or chain disposal cancels pending preparation, disposes its candidates and rejects with `AbortError`. A restore job's signal does **not** dispose the chain or cancel an already committed queue batch. In contrast, `new EffectChain(ctx, effects, { signal })` uses its signal for ownership of the chain itself.

For a separate chain—for example, a preview or caller-composed two-chain morph—use `EffectChain.fromJSON(context, json, { types, signal? })`. This tolerant factory returns `{ chain, issues }`, keeps valid entries and settings, and reports unknown types, malformed entries or rejected params by `path`. It does not replace a running chain or await effect readiness. Its signal owns the newly constructed chain, as with the constructor. `EffectChainFromJSONOptions` describes factory ownership; `EffectChainRestoreOptions` describes one live load job.

The DAW's built-in track inserts are a [separate, data-driven effect list](./daw-mixing.md#effects) built on `EffectChain`.

## Offline export

`renderOffline` (from `@audiorective/core`) builds an `OfflineAudioContext`, runs an async `setup` callback, and returns the rendered `AudioBuffer`. Await `ready` on every worklet-backed effect (`Compressor`, `Limiter`, `Ducker`, `PitchShift` with `engine: "stretch"`) inside `setup` before rendering starts:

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

`registerWorklet(ctx, name, source)` lives in `@audiorective/core` only (the capability packages use it too); import it from there. It is exported for apps that want to load a worklet module ahead of first use (e.g. during a loading screen) rather than on first construction of `Compressor`, `Limiter`, `Ducker`, or a stretch-engine `PitchShift`. `Compressor`, `Limiter` and `Ducker` call it with the same `(ctx, name)` pair internally, so a pre-warm call and the effect's own call share one `addModule` load.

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
