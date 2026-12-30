---
name: audio-processor-authoring
description: >
  Write, extend, or review an `AudioProcessor` subclass from `@audiorective/core`
  — a synth, effect, sampler, analyser, or any class that owns Web Audio nodes,
  including turning a vanilla Web Audio function or module into a reusable
  processor class. Use whenever code extends AudioProcessor or defines
  params/cells with the build callback, wires nodes with `defineGraph`,
  declares processing latency, adds `input`/`output`, wraps an
  AudioWorkletNode, overrides `dispose`, or needs headless tests for a
  processor. Not for using the packages' built-in processors from app code
  (spatial panning, players, React hooks) — that is the `audiorective` skill.
license: MIT
compatibility: Browser runtime with the Web Audio API; TypeScript; `@audiorective/core` installed (tests use vitest browser mode and `@audiorective/devtools`).
---

# Audio Processor Authoring

How to write an `AudioProcessor` subclass correctly, end to end — skeleton,
state, graph wiring, latency, lifecycle, and tests.

> **Read [`references/authoring-processors.md`](references/authoring-processors.md)
> for the full walkthrough**, each section paired with a wrong/right example.
> [`references/core.md`](references/core.md) maps the core API reference. Its topic
> pages cover every type, option, and built-in processor.

## Skeleton

An effect: nodes are locals built _before_ `super()`, the build callback
returns `{ params, cells?, latency? }`, `this` is assigned only after `super()`
returns, and the internal graph is wired with `this.defineGraph`.

```typescript
import { AudioProcessor, type Param, type SchedulableParam } from "@audiorective/core";

class Tremolo extends AudioProcessor<{ rate: SchedulableParam; depth: SchedulableParam; bypass: Param<boolean> }> {
  private readonly _in: GainNode;
  private readonly _out: GainNode;
  private readonly _lfo: OscillatorNode;

  constructor(ctx: BaseAudioContext) {
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    const wet = new GainNode(ctx, { gain: 1 });
    const lfo = new OscillatorNode(ctx, { frequency: 5 });
    const depth = new GainNode(ctx, { gain: 0.5 });
    lfo.start();

    super(ctx, ({ param }) => ({
      params: {
        rate: param({ default: 5, bind: lfo.frequency }), // AudioParam → SchedulableParam
        depth: param({ default: 0.5, bind: depth.gain }),
        bypass: param({ default: false }), // plain reactive flag
      },
      latency: 0, // no processing delay; the LFO is musical, not latency
    }));

    this._in = input;
    this._out = output;
    this._lfo = lfo;

    this.defineGraph(() => [
      [lfo, depth],
      [depth, wet.gain], // modulation target: an AudioParam sink
      this.params.bypass.value ? [input, output] : [input, wet], // conditional edge = bypass
      [wet, output],
    ]);
  }

  get input() {
    return this._in;
  }
  get output() {
    return this._out;
  }

  dispose() {
    this._lfo.stop(); // the base class doesn't own started sources
    super.dispose();
  }
}
```

An instrument is the same minus `input`. A class with no audio nodes at all
(a pattern, a preset list) is a plain class holding `Cell`s, not a processor.

State that may only change through a method (it needs validation, or has to start,
stop or cancel something) is a `readonlyCell(...)` in `cells` over a private `Cell` —
see `references/core-params.md` → ReadonlyCell.

## Checklist

- **Skeleton** — nodes built as locals before `super()`; build callback
  returns `{ params, cells?, latency? }`; `output` always present, `input`
  added only for effects; `this` assignments happen after `super()`.
- **State** — each value is a `param`, `schedulableParam`, or `cell` for the
  right reason; a data-only class doesn't extend `AudioProcessor`.
- **Graph** — wiring goes through `this.defineGraph`; conditional edges
  express bypass; `AudioParam`/`SchedulableParam` sinks used for modulation
  targets; raw `.connect()` only for a leaf that never joins another path.
