---
title: Rendering, PCM and WAV
---

Render a graph faster than real time, then summarize, resample or save the result. Everything on this page except `renderOffline` works without Web Audio, so it also runs in plain Node.js. The [Reference](#reference) at the end lists every function and type.

## `renderOffline`

`renderOffline` renders a graph to an `AudioBuffer` through an `OfflineAudioContext`. Build the graph inside `setup`.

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

A graph driven by a `@audiorective/clock` `Clock` needs its ticks driven in step with the render. Use that package's `renderTimeline`, which wraps `renderOffline`. See [`docs/clock.md`](./clock-advanced.md#rendering-offline--rendertimeline).

## From AudioBuffer to PCM

The tools below work on `PCMData`: one `Float32Array` per channel, plus a sample rate. `pcmFromAudioBuffer` turns the rendered `AudioBuffer` into that shape. Then you can summarize, resample or encode it.

```typescript
import { pcmFromAudioBuffer, resamplePCM, encodeWavBytes } from "@audiorective/core";

declare const rendered: AudioBuffer; // from renderOffline above

const pcm = pcmFromAudioBuffer(rendered);
const at48k = resamplePCM(pcm, 48000, { quality: "high" });
const file: Uint8Array = encodeWavBytes(at48k, { bitDepth: 24 });
```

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

For a waveform coloured by frequency band, see [Frequency-coloured waveform](effects.md#frequency-coloured-waveform): split offline with the isolator recipe, then summarise each band.

## Encode WAV

`encodeWav` returns a `Blob` of any `PCMData`, and `encodeWavBytes` returns the same file as a `Uint8Array`. Both are pure, so they run in browsers, Node.js and workers, and both are exported from the root only.

```typescript
import { encodeWav } from "@audiorective/core";

if (result.status === "rendered") {
  const url = URL.createObjectURL(encodeWav(result.audio, { bitDepth: 24 })); // result from renderMixRange or renderSession
  Object.assign(document.createElement("a"), { href: url, download: "bounce.wav" }).click();
}
```

### A long recording, written in pieces

`encodeWav` needs the whole take in memory. For a long capture, write the header first and then each chunk in order. That is byte for byte the file `encodeWavBytes` would write for the same samples.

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

Each chunk becomes a `Blob` as it arrives, so the browser can keep the bytes out of the JavaScript heap; nothing holds float PCM. See [Long takes](./recorder.md#long-takes) for the recorder side.

## Reference

Everything below is generated from the declarations and their JSDoc.

### renderOffline

<!-- api: core renderOffline RenderOfflineOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Builds an OfflineAudioContext, runs `setup` against it (awaiting it, so worklet-backed processors can finish loading), waits until every processor's settling worklet (`{ settles: true }`, see `AudioProcessor.settled`) has taken the messages posted during `setup`, and returns the render. `setup` may be async: await any processor's `ready` inside it before returning. The result is an `AudioBuffer` (decoded PCM), not file bytes.

```typescript fragment: generated from the declarations
function renderOffline(options: RenderOfflineOptions, setup: (ctx: OfflineAudioContext) => void | Promise<void>): Promise<AudioBuffer>;
```

```typescript fragment: generated from the declarations
interface RenderOfflineOptions {
  seconds: number;
  channels?: number;
  sampleRate?: number;
}
```

| Member       | What it does                                                            |
| ------------ | ----------------------------------------------------------------------- |
| `seconds`    | Requested render duration in seconds, converted to whole sample frames. |
| `channels`   | Default 2.                                                              |
| `sampleRate` | Default 44100.                                                          |

<!-- /api -->

### PCMData and pcmFromAudioBuffer

<!-- api: core PCMData pcmFromAudioBuffer PcmFromAudioBufferOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Planar PCM samples, with one equally sized Float32Array per channel. Functions that take it need at least one channel, equal channel lengths, finite samples and a finite positive sample rate; channels that are all empty are valid.

```typescript fragment: generated from the declarations
interface PCMData {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
}
```

| Member       | What it does                                                                           |
| ------------ | -------------------------------------------------------------------------------------- |
| `channels`   | Planar linear PCM, one equal-length Float32Array per channel; samples are not clamped. |
| `sampleRate` | Number of sample frames per second, in hertz.                                          |

The planar `PCMData` of a decoded `AudioBuffer` (or anything with `sampleRate`, `numberOfChannels` and `getChannelData`). By default the channels are the buffer's own arrays and nothing is copied; pass `{ copy: true }` to keep the result independent.

```typescript fragment: generated from the declarations
function pcmFromAudioBuffer(
  buffer: Pick<AudioBuffer, "sampleRate" | "numberOfChannels" | "getChannelData">,
  options?: PcmFromAudioBufferOptions,
): PCMData;
```

Options of `pcmFromAudioBuffer`.

```typescript fragment: generated from the declarations
interface PcmFromAudioBufferOptions {
  readonly copy?: boolean;
}
```

| Member | What it does                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------- |
| `copy` | Default false: the channels share the buffer's memory. True copies each channel, so later writes on either side stay apart. |

<!-- /api -->

### Peak summaries

<!-- api: core/peaks summarizePeaks peakFrameRange PeakSummary -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Summarize PCM without changing its samples or normalizing their amplitudes. `framesPerPeak` counts source frames per bin (default 128) and must be a positive safe integer. Each bin merges the true minimum and maximum across all supplied channels (channels are not summed) and holds their root-mean-square. It preserves DC offsets and amplitudes outside ±1, with no clipping, zero-baseline expansion or display normalization. It creates `Math.ceil(frameCount / framesPerPeak)` bins, including the full final partial bin, and never changes the source arrays. Pure: it imports no audio runtime, so it runs in browsers, Node.js and workers.

```typescript fragment: generated from the declarations
function summarizePeaks(
  pcm: PCMData,
  options?: {
    framesPerPeak?: number;
  },
): PeakSummary;
```

The half-open `[startFrame, endFrame)` range of a bin and its `startTime` and `endTime` in seconds, relative to the supplied PCM (including a channel made with `subarray`). The final range ends at `frameCount`, because the last bin is usually short and hand-written index arithmetic gets that clamp wrong. `index` must identify an existing bin. Source offsets, source-to-output edit mapping, cache lifetime and rendering density belong to the caller.

```typescript fragment: generated from the declarations
function peakFrameRange(
  summary: PeakSummary,
  index: number,
): {
  startFrame: number;
  endFrame: number;
  startTime: number;
  endTime: number;
};
```

Extrema and RMS across all channels in fixed source-frame bins. Empty input gives empty `min`, `max` and `rms` arrays and a duration of zero. The fields are readonly, but that does not freeze the typed-array elements, so treat a shared summary as read-only.

```typescript fragment: generated from the declarations
interface PeakSummary {
  readonly min: Float32Array;
  readonly max: Float32Array;
  readonly rms: Float32Array;
  readonly sampleRate: number;
  readonly frameCount: number;
  readonly framesPerPeak: number;
  readonly duration: number;
}
```

| Member          | What it does                                                                                                                                                                                                                                                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `min`           | Lowest linear sample value across all channels in each source-frame bucket.                                                                                                                                                                                                                                                                                                        |
| `max`           | Highest linear sample value across all channels in each source-frame bucket.                                                                                                                                                                                                                                                                                                       |
| `rms`           | Root-mean-square of every sample of every channel in each source-frame bucket (linear, 0 or more, never above `max(\|min\|, \|max\|)`). Draw it as a second, inner band inside the min/max envelope: the extrema of a loud master sit near full scale in every bin and draw as a flat wall, while the RMS keeps the shape (a sine reads 0.707 of its peak, a full-scale square 1). |
| `sampleRate`    | Source sample-frame rate in hertz.                                                                                                                                                                                                                                                                                                                                                 |
| `frameCount`    | Total source sample frames per channel.                                                                                                                                                                                                                                                                                                                                            |
| `framesPerPeak` | Positive number of source sample frames represented by each bucket.                                                                                                                                                                                                                                                                                                                |
| `duration`      | Source duration in seconds, frameCount / sampleRate.                                                                                                                                                                                                                                                                                                                               |

<!-- /api -->

### WAV encoding

<!-- api: core encodeWav encodeWavBytes encodeWavData encodeWavHeader EncodeWavOptions WavFormat -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Encode PCM as a WAV file (`Blob`, `audio/wav`). Pure: no `AudioContext` or DOM, so it runs in browsers, Node.js and workers. Integer depths clamp to [-1, 1] and add no dither; 32-bit float keeps every sample as is. A WAV file holds under 4 GiB of samples: longer audio throws and must be split, or written in pieces with `encodeWavHeader` and `encodeWavData`. `encodeWav` needs the whole take as float PCM in memory (an hour of stereo at 48 kHz is about 1.4 GB). Samples are interleaved little-endian after a classic 44-byte header, for any channel count (more than two channels carry no speaker mask).

```typescript fragment: generated from the declarations
function encodeWav(pcm: PCMData, options?: EncodeWavOptions): Blob;
```

The WAV bytes of `pcm`: a 44-byte header and interleaved little-endian samples. Same checks and layout as `encodeWav`, for callers that want bytes (Node, workers, zip entries) instead of a `Blob`. Throws the same error as `encodeWav` when the audio is over the 4 GiB limit.

```typescript fragment: generated from the declarations
function encodeWavBytes(pcm: PCMData, options?: EncodeWavOptions): Uint8Array<ArrayBuffer>;
```

The interleaved little-endian samples of `pcm` with no header: one chunk of a WAV written in pieces. Converted exactly as `encodeWavBytes` converts them, so `encodeWavHeader(format, totalFrames)` followed by every chunk in order (and the pad byte, if any) is the same file. Pure, like `encodeWav`.

```typescript fragment: generated from the declarations
function encodeWavData(pcm: PCMData, options?: EncodeWavOptions): Uint8Array<ArrayBuffer>;
```

The 44-byte header of a WAV file holding `frames` frames in `format`, for a file whose samples are written separately with `encodeWavData` (a long recording streamed in chunks). The header counts the pad byte RIFF requires after an odd-sized data chunk; append one zero byte after the samples when `frames * channelCount * bitDepth / 8` is odd (only 24-bit audio with an odd sample count). `bitDepth` defaults to 16. A frame count past the 4 GiB limit throws the same error as `encodeWav`. To write straight to a file, write `encodeWavHeader(format, 0)` first as a placeholder, append each chunk, then write the real header at position 0 before closing.

```typescript fragment: generated from the declarations
function encodeWavHeader(format: WavFormat, frames: number): Uint8Array<ArrayBuffer>;
```

Sample format of an encoded WAV: 16- or 24-bit signed integer, or 32-bit IEEE float.

```typescript fragment: generated from the declarations
interface EncodeWavOptions {
  bitDepth?: 16 | 24 | 32;
}
```

| Member     | What it does                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| `bitDepth` | Default 16. 16 and 24 write signed integer PCM, clamping to [-1, 1]; 32 writes IEEE float and keeps every sample as is. |

What a WAV header describes when the samples are written separately (`encodeWavHeader` with `encodeWavData`).

```typescript fragment: generated from the declarations
interface WavFormat extends EncodeWavOptions {
  sampleRate: number;
  channelCount: number;
}
```

| Member         | What it does                                             |
| -------------- | -------------------------------------------------------- |
| `sampleRate`   | Hz; a rate that is not an integer rounds to the nearest. |
| `channelCount` | Interleaved channels in the file, 1 to 65535.            |

<!-- /api -->

### Resample PCM

<!-- api: core resamplePCM ResamplePCMOptions ResampleQuality -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

`pcm` at `targetRate`, resampled with a Kaiser-windowed sinc polyphase filter. Pure and deterministic (browsers, Node.js, workers). Output sample `n` is the input at time `n / targetRate`, so frame 0 stays frame 0 and a click at input time `t` lands at `round(t * targetRate)`; the length is `round(frames * targetRate / sampleRate)`. Content above `min(source, target) / 2` is removed (anti-aliasing) and the signal beyond the ends counts as silence. Equal rates return a copy. Tones below the cutoff keep their level within 0.1 dB, with THD+N under -80 dB. Cost: a 4-minute stereo 44.1 kHz file to 48 kHz takes about 2 s in Node (`"high"` about 4 s); run longer material in a worker.

```typescript fragment: generated from the declarations
function resamplePCM(pcm: PCMData, targetRate: number, options?: ResamplePCMOptions): PCMData;
```

```typescript fragment: generated from the declarations
interface ResamplePCMOptions {
  quality?: ResampleQuality;
}
```

| Member    | What it does                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quality` | Default `"standard"`: a 64-tap Kaiser-windowed sinc, about -90 dB aliasing and imaging. `"high"` doubles the taps and the time; `"fast"` is for previews. |

Resampler quality: the number of zero crossings of the sinc kernel on each side (`fast` 12, `standard` 32, `high` 64).

```typescript fragment: generated from the declarations
type ResampleQuality = "fast" | "standard" | "high";
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toString`          | Returns a string representation of a string.                                                                                                                                                                                                                                                                                                                                                                  |
| `charAt`            | Returns the character at the specified index.                                                                                                                                                                                                                                                                                                                                                                 |
| `charCodeAt`        | Returns the Unicode value of the character at the specified location.                                                                                                                                                                                                                                                                                                                                         |
| `concat`            | Returns a string that contains the concatenation of two or more strings.                                                                                                                                                                                                                                                                                                                                      |
| `indexOf`           | Returns the position of the first occurrence of a substring.                                                                                                                                                                                                                                                                                                                                                  |
| `lastIndexOf`       | Returns the last occurrence of a substring in the string.                                                                                                                                                                                                                                                                                                                                                     |
| `localeCompare`     | Determines whether two strings are equivalent in the current locale. Determines whether two strings are equivalent in the current or specified locale.                                                                                                                                                                                                                                                        |
| `match`             | Matches a string with a regular expression, and returns an array containing the results of that search. Matches a string or an object that supports being matched against, and returns an array containing the results of that search, or null if no matches are found.                                                                                                                                       |
| `replace`           | Replaces text in a string, using a regular expression or search string. Passes a string and {@linkcode replaceValue} to the `[Symbol.replace]` method on {@linkcode searchValue}. This method is expected to implement its own replacement algorithm. Replaces text in a string, using an object that supports replacement within a string.                                                                   |
| `search`            | Finds the first substring match in a regular expression search.                                                                                                                                                                                                                                                                                                                                               |
| `slice`             | Returns a section of a string.                                                                                                                                                                                                                                                                                                                                                                                |
| `split`             | Split a string into substrings using the specified separator and return them as an array.                                                                                                                                                                                                                                                                                                                     |
| `substring`         | Returns the substring at the specified location within a String object.                                                                                                                                                                                                                                                                                                                                       |
| `toLowerCase`       | Converts all the alphabetic characters in a string to lowercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleLowerCase` | Converts all alphabetic characters to lowercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                                                   |
| `toUpperCase`       | Converts all the alphabetic characters in a string to uppercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleUpperCase` | Returns a string where all alphabetic characters have been converted to uppercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                 |
| `trim`              | Removes the leading and trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                    |
| `length`            | Returns the length of a String object.                                                                                                                                                                                                                                                                                                                                                                        |
| `substr`            | Gets a substring beginning at the specified location and having the specified length.                                                                                                                                                                                                                                                                                                                         |
| `valueOf`           | Returns the primitive value of the specified object.                                                                                                                                                                                                                                                                                                                                                          |
| `codePointAt`       | Returns a nonnegative integer Number less than 1114112 (0x110000) that is the code point value of the UTF-16 encoded code point starting at the string element at position pos in the String resulting from converting this object to a String. If there is no element at that position, the result is undefined. If a valid UTF-16 surrogate pair does not begin at pos, the result is the code unit at pos. |
| `includes`          | Returns true if searchString appears as a substring of the result of converting this object to a String, at one or more positions that are greater than or equal to position; otherwise, returns false.                                                                                                                                                                                                       |
| `endsWith`          | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at endPosition – length(this). Otherwise returns false.                                                                                                                                                                              |
| `normalize`         | Returns the String value result of normalizing the string into the normalization form named by form as specified in Unicode Standard Annex #15, Unicode Normalization Forms.                                                                                                                                                                                                                                  |
| `repeat`            | Returns a String value that is made from count copies appended together. If count is 0, the empty string is returned.                                                                                                                                                                                                                                                                                         |
| `startsWith`        | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at position. Otherwise returns false.                                                                                                                                                                                                |
| `anchor`            | Returns an `<a>` HTML anchor element and sets the name attribute to the text value                                                                                                                                                                                                                                                                                                                            |
| `big`               | Returns a `<big>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `blink`             | Returns a `<blink>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `bold`              | Returns a `<b>` HTML element                                                                                                                                                                                                                                                                                                                                                                                  |
| `fixed`             | Returns a `<tt>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `fontcolor`         | Returns a `<font>` HTML element and sets the color attribute value                                                                                                                                                                                                                                                                                                                                            |
| `fontsize`          | Returns a `<font>` HTML element and sets the size attribute value                                                                                                                                                                                                                                                                                                                                             |
| `italics`           | Returns an `<i>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `link`              | Returns an `<a>` HTML element and sets the href attribute value                                                                                                                                                                                                                                                                                                                                               |
| `small`             | Returns a `<small>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `strike`            | Returns a `<strike>` HTML element                                                                                                                                                                                                                                                                                                                                                                             |
| `sub`               | Returns a `<sub>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `sup`               | Returns a `<sup>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `padStart`          | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the start (left) of the current string.                                                                                                                                                                                                                      |
| `padEnd`            | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the end (right) of the current string.                                                                                                                                                                                                                       |
| `trimEnd`           | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `trimStart`         | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimLeft`          | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimRight`         | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `matchAll`          | Matches a string with a regular expression, and returns an iterable of matches containing the results of that search.                                                                                                                                                                                                                                                                                         |
| `replaceAll`        | Replace all instances of a substring in a string, using a regular expression or search string.                                                                                                                                                                                                                                                                                                                |
| `at`                | Returns a new String consisting of the single UTF-16 code unit located at the specified index.                                                                                                                                                                                                                                                                                                                |
| `__@iterator@465`   | Iterator                                                                                                                                                                                                                                                                                                                                                                                                      |

<!-- /api -->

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
