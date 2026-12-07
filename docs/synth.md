---
title: Synth modules
---

Ready-made sound-making and modulating [modules](./modules.md) from `@audiorective/synth`: `Vco`, `Lfo`, `Env`, `Vca` and `Noise`. Each is a `defineModule` type with named jacks, so it wires into `defineGraph` by jack, describes itself for a catalog or an agent, and works in a [rack](./rack.md) the same way. The package depends on `@audiorective/core` only.

## Signal convention

One convention for every module, the one [`MidiToCv`](./midi.md) writes:

| Signal                        | Values                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Pitch                         | 1 per octave, 0 = C4 (MIDI note 60)                                                                                                        |
| Gate, trigger                 | 0 (low) or 1 (high); a module reads high above 0.1 and low below 0.05 (a Schmitt trigger), so any cable that crosses those levels triggers |
| Envelope, unipolar control    | 0 to 1                                                                                                                                     |
| LFO and other bipolar control | -level to +level                                                                                                                           |
| Audio                         | -1 to +1                                                                                                                                   |

A rack that uses other numbers (a hardware-style 0.2 per volt, say) makes its modules with `createVco({ scale: { octave: 0.2, high: 2 } })` and the other factories; `SignalScale` has two numbers, the sample value of one octave and of a high gate, and the DSP follows them. `MidiToCv` takes the same numbers as its own `scale` option.

## The modules

```typescript
import { defineGraph } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Env, Vca, Vco } from "@audiorective/synth";

declare const context: AudioContext;
await Promise.all([MidiToCv.load(context), Vco.load(context), Env.load(context), Vca.load(context)]);
const keys = new MidiToCv(context, { voices: 4 });
const vco = new Vco(context, { voices: 4 });
const env = new Env(context, { voices: 4, params: { attack: 0.01, release: 0.2 } });
const vca = new Vca(context, { voices: 4, params: { level: 0 } });
defineGraph(
  () => [
    [keys.jacks.pitch, vco.jacks.voct],
    [keys.jacks.gate, env.jacks.gate],
    [env.jacks.env, vca.jacks.cv],
    [vco.jacks.saw, vca.jacks.in],
    [vca, context.destination],
  ],
  { context },
);
keys.noteOn(60);
```

Every type is loaded once per context (`Type.load(context)`, or `synthCatalog.load(context)` for all five) before it is constructed. A jack marked _voices_ carries one channel per voice of the instance; the voices of a patch are the instance's `voices` option.

| Module  | Params                                                                                         | Jacks                                                                                           |
| ------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Vco`   | `frequency` (Hz at pitch 0, default C4; log), `fine` (cent), `fm` (0 to 1), `pw` (pulse width) | in: `voct`, `fm`, `pwm` (voices). out: `sin`, `tri`, `saw`, `sqr` (voices)                      |
| `Lfo`   | `rate` (Hz; log), `level`, `phase` (degrees), `sync` (0 free, 1 follow `clock`)                | in: `rate` (1 octave per unit), `reset`, `clock`. out: `sin`, `tri`, `saw`, `sqr` (mono)        |
| `Env`   | `attack`, `decay`, `release` (seconds; log), `sustain` (0 to 1)                                | in: `gate`, `retrig` (voices). out: `env`, `inv` (voices)                                       |
| `Vca`   | `level` (gain with no control), `cv` (how far a full control signal opens it)                  | in: `cv`, `in` (voices). out: `out` (voices)                                                    |
| `Noise` | `level`, `colour` (0 pink, 1 brown on the `pink` jack)                                         | out: `white`, `pink` (mono), seeded by the module's `id` so a patch renders the same every time |

`Vco` has the band-limited waves of an analog oscillator: saw, square and triangle by polyBLEP at 4 times the sample rate through a 191-tap filter (aliasing at C6 is at least 60 dB below the fundamental; the tests measure it offline), and a sine delayed by the filter's delay so all four line up. `vco.setWaves({ saw: false })` stops computing a wave nobody listens to; each costs a 191-tap filter per voice and sample. `Env` is linear in the attack (1 ms to 1 s) and exponential in the decay and release (99 % of the way after the param's time). `Vca` computes `in x (level + cv x control)` per voice.

`Type.describe()` lists every param (range, unit, scale) and jack (direction, signal, voices, depth), so a catalog, a saved patch and an agent read the same description.

## Make your own type

Each type is made by a factory, `createVco(options)`, `createLfo`, `createEnv`, `createVca` and `createNoise`; `Vco` is `createVco()`. The options are `scale` (above), `title`, and `params`, which restyles a param's `label`, `default`, `min`, `max`, `step` or `unit` without changing its behaviour:

```typescript
import { createEnv, createVco } from "@audiorective/synth";

declare const context: AudioContext;
const Bass = createVco({ title: "Bass VCO", params: { frequency: { default: 65.4, min: 16.35, max: 262 } } });
const Pluck = createEnv({ params: { attack: { label: "A" }, release: { label: "R", max: 4 } } });
await Promise.all([Bass.load(context), Pluck.load(context)]);
```

The worklets are registered under a name that carries the scale and the prelude, so two types made differently in one context do not clash.

A host that instruments its worklets passes `prelude` (JavaScript that runs first in every worklet of the module, after the scale's constants; it must not declare `SYNTH_OCT`, `SYNTH_HIGH`, `SYNTH_GATE_ON`, `SYNTH_GATE_OFF` or `SYNTH_NAME`) and `workletOptions` (extra `AudioWorkletNode` options, such as the `processorOptions` the prelude reads). `vco.setWaves({ saw: false })` and `vco.settled()` are on every `Vco` instance: `settled()` resolves when the processor has taken the latest `setWaves` and `activeVoices`, so an offline render that awaits it is the same every time.

## As a voice for `sequencer` or `pads`

These modules are not yet a `SoundFactory`: a factory makes one voice per hit with its own lifetime, and a module is a long-lived graph node with voices. Wiring one behind `StepSequencer` or `PadBank` is a later step; for now play a `MidiToCv` (it is an `Instrument` a `MidiClip` or a `MidiKeyboard` plays into), or put the modules in a [rack](./rack.md).

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/synth`

```text
values: Env, Lfo, Noise, Vca, Vco, createEnv, createLfo, createNoise, createVca, createVco, synthCatalog
types: EnvParams, LfoParams, NoiseParams, ParamTuning, SignalScale, SynthOptions, VcaParams, VcoModule, VcoParams,
  VcoType
```

## Common errors

The modules throw the [module errors](./modules.md#common-errors) of core; the ones to expect here:

| Message                                                | Cause                                                  | Fix                                                              |
| ------------------------------------------------------ | ------------------------------------------------------ | ---------------------------------------------------------------- |
| `Module "vco" is not loaded for this context: await …` | `new Vco(context)` before `Vco.load(context)` resolved | `await Vco.load(context)` (or `synthCatalog.load(context)`) once |
