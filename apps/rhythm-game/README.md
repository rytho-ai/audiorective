# Rhythm Game

Play the same song on a drum line or a note highway. Choose **Start** in the drum layout. Hit **F / J** for the center and **D / K** for the rim, then try the highway to follow the melody.

[Open Rhythm Game](https://audiorective-showroom.vercel.app/showroom/apps/rhythm-game/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Downbeat song and layout selection](../web/public/showroom/thumbs/app-rhythm-game.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages            | Role in Rhythm Game                                                |
| ------------------- | ------------------------------------------------------------------ |
| `core`, `clock`     | Schedule the song and relate input timestamps to audible playback. |
| `midi`, `sequencer` | Represent the song as notes and run the calibration click track.   |
| `mcp`               | Let an agent exercise gameplay and inspect timing.                 |

## Patterns to Explore

### Generate two games from one score

The drum chart follows percussion hits while the highway maps lead pitches to lanes. Both read the notes the song plays, so changing the composition updates the targets.

[`deriveCharts()`](./src/engine/chart.ts) · [MIDI notes](../../docs/midi.md#notes-instruments-and-clips)

### Judge the tap against what the player heard

The game matches a key event to the song on the listener’s clock and applies the calibration offset. This keeps the score independent of how often the screen redraws.

[`createPlay()`](./src/engine/play.ts) · [Audio and page time](../../docs/core-time.md)

### Calibrate with a series of taps

Players tap along to a reference pulse. The median offset captures a consistent delay while the spread reveals how much the taps varied.

[`createTapRun()`](./src/engine/calibration.ts) · [Timing measurements](../../docs/core-time.md)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/rhythm-game dev
```

[Open locally](http://127.0.0.1:5400/) · [Development and testing](./DEVELOPMENT.md)
