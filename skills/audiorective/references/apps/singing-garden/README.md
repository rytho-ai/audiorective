# Singing Garden

<!-- Generated from apps/singing-garden/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Singing Garden                           |
| --------- | ------------------------------------------------ |
| `clock`   | Keep the island’s tempo, bars and swung steps.   |
| `core`    | Play pitched voices and percussion samples.      |
| `effects` | Mix the island through a shared channel.         |
| `threejs` | Connect the island renderer to the audio engine. |

## How it works

**Note or drum → singer gain → stereo pan → garden mix**

In [schedule and sing](./src/main.js), a `Clock` hands out the steps and the app sends both [tone](./src/stage.js) and core’s `playSound` through the singer’s volume node. Dragging calls `spatial` to smooth gain and pan on the existing nodes. Keep pitch and the next beat untouched. Disconnect the two nodes when removing the singer.

## Patterns to Explore

### Move a singer without changing the tune

For camera-relative 3D sound, use `Spatial`. The garden uses a simpler stereo stage. Each singer keeps the same gain and pan nodes while dragging, so distance changes level without restarting the note or moving its next beat.

[Spatial audio](../../core-processors.md#spatial) · [`spatial()`](./src/main.js)

### Keep the choir together

One `Clock` hands every creature its steps ahead of the animation. The season and the time of day change its tempo. Odd steps add a small offset for the swing. When four drummers of the same kind hit together, each plays at half its individual level.

[Your own code on every step](../../clock.md#run-your-own-code-on-every-step) · [`schedule()`](./src/main.js)

### Animate a note when it sounds

A note can be queued before it becomes audible. Each creature keeps upcoming hit times so the animation can wait for the audio clock to reach the note.

[Scheduled playback](../../core-playback.md#how-a-sound-plays) · [`sing()`](./src/main.js)
