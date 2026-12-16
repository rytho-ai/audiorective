---
title: Authoring AudioProcessor Subclasses
---

How to write an `AudioProcessor` subclass — a synth, effect, sampler, analyser, or any class
that owns Web Audio nodes. For the full API reference (types, options, every built-in
processor) see [`core.md`](./core.md); this doc teaches the workflow, in the same
wrong/right style as [`architecture.md`](./architecture.md).

## 1. Skeleton

Audio nodes are constructed as **locals before `super()`**, so the build callback can close
over them. The callback returns `{ params, cells?, latency? }`. `output` is required on every
processor; add `input` only when the processor transforms incoming audio (an effect), not
when it produces audio from scratch (an instrument). Anything the rest of the class also
needs on `this` gets assigned **after** `super()` returns — `this` isn't usable until then.

Declare both registries explicitly, for example `AudioProcessor<{}, {}>` for a processor with no reactive fields. Empty registries may be omitted from the build result: `super(context, () => ({ latency: 0 }))`. Registries with declared keys remain required and fully typed; `processor.params` and `processor.cells` are frozen objects even when empty.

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

Three primitives cover a processor's reactive surface:

- **`param`** — plain `Param<T>`, or `SchedulableParam` when `bind` is an `AudioParam`.
- **`schedulableParam`** — `SchedulableParam` without a real `AudioParam` to bind to (backed by
  a phantom `ConstantSourceNode`).
- **`cell`** — structured/complex data (step patterns, presets) via Immer `.update()`. Lives in
  `processor.cells`, not `processor.params`.
- **`readonlyCell(source)`** (imported from core, not a build helper) — a `cells` entry that outside
  code can read and track but not write. Use it when a value may only change through a method
  that validates it or has to start, stop or cancel something. Create the writable `cell` as a
  local before `super()`, register `readonlyCell(local)`, and keep the local on a private field.
  See `core.md` → ReadonlyCell.

| Shape                   | When to use                                           | Result                                                                                 |
| ----------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| No `bind`               | Pure JS state (flags, arrays)                         | `Param<T>`                                                                             |
| `AudioParam`            | Controls a Web Audio node param                       | `SchedulableParam` (native, sample-accurate)                                           |
| `{ get, set }`          | Sync to non-AudioParam property                       | `Param<T>` with reactive effect                                                        |
| `{ param, map, unmap }` | An AudioParam in another unit (dB over a linear gain) | `SchedulableParam`, values in the param's unit (see core.md, "Params in another unit") |

A class that only holds structured state and owns no `AudioNode`s should not extend
`AudioProcessor` at all — use a plain `Cell` class instead, per `architecture.md`.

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

Wire the processor's internal audio graph with `this.defineGraph`, not direct
`.connect()`/`.disconnect()` calls — it diffs edges on every reactive re-run, resolves latency
compensation, and rejects a bare `AudioWorkletNode` at both the type and runtime level (wrap
it in an `AudioProcessor` that declares `latency` instead).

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

A falsy entry (`condition && [from, to]`) is simply skipped, so branches read as inline
conditions rather than imperative rewiring. Endpoints can be an `AudioProcessor` (connects
from its `output`) or an `AudioNode`; a sink can additionally be an `AudioParam` or
`SchedulableParam` — `[lfo, filter.frequency]` — for modulation targets. Nested processors
work the same way: `[oscillatorProcessor, filterEffectProcessor]` connects the first's
`output` to the second's `input`.

Raw `.connect()` is fine for a leaf connection inside the processor that never joins another
path — a node that always feeds exactly one fixed destination and never participates in
bypass, mixing, or compensation. The oscillator-to-shaper edge above could stay a raw
`.connect()` if `Distortion` never bypassed it; once a second path joins at the same sink,
move it into `defineGraph` so compensation and diffing see it.

## 4. Latency

`latency` is **processing delay** — the fixed delay before the earliest output for an impulse
at `input` — not musical delay. A delay line, a reverb tail, chorus modulation: these are
intentional and declare `latency: 0`. Only a processor that buffers beyond the current
render quantum (worklet lookahead, an FFT hop) has real latency to declare.

