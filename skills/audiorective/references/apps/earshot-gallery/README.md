# Earshot Gallery

<!-- Generated from apps/earshot-gallery/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages          | Role in Earshot Gallery                                         |
| ----------------- | --------------------------------------------------------------- |
| `core`, `threejs` | Attach sounds to objects and move the listener with the camera. |
| `react`           | Show and edit the mix from the gallery console.                 |
| `recorder`        | Capture a performance at the gallery tape recorder.             |
| `mcp`             | Expose gallery actions and audio measurements to an agent.      |

## How it works

**Exhibit sound → spatial position → camera listener**

[getEngine](./src/engine/engine.ts) keeps the sound graph alive across view changes. [bindScene](./src/engine/scene.ts) uses Audiorective’s `PannerAnchor` and `ListenerAnchor` to follow objects and the camera. The app restores exhibit placement when it rebuilds the scene.

## Patterns to Explore

### Move a sound with its object

Use `ListenerAnchor` for the camera and a `PannerAnchor` for each sounding object. The gallery decides which object the visitor carries. Moving the radio updates the existing source’s position while the music continues.

[Spatial audio in Three.js](../../threejs.md) · [`bindScene()`](./src/engine/scene.ts)

### Dive underwater without losing the beat

Entering the pool crossfades the music into a low-pass filter and a short echo. The synchronized sources keep playing, and the splash stays outside the underwater effect.

[Audio routing](../../core-processors.md#wiring-processors) · [`PoolAcoustics`](./src/engine/processors.ts)

### Keep the mix alive across views

The gallery keeps its engine outside the React view. A new scene can reconnect to the existing mix when the player returns, without creating a second set of instruments.

[React bindings](../../react.md) · [`getEngine()`](./src/engine/engine.ts)
