---
title: Designing Audio Apps
---

This page shows how to design a whole audio application with audiorective: several sources, several UIs and spatial audio. It builds on the audio/UI rule in [`architecture.md`](./architecture.md).

## Principles

### 1. Own state on the engine

The engine owns **all audio state** and **any view state shared across renderers**, as `Cell` or `Param`. UIs observe and mutate it and never hold the source of truth.

- React reads with `useValue`, writes with `.value` / `.update`.
- Imperative views (three.js, PlayCanvas, Canvas2D) read with alien-signals `effect`, write with the same setters.
- A React component wrapping an imperative view is a DOM host that constructs and disposes the scene. It takes no props and keeps no ref mirrors.

See the UI/UI section of [`architecture.md`](./architecture.md) for the wrong and right patterns.

### 2. Build the headless audio core first

Build and unit-test the whole audio graph (channels, buses, routing, scheduling, metering) with **no DOM and no renderer**. It should run in a browser-mode unit test. Then add renderers and UI as thin observers.

### 3. Map features to primitives; pick the source per role

Write a table of feature to primitive before coding, then match each source to its role:

- `FilePlayer`: long or streamed parts (music, backing tracks, podcasts).
- `BufferPlayer`: beat-locked loops and stems that need a sample-accurate `start()` and a schedulable rate.
- `Sampler`: one-shots and keyboards of one sound (SFX, hits, pads).
- An `AudioProcessor` synth: generated parts.

Put them behind a **source-agnostic channel strip**: a `Channel` that accepts anything exposing `{ output }`, so EQ, fader, meter, spatial and routing work the same for every source. This `Channel` is a small `AudioProcessor` you write on top of `defineGraph`:

```typescript
class Channel extends AudioProcessor<{ volume: SchedulableParam }> {
  private readonly _fader: GainNode;

  constructor(ctx: AudioContext, source: { output: AudioNode }, eq: BiquadFilterNode) {
    const fader = new GainNode(ctx);
    super(ctx, ({ param }) => ({ params: { volume: param({ default: 1, bind: fader.gain }) } }));
    this._fader = fader;
    this.defineGraph(() => [
      [source.output, eq],
      [eq, fader],
    ]);
  }

  get output() {
    return this._fader;
  }
}
```

Any `{ output }` fits the `source` position. `FilePlayer` runs on the media clock, so it does not sample-lock to context-clocked sources. Use `BufferPlayer` when several sources must stay phase-locked. See [`choosing-playback.md`](./choosing-playback.md).

### 4. Integrate renderers via the binding packages

Use one `AudioContext` for everything. `attach(engine, app)` shares it and arms autostart. `bindPanner` (PlayCanvas) and `PannerAnchor` (three.js) drive a `Spatial`'s panner from a scene transform. `ListenerAnchor` (three.js) puts the listener on an object such as an avatar's head. Keep **control-only views audio-free**: a widget that only edits parameters (an EQ curve, a pan pad) creates no audio nodes and no listener (`THREE.AudioListener` or `ListenerAnchor` would take over the shared context's listener). It only reads and writes engine cells.

### 5. Route spatial sends by distance (pre-panner)

In a spatial app, split each signal by how it relates to listener distance, in the graph topology:

- **Dry** sound goes through the panner and attenuates with distance.
- **Space-modeling sends** (reverb, room delay) are fed **pre-panner**, so their level does not depend on distance.
- The wet/dry ratio then acts as the distance cue: near is mostly dry, far is wetter.

A reverb fed post-panner tracks the dry signal and never opens up as you move. Feed space sends before distance attenuation.

### 6. Compose by layer, import by subpath

Import only the capability modules the app needs. A drum machine with its own buffers uses `clock`, `sequencer` and `pads`. A project-file tool in Node uses `daw/project` and `daw/dawproject`. Wire widgets to the module that owns the value, and keep the wiring between `widgets` and `daw` in the app. See [Architecture](./architecture.md#layers-and-dependency-direction).

### 7. Teach the first move in a playable demo

Give first-time players one action they can try immediately and tell them what they will hear. In Earshot Gallery, Jump Remix opens with “Click or tap the yellow record to add vocals.” The rim lights up when the vocals join the mix.

A single gesture can use a short hint beside the control. For several controls, show a dismissible **How to play** guide on first entry. Pair each action with the key or gesture available on the current device. Include how to stop or reset. Keep the guide easy to reopen without changing the mix.

For actions with several steps, use the engine state to show what to do next. When the recorder is ready, light the keys. As the player adds notes, mark them on the loop and move the playhead with the audio clock. Players can see when the notes will return.

## Common pitfalls

- **Headless audio tests need a path to `ctx.destination`.** An `AudioParam` ramp does not advance `.value` unless its node subgraph reaches the destination. Connect to `ctx.destination` in the test.
- **Loudness-match parallel monitor paths.** When a toggle swaps buses (room and headphone, for example), trim each so switching does not jump in level.
- **Don't duplicate state to "simplify the UI."** Put the state on the engine instead of a ref mirror or a callback across the UI and scene boundary.

## Checklist

- [ ] All audio + cross-renderer view state lives on the engine (`Cell`/`Param`); UIs only observe/mutate.
- [ ] The audio core runs and is unit-tested with no DOM/renderer.
- [ ] Every feature maps to a primitive; each source fits its role behind a source-agnostic channel.
- [ ] One `AudioContext`; renderers integrated via `attach` / `bindPanner` / `PannerAnchor`; control-only views are audio-free.
- [ ] Spatial sends (reverb) are pre-panner; only the dry path attenuates with distance.
- [ ] Imports use the narrowest subpath (`sequencer`, `daw/project`); no layer-3 package imports another.
- [ ] In a fresh session, follow only the on-screen instructions to produce the first audible change. Reopen help, check that the mix is intact, then try the advertised reset or stop action.

## Worked example: Livehouse PA Simulator

`apps/web/src/demos/livehouse` is a PA mixing demo with three renderers (a PlayCanvas world, a React HUD and three.js control widgets) over one engine. Drone positions, selection and HUD state are engine `Cell`s (P1). The engine was built and tested headless first (P2). Stems use `FilePlayer` and FX pads use `Sampler`, behind one `Channel` (P3). `attach` and `bindPanner` wire PlayCanvas, and the three.js widgets are control-only (P4). Reverb is a per-channel pre-panner send into a shared convolver (P5).

## See also

`core.md` (primitives) · `architecture.md` (audio/UI + UI/UI separation) · `react.md` · `playcanvas.md` · `threejs.md`.
