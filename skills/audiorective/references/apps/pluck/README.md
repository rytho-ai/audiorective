# PLUCK

<!-- Generated from apps/pluck/README.md by pnpm gen:app-index. -->

## Built with Audiorective

| Package   | Role in PLUCK                                                  |
| --------- | -------------------------------------------------------------- |
| `core`    | Own the audio graph and decode bundled tracks.                 |
| `player`  | Loop a recording, change speed and scratch in both directions. |
| `effects` | Filter, echo, distort and crossfade the five liquids.          |
| `synth`   | Modulate delay time with sine waves.                           |

## How it works

[The player](./src/main.js) feeds [five effects paths](./src/fx.js). The selected path fades in while the others fade out. The song's amplitude forms the surface of the liquid. A spring simulation moves the tube, and the player supplies the position of the bright line.

## Patterns to Explore

### Scratch and bend one playhead

[Gesture handling](./src/scratch.js) turns horizontal travel into a target time. Each frame calls `LivePlayer.scrub` with the rate needed to approach it. A vertical pull bends the rate, and release returns to normal playback with `scrub(null)`.

[Player guide](../../player.md) · [Scratch controller](./src/scratch.js)

### Change liquid without restarting playback

[The effects graph](./src/fx.js) connects two slow oscillators to delay times after the effects are ready. The short modulated delay makes Honey wobble. Plasma uses longer echoes.

[Effects guide](../../effects.md) · [Material routing](./src/fx.js)

### Distinguish scratches from pointer jitter

[The leak detector](./src/spray.js) counts substantial strokes in alternating directions. Three quick strokes start a short spray. The liquid refills while the recording keeps playing.

[Player guide](../../player.md) · [Stroke detection](./src/spray.js)
