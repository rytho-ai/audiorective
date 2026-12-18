# Glass Trumpet

Play a brass melody by combining breath pressure and valve fingering. Choose **Play melody** to hear the range. For manual control, hold **Space**, adjust breath with **↑ / ↓**, and press **1**, **2**, or **3** together or separately.

[Open Glass Trumpet](https://audiorective-showroom.vercel.app/showroom/apps/glass-trumpet/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Transparent player holding a brass trumpet](../web/public/showroom/thumbs/app-glass-trumpet.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Trumpet                                        |
| --------- | ------------------------------------------------------------ |
| `core`    | Load and play trumpet samples and bend a sounding note.      |
| `effects` | Route the instrument through a shared output channel.        |
| `threejs` | Connect the animated player and trumpet to the audio engine. |

## How it works

**Breath and valves → target pitch → sounding voice**

In [the playing controls](./src/main.js), `changeBreath` updates pressure. `sync` combines the register and valve offsets, then bends the current sample through `express`. For a new note, `sound` sends core’s `playSound` through a filter and gain to the `Channel` created by [channel](./src/audio.js). Pressure also changes that channel’s input gain.

## Patterns to Explore

### Make breath a continuous control

Holding an arrow changes pressure according to elapsed time. Capping each time step prevents a long pause between frames from turning a gentle breath into a sudden leap.

[Page and audio time](../../docs/core-time.md) · [`changeBreath()`](./src/main.js)

### Glide between registers

Load the recorded roots with `loadAudioBuffer`. The trumpet adjusts gain for each recording and interpolates between open notes as breath pressure rises. Those register positions belong to the instrument model.

[Voice control](../../docs/core-playback.md#voices) · [`pitch()`](./src/main.js)

### Bend a note without a second attack

Use `playSound` to begin a note. The app subtracts valve offsets from the breath pitch and converts the change from the original note to cents. Calling `express` on the same voice bends it over 45 ms without another attack.

[Voice control](../../docs/core-playback.md#voices) · [`sync()`](./src/main.js)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-trumpet dev
```

[Open locally](http://127.0.0.1:5420/) · [Development and testing](./DEVELOPMENT.md)