- **Coupled voices** — for one resonator per instrument use `dsp({ state, shared, sample, body })`.
  Each voice writes its own outputs and contributes to `shared`. Once per frame `body` reads
  unmodulated knobs, writes mono outputs and leaves feedback for the next frame. Keep
  mutable state out of `prelude`. Test two instances, simultaneous hits and `reset()`.
- **Latency** — `latency: 0` for musical delay; a real processing delay
  declared in samples or derived from `ctx.sampleRate`; a worklet-backed
  processor declares its latency explicitly.
- **Lifecycle** — an overridden `dispose()` calls `super.dispose()` and
  stops/cleans up anything the base class doesn't own (started sources).
  Create a worklet node with the `worklet(name, options)` build helper so
  `dispose()` posts `{ dispose: true }` and closes its port (the processor
  returns `false` from `process()` on that message); `registerWorklet` resolves before the
  processor is constructed. `dispose()` also leaves any engine it was
  registered with. A worklet that takes events by `port.postMessage` and is
  rendered offline opts in with `{ settles: true }` and answers `{ settle: n }`
  with `{ settled: n }` (`renderOffline` then waits), or the render can finish
  before the message lands; a throw in `process()` reaches `workletError`.
- **Testing** — headless vitest browser-mode tests; an `assertLatency` pin
  test for every processor with `input`.

## Common mistakes

| Mistake                                                                               | Why it breaks                                                                                       | Section of `authoring-processors.md` |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `this._gain = new GainNode(ctx)` before `super()`                                     | `this` doesn't exist yet; the build callback can't bind to it                                       | 1. Skeleton                          |
| No `output` getter                                                                    | Nothing downstream can connect to the processor                                                     | 1. Skeleton                          |
| A data-only class extends `AudioProcessor`                                            | Owns a silencer and context it never uses; belongs in a plain `Cell` class                          | 2. State                             |
| `param({ default })` for a value that needs ramps                                     | Plain `Param` has no scheduling; use `bind: audioParam` or `schedulableParam`                       | 2. State                             |
| Hand-rolled `.connect()`/`.disconnect()` for bypass                                   | No diffing, no latency compensation, leaks on teardown                                              | 3. Graph                             |
| A worklet driven by `port.postMessage` rendered offline with no `settles` handshake   | The render can pass its frames before the message lands: a short render is silent                   | 6. Worklet-backed                    |
| A bare `AudioWorkletNode` as a `defineGraph` endpoint                                 | Rejected at runtime — its latency is unknowable                                                     | 3. Graph, 6. Worklet-backed          |
| Declaring a delay effect's `delayTime` as `latency`                                   | Musical delay isn't processing latency; PDC would over-compensate                                   | 4. Latency                           |
| `dispose()` override that skips `super.dispose()`                                     | Effects, params, and ConstantSources leak                                                           | 5. Lifecycle                         |
| `latency: 441` for "10 ms" processing delay                                           | Wrong at any other sample rate; derive from `ctx.sampleRate`                                        | 4. Latency                           |
| A hand-built map of `GainNode` jacks plus a knob table for a multi-input unit         | `defineModule` declares params, jacks and paths once, and the graph can check loops                 | Modules                              |
| A worklet that loops over voices with state arrays, or twin mono and polyphonic ports | `defineModule({ dsp: dsp({ state, sample }) })` runs mono code per voice, with `voices: true` jacks | Modules                              |
| No `assertLatency` test on a processor with `input`                                   | The declared latency is never checked against an impulse through the graph                          | 7. Testing                           |

## References

- [Authoring AudioProcessor Subclasses](references/authoring-processors.md) — the walkthrough
- [Core](references/core.md) — the map of the core reference; [Params and State](references/core-params.md) (`Param`, `Cell`), [Processors and Graphs](references/core-processors.md) (`AudioProcessor`, `defineGraph`, latency), [Sound Playback](references/core-playback.md) (built-in processors)
- [Modules](references/modules.md) — `defineModule`: a processor declared as data with named jacks, `paths`, a catalog, loop refusal and cable fades
