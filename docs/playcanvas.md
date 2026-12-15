---
title: PlayCanvas
---

PlayCanvas bindings for `@audiorective/core`. Audio always lives in core. This package shares the engine's `AudioContext` with PlayCanvas's `SoundManager` and syncs entity transforms onto audio nodes. It ships `attach` (engine and app setup) and `bindPanner` (entity transform to `PannerNode`). See the [Reference](#reference).

It follows the same anchor model as `@audiorective/threejs`: audiorective owns the whole audio graph (source, effects, `Spatial` panner, destination), and the renderer only drives the panner's transform.

## Dependencies

```json
{
  "dependencies": {
    "@audiorective/core": "workspace:*"
  },
  "peerDependencies": {
    "playcanvas": ">=2.18.1"
  }
}
```

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/playcanvas`

```text
values: attach, bindPanner
types: BindPannerOptions, PannerBinding
```

---

## `attach(engine, app)`

`attach` shares the engine's `AudioContext` with PlayCanvas and starts the engine on the first gesture on the canvas.

```typescript
import * as pc from "playcanvas";
import { createEngine } from "@audiorective/core";
import { attach } from "@audiorective/playcanvas";

const engine = createEngine((ctx) => ({ sampler: new Sampler(ctx) }));

const app = new pc.Application(canvas, {});
const detach = attach(engine, app); // share AudioContext + arm autoStart
```

### AudioContext sharing — two valid orderings

Call `attach(engine, app)` before any sound plays. If PlayCanvas must come first, construct the engine with `{ context: app.soundManager.context }`, and `attach` verifies the contexts match.

### Listener sync is automatic

Add an `audiolistener` component to the camera. PlayCanvas then drives `AudioContext.listener` from the camera's transform, and the package ships no listener binding. Those writes are not smoothed; for the HRTF consequence see [What the panning model adds](threejs.md#what-the-panning-model-adds).

---

## `bindPanner(app, entity, panner, options?)`

`bindPanner` drives an externally-owned `PannerNode` from an entity's world transform on the app's `update` event. It is the counterpart to `@audiorective/threejs`'s `PannerAnchor`. Pass `engine.spatial.panner` and let the engine own teardown.

The returned binding is a disposer function. `binding.snap()` and `binding.smoothing` tune it.

### How it writes

The write rule is the one `PannerAnchor` uses ([How it writes](threejs.md#how-it-writes)). The call itself writes once, as a jump, so the panner is not silent at the origin until the first frame. Call `binding.snap()` for an intended jump, such as a teleport or a respawn.

---

## Usage

The engine owns the audio graph. The PlayCanvas layer binds `Spatial.panner` to a scene entity, so moving the entity pans the audio, and an `AudioListenerComponent` on the camera moves the listener.

### Basic spatial synth

```typescript
import * as pc from "playcanvas";
import { createEngine, Spatial } from "@audiorective/core";
import { attach, bindPanner } from "@audiorective/playcanvas";

const engine = createEngine((ctx) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  const spatial = new Spatial(ctx, { distanceModel: "inverse" });
  synth.output.connect(spatial.input);
  spatial.output.connect(ctx.destination);
  return { synth, spatial };
});

const app = new pc.Application(canvas, {});
attach(engine, app); // share AudioContext + arm autoStart

// Camera carries the listener — PlayCanvas syncs ctx.listener for free.
const camera = new pc.Entity("camera");
camera.addComponent("camera");
camera.addComponent("audiolistener");
app.root.addChild(camera);

// Emitter entity drives the panner.
const speaker = new pc.Entity("speaker");
speaker.setPosition(-3.5, 1.0, -4.0);
app.root.addChild(speaker);
bindPanner(app, speaker, engine.spatial.panner);

