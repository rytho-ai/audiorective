---
title: Rendering, PCM and WAV
---

Render a graph faster than real time, then summarize, resample or save the result. Everything on this page except `renderOffline` works without Web Audio, so it also runs in plain Node.js.

## `renderOffline`

Renders a graph to an `AudioBuffer` through an `OfflineAudioContext`. `setup` may be async — await any processor's `ready` inside it before returning.

```typescript
import { renderOffline, Sampler, loadAudioBuffer } from "@audiorective/core";

const rendered: AudioBuffer = await renderOffline({ seconds: 8, channels: 2, sampleRate: 44100 }, async (ctx) => {
  const kick = new Sampler(ctx, { sound: await loadAudioBuffer(ctx, "/kick.wav") });
  kick.connect(ctx.destination);
  for (let beat = 0; beat < 16; beat++) kick.trigger({ when: beat * 0.5 });
});
// `rendered` is an AudioBuffer (decoded PCM), not file bytes. Play it, pass it to a PadBank pad, or encode it yourself.
```

The same call synthesizes a sample: build an oscillator or noise burst with a gain envelope in `setup`, render a fraction of a second, and use the returned `AudioBuffer` as a `PadBank` pad or `Sampler` sound, with no file to decode.

`Sampler`, `BufferPlayer`, and every `@audiorective/effects` processor accept a `BaseAudioContext`, so the same classes run live and offline.

A graph driven by a `@audiorective/clock` `Clock` needs its ticks driven in step with the render — use that package's `renderTimeline`, which wraps `renderOffline`. See [`docs/clock.md`](./clock-advanced.md#rendering-offline--rendertimeline).

## PCM peak summaries

`@audiorective/core/peaks` is a pure PCM entry for browsers, Node.js, and Workers. It imports no audio-runtime implementation and creates no nodes or DOM. It exports `summarizePeaks`, `peakFrameRange` and `PeakSummary`, and only the entry does: the root does not. `PCMData`, which they take, is exported from the root.

```typescript
import type { PCMData } from "@audiorective/core";
import { summarizePeaks, peakFrameRange } from "@audiorective/core/peaks";

const pcm: PCMData = {
  channels: [Float32Array.of(0.25, 0.75, 0.5)],
  sampleRate: 48000,
};
const summary = summarizePeaks(pcm, { framesPerPeak: 2 });
// summary.min: [0.25, 0.5]; summary.max: [0.75, 0.5]
const tail = peakFrameRange(summary, 1);
// { startFrame: 2, endFrame: 3, startTime: 2 / 48000, endTime: 3 / 48000 }
```

`PCMData` has readonly `channels: readonly Float32Array[]` and `sampleRate: number`. Channels must have equal lengths and finite samples, with at least one channel and a finite positive sample rate. Equally empty channels are valid.

`summarizePeaks(pcm, { framesPerPeak? })` uses **source frames per bin**, defaulting to `128`; the option must be a positive safe integer. Each bin merges the true minimum and maximum across all supplied channels, and holds their root-mean-square (`rms`). Channels are not summed. It preserves DC offsets and amplitudes outside ±1, without clipping, zero-baseline expansion or display normalization. It creates `Math.ceil(frameCount / framesPerPeak)` bins, including the full final partial bin, and never changes the source arrays.

