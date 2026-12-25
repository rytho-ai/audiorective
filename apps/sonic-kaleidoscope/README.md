# Sonic Kaleidoscope

Turn fragments of a loop into a stained-glass pattern. Choose **Play loop**, then **Freeze scan** and **Collect**. Move to another part of the loop and collect again. Tap a shard to hear how the combination changes.

[Open Sonic Kaleidoscope](https://audiorective.rytho.ai/showroom/apps/sonic-kaleidoscope/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Colored glass fragments mirrored around the center](../web/public/showroom/thumbs/app-sonic-kaleidoscope.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Sonic Kaleidoscope                                 |
| --------- | ---------------------------------------------------------- |
| `clock`   | Share each turn evenly between the mirrors.                |
| `core`    | Play short slices of audio with individual gain envelopes. |
| `effects` | Control the combined level of overlapping slices.          |

## How it works

**Source audio → collected fragments → overlapping grains**

[source](./src/stage.js) supplies audio for the app’s collection. In [grains](./src/main.js), inspect how the active fragments determine playback choices. A `Clock` treats one turn around the mirrors as one beat and hands out a time for each mirror. The app selects the material and pattern while core’s `playSound` starts short voices on the [engine context](./src/audio.js).

## Patterns to Explore

### Give a sound fragment a material

The app compares changes between neighboring samples with the energy of the fragment. Bright cuts become Crystal or Opal. Energy distinguishes Amber from Frost in darker cuts.

[Working with samples](../../docs/core-pcm.md) · [`button("Collect", …)`](./src/main.js)

### Play a reflection backward

Cache both directions of a short cut and pass the selected buffer to `playSound`. The app reverses the selected window once when collecting it, so repeated reflections can reuse the same audio.

[Sample playback](../../docs/core-playback.md#how-a-sound-plays) · [`grains()`](./src/main.js)

### Use the collection as a sequencer

Tapping a shard takes it out of the active sequence without deleting the cut. Dragging one shard onto another swaps their order, changing the phrase while preserving both recordings.

[Application state](../../docs/designing-audio-apps.md) · [`active()`](./src/main.js)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/sonic-kaleidoscope dev
```

[Open locally](http://127.0.0.1:5424/) · [Development and testing](./DEVELOPMENT.md)
