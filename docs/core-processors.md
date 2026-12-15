---
title: Processors and Graphs
---

A processor is a class that owns Web Audio nodes and exposes params. This page shows how processors connect, how delay compensation keeps them in time, and how to add spatial audio and level meters. The [Reference](#reference) at the end lists every type and member.

## Wiring processors

There are two ways to wire processors and nodes together:

| You want                                                           | Use                                                 |
| ------------------------------------------------------------------ | --------------------------------------------------- |
| Fixed wiring, like `osc.connect(filter).connect(ctx.destination)`  | `processor.connect(...)`                            |
| Edges that change with a param or a cell, or fades and loop checks | `defineGraph`, as `this.defineGraph` inside a class |
| A graph that no processor owns, such as the engine's root graph    | the standalone `defineGraph(fn, { context })`       |

Both feed the same delay compensation, which is described under [Latency (PDC)](#latency-pdc). Do not wire the same pair through both: they share one physical connection, so removing it from one removes it for both.

## Graph helpers (`defineGraph`)

`defineGraph` takes a function that returns the edges of a graph. Edges name nodes and processors directly, so there are no string keys to mistype. Falsy entries are skipped, so a branch can be written as `condition && [from, to]`. When a param the function reads changes, only the connections that differ are touched.

```typescript
import { AudioProcessor, type Param } from "@audiorective/core";

class Layered extends AudioProcessor<{ useShifter: Param<boolean> }> {
  private readonly _out: GainNode;

  constructor(ctx: AudioContext, shifter: AudioProcessor & { input: AudioNode }) {
    // a sink needs a concrete `input`; locals before super(), per the build-callback convention
    const osc = new OscillatorNode(ctx);
    const filter = new BiquadFilterNode(ctx);
    const lfo = new OscillatorNode(ctx, { frequency: 5 });
    const out = new GainNode(ctx);

    super(ctx, ({ param }) => ({
      params: { useShifter: param({ default: false }) },
    }));

    osc.start();
    lfo.start();
    this._out = out;

    this.defineGraph(() => [
      [osc, filter],
      [filter, this.params.useShifter.value ? shifter : out],
      this.params.useShifter.value && [shifter, out], // falsy entries are skipped
      [lfo, filter.frequency], // AudioParam sink — no options bag
    ]);
  }

  get output() {
    return this._out;
  }
}
```

Edges can end at an `AudioParam`, as `[lfo, filter.frequency]` does, and at a module [jack](./modules.md#jacks). A loop with no delay in it is refused, and `handle.check(edge)` asks first; see [loops](./modules.md#loops). Fades and per-edge compensation are in [Modules](./modules.md#fade-and-compensation-per-edge). Every edge form and option is in the [Reference](#definegraph).

## Worklet-backed processors

The `worklet` build helper creates an `AudioWorkletNode` that the processor owns and cleans up. The constructor is synchronous, so register the worklet module first, then build the processor. A worklet node never joins the latency graph, so declare its latency on the processor and wrap the node in the processor before you wire it. See [Worklet-backed processors](authoring-processors.md#6-worklet-backed-processors).

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const ctx = new AudioContext();
await registerWorklet(ctx, "bitcrusher", bitcrusherSource); // resolves before any processor is built
const engine = createEngine((context) => ({ crusher: new Bitcrusher(context) }), { context: ctx });
```

## Latency (PDC)

Every processor has a `latency` param: the samples between an impulse at its input and the earliest output. Delay compensation (PDC) reads these numbers so that parallel branches arrive in step. Intentional musical delay (a delay line, a reverb tail, chorus modulation) is not latency, so those effects declare `0`.

Native nodes add no signal-path latency on their own, `ConvolverNode` and `DelayNode` included. The one exception is a `WaveShaperNode` with `oversample` set to `"2x"` or `"4x"`. It runs its own resampling filters and delays the signal by an amount the browser chooses and no API reports. In Chromium that is 128 samples at `"2x"` and 192 at `"4x"` (about 2.9 ms and 4.4 ms at 44.1 kHz). Three `"4x"` shapers in series measured 560 samples, 11.7 ms at 48 kHz. You cannot declare this latency, so keep `oversample` at `"none"` on a shaper you wire yourself. To oversample, use `Distortion` with `oversample: "2x" | "4x"`: it oversamples in its own worklet (11 and 19 samples) and declares them. Real latency otherwise comes only from a processor that buffers beyond one render quantum, such as worklet lookahead or an FFT hop.

Declare latency in the build callback. It can be a fixed number, a `Param` that changes at run time, or a time that you convert with the sample rate:

```typescript fragment: partial class body
super(ctx, ({ param }) => ({
  params: {
    /* ... */
  },
  latency: 512, // fixed sample count
}));

super(ctx, ({ param }) => ({
  params: { lookahead: param({ default: 512 }) },
  latency: param({ default: 512 }), // changes at runtime, e.g. a limiter's lookahead
}));

super(ctx, ({ param }) => ({
  params: {
    /* ... */
  },
  // time-based: derive from the context so it survives a sample-rate change
  latency: Math.round(0.01 * ctx.sampleRate),
}));
```

At a join where two or more edges meet, the branches that arrive early get a helper `DelayNode`, so every branch lands in step with the latest one. A raw `node.connect(...)` between native nodes is invisible to this.

Every `processor.connect(...)` edge on one `AudioContext` joins a single shared graph, which is solved like any `defineGraph` graph. The engine on that context reads it together with its own `defineGraph` graphs, so `engine.latency` is the longest path across all of them. Each graph is solved on its own. A join between a `connect` edge and a `defineGraph` edge is therefore not compensated across the two, so put both branches of a join in the same mechanism. A bare `AudioWorkletNode` is connected directly and stays outside the solve; wrap it in a processor that declares `latency` to include it.

Three engine members answer latency questions; see [`AudioEngine`](./core-engine.md#audioengine):

- `engine.latency` is a cell with the longest path into `ctx.destination`, in samples.
- `engine.getPathLatency(proc)` gives the samples from `proc`'s output to the destination. It throws `LatencyUnknownError` for a processor that is in no graph.
- `engine.time.heard` is the schedule time the listener is hearing now. Compare it, not `ctx.currentTime`, when you draw a playhead or quantize a recording. See [Time](./core-time.md).

The [Step Sequencer demo](../apps/web/src/demos/sequencer) has a latency lab with compensation, bypass, a worklet latency you can adjust and a playhead that reads the clock's ruler at `time.heard`.

## Spatial

`Spatial` is a processor that wraps an HRTF `PannerNode`. It lives in core, so audio works without a 3D renderer. `@audiorective/threejs` provides `PannerAnchor` to bind a scene `Object3D` to the panner, and `ListenerAnchor` for the listener.

```typescript
const synth = new Sampler(ctx, { sound: "C4" });
const spatial = new Spatial(ctx, { distanceModel: "inverse", refDistance: 2 });
synth.output.connect(spatial.input);
spatial.output.connect(ctx.destination);

spatial.params.maxDistance.value = 500;
spatial.params.rolloffFactor.value = 0.5;
```

## Meters (`engine.meter`)

`engine.meter(target, options?)` reports the levels of a signal as a cell. Use it for panel LEDs, cable glow and level bars. The `target` is a `Jack` (input or output), a module or processor (its `output`), or any `AudioNode`.

```typescript
import { createEngine, defineModule, effect, jack, param } from "@audiorective/core";

const Gain = defineModule({
  type: "gain",
  title: "Gain",
  params: { level: param.number({ default: 1, min: 0, max: 2 }) },
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  build: ({ context, jacks, signals }) => {
    const gain = new GainNode(context, { gain: 0 });
    signals.level.connect(gain.gain);
    jacks.in.connect(gain);
    gain.connect(jacks.out);
  },
});

const app = createEngine(() => ({}));
const engine = app.core;
await Gain.load(engine.context);
const amp = new Gain(engine.context, { id: "amp" });
const meter = engine.meter(amp.jacks.out); // a jack that carries voices reports every voice
const led = document.createElement("div");
effect(() => {
  const levels = meter.value; // one { peak, rms, hold } per channel, or per voice
  led.style.opacity = String(Math.min(1, levels[0]!.hold * 4));
});
// later, when the LED is removed
meter.dispose();
```

The value has one `{ peak, rms, hold }` entry per channel, or per voice for a `voices` jack. `hold` is the number to draw: it jumps to `peak` and then falls, so a bar or an LED glow moves smoothly.

A meter is not the same as an `AnalyserNode` per jack. The meter reads every sample of every channel in a worklet, and an analyser copies one channel into a ring buffer. So the meter costs more audio-thread time at full voice counts, and it gives you what the analyser cannot: every voice, RMS, a decaying peak and no `getFloatTimeDomainData` loop on the page. Measured (headless Chromium 145, 80 taps on 10 sources, offline render of 10 s at 48 kHz, median of 5; extra render time over the same graph without taps):

| Taps                             | Analyser           | Meter   |
| -------------------------------- | ------------------ | ------- |
| Mono                             | +48 ms             | +71 ms  |
| 8-voice jacks, all 8 voices live | +56 ms (channel 0) | +590 ms |
| 8-voice jacks, 1 voice live      | +51 ms             | +100 ms |

A scope or a spectrum needs the raw samples, so it stays an `AnalyserNode` (see `LiveAnalyzer` below). `createMeter(context, target, options)` is the same meter without an engine.

## Live analyser

The realtime spectrum and waveform tap is `LiveAnalyzer` in `@audiorective/analysis/live`, not in core; see [Live analysis](./analysis.md#live-analysis). It is an `AudioProcessor` subclass, so it joins a `createEngine` graph like any processor.

## Reference

Everything below is generated from the declarations and their JSDoc.

### AudioProcessor

<!-- api: core AudioProcessor -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Base class for anything that owns Web Audio nodes: reactive `params` and `cells`, a declared `latency`, `connect`/`disconnect`, and `dispose`. Subclasses pass a build callback to `super()` that returns the registries. Declare both registry generics explicitly, for example `AudioProcessor<{}, {}>` for a processor with no reactive fields. A registry with no keys may be left out of the build result (`super(context, () => ({ latency: 0 }))`); a registry with declared keys stays required and fully typed. An effect that transforms incoming audio (EQ, compressor, reverb) declares both `input` and `output`; a source (synth, sampler, oscillator) declares only `output`, and `input` stays `undefined`. There are no effect or instrument subclasses, so code that needs an effect checks `processor.input !== undefined`. Inside a subclass, `this.defineGraph(fn, opts?)` wires nodes declaratively; call it after `super()` so the edge function can read `this.params`. The graph is disposed with the processor.

```typescript fragment: generated from the declarations
abstract class AudioProcessor<P extends ParamRegistry = ParamRegistry, C extends CellRegistry = CellRegistry> {
  readonly context: BaseAudioContext;
  readonly params: Readonly<P>;
  readonly cells: Readonly<C>;
  readonly latency: Param<number>;
  readonly declaredLatency: boolean;
  readonly workletError: ReadonlyCell<Error | null>;
  abstract get output(): AudioNode | undefined;
  get input(): AudioNode | undefined;
  watchWorklet<N extends AudioWorkletNode>(node: N, watch?: WorkletWatch): N;
  settled(timeoutMs?: number): Promise<void>;
  connect<T extends GraphSink>(destination: T, output?: number, input?: number): T;
  disconnect(destination?: GraphSink, output?: number, input?: number): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `params`           | Frozen registry of the processor's `Param`s, keyed as declared in the build callback and fully typed; frozen even when empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells`            | Frozen registry of the processor's cells, keyed as declared in the build callback and fully typed; frozen even when empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `latency`          | Processing delay in samples: the fixed delay before the earliest output for an impulse at the input. Delay compensation (PDC) adds it up along a graph path; 0 unless the build callback declares it (see `BuildResult`), and writable at run time. Intentional musical delay (a delay line, a reverb tail, chorus modulation) is not latency and declares 0. A native node adds none on its own, except a `WaveShaperNode` with `oversample` `"2x"` or `"4x"`, whose resampling delay the browser chooses and no API reports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `declaredLatency`  | Whether the build callback supplied `latency` itself, rather than defaulting to 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `workletError`     | The last error a watched `AudioWorkletNode` reported through `processorerror` (a throw in the processor's `process()`, after which it stays silent), or `null`. Tracked. Covers every node made by the `worklet` build helper and every node passed to `watchWorklet`; the error is also logged with `console.error`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `output`           | Node the processor's sound leaves from, or undefined for a sink with no audio out. `connect` wires from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `input`            | Node that receives sound for `connect(processor)`; undefined (default) for a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `watchWorklet()`   | Reports a throw in the node's `process()` (its `processorerror` event) as `workletError` and with `console.error`, and, with `{ settles: true }`, makes `settled()` wait for the node. The `worklet` build helper does this for the nodes it makes; call it for an `AudioWorkletNode` the processor builds itself. The node stays the caller's: `dispose()` only stops watching it. It takes over the node's `onprocessorerror` handler (and calls the one already set), so assign your own before this call, not after. Returns the node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `settled()`        | Resolves when every settling worklet (`{ settles: true }`) has taken all messages posted to it before this call. A port message reaches a processor at no fixed time, and an offline render does not wait for it, so a render that starts first can pass the frames the message was meant for; `renderOffline` calls this after `setup`, and a hand-made `OfflineAudioContext` awaits it before `startRendering()`. The worklet answers `{ settle: n }` with `{ settled: n }`. Resolves at once with no settling worklet. Rejects after `timeoutMs` (default 2000) naming the node that did not answer.                                                                                                                                                                                                                                                                                                                                                                                                             |
| `connect()`        | Connects this processor's `output` to `destination` like `AudioNode.connect` and returns `destination`, so calls chain (`osc.connect(filter).connect(ctx.destination)`). The destination can be an `AudioNode`, an `AudioParam`, a `SchedulableParam` (its backing `AudioParam`), a module `Jack` or another processor (its `input`); `output` and `input` pick channel indices. Connecting the same edge twice is one connection. The edge joins the latency graph of the context, so delay compensation sees it; a bare `AudioWorkletNode` destination is connected directly and stays outside that graph, because its latency is unknown. Edges that nodes make among themselves (`node.connect(processor.input)`) are plain Web Audio and untouched. Do not wire the same pair through both `connect` and `defineGraph`: they share one physical connection, and removing it from one removes it for both. Throws when the processor is disposed, has no `output`, or the destination processor has no `input`. |
| `disconnect()`     | Removes the connection made by `connect(destination, output, input)`, or every connection this processor made through `connect` when `destination` is omitted. With `output` and/or `input` given only the edge on those ports goes, so one of two edges that reach the same destination from different output ports can be removed while the other keeps carrying signal; an omitted port matches any. It covers latency-graph edges and wires to a bare `AudioWorkletNode` alike. `disconnect(processor)` and `disconnect(processor.input)` remove the same route, and a `SchedulableParam` and its underlying `AudioParam` identify the same destination.                                                                                                                                                                                                                                                                                                                                                        |
| `dispose()`        | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources.                                                                                                                                                                                                                                                             |
| `[Symbol.dispose]` | Calls `dispose()` (including a subclass override), so a `using` declaration disposes at scope exit. TypeScript needs the `esnext.disposable` lib (part of `"lib": ["esnext"]`) or `@types/node` 20+; add `"esnext.disposable"` to `compilerOptions.lib` when the editor reports that `dispose` does not exist on `SymbolConstructor`. At run time it needs a JavaScript engine that defines `Symbol.dispose` (Node 20+, current Chromium and Firefox); `dispose()` itself works everywhere.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

<!-- /api -->

### Build helpers

<!-- api: core BuildHelpers BuildResult WorkletWatch -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface BuildHelpers {
  param<T extends number>(
    options: Omit<ParamOptions<T>, "bind"> & {
      bind: AudioParam;
      smoothing?: number;
    },
  ): SchedulableParam;
  param<T extends number>(
    options: Omit<ParamOptions<T>, "bind"> & {
      bind: MappedAudioParam;
      smoothing?: number;
    },
  ): SchedulableParam;
  param<T>(
    options: ParamOptions<T> & {
      bind: ParamBind<T>;
    },
  ): Param<T>;
  param<T>(options: ParamOptions<T>): Param<T>;
  schedulableParam(
    options: Omit<ParamOptions<number>, "bind"> & {
      bind?: AudioParam;
      smoothing?: number;
    },
  ): SchedulableParam;
  cell<T>(initial: T, options?: CellOptions<T>): Cell<T>;
  worklet(name: string, options?: AudioWorkletNodeOptions, watch?: WorkletWatch): AudioWorkletNode;
}
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `param()`            | Creates a reactive parameter; an AudioParam binding enables sample-accurate scheduling. Creates a sample-accurate parameter whose value is in another unit than the native `AudioParam`'s (`bind: { param: gain.gain, map: (dB) => 10 ** (dB / 20), unmap: (g) => 20 * Math.log10(g) }`); `.value`, `min`/`max`, `smoothing` and the scheduling methods use the param's own unit and are converted to the native one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `schedulableParam()` | Creates a sample-accurate parameter; without a binding it owns a silent ConstantSourceNode.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `cell()`             | Creates tracked state initialized to the supplied value; no audio scheduling. `options.validate` refuses values before they are stored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `worklet()`          | Creates an `AudioWorkletNode` the processor owns (`new AudioWorkletNode(context, name, options)`; pass `processorOptions` through `options`). `dispose()` posts `{ dispose: true }` to the worklet processor, which must then return `false` from `process()` because the browser keeps running a processor that returns `true` for as long as the page lives; it also sets `port.onmessage` to `null`, closes the port and disconnects the node. The constructor is synchronous, so register the module on the context first (`await registerWorklet(ctx, name, source)`, or with an engine, register on the context and pass it to `createEngine(setup, { context })`); an unregistered name makes the browser throw its own `InvalidStateError` ("Failed to construct 'AudioWorkletNode'"). Read the node's `port` and `parameters` after `super()`, from a local you assigned the node to. A worklet node never joins the latency graph, so declare its latency on the processor. |

```typescript fragment: generated from the declarations
type BuildResult<P extends ParamRegistry, C extends CellRegistry> = (string extends keyof P
  ? {
      params?: Undeclared<"Error: params not declared — add a P type parameter to AudioProcessor">;
    }
  : [keyof P] extends [never]
    ? {
        params?: P;
      }
    : {
        params: P;
      }) &
  (string extends keyof C
    ? {
        cells?: Undeclared<"Error: cells not declared — add a C type parameter to AudioProcessor">;
      }
    : [keyof C] extends [never]
      ? {
          cells?: C;
        }
      : {
          cells: C;
        }) & {
    latency?: number | Param<number>;
  };
```

| Member    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `params`  | Unavailable until the processor declares its parameter-registry generic; cannot be supplied in this branch. Empty parameter registry; may be omitted when the declared registry has no keys. Required parameter registry matching the processor's declared nonempty registry.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cells`   | Unavailable until the processor declares its cell-registry generic; cannot be supplied in this branch. Empty observable-state registry; may be omitted when the declared registry has no keys. Required observable-state registry matching the processor's declared nonempty registry.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `latency` | Processing delay in sample frames; defaults to 0. Give a fixed number, a number derived from the context (`Math.round(0.01 * ctx.sampleRate)` survives a sample-rate change), or a `Param<number>` for a delay that changes at run time, such as a limiter's lookahead. A param made with the `param()` helper but not also placed in `params` has nothing to dispose it, so track it in `params` yourself or declare a plain number. With no `latency` and a `defineGraph` in the processor, the latency is derived as the longest path in samples from `input` to `output` through that graph; a declared value always wins, so a worklet-backed processor may still use `defineGraph` for its surrounding wiring. |

How a processor watches a worklet node it owns or is handed (`worklet(...)` third argument, `watchWorklet`).

```typescript fragment: generated from the declarations
interface WorkletWatch {
  settles?: boolean;
  label?: string;
}
```

| Member    | What it does                                                                                                                                                                                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settles` | The worklet answers `{ settle: n }` with `{ settled: n }` on its port, so `processor.settled()` (and `renderOffline`) can wait until every message posted before the call has been taken by the processor. Default `false`: a worklet that never answers would only time out. |
| `label`   | Name used in error messages; default `"worklet"`.                                                                                                                                                                                                                             |

<!-- /api -->

### defineGraph

<!-- api: core defineGraph GraphEdge EdgeList EdgeOptions GraphSource GraphSink -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Wires an audio graph declaratively from a reactive edge list, instead of hand-written `.connect()`/`.disconnect()` calls. Edges name nodes, processors and jacks directly, with no string keys, so a node that does not exist cannot be named. `fn` runs inside an `effect()`; every re-run diffs the new list against the current one (keyed by endpoint identity) so only added or removed connections touch the audio graph, then re-solves compensation. Use `options.fade` to set a default fade in seconds for every edge. An edge is `[from, to]` or `[from, to, { output?, input?, label?, fade?, compensate? }]`, and a falsy entry is skipped. `from` is an `AudioNode`, a processor (its `output`) or an output `Jack`; `to` also accepts an `AudioParam`, a `SchedulableParam` and an input `Jack`. An edge that would close a loop with no delay in it (every hop a wire between native nodes other than a `DelayNode`, or a module path not declared `delays: true`) is left out and listed in `handle.refused`; a loop through a `DelayNode`, a delaying module path or a plain `AudioProcessor` is allowed. `handle.check(edge)` asks first. A bare `AudioWorkletNode` is rejected, at the type level (any value with `port` and `parameters` narrows to `never` at that edge position) and at run time (`instanceof AudioWorkletNode` throws), because its latency cannot be known from outside; wrap it in an `AudioProcessor` that declares `latency`. Inside a processor, call the protected `this.defineGraph` after `super()`; this standalone form is for a graph owned by no processor, as the engine's root graph is. Returns a `GraphHandle`; `dispose()` it when the graph is no longer needed.

```typescript fragment: generated from the declarations
function defineGraph<const E extends EdgeList>(fn: () => readonly [...ValidateEdges<E>], options: GraphOptions): GraphHandle;
```

One edge: `[from, to]`, or `[from, to, options]` for ports, a label, a fade or a per-edge `compensate: false`.

```typescript fragment: generated from the declarations
type GraphEdge = readonly [GraphSource, GraphSink] | readonly [GraphSource, GraphSink, EdgeOptions];
```

| Member               | What it does                                                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`                  | —                                                                                                                                                                                                                                           |
| `1`                  | —                                                                                                                                                                                                                                           |
| `length`             | —                                                                                                                                                                                                                                           |
| `toString`           | Returns a string representation of an array.                                                                                                                                                                                                |
| `toLocaleString`     | Returns a string representation of an array. The elements are converted to string using their toLocaleString methods.                                                                                                                       |
| `concat`             | Combines two or more arrays.                                                                                                                                                                                                                |
| `join`               | Adds all the elements of an array separated by the specified separator string.                                                                                                                                                              |
| `slice`              | Returns a section of an array.                                                                                                                                                                                                              |
| `indexOf`            | Returns the index of the first occurrence of a value in an array.                                                                                                                                                                           |
| `lastIndexOf`        | Returns the index of the last occurrence of a specified value in an array.                                                                                                                                                                  |
| `every`              | Determines whether all the members of an array satisfy the specified test.                                                                                                                                                                  |
| `some`               | Determines whether the specified callback function returns true for any element of an array.                                                                                                                                                |
| `forEach`            | Performs the specified action for each element in an array.                                                                                                                                                                                 |
| `map`                | Calls a defined callback function on each element of an array, and returns an array that contains the results.                                                                                                                              |
| `filter`             | Returns the elements of an array that meet the condition specified in a callback function.                                                                                                                                                  |
| `reduce`             | Calls the specified callback function for all the elements in an array. The return value of the callback function is the accumulated result, and is provided as an argument in the next call to the callback function.                      |
| `reduceRight`        | Calls the specified callback function for all the elements in an array, in descending order. The return value of the callback function is the accumulated result, and is provided as an argument in the next call to the callback function. |
| `find`               | Returns the value of the first element in the array where predicate is true, and undefined otherwise.                                                                                                                                       |
| `findIndex`          | Returns the index of the first element in the array where predicate is true, and -1 otherwise.                                                                                                                                              |
| `entries`            | Returns an iterable of key, value pairs for every entry in the array                                                                                                                                                                        |
| `keys`               | Returns an iterable of keys in the array                                                                                                                                                                                                    |
| `values`             | Returns an iterable of values in the array                                                                                                                                                                                                  |
| `includes`           | Determines whether an array includes a certain element, returning true or false as appropriate.                                                                                                                                             |
| `flatMap`            | Calls a defined callback function on each element of an array. Then, flattens the result into a new array. This is identical to a map followed by flat with depth 1.                                                                        |
| `flat`               | Returns a new array with all sub-array elements concatenated into it recursively up to the specified depth.                                                                                                                                 |
| `at`                 | Returns the item located at the specified index.                                                                                                                                                                                            |
| `__@iterator@465`    | Iterator of values in the array.                                                                                                                                                                                                            |
| `__@unscopables@730` | Is an object whose properties have the value 'true' when they will be absent when used in a 'with' statement.                                                                                                                               |
| `2`                  | —                                                                                                                                                                                                                                           |

What the function given to `defineGraph` returns: edges, where a falsy entry (`false`, `null`, `undefined`) is skipped, so a branch can be written inline as `condition && [from, to]`.

```typescript fragment: generated from the declarations
type EdgeList = ReadonlyArray<GraphEdge | false | null | undefined>;
```

| Member               | What it does                                                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `length`             | Gets the length of the array. This is a number one higher than the highest element defined in an array.                                                                                                                                     |
| `toString`           | Returns a string representation of an array.                                                                                                                                                                                                |
| `toLocaleString`     | Returns a string representation of an array. The elements are converted to string using their toLocaleString methods.                                                                                                                       |
| `concat`             | Combines two or more arrays.                                                                                                                                                                                                                |
| `join`               | Adds all the elements of an array separated by the specified separator string.                                                                                                                                                              |
| `slice`              | Returns a section of an array.                                                                                                                                                                                                              |
| `indexOf`            | Returns the index of the first occurrence of a value in an array.                                                                                                                                                                           |
| `lastIndexOf`        | Returns the index of the last occurrence of a specified value in an array.                                                                                                                                                                  |
| `every`              | Determines whether all the members of an array satisfy the specified test.                                                                                                                                                                  |
| `some`               | Determines whether the specified callback function returns true for any element of an array.                                                                                                                                                |
| `forEach`            | Performs the specified action for each element in an array.                                                                                                                                                                                 |
| `map`                | Calls a defined callback function on each element of an array, and returns an array that contains the results.                                                                                                                              |
| `filter`             | Returns the elements of an array that meet the condition specified in a callback function.                                                                                                                                                  |
| `reduce`             | Calls the specified callback function for all the elements in an array. The return value of the callback function is the accumulated result, and is provided as an argument in the next call to the callback function.                      |
| `reduceRight`        | Calls the specified callback function for all the elements in an array, in descending order. The return value of the callback function is the accumulated result, and is provided as an argument in the next call to the callback function. |
| `find`               | Returns the value of the first element in the array where predicate is true, and undefined otherwise.                                                                                                                                       |
| `findIndex`          | Returns the index of the first element in the array where predicate is true, and -1 otherwise.                                                                                                                                              |
| `entries`            | Returns an iterable of key, value pairs for every entry in the array                                                                                                                                                                        |
| `keys`               | Returns an iterable of keys in the array                                                                                                                                                                                                    |
| `values`             | Returns an iterable of values in the array                                                                                                                                                                                                  |
| `includes`           | Determines whether an array includes a certain element, returning true or false as appropriate.                                                                                                                                             |
| `flatMap`            | Calls a defined callback function on each element of an array. Then, flattens the result into a new array. This is identical to a map followed by flat with depth 1.                                                                        |
| `flat`               | Returns a new array with all sub-array elements concatenated into it recursively up to the specified depth.                                                                                                                                 |
| `at`                 | Returns the item located at the specified index.                                                                                                                                                                                            |
| `__@iterator@465`    | Iterator of values in the array.                                                                                                                                                                                                            |
| `__@unscopables@730` | Is an object whose properties have the value 'true' when they will be absent when used in a 'with' statement.                                                                                                                               |

```typescript fragment: generated from the declarations
interface EdgeOptions {
  output?: number;
  input?: number;
  label?: string;
  fade?: number;
  compensate?: boolean;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `output`     | Zero-based source output port; defaults to 0.                                                                                                                                                                                                                                                                                                                                            |
| `input`      | Zero-based destination input port; defaults to 0.                                                                                                                                                                                                                                                                                                                                        |
| `label`      | Optional diagnostic text for this connection, used in error messages; does not affect routing.                                                                                                                                                                                                                                                                                           |
| `fade`       | Seconds this edge takes to fade in when it is added and to fade out when it is removed, so connecting and disconnecting does not click. Defaults to the graph's `fade` (0: connect and disconnect at once). A fading edge runs through a gate `GainNode`, also when it is not compensated or ends at an `AudioParam`; a removed edge's gate and wire are released once the fade has run. |
| `compensate` | `false` keeps latency compensation off for this edge: it adds no compensating delay and takes no part in the join-point arrival math (it still counts for loops and `reaches`). Use it for control cables, where a delay would shift the control signal against the audio it moves. Default: follow the graph's `compensate`.                                                            |

What an edge can start at: a native node, a processor (its `output`) or an output `Jack` of a module. A bare `AudioWorkletNode` is excluded by the types and refused at run time.

```typescript fragment: generated from the declarations
type GraphSource = AudioNode | AudioProcessor | Jack;
```

What an edge can end at: a native node or `AudioParam`, a processor (its `input`), a `SchedulableParam` (its backing `AudioParam`) or an input `Jack` of a module. An `AudioParam` end carries no latency and takes no part in compensation or loop detection.

```typescript fragment: generated from the declarations
type GraphSink = AudioNode | AudioProcessor | AudioParam | SchedulableParam | Jack;
```

<!-- /api -->

### GraphOptions and GraphHandle

<!-- api: core GraphOptions GraphHandle -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface GraphOptions {
  context: BaseAudioContext;
  compensate?: boolean;
  fade?: number;
  owner?: AudioProcessor;
  onSolve?: (handle: GraphHandle) => void;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`    | Audio context shared by every node in this graph.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `compensate` | Enable automatic join-point latency compensation; defaults to true. At a join with two or more incoming edges, the branches that arrive early get a helper-owned `DelayNode` so every branch lands in step with the latest one; `false` keeps the diffing but adds no compensating delay. On a running context a compensation change warms the new delay path before a 30 ms crossfade, so temporary phase blending is expected during the handover; initial wiring is exact. Solved arrival and snapshot values describe the target while the handover settles. |
| `fade`       | Default `fade` in seconds for every edge that gives none; defaults to 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `owner`      | Optional processor whose latency includes this graph's internal paths; `AudioProcessor.dispose()` disposes every graph it owns.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `onSolve`    | Called with the handle after each solve completes. `AudioEngine` uses this to keep `AudioEngine.latency` current; any caller can use it the same way to react to a fresh solve — e.g. re-read `snapshot()`.                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface GraphHandle {
  dispose(): void;
  check(edge: GraphEdge, options?: GraphCheckOptions): EdgeVerdict;
  readonly refused: ReadonlyCell<readonly RefusedEdge[]>;
  arrivalOf(node: GraphSource): number;
  snapshot(): GraphSnapshot;
  idOf(endpoint: GraphSource | AudioParam): number;
  reaches(from: GraphSource, to: GraphSource): boolean;
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dispose()`   | Disconnects owned graph routes and compensation nodes; safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `check()`     | Dry run: what would happen if `edge` were added to the graph as it is now. Changes nothing and makes no sound. A loop is delay-free only when every hop of it is known to pass signal at once: wires between native nodes other than a `DelayNode`, and module paths not declared with `delays: true`. A loop through a `DelayNode`, a delaying module path or a plain `AudioProcessor` (whose inside is unknown) is allowed. `without` lists edges to treat as removed for this question, such as the cable being moved. |
| `refused`     | The edges the graph left out of its last solve (an edge that would close a delay-free loop, or that ends or starts at the wrong jack), with the reason. Tracked.                                                                                                                                                                                                                                                                                                                                                          |
| `arrivalOf()` | Target arrival in samples at `node`'s output in the last solve; live compensation may still be crossfading.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `snapshot()`  | A point-in-time logical solve of the last solve (nodes, edges and target compensation), excluding private handover routes. Filter edges by `kind` to draw only what you need.                                                                                                                                                                                                                                                                                                                                             |
| `idOf()`      | The id `snapshot()` uses for `endpoint`, stable across solves as long as the underlying object doesn't change, so a consumer can follow a node from one snapshot to the next. For an `AudioProcessor` this is the id of its OUTPUT node — the node it appears as when it's a `from` in `snapshot()`'s edges; the input side, when it differs, is reachable from there via a `"virtual"` edge.                                                                                                                             |
| `reaches()`   | Whether `from`'s output forward-connects to `to` in the last solve (following real non-back-edge wires and virtual processor-internal wires). `false` when either side didn't participate in the last solve; `AudioEngine.getPathLatency` uses it to reject a processor in a disconnected component of the same graph.                                                                                                                                                                                                    |

<!-- /api -->

### Graph results

<!-- api: core GraphSnapshot RefusedEdge EdgeVerdict -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface GraphSnapshot {
  solveId: number;
  nodes: {
    id: number;
    kind: "native" | "processor";
    label: string;
    latency: number;
    arrival: number;
  }[];
  edges: {
    from: number;
    to: number;
    label?: string;
    kind: "audio" | "param" | "virtual" | "back";
    compensationSamples: number;
  }[];
}
```

| Member    | What it does                                                                    |
| --------- | ------------------------------------------------------------------------------- |
| `solveId` | Monotonically increasing diagnostic solve counter.                              |
| `nodes`   | Snapshot of participating nodes; identifiers are local to the diagnostic graph. |
| `edges`   | Snapshot of connections, including virtual and feedback edges.                  |

An edge `defineGraph` left out of the graph, with why.

```typescript fragment: generated from the declarations
interface RefusedEdge {
  edge: GraphEdge;
  reason: "delay-free-loop" | "direction" | "voices";
  message: string;
  loop?: readonly Module[];
}
```

| Member    | What it does                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edge`    | The edge as the edge list gave it.                                                                                                                                               |
| `reason`  | Why it was left out: it closes a delay-free loop, it starts at an input jack or ends at an output jack, or it feeds a `voices` output into an input that is not a `voices` jack. |
| `message` | What is wrong and how to fix it, in words an agent or a user can act on.                                                                                                         |
| `loop`    | For a loop: the modules it runs through, in order.                                                                                                                               |

What `GraphHandle.check` says about an edge that is not in the graph yet.

```typescript fragment: generated from the declarations
type EdgeVerdict =
  | {
      ok: true;
    }
  | {
      ok: false;
      reason: "delay-free-loop";
      message: string;
      loop: readonly Module[];
    }
  | {
      ok: false;
      reason: "direction";
      message: string;
    }
  | {
      ok: false;
      reason: "voices";
      message: string;
    }
  | {
      ok: false;
      reason: "duplicate";
      message: string;
    };
```

| Member | What it does                                                  |
| ------ | ------------------------------------------------------------- |
| `ok`   | True: the edge can be added. False: the edge cannot be added. |

<!-- /api -->

### Spatial and SpatialOptions

<!-- api: core Spatial SpatialOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Positional audio: an HRTF `PannerNode` whose seven distance and cone properties are reactive `params`; `input` (a `GainNode`) feeds the panner and `output` is the panner. It lives in core, so audio works end to end without any 3D renderer. Feed audio into `spatial.input` and connect `spatial.output` to `ctx.destination` or further. Writing to any of the seven params propagates to the `PannerNode` through a bind effect. Position and orientation are plain `AudioParam`s on `panner`.

```typescript fragment: generated from the declarations
class Spatial extends AudioProcessor<SpatialParams> {
  readonly panner: PannerNode;
  constructor(context: AudioContext, options?: SpatialOptions);
  get input(): GainNode;
  get output(): AudioNode;
  dispose(): void;
}
```

| Member                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `panner`                | The underlying HRTF `PannerNode`, for native properties the params do not cover, such as position and orientation. Hand it to `PannerAnchor` in `@audiorective/threejs` for automatic, smoothed world-transform sync. If you drive position yourself from a render loop, glide each change (`setTargetAtTime`) rather than writing `.value`: a step per frame clicks on a moving source.                                                                                                                                                                                                                                                                                                                                                                |
| `input`                 | The entry `GainNode` that feeds the panner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `output`                | The panner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `dispose()`             | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.refDistance`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.maxDistance`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.rolloffFactor`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.distanceModel`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.coneInnerAngle` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.coneOuterAngle` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.coneOuterGain`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

```typescript fragment: generated from the declarations
interface SpatialOptions {
  distanceModel?: DistanceModelType;
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  coneInnerAngle?: number;
  coneOuterAngle?: number;
  coneOuterGain?: number;
}
```

| Member           | What it does                                                                 |
| ---------------- | ---------------------------------------------------------------------------- |
| `distanceModel`  | Distance attenuation law; defaults to "inverse".                             |
| `refDistance`    | Reference distance in scene units, nonnegative; defaults to 1.               |
| `maxDistance`    | Maximum attenuation distance in scene units, nonnegative; defaults to 10000. |
| `rolloffFactor`  | Dimensionless distance attenuation strength, nonnegative; defaults to 1.     |
| `coneInnerAngle` | Full-volume cone angle in degrees, 0..360; defaults to 360.                  |
| `coneOuterAngle` | Outer cone angle in degrees, 0..360; defaults to 0.                          |
| `coneOuterGain`  | Linear level outside the outer cone, 0..1; defaults to 0.                    |

<!-- /api -->

### Meter and createMeter

<!-- api: core Meter ChannelLevel MeterOptions MeterTarget createMeter loadMeters -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

The levels of a signal, as a reactive cell of `readonly ChannelLevel[]`: one entry per channel, or per voice for a `voices` jack. Made by `createMeter` or `AudioEngine.meter`. Dispose it with the thing it draws: it does not follow its module's disposal, and the engine only disposes the meters that are left when it is disposed itself.

```typescript fragment: generated from the declarations
class Meter extends ReadonlyCell<readonly ChannelLevel[]> {
  constructor(levels: Cell<readonly ChannelLevel[]>, tap: () => Promise<void>, stop: () => void);
  get ready(): Promise<void>;
  get value(): readonly ChannelLevel[];
  get peak(): number;
  get rms(): number;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`            | Resolves when the meter listens (at once when the context already has the meter worklet, which `Catalog.load(context)` loads with the module types; otherwise when the load ends); rejects when the context has no worklet. A meter taps its signal when it is first read (`value`, `peak`, `rms`, `subscribe` or this), so one that nobody reads, such as every meter of an offline render, costs the audio thread nothing. |
| `value`            | The levels, one entry per channel (per voice for a `voices` jack); the first read starts the meter. Tracked.                                                                                                                                                                                                                                                                                                                 |
| `peak`             | The loudest channel's `hold`, tracked.                                                                                                                                                                                                                                                                                                                                                                                       |
| `rms`              | The loudest channel's `rms`, tracked.                                                                                                                                                                                                                                                                                                                                                                                        |
| `dispose()`        | Stops listening and frees the tap. Safe to call twice. `[Symbol.dispose]` does the same.                                                                                                                                                                                                                                                                                                                                     |
| `[Symbol.dispose]` | —                                                                                                                                                                                                                                                                                                                                                                                                                            |

What a meter reads at one moment on one channel (one voice of a `voices` jack). All values are sample magnitudes, 0 for silence.

```typescript fragment: generated from the declarations
interface ChannelLevel {
  peak: number;
  rms: number;
  hold: number;
}
```

| Member | What it does                                                                                                         |
| ------ | -------------------------------------------------------------------------------------------------------------------- |
| `peak` | The highest sample magnitude in the last interval. A full-scale signal reads 1; take `20 * Math.log10(x)` for dB.    |
| `rms`  | The root-mean-square of the last interval, as a sample magnitude.                                                    |
| `hold` | A decaying peak: jumps to `peak` and then falls by 20 dB per `decay` seconds; what a level bar or an LED glow draws. |

Options of `createMeter` and `AudioEngine.meter`.

```typescript fragment: generated from the declarations
interface MeterOptions {
  voices?: number;
  rate?: number;
  decay?: number;
}
```

| Member   | What it does                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `voices` | How many channels to report, counted from the first: for a `voices` jack, how many voices. Default: all the channels of the signal, and for a `voices` jack the module's `activeVoices`, followed live; a number pins the count. Web Audio copies every channel of a tap into the worklet, so a tap that reports one voice sits on a narrower node and costs about a mono tap. |
| `rate`   | Reports per second, 1 to 120 (default 30). The worklet posts only the taps whose numbers changed: a steady signal posts nothing, and a silent one posts once more when its `hold` has run out and then nothing at all, so a rack of quiet jacks costs no main-thread work.                                                                                                     |
| `decay`  | Seconds a decaying peak (`hold`) takes to fall by 20 dB (default 0.3).                                                                                                                                                                                                                                                                                                         |

What a meter can listen to: an output or input `Jack`, a module or processor (its `output`), or any `AudioNode`.

```typescript fragment: generated from the declarations
type MeterTarget = Jack | AudioProcessor | AudioNode;
```

Listens to a signal and reports its levels at a low rate, without an `AnalyserNode` and a polling loop per signal; use it for panel LEDs, cable glow and level bars. Every meter of a context shares worklet nodes (32 taps per node), so a hundred meters are a few nodes and a few messages a second. The worklet keeps peak, RMS and a decaying peak for each channel, posts only the taps whose numbers changed, and a silent tap posts nothing once its decay has run out. A `voices` jack reports one `ChannelLevel` per voice, which an `AnalyserNode` (it reads channel 0 only) cannot. The meter only reads: it adds no latency and changes no sound. It taps the signal only once the meter is first read (`value`, `peak`, `rms`, `subscribe` or `ready`), so a meter nobody reads, such as every meter of an offline render, costs the audio thread nothing. The worklet loads once per context (`loadMeters`, or `Catalog.load`); a meter made before that starts when the load ends. Throws when `options` are out of range or the target has no output.

```typescript fragment: generated from the declarations
function createMeter(context: BaseAudioContext, target: MeterTarget, options?: MeterOptions): Meter;
```

Loads the meter worklet into `context`. After it resolves `createMeter` starts at once; before it, a meter starts when the load ends. `Catalog.load` calls it.

```typescript fragment: generated from the declarations
function loadMeters(context: BaseAudioContext): Promise<void>;
```

<!-- /api -->

### LatencyUnknownError

<!-- api: core LatencyUnknownError -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Thrown by `AudioEngine.getPathLatency(proc)` when `proc` is not part of the current solve of any `defineGraph` (its own or the engine's) or of the `connect` graph: it was built but never wired in, dropped from the edge list, had its graph disposed, or is wired only to an `AudioParam`. It names the processor. It is a loud failure in place of a silent `0`; wire the processor with `defineGraph` or `processor.connect(...)`, not a raw node `.connect()`.

```typescript fragment: generated from the declarations
class LatencyUnknownError extends Error {
  constructor(processorName: string);
}
```

<!-- /api -->
