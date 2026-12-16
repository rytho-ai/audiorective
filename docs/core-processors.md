---
title: Processors and Graphs
---

A processor is a class that owns Web Audio nodes and exposes params. This page covers `AudioProcessor`, wiring processors together with `defineGraph`, latency compensation, spatial audio and level meters.

## AudioProcessor (abstract)

Declare both registries explicitly, for example `AudioProcessor<{}, {}>` for a processor with no reactive fields. Empty registries may be omitted from the build result: `super(context, () => ({ latency: 0 }))`. Registries with declared keys remain required and fully typed; `processor.params` and `processor.cells` are frozen objects even when empty.

Base class for audio processing units. Generic over the param and cell registries it exposes. Subclasses pass a build callback to `super()` that returns those registries.

```typescript fragment: signature listing, not runnable code
abstract class AudioProcessor<
  P extends Record<string, Param<any>> = Record<string, Param<any>>,
  C extends Record<string, Cell<any> | ReadonlyCell<any>> = Record<string, Cell<any> | ReadonlyCell<any>>,
> {
  readonly context: BaseAudioContext; // processors also build against an OfflineAudioContext
  readonly params: Readonly<P>; // frozen, fully typed
  readonly cells: Readonly<C>; // frozen, fully typed
  readonly latency: Param<number>; // samples — see Latency (PDC)

  protected constructor(context: BaseAudioContext, build: (helpers: BuildHelpers) => { params?: P; cells?: C; latency?: number | Param<number> });

  abstract get output(): AudioNode | undefined;
  get input(): AudioNode | undefined; // default: undefined

  /** Connects this processor's output to `destination` like AudioNode.connect and returns `destination`; a processor destination receives its `input`. The edge joins the latency graph, so delay compensation sees it. */
  connect<T extends AudioNode | AudioProcessor | AudioParam | SchedulableParam>(destination: T, output?: number, input?: number): T;
  /** Removes the connection made by connect(destination, output, input), or all of this processor's connections when omitted. With ports given only the edge on those ports goes; an omitted port matches any. */
  disconnect(destination?: AudioNode | AudioProcessor | AudioParam | SchedulableParam, output?: number, input?: number): void;

  protected computed<T>(fn: () => T): ComputedAccessor<T>;
  protected effect(fn: () => void): () => void;
  protected defineGraph(fn: () => EdgeList, opts?: { compensate?: boolean }): GraphHandle;

  /** Stops, disconnects and releases everything this processor owns. Safe to call twice. */
  dispose(): void;
  [Symbol.dispose](): void; // calls dispose(), so `using processor = new Sampler(ctx, { sound: "C4" })` works
}

interface BuildHelpers {
  // overloads — `bind: AudioParam` upgrades to SchedulableParam
  param<T extends number>(opts: Omit<ParamOptions<T>, "bind"> & { bind: AudioParam }): SchedulableParam;
  param<T extends number>(opts: Omit<ParamOptions<T>, "bind"> & { bind: MappedAudioParam; smoothing?: number }): SchedulableParam; // param: AudioParam, map: value -> native, unmap: native -> value
  param<T>(opts: ParamOptions<T> & { bind: ParamBind<T> }): Param<T>;
  param<T>(opts: ParamOptions<T>): Param<T>;
  schedulableParam(opts: Omit<ParamOptions<number>, "bind"> & { bind?: AudioParam }): SchedulableParam;
  cell<T>(initial: T): Cell<T>;
  /** An AudioWorkletNode the processor owns; dispose() posts { dispose: true } to its processor, clears its port.onmessage, closes the port and disconnects it. */
  worklet(name: string, options?: AudioWorkletNodeOptions): AudioWorkletNode;
}
```

