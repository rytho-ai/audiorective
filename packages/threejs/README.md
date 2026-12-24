# @audiorective/threejs

three.js bindings for audiorective: share the engine's `AudioContext` with three.js and let scene objects drive spatial audio. Use it for positional 3D audio in a three.js scene.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install @audiorective/threejs@next @audiorective/core@next three
```

Needs three 0.150 or newer.

## Example

```ts
import * as THREE from "three";
import { createEngine, Sampler, Spatial } from "@audiorective/core";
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
camera.add(new ListenerAnchor(engine)); // the ears

const anchor = new PannerAnchor(engine.spatial.panner); // the sound source
anchor.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
scene.add(anchor);
```

## What's inside

- `attach(engine, renderer)`: shares the `AudioContext` with three.js and starts audio on the first gesture in the canvas.
- `PannerAnchor`: an `Object3D` that keeps a `PannerNode` at its world position and orientation.
- `ListenerAnchor`: the listener's ears, placed on a camera or an avatar's head.

## Docs

- [three.js guide](https://audiorective.rytho.ai/docs/threejs/)

Part of [audiorective](https://github.com/rytho-ai/audiorective).
