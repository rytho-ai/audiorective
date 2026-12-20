# @audiorective/synth

Modular synth building blocks: oscillator, LFO, envelope, amplifier and noise, each a module you wire by jack or drop into a rack. Use it to build a synthesizer voice from parts.

## Install

Not on npm yet (`npm view @audiorective/synth` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/synth... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/synth @audiorective/core @audiorective/midi
```

## Example

```ts
import { defineGraph } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Env, Vca, Vco } from "@audiorective/synth";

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

## What's inside

- `Vco` (band-limited saw, square, triangle, sine), `Lfo`, `Env` (ADSR), `Vca` and `Noise`.
- Pitch is 1 per octave with 0 = C4 and gates are 0 or 1, the same convention as `MidiToCv`.
- `createVco`, `createEnv` and friends: make your own module type with different defaults and ranges.
- `synthCatalog`: the set to hand to `@audiorective/rack`.

## Docs

- [Synth guide](https://audiorective-showroom.vercel.app/docs/synth/)
- [Modules](https://audiorective-showroom.vercel.app/docs/modules/)

Part of [audiorective](https://github.com/audiorective/audiorective).
