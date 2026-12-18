# Draw Synth

<!-- Generated from apps/draw-synth/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages          | Role in Draw Synth                                            |
| ----------------- | ------------------------------------------------------------- |
| `core`, `synth`   | Generate voices and control their amplitude envelopes.        |
| `clock`, `midi`   | Time the step pattern and assign overlapping notes to voices. |
| `effects`         | Add distortion and delay to the synth output.                 |
| `devtools`, `mcp` | Measure transitions and expose the synth to an agent.         |

## How it works

**Drawn cycle → wavetable → oscillator voices → effects**

[toTable](./src/engine/wave.ts) converts the drawing to samples. The app’s [DrawnVco](./src/engine/voice.ts) plays that table. [Synth](./src/engine/synth.ts) wires Audiorective’s `MidiToCv`, `Env` and `Vca` around it, then mixes the voices before distortion and delay.

## Patterns to Explore

### Turn a drawing into a playable waveform

A hand-drawn cycle can contain very sharp edges. The synth breaks the curve into harmonics and rebuilds it as a fixed-size table with a limited number of partials.

[Synth modules](../../synth.md) · [`toTable()`](./src/engine/wave.ts)

### Edit one harmonic without redrawing the wave

Each spoke controls one harmonic. The editor changes its amplitude and reconstructs the cycle while retaining the other harmonics, keeping the drawing and spectrum in agreement.

[Spectrum concepts](../../analysis-signal.md#spectrum) · [`setHarmonic()`](./src/engine/wave.ts)

### Change the sound of a held note

Start with the synth package’s oscillators for standard waveforms. For live drawing, follow `DrawnVco`. It crossfades between tables so a held note follows the pencil without a click or a fresh attack.

[Oscillator controls](../../synth.md) · [`Synth.setWave()`](./src/engine/synth.ts)