app.start();
```

Spatialization config (`distanceModel`, `refDistance`, `maxDistance`, `rolloffFactor`, cone angles) lives on the `Spatial` constructor in core, not on a PlayCanvas `SoundComponent`. Core spells it `rolloffFactor`, unlike PlayCanvas's `rollOffFactor`.

### Audio without PlayCanvas

The `Spatial` lives in core, so the engine makes sound with or without a scene. Without `bindPanner` the panner stays at the origin and is fully audible.

---

## Sync directions

Visual to audio: `bindPanner` pushes the entity's pose into the `PannerNode`, and the camera's `AudioListenerComponent` pushes the camera transform into `AudioContext.listener`.

Audio to visual: read `ComputedAccessor<T>` or `Param<T>` values from your `app.on('update', ...)` callback or React component to drive visuals, such as analyser amplitude to emissive intensity.

---

## Lifecycle

`AudioProcessor.dispose()` is the cleanup primitive. The bindings do not own the audio:

- `attach()`'s disposer only removes the gesture listeners. It does not tear down the engine or close the context.
- `bindPanner()`'s disposer only unhooks the per-frame sync. It never disconnects the panner.
- Tie `engine.core.dispose()` and `processor.dispose()` to your own scene cleanup.

---

## Why pre-panner

Wire source-character effects (EQ, compression, coloration) before the panner:

```
source → effects → spatial.panner → destination
```

Effects placed after the panner process the spatialized signal instead of the source.

## Reference

### `attach`

<!-- api: playcanvas attach -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/playcanvas. Edit the JSDoc in packages/playcanvas/src, not this block. -->

One-call setup: shares the engine's `AudioContext` with PlayCanvas's `SoundManager` and arms `engine.core.autoStart(app.graphicsDevice.canvas)` so the first gesture on the canvas starts the engine. `engine` is a bare `AudioEngine` or the `{ core: AudioEngine }` wrapper that `createEngine` returns. Returns a detach function that only unhooks the auto-start listener; it never tears down the engine or closes the context. Call it before any sound plays and the engine's context is installed into the `SoundManager`. Or construct the engine with `{ context: app.soundManager.context }` first, and `attach` verifies the two match. It throws when `app.soundManager` is missing or the contexts differ. It does not sync the listener. Add an `audiolistener` component to the camera, and PlayCanvas drives `AudioContext.listener` from the camera every frame. Those writes are PlayCanvas's and are not smoothed by this package.

```typescript fragment: generated from the declarations
function attach(engine: EngineOrWrapper, app: AppBase): () => void;
```

<!-- /api -->

### `bindPanner`

<!-- api: playcanvas bindPanner BindPannerOptions PannerBinding -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/playcanvas. Edit the JSDoc in packages/playcanvas/src, not this block. -->

Drives an externally-owned `PannerNode` from a PlayCanvas entity's world transform, on the app's `update` event. The PlayCanvas counterpart to `@audiorective/threejs`'s `PannerAnchor`. It writes only when the entity's world position or forward changed, and each change glides over `smoothing` seconds (`setTargetAtTime`) so a moving entity does not click. The first write, a write after `snap()`, writes with `smoothing` 0, writes while the context is not running, and the first write after 0.25 s of context time without an update jump instead. The call itself writes once, as a jump, so the panner isn't silent-at-origin until the first frame. On a running context, `panner.positionX.value` right after a move reads the gliding value, not the target; pass `{ smoothing: 0 }` where code reads it back at once. There is no listener binding: add an `audiolistener` component to the camera. It does **not** own the panner's lifetime — it never disconnects or disposes it. The `Spatial` (or whoever created the panner) owns teardown; this only stops syncing when the returned disposer runs. Convention note: three.js's `getWorldDirection()` returns `+Z`, whereas PlayCanvas's `entity.forward` is `-Z`. Both mean "the way the object faces", so the panner orientation is consistent across renderers.

```typescript fragment: generated from the declarations
function bindPanner(app: AppBase, entity: Entity, panner: PannerNode, options?: BindPannerOptions): PannerBinding;
```

Options for {@link bindPanner}.

```typescript fragment: generated from the declarations
interface BindPannerOptions {
  smoothing?: number;
}
```

| Member      | What it does                                                                                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoothing` | Time constant in seconds for gliding to each new pose, so movement does not click (settled within three of it). Defaults to 0.02. 0 writes poses instantly, which steps once per frame; use `snap()` for a single intended jump instead. |

What `bindPanner` returns: a function that stops the sync (a plain disposer, so `const off = bindPanner(...); off()` works), with members to jump and to tune the glide.

```typescript fragment: generated from the declarations
interface PannerBinding {
  (): void;
  snap(): void;
  smoothing: number;
}
```

| Member      | What it does                                                                                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `snap()`    | Makes the next sync jump to the entity's current pose instead of gliding (for a teleport or a respawn).                                                         |
| `smoothing` | Time constant in seconds for gliding to each new pose; may be changed at any time. Setting a value that is not a finite number 0 or more throws a `RangeError`. |

<!-- /api -->

## Common errors

| Message                                                                                        | Cause                                                                       | Fix                                                                                                                                        |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `attach: app.soundManager is unavailable. …`                                                   | The PlayCanvas app was constructed without a `SoundManager`.                | Construct the app with a sound manager before calling `attach`.                                                                            |
| `attach: AudioContext mismatch between PlayCanvas SoundManager and the audiorective engine. …` | The engine and PlayCanvas use different `AudioContext`s.                    | Call `attach(engine, app)` before any sound plays, or create the engine with `createEngine(setup, { context: app.soundManager.context })`. |
| `bindPanner smoothing must be a finite number of seconds, 0 or more; got …`                    | `options.smoothing` or `binding.smoothing` was negative, `NaN` or infinite. | Pass seconds, 0 or more (0 writes instantly; the default is 0.02).                                                                         |
