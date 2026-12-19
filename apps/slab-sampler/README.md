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

The [engine](./src/engine/engine.ts) uses Audiorective’s `PadBank` for playback. [Bus routing](./src/engine/buses.ts) combines `Channel`, `SendBus` and `EffectChain`. [SkipBack](./src/engine/capture.ts) feeds `AudioRecorder` chunks into `RollingAudioBuffer`. The app chooses which bars to save.

## Patterns to Explore

### Recover a riff after playing it

Pass each stereo chunk to `history.write(chunk)`. Slab keeps 40 seconds and snaps the end to a captured downbeat. For two bars, `history.read(end - 2 * barFrames, end)` copies exactly that range or returns `null` if any part is missing. Recording continues during the copy.

[Keep recent audio](../../docs/recorder.md#keep-recent-audio) · [`SkipBack`](./src/engine/capture.ts)

### Find slice points in a drum loop

For equal slices, copy each channel over the same frame interval. Slab’s `detectOnsets` instead compares short energy windows to find attacks without downloading a model. Follow it when a slice must start on the hit.

[Audio samples](../../docs/core-pcm.md) · [`detectOnsets()`](./src/engine/chop.ts)

### Restore a kit and its performance

Use `PadBank.assign` to replace a sound and `configure` to set its choke group. Pass `group: null` to clear a previous group. Slab pairs stored rows with pads by position and checks each ID as it goes. To reject a mismatched kit before changing any sound, validate the count and every ID in order first.

[Pad banks](../../docs/pads.md#pad-bank) · [`Performer.restore()`](./src/engine/performer.ts) · [`restorePads()`](./src/engine/project.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/slab-sampler dev
```

[Open locally](http://127.0.0.1:5397/) · [Development and testing](./DEVELOPMENT.md)