**`connect(destination, output?, input?)`** mirrors `AudioNode.connect`: it wires the processor's `output` to an `AudioNode`, an `AudioParam`, a `SchedulableParam` (its backing `AudioParam`) or another `AudioProcessor` (its `input`), and returns `destination`, so calls chain: `osc.connect(filter).connect(ctx.destination)`. `output` and `input` pick channel indices. Connecting the same edge twice is one connection. `disconnect(destination)` removes that destination's edges and `disconnect()` removes every connection the processor made through `connect`. `disconnect(destination, output, input)` mirrors `connect` and removes only the edge on those ports, so one of two edges that reach the same destination from different output ports can go while the other keeps carrying signal; an omitted port matches any edge. It covers the latency-graph edges and the wires to a bare `AudioWorkletNode` alike. Edges that nodes make among themselves (`node.connect(processor.input)`) are plain Web Audio and untouched. See [Latency (PDC)](#latency-pdc) for how a `connect` edge takes part in compensation.

`disconnect(processor)` and `disconnect(processor.input)` remove the same destination route, regardless of which form was passed to `connect`. A schedulable parameter and its underlying AudioParam likewise identify the same destination.

**`dispose()`** disconnects everything the processor connected with `connect()` and every edge that fed it, stops all effects, calls `dispose()` on every param in the registry (cleaning up bind effects and `ParamSync` registrations), and stops and disconnects any internally-created `ConstantSourceNode`s and the internal silencer gain that keeps them alive. Cells are not disposed automatically — they're plain reactive containers with no audio-graph resources. It also leaves every engine the processor was registered with (see "Add and remove processors at run time" below), so a disposed processor is not held by the engine and is not disposed a second time with it, and it clears, closes and disconnects every node made with the `worklet` build helper. A second call does nothing, and `[Symbol.dispose]()` calls `dispose()` (including a subclass override), so a `using` declaration disposes at scope exit.

**`worklet(name, options?)`** in the build callback returns `new AudioWorkletNode(context, name, options)` and makes the processor its owner: pass `processorOptions` through `options`, and `dispose()` posts `{ dispose: true }` to the processor, sets `port.onmessage` to `null`, closes the port and disconnects the node, so a worklet that holds a port listener is not kept alive. The processor must handle that message by returning `false` from `process()`: the browser runs a processor that returns `true` for as long as the page lives, and keeps its node. Read the node's `port` and `parameters` after `super()` (assign the returned node to a local, as for any node). The worklet module must be registered on the context before the processor is constructed, because the constructor is synchronous: `await registerWorklet(ctx, name, source)` first, then build the processor, or for an engine, register on the context and pass it in with `createEngine(setup, { context })`. An unregistered name makes the browser throw its own `InvalidStateError` ("Failed to construct 'AudioWorkletNode'"). A worklet node never joins the latency graph; declare its latency on the processor. See [Worklet-backed processors](authoring-processors.md#6-worklet-backed-processors).

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const ctx = new AudioContext();
await registerWorklet(ctx, "bitcrusher", bitcrusherSource); // resolves before any processor is built
const engine = createEngine((context) => ({ crusher: new Bitcrusher(context) }), { context: ctx });
```

**`Symbol.dispose` in TypeScript.** The `[Symbol.dispose]` member needs the `esnext.disposable` lib (included in `"lib": ["esnext"]`) or `@types/node` 20+ in the consuming project; add `"esnext.disposable"` to `compilerOptions.lib` when the editor reports `Property 'dispose' does not exist on type 'SymbolConstructor'`. At runtime it needs a JavaScript engine that defines `Symbol.dispose` (Node 20+, current Chromium and Firefox); `dispose()` itself works everywhere.

**Effects vs instruments — the `.input` convention.** A processor that **transforms** incoming audio (EQ, compressor, reverb, distortion) declares both `input` and `output`. A processor that **produces** audio from scratch (synth, sampler, oscillator) declares only `output`; `input` returns `undefined` from the base class. There are no `EffectProcessor`/`InstrumentProcessor` subclasses — the convention is purely about which getters a processor exposes. Downstream code that needs to insert a processor as an effect (e.g. an `EffectChain` slot) checks `processor.input !== undefined`. Spatial's `input` getter is the prototype: it returns the entry `GainNode` that connects into the underlying `PannerNode`.

Every processor also exposes `readonly latency: Param<number>` — see [Latency (PDC)](#latency-pdc) below.

## Graph helpers (`defineGraph`)

`defineGraph` wires an audio graph declaratively from a reactive edge list, instead of hand-rolled `.connect()`/`.disconnect()` calls. Edges reference nodes and processors directly — no string keys, no registry — so a nonexistent node cannot be named and rename/autocomplete work natively.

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

- **Edge forms:** `[from, to]`, `[from, to, { output?, input?, label?, fade?, compensate? }]` for multi-channel connections, a debug `label` used in error messages, a `fade` in seconds and a per-edge `compensate: false` (see [Modules](./modules.md#fade-and-compensation-per-edge)), or a falsy value (`false`/`null`/`undefined`) to skip the edge — so branches can be written inline with `condition && [from, to]`.
- **Endpoints:** `from` is an `AudioNode`, an `AudioProcessor` (connects from its `output`) or an output [`Jack`](./modules.md#jacks) of a module; `to` additionally accepts an `AudioParam` or `SchedulableParam` (resolves to its backing `AudioParam`), like `[lfo, filter.frequency]`, and an input `Jack`. `AudioParam` sinks carry no latency and don't participate in compensation or loop detection.
- **Loops.** An edge that would close a loop with no delay in it (every hop a wire between native nodes other than a `DelayNode`, or a module path not declared `delays: true`) is left out of the graph and listed in `handle.refused`, a tracked `ReadonlyCell`; a loop through a `DelayNode`, a delaying module path or a plain `AudioProcessor` is allowed. `handle.check(edge)` is a dry run that returns `{ ok: true }` or `{ ok: false, reason, message }` and changes nothing; see [Modules: loops](./modules.md#loops).
- **Worklet rejection.** A bare `AudioWorkletNode` is rejected both at the type level (structurally: any value with `port`/`parameters` narrows to `never` at that edge position, in both `this.defineGraph` and the standalone `defineGraph`) and at runtime (`instanceof AudioWorkletNode` throws) — its latency can't be known from outside. Wrap it in an `AudioProcessor` that declares `latency` instead.
- **`this.defineGraph(fn, opts?)`** is the protected instance method, used after `super()` (like `effect()`/`computed()`) so the edge callback can read `this.params`. **`defineGraph(fn, { context, compensate? })`** is the standalone export for a graph owned by no processor — the engine's root graph uses this form (see [`AudioEngine`](./core-engine.md#audioengine) below).
- The edge function runs inside an `effect()`; every re-run diffs the new edge list against the current one (keyed by endpoint identity) and applies only the minimal `connect`/`disconnect` calls, then re-solves compensation.
- `defineGraph(fn, { compensate: false })` keeps the diffing but turns off compensating delays for that graph; `{ fade }` sets the default edge fade in seconds.
- Returns a `GraphHandle` with `dispose()`. `AudioProcessor.dispose()` disposes every graph the processor created.
- `GraphOptions.onSolve?: (handle: GraphHandle) => void` runs after every solve — the engine uses it to keep `AudioEngine.latency` current, and any caller can use it the same way to react to a fresh solve. `handle.snapshot()` returns a `GraphSnapshot` (`{ solveId, nodes, edges }`) reflecting the graph's last solve: each node carries its `kind` (`"native"` or `"processor"`), `label`, declared/derived `latency`, and solved `arrival`; each edge carries its `kind` (`"audio"`, `"param"` for an `AudioParam` sink, `"virtual"` for a processor's own internal input→output path, or `"back"` for an excluded feedback edge) and `compensationSamples` (always `0` for anything but an `"audio"` edge, and `0` everywhere when `compensate: false`). `handle.idOf(endpoint)` returns the same id `snapshot()` assigned that endpoint (for an `AudioProcessor`, its output node's id — the input side, when different, is reachable via a `"virtual"` edge), so ids stay stable across solves and a consumer can filter by `kind` to render only what it cares about. `handle.reaches(from, to)` reports whether `from` forward-connects to `to` in the last solve, `false` for either endpoint outside that solve — `AudioEngine.getPathLatency` uses it to reject a processor sitting in a disconnected component of the same graph.

## Latency (PDC)

Every processor exposes `readonly latency: Param<number>` — its processing latency in samples: the fixed delay before the earliest output for an impulse at the input. Intentional musical delay (a delay line, a reverb tail, chorus modulation) is not latency; those effects declare `0`. Web Audio renders every node synchronously per quantum, so a native node — `ConvolverNode` and `DelayNode` included — adds no signal-path latency on its own, with one exception: a `WaveShaperNode` with `oversample` `"2x"` or `"4x"` runs its own resampling filters and delays the signal by an amount the browser chooses and no API reports (Chromium: 128 samples at `"2x"`, 192 at `"4x"`, about 2.9 ms and 4.4 ms at 44.1 kHz; three `"4x"` shapers in series measured 560 samples, 11.7 ms at 48 kHz). That latency cannot be declared, so leave `oversample` at `"none"` on a shaper you wire yourself, or use `Distortion` with `oversample: "2x" | "4x"`, which oversamples in its own worklet (11 and 19 samples) and declares them. Real latency otherwise only comes from a processor that buffers beyond the quantum (worklet lookahead, an FFT hop).

`latency` defaults to `0`. Declare it in the build callback three ways:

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

A `latency` created with the `param()` helper but not also placed in the returned `params` registry has nothing to dispose it — `AudioProcessor.dispose()` only disposes params it owns via `params`. Track a param-backed `latency` in `params` yourself, or declare a plain number when it never changes at runtime.

When a processor calls `this.defineGraph(...)` and declares no `latency`, it's **derived**: the longest path in samples from `input` to `output` through its own graph. A processor that declares a value and also has a `defineGraph` uses the declared value (a worklet-backed processor may still use `defineGraph` for its surrounding wiring).

Compensation runs on every re-solve of a `defineGraph`: at any join with two or more incoming edges, the branches that arrive early get a helper-owned `DelayNode` so every branch lands in step with the latest one. Edges declared through `defineGraph` and edges made with `processor.connect(...)` are tracked and compensated; a raw `node.connect(...)` between native nodes is invisible to it. On a running context, a compensation change warms a new delay path before a 30 ms crossfade; temporary phase blending is expected during that handover. Initial wiring is exact. Solved arrival and snapshot values describe the target while the handover settles. Graph disposal disconnects every helper route and cancels its cleanup timers.

**How `connect` edges are solved.** Every `processor.connect(...)` edge on one `AudioContext` joins a single shared graph, solved like any `defineGraph` graph (compensating delays at unequal joins, `getPathLatency` and `AudioEngine.latency` answering for it). The engine on that context reads its destination arrival together with its own `defineGraph` graphs, so `engine.latency` is the longest path across all of them. Each graph is solved on its own: a join between a `connect` edge and a `defineGraph` edge is not compensated across the two, so put both branches of a join in the same mechanism. Do not wire the same pair through both `connect` and `defineGraph`: the two share one physical connection, and removing it from one removes it for both. A bare `AudioWorkletNode` destination is connected directly and stays outside the solve, because its latency is unknowable; wrap it in a processor that declares `latency` to include it. `defineGraph` remains the form for edge lists that change reactively; `connect` is for fixed wiring.

**Engine queries** (on `AudioEngine`, so `engine.core.latency` for a `createEngine` consumer):

```typescript fragment: signature listing, not runnable code
engine.latency: ReadonlyCell<number>;       // samples — longest path into ctx.destination across every engine-owned graph
engine.time: TimeMap;                        // page time <-> audio time: see "Page time and audio time"
engine.getPathLatency(proc: AudioProcessor): number; // samples from proc's output to ctx.destination
```

`engine.time.heard` (below) is the schedule time the listener is hearing right now — sound scheduled at `t` is still travelling the graph and the output stage, so the ear lags `ctx.currentTime` by both. It is the platform's output timestamp pair, smoothed, minus the graph latency, so it does not step with the render clock and is safe to draw from at every animation frame. It is what a visualizer or a record-quantize step should compare against instead of `ctx.currentTime`. `getPathLatency(proc)` throws [`LatencyUnknownError`](#latencyunknownerror) when `proc` isn't part of the current solve — built but never wired into a `defineGraph`, dropped from the edge list, its graph disposed, or wired only to an `AudioParam` — a processor with no path to measure.

See the [Step Sequencer demo](../apps/web/src/demos/sequencer)'s latency lab for compensation, bypass, a runtime-adjustable worklet latency, and a playhead that reads the clock's ruler at `time.heard` rather than at `ctx.currentTime`.

## `LatencyUnknownError`

```typescript
class LatencyUnknownError extends Error {}
```

Thrown by `engine.getPathLatency(proc)` when `proc` isn't part of the current solve of any `defineGraph` (its own or the engine's) or of the `connect` graph — never wired in, dropped from the edge list, its graph disposed, or wired only to an `AudioParam` — naming the processor. This is a loud failure rather than a silent `0`.

## Spatial

Built-in `AudioProcessor` that owns a `PannerNode` (HRTF) and exposes its seven properties as reactive `Param<T>`s. Lives in core — audio works end-to-end without any 3D renderer. `@audiorective/threejs` provides `PannerAnchor` to bind a scene `Object3D`'s world transform to the panner (and `ListenerAnchor` for the listener).

```typescript fragment: signature listing, not runnable code
import { Spatial, type SpatialOptions } from "@audiorective/core";

class Spatial extends AudioProcessor<{
  refDistance: Param<number>;
  maxDistance: Param<number>;
  rolloffFactor: Param<number>;
  distanceModel: Param<DistanceModelType>;
  coneInnerAngle: Param<number>;
  coneOuterAngle: Param<number>;
  coneOuterGain: Param<number>;
}> {
  readonly panner: PannerNode;
  override get input(): GainNode; // entry gain feeding the panner
  get output(): AudioNode; // returns panner

  constructor(context: AudioContext, options?: SpatialOptions);
}

interface SpatialOptions {
  distanceModel?: DistanceModelType; // default "inverse"
  refDistance?: number; // default 1
  maxDistance?: number; // default 10000
  rolloffFactor?: number; // default 1
  coneInnerAngle?: number; // default 360
  coneOuterAngle?: number; // default 0
  coneOuterGain?: number; // default 0
}
```

Feed audio into `spatial.input` (a `GainNode`) and connect `spatial.output` to `ctx.destination` (or further). Writing to any of the seven `Param<T>`s propagates to the underlying `PannerNode` via a bind effect.

```typescript
const synth = new Sampler(ctx, { sound: "C4" });
const spatial = new Spatial(ctx, { distanceModel: "inverse", refDistance: 2 });
synth.output.connect(spatial.input);
spatial.output.connect(ctx.destination);

spatial.params.maxDistance.value = 500;
spatial.params.rolloffFactor.value = 0.5;
```

Position/orientation are plain `AudioParam`s on `spatial.panner`. Hand `spatial.panner` to `PannerAnchor` in `@audiorective/threejs` for automatic, smoothed world-transform sync. If you drive them yourself from a render loop, glide each change (`setTargetAtTime`) rather than writing `.value`: a step per frame clicks on a moving source.

## Meters (`engine.meter`)

`engine.meter(target, options?)` reports the levels of a signal as a cell, for panel LEDs, cable glow and level bars, without an `AnalyserNode` and a polling loop per signal. The `target` is a `Jack` (input or output), a module or processor (its `output`) or any `AudioNode`. Every meter of a context shares worklet nodes (32 taps per node), so a hundred meters are a few nodes and a few messages a second.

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

The value is `readonly ChannelLevel[]`, one entry per channel (per voice for a `voices` jack): `peak` is the highest sample magnitude in the last interval, `rms` the root-mean-square of it, and `hold` a decaying peak that jumps to `peak` and falls by 20 dB per `decay` seconds, which is what a bar or an LED glow draws. The numbers are sample magnitudes (a full-scale signal reads 1; take `20 * Math.log10(x)` for dB). `meter.peak` and `meter.rms` are the loudest channel's `hold` and `rms`, tracked.

- **Rate and silence.** `options.rate` is reports per second (default 30). The worklet posts only the taps whose numbers changed: a steady signal posts nothing, and a silent one posts once more when its `hold` has run out and then nothing at all, so a rack of quiet jacks costs no main-thread work.
- **Voices.** A meter of a `voices` jack reports the module's `activeVoices` and follows it when it changes; `options.voices` pins a count. Web Audio copies every channel of a tap into the worklet, so a tap that reports one voice sits on a narrower node and costs about a mono tap.
- **Lazy.** A meter taps its signal when it is first read (`value`, `peak`, `rms`, `subscribe` or `ready`), not when it is made, so a meter nobody reads, such as every meter of an offline render, costs the audio thread nothing.
- **Start.** The worklet loads once per context. `Catalog.load(context)` loads it with the module types, after which a meter starts at once; before that it starts when the load ends (`meter.ready` resolves then and rejects when the context has no worklet).
- **Release.** `meter.dispose()` frees the tap; the engine disposes what is left with itself. A meter does not follow its module's disposal, so dispose it with the thing it draws.
- **Cost against an `AnalyserNode` per jack.** The meter reads every sample of every channel in a worklet and an analyser copies one channel into a ring buffer, so the meter costs more audio-thread time at full voice counts and gives you what the analyser cannot: every voice, RMS, a decaying peak and no `getFloatTimeDomainData` loop on the page. Measured (headless Chromium 145, 80 taps on 10 sources, offline render of 10 s at 48 kHz, median of 5; extra render time over the same graph without taps): mono taps, analyser +48 ms and meter +71 ms; 8-voice jacks with all 8 voices live, analyser +56 ms (channel 0 only) and meter +590 ms; 8-voice jacks with 1 voice live, analyser +51 ms and meter +100 ms. A scope or a spectrum needs the raw samples and stays an `AnalyserNode` (`LiveAnalyzer`); `createMeter(context, target, options)` is the same without an engine.

## Live analyser

The realtime spectrum and waveform tap is `LiveAnalyzer` in `@audiorective/analysis/live`, not in core; see [Live analysis](./analysis.md#live-analysis). It is an `AudioProcessor` subclass, so it joins a `createEngine` graph like any processor.
