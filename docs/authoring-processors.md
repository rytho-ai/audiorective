---
title: Authoring AudioProcessor Subclasses
---

This page shows how to write an `AudioProcessor` subclass: a synth, effect, sampler, analyser, or any class that owns Web Audio nodes. The full API is in [`core.md`](./core.md). Each step below pairs a wrong example with a right one, as in [`architecture.md`](./architecture.md).

## 1. Skeleton

The skeleton is the constructor shape every processor follows. Build audio nodes as **locals before `super()`** so the build callback can use them. The callback returns `{ params, cells?, latency? }`. Every processor needs `output`. Add `input` only for an effect, not for an instrument. Assign anything the class needs on `this` **after** `super()` returns.

Declare both registries, for example `AudioProcessor<{}, {}>` for a processor with no reactive fields. You may then omit the empty ones from the build result: `super(context, () => ({ latency: 0 }))`. Registries with declared keys stay required and fully typed.

### Wrong — nodes on `this` before `super()`, no `output`

```typescript fragment: intentional invalid example
class Wobble extends AudioProcessor<{ depth: Param<number> }> {
  constructor(ctx: AudioContext) {
    this._gain = new GainNode(ctx); // error: 'this' before super()
    super(ctx, ({ param }) => ({
      params: { depth: param({ default: 0.5, bind: this._gain.gain }) }, // this._gain doesn't exist yet
    }));
  }
  // no output getter — nothing downstream can connect to this processor
}
```

### Right — locals close over the callback, `this` assigned after

```typescript
class Wobble extends AudioProcessor<{ depth: Param<number> }> {
  private readonly _gain: GainNode;

  constructor(ctx: AudioContext) {
    const gain = new GainNode(ctx); // local, built before super()
    super(ctx, ({ param }) => ({
      params: { depth: param({ default: 0.5, bind: gain.gain }) },
    }));
    this._gain = gain; // assigned after super() returns
  }

  get output() {
    return this._gain;
  }
}
```

## 2. State

A processor's reactive surface is made of params and cells. Pick the primitive by the kind of value:

- **`param`** — plain `Param<T>`, or `SchedulableParam` when `bind` is an `AudioParam`.
- **`schedulableParam`** — a `SchedulableParam` with no real `AudioParam` to bind to.
- **`cell`** — structured data (step patterns, presets), changed with Immer `.update()`. It lives in `processor.cells`, not `processor.params`.
- **`readonlyCell(source)`** (imported from core, not a build helper) — a `cells` entry that outside code can read and track but not write. Use it when a value may only change through a method that validates it or starts, stops or cancels something. Create the writable `cell` as a local before `super()`, register `readonlyCell(local)`, and keep the local on a private field.

| Shape                   | When to use                                           | Result                                                                                 |
| ----------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| No `bind`               | Pure JS state (flags, arrays)                         | `Param<T>`                                                                             |
| `AudioParam`            | Controls a Web Audio node param                       | `SchedulableParam` (native, sample-accurate)                                           |
| `{ get, set }`          | Sync to non-AudioParam property                       | `Param<T>` with reactive effect                                                        |
| `{ param, map, unmap }` | An AudioParam in another unit (dB over a linear gain) | `SchedulableParam`, values in the param's unit (see core.md, "Params in another unit") |

A class that only holds structured state and owns no `AudioNode`s should not extend `AudioProcessor`. Use a plain class with a `cell` instead, as `architecture.md` says.

### Wrong — a data-only class extends AudioProcessor

```typescript
class DrumPattern extends AudioProcessor<{ steps: Param<boolean[]> }> {
  constructor(ctx: AudioContext) {
    super(ctx, ({ param }) => ({
      params: { steps: param({ default: Array(16).fill(false) }) },
    }));
  }

  get output() {
    return undefined; // no audio output — this class owns no nodes
  }
}
```

### Right — plain class with Cell

```typescript
class DrumPattern {
  readonly steps = cell<boolean[]>(Array(16).fill(false));

  toggleStep(index: number) {
    this.steps.update((draft) => {
      draft[index] = !draft[index];
    });
  }
}
```

