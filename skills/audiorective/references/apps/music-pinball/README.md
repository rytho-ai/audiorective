# Music Pinball

<!-- Generated from apps/music-pinball/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages | Role in Music Pinball                                   |
| -------- | ------------------------------------------------------- |
| `clock`  | Repeat the recorded hits every four seconds.            |
| `core`   | Run the audio engine and trigger the sounds of impacts. |

## How it works

**Ball motion → bumper contact → voice and loop event**

[physics](./src/main.js) caps speed and takes steps of at most 1/240 second. At 1,130 units per second the ball moves under 4.71 units per step. Recalculate that bound for smaller targets. The app turns speed into dynamics and uses core’s `playSound` for synthesis on the [engine context](./src/audio.js).

`capture` stores each hit at its beat on a `Clock`. `replay` queues the repeats ahead on the audio clock, so a slow frame does not delay them.

## Patterns to Explore

### Catch collisions between frames

A fast ball can jump across a bumper between two frames. The simulation divides each frame into smaller steps, checking the ball along its path.

[Timing models](../../core-time.md) · [`physics()`](./src/main.js)

### Make hard hits sound different

Use `playSound` to schedule a voice on the audio clock. The table caps impact strength and gives each target its own attack. A drum sweeps down in pitch while a key combines several tones.

[Playing sounds](../../core-playback.md#how-a-sound-plays) · [`voice()`](./src/main.js)

### Loop the hits independently of the ball

The first impact starts the clock. One beat lasts one pass of the loop, so a hit's place in the loop is a fraction of a beat. Each hit also stores its instrument and speed, so the rhythm can repeat after the ball drains.

[Your own code on every step](../../clock.md#run-your-own-code-on-every-step) · [`replay()`](./src/main.js)
