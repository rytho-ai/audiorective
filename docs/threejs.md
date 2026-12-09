---
title: Three.js
---

Three.js bindings for `@audiorective/core`. The integration layer between an audiorective engine and a three.js scene. Audio always lives in core; this package provides the scene-side glue — wiring the engine's `AudioContext` into three.js, syncing scene transforms onto audio nodes, and any other binding that needs the renderer or `Object3D` graph. Today it ships `attach` (engine ↔ renderer setup), `PannerAnchor` (a sound source follows an object) and `ListenerAnchor` (the listener follows an object).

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

## Package Structure

```
threejs/src/
├── attach.ts           # one-call engine ↔ renderer setup
├── PannerAnchor.ts     # Object3D that syncs world transform → PannerNode
├── ListenerAnchor.ts   # Object3D that syncs world transform → AudioContext.listener
├── pose.ts             # shared write rule: change-only, smoothed, snap
└── index.ts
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

One-call setup that does two things in the right order:

1. `THREE.AudioContext.setContext(engine.core.context)` — must run **before** any `THREE.AudioListener` is constructed, so that three.js uses your engine's context instead of its own.
2. `engine.core.autoStart(renderer.domElement)` — arms the engine to start on the first pointer/key gesture inside the canvas.

Accepts either a bare `AudioEngine` or the `{ core: AudioEngine }` wrapper returned by `createEngine`.

Returns a detach function that unhooks the auto-start listener.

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

Extends `THREE.Object3D`. Takes an externally-owned `PannerNode` (typically from a `Spatial` in `@audiorective/core`) and keeps its `positionX/Y/Z` and `orientationX/Y/Z` AudioParams at the object's world position and forward vector.

### Constructor

```typescript fragment: signature listing, not runnable code
interface AnchorOptions {
  /** Time constant in seconds for gliding to each new pose; 0 writes instantly. Defaults to 0.02 (PannerAnchor) and 0.01 (ListenerAnchor). */
  smoothing?: number;
}

