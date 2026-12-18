# Auto Pitch

Hear a drifting voice settle into a scale. Choose **Start test voice** and move **Retune speed** from fast to slow. Switch on **Bypass correction** to compare the pitch with the original. Use headphones for microphone input.

[Open Auto Pitch](https://audiorective-showroom.vercel.app/showroom/apps/auto-pitch/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Pitch correction controls and a keyboard showing the target scale](../web/public/showroom/thumbs/app-auto-pitch.jpg)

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

[`nearestScaleNote()`](./src/engine/pitch-math.ts) · [Pitch analysis](../../docs/analysis-signal.md#pitch)

### Keep vibrato in a corrected phrase

The correction glides toward a pitch offset. A slower glide lets small expressive changes through, while a pause in singing relaxes the offset toward zero.

[`ShiftGlide`](./src/engine/corrector.ts) · [Pitch shifting](../../docs/effects-pitch.md#pitchshift-engines)

### Measure the delay introduced by an effect

The app sends an impulse through the shifter and measures when the response arrives. That gives the effect its own latency reading alongside the input and output delays.

[`measureShifterImpulse()`](./src/engine/latency.ts) · [Latency measurement](../../docs/devtools.md#measure-latency)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/auto-pitch dev
```

[Open locally](http://127.0.0.1:5404/) · [Development and testing](./DEVELOPMENT.md)
