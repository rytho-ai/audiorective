---
title: "Effects: Writing Your Own"
---

Build an effect on the `Effect` base class, including one that runs on the audio thread.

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

### Filter only the reverb tail

To darken the reverb while keeping the attack clear, put a low-pass filter after a fully wet `Reverb` inside one outer `Effect`. The outer mix adds the dry signal exactly once. Putting the filter after the outer output would darken the attack too.

```typescript
import type { SchedulableParam } from "@audiorective/core";
import { Effect, Reverb } from "@audiorective/effects";

class DarkRoom extends Effect<{ cutoff: SchedulableParam }> {
  static override readonly type = "DarkRoom";

  constructor(ctx: BaseAudioContext) {
    super(
      ctx,
      ({ own, param }) => {
        const room = own(new Reverb(ctx, { wet: 1, decay: 1.4 }));
        const tone = own(new BiquadFilterNode(ctx, { type: "lowpass" }));
        room.output.connect(tone);
        return {
          input: room.input,
          output: tone,
          params: {
            cutoff: param({ default: 3500, bind: tone.frequency, min: 200, max: 18000, smoothing: 0.01 }),
          },
          latency: 0,
        };
      },
      { wet: 0.25 },
    );
  }
}

const room = new DarkRoom(ctx);
room.params.cutoff.value = 1800;
```

Use `room.input` and `room.output` like any other effect. Set `room.params.wet.value = 0` to hear the dry attack alone. Calling `room.dispose()` releases both owned objects. This reverb is ready synchronously. If a replacement loads asynchronously, return `loading: true` and pass its readiness promise to `this.track` after `super` returns.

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

## Advanced: pre-warming worklets

`registerWorklet(ctx, name, source)` lives in `@audiorective/core`. Call it ahead of first use, for example on a loading screen, so that constructing an effect does not wait for the module. A second call with the same `(ctx, name)` shares the first load.
