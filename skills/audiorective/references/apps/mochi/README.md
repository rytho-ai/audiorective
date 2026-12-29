# Mochi Synth

<!-- Generated from apps/mochi/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages        | Role in Mochi                                                                     |
| --------------- | --------------------------------------------------------------------------------- |
| `plugin`        | Holds modules, cables and knobs in one definition, for the page and for a DAW.    |
| `core`, `synth` | Run the grain cloud and the space as `dsp()` modules, with an envelope per voice. |
| `midi`          | Give notes to voices, and play from a MIDI keyboard.                              |

## How it works

**Snack or own sound → grains per voice → envelope → stereo mix → space**

[plugin.ts](./src/plugin.ts) is the whole instrument: eight voices, five modules, their cables and twelve knobs. [GrainCloud](./src/grain.ts) starts up to 80 grains a second in every voice and reports each one, which [Rabbit](./src/rabbit.ts) draws as a bubble that leaves the place it was taken from.

[main.ts](./src/main.ts) opens the definition with `openPlugin`. In a browser that plays the modules in the page. In a DAW the same page is the window and the plugin plays. Two files belong to the app alone: [web.ts](./src/web.ts) has the MIDI keyboard and the guide, and [i18n](./src/i18n/index.ts) the language.

## Patterns to Explore

### Write an instrument once for the page and the DAW

Start with `definePlugin` and `openPlugin`. The page reads and writes `mochi.params` and never asks which side makes the sound. `mochi.where` decides only what a DAW already has, such as a MIDI input.

[DAW plugins](../../plugin.md) · [`definePlugin()`](./src/plugin.ts) · [`openPlugin()`](./src/main.ts)

### Draw what the sound engine does

The kernel `report`s every grain with its place in the sound. The page draws a bubble for each, so the picture shows the cloud that is heard and not an animation beside it. Report a small number per event and let the page work out the rest.

[Reports from a kernel](../../modules.md) · [`GrainCloud`](./src/grain.ts) · [`Rabbit.grain()`](./src/rabbit.ts)

### Feed an instrument its own output

`mochi.record()` takes what the instrument plays. The take is trimmed, levelled and set as the new sound with `mochi.data.own.set()`, which crosses over while notes sound.

[DAW plugins](../../plugin.md) · [`readTake()`](./src/sound.ts)
