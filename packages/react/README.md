# @audiorective/react

React hooks and a context factory for audiorective. The audio processor stays the source of truth and React observes it, so a slider writes straight to a param and re-renders from it. Reach for it when a React UI controls an engine.

## Install

```sh
npm install @audiorective/react @audiorective/core react
```

Requires React 18 or 19.

## Example

```tsx
import { createEngine, Sampler } from "@audiorective/core";
import { createEngineContext, useValue } from "@audiorective/react";

export const engine = createEngine((ctx) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  synth.output.connect(ctx.destination);
  return { synth };
});
export const { EngineProvider, useEngine } = createEngineContext(engine);

function Volume() {
  const { synth } = useEngine();
  const volume = useValue(synth.params.volume);
  return <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => (synth.params.volume.value = +e.target.value)} />;
}
// <EngineProvider><Volume /></EngineProvider>
```

## What's inside

- `useValue`: subscribe to a param, cell or computed and re-render when it changes.
- `createEngineContext`: a typed `EngineProvider` and `useEngine` pair for an engine; audio starts on the first user gesture.

## Docs

- [React guide](https://audiorective-showroom.vercel.app/docs/react/)
- [Client-only boundary](https://audiorective-showroom.vercel.app/docs/client-boundary/) for server-rendered frameworks

Part of [audiorective](https://github.com/audiorective/audiorective).
