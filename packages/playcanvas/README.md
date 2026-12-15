# @audiorective/playcanvas

PlayCanvas bindings for audiorective: share the engine's `AudioContext` with a PlayCanvas app and make an entity's position drive a spatial audio source. Reach for it for positional 3D audio in a PlayCanvas scene.

## Install

```sh
npm install @audiorective/playcanvas @audiorective/core playcanvas
```

## Example

```ts
import * as pc from "playcanvas";
import { createEngine, Sampler, Spatial } from "@audiorective/core";
import { attach, bindPanner } from "@audiorective/playcanvas";

const engine = createEngine((ctx) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  const spatial = new Spatial(ctx, { distanceModel: "inverse" });
  synth.output.connect(spatial.input);
  spatial.output.connect(ctx.destination);
  return { synth, spatial };
});

const app = new pc.Application(canvas, {});
attach(engine, app); // share the AudioContext and arm autoStart

const speaker = new pc.Entity("speaker");
speaker.setPosition(-3.5, 1.0, -4.0);
app.root.addChild(speaker);
bindPanner(app, speaker, engine.spatial.panner); // the entity's transform drives the panner
```

## What's inside

- `attach(engine, app)`: shares the engine's `AudioContext` with the app and starts audio on the first gesture.
- `bindPanner(app, entity, panner)`: syncs an entity's world transform to a `PannerNode`, glided per frame.
- The listener follows an entity with an `audiolistener` component, so there is nothing else to wire.

## Docs

- [PlayCanvas guide](https://audiorective-showroom.vercel.app/docs/playcanvas/)

Part of [audiorective](https://github.com/audiorective/audiorective).
