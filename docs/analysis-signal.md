---
title: "Analysis: Loudness, Pitch and Live Meters"
---

Measure the signal itself: a spectrum, loudness, the pitch of one voice, and meters that read a node while it plays.

For an LED, a moving speaker or a signal level at each effect, use [core meters](./core-processors.md#meter-and-createmeter). Call `engine.meter(target)` with an engine or `createMeter(ctx, target)` with an existing audio context. Await `meter.ready`, read `meter.rms` for signal strength or `meter.peak` for transients, then call `meter.dispose()` when the display closes. For perceived loudness over time, use `LiveLoudness` below.

## Spectrum

`measureSpectrogram` turns a whole signal into a spectrogram, and `fft` transforms one frame. `createStft` and `melFilterbank` build your own front end. They are pure TypeScript, synchronous and free of DOM, so they run in a Worker or in Node. Run a long file in a Worker.

```typescript
import { fft, measureSpectrogram, windowFunction } from "@audiorective/analysis/dsp";

declare const decoded: import("@audiorective/core").PCMData;

// One frame: real input, a power-of-two length from 2 to 65536, no scaling. Apply a window yourself.
const frame = new Float32Array(1024);
const window = windowFunction("hann", 1024);
for (let i = 0; i < frame.length; i++) frame[i] = Math.sin((2 * Math.PI * 64 * i) / 1024) * window[i]!;
const { real, imag, magnitude } = fft(frame); // bins 0 ... 512, so 513 values each
console.log(real.length, imag.length, magnitude.length); // bin k is at k * sampleRate / 1024 hertz

// A whole signal: a mel spectrogram in decibels, one row per frame.
const { frames, bins, data, times, frequencies } = measureSpectrogram(decoded, { fftSize: 2048, hop: 512, scale: "mel", melBands: 96, maxHz: 12000 });
console.log(frames, bins, data[3 * bins + 10], times[3], frequencies[10]); // value of frame 3, band 10, with its time and centre frequency
```

## Loudness

`measureLoudness(audio)` measures integrated loudness, true peak and sample peak as ITU-R BS.1770-4 defines them. `loudnessAnalyzer` is the same measurement as an `Analyzer<"loudness">`, so loudness is requested like any kind and a server can answer it through `httpAnalyzer("loudness", ...)`. A true peak above 0 dBTP means the signal clips between samples even when no sample does.

```typescript
import { loudnessAnalyzer, measureLoudness } from "@audiorective/analysis/loudness";

declare const mix: import("@audiorective/core").PCMData;

const { integratedLUFS, truePeakDbTP, samplePeakDbFS } = measureLoudness(mix);
const same = await loudnessAnalyzer(mix); // the measurement through the gate
console.log(integratedLUFS, truePeakDbTP, samplePeakDbFS, same.integratedLUFS);
```

### Loudness in a Worker (a recipe)

`measureLoudness` is one synchronous call, so an hour-long file blocks the thread that runs it. `PCMData` is plain `Float32Array`s, so run the call in a Worker and transfer the channels instead of copying them:

```typescript
// loudness.worker.ts
import { measureLoudness } from "@audiorective/analysis/loudness";
import type { PCMData } from "@audiorective/core";

self.onmessage = (event: MessageEvent<{ id: number; audio: PCMData }>) => {
  const { id, audio } = event.data;
  (self as unknown as Worker).postMessage({ id, result: measureLoudness(audio) });
};
```

```typescript
// main thread
import type { LoudnessResult } from "@audiorective/analysis";
import type { PCMData } from "@audiorective/core";

const worker = new Worker(new URL("./loudness.worker.ts", import.meta.url), { type: "module" });
let nextId = 1;

function measureInWorker(audio: PCMData): Promise<LoudnessResult> {
  const id = nextId++;
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent<{ id: number; result: LoudnessResult }>) => {
      if (event.data.id !== id) return;
      worker.removeEventListener("message", onMessage);
      resolve(event.data.result);
    };
    worker.addEventListener("message", onMessage);
    // an AudioBuffer's channels cannot be transferred: copy them first (`pcmFromAudioBuffer(buffer)` then `.slice()` each channel)
    worker.postMessage(
      { id, audio },
      audio.channels.map((channel) => channel.buffer),
    );
  });
}
```

Transferring detaches the arrays on the calling side, so keep a copy if you still need the audio. The same shape runs `measureSpectrogram` and `fitBeatGrid`.

## Pitch

`dspPitchAnalyzer` follows the fundamental frequency (F0) of one voice or instrument over time. `LivePitch` is the same detector as a tuner on a live `AudioNode`. Neither needs a model. Both read one sound at a time: a chord or a full mix has no single pitch, and no setting makes them read one.

| You want                                                | Use                                                                          |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A tuner or a pitch readout from a microphone or a node  | `LivePitch`: `cells.reading` is `{ voiced, hz, note, midi, cents, clarity }` |
| The pitch curve of a recording (a melody line, a vocal) | `dspPitchAnalyzer()`: `frames` of `{ time, hz, clarity }`                    |
| A hummed tune as MIDI notes                             | the curve, then `noteFromHz` per frame and your own segmentation             |

`hz` is `null` for an unvoiced frame. `clarity` is given for every frame, so you can apply your own threshold.

```typescript
import { dspPitchAnalyzer, noteFromHz } from "@audiorective/analysis/pitch";

declare const take: import("@audiorective/core").PCMData; // a mono vocal, any sample rate

const analyze = dspPitchAnalyzer({ minHz: 70, maxHz: 1200 }); // a voice: a shorter window, no need to look above D6
const { frames, medianHz, voicedRatio } = await analyze(take);
const sung = frames.filter((frame) => frame.hz !== null && frame.clarity > 0.9);
console.log(medianHz, voicedRatio, sung[0] && noteFromHz(sung[0].hz!)); // e.g. 220.4 0.62 { midi: 57, note: "A3", cents: 3.1 }
```

### How it works, and the window you pay for

A frame is `2.25 / minHz` seconds long, and that window is also the latency of the live reading: 75 ms at the default 30 Hz, 32 ms at `minHz: 70`. A pitch below `minHz` reads an octave or more too high, and a pitch above `maxHz` is not looked for. Set `minHz` just below the lowest note you expect.

### Accuracy

The tests use synthetic tones only. A sine and a plucked string read within 1 cent, harder tones (a weak or missing fundamental, a sawtooth) within 3 cents, and a glide within 5 cents. Silence and white noise read as unvoiced. Judge a tuner with your own recordings.

### Limits

- **One sound at a time.** A chord gives whichever period dominates, and a mix gives the bass or the loudest voice. Separate the source first.
- **A louder layer an octave below wins**, and its `clarity` stays high. Clarity says how periodic the sound is, not that it is the pitch you meant.
- **Isolated octave errors** are removed by `smoothing` (default 5 frames).

### Live pitch

`LivePitch(context, options?)` is a pass-through tap like `LiveLoudness`. Wire `source → tuner.input`, then `tuner.output → destination`, or nothing: a dead-end branch keeps measuring, which is the usual way to add a tuner to a microphone you already play. `cells.reading` is a tracked cell.

```typescript
import { effect } from "@audiorective/core";
import { LivePitch } from "@audiorective/analysis/live";

declare const ctx: AudioContext;
declare const guitar: MediaStreamAudioSourceNode; // the microphone or the instrument input

const tuner = new LivePitch(ctx, { minHz: 70 }); // a guitar's low E is 82 Hz: a 32 ms window
await tuner.ready; // the worklet loads asynchronously; nothing is read until then
guitar.connect(tuner.input); // a dead end: no output needed

effect(() => {
  const reading = tuner.cells.reading.value; // reactive, up to 100 times a second
  // `voiced` narrows the reading: in this branch `note`, `cents` and `hz` are plain values, not `| null`
  console.log(
    reading.voiced
      ? `${reading.note} ${reading.cents.toFixed(0)} c (${reading.hz.toFixed(1)} Hz, clarity ${reading.clarity.toFixed(2)})`
      : "no pitch",
  );
});
```

`cells.reading` holds a `LivePitchReading`, a `PitchReading` plus `time`. After `if (reading.voiced)`, the fields `hz`, `midi`, `note` and `cents` are plain values, not `| null`.

`time` is in context time, the clock of `ctx.currentTime`. It is when the sound entered the tap, not when it is heard. To draw a reading where it is heard, keep it in context time and convert only at the end with `engine.time` (see [Page time and audio time](./core-time.md#page-time-and-audio-time-enginetime)). `tuner.detectionLatency` is the longest a sound waits before a reading reports it.

```typescript
import { effect } from "@audiorective/core";
import { LivePitch } from "@audiorective/analysis/live";

declare const ctx: AudioContext;
declare const voice: MediaStreamAudioSourceNode;

const tuner = new LivePitch(ctx, { minHz: 70, hold: 0 }); // a corrector or a measurement wants hold: 0, a display a longer one
await tuner.ready;
voice.connect(tuner.input);

const curve: { time: number; hz: number | null }[] = []; // the pitch curve of the take, on the audio clock
effect(() => {
  const reading = tuner.cells.reading.value;
  curve.push({ time: reading.time, hz: reading.hz });
});
// The readout of "how late is this": the longest delay from a sound to its reading, in seconds. No calibration run needed.
console.log(`detection ${(tuner.detectionLatency * 1000).toFixed(0)} ms (window ${tuner.window * 1000} ms, hop ${tuner.hop * 1000} ms)`);
```

`cells.reading` changes only when a pitch field changes, so a steady synthesized tone pushes no new reading. To get a value on every tick, poll `cells.reading.value` on your own clock. Use a longer `hold` for a display and `hold: 0` for a pitch corrector or a measurement. In an offline graph, `await tuner.ready` before `startRendering()`.

## Live analysis

`LiveAnalyzer` is the realtime tap for drawing a spectrum or a waveform. Wire it between a source and the destination, then read it every frame. It is not an `Analyzer<K>`: that socket resolves a result once from finished audio, while `LiveAnalyzer` is polled and has no result type.

```typescript
const analyser = new LiveAnalyzer(ctx, { fftSize: 256 });
synth.output.connect(analyser.input);
analyser.output.connect(ctx.destination);

const bins = analyser.createFrequencyBuffer();
// each render frame (ticker / requestAnimationFrame / useFrame):
analyser.readFrequencies(bins); // bins[i] = 0–255
```

`LivePitch` (a tuner reading) and `LiveLoudness` are the other taps: see [Live pitch](#live-pitch) and [Live loudness](#live-loudness).

**Live analyzer data is not reactive.** Poll it from your render loop, not from an `effect()` or `useValue()`. See [pixijs.md](./pixijs.md) for the `effect`-versus-render-loop decision in a full app.

## Live loudness

`LiveLoudness` is the realtime form of `measureLoudness`. It is a pass-through tap that reports momentary, short-term and integrated loudness and the true peak while audio plays.

```typescript
import { effect } from "@audiorective/core";
import { LiveLoudness } from "@audiorective/analysis/live";

declare const ctx: AudioContext;
declare const master: GainNode;

const meter = new LiveLoudness(ctx);
await meter.ready; // the worklet loads asynchronously; audio passes through unmetered until then
master.connect(meter.input);
meter.output.connect(ctx.destination);

effect(() => {
  const { momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP } = meter.cells.levels.value; // reactive, about 10 times a second
  console.log(momentaryLUFS, shortTermLUFS, integratedLUFS, truePeakDbTP);
});

meter.reset(); // start a new measurement: integrated and true peak begin again
```

`cells.levels` is a tracked cell, so read it from an `effect`, `subscribe` or `useValue`. It needs no render-loop polling.
