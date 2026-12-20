---
title: Architecture
---

This page is the contributor rulebook for where code lives. The audio layer must work without any UI framework. React or any other binding is a thin layer that reads and writes it.

## The Rule

**All audio operations live as methods on `AudioProcessor` subclasses.** UI components call these methods. They never orchestrate audio logic themselves.

For how to write the class itself — skeleton, state, graph wiring, latency, lifecycle, tests — see [`authoring-processors.md`](./authoring-processors.md).

## The two axes

A class can sit on the space axis, the time axis, or both:

| Axis      | Owned by                        | Answers                                 |
| --------- | ------------------------------- | --------------------------------------- |
| **Space** | `AudioProcessor` → `AudioNode`s | what sounds, how it's wired, what it is |
| **Time**  | `@audiorective/clock`           | when events happen, transport, tempo    |

A processor that needs timing **holds a `Clock`** and stays a processor. Whether a class is a processor depends on one question: does it own `AudioNode`s and produce output? `DrumMachine` in `apps/web/src/demos/sequencer` is the example. It is an `AudioProcessor` (master gain and four `Sampler`s, exposing `output`) that takes its timing from a `Clock`.

## What belongs where

### Audio layer (`AudioProcessor` subclasses)

- Audio graph construction and wiring — via `defineGraph`; raw `.connect()`/`.disconnect()` only for leaf nodes inside a processor
- Envelope shaping, note triggering
- Parameter automation sequences (ramps, sweeps, scheduled transitions)
- Any operation that touches `AudioContext.currentTime` or schedules values on `AudioParam`

Look-ahead scheduling loops (sequencers, drum machines, loopers, transport start, stop and seek) belong to **`@audiorective/clock`**; see [`clock.md`](./clock.md). An `AudioProcessor` must not reimplement them: no timer polling `currentTime`, no hand-rolled bar math, no custom start, pause or seek state. It delegates to a `Clock` and schedules from the `onTick` window it receives.

**Holding a `Clock` is expected; reproducing one is the error.**

### Structured state (plain classes with `Cell`)

- Step patterns, drum grids, sequence data
- Presets, configuration objects
- Any complex/nested state that doesn't own AudioNodes or do scheduling

A class that only holds structured state must **not** extend `AudioProcessor`. Use a plain class with `Cell`.

### UI layer (React components, etc.)

- Reading param values for display (`useValue(synth.params.volume)`)
- Reading cell values for display (`useValue(sequencer.pattern)`)
- Setting param values from user input (`synth.params.volume.value = 0.8`)
- Calling audio-layer methods (`synth.filterSweep()`, `sequencer.rampBpm(180, 4)`)
- Layout, styling, conditional rendering

## Layers and dependency direction

Packages sit in four layers. An import points down, never up, and never sideways inside a layer.

```
Layer 4  Apps          DAW Studio, Glass Piano, Music Pinball, your app
Layer 3  Project and   widgets  ∥  daw (daw/runtime, daw/dawproject, daw/project)
         interaction
Layer 2  Capabilities  clock, midi, effects, host, player, recorder,
                       samples, pads, analysis, score,
                       sequencer, launcher
Layer 1  Foundation    core
Side     (core only)   react, threejs, playcanvas, devtools
```

`widgets` and `daw` never import each other. Only the app knows both, and the wiring is app code.

| Module              | May import                                                                                      | Must not import                                              |
| ------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| App                 | any layer                                                                                       | n/a                                                          |
| `widgets`           | core; the pure `midi` root (values and types); types of `player`; or local structural contracts | `daw`; capability runtime classes, other capability packages |
| `daw/runtime`       | `daw/project`, core, the capability modules it needs                                            | `widgets`, `daw/dawproject`                                  |
| `daw/dawproject`    | `daw/project`, core                                                                             | the runtime, anything needing an `AudioContext`              |
| `daw/score`         | `daw/project`, `@audiorective/score`                                                            | the runtime, the codec, `AudioContext`, any other package    |
| `daw/project`       | core (including `PCMData`), `midi` root, `effects/equalizer-bands`                              | the runtime, the codec, `AudioContext`, the DOM              |
| A capability module | core                                                                                            | other capability modules, layer 3                            |
| `score`             | nothing (pure rules; `daw/score` applies them to a Project)                                     | every other `@audiorective/*` package                        |
| `core`              | nothing                                                                                         | everything                                                   |

`pnpm check:layers` enforces these edges over the real import graph. A new edge between capability modules needs a written reason.

Browse the [apps](/apps/) by package to see how a complete project combines these layers. For a single technique, start with the [examples](/examples/).

### Three kinds of capability module

A capability module is classified by whether it imports a sibling and whether it runs when taken out alone.

| Kind           | Test                                                                     | Modules                                                                                          |
| -------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| **Standalone** | Imports only core; give it an `AudioContext` and it works                | `clock`, `midi`, `effects`, `host`, `player`, `recorder`, `samples`, `pads`, `analysis`, `score` |
| **Borrowing**  | Imports only core, but cannot run until the caller supplies an interface | `sequencer` (attaches to a clock or transport), `launcher` (attaches to a clock)                 |
| **Composed**   | Imports a sibling capability module                                      | none; an exception needs a written reason and an edge that disappears when the feature is unused |