class PannerAnchor extends THREE.Object3D {
  readonly panner: PannerNode;
  smoothing: number; // seconds, may be changed at any time; a negative or non-finite value throws RangeError
  constructor(panner: PannerNode, options?: AnchorOptions);
  snap(): void; // the next sync jumps to the current pose instead of gliding
}
```

The anchor does **not** own the panner's lifetime — it never disconnects or disposes it. Construct the `Spatial` in your engine, pass `spatial.panner` in here, and let the engine own teardown. Removing the anchor (or an ancestor) from the scene stops position sync; the audio keeps playing at the last-written position.

### How it writes

`PannerAnchor` overrides `updateMatrixWorld(force?)`, which `renderer.render` calls, so it syncs with no per-frame code of yours. Each sync follows one rule (`ListenerAnchor` uses the same):

- **Only a change is written.** A sync whose world pose equals the last one written writes nothing, so a second render pass in the same frame (a CSS2D label pass, a minimap, a post-processing pass) adds no writes.
- **A change glides.** The new values go to the AudioParams with `setTargetAtTime(value, now, smoothing)`. An instant write per frame steps the panner once per frame, which you hear as clicks or zipper noise on a moving source (a 1 kHz tone through a flying source clicked at the frame rate). With the default 0.02 s the AudioParam is within 5 % of the new pose after 60 ms.
- **Some writes jump.** The first write, the write after `snap()`, every write with `smoothing: 0`, every write while the context is not running (nothing renders then), and the write after the anchor has not synced for 0.25 s of context time (it was out of the scene or not rendered) jump to the pose instead of gliding from a stale one.

### What the panning model adds

Smoothing removes the library's part of the noise. What is left depends on the `PannerNode`'s panning model, and `Spatial` uses `"HRTF"`. Measured in Chrome with a 1 kHz tone (peak second difference against the same source held still; a head step's heard half-way time):

|                | moving source, 0.02 s                                     | 90° head step, smoothing 0 / 0.02 |
| -------------- | --------------------------------------------------------- | --------------------------------- |
| `"HRTF"`       | about 7× (the same from a perfectly smooth offline curve) | 23 ms / — / 62 ms                 |
| `"equalpower"` | 1.0× (clean)                                              | 0.7 ms / — / 9 ms                 |

So with HRTF a moving source or a turning head stays slightly grainy whatever you write, and the browser itself takes about 23 ms to follow a head turn; listener smoothing only adds to that, which is why `ListenerAnchor` defaults to 0.01. With `"equalpower"` (no front/back cue, see below) movement is clean and follows the smoothing closely. At a low frame rate (about 10 fps) keep at least 0.02 for both. Raise or lower `smoothing` per anchor at any time.

Call `snap()` before or after moving the object for an intended jump — a teleport, a respawn, a cut to another room — so the sound arrives at once instead of gliding across the room. Walking afterwards glides again.

> three.js convention: `getWorldDirection()` returns the local `+Z` axis in world space. A default `Object3D` orients the panner to `(0, 0, 1)`.

---

## `ListenerAnchor`

Extends `THREE.Object3D`. Drives the engine's `AudioContext.listener` from its world pose: position, forward (`-Z`, the way a three.js camera looks) and up (`+Y`). Add it to the object whose ears you hear through — an avatar's head — so the listener follows that object and not whichever camera renders. It writes by the same rule as `PannerAnchor` (change-only, gliding over `smoothing`, default 0.01 s, `snap()` for a jump).

```typescript fragment: signature listing, not runnable code
class ListenerAnchor extends THREE.Object3D {
  readonly listener: AudioListener; // engine.core.context.listener
  smoothing: number;
  constructor(engine: AudioEngine | { core: AudioEngine }, options?: AnchorOptions);
  snap(): void;
}
```

Use one per context, **instead of** `THREE.AudioListener`: three's listener also writes `AudioContext.listener` (it ramps over each frame), so two of them fight. A browser without listener AudioParams (older Firefox) gets the deprecated `setPosition` / `setOrientation`, written instantly.

---

## Usage

The engine owns the audio graph (including `Spatial` → `ctx.destination`). The three.js layer is purely cosmetic: it binds each `Spatial.panner` to a scene object so moving the object pans the audio, and a `ListenerAnchor` puts the ears on an object.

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

Put the `ListenerAnchor` on the head. Switching the rendering camera (first-person to top-down) then changes nothing that is heard, because the listener never belonged to a camera.

```typescript fragment: head, fpCamera, topCamera, renderer, scene come from the app
head.add(new ListenerAnchor(engine));
let active: THREE.Camera = fpCamera;
renderer.setAnimationLoop(() => renderer.render(scene, active));
// toggling `active` to topCamera moves the view, not the ears
```

### Moving a source to another parent

Use three's `Object3D.attach(child)`, which keeps the child's world pose, to carry a sounding object from one parent to another (a radio from a turntable to a table). The anchor stays a child of the object, so nothing about the audio changes: no gap, no restart, no jump, and afterwards only the new parent moves it. `add()` instead keeps the _local_ transform, so the object (and its sound) jumps to the same offset under the new parent.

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

Because the `Spatial` lives in core and already connects to `ctx.destination`, the engine produces sound with or without any scene mounted. Skip `PannerAnchor` and the panner stays at origin — mono-ish unity pan, fully audible.

`Spatial` uses the HRTF panning model, so direction is heard through level and spectrum: a source behind sounds about 3 dB quieter than the same source ahead, and 135° to one side reads about like 45°. For a plain left/right balance with no front/back cue, set `spatial.panner.panningModel = "equalpower"`.

---

## Sync directions

**Visual → Audio** — `PannerAnchor.updateMatrixWorld` (world pos + forward → `PannerNode` AudioParams) and `ListenerAnchor.updateMatrixWorld` (world pos + forward + up → `AudioContext.listener`).

**Audio → Visual** — read `ComputedAccessor<T>` / `Param<T>` values from your render loop or React component to drive visuals (e.g. analyser amplitude → emissive intensity).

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

No `useFrame` needed for position sync — `updateMatrixWorld` runs as part of `renderer.render`. Cleanup is a no-op since the anchor doesn't own the panner. A `ListenerAnchor` works the same way, as a `<primitive>` inside the head's group.

## Common errors

| Message                                                                 | Cause                                                                                                              | Fix                                                                                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `Anchor smoothing must be a finite number of seconds, 0 or more; got …` | `options.smoothing` or `anchor.smoothing` on a `PannerAnchor` or `ListenerAnchor` was negative, `NaN` or infinite. | Pass seconds, 0 or more (0 writes instantly; the defaults are 0.02 for a `PannerAnchor` and 0.01 for a `ListenerAnchor`). |
