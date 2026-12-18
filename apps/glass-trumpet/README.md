# Glass Trumpet

Play a brass melody by combining breath pressure and valve fingering. Choose **Play melody** to hear the range. For manual control, hold **Space**, adjust breath with **↑ / ↓**, and press **1**, **2**, or **3** together or separately.

[Open Glass Trumpet](https://audiorective-showroom.vercel.app/showroom/apps/glass-trumpet/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Transparent player holding a brass trumpet](../web/public/showroom/thumbs/app-glass-trumpet.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Trumpet                                        |
| --------- | ------------------------------------------------------------ |
| `core`    | Play trumpet samples and bend a sounding note.               |
| `effects` | Route the instrument through a shared output channel.        |
| `threejs` | Connect the animated player and trumpet to the audio engine. |

## How it works

**Breath and valves → target pitch → sounding voice**

In [the playing controls](./src/main.js), `changeBreath` updates pressure. `sync` combines the register and valve offsets, then bends the current sample through `express`. For a new note, `sound` sends core’s `playSound` through a filter and gain to the `Channel` created by [channel](./src/audio.js). Pressure also changes that channel’s input gain.

## Patterns to Explore

### Make breath a continuous control

Holding an arrow changes pressure according to elapsed time. Capping each time step prevents a long pause between frames from turning a gentle breath into a sudden leap.

[`changeBreath()`](./src/main.js) · [Page and audio time](../../docs/core-time.md)

### Glide between registers

A trumpet moves through a series of open notes as pressure rises. Interpolating between neighboring entries in that series lets the player slide through the gaps.

[`pitch()`](./src/main.js) · [Voice control](../../docs/core-playback.md#voices)

### Bend a note without a second attack

Pressing a valve lowers the pitch set by the breath. The trumpet converts the difference from the original sample into cents and bends the active voice over 45 ms, keeping the phrase connected.

[`sync()`](./src/main.js) · [Voice control](../../docs/core-playback.md#voices)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-trumpet dev
```

[Open locally](http://127.0.0.1:5420/) · [Development and testing](./DEVELOPMENT.md)
