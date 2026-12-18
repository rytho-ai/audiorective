# Auto Pitch

<!-- Generated from apps/auto-pitch/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages              | Role in Auto Pitch                                                |
| --------------------- | ----------------------------------------------------------------- |
| `analysis`, `effects` | Detect the incoming pitch and shift it toward the selected scale. |
| `core`, `recorder`    | Connect and capture microphone, test voice, and clip audio.       |
| `devtools`, `mcp`     | Measure audio artifacts and expose repeatable checks to an agent. |

## How it works

**Input → pitch reading → scale correction → monitor**

The [audio graph](./src/engine/audio.ts) uses Audiorective’s `LivePitch` and `PitchShift`. The [app](./src/engine/app.ts) passes readings through [ShiftGlide](./src/engine/corrector.ts), which uses [nearestScaleNote](./src/engine/pitch-math.ts) to choose a target. Smooth the correction in semitones so vibrato can pass through.

## Patterns to Explore

### Choose a note from a scale

For a tuner, read `LivePitch` and leave gaps where the voice is unvoiced. For correction, follow `nearestScaleNote` to choose an allowed note from the current root and scale before applying `PitchShift`.

[Pitch analysis](../../analysis-signal.md#pitch) · [`nearestScaleNote()`](./src/engine/pitch-math.ts)

### Keep vibrato in a corrected phrase

The correction glides toward a pitch offset. A slower glide lets small expressive changes through, while a pause in singing relaxes the offset toward zero.

[Pitch shifting](../../effects-pitch.md#pitchshift-engines) · [`ShiftGlide`](./src/engine/corrector.ts)

### Measure the delay introduced by an effect

The app sends an impulse through the shifter and measures when the response arrives. That gives the effect its own latency reading alongside the input and output delays.

[Latency measurement](../../devtools.md#measure-latency) · [`measureShifterImpulse()`](./src/engine/latency.ts)
