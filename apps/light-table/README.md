# Light Table

Patch an instrument on a glowing tabletop. Choose **Play table**, try **Play trio**, then move a puck. Touch a cable to interrupt the sound or use **Refract** to bend its path.

[Open Light Table](https://audiorective-showroom.vercel.app/showroom/apps/light-table/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![Glowing pucks connected by signal paths on the tabletop](../web/public/showroom/thumbs/app-light-table.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages | Role in Light Table                                         |
| -------- | ----------------------------------------------------------- |
| `core`   | Run the audio graph and register custom worklet processors. |

## How it works

**Module output → cable processing → destination module**

[openAudio](./src/audio.js) supplies the Audiorective engine context. In [patchCable](./src/main.js), each cable gets its own analyzer after its effect mix and gain. The source module also has a shared probe that drives the glow around the module.

`releaseWire` restores settings on pointer cancellation. For endpoint dragging, keep the original route until drop and use the same rollback on Escape.

## Patterns to Explore

### Give each cable its own sound

A connection can carry its own delay, filter, and mix controls. Keeping those nodes on the cable lets two routes from the same source sound different.

[`patchCable()`](./src/main.js) · [Wiring processors](../../docs/core-processors.md#wiring-processors)

### Draw the signal inside the wire

Use the analyzer after each cable’s gain to draw that connection. The shared source probe drives the module glow. Mute one of two cables from the same module and only its trace should go flat.

[`traceSignal()`](./src/main.js) · [Live analysis](../../docs/core-processors.md#live-analyser)

### Keep a canceled gesture reversible

A drag changes a live connection as the pointer moves. If the browser cancels the gesture, the table restores the previous bend, split, and stretch settings and releases the temporary mute.

[`releaseWire()`](./src/main.js) · [Interaction and state](../../docs/designing-audio-apps.md)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/light-table dev
```

[Open locally](http://127.0.0.1:5416/) · [Development and testing](./DEVELOPMENT.md)
