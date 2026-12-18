# Draw Synth

Draw one cycle of a waveform and hear it repeat as a melody. Press **▶** in the center and reshape the gold curve. Switch to **Harmonics** and drag a spoke to bring out one frequency.

[Open Draw Synth](https://audiorective-showroom.vercel.app/showroom/apps/draw-synth/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Circular waveform editor with a ring of sequencer steps](../web/public/showroom/thumbs/app-draw-synth.jpg)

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

[`toTable()`](./src/engine/wave.ts) · [Synth modules](../../docs/synth.md)

### Edit one harmonic without redrawing the wave

Each spoke controls one harmonic. The editor changes its amplitude and reconstructs the cycle while retaining the other harmonics, keeping the drawing and spectrum in agreement.

[`setHarmonic()`](./src/engine/wave.ts) · [Spectrum concepts](../../docs/analysis-signal.md#spectrum)

### Change the sound of a held note

Start with the synth package’s oscillators for standard waveforms. For live drawing, follow `DrawnVco`. It crossfades between tables so a held note follows the pencil without a click or a fresh attack.

[`Synth.setWave()`](./src/engine/synth.ts) · [Oscillator controls](../../docs/synth.md)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/draw-synth dev
```

[Open locally](http://127.0.0.1:5406/) · [Development and testing](./DEVELOPMENT.md)
