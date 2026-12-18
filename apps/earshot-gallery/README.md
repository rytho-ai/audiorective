# Earshot Gallery

Walk through a night gallery where every exhibit has a sound. Choose **Explore Gallery** and move with **WASD**. Try carrying the radio to another table, then turn around and listen for its new position.

[Open Earshot Gallery](https://audiorective-showroom.vercel.app/showroom/apps/earshot-gallery/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Gallery exhibits and colored records on the floor](../web/public/showroom/thumbs/app-earshot-gallery.jpg)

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

[Spatial audio in Three.js](../../docs/threejs.md) · [`bindScene()`](./src/engine/scene.ts)

### Dive underwater without losing the beat

Entering the pool crossfades the music into a low-pass filter and a short echo. The synchronized sources keep playing, and the splash stays outside the underwater effect.

[Audio routing](../../docs/core-processors.md#wiring-processors) · [`PoolAcoustics`](./src/engine/processors.ts)

### Keep the mix alive across views

The gallery keeps its engine outside the React view. A new scene can reconnect to the existing mix when the player returns, without creating a second set of instruments.

[React bindings](../../docs/react.md) · [`getEngine()`](./src/engine/engine.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/earshot-gallery dev
```

[Open locally](http://127.0.0.1:5398/) · [Development and testing](./DEVELOPMENT.md)
