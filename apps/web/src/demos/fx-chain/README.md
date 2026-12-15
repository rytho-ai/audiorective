# FX Chain

A live pedalboard and offline export engine — ten reorderable inserts, two sends, a compressor, and an always-on limiter. Built with [`@audiorective/effects`](../../../../../packages/effects). Lives at `/showroom/fx-chain` on the site.

```bash
pnpm --filter @audiorective/web dev
# then open /showroom/fx-chain
```

Press **Play** to loop the drum stems, or hit the pads to trigger drum sounds. The engine will start on the first gesture (powered by `EngineProvider`'s `autoStart`). The board starts with Filter, Delay and Reverb on. Each pedal has two knobs (drag up/down or use the arrow keys), an On/Off footswitch, and **←** / **→** to change its place in the chain; **+ Add pedal** brings in the rest (grouped Tone / Drive / Motion / Space / Dynamics) and **×** takes one off. Hit **Export** to render and download the result as a WAV file.

## What it demonstrates

1. **Wet-fader bypass** — every insert has a `wet` fader that crossfades dry against the effect, and a pedal's footswitch just writes it (1 for inserts, 0.5 for sends). At `wet = 0` the effect is bypassed yet stays connected, so effects never disconnect. All ten inserts start at 0, so the dry sound is unchanged until a pedal is on. `audio/fxParams.ts` maps each pedal to its wet and two knob params:

   ```ts
   vibrato: { kind: "insert", wet: (c) => c.inserts.vibrato.params.wet, a: (c) => c.inserts.vibrato.params.rate, b: (c) => c.inserts.vibrato.params.depth, on: 1 },
   ```

   **Reordering is real.** The graph edges come from `FxChainOptions.order`, so moving a pedal rebuilds the chain in the new order (the same rebuild-with-settings-kept path as the engine switch, `engine.setOrder`), and `compensate: true` keeps the latencies aligned. Delay and reverb are sends: they run in parallel and rejoin before the compressor, so they sit in a fixed "Sends · master" section with no reorder buttons. Add and remove only change `wet`, so they never interrupt the sound; a newly added insert appears at its slot in the current order.

2. **Engine switch and latency tracking** — the pitch shifter has two engines (granular and stretch). The pitch-shift pedal switches between them live and the panel shows one total path latency, computed from the graph's `arrivalOf` call. Switching engines rebuilds the entire chain while preserving every other setting, and Plugin Delay Compensation (`compensate: true` in `defineGraph`) keeps the send returns aligned:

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

3. **More effects, one board** — Equalizer, BitCrusher, AutoWah, Vibrato and FeedbackDelay sit beside the originals. Reverb gets a tone knob from a `Filter` on its return, and the limiter stays always on as the safety stage (it has no pedal).

4. **Offline export with the same class** — "Export 4 bars" calls `renderOffline` with an `OfflineAudioContext`, feeds it the same `FxChain` class running the live demo, renders the pad pattern through all settings and the current order, and encodes the result to WAV in the browser with no server round-trip:

   ```ts
   export async function exportBars(bars: number, bpm: number, settings: ChainSettings, loop: AudioBuffer | null): Promise<Blob> {
     const buffer = await renderOffline({ seconds: (bars * 4 * 60) / bpm + 1 }, async (ctx) => {
       const chain = new FxChain(ctx, { kit: createDrumKit(ctx), loop, pitchEngine: settings.engine, order: settings.order });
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

| Path                       | Role                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `audio/FxChain.ts`         | Headless FX processor — inserts, sends, compressor, limiter, and the whole signal graph                                   |
| `audio/engine.ts`          | `createEngine` + `createEngineContext` — owns the AudioContext and engine-toggle logic                                    |
| `audio/exportBars.ts`      | `exportBars` function and settings serialization; calls `renderOffline`                                                   |
| `audio/impulseResponse.ts` | Procedurally generated reverb IR (exponential noise decay, no asset)                                                      |
| `audio/wavEncode.ts`       | Browser WAV encoder for the export output                                                                                 |
| `FxChainApp.tsx`           | Astro island entry — mounts the app on `/showroom/fx-chain`                                                               |
| `audio/fxParams.ts`        | Per-pedal binding: wet, the two knob params, and the "on" level                                                           |
| `ui/`                      | Pedalboard UI (`App`, `Pedal`, `Knob`, `AddMenu`, `EngineSwitch`, `pedals.ts` ranges) reading the chain via `useEngine()` |

## Tests

```bash
pnpm --filter @audiorective/web test -- --run tests/fx-chain
```

The headless `FxChain` constructs against an `OfflineAudioContext`, renders one bar of the pad pattern, and asserts that the output is non-silent, stays under the limiter threshold, that setting every insert's `wet` to 0 reproduces the dry sum within `< 1e-3` mean absolute difference over a subsampled window, that each new insert at wet 0 equals dry (and changes the sound at wet 1), that `readSettings`/`applySettings` round-trip every effect, and that a reordered chain renders with its settings kept.

## Deliberately out of scope

The delay has no tempo sync — `PingPongDelay.delayTime` is always in seconds; the app or a higher-level scheduler converts beats to durations. The `Compressor` and `Limiter` are plain feedforward dynamics with no modelled-hardware presets (VCA, FET, opto modes). Both are design constraints owned by the effects package, not specific to this demo.

Effects guide: [`docs/effects.md`](../../../../../docs/effects.md)