## 3. Graph

Wire the processor's internal audio graph with `this.defineGraph`, not with `.connect()` and `.disconnect()`. It updates the edges when reactive values change, applies latency compensation, and rejects a bare `AudioWorkletNode`. Wrap a worklet in an `AudioProcessor` that declares `latency`.

### Wrong — hand-rolled connect/disconnect for a conditional bypass

```typescript fragment: intentional invalid example
class Distortion extends AudioProcessor<{ bypass: Param<boolean> }> {
  constructor(ctx: AudioContext, shaper: WaveShaperNode, dry: GainNode) {
    super(ctx, ({ param }) => ({
      params: { bypass: param({ default: false }) },
    }));

    this.effect(() => {
      // manual rewiring on every toggle — easy to leak a stale connection
      shaper.disconnect();
      dry.disconnect();
      if (this.params.bypass.value) {
        dry.connect(this._out);
      } else {
        shaper.connect(this._out);
      }
    });
  }
}
```

### Right — conditional edges via defineGraph

```typescript
class Distortion extends AudioProcessor<{ bypass: Param<boolean> }> {
  private readonly _out: GainNode;

  constructor(ctx: AudioContext) {
    const shaper = new WaveShaperNode(ctx);
    const dry = new GainNode(ctx);
    const out = new GainNode(ctx);

    super(ctx, ({ param }) => ({
      params: { bypass: param({ default: false }) },
    }));

    this._out = out;

    this.defineGraph(() => [this.params.bypass.value && [dry, out], !this.params.bypass.value && [shaper, out]]);
  }

  get output() {
    return this._out;
  }
}
```

A falsy entry (`condition && [from, to]`) is skipped. An endpoint can be an `AudioProcessor` (connected from its `output`) or an `AudioNode`. A sink can also be an `AudioParam` or `SchedulableParam`, as in `[lfo, filter.frequency]`. `[oscillatorProcessor, filterEffectProcessor]` connects the first processor's `output` to the second's `input`.

Raw `.connect()` is fine for a leaf node that always feeds one fixed destination and never takes part in bypass, mixing or compensation. Once a second path joins at the same sink, move the edge into `defineGraph`.

## 4. Latency

`latency` tells the engine how late a processor's output is, so it can line up parallel paths. It is **processing delay**, the delay before the earliest output for an impulse at `input`, not musical delay. A delay line, a reverb tail or chorus modulation declares `latency: 0`. Declare real latency only when the processor buffers beyond the current render quantum, such as worklet lookahead or an FFT hop.

Declare it in one of three ways in the build callback, or omit it to let `defineGraph` derive it:

```typescript prelude=param
latency: 512; // fixed sample count
latency: param({ default: 512 }); // changes at runtime (e.g. a limiter's lookahead)
latency: Math.round(0.01 * ctx.sampleRate); // time-based — survives a sample-rate change
```

Use the time-based form when the delay is fixed in seconds. A sample-count literal changes the duration if the context runs at another sample rate.

When a processor calls `this.defineGraph(...)` and declares no `latency`, the longest path from `input` to `output` through its own graph is used. Declare it explicitly when the graph cannot show the delay, most often for a processor that wraps an `AudioWorkletNode`.

