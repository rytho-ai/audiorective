# Sound Clay

<!-- Generated from apps/sound-clay/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Sound Clay                                |
| --------- | ------------------------------------------------- |
| `core`    | Play the tones that make up each strike.          |
| `effects` | Control the combined output of the ringing tones. |
| `threejs` | Connect the sculpting view to the audio engine.   |

## How it works

**Shape → measured profile → resonant strike**

In [measure and tap](./src/main.js), the app turns geometry into a sound profile. `playSlot` recalls that profile for a fired piece. Follow the partials into [tone](./src/stage.js) to see how their levels and lifetimes become voices on the [Audiorective engine](./src/audio.js).

## Patterns to Explore

### Turn a mesh into an instrument

The app estimates volume from the mesh triangles and measures the proportions of the bounding box. A larger body lowers the fundamental pitch, while a taller shape changes how the overtones line up.

[Three.js integration](../../threejs.md) · [`measure()`](./src/main.js)

### Make the rim sound different from the center

A single strike schedules several oscillators on the engine context. The app weights higher partials more heavily near the rim. Follow [tone](./src/stage.js) for the envelope and `tap` for the mapping from touch to timbre.

[Voice control](../../core-playback.md#voices) · [`tap()`](./src/main.js)

### Preserve a sound alongside its shape

Each fired piece keeps a mesh and a sound profile in the same shelf slot. Playing that slot recalls the saved profile even after the clay on the wheel has changed.

[Application state](../../designing-audio-apps.md) · [`playSlot()`](./src/main.js)
