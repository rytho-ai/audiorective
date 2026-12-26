# Guitar Studio

Play a six-string guitar through a pedalboard and amp. Choose **Play demo**, then use **1–6** to pick individual strings or **Space** to strum. Move the pickup and listen for the change in tone.

[Open Guitar Studio](https://audiorective.rytho.ai/showroom/apps/guitar-studio/) · [Open Classic Rig](https://audiorective.rytho.ai/showroom/apps/guitar-studio/?classic) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Guitar, amplifier, and pedalboard in Studio mode](../web/public/showroom/thumbs/app-guitar-studio.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages               | Role in Guitar Studio                                            |
| ---------------------- | ---------------------------------------------------------------- |
| `clock`                | Time the demo, the recorded loop and the rhythm round.           |
| `core`                 | Run the string model and connect the signal path.                |
| `effects`              | Process the guitar through pedals and a speaker cabinet.         |
| `analysis`, `recorder` | Analyze the signal, accept live input, and capture performances. |
| `mcp`                  | Let an agent control and measure the Classic Rig.                |

## How it works

**Pluck or bend → string model → pedal chain → amp and cabinet**

[StudioStrings](./src/studio/audio-strings.ts) uses core’s `registerWorklet` for the app’s string model. A bend updates the target of a ringing string. [StudioAudio](./src/studio/audio.ts) connects the model to an Audiorective `EffectChain` and the app’s [amp](./src/engine/Amp.ts) and [cabinet](./src/engine/Cab.ts).

## Patterns to Explore

### Bend a ringing string

Each string keeps its own phase and amplitude between audio blocks. Changing its target pitch lets a bend continue the existing note without adding another pick attack.

[Audio worklets](../../docs/core-processors.md#worklet-backed-processors) · [`StudioStrings`](./src/studio/audio-strings.ts)

### Play a worklet voice on time

[StudioPlayer](./src/studio/player.ts) holds one `Clock` for the demo, the loop and the rhythm round. It sends each pluck with its audio time, and the string worklet starts it on that sample. The player reads the demo and a loop ahead and follows the time the listener hears, so his fingers leave before each note; a note played by hand moves him through `atHeard`.

[Your own code on every step](../../docs/clock.md#run-your-own-code-on-every-step) · [`StudioPlayer`](./src/studio/player.ts)

### Move a microphone across a speaker

Use two `Convolver` instances with normalization disabled. `Cab` adds a scaled difference between the edge and center responses to the center signal. Smoothing that one gain over 20 ms moves the microphone without rebuilding the graph.

[Built-in effects](../../docs/effects-builtin.md) · [`Cab`](./src/engine/Cab.ts)

### Save a pedal chain or a complete rig

Use `chain.toJSON()` on an `EffectChain` to save ordered effects and parameters. To reload the same chain, check the issues returned by `await chain.restore(json, { types })` before showing success.

Classic Rig also remembers a removed pedal’s knobs so `Board` can recreate it. Follow [PresetData](./src/engine/presets.ts) for amp settings, mic position and scenes, and [the pedal controls](./src/presets-ui.ts) for their on-screen order.

[Effect chains](../../docs/effects-mixing.md#effectchain) · [`Board`](./src/engine/board.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/guitar-studio dev
```

[Open locally](http://127.0.0.1:5399/) · [Development and testing](./DEVELOPMENT.md)
