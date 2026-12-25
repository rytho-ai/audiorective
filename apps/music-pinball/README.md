# Music Pinball

Turn a pinball table into a looping instrument. Choose **Launch ball**, then use **A / D** to flip. The first hit starts a loop. Launch again to layer another take or return the ball and choose **Edit board** to place your own instruments.

[Open Music Pinball](https://audiorective.rytho.ai/showroom/apps/music-pinball/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Pinball board with musical bumpers and flippers](../web/public/showroom/thumbs/app-music-pinball.jpg)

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

[Timing models](../../docs/core-time.md) · [`physics()`](./src/main.js)

### Make hard hits sound different

Use `playSound` to schedule a voice on the audio clock. The table caps impact strength and gives each target its own attack. A drum sweeps down in pitch while a key combines several tones.

[Playing sounds](../../docs/core-playback.md#how-a-sound-plays) · [`voice()`](./src/main.js)

### Loop the hits independently of the ball

The first impact starts the clock. One beat lasts one pass of the loop, so a hit's place in the loop is a fraction of a beat. Each hit also stores its instrument and speed, so the rhythm can repeat after the ball drains.

[Your own code on every step](../../docs/clock.md#run-your-own-code-on-every-step) · [`replay()`](./src/main.js)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/music-pinball dev
```

[Open locally](http://127.0.0.1:5415/) · [Development and testing](./DEVELOPMENT.md)