For a latency made with `param()`, see [Latency (PDC)](./core-processors.md#latency-pdc).

### Wrong — sample-count literal for a time-based delay

```typescript fragment: partial class body
super(ctx, ({ param }) => ({
  params: {
    /* ... */
  },
  latency: 441, // "10ms at 44.1kHz" — wrong at any other sample rate
}));
```

### Right — derive from ctx.sampleRate

```typescript fragment: partial class body
super(ctx, ({ param }) => ({
  params: {
    /* ... */
  },
  latency: Math.round(0.01 * ctx.sampleRate), // 10ms, any sample rate
}));
```

## 5. Lifecycle

`dispose()` releases what a processor owns. The base `AudioProcessor.dispose()` disposes every `defineGraph` graph, stops every `effect()`, disposes every param, disposes a `latency` param it created, and disconnects the hidden `ConstantSourceNode`s behind `schedulableParam`. It does **not** dispose cells, which hold no audio resources. It also removes the processor from every `AudioEngine` it was registered with (`engine.register(processor)`). `engine.unregister(processor)` releases one without disposing it.

A subclass that overrides `dispose()` must call `super.dispose()` and clean up what the base class does not know about, such as stopping a source node it started (`OscillatorNode.stop()`). A worklet node made with the `worklet` build helper (section 6) is already cleaned up.

`disconnect(destination)` removes every edge to that destination. `disconnect(destination, output, input)` removes only the edge on those ports, and an omitted port matches any.

### Wrong — override dispose() without cleaning up owned sources

```typescript
class Drone extends AudioProcessor<{ freq: SchedulableParam }> {
  private readonly _osc: OscillatorNode;

  constructor(ctx: AudioContext) {
    const osc = new OscillatorNode(ctx);
    super(ctx, ({ param }) => ({
      params: { freq: param({ default: 220, bind: osc.frequency }) },
    }));
    this._osc = osc;
    this._osc.start();
  }

  get output() {
    return this._osc;
  }

  // no dispose() override — the oscillator keeps running forever
}
```

### Right — stop what the base class doesn't own

```typescript
class Drone extends AudioProcessor<{ freq: SchedulableParam }> {
  private readonly _osc: OscillatorNode;

  constructor(ctx: AudioContext) {
    const osc = new OscillatorNode(ctx);
    super(ctx, ({ param }) => ({
      params: { freq: param({ default: 220, bind: osc.frequency }) },
    }));
    this._osc = osc;
    this._osc.start();
  }

  get output() {
    return this._osc;
  }

  override dispose() {
    this._osc.stop();
    super.dispose();
  }
}
```

## 6. Worklet-backed processors

A worklet-backed processor runs its DSP in an `AudioWorkletNode`. Load the module with `registerWorklet(ctx, name, source)` from `@audiorective/core` (also re-exported by `@audiorective/effects`). It calls `ctx.audioWorklet.addModule` once per name and context, and it works with an `OfflineAudioContext`. Register first and build second. With `createEngine`, create the context, await `registerWorklet(ctx, name, source)`, then call `createEngine(setup, { context: ctx })`.

Build the node with the `worklet(name, options)` helper in the build callback, not `new AudioWorkletNode`. The processor then owns the node. On `dispose()` it posts `{ dispose: true }` to the node, clears `port.onmessage`, closes the port and disconnects it. Write the worklet so it stops when told: `this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; }`, and `process()` returns `this.alive`. A `process()` that always returns `true` keeps running after its processor is gone. Pass constructor data as `processorOptions`.

If the processor builds its node later, expose a `ready` promise that resolves once the module has loaded and the node is wired in. Set a `disposed` flag in `dispose()` and check it in the `ready` continuation, so a dispose before that point is honored. `DynamicsCore` (`packages/effects/src/dynamics/DynamicsCore.ts`) is the reference.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
class Crusher extends AudioProcessor<{}, {}> {
  private readonly node: AudioWorkletNode;
  constructor(ctx: BaseAudioContext) {
    let node!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      node = worklet("bitcrusher", { processorOptions: { bits: 8 } });
      return { latency: 128 };
    });
    this.node = node;
  }
  override get input() {
    return this.node;
  }
  get output() {
    return this.node;
  }
}
```

### Messages and offline render: `settled()`

An offline render does not wait for `port.postMessage`. A short render can finish before the worklet has taken a message posted just before `startRendering()`, and then it comes back silent. Pass state through `AudioParam`s and `processorOptions`, which are in place at the first frame. A worklet that takes state or events by message needs this handshake:

1. Opt the node in: `worklet(name, options, { settles: true })` in the build callback (or `this.watchWorklet(node, { settles: true })` for a node the processor builds itself).
2. Have the processor answer: `this.port.onmessage = (e) => { if (e.data.settle !== undefined) this.port.postMessage({ settled: e.data.settle }); /* your own messages */ }`. Messages on a port arrive in order, so the answer proves every earlier message was handled.
3. `renderOffline` awaits `settled()` of every such processor after `setup` returns, so nothing more is needed there. With your own `OfflineAudioContext`, `await processor.settled()` before `startRendering()`.

`settled()` resolves at once for a processor with no opted-in worklet. It rejects after 2 s (a `timeoutMs` argument changes it) and names the worklet that never answered, so a missing step 2 fails loudly. Messages posted after the render has started are not covered: schedule them up front, or use `renderTimeline`. A `defineModule` worklet has its own `module.settled()`.

### Errors in `process()`

A throw inside `process()` silences that processor for good. A node made by the `worklet` helper, or passed to `this.watchWorklet(node, { label })`, reports the error to `processor.workletError` (a tracked `ReadonlyCell<Error | null>`, `null` until a throw) and to `console.error`.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const crusher = new Crusher(ctx);
crusher.workletError.subscribe((error) => error && showToast(error.message));
```

