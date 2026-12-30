# Guitar Studio

Play a six-string guitar through a pedalboard and amp, held by a glass guitarist who plays what you hear. Choose **Play demo**, then use **1–6** to pick individual strings or **Space** to strum. Open **Controls** to choose **Hollow**, **Clean DI** or **Edge** for the strings. The next menu sets the amp independently. Move the pickup to adjust the sound further.

[Open Guitar Studio](https://audiorective.rytho.ai/showroom/apps/guitar-studio/) · [Open Classic Rig](https://audiorective.rytho.ai/showroom/apps/guitar-studio/?classic) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Guitar, amplifier, and pedalboard in Studio mode](../web/public/showroom/thumbs/app-guitar-studio.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages               | Role in Guitar Studio                                            |
| ---------------------- | ---------------------------------------------------------------- |
| `clock`                | Time the demo, the recorded loop and the rhythm round.           |
| `core`                 | Run the string model and connect the signal path.                |
| `threejs`              | Share the audio engine with the 3D guitar scene.                 |
| `effects`              | Process the guitar through pedals and a speaker cabinet.         |
| `analysis`, `recorder` | Analyze the signal, accept live input, and capture performances. |
| `mcp`                  | Let an agent control and measure the Classic Rig.                |

## How it works

**Pluck or bend → string model → pedal chain → amp and cabinet**

[StudioStrings](./src/studio/audio-strings.ts) uses core’s `registerWorklet` for the app’s string model. A bend updates the target of a ringing string. [StudioAudio](./src/studio/audio.ts) connects the model to an Audiorective `EffectChain` and the app’s [amp](./src/engine/Amp.ts) and [cabinet](./src/engine/Cab.ts).

## Patterns to Explore

### Bend a ringing string

[The model](./src/studio/string-model.js) keeps two waves moving along each string. A bend changes their travel time while the finger slides along the winding. The other strings receive a little energy through the bridge.

[Audio worklets](../../docs/core-processors.md#worklet-backed-processors) · [`StudioStrings`](./src/studio/audio-strings.ts)

### Play a worklet voice on time

[StudioPlayer](./src/studio/player.ts) holds one `Clock` for the demo, the loop and the rhythm round. It sends each pluck with its audio time, and the string worklet starts it on that sample. The player reads the demo and a loop ahead and follows the time the listener hears.

[Your own code on every step](../../docs/clock.md#run-your-own-code-on-every-step) · [`StudioPlayer`](./src/studio/player.ts)

### Move a player from the notes

On the first gesture, [StudioAudio](./src/studio/audio.ts) connects the renderer to the guitar’s audio engine with [`attach`](../../docs/threejs.md#attachengine-renderer). The hands and camera follow the engine’s playback time, including the delay through the signal path.

The guitarist is a glass person who shares his body with the players of the other glass apps. For the demo, the rhythm round and a recorded loop his hands are worked out from the notes before they sound: a finger for each, the grip on the neck, and the pick across each string. A note you play reaches him through `atHeard`, so he moves when you hear it. High on the neck his arm comes forward, his hand goes over the body of the guitar and his thumb rests beside the strings.

He always follows a plan that gives his hands at any second. When the plan changes, at Play, Stop or a click, he goes on from where he is at the speed he has, and the difference fades like a damped spring.

[Page and audio time](../../docs/core-time.md) · [`score.ts`](./src/studio/score.ts) · [`hand.ts`](./src/studio/hand.ts) · [`guitarist.ts`](./src/studio/guitarist.ts) · [`glide.ts`](./src/studio/glide.ts)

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
