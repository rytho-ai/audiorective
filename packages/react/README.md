# @audiorective/react

React hooks and a context factory for audiorective. The audio processor stays the source of truth, and React only reads it. A slider writes straight to a param, then re-renders from it. Use it when a React UI controls an engine.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install @audiorective/react@next @audiorective/core@next react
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

- [React guide](https://audiorective.rytho.ai/docs/react/)
- [Client-only boundary](https://audiorective.rytho.ai/docs/client-boundary/) for server-rendered frameworks

Part of [audiorective](https://github.com/rytho-ai/audiorective).
