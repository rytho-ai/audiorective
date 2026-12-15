---
title: "Effects: Pitch and Time"
---

Shift pitch live, or stretch audio offline without changing its pitch.

## PitchShift engines

`PitchShift` has one param, `pitch` in semitones, over two engines chosen with `engine`. `"granular"` (default) is two crossfaded delay lines of native nodes: it needs no setup, works offline and has a fixed latency of half `windowSize`. `"stretch"` is Signalsmith Stretch, a WASM worklet with formant handling. It needs the optional peer `signalsmith-stretch` and is silent until `ready`. `pitch` is a plain `Param`, not a `SchedulableParam`: set `pitch.value` from the main thread, and do not expect ramps on it.

```typescript
import { PitchShift } from "@audiorective/effects";

// low-latency, for a tight pad chain
const pad = new PitchShift(ctx, { engine: "granular", pitch: 7, windowSize: 0.02 });

// quality, for a one-shot export
const stretch = new PitchShift(ctx, { engine: "stretch", pitch: -5, stretch: { blockMs: 80 } });
await stretch.ready;
console.log(stretch.latency.value); // samples, known only after `ready`
```

### Stretch accuracy

The stretch engine realises the requested `pitch` only to within a fraction of its analysis bin, which is `1 / blockMs` wide (25 Hz at 40 ms, 12.5 Hz at 80 ms). The error shrinks with a longer block.

Error in cents (realised minus requested, so positive means sharp) of a 266 Hz tone shifted through `PitchShift`, offline at 48 kHz. "Harmonic" is 24 partials at 1/h:

| `blockMs` | latency | sine +30 c | sine -50 c | harmonic +30 c | harmonic -50 c |
| --------- | ------- | ---------- | ---------- | -------------- | -------------- |
| 20        | 20 ms   | -1.8       | +35.0      | -0.7           | +26.0          |
| 40        | 40 ms   | +0.5       | +26.2      | +0.9           | +25.9          |
| 80        | 80 ms   | +6.6       | +5.2       | +6.7           | +5.0           |

A -50 cent request at 40 ms lands near -24 cents: half corrected. Over fundamentals of 130, 196, 266, 330 and 440 Hz and eight shifts from 0.3 to 3.4 semitones, up and down, the typical and worst absolute error per block, in cents, is:

| `blockMs` | sine, mean / max | harmonic, mean / max |
| --------- | ---------------- | -------------------- |
| 20        | 27.9 / 102.3     | 33.8 / 127.0         |
| 30        | 19.5 / 74.2      | 24.2 / 121.7         |
| 40        | 14.9 / 54.0      | 16.2 / 57.0          |
| 60        | 9.9 / 34.8       | 9.6 / 30.9           |
| 80        | 6.8 / 27.0       | 6.8 / 26.7           |
| 120       | 5.6 / 19.4       | 5.6 / 18.6           |

Choose `blockMs` by tolerance: 40 ms is enough for a few tens of cents, and each extra 40 ms of block is 40 ms more delay in a live monitor. A held, nearly pure tone needs 80 ms. `packages/effects/tests/pitchShiftStretchAccuracy.browser.test.ts` pins the 266 Hz table, and `VITE_ACCURACY_SWEEP=<blockMs>:<sine|harmonic>` runs the sweep.

## TimeStretch

`TimeStretch` renders pitch-preserving duration and timing changes: an `AudioBuffer` in, an `AudioBuffer` out. Import `@audiorective/effects/time-stretch` to avoid loading the live effects. Choose the engine at `load`:

- **Signalsmith** (default, MIT): `await TimeStretch.load()`. It needs the optional peer `signalsmith-stretch` and no WASM file.
- **Rubber Band** (GPL): `await TimeStretch.load({ wasmUrl })`. The package ships no Rubber Band WASM; you host a `rubberband-wasm3.3` C-ABI build and pass its URL.

The Signalsmith engine does not limit its output, so a full-scale input can come back peaking above 1. Lower the gain (a `-3 dB` `GainNode` or a `Limiter`) before you play or encode the result at full scale.

```typescript
import { TimeStretch } from "@audiorective/effects/time-stretch";

const stretch = await TimeStretch.load(); // Signalsmith; Rubber Band: load({ wasmUrl: "/wasm/rubberband.wasm" })
try {
  // a 92 BPM loop at project tempo 120: ratio = fromBpm / toBpm
  const stretched = await stretch.process(loop, { ratio: 92 / 120, loop: true, signal });
  source.buffer = stretched;
  source.loop = true;
} finally {
  stretch.dispose();
}
```

`ratio` is output length divided by input length, so a tempo change from `fromBpm` to `toBpm` is `ratio = fromBpm / toBpm`. `loop: true` treats the input as one loop cycle, and `anchors` move transients locally; both are described on `TimeStretchOptions`. Every cancellation rejects with an `AbortError`, so `if (error.name === "AbortError") return;` is the whole cancellation check.

Where a stretcher plugs in:

- A DAW clip edit: [pitch-preserving clip stretch](./daw-arrange.md#pitch-preserving-clip-stretch).
- Audio that another DAW stretched: [stretched audio from another DAW](./daw-arrange.md#stretched-audio-from-another-daw).
- A `WavePlayer`: [WavePlayer composition](./player.md#compose-offline-stretch-and-a-selector).
