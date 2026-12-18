# Slab Sampler

Play a bank of samples and turn a spontaneous rhythm into a new sound. Press **1** to play the first pad, **B** to reverse the selected sample, then **1** again. Use the other rows of keys to explore all sixteen pads.

[Open Slab Sampler](https://audiorective-showroom.vercel.app/showroom/apps/slab-sampler/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![A sampler with sixteen pads and a tilted display](../web/public/showroom/thumbs/app-slab-sampler.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages              | Role in Slab Sampler                                   |
| --------------------- | ------------------------------------------------------ |
| `core`, `pads`        | Play banks of samples and manage the master output.    |
| `clock`               | Schedule pad patterns against the transport.           |
| `effects`, `analysis` | Route pads through effects buses and measure loudness. |
| `recorder`            | Capture the mix for skip-back and resampling.          |
| `mcp`                 | Let an agent trigger pads and inspect the sampler.     |

## How it works

**Pad trigger → sample bank → effects buses → mix capture**

The [engine](./src/engine/engine.ts) uses Audiorective’s `PadBank` for playback. [Bus routing](./src/engine/buses.ts) combines `Channel`, `SendBus` and `EffectChain`. [SkipBack](./src/engine/capture.ts) uses `AudioRecorder` to keep recent audio available even when the player starts recording late.

## Patterns to Explore

### Recover a riff after playing it

A rolling buffer keeps the latest 40 seconds of audio. When a useful phrase happens before the player presses Record, the sampler can turn that recent audio into a sample.

[`SkipBack`](./src/engine/capture.ts) · [Keep recent audio](../../docs/recorder.md#keep-recent-audio)

### Find slice points in a drum loop

Equal divisions can cut through a drum hit. The automatic chopper looks for sudden attacks within the selected range so a pad can start on a transient.

[`detectOnsets()`](./src/engine/chop.ts) · [Audio samples](../../docs/core-pcm.md)

### Restore a kit and its performance

A saved project pairs pad settings with sample data. Restoring the pads reconnects each sound to its bank and key so the stored patterns can trigger the intended kit.

[`restorePads()`](./src/engine/project.ts) · [Pad banks](../../docs/pads.md#pad-bank)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/slab-sampler dev
```

[Open locally](http://127.0.0.1:5397/) · [Development and testing](./DEVELOPMENT.md)
