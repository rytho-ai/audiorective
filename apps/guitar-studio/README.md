# Guitar Studio

Play a six-string guitar through a pedalboard and amp. Choose **Play demo**, then use **1–6** to pick individual strings or **Space** to strum. Move the pickup and listen for the change in tone.

[Open Guitar Studio](https://audiorective-showroom.vercel.app/showroom/apps/guitar-studio/) · [Open Classic Rig](https://audiorective-showroom.vercel.app/showroom/apps/guitar-studio/?classic) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Guitar, amplifier, and pedalboard in Studio mode](../web/public/showroom/thumbs/app-guitar-studio.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages               | Role in Guitar Studio                                            |
| ---------------------- | ---------------------------------------------------------------- |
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

[`StudioStrings`](./src/studio/audio-strings.ts) · [Audio worklets](../../docs/core-processors.md#worklet-backed-processors)

### Move a microphone across a speaker

The cabinet models the sound at the center and the edge of the speaker. A smoothed position control blends those responses so dragging the microphone changes the tone continuously.

[`Cab`](./src/engine/Cab.ts) · [Built-in effects](../../docs/effects-builtin.md)

### Rebuild a pedal from its settings

In Classic Rig, removing a pedal frees its audio processor. The controls remember the knob values so the board can recreate the pedal when the player adds it back.

[`Board`](./src/engine/board.ts) · [Effect chains](../../docs/effects-mixing.md#effectchain)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/guitar-studio dev
```

[Open locally](http://127.0.0.1:5399/) · [Development and testing](./DEVELOPMENT.md)