A borrowing module names what it needs as a structural type in [core](./core-engine.md#shared-contracts), so `Timeline`, `Clock`, `PadBank` or the DAW runtime can satisfy it without being imported. `SampleLibrary` previews through core `BufferPlayer` to stay standalone.

### Features are not modules: the Mixer

A feature the user sees usually spans three layers. To place code, ask whether it survives closing the view and whether it survives saving the file.

| Part of the Mixer                                | Owner         | Code                                                                                                                          |
| ------------------------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Faders, pan, optional mute/solo and level meters | `widgets`     | `mountMixer` takes `state`, `editTrack`, optional `editMaster` and borrowed dBFS/PCM meter sources                            |
| Per-track volume, pan, mute, solo and routing    | `daw/project` | `ProjectTrack`                                                                                                                |
| Which tracks and paths stay audible under solo   | `daw/runtime` | `soloRouting` over `ProjectTrack`                                                                                             |
| Gain, pan and mute nodes, sends                  | `daw/runtime` | The runtime `Mixer` builds each strip from `effects` `Channel` and `SendBus`; `ProjectTrack` values are written to its params |

The piano roll, arrangement, automation lanes, clip grid and step grid split the same way: gestures and drawing in `widgets`, saved content in `daw/project`, sound in a capability module or the runtime. A widget that takes a local structural contract (`step-grid`, `sample-browser`, `clip-grid`, `warp-markers`, `clip-envelope-editor`, `mountMixer`) works over a DAW project or over your own model.

`effects` `Channel` and `SendBus` are the strip and send bus for any app, and the Workspace builds its strips from them. `soloRouting` decisions land on `channel.params.outputEnabled` (main output), `send.enabled` (one send) and `channel.params.muted`. `Project` is the only owner of gain, pan, mute and solo: `applyMixer` writes `ProjectTrack` values into the `Channel` params, and nothing reads them back. `trackMixerOutput` borrows `channel.tap`, the post-mute node ahead of the output gate.

### Inside the runtime

`Workspace` keeps the public API, transport and Project-edit reconciliation. It delegates to internal collaborators that depend on `daw/project` and the capability modules but never on `Workspace`.

| Module                                  | Owns                                                                                                                                                                             | Reads                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `runtime.ts` (`Workspace`)              | The public API, the `cells`, the track-runtime map, the graph build, transport (`play`, `pause`, `stop`, `seek`), and Project-edit reconciliation (`flush`, `sync`, light edits) | Everything below, through narrow handles                  |
| `mixer.ts` (`Mixer`)                    | The `Channel` and `SendBus` strips, send routing, and writing Project mixer values into them                                                                                     | The track map, the current Project, the master `GainNode` |
| `clip-scheduler.ts` (`ClipScheduler`)   | Scheduled audio handles, media chunk loading, decoded-buffer caches, one tick window of MIDI and audio clips                                                                     | Track runtimes and timing passed per call                 |
| `audition.ts` (`Audition`)              | The current clip or range audition cell and the clock or handle that plays it                                                                                                    | The current Project, the scheduler, the master output     |
| `clip-stretch.ts` (`ClipStretch`)       | One cancellable stretch job per clip and the prepared edit it returns                                                                                                            | The current Project                                       |
| `take-placement.ts`                     | Pure take-anchor validation and take-position maths                                                                                                                              | Nothing                                                   |
| `track-reconcile.ts`                    | Pure diffs between a live track and its Project track (effect settings, gain-automation-only edits, device keys)                                                                 | Nothing                                                   |
| `track-runtime.ts`, `project-lookup.ts` | The shared `TrackRuntime` type and a clip lookup by id                                                                                                                           | Nothing                                                   |

### Two reference compositions

| Application                         | Needs                                   | Optional                                                | Never loaded                                                             |
| ----------------------------------- | --------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ |
| A drum machine with its own buffers | `core`, `clock`, `sequencer`, `pads`    | `widgets` (step grid), `samples` (load or browse sound) | `daw`, `player`, `host`, `effects`, `midi`, `recorder`, `launcher`       |
| A `.dawproject` tool in Node        | `core`, `daw/project`, `daw/dawproject` | `effects/equalizer-bands`, `midi`                       | `daw/runtime`, `clock`, `host`, `widgets`, the other capability packages |

Keep dependencies pointing down. Bind widgets to the module that already owns the value. Store project data once, and keep temporary runtime state where it is used.

## Examples

### Wrong — audio scheduling in React

```typescript
import { useCallback } from "react";

// Component knows about AudioContext timing and scheduling API
const handleFilterSweep = useCallback(() => {
  const now = synth.context.currentTime;
  const currentCutoff = synth.params.cutoff.value;
  synth.params.cutoff.setValueAtTime(currentCutoff, now);
  synth.params.cutoff.linearRampToValueAtTime(18000, now + 1);
  synth.params.cutoff.linearRampToValueAtTime(currentCutoff, now + 2);
}, [synth]);
```

### Right — audio method, thin UI call

```typescript
import { useCallback } from "react";

// Audio layer — self-contained, testable, no UI dependency
class StepSynth extends AudioProcessor<{ cutoff: SchedulableParam }> {
  private readonly filter: BiquadFilterNode;

  constructor(ctx: AudioContext) {
    const filter = new BiquadFilterNode(ctx);
    super(ctx, ({ param }) => ({ params: { cutoff: param({ default: 800, bind: filter.frequency }) } }));
    this.filter = filter;
  }

  get output() {
    return this.filter;
  }

  filterSweep(peakFreq = 18000, duration = 2): void {
    const now = this.context.currentTime;
    const currentCutoff = this.params.cutoff.value;
    this.params.cutoff.setValueAtTime(currentCutoff, now);
    this.params.cutoff.linearRampToValueAtTime(peakFreq, now + duration / 2);
    this.params.cutoff.linearRampToValueAtTime(currentCutoff, now + duration);
  }
}

// UI layer — just a trigger
const synth = new StepSynth(ctx);
const handleFilterSweep = useCallback(() => {
  synth.filterSweep();
}, [synth]);
```

### Simple `.value` assignments are fine in UI

```tsx
// This is OK — .value is the Param public API, not audio scheduling
<input onChange={(e) => (synth.params.volume.value = Number(e.target.value))} />
```

Setting `.value` is the intended interface between UI and audio, so do not wrap it in a setter method.

### Wrong — sequencer as AudioProcessor when it has no audio nodes

```typescript
class DrumSequencer extends AudioProcessor<{ pattern: Param<boolean[]> }> {
  constructor(ctx: AudioContext) {
    super(ctx, ({ param }) => ({
      params: { pattern: param({ default: Array(16).fill(false) }) },
    }));
  }

  get output() {
    return undefined; // no audio output — red flag
  }
}
```

### Right — plain class with Cell for structured state

```typescript
class DrumSequencer {
  readonly pattern = cell<boolean[]>(Array(16).fill(false));

  toggleStep(index: number) {
    this.pattern.update((draft) => {
      draft[index] = !draft[index];
    });
  }
}
```

Holding a `Clock` does not decide this. A pattern store that owns no nodes stays a plain class even if it schedules. A drum machine that owns samplers is an `AudioProcessor` even though a `Clock` drives it. The question is node ownership.

## Litmus test

> Can I run this audio behavior from a unit test or a script with no DOM?

If not, the logic is in the wrong layer.

---

# UI/UI Separation — Decoupling React from Imperative Views

When React shares the screen with an imperative renderer (a Three.js scene, Canvas2D, WebGPU), put **any state both views read or write** on the engine as a `Cell` or `Param`. Selection, hover, mode and drag target are examples. Both views then observe the engine independently. Do not let React own that state and pass it to the imperative side through refs or callbacks.

- React reads with `useValue(engine.foo)`, writes with `engine.foo.value = x`.
- The imperative view reads with alien-signals `effect(() => engine.foo.$())`, writes with the same `.value =` setter.

The React component for the imperative view is a DOM host that constructs the scene class, mounts it, and disposes it on unmount. It takes no props and keeps no `useRef` mirrors of React state.

### Wrong — React owns state, scene needs back-channels

```typescript fragment: intentional invalid example
import { useRef, useEffect } from "react";

function SpatialPanner({ selectedId, onSelect }: Props) {
  const selectedIdRef = useRef(selectedId);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  // ...200 lines of three.js reading refs and calling onSelectRef.current(...)
}
```

### Right — engine owns state, React and the scene are peers

```tsx fragment: application sketch; app-specific classes or callbacks omitted
import { useEffect } from "react";

// engine.ts — selection is engine state, not React state
export const engine = createEngine((ctx) => {
  const tracks = buildTracks(ctx);
  const selectedTrackId = cell<string>(tracks[0].id);
  return { tracks, selectedTrackId };
});

// scene/SpatialScene.ts — plain TS class, no React
import { effect } from "alien-signals";
class SpatialScene {
  constructor() {
    // ...
    this.disposers.push(effect(() => this.syncSelection(engine.selectedTrackId.$())));
  }
  private onPointerDown(/* ... */) {
    engine.selectedTrackId.value = entry.track.id; // write directly
  }
}

// SpatialPanner.tsx — DOM host only, ~15 lines
function SpatialPanner() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scene = new SpatialScene();
    scene.mount(ref.current!);
    return () => scene.dispose();
  }, []);
  return <div ref={ref} />;
}

// Any other React component reads/writes the same Cell
function TrackMatrix() {
  const { selectedTrackId } = useEngine();
  const id = useValue(selectedTrackId);
  // onSelect: selectedTrackId.value = track.id
}
```

The scene class is plain TypeScript, so you can test and mount it without React. In [Earshot Gallery](/showroom/apps/earshot-gallery/), the [React view](https://github.com/rytho-ai/audiorective/blob/main/apps/earshot-gallery/src/App.tsx) calls [bindScene](https://github.com/rytho-ai/audiorective/blob/main/apps/earshot-gallery/src/engine/scene.ts) on mount and disposes the binding on unmount.
