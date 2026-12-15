# FX Chain

A live effects processor and offline export engine — five inserts, two sends, compression, and a limiter. Built with [`@audiorective/effects`](../../../../../packages/effects). Lives at `/showroom/fx-chain` on the site.

```bash
pnpm --filter @audiorective/web dev
# then open /showroom/fx-chain
```

Press **Play** to loop the drum stems, or hit the pads to trigger drum sounds. The engine will start on the first gesture (powered by `EngineProvider`'s `autoStart`). Use the sliders to shape the sound through the effects chain, then hit **Export** to render and download the result as a WAV file.

## What it demonstrates

1. **Wet-fader bypass** — every insert has a `wet` fader that crossfades dry against the effect. At `wet = 0`, the effect is fully bypassed, yet the effect stays connected in the graph, showing that effects don't disconnect:

   ```ts
   {
     title: "Filter",
     pick: (c) => ({
       sliders: [
         wet(c.inserts.filter.params.wet),
         { label: "Frequency", param: c.inserts.filter.params.frequency, min: 20, max: 20000, step: 10 },
       ],
     }),
   }
   ```

2. **Engine switch and latency tracking** — the pitch shifter has two engines (granular and stretch). The page plays the granular one and shows one total path latency, computed from the graph's `arrivalOf` call; `audio/engine.ts` can switch engines live (the tests cover it). Switching engines rebuilds the entire chain while preserving every other setting, and Plugin Delay Compensation (`compensate: true` in `defineGraph`) keeps the send returns aligned:

   ```ts
   const switchTo = async (pitchEngine: PitchShiftEngine) => {
     const old = chain.value;
     const settings = readSettings(old);
     const next = build(pitchEngine, old.deck.buffer);
     await next.ready;
     applySettings(next, settings);
     old.dispose();
     chain.value = next;
   };
   ```

3. **Reduction meters** — the Compressor and Limiter each expose `cells.reduction`, a real-time gain-reduction readout that animates as audio is compressed:

   ```ts
   const reduction = useValue(chain.compressor.cells.reduction); // drawn as a bar under the threshold slider
   ```

4. **Offline export with the same class** — "Export 4 bars" calls `renderOffline` with an `OfflineAudioContext`, feeds it the same `FxChain` class running the live demo, renders the pad pattern through all settings, and encodes the result to WAV in the browser with no server round-trip:

   ```ts
   export async function exportBars(bars: number, bpm: number, settings: ChainSettings, loop: AudioBuffer | null): Promise<Blob> {
     const buffer = await renderOffline({ seconds: (bars * 4 * 60) / bpm + 1 }, async (ctx) => {
       const chain = new FxChain(ctx, { kit: createDrumKit(ctx), loop, pitchEngine: settings.engine });
       await chain.ready;
       applySettings(chain, settings);
       chain.scheduleBars(bars, bpm, 0);
     });
     return encodeWav(buffer);
   }
   ```

5. **Graph readout from snapshot** — a small table lists every node's latency and arrival time, plus all edges that needed compensation. The readout reads the graph's last solve via `snapshot()` and computes total path latency from `arrivalOf(limiter)`:

   ```ts
   const refresh = () => {
     setSnapshot(chain.graph.snapshot());
     setTotalLatency(chain.graph.arrivalOf(chain.limiter));
   };
   ```

## Structure

| Path                       | Role                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `audio/FxChain.ts`         | Headless FX processor — inserts, sends, compressor, limiter, and the whole signal graph |
| `audio/engine.ts`          | `createEngine` + `createEngineContext` — owns the AudioContext and engine-toggle logic  |
| `audio/exportBars.ts`      | `exportBars` function and settings serialization; calls `renderOffline`                 |
| `audio/impulseResponse.ts` | Procedurally generated reverb IR (exponential noise decay, no asset)                    |
| `audio/wavEncode.ts`       | Browser WAV encoder for the export output                                               |
| `FxChainApp.tsx`           | Astro island entry — mounts the app on `/showroom/fx-chain`                             |
| `ui/`                      | React observer layer, reading the chain via `useEngine()`                               |

## Tests

```bash
pnpm --filter @audiorective/web test -- --run tests/fx-chain
```

The headless `FxChain` constructs against an `OfflineAudioContext`, renders one bar of the pad pattern, and asserts that the output is non-silent, stays under the limiter threshold, and that setting every insert's `wet` to 0 reproduces the dry sum within `< 1e-3` mean absolute difference over a subsampled window.

## Deliberately out of scope

The delay has no tempo sync — `PingPongDelay.delayTime` is always in seconds; the app or a higher-level scheduler converts beats to durations. The `Compressor` and `Limiter` are plain feedforward dynamics with no modelled-hardware presets (VCA, FET, opto modes). Both are design constraints owned by the effects package, not specific to this demo.

Effects guide: [`docs/effects.md`](../../../../../docs/effects.md)
