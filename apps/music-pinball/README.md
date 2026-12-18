# Music Pinball

Turn a pinball table into a looping instrument. Choose **Launch ball**, then use **A / D** to flip. The first hit starts a loop. Launch again to layer another take or return the ball and choose **Edit board** to place your own instruments.

[Open Music Pinball](https://audiorective-showroom.vercel.app/showroom/apps/music-pinball/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Pinball board with musical bumpers and flippers](../web/public/showroom/thumbs/app-music-pinball.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages | Role in Music Pinball                                   |
| -------- | ------------------------------------------------------- |
| `core`   | Run the audio engine and trigger the sounds of impacts. |

## How it works

**Ball motion → bumper contact → voice and loop event**

[physics](./src/main.js) caps speed and takes steps of at most 1/240 second. At 1,130 units per second the ball moves under 4.71 units per step. Recalculate that bound for smaller targets. The app turns speed into dynamics and uses core’s `playSound` for synthesis on the [engine context](./src/audio.js).

`capture` stores hits against audio time. `roll` checks them on each frame. For frame-independent replay, schedule voices ahead at absolute audio times using the stored loop offsets.

## Patterns to Explore

### Catch collisions between frames

A fast ball can jump across a bumper between two frames. The simulation divides each frame into smaller steps, checking the ball along its path.

[`physics()`](./src/main.js) · [Timing models](../../docs/core-time.md)

### Make hard hits sound different

Use `playSound` to schedule a voice on the audio clock. The table caps impact strength and gives each target its own attack. A drum sweeps down in pitch while a key combines several tones.

[`voice()`](./src/main.js) · [Playing sounds](../../docs/core-playback.md#how-a-sound-plays)

### Loop the hits independently of the ball

The first impact anchors the loop to the audio clock. Each hit stores its instrument, speed, and position within the loop, so the rhythm can repeat after the ball drains.

[`capture()`](./src/main.js) · [Audio time](../../docs/core-time.md)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/music-pinball dev
```

[Open locally](http://127.0.0.1:5415/) · [Development and testing](./DEVELOPMENT.md)