`watchWorklet` takes over the node's `onprocessorerror` handler and calls the one set before it, so assign your own first. Set `node.onprocessorerror` itself on a bare `AudioWorkletNode` made outside any processor.

### A processor with several inputs and outputs: `defineModule`

Use `defineModule` instead of a subclass when the unit has several named inputs and outputs, or when one description must drive more than one class (a catalog, a saved patch, an agent's tools). A module is an `AudioProcessor` whose params, jacks and paths are data. Every jack is a `GainNode`. `paths` says which input reaches which output and whether the route delays. Load a worklet module with `await Type.load(context)`, then construct synchronously. See [Modules](./modules.md).

## 7. Testing

The latency functions in `@audiorective/devtools` render a real `OfflineAudioContext`, so run tests in a browser environment (vitest browser mode with headless Chromium), not jsdom. An `AudioParam` ramp only advances if its node subgraph reaches `ctx.destination`.

Write an `assertLatency` test for every processor that declares `input`. It sends a single-sample impulse into `input`, renders offline at each configured sample rate, and checks where the impulse arrives at `output` against the declared `latency`:

```ts fragment: requires application-local modules
import { assertLatency } from "@audiorective/devtools";
import { MyEffect } from "../src/MyEffect";

it("declares its latency correctly", async () => {
  await assertLatency((ctx) => new MyEffect(ctx));
});
```

A wrong declaration throws a message that names the exact `latency: ...` line to use.

## 8. Checklist

- **Skeleton** — nodes built as locals before `super()`; build callback returns
  `{ params, cells?, latency? }`; `output` always present, `input` added only for effects;
  `this` assignments happen after `super()`.
- **State** — each value is a `param`, `schedulableParam`, or `cell` for the right reason; a
  data-only class doesn't extend `AudioProcessor`.
- **Graph** — wiring goes through `this.defineGraph`; conditional edges express bypass;
  `AudioParam`/`SchedulableParam` sinks used for modulation targets; raw `.connect()` only for
  a leaf that never joins another path.
- **Latency** — `latency: 0` for musical delay; a real processing delay declared in samples or
  derived from `ctx.sampleRate`; a worklet-backed processor declares its latency explicitly.
- **Several jacks** — a unit with named inputs and outputs is a `defineModule` (jacks are `GainNode`s,
  `paths` declares what reaches what and what delays); a loop through it is legal only through a
  path declared `delays: true`.
- **Lifecycle** — an overridden `dispose()` calls `super.dispose()` and stops/cleans up
  anything the base class doesn't own (started sources, worklet ports).
- **Worklet messages and errors** — a worklet that takes events by `port.postMessage` opts in with
  `{ settles: true }` and answers `{ settle: n }` with `{ settled: n }`, or an offline render can pass its
  frames first; errors in `process()` reach `workletError`.
- **Testing** — headless vitest browser-mode tests; an `assertLatency` pin test for every
  processor with `input`.
