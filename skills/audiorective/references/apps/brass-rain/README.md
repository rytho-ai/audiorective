# Brass Rain

<!-- Generated from apps/brass-rain/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Brass Rain                                |
| --------- | ------------------------------------------------- |
| `core`    | Play short tones and run background loops.        |
| `effects` | Mix the sculpture through an output channel.      |
| `threejs` | Connect the moving sculpture to the audio engine. |

## How it works

**Collision speed → partials → stereo output**

In [strike](./src/main.js), the app maps impact speed and material to a set of frequencies, levels and decay times. Follow each partial into [tone](./src/stage.js), which builds the voice on the shared [Audiorective engine](./src/audio.js). Ball position sets the pan.

## Patterns to Explore

### Let both sides of a collision ring

One collision produces two notes with the same impact speed. The app chooses each ball’s partials and decay from its material. [The local voice helper](./src/stage.js) turns those values into oscillators on the engine context.

[Playing sounds](../../core-playback.md#how-a-sound-plays) · [`strike()`](./src/main.js)

### Turn a gesture into a repeating force

The sculpture records the magnet’s position over time. Replaying that path applies the gesture to the current arrangement, so moving a weight can change the rhythm of the next pass.

[Timing models](../../core-time.md) · [`playback()`](./src/main.js)

### Make a connection audible

Linking two weights creates a visible coil and a spring with a resting length based on their separation. Pull one weight and the other can move into a new collision.

[Three.js integration](../../threejs.md) · [`couple()`](./src/main.js)
