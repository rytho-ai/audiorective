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

The stretch engine realises the requested `pitch` only to within a fraction of its analysis bin, `1 / blockMs` wide, and the error shrinks with a longer block. Choose `blockMs` by tolerance: 40 ms is enough for a few tens of cents, and a held, nearly pure tone needs 80 ms. Each extra 40 ms of block is 40 ms more delay in a live monitor. `packages/effects/tests/pitchShiftStretchAccuracy.browser.test.ts` pins the error per block.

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