Declare it three ways in the build callback, or omit it to let `defineGraph` derive it:

```typescript prelude=param
latency: 512; // fixed sample count
latency: param({ default: 512 }); // changes at runtime (e.g. a limiter's lookahead)
latency: Math.round(0.01 * ctx.sampleRate); // time-based — survives a sample-rate change
```

Prefer the time-based form (`ctx.sampleRate`-derived) whenever the real-world delay is fixed
in seconds/ms rather than samples — a sample-count literal silently changes duration if the
context runs at a different rate.

When a processor calls `this.defineGraph(...)` and declares no `latency`, it's derived: the
longest path in samples from `input` to `output` through its own graph. Reserve an explicit
declaration for processors whose true latency isn't visible in the graph — most commonly one
wrapping an `AudioWorkletNode`, whose lookahead `defineGraph` can't see.

For the runtime-ownership subtlety with a `param()`-created `latency` (dispose-tracking, the
`AudioParam`-sink footgun), see [Latency (PDC) in `core.md`](./core-processors.md#latency-pdc) — this doc
only covers the authoring decision, not the mechanism.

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

`AudioProcessor.dispose()` already disposes every graph created via `defineGraph`, stops every
effect registered via `effect()`, calls `dispose()` on every param in `params` (unregistering
bind effects and `ParamSync`), disposes a `latency` param it created itself, and disconnects
every internally-created `ConstantSourceNode` (the ones behind `schedulableParam` without a
real `AudioParam`). Cells are **not** disposed — they're plain reactive containers with no
audio-graph resources.

A subclass overriding `dispose()` must call `super.dispose()` and add cleanup for anything the
base class doesn't know about: stopping a source node it started (`OscillatorNode.stop()`,
`ConstantSourceNode.stop()`). A worklet node made with the `worklet` build helper (section 6) is
already cleaned up: `dispose()` posts `{ dispose: true }` to its processor, clears `port.onmessage`, closes the port and disconnects it (the processor must answer the message by returning `false` from `process()`).
`dispose()` also removes the processor from every `AudioEngine` it was registered with
(`engine.register(processor)`), so adding and removing processors at run time does not leak;
`engine.unregister(processor)` releases one without disposing it.

Connections: `connect(destination, output, input)` is undone by `disconnect(destination)` (every
edge to that destination) or `disconnect(destination, output, input)` (only the edge on those
ports; an omitted port matches any), so one of two edges from different output ports into the same
destination can be removed alone.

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

A worklet-backed processor loads its module through `registerWorklet(ctx, name, source)` from
`@audiorective/core` (also re-exported by `@audiorective/effects`) — it turns `source` into a Blob URL and calls `ctx.audioWorklet.addModule`,
deduped per context so a second call for the same name and context is a no-op, and it works offline
against an `OfflineAudioContext`. The processor itself constructs synchronously and exposes a `ready`
promise that resolves once the module has loaded and the `AudioWorkletNode` is built and wired in; a
`disposed` flag set in `dispose()` and checked in the `ready` continuation guards a dispose that
happens before that promise resolves. The worklet's own `process()` must return `false` after it has
been told to dispose, so the node can be garbage collected instead of running forever. `DynamicsCore`
(`packages/effects/src/dynamics/DynamicsCore.ts`) is the reference implementation.

For a processor that builds its node synchronously, use the `worklet(name, options)` helper from the
build callback instead of `new AudioWorkletNode`. The processor then owns the node: `dispose()`
posts `{ dispose: true }` to it, clears `port.onmessage`, closes the port and disconnects it, so a
listener on the port does not keep the node alive. Write the worklet so that
`this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; }` and `process()`
returns `this.alive`; a processor that always returns `true` stays in the page (and runs every
render quantum) after the processor that made it is gone. Pass constructor data as `processorOptions`. The module must already be registered
when the processor is constructed, so register first and build second; with `createEngine` that
means creating the context, awaiting `registerWorklet(ctx, name, source)`, then
`createEngine(setup, { context: ctx })`.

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