`PeakSummary` has readonly fields `min: Float32Array`, `max: Float32Array`, `rms: Float32Array`, `sampleRate`, `frameCount`, `framesPerPeak`, and `duration` (`frameCount / sampleRate`). Empty input produces empty `min`, `max` and `rms` arrays and duration zero. `rms[i]` is the square root of the mean of the squared samples of every channel in bin `i` (linear, never above the bin's largest magnitude). Draw it as a second, inner band inside `min`/`max`: the extrema of a loud master sit near full scale in every bin and draw as a flat wall, while the RMS keeps the shape (a sine reads 0.707 of its peak, a full-scale square 1). Readonly fields do not freeze typed-array elements; treat shared summaries as read-only.

For a waveform coloured by frequency band, see [Frequency-coloured waveform](effects.md#frequency-coloured-waveform): split offline with the isolator recipe, then summarise each band.

`peakFrameRange(summary, index)` returns a half-open `[startFrame, endFrame)` range and its `startTime`/`endTime` in seconds. Coordinates are local to the supplied PCM, including a channel created with `subarray`; the final range ends at `frameCount`. Indices must identify existing bins. It stays a primitive because the last bin is usually short and its end must clamp to `frameCount`, which hand-written index arithmetic gets wrong. Source offsets, source/output edit mapping, cache lifetime and rendering density belong to callers.

### Encode WAV

`encodeWav(pcm, { bitDepth? })` returns a `Blob` (`audio/wav`) of any `PCMData`. It is pure like `summarizePeaks` (browsers, Node.js, workers) and exported from the root only. `bitDepth` is `16` (default, signed integer), `24` (signed integer) or `32` (IEEE float, format 3, every sample kept as is). Integer depths clamp to [-1, 1] and add no dither. Samples are interleaved little-endian after a 44-byte header, for any channel count; with more than two channels no speaker mask is written. A sample rate that is not an integer rounds to the nearest. `encodeWavBytes(pcm, options)` returns the same file as a `Uint8Array` for Node.js, workers and archives.

```typescript
import { encodeWav } from "@audiorective/core";

if (result.status === "rendered") {
  const url = URL.createObjectURL(encodeWav(result.audio, { bitDepth: 24 })); // result from renderMixRange or renderSession
  Object.assign(document.createElement("a"), { href: url, download: "bounce.wav" }).click();
}
```

A WAV file holds under 4 GiB of samples; longer audio throws and must be split.

#### A long recording, written in pieces

`encodeWav` needs the whole take as float PCM in memory: an hour of stereo at 48 kHz is about 1.4 GB. For a long capture, write the file in pieces. `encodeWavData(pcm, { bitDepth? })` returns one chunk's interleaved samples with no header, converted exactly as `encodeWavBytes` converts them; `encodeWavHeader(format, frames)` returns the 44-byte header for the total, with `format` = `{ sampleRate, channelCount, bitDepth? }` (`bitDepth` defaults to `16`). The header first, then every chunk in order, is byte for byte the file `encodeWavBytes` would write for the same samples. Both are pure and exported from the root.

```typescript
import { encodeWavData, encodeWavHeader } from "@audiorective/core";
import { AudioRecorder } from "@audiorective/recorder";

declare const context: AudioContext;
declare const master: AudioNode; // what you record: a bus, the master, a microphone

const recorder = new AudioRecorder(context, { channels: 2 });
master.connect(recorder.input);

const format = { sampleRate: context.sampleRate, channelCount: 2, bitDepth: 16 } as const;
const maxFrames = Math.floor((0xffffffff - 36) / ((format.channelCount * format.bitDepth) / 8)); // under 4 GiB, about 6 h here
const parts: Blob[] = [];
let frames = 0;

const recording = recorder.record({
  onChunk: (chunk) => {
    parts.push(new Blob([encodeWavData({ sampleRate: format.sampleRate, channels: chunk.channels }, format)]));
    frames += chunk.channels[0]!.length;
    if (frames > maxFrames - format.sampleRate) void recorder.stop({ result: "span" }); // stop a second before the limit
  },
});

// From the Stop button:
await recorder.stop({ result: "span" });
await recording;
const file = new Blob([encodeWavHeader(format, frames), ...parts], { type: "audio/wav" });
```

Each chunk becomes a `Blob` as it arrives, so the browser can keep the bytes out of the JavaScript heap; nothing holds float PCM. To write straight to a file instead (the File System Access API's `createWritable()`), write `encodeWavHeader(format, 0)` first as a placeholder, append each chunk, and at Stop write the real header at position 0 (`writable.write({ type: "write", position: 0, data: encodeWavHeader(format, frames) })`) before `close()`. The header counts the pad byte RIFF requires after an odd-sized data chunk, so when `frames * channelCount * bitDepth / 8` is odd (only 24-bit audio with an odd sample count) append one zero byte after the last chunk. A frame count past the 4 GiB limit throws the same error as `encodeWav`. See [Long takes](./recorder.md#long-takes) for the recorder side.

### Resample PCM

`resamplePCM(pcm, targetRate, { quality? })` returns `PCMData` at `targetRate`, pure like `encodeWav` (browsers, Node.js, workers; root entry). It is a polyphase Kaiser-windowed sinc, not the browser's linear resampler: content above `min(source, target) / 2` is removed, and a tone below the cutoff keeps its level within 0.1 dB with THD+N under -80 dB. Output sample `n` is the input at time `n / targetRate`, so frame 0 stays frame 0 and a click at input time `t` lands at `round(t * targetRate)`; the length is `round(frames * targetRate / sampleRate)`. The signal beyond both ends counts as silence. Equal rates return a copy. `quality` is `"standard"` (default, 32 zero crossings per side, about -90 dB), `"high"` (64) or `"fast"` (12, for previews). A 4-minute stereo 44.1 kHz file to 48 kHz takes about 2 s in Node (`"high"` about 4 s); run longer material in a worker.

| Error                                                                        | Fix                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------- |
| `summarizePeaks: sampleRate must be a finite positive number`                | Supply the PCM's positive sample rate.               |
| `summarizePeaks: framesPerPeak must be a positive safe integer`              | Use an integer of at least 1.                        |
| `summarizePeaks: at least one channel is required`                           | Supply at least one channel, which may be empty.     |
| `summarizePeaks: every channel must be a Float32Array`                       | Convert each channel to a Float32Array.              |
| `summarizePeaks: channels must have equal frame counts`                      | Supply equally sized channels.                       |
| `encodeWav: sampleRate must be a finite positive number`                     | Supply the PCM's sample rate in Hz.                  |
| `encodeWav: at least one channel is required`                                | Supply at least one channel, which may be empty.     |
| `encodeWav: channels must have equal frame counts`                           | Supply equally sized channels.                       |
| `encodeWav: bitDepth must be 16, 24 or 32`                                   | Use one of the three supported depths.               |
| `encodeWav: audio is too large for a WAV file; split it into shorter pieces` | Encode shorter pieces of under 4 GiB each.           |
| `encodeWav: channelCount must be an integer from 1 to 65535`                 | Pass the header's channel count as an integer.       |
| `encodeWav: frames must be a non-negative safe integer`                      | Pass the total frame count written after the header. |
| `resamplePCM: sampleRate must be a finite positive number`                   | Supply the PCM's sample rate in Hz.                  |
| `resamplePCM: targetRate must be a finite positive number`                   | Pass the target rate in Hz.                          |
| `resamplePCM: channels must have equal frame counts`                         | Supply equally sized channels.                       |
| `resamplePCM: quality must be "fast", "standard" or "high"`                  | Use one of the three quality names.                  |
| `summarizePeaks: samples must be finite numbers`                             | Remove NaN and infinite samples.                     |
| `peakFrameRange: index must identify an existing peak`                       | Use a valid bin index; empty summaries have none.    |
