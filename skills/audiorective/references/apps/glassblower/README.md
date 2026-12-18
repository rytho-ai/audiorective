# Glassblower

<!-- Generated from apps/glassblower/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glassblower                                       |
| --------- | --------------------------------------------------------- |
| `core`    | Play the ringing tones and sustain the workshop ambience. |
| `effects` | Control the workshop mix through a shared channel.        |
| `threejs` | Connect the glass model and renderer to the audio engine. |

## How it works

**Cup and water level → tuned strike → ringing partials**

In [strikeCup](./src/main.js), the app derives a pitch for the selected vessel. `ring` distributes its energy across overtones and skips frequencies close to the sample rate limit. [tone](./src/stage.js) plays each partial on the shared [Audiorective engine](./src/audio.js).

## Patterns to Explore

### Tune a glass with water

Each cup stores its fill level. Raising the water lowers its pitch on an exponential curve, so equal changes in fill produce equal musical intervals.

[Pitch and playback](../../core-playback.md#how-a-sound-plays) · [`strikeCup()`](./src/main.js)

### Let shape color the ring

The app maps the vessel’s shape and color to partial levels and decay times. Follow `ring` for the frequency limit and [tone](./src/stage.js) for the oscillator envelope on the engine context.

[Voice control](../../core-playback.md#voices) · [`ring()`](./src/main.js)

### Give a held gesture a physical limit

The same control can come from a button or the keyboard. A shared check lets pressure build only when the piece is ready, heated, and intact.

[Interaction and state](../../designing-audio-apps.md) · [`blow()`](./src/main.js)