A message posted with `port.postMessage` reaches the worklet's processor at no fixed time, and an offline render does not wait for it: `OfflineAudioContext.startRendering()` can run through its first frames, or the whole of a short render, before the processor has taken a message posted just before, so the render comes back silent (measured in Chromium: five 10 ms renders of a worklet told `{ level: 0.5 }` just before `startRendering()` gave peaks `[0.5, 0, 0, 0, 0]`). A long render hides it, because the message lands early in it. Built-in effects avoid it by taking their state through `AudioParam`s and `processorOptions`, which are in place at the first frame. A worklet that takes state or events by message needs the handshake:

1. Opt the node in: `worklet(name, options, { settles: true })` in the build callback (or `this.watchWorklet(node, { settles: true })` for a node the processor builds itself).
2. Have the processor answer: `this.port.onmessage = (e) => { if (e.data.settle !== undefined) this.port.postMessage({ settled: e.data.settle }); /* your own messages */ }`. Messages on a port arrive in order, so the answer proves every earlier message was handled.
3. `renderOffline` awaits `settled()` of every such processor after `setup` returns, so nothing more is needed there. With your own `OfflineAudioContext`, `await processor.settled()` before `startRendering()`.

`settled()` resolves at once for a processor with no opted-in worklet and rejects after 2 s (a `timeoutMs` argument changes it) naming the worklet that never answered, so a processor that forgot step 2 fails loudly instead of rendering silence. Messages posted after the render has started are not covered: schedule those up front, or use `renderTimeline`. A `defineModule` worklet has its own `module.settled()` for the jack-link protocol.

### Errors in `process()`

A throw inside `process()` silences that processor for good and tells the page nothing unless something listens for `processorerror`. A node made by the `worklet` helper, or handed to `this.watchWorklet(node, { label })`, is listened to: the error lands in `processor.workletError` (a tracked `ReadonlyCell<Error | null>`, `null` until a throw; the message names the processor class and the worklet) and in `console.error`.

```typescript fragment: application sketch; app-specific classes or callbacks omitted
const crusher = new Crusher(ctx);
crusher.workletError.subscribe((error) => error && showToast(error.message));
```

`watchWorklet` takes over the node's `onprocessorerror` handler and calls the one that was set before it, so assign your own first. Chromium delivers `processorerror` only to that handler attribute, not to `addEventListener`. A bare `AudioWorkletNode` an app creates outside any processor has no processor to carry the cell: set `node.onprocessorerror` yourself.

### A processor with several inputs and outputs: `defineModule`

When the unit has several named inputs and outputs, or its description must drive more than one class (a catalog, a saved patch, an agent's tools), declare it with `defineModule` instead of a subclass. A module is an `AudioProcessor` whose params, jacks and paths are data: every jack is a `GainNode` the module owns, a worklet module has its jacks wired to the worklet's ports and its params bound to the worklet's `AudioParam`s by the library (with the port closed on dispose), and `Type.describe()` returns plain JSON. `paths` says which input reaches which output and whether the route delays, so the graph can refuse a loop that cannot sound. Load the worklet with `await Type.load(context)`, then construct synchronously. The full guide is [Modules](./modules.md).

## 7. Testing

Both latency functions in `@audiorective/devtools` render a real `OfflineAudioContext`, so tests need
a browser test environment, not jsdom — vitest browser mode with headless Chromium. A
subtlety to plan around: an `AudioParam` ramp (or any automation) won't advance unless the
node subgraph it lives on reaches `ctx.destination` — a disconnected or dangling node gets
optimized out and its automation freezes, same as the ConstantSourceNode silencer trick
described in `core.md`.

For every processor that declares `input` (an effect), write an `assertLatency` pin test —
it's the default test for that shape of processor, not optional coverage. It sends a
single-sample impulse into `input`, renders offline at each configured sample rate, and checks
where the impulse arrives at `output` against the declared `latency`:

```ts fragment: requires application-local modules
import { assertLatency } from "@audiorective/devtools";
import { MyEffect } from "../src/MyEffect";

it("declares its latency correctly", async () => {
  await assertLatency((ctx) => new MyEffect(ctx));
});
```

Write it once against the processor's current declaration and run it. A wrong declaration
throws with a message that names the fix — the exact `latency: ...` line to paste into the
build callback — so treat a failure as the test doing its job, not as something to work
around.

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
