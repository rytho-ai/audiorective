---
title: Three.js
---

Three.js bindings for `@audiorective/core`. Audio always lives in core. This package wires the engine's `AudioContext` into three.js and syncs scene transforms onto audio nodes. It ships `attach` (engine and renderer setup), `PannerAnchor` (a sound source follows an object) and `ListenerAnchor` (the listener follows an object). See the [Reference](#reference).

## Dependencies

```json
{
  "dependencies": {
    "@audiorective/core": "workspace:*"
  },
  "peerDependencies": {
    "three": ">=0.150.0"
  }
}
```

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/threejs`

```text
values: ListenerAnchor, PannerAnchor, attach
types: AnchorOptions
```

---

## `attach(engine, renderer)`

`attach` shares the engine's context with three.js and starts the engine on the first gesture in the canvas. Call it before you construct any `THREE.AudioListener`.

```typescript
import * as THREE from "three";
import { createEngine } from "@audiorective/core";
import { attach } from "@audiorective/threejs";

const engine = createEngine((ctx) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  return { synth };
});

const renderer = new THREE.WebGLRenderer({ canvas });
const detach = attach(engine, renderer);
```

---

## `PannerAnchor`

`PannerAnchor` is an `Object3D` that keeps a `PannerNode` at the object's world position and forward vector. Pass it `spatial.panner` from core. The engine owns the panner, so the anchor never disposes it.

### How it writes

Each anchor syncs when `renderer.render` runs, so you write no per-frame code. It writes only when the pose changed, and a change glides over `smoothing` seconds so a moving source does not click. Some writes jump instead, such as the first write, the one after `snap()`, and any while the context is not running. The [Reference](#reference) lists the rule in full.

### What the panning model adds

`Spatial` uses the `"HRTF"` panning model. With it, a moving source or a turning head stays slightly grainy whatever you write, so `ListenerAnchor` defaults to a shorter smoothing (0.01) than `PannerAnchor` (0.02). With `"equalpower"` (no front/back cue) movement is clean. At a low frame rate, keep `smoothing` at 0.02 or more.

Call `snap()` for an intended jump, such as a teleport or a cut to another room, so the sound arrives at once. Walking afterwards glides again.

> three.js convention: `getWorldDirection()` returns the local `+Z` axis in world space. A default `Object3D` orients the panner to `(0, 0, 1)`.

---

## `ListenerAnchor`

`ListenerAnchor` puts the listener's ears on an object, such as an avatar's head. Use one per context, instead of `THREE.AudioListener`.

---

## Usage

The engine owns the audio graph. The three.js layer binds each `Spatial.panner` to a scene object, so moving the object pans the audio, and a `ListenerAnchor` puts the ears on an object.

### Basic spatial synth

```typescript
import * as THREE from "three";
import { createEngine, Spatial } from "@audiorective/core";
import { attach, ListenerAnchor, PannerAnchor } from "@audiorective/threejs";

const engine = createEngine((ctx) => {
  const synth = new Sampler(ctx, { sound: "C4" });
  const spatial = new Spatial(ctx, { distanceModel: "inverse" });
  synth.output.connect(spatial.input);
  spatial.output.connect(ctx.destination);
  return { synth, spatial };
});

const renderer = new THREE.WebGLRenderer({ canvas });
attach(engine, renderer);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();
scene.add(camera);

// The ears: here on the camera; on an avatar, add it to the head instead.
camera.add(new ListenerAnchor(engine));

const anchor = new PannerAnchor(engine.spatial.panner);
const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
anchor.add(mesh);
scene.add(anchor);

// render loop: renderer.render(scene, camera) calls updateMatrixWorld on both anchors.
```

### The listener on an avatar, with a second camera

Put the `ListenerAnchor` on the head. Switching the rendering camera then changes nothing that is heard.

```typescript fragment: head, fpCamera, topCamera, renderer, scene come from the app
head.add(new ListenerAnchor(engine));
let active: THREE.Camera = fpCamera;
renderer.setAnimationLoop(() => renderer.render(scene, active));
// toggling `active` to topCamera moves the view, not the ears
```

### Moving a source to another parent

Use three's `Object3D.attach(child)`, which keeps the child's world pose, to carry a sounding object to another parent. The anchor stays a child of the object, so the sound does not restart or jump. `add()` keeps the local transform instead, so the object and its sound jump to the same offset under the new parent.

```typescript fragment: radio, turntable, table come from the app
table.attach(radio); // world pose kept; the turntable no longer turns it
// back: turntable.attach(radio);
```

### Teleport

```typescript fragment: visitor carries the ListenerAnchor `ears`
visitor.position.set(-2, 0, 0.5);
visitor.lookAt(fountain.position);
ears.snap(); // the AudioParams jump at once (an HRTF panner still takes ~40 ms to settle); walking glides again afterwards

````

### Audio without three.js

The `Spatial` lives in core, so the engine makes sound with or without a scene. Without a `PannerAnchor` the panner stays at the origin and is fully audible. For a plain left/right balance with no front/back cue, set `spatial.panner.panningModel = "equalpower"`.

---

## Sync directions

Visual to audio: the anchors push the object's world pose into the `PannerNode` or `AudioContext.listener`.

Audio to visual: read `ComputedAccessor<T>` or `Param<T>` values from your render loop or React component to drive visuals, such as analyser amplitude to emissive intensity.

---

## React Three Fiber

`PannerAnchor` is a plain `Object3D`, so it works as a primitive:

