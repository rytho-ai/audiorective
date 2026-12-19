# Rhythm Game

<!-- Generated from apps/rhythm-game/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages            | Role in Rhythm Game                                                |
| ------------------- | ------------------------------------------------------------------ |
| `core`, `clock`     | Schedule the song and relate input timestamps to audible playback. |
| `midi`, `sequencer` | Represent the song as notes and run the calibration click track.   |
| `mcp`               | Let an agent exercise gameplay and inspect timing.                 |

## How it works

**Key timestamp → audible time → song position → judgment**

[Input handling](./src/engine/engine.ts) maps `event.timeStamp` through Audiorective’s `time.heardAt` before converting to song time. [Calibration](./src/engine/calibration.ts) estimates the median tap offset. [Scoring](./src/engine/play.ts) subtracts that offset once and compares the result with the chart. Handler delay belongs in diagnostics.

## Patterns to Explore

### Generate two games from one score

The drum chart follows percussion hits while the highway maps lead pitches to lanes. Both read the notes the song plays, so changing the composition updates the targets.

[MIDI notes](../../midi.md#notes-instruments-and-clips) · [`deriveCharts()`](./src/engine/chart.ts)

### Judge the tap against what the player heard

Convert the input event’s timestamp with `time.heardAt`. The game maps that audio time to the chart, subtracts the player’s calibration offset once and applies its own scoring windows. Measuring when the handler runs would include page delays.

[Audio and page time](../../core-time.md) · [`createPlay()`](./src/engine/play.ts)

### Calibrate with a series of taps

Players tap along to a reference pulse. The median offset captures a consistent delay while the spread reveals how much the taps varied.

[Timing measurements](../../core-time.md) · [`createTapRun()`](./src/engine/calibration.ts)
