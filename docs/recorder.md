---
title: Audio Recorder
---

PCM take capture from `@audiorective/recorder`.

## Record an audio take

`AudioRecorder` captures PCM from an input at sample-frame positions on your `AudioContext`. Connect a source to it, route monitoring separately, and place the returned take yourself. It has no audible output and owns no microphone or track.

```typescript
import { AudioRecorder, MicrophoneInput } from "@audiorective/recorder";

const context = new AudioContext();
// From the Record click: asks for permission now, not at page load.
const mic = await MicrophoneInput.open(context); // rejects with getUserMedia's own DOMException
const recorder = new AudioRecorder(context, { channels: 1 });
mic.connect(recorder);
await context.resume();

const recording = recorder.record(); // starts now; settles when the take ends
// Later, from the stop control:
try {
  const take = await recorder.stop(); // the same take `recording` resolves with
  // take.channels, sampleRate and raw frame/time positions are ready for the clip owner.
} catch (error) {
  // A quick Stop before capture begins is normal cancellation of both promises.
  if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
}

mic.dispose(); // stops every track and releases the device; `using mic = ...` does the same
recorder.dispose();
```

`record(options?)` returns the take as `RecordedAudio`. Use `stop()` for an early end, `cancel()` to discard, and `length` for a fixed take. Wait for `recorder.ready` before a precise start. The result reports the actual `startFrame`, `endFrame`, `startTime`, `endTime` and `startBeat`; the channels are plain `Float32Array`s. Stop uses audio time, and the rules for a Stop that arrives before capture begins are in the [Reference](#reference). A take is plain PCM; copy it into an `AudioBuffer` to play it with `BufferPlayer`, a clip launcher or `WavePlayer.load`.

### Recipe: a take as an AudioBuffer

A take is plain PCM, so the copy is public Web Audio; the toolkit has no helper. The `AudioBuffer` constructor works for a live or an offline context alike:

```typescript
import type { RecordedAudio } from "@audiorective/recorder";

function takeToBuffer(take: RecordedAudio): AudioBuffer {
  const buffer = new AudioBuffer({
    numberOfChannels: take.channels.length,
    length: take.channels[0].length,
    sampleRate: take.sampleRate,
  });
  take.channels.forEach((channel, index) => buffer.copyToChannel(new Float32Array(channel), index));
  return buffer;
}
```

### Start on a bar for N bars

`AudioRecorder` is a clock scheduler like `StepSequencer` and `ClipLauncher`: attach it, and `record` takes the same `quantize` values.

```typescript
import { Clock } from "@audiorective/clock";

const clock = new Clock({ audioContext: context, bpm: 120 });
clock.start();
const detach = clock.attach(recorder);

// From the Record click: starts on the next bar line and ends exactly four bars later.
const take = await recorder.record({ quantize: "1m", length: "4m" });
take.startBeat; // beat of the actual first captured frame, for track placement
take.startTime; // the same instant on the audio clock
detach();
```

`quantize` needs the attached, playing clock, and `length: "4m"` needs the attached clock. Use the returned `startBeat` and `startTime` for placement. For a start at bar 1 during a count-in, pass `when: clock.timeline.beatToTime(0)` instead of `quantize`. Leaving the transport cancels a take whose start is still ahead.

### Placing a take in a loop

A take resolves after its end, so a loop made from it starts late. Launch it with `clip.launch({ at: beat })` ([launcher](./launcher.md#launch-as-if-it-started-earlier)) so it plays in phase. Two pure helpers return a new `AudioBuffer` (the target, often a playing clip's `clip.buffer.value`, is not modified) for `clip.configure({ buffer })`, which swaps the playing loop gaplessly:

```typescript prelude=clip:LauncherClip
import { overdub, punch } from "@audiorective/recorder";

const layered = overdub(clip.buffer.value!, take, { loopStartBeat, bpm }); // sums the take at take.startBeat, wrapping across the loop end
clip.configure({ buffer: layered });
// Keep the planned transport range used to schedule this punch take.
const punched = punch(layered, take, { loopStartBeat, fromBeat: punchStartBeat, toBeat: punchEndBeat, bpm, fadeSeconds: 0.005 });
clip.configure({ buffer: punched });
```

`fromBeat` and `toBeat` are absolute transport beats of this capture, not offsets inside the loop. For a four-bar loop launched at beat 12, bars 3 and 4 of its second cycle are beats 36 to 44. To record the next occurrence of bars 3 and 4 of a fixed-tempo loop, compute the beats from the shared timeline:

```typescript prelude=clip:LauncherClip
const firstPunchBeat = loopStartBeat + 8;
const earliestBeat = clock.timeline.timeToBeat(context.currentTime + 0.05);
const cycle = Math.max(0, Math.ceil((earliestBeat - firstPunchBeat) / 16));
const fromBeat = firstPunchBeat + cycle * 16;
const toBeat = fromBeat + 8;
const take = await recorder.record({
  when: clock.timeline.beatToTime(fromBeat),
  length: "2m",
});
clip.configure({ buffer: punch(clip.buffer.value!, take, { loopStartBeat, fromBeat, toBeat, bpm: 120 }) });
```

This example assumes the tempo stays fixed until capture ends. `overdub` and `punch` take `bpm` for a constant tempo or `timeline` (`clock.timeline`) for a tempo curve. See the [Reference](#reference).

### Channels and mono

`channels: 1` records a mono mix of the input, and the default is 2 discrete channels. To measure one side of a stereo source, record 2 channels and read `take.channels[0]`. A mono microphone into the default stereo recorder fills channel 0 and leaves channel 1 silent.

### Observing a take

`cells.state`, `cells.error`, `cells.startsAt` and `cells.startedAt` show the take's progress. See `AudioRecorderCells` in the [Reference](#reference).

## Microphone input

`MicrophoneInput.open(context, { audio?, signal? })` asks for microphone access from a click and resolves with an `AudioProcessor` whose output you connect like any node: `mic.connect(recorder)`. Branch on `error.name` for permission and device errors. Set `mic.cells.monitoring.value = true` to hear the input without recording it. Dispose a microphone you opened, after the take and when later setup fails.

## Long takes

Plain `record()` keeps the take in memory. For a long capture, pass `onChunk` to the same `record()`. It returns a `Promise<RecordedAudioSpan>` with timing and no PCM, and your writer receives the PCM in chunks.

```typescript
const recording = recorder.record({
  quantize: "1m", // clock.attach(recorder), with that clock playing
  length: "4m",
  onChunk: (chunk) => writer.writeChunk(chunk),
});
// Observe completion immediately, even if the writer fails before Stop is pressed.
void recording.catch(showError);
// Natural completion needs no Stop. An early-stop control uses:
const span = await recorder.stop({ result: "span" }); // same span as `recording`
// Or await `recording` directly for a fixed-length take.
const media = await writer.finish(span);
```

Use `stop({ result: "span" })` to end a streaming take early; a take with a fixed `length` needs no stop. Check `span.dropouts?.length` before treating a take as lossless. `@audiorective/daw/project` provides `AudioMediaWriter` and `Project.addAudioMediaClip` for file-backed editable clips; see [DAW project and runtime](./daw-files.md#long-audio-takes-and-media-ownership). To keep a long take as a WAV file without holding it in memory, encode each chunk with core's `encodeWavData` and put `encodeWavHeader(format, frames)` in front at the end ([recipe](./core-pcm.md#a-long-recording-written-in-pieces)).

### Replace a loop while recording

To record over a loop and replace the previous pass, place each chunk with a `RangeLoop` from `@audiorective/clock`. It splits a chunk where the loop repeats and leaves out the frames before the loop starts. It needs no `Clock` and no tempo.

```ts
import { RangeLoop } from "@audiorective/clock";
import { AudioRecorder } from "@audiorective/recorder";

function recordOverLoop(
  recorder: AudioRecorder,
  lane: Float32Array, // one mono loop, edited in place
  options: { loopStartFrame: number; latencyFrames: number; redraw(from: number, to: number): void },
) {
  const loop = new RangeLoop({ start: 0, end: lane.length }, options.loopStartFrame + options.latencyFrames);
  return recorder.record({
    onChunk: ({ startFrame, channels: [samples] }) => {
      for (const { when, start, end } of loop.slices(startFrame, startFrame + samples.length)) {
        const offset = when - startFrame;
        lane.set(samples.subarray(offset, offset + end - start), start);
        options.redraw(start, end);
      }
    },
  });
}
```

- Create the recorder with `channels: 1`. For more channels, copy the same slices for each one.
- Use whole frames. `loopStartFrame` is the context frame where the first pass sounds: `Math.round(when * context.sampleRate)`.
- `latencyFrames` moves the audio earlier in the loop. To fill the end of the last pass, keep recording for that many frames after it.
- When the loop restarts or changes length, create a new `RangeLoop`.
- The last partial chunk is in `lane` when `stop({ result: "span" })` resolves.
- New audio meets the previous pass without a crossfade where recording starts and stops. Fade those edges if they click.

## Keep recent audio

For skip-back recording, feed an existing recorder's chunks into a fixed-size `RollingAudioBuffer`. At 48 kHz, 40 seconds of stereo history holds 1,920,000 frames, about 15 MiB. The buffer owns the copies. It does not start recording or connect audio nodes.

```ts
import { AudioRecorder, RollingAudioBuffer } from "@audiorective/recorder";

function arm(context: AudioContext, source: AudioNode) {
  const recorder = new AudioRecorder(context, { channels: 2 });
  source.connect(recorder.input);
  const history = new RollingAudioBuffer({ channels: 2, capacityFrames: context.sampleRate * 40 });
  const done = recorder.record({ onChunk: (chunk) => history.write(chunk) });
  return { history, recorder, done };
}
```

Handle `done` rejection when arming. While capture continues, `history.latest(context.sampleRate * 5)` copies up to five seconds in chronological order. For a marked phrase, `history.read(start, end)` uses absolute frames, end exclusive. A missing, expired or empty range returns `null`. Check `startFrame` and `endFrame` for the retained window. Gaps **between** writes are silent. To start a new timeline call `clear()`. Stop a streaming take with `await recorder.stop({ result: "span" })` and dispose the recorder when finished.

For a mono render loop, construct once with `channels: 1` and pass consecutive `Float32Array` blocks to `write(block)`. This path allocates no new arrays. Snapshot methods allocate, so request a copy only when saving or replaying. Use `sampleAt(channel, frame)` for sparse waveform reads.

When using an AudioWorklet, bundle the processor and its imports for the browser. If your library build preserves Node environment checks, replace `process.env.NODE_ENV` with the string literal `"production"` at build time. The audio thread has no Node globals.

## Reference

### Recording

<!-- api: recorder RollingAudioBuffer AudioRecorder AudioRecorderOptions AudioRecorderCells AudioRecorderState RecordOptions StreamRecordOptions RecordedAudio RecordedAudioSpan RecordedAudioChunk Quantize NoteLength -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/recorder. Edit the JSDoc in packages/recorder/src, not this block. -->

Fixed-size planar PCM history. Writes copy into preallocated storage. Read a snapshot only when needed.

```typescript fragment: generated from the declarations
class RollingAudioBuffer {
  constructor(options: { channels: number; capacityFrames: number });
  get startFrame(): number;
  get endFrame(): number;
  write(chunk: RecordedAudioChunk): void;
  write(block: Float32Array): void;
  read(startFrame: number, endFrame: number): Float32Array[] | null;
  latest(frames: number): Float32Array[];
  sampleAt(channel: number, frame: number): number | undefined;
  clear(): void;
}
```

| Member       | What it does                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `startFrame` | Oldest retained absolute frame, or zero when empty.                                                                                              |
| `endFrame`   | Exclusive absolute end, or zero when empty.                                                                                                      |
| `write()`    | Copies ordered, non-overlapping blocks, filling gaps with silence. Empty blocks are ignored. Appends consecutive mono frames without allocating. |
| `read()`     | Independent channels for [startFrame, endFrame), or null for empty or unavailable ranges.                                                        |
| `latest()`   | Independent channels for up to the latest requested frames, empty arrays before writing.                                                         |
| `sampleAt()` | Reads one retained sample or undefined, without copying a block. Channel indices start at zero.                                                  |
| `clear()`    | Drops history and resets the frame clock to zero.                                                                                                |

Borrowed input capture; the result retains raw AudioContext frame positions for later track placement. It is also a clock scheduler: `clock.attach(recorder)` lets `record({ quantize, length })` start on a bar line and run for bars. It is headless, with an `input` node and no audible output. Connect a source to it (`mic.connect(recorder)`), route monitoring separately, and place the returned take yourself. It owns no microphone and no track. Only one take may be active at a time. Closing a live `AudioContext` during capture fails the take. Whatever is wired to `input` is processed from the start, armed or not, so a source or automation that reaches only the recorder runs on the audio clock and a take holds what played at that audio time. In an offline render, take delivery is asynchronous: return the take's promise from a `renderTimeline` action so the render waits for it. The capture worklet reaches the destination through a zero-gain sink, so it adds nothing to monitoring. Its registration uses a Blob URL and needs compatible Content Security Policy settings. `dispose()` ends an active take, detaches from the clock and leaves borrowed sources, streams and the context running; `[Symbol.dispose]()` is the same call.

```typescript fragment: generated from the declarations
class AudioRecorder extends AudioProcessor<{}, AudioRecorderCells> {
  constructor(context: BaseAudioContext, options?: AudioRecorderOptions);
  schedule(): void;
  reset(reason: RecorderResetReason): void;
  attached(handle: RecorderTransport): () => void;
  get input(): GainNode;
  get output(): undefined;
  get ready(): Promise<void>;
  record(options: StreamRecordOptions): Promise<RecordedAudioSpan>;
  record(options?: RecordOptions): Promise<RecordedAudio>;
  record(options: CaptureOptions): Promise<RecordedAudio | RecordedAudioSpan>;
  stop(options: { result: "span"; when?: number }): Promise<RecordedAudioSpan>;
  stop(options?: { when?: number; result?: never }): Promise<RecordedAudio>;
  stop(options: { when?: number; result?: "span" }): Promise<RecordedAudio | RecordedAudioSpan>;
  cancel(): void;
  dispose(): void;
}
```

| Member            | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schedule()`      | Clock scheduler contract: a recorder schedules nothing per window; `clock.attach(recorder)` only gives it the transport `record({ quantize })` reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `reset()`         | Clock scheduler contract: leaving the transport (stop, pause, seek, detach) cancels a take whose first frame is still ahead on the audio clock, quantized or `when`. A transport `start` also cancels a quantized take whose first frame is still ahead, because its boundary was computed on the previous transport anchor; a take armed with an explicit `when` survives `start`, so `record({ when }); clock.start(when)` works. A take past its first frame continues until `stop()` or its length, even while its begin notification is queued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `attached()`      | Clock scheduler contract: called by `clock.attach`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `input`           | The node to connect audio into; the recorder captures what arrives here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `output`          | Always undefined: a recorder is a sink and passes no audio on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ready`           | Preload worklet registration before a precise start; it does not mean capture has begun. Live capture begins when `cells.startedAt` becomes non-null after `record()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `record()`        | While attached to a Clock, the clock stopping, pausing, seeking or detaching cancels a take that is armed but has not started (a `when` or `quantize` start still ahead), rejecting with `AbortError`; a take already recording continues until `stop()` or its `length`. Records one take and resolves with it after it ends, at `length` or at `stop()`. A quantized start waits for the clock's next boundary, and the take reports the actual first captured frame's beat as `startBeat` for buffered PCM, including a late quantized start. With `quantize` (or a note-value `length`) it rejects with `InvalidStateError` when the recorder is not attached to a Clock or, for `quantize`, the clock is not playing. Late worklet registration starts at the first available frame. Call it from a gesture on a running context. Streaming returns a PCM-free span after capture and writes settle; failure/AbortError waits for an in-flight writer before rejecting. `quantize`, `length`, `when` and `signal` mean the same in both modes. Plain `record()` keeps the PCM in memory and suits short takes; pass `onChunk` for a long capture. `record()` resolves with what was captured when `stop()` ends the take early, and rejects with `AbortError` on `cancel()`; an app's Stop button calls `stop()`. A quick Stop before capture begins is a normal cancellation of both promises. `quantize` starts exactly on a boundary when the call falls on one, otherwise at the first boundary at least 50 ms ahead, so the capture graph exists before it. `length` as a note value is measured at the clock's tempo, and the capture worklet counts it from its own first captured frame, so a take is exactly `length` frames (`Math.round(seconds * sampleRate)` for seconds) even when the boundary has already passed or the render thread runs late. If native capture begins late, `startFrame` and `startTime` report the first frame actually captured and `startBeat` reports that frame's beat, not the requested bar line; use the returned placement without snapping it back, and note the beat need not be an integer. `startBeat` is null unless the recorder is attached to a playing clock at the start. A transport `start` cancels a still-pending quantized take; a quantized `record()` requested while a Workspace seek waits for media is cancelled the same way when the transport re-anchors, so request it again afterwards. A take already recording keeps the beat map from before the transport moved, including on a tempo ramp or a `clock.start()` jump. Buffered take: resolves with PCM at length or early stop; Clock, signal and startBeat semantics apply. A dynamic writer option returns PCM or a span according to the selected mode. |
| `stop()`          | Ends the current take early at `when` (default now) and resolves it, the same partial take `record()` resolves with what was captured; `cancel()` instead discards the take and rejects `record()` with `AbortError`. On a take with `length` it can only shorten it. A valid future `when` is retained while the capture graph is being built. Streaming completion drains accepted writes. Uses effective = max(when ?? now, now), rounded up to a sample frame. If it is after the first frame, keeps captured audio even while state is armed and the begin notification is queued. Otherwise an omitted or past/present `when` cancels both promises with AbortError without setting cells.error; a future `when` rejects only Stop with RangeError and preserves the take. While preparing, the requested `when` or quantized boundary is the first frame: a future Stop not after it rejects at once, and a Stop after it that a later prepared start overtakes cancels. The result selector must match the active take, otherwise this rejects with InvalidStateError: use `stop({ result: "span" })` for `record({ onChunk })` and `stop()` for buffered `record()`. A take with a fixed `length` needs neither. All Stop failures reject its Promise. Times must be finite, non-negative seconds. Buffered take: returns PCM at the clamped audio time; immediate Stop before the first frame cancels with AbortError without setting cells.error. Valid timed stops are retained during preparation. A dynamic selector returns the matching mode or rejects with InvalidStateError for a mismatched take.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `cancel()`        | Discards the active take and rejects its `record()` with `AbortError` (use `stop()` to end it early and keep what was captured). Borrowed input nodes and the AudioContext keep running.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `dispose()`       | Rejects an active take with an error, detaches from the clock and sets `cells.state` to `"disposed"`; safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `cells.state`     | Capture lifecycle phase; initially idle and changed only by recorder commands.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cells.error`     | Latest capture failure text; null when no error is recorded. It clears on a new `record`. A normal cancellation (`AbortError`) does not write it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cells.startsAt`  | AudioContext time the armed take starts at; null unless a take is armed. An `OfflineAudioContext` renders only what is armed, so wait for it to be non-null before `startRendering()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `cells.startedAt` | AudioContext time the capture began; null unless a take is recording. On a live context it becomes non-null after the worklet starts capturing. `"armed"` or a null value alone does not prove that no audio was captured, because worklet messages can be queued while native capture continues.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

```typescript fragment: generated from the declarations
interface AudioRecorderOptions {
  channels?: number;
  signal?: AbortSignal;
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channels` | Captured channel count. Default: 2. With `channels: 1` the input is **mixed down to mono** by Web Audio's speaker rules: a stereo source is recorded as (L + R) / 2, a mono source as it is, and 4, 5.1 and other layouts by the standard downmix. With 2 or more channels the mix is discrete: channel _n_ of the source is channel _n_ of the take, extra source channels are dropped and missing ones are silent. |
| `signal`   | Aborting the signal calls `dispose()`.                                                                                                                                                                                                                                                                                                                                                                               |

```typescript fragment: generated from the declarations
type AudioRecorderCells = {
  state: ReadonlyCell<AudioRecorderState>;
  error: ReadonlyCell<string | null>;
  startsAt: ReadonlyCell<number | null>;
  startedAt: ReadonlyCell<number | null>;
};
```

| Member      | What it does                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`     | Capture lifecycle phase; initially idle and changed only by recorder commands.                                                                                                                                                                                                                    |
| `error`     | Latest capture failure text; null when no error is recorded. It clears on a new `record`. A normal cancellation (`AbortError`) does not write it.                                                                                                                                                 |
| `startsAt`  | AudioContext time the armed take starts at; null unless a take is armed. An `OfflineAudioContext` renders only what is armed, so wait for it to be non-null before `startRendering()`.                                                                                                            |
| `startedAt` | AudioContext time the capture began; null unless a take is recording. On a live context it becomes non-null after the worklet starts capturing. `"armed"` or a null value alone does not prove that no audio was captured, because worklet messages can be queued while native capture continues. |

```typescript fragment: generated from the declarations
type AudioRecorderState = "idle" | "armed" | "recording" | "stopping" | "disposed";
```

```typescript fragment: generated from the declarations
interface RecordOptions {
  onChunk?: never;
  when?: number;
  quantize?: Quantize;
  length?: number | NoteLength;
  signal?: AbortSignal;
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onChunk`  | Buffered captures have no chunk writer.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `when`     | Absolute AudioContext seconds the take starts at; a past time starts at the first available frame. Default: now. Not with `quantize`.                                                                                                                                                                                                                                                                                                                                            |
| `quantize` | Start at the next boundary of the attached, playing clock (`"1m"` the next bar line); a call exactly on a boundary starts there, not on the next one. Default `"none"`. `record()` rejects with `InvalidStateError` when the recorder is not attached to a Clock (`clock.attach(recorder)`) or the clock is not playing. During a count-in (negative beats) a quantized start can land inside the count-in; to start at bar 1 pass `when: clock.timeline.beatToTime(0)` instead. |
| `length`   | Take length: seconds, or a note value from the start (`"4m"` four bars at the clock's tempo, which needs the clock). Default: until `stop()`.                                                                                                                                                                                                                                                                                                                                    |
| `signal`   | Aborting discards the take and rejects `record()` with `AbortError`, like `cancel()`.                                                                                                                                                                                                                                                                                                                                                                                            |

```typescript fragment: generated from the declarations
interface StreamRecordOptions extends Omit<RecordOptions, "onChunk"> {
  onChunk(chunk: RecordedAudioChunk): void | Promise<void>;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onChunk()` | Serial writer for long takes, called with ordered `{ startFrame, channels }` chunks of up to 4096 frames. The recorder waits for each call before the next, and the buffers are borrowed until it settles. Up to 64 chunks may remain pending, including an in-flight call; a slower writer fails the take (`AudioRecorder stream writer fell behind.`). On failure or cancellation the recorder stops capture, skips queued calls and waits for the in-flight call before rejecting, so the caller can then safely close its storage. It keeps the writer's original error, and cancellation rejects with `AbortError`. Do not close the external file before completion settles. The returned promise reports natural completion, writer failure and cancellation from the start, so observe it right away (`void recording.catch(showError)`). |

A buffered take. Each channel's `Float32Array` has exactly `endFrame - startFrame` samples, and the caller may edit or transfer them. The positions are the audio clock's raw sample positions; the recorder does not guess a round-trip input or monitor latency, so a Track or Clip owner places the take and applies any measured offset. To play a take, copy it into an `AudioBuffer`. A take with no captured frames rejects instead of passing as aligned silence.

```typescript fragment: generated from the declarations
interface RecordedAudio extends PCMData {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly startTime: number;
  readonly endTime: number;
  readonly startBeat: number | null;
  readonly dropouts?: readonly Readonly<{
    startFrame: number;
    endFrame: number;
  }>[];
}
```

| Member       | What it does                                                                                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `startFrame` | Inclusive first captured sample frame on the AudioContext clock.                                                                                                                                                        |
| `endFrame`   | Exclusive final captured sample frame on the AudioContext clock.                                                                                                                                                        |
| `startTime`  | `startFrame` in AudioContext seconds (`startFrame / sampleRate`).                                                                                                                                                       |
| `endTime`    | `endFrame` in AudioContext seconds (`endFrame / sampleRate`).                                                                                                                                                           |
| `startBeat`  | The clock beat, in beats from the clock's beat 0, at `startTime` when the recorder was attached to a playing clock at the start, else null.                                                                             |
| `dropouts`   | Missing half-open ranges on the absolute AudioContext frame clock, filled with silence; omitted when none. A gap longer than two seconds rejects the take. Check `dropouts?.length` before treating a take as lossless. |

```typescript fragment: generated from the declarations
interface RecordedAudioSpan {
  readonly channelCount: number;
  readonly sampleRate: number;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly startTime: number;
  readonly endTime: number;
  readonly dropouts?: readonly Readonly<{
    startFrame: number;
    endFrame: number;
  }>[];
}
```

| Member         | What it does                                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `channelCount` | Integer number of captured channels.                                                                                                                                                                   |
| `sampleRate`   | Captured sample-frame rate in hertz.                                                                                                                                                                   |
| `startFrame`   | Inclusive capture boundary in absolute audio-context sample frames per channel.                                                                                                                        |
| `endFrame`     | Exclusive capture boundary in absolute audio-context sample frames per channel.                                                                                                                        |
| `startTime`    | Inclusive capture boundary in absolute AudioContext seconds.                                                                                                                                           |
| `endTime`      | Exclusive capture boundary in absolute AudioContext seconds.                                                                                                                                           |
| `dropouts`     | Missing browser render frames, represented as silence in streamed PCM; omitted when none. A gap longer than two seconds rejects the take. Check `dropouts?.length` before treating a take as lossless. |

```typescript fragment: generated from the declarations
interface RecordedAudioChunk {
  readonly startFrame: number;
  readonly channels: readonly Float32Array[];
}
```

| Member       | What it does                                                                      |
| ------------ | --------------------------------------------------------------------------------- |
| `startFrame` | First captured sample frame per channel on the absolute AudioContext clock.       |
| `channels`   | Planar linear PCM, one Float32Array per channel; arrays cover equal frame counts. |

"none" starts at once; otherwise the next boundary of an attached playing clock: "1m" the next bar line of the clock (a bar of its meter, 4 beats in 4/4, through every signature change it has), "2m" every second bar, "4n" a beat, "8n" half a beat. A call exactly on a boundary starts there, not on the next one.

```typescript fragment: generated from the declarations
type Quantize = "none" | `${number}m` | `${number}n`;
```

A length measured at the clock's tempo from the take's start: "4m" four bars (counted from where the take starts, through the clock's signature changes), "4n" one beat.

```typescript fragment: generated from the declarations
type NoteLength = Exclude<Quantize, "none">;
```

<!-- /api -->

### Microphone

<!-- api: recorder MicrophoneInput MicrophoneOptions MicrophoneState -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/recorder. Edit the JSDoc in packages/recorder/src, not this block. -->

A microphone as an audio source: `await MicrophoneInput.open(context)` asks for permission and resolves with a live input whose `output` connects like any node (`mic.connect(recorder)`). `dispose()` (or `[Symbol.dispose]()`) stops every track and releases the device. Release a microphone you opened if later setup (`connect` or `recorder.ready`) fails, as well as after the take. Leave a borrowed microphone alone: its creator disposes it. `cells.monitoring` is writable: `true` routes the input to `context.destination` (default off) without touching the recorder's input, so the monitor is never in the take. Use headphones to avoid feedback. `cells.state` is `"live"` until every track ends (for example the device is unplugged) or the input is disposed, then `"ended"`.

```typescript fragment: generated from the declarations
class MicrophoneInput extends AudioProcessor<
  {},
  {
    state: ReadonlyCell<MicrophoneState>;
    monitoring: Cell<boolean>;
  }
> {
  readonly stream: MediaStream;
  static open(context: AudioContext, options?: MicrophoneOptions): Promise<MicrophoneInput>;
  get output(): AudioNode;
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stream`           | The `MediaStream` from `getUserMedia`, for track settings or constraints.                                                                                                                                                                                                                           |
| `open()`           | Asks for microphone access and resolves with the live input. Rejects with the `DOMException` `getUserMedia` raises, unchanged: `NotAllowedError` (permission denied), `NotFoundError` (no device), `NotReadableError` (device busy), `OverconstrainedError`, `SecurityError`. Call it from a click. |
| `output`           | The microphone as a node; connect it to a recorder or an effect chain.                                                                                                                                                                                                                              |
| `dispose()`        | Stops every track, releases the device and ends monitoring; safe to call twice.                                                                                                                                                                                                                     |
| `cells.state`      | —                                                                                                                                                                                                                                                                                                   |
| `cells.monitoring` | —                                                                                                                                                                                                                                                                                                   |

```typescript fragment: generated from the declarations
interface MicrophoneOptions {
  audio?: boolean | MediaTrackConstraints;
  signal?: AbortSignal;
}
```

| Member   | What it does                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio`  | The `audio` member of the `getUserMedia` constraints: `true`, or `MediaTrackConstraints` such as `{ deviceId, echoCancellation: false }`. Default: `true`. |
| `signal` | Aborting before the stream arrives rejects `open` with the signal's reason; aborting afterwards calls `dispose()`.                                         |

```typescript fragment: generated from the declarations
type MicrophoneState = "live" | "ended";
```

<!-- /api -->

### Loop placement helpers

<!-- api: recorder overdub punch OverdubOptions PunchOptions LoopTiming PlacedTake -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/recorder. Edit the JSDoc in packages/recorder/src, not this block. -->

A new loop buffer with `take` summed in at its beat position: the take's first frame lands where `atBeat` falls in the loop, and a take that runs past the loop end wraps to its start. The target is not modified (a playing clip keeps using it); hand the result to `clip.configure({ buffer })`. A mono take is added to every channel.

```typescript fragment: generated from the declarations
function overdub(target: AudioBuffer, take: PlacedTake, options: OverdubOptions): AudioBuffer;
```

A new loop buffer with the region [`fromBeat`, `toBeat`) replaced by `take`, with short linear crossfades at both edges. Frames of the region the take does not cover keep the loop's audio. The target is not modified; hand the result to `clip.configure({ buffer })`. A mono take replaces every channel.

```typescript fragment: generated from the declarations
function punch(target: AudioBuffer, take: PlacedTake, options: PunchOptions): AudioBuffer;
```

```typescript fragment: generated from the declarations
type OverdubOptions = LoopTiming & {
  loopStartBeat: number;
  atBeat?: number;
  gain?: number;
};
```

```typescript fragment: generated from the declarations
type PunchOptions = LoopTiming & {
  loopStartBeat: number;
  fromBeat: number;
  toBeat: number;
  atBeat?: number;
  fadeSeconds?: number;
};
```

Where a loop's beats are in seconds: a constant tempo (`bpm`), or a transport's timing (`timeline`, e.g. `clock.timeline`, which follows a tempo curve).

```typescript fragment: generated from the declarations
type LoopTiming =
  | {
      bpm: number;
      timeline?: never;
    }
  | {
      timeline: Pick<BeatTiming, "beatToTime">;
      bpm?: never;
    };
```

A take as placement sees it: PCM plus, when known, the beat it started at (`RecordedAudio` fits).

```typescript fragment: generated from the declarations
type PlacedTake = PCMData & {
  readonly startBeat?: number | null;
};
```

| Member       | What it does                                                                           |
| ------------ | -------------------------------------------------------------------------------------- |
| `channels`   | Planar linear PCM, one equal-length Float32Array per channel; samples are not clamped. |
| `sampleRate` | Number of sample frames per second, in hertz.                                          |
| `startBeat`  | Transport beat of the first captured frame; omitted or null when timing is unknown.    |

<!-- /api -->

### Clock attachment

<!-- api: recorder RecorderTransport RecorderResetReason -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/recorder. Edit the JSDoc in packages/recorder/src, not this block. -->

The part of a clock's `SchedulerHandle` a recorder reads; `clock.attach(recorder)` supplies it.

```typescript fragment: generated from the declarations
type RecorderTransport = Readonly<{
  timeline: BeatTiming;
  state: Readonly<{
    value: "stopped" | "playing" | "paused";
  }>;
  meter: Readonly<{
    value: readonly [number, number];
  }>;
  bars?: Readonly<{
    ceilToBar(beat: number, every?: number): number;
    advanceBars(beat: number, bars: number): number;
  }>;
  detach(): void;
}>;
```

| Member     | What it does                                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeline` | Borrowed mapping between quarter-note beats and absolute AudioContext seconds.                                                                                                                                             |
| `state`    | Borrowed transport-state reader used to follow recording boundaries.                                                                                                                                                       |
| `meter`    | Borrowed meter reader retained as recording metadata.                                                                                                                                                                      |
| `bars`     | Optional bar lines of the transport (a clock's `bars`): when present, a bar quantize or length ("1m", "2m") follows every signature change instead of the starting `meter`. Without it, bars are `meter` bars from beat 0. |
| `detach`   | Stops following the transport and unregisters this recorder's attachment.                                                                                                                                                  |

Why a clock resets its schedulers: it started, stopped, paused or jumped, or the scheduler is leaving.

```typescript fragment: generated from the declarations
type RecorderResetReason = "start" | "stop" | "pause" | "seek" | "detach";
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/recorder`

```text
values: AudioRecorder, MicrophoneInput, RollingAudioBuffer, overdub, punch
types: AudioRecorderCells, AudioRecorderOptions, AudioRecorderState, LoopTiming, MicrophoneOptions, MicrophoneState,
  NoteLength, OverdubOptions, PlacedTake, PunchOptions, Quantize, RecordOptions, RecordedAudio, RecordedAudioChunk,
  RecordedAudioSpan, RecorderResetReason, RecorderTransport, StreamRecordOptions
```

## Common errors

| Message                                                                                                                                                                                                 | Cause                                                                                                                                             | Fix                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RollingAudioBuffer needs positive integer channels and capacityFrames.`                                                                                                                                | Allocate at least one channel and one frame.                                                                                                      |
| `RollingAudioBuffer needs matching channels of equal length.`                                                                                                                                           | Match the configured channel count and give each channel the same frame count. Use the single array overload for mono only.                       |
| `RollingAudioBuffer needs ordered non-overlapping safe integer frames.`                                                                                                                                 | Supply absolute frames at or after the previous end. Clear before restarting the timeline.                                                        |
| `RollingAudioBuffer needs a nonnegative integer frame count.`                                                                                                                                           | Request zero or more whole frames within the safe integer range.                                                                                  |
| `NotAllowedError`, `NotFoundError`, `NotReadableError`, `OverconstrainedError`, `SecurityError` from `MicrophoneInput.open`                                                                             | `getUserMedia` refused: permission denied, no device, device busy                                                                                 | Branch on `error.name` and tell the user; ask again from a click.                                                                                                         |
| `MicrophoneInput needs navigator.mediaDevices.getUserMedia (a secure context).` (`NotSupportedError`)                                                                                                   | Insecure page or an environment without `mediaDevices`                                                                                            | Serve over https or localhost.                                                                                                                                            |
| `MicrophoneInput is disposed.`                                                                                                                                                                          | `connect` after `dispose`                                                                                                                         | Open a new input.                                                                                                                                                         |
| `AudioRecorder channels must be an integer from 1 to 32.`                                                                                                                                               | Invalid channel option                                                                                                                            | Choose an integer channel count from 1 to 32.                                                                                                                             |
| `AudioRecorder placement requires a positive bpm or a timeline.` / `AudioRecorder placement needs equal sample rates, got … and ….` / `AudioRecorder placement needs a mono take or … channels, got ….` | `overdub` or `punch` was given no tempo, a take at another sample rate, or a channel count the loop cannot take                                   | Pass `bpm` or `timeline`, record at the loop's rate (the context's), and use a mono take or one with the loop's channels.                                                 |
| `AudioRecorder overdub needs `atBeat` or a take with a startBeat.`                                                                                                                                      | The take was not recorded on an attached playing clock and no `atBeat` was given                                                                  | Pass `atBeat`, or attach the recorder to the clock before recording.                                                                                                      |
| `AudioRecorder punch needs fromBeat before toBeat, within one loop.`                                                                                                                                    | The region is empty, reversed or as long as the loop                                                                                              | Pass `fromBeat` < `toBeat`, shorter than the loop.                                                                                                                        |
| `AudioRecorder requires AudioWorklet support.` / `AudioRecorder worklet failed.`                                                                                                                        | Missing worklet support or processor failure                                                                                                      | Use a browser with AudioWorklet and inspect its audio processor error.                                                                                                    |
| `AudioRecorder AudioContext closed during recording.`                                                                                                                                                   | Caller closed the borrowed context mid-take                                                                                                       | Await `stop` or cancel the take before closing the context.                                                                                                               |
| `AudioRecorder time must be finite, non-negative seconds.` / `AudioRecorder stop must follow its start time.`                                                                                           | Invalid time, sub-frame length, or future Stop at/before the first frame                                                                          | Use finite non-negative seconds and at least one frame of capture. Past Stop times clamp to now; an invalid future Stop rejects only that request and preserves the take. |
| `AudioRecorder length must be positive seconds or a note value.` / `AudioRecorder requires a note value such as "4n" or "1m", got "…".`                                                                 | Invalid `length` or `quantize`                                                                                                                    | Use positive seconds, or `"<n>m"` / `"<n>n"` such as `"4m"`.                                                                                                              |
| `AudioRecorder record() takes `when`or`quantize`, not both.`                                                                                                                                            | Both an absolute time and a boundary were given                                                                                                   | Pass one.                                                                                                                                                                 |
| `AudioRecorder quantize needs clock.attach(recorder).` / `AudioRecorder length needs clock.attach(recorder).` (`InvalidStateError`)                                                                     | A bar or beat was asked of a recorder with no clock                                                                                               | `clock.attach(recorder)` first, or pass seconds.                                                                                                                          |
| `AudioRecorder quantize needs a playing clock.` / `AudioRecorder length needs a playing clock.` (`InvalidStateError`)                                                                                   | The attached clock is stopped or paused                                                                                                           | `clock.start()` first, or use `quantize: "none"` with a length in seconds.                                                                                                |
| `AudioRecorder already has an active take.` / `AudioRecorder has no started take to stop.`                                                                                                              | Record/stop lifecycle mismatch                                                                                                                    | `stop` or `cancel` the active take before recording another.                                                                                                              |
| `AudioRecorder stream needs a chunk writer.` (`TypeError`)                                                                                                                                              | `onChunk` is not a function.                                                                                                                      | Pass a chunk writer function, or omit `onChunk` for a buffered take.                                                                                                      |
| `AudioRecorder stop result does not match active take.` (`InvalidStateError`)                                                                                                                           | The Stop selector differs from the active recording mode.                                                                                         | Use `stop({ result: "span" })` for `record({ onChunk })`; use `stop()` for buffered `record()`.                                                                           |
| `AudioRecorder stream writer fell behind.`                                                                                                                                                              | More than 64 chunk writes remain pending                                                                                                          | Use a faster external writer or stop and retry with shorter takes.                                                                                                        |
| `AudioRecorder captured no frames.` / `AudioRecorder lost captured frames.` / `AudioRecorder lost captured frames: expected …`                                                                          | Missed interval or incomplete worklet transfer                                                                                                    | Preload `ready`, use future times, then retry the take.                                                                                                                   |
| `AudioRecorder render clock skipped more than two seconds.`                                                                                                                                             | Browser audio graph stopped running mid-take                                                                                                      | Retry while the AudioContext remains active; check device and browser load.                                                                                               |
| `AudioRecorder recording was cancelled.` (`AbortError`) / `AudioRecorder is disposed.`                                                                                                                  | Take cancelled (`cancel`, `signal`, a Stop at or before the first frame whose requested time is not future, a transport change) or owner disposed | Treat `AbortError` as cancellation, not an error UI; start a fresh take on a live recorder, or construct another owner.                                                   |