```tsx fragment: requires React Three Fiber JSX registration
function SpatialSynth({ spatial }: { spatial: Spatial }) {
  const ref = useRef<PannerAnchor>(null);
  if (!ref.current) ref.current = new PannerAnchor(spatial.panner);
  return <primitive object={ref.current} />;
}
````

You need no `useFrame` for position sync. A `ListenerAnchor` works the same way, as a `<primitive>` inside the head's group.

## Reference

### `attach`

<!-- api: threejs attach -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/threejs. Edit the JSDoc in packages/threejs/src, not this block. -->

One-call setup: shares the engine's context with three.js (`THREE.AudioContext.setContext`, before any `THREE.AudioListener` exists) and arms `engine.core.autoStart(renderer.domElement)`, so the first pointer or key gesture inside the canvas starts the engine. Call it before you construct any `THREE.AudioListener`. `engine` is a bare `AudioEngine` or the `{ core: AudioEngine }` wrapper that `createEngine` returns. Returns a detach function that unhooks the auto-start listener.

```typescript fragment: generated from the declarations
function attach(engine: EngineOrWrapper, renderer: THREE.WebGLRenderer): () => void;
```

<!-- /api -->

### `PannerAnchor`

<!-- api: threejs PannerAnchor AnchorOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/threejs. Edit the JSDoc in packages/threejs/src, not this block. -->

An Object3D that keeps an externally-owned `PannerNode` (typically `Spatial.panner`) at its world position and forward (+Z). It syncs during `renderer.render` and writes only when its world pose changed, so extra render passes in a frame add no writes; each change glides over `smoothing` seconds so movement does not click. Does not own the panner: construct the `Spatial` in your engine, pass `spatial.panner`, and let the engine own teardown. Removed from the scene, it stops syncing and the sound stays at the last pose. A write jumps to the pose, without gliding, for the first write, the write after `snap()`, every write with `smoothing` 0, every write while the context is not running, and the write after 0.25 s of context time without a sync (the anchor was out of the scene or not rendered). It needs no per-frame code, because `renderer.render` calls its `updateMatrixWorld`. The default `smoothing` is 0.02. To move a sounding object to another parent and keep its world pose, use three's `Object3D.attach(child)`; the anchor stays a child of the object, so the sound does not restart or jump.

```typescript fragment: generated from the declarations
class PannerAnchor extends THREE.Object3D {
  readonly panner: PannerNode;
  constructor(panner: PannerNode, options?: AnchorOptions);
  get smoothing(): number;
  set smoothing(value: number);
  snap(): void;
  updateMatrixWorld(force?: boolean): void;
}
```

| Member                | What it does                                                                                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `panner`              | —                                                                                                                                                                                                              |
| `smoothing`           | Time constant in seconds; may be changed at any time. A negative or non-finite value throws a `RangeError`.                                                                                                    |
| `snap()`              | Makes the next sync jump to the current pose instead of gliding (for a teleport, a respawn or a cut to another room). Walking afterwards glides again.                                                         |
| `updateMatrixWorld()` | Updates the global transform of the object. And will update the object descendants if {@link matrixWorldNeedsUpdate.matrixWorldNeedsUpdate} is set to true or if the {@link force} parameter is set to `true`. |

```typescript fragment: generated from the declarations
interface AnchorOptions {
  smoothing?: number;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoothing` | Time constant in seconds for gliding to each new pose, so movement does not click (settled within three of it). Defaults to 0.02 for a `PannerAnchor` and 0.01 for a `ListenerAnchor`. 0 writes poses instantly, which steps once per frame; use `snap()` for a single intended jump instead. A negative or non-finite value throws a `RangeError`. With the default `"HRTF"` panning model of `Spatial`, a moving source or a turning head stays slightly grainy whatever you write; with `"equalpower"` (no front/back cue) movement is clean. At a low frame rate, keep at least 0.02. |

<!-- /api -->

### `ListenerAnchor`

<!-- api: threejs ListenerAnchor -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/threejs. Edit the JSDoc in packages/threejs/src, not this block. -->

An Object3D that drives the engine's audio listener from its world pose: position, forward (-Z, like a three.js camera) and up (+Y). Add it to the object whose ears you hear through (an avatar's head), not necessarily the camera. Syncs during `renderer.render`, only when its pose changed, gliding over `smoothing` seconds (default 0.01) by the same rule as `PannerAnchor`, with `snap()` for a jump. Because it follows the object and not the rendering camera, switching cameras changes nothing that is heard. Use one per context instead of `THREE.AudioListener`: three's listener also writes `AudioContext.listener`, so two of them fight. A browser without listener AudioParams (older Firefox) gets the deprecated `setPosition` and `setOrientation`, written instantly.

```typescript fragment: generated from the declarations
class ListenerAnchor extends THREE.Object3D {
  readonly listener: AudioListener;
  constructor(engine: EngineOrWrapper, options?: AnchorOptions);
  get smoothing(): number;
  set smoothing(value: number);
  snap(): void;
  updateMatrixWorld(force?: boolean): void;
}
```

| Member                | What it does                                                                                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listener`            | —                                                                                                                                                                                                              |
| `smoothing`           | Time constant in seconds; may be changed at any time. A negative or non-finite value throws a `RangeError`.                                                                                                    |
| `snap()`              | Makes the next sync jump to the current pose instead of gliding (for a teleport).                                                                                                                              |
| `updateMatrixWorld()` | Updates the global transform of the object. And will update the object descendants if {@link matrixWorldNeedsUpdate.matrixWorldNeedsUpdate} is set to true or if the {@link force} parameter is set to `true`. |

<!-- /api -->

## Common errors

| Message                                                                 | Cause                                                                                                              | Fix                                                                                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `Anchor smoothing must be a finite number of seconds, 0 or more; got …` | `options.smoothing` or `anchor.smoothing` on a `PannerAnchor` or `ListenerAnchor` was negative, `NaN` or infinite. | Pass seconds, 0 or more (0 writes instantly; the defaults are 0.02 for a `PannerAnchor` and 0.01 for a `ListenerAnchor`). |
