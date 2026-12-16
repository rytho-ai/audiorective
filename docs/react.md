---
title: React
---

React bindings for audiorective signals. A component reads a param or cell with `useValue` and writes to it directly, with no dispatch and no actions. The processor is the source of truth.

## Dependencies

```json
{
  "dependencies": {
    "@audiorective/core": "workspace:*"
  },
  "peerDependencies": {
    "react": "^18.0.0 || ^19.0.0"
  }
}
```

---

## Hooks

### `useValue(source)`

`useValue` makes a component re-render when a param, cell or computed changes. It takes a `Param`, `SchedulableParam`, `Cell`, computed, or a function that reads signals, and returns a read-only snapshot. See the [Reference](#reference).

```typescript fragment: application sketch; app-specific classes or callbacks omitted
import { useCallback } from "react";

// Param
const volume = useValue(synth.params.volume);

// Cell
const pattern = useValue(machine.pattern); // Cell<boolean[]>

// A tracked getter on a headless capability class (a StepSequencer step or playhead): pass a function
const velocity = useValue(useCallback(() => seq.lanes.kick.steps[i].velocity, [seq, i]));

// Computed
const label = useValue(synth.displayLabel); // ComputedAccessor<string>
```

#### Writing back by direct mutation

To change a value, write to the source. The component re-renders on its own.

```tsx
function VolumeSlider({ synth }: { synth: AudioProcessor<{ volume: SchedulableParam }> }) {
  const volume = useValue(synth.params.volume);
  return (
    <input
      type="range"
      value={volume}
      onChange={(e) => {
        synth.params.volume.value = +e.target.value;
      }}
    />
  );
}
```

#### Cell example

```tsx fragment: application sketch; app-specific classes or callbacks omitted
function StepGrid() {
  const { machine } = useEngine();
  const pattern = useValue(machine.pattern); // Cell<boolean[]>

  return (
    <div>
      {pattern.map((active, i) => (
        <button key={i} data-active={active} onClick={() => machine.toggleStep(i)} />
      ))}
    </div>
  );
}
```

#### Step sequencer lanes

A `StepSequencer` lane's `steps[i].velocity` and `playhead` are tracked getters, not cells. Read them through a function source with a stable identity, and read one primitive per call.

```tsx
import { useCallback } from "react";

function Step({ seq, lane, i }: { seq: StepSequencer; lane: string; i: number }) {
  const velocity = useValue(useCallback(() => seq.lanes[lane].steps[i].velocity, [seq, lane, i]));
  return <button data-active={velocity > 0} onClick={() => (seq.lanes[lane].steps[i].velocity = velocity > 0 ? 0 : 1)} />;
}

function Playhead({ seq }: { seq: StepSequencer }) {
  const step = useValue(useCallback(() => seq.lanes.kick.playhead, [seq])); // number | null
  return <span>{step ?? "-"}</span>;
}
```

---

## Context

### `createEngineContext(engine)`

`createEngineContext` gives a component tree typed access to an engine: it returns an `EngineProvider` and a `useEngine` hook. The provider's `autoStart` prop delegates to [`engine.core.autoStart(document)`](./core.md). See the [Reference](#reference).

```tsx fragment: application sketch; app-specific classes or callbacks omitted
// audio/engine.ts
import { createEngine } from "@audiorective/core";
import { createEngineContext } from "@audiorective/react";

export const engine = createEngine((ctx) => {
  const synth = new Synthesizer(ctx);
  synth.output.connect(ctx.destination);
  return { synth };
});

export const { EngineProvider, useEngine } = createEngineContext(engine);

function App() {
  return (
    <EngineProvider>
      <SynthUI />
    </EngineProvider>
  );
}

function SynthUI() {
  const { synth } = useEngine();
  const volume = useValue(synth.params.volume);
  return (
    <input
      value={volume}
      onChange={(e) => {
        synth.params.volume.value = +e.target.value;
      }}
    />
  );
}
```

## Who owns the AudioContext

`createEngine` owns the `AudioContext`, never a component. Call `createEngine` at module scope. `EngineProvider`'s `autoStart` resumes the context on the first interaction, so a component constructs, resumes and closes nothing.

The engine module must never be evaluated on a server. Module-scope `createEngine` is still correct inside a client-only island. See [Server-rendered frameworks](/docs/client-boundary/).

If a host application hands you a context, pass it in rather than calling `new AudioContext()`:

```typescript fragment: application sketch; app-specific classes or callbacks omitted
export const engine = createEngine((ctx) => ({ machine: new DrumMachine({ audioContext: ctx }) }), { context: hostContext });
```

The setup callback still receives `ctx`, and you still pass it to every node and processor.

### Starting the transport on the same click

A transport button can call `core.resume()` itself, because `resume()` and `autoStart` are both safe to run together:

```tsx fragment: application sketch; app-specific classes or callbacks omitted
async function togglePlay() {
  await core.resume(); // resolves immediately once running
  playing ? machine.pause() : machine.play();
}
```

The button's `onClick` runs before `autoStart`'s listener on `document`, and a transport started on a suspended context anchors itself to a frozen `currentTime`. Awaiting `core.resume()` first avoids that.

### If you genuinely must own one in a component

Own a context in a component only when a page needs several independent contexts, or a context that lives shorter than the app. The pitfall is teardown.

**Wrong — the cleanup closes the context it just created:**

```tsx fragment: intentional invalid example
import { useEffect } from "react";

const [machine, setMachine] = useState<DrumMachine | null>(null);
const ctxRef = useRef<AudioContext | null>(null);

useEffect(() => {
  return () => {
    machine?.dispose();
    void ctxRef.current?.close(); // runs on null -> instance, not just unmount
  };
}, [machine]);

function powerOn() {
  const ctx = new AudioContext();
  ctxRef.current = ctx;
  setMachine(new DrumMachine({ audioContext: ctx /* ... */ }));
}
```

When `machine` goes from `null` to an instance, React runs the previous render's cleanup first. `ctxRef.current` is already the live context, so the cleanup closes it at once. Nothing throws; the only sign is that `ctx.currentTime` stops advancing.

**Right — context and engine are one state value, torn down together:**

```tsx fragment: intentional invalid example
import { useEffect } from "react";

const [rig, setRig] = useState<{ ctx: AudioContext; machine: DrumMachine } | null>(null);

useEffect(() => {
  if (!rig) return; // nothing to clean up before power-on
  return () => {
    rig.machine.dispose();
    void rig.ctx.close();
  };
}, [rig]);

function powerOn() {
  const ctx = new AudioContext();
  void ctx.resume();
  setRig({ ctx, machine: new DrumMachine({ audioContext: ctx /* ... */ }) });
}
```

Keep the context in state beside the thing that uses it, so one cleanup closes both and only after power-on. Use this only when `createEngine`'s `context` option cannot express what you need.

## Reference

### Hooks and context

<!-- api: react useValue createEngineContext -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/react. Edit the JSDoc in packages/react/src, not this block. -->

Subscribes a component to a reactive source and returns its current value, re-rendering when it changes. The source is a `Readable<T>` (a `Param`, `SchedulableParam` or `Cell`), a `ComputedAccessor<T>` (a `computed` or a processor's `this.computed(...)`), or any function that reads signals, such as a tracked getter on a headless class like a `StepSequencer` step. The result is a read-only snapshot. To write, set the source directly (`param.value = x`, `cell.update(...)`); a computed has no setter. A `Readable` is subscribed through its own `subscribe` with `useSyncExternalStore`, so a function source must keep a stable identity (`useCallback`, or one per child component). An inline arrow resubscribes on every render, and one that returns a new array or object on each call re-renders in a loop. Read one primitive per call. Same as the `Readable<T>` overload, for a `ComputedAccessor<T>` or a function that reads signals.

```typescript fragment: generated from the declarations
function useValue<T>(source: Readable<T>): T;
function useValue<T>(source: ComputedAccessor<T>): T;
```

Creates a typed `EngineProvider` and `useEngine` hook for an engine built by `createEngine`; `T` is any `{ core: AudioEngine }`. Works with React 18 and 19. `EngineProvider` renders its children at once, which is safe because `createEngine` builds every processor at construction. Read `engine.core.state` with `useValue` to show whether audio is running. Its `autoStart` prop (default `true`) calls `engine.core.autoStart(document)`, so the first click, key press or touch resumes the context, and it re-arms when the context suspends again. `useEngine` throws `useEngine must be used within an EngineProvider` outside the provider.

```typescript fragment: generated from the declarations
function createEngineContext<
  T extends {
    core: AudioEngine;
  },
>(
  engine: T,
): {
  EngineProvider: ({ autoStart, children }: { autoStart?: boolean; children: ReactNode }) => react_jsx_runtime0.JSX.Element;
  useEngine: () => T;
};
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/react`

```text
values: createEngineContext, useValue
```

## Common errors

| Message                                           | Cause                                                                            | Fix                                               |
| ------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------- |
| `useEngine must be used within an EngineProvider` | `useEngine()` was called outside the provider returned by `createEngineContext`. | Render the component under that `EngineProvider`. |
