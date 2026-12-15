---
title: WavePlayer
---

Range playback, selection, loading and offline stretch (`WavePlayer`), and a live seekable, rate-schedulable player with keylock and scratch (`LivePlayer`), from `@audiorective/player`.

## WavePlayer

`WavePlayer` loads audio, selects a range in the committed output timeline, and auditions it. Pass an optional borrowed offline stretch processor to render another duration while preserving pitch. It extends `AudioProcessor`, reuses core's `BufferPlayer`, and exposes `params.volume` with the standard `.value`, `$`, and scheduling methods. The caller supplies an `AudioContext`, routes its output, and disposes it when finished.

```typescript
import { WavePlayer } from "@audiorective/player";

const context = new AudioContext(); // or your existing context
const player = new WavePlayer(context);
player.output.connect(context.destination); // or your effects chain

try {
  await player.load("/audio/loop.wav");
  if (player.duration >= 2) player.setSelection({ start: 1, end: 2 });
} catch (error) {
  console.error(player.cells.error.value, error);
}

// From a user gesture:
// await player.audition(); // loop the selection
// player.pause();
// player.dispose(); // leaves context open
```

| Member                                                                            | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `load(source: string \| File \| AudioBuffer): Promise<void>`                      | Stops playback, clears range/loop/position and replaces the source. URL and File are decoded with the supplied context. An AudioBuffer is borrowed without decoding or copying. Loading cancels any pending stretch and restores ratio 1. Only the latest load may update state; superseded loads settle without updating it. A current failure rejects with the cause and also sets `cells.error`, so handle it in one place; a superseded load resolves silently.                              |
| `buffer: AudioBuffer \| null`, `duration: number`                                 | Current committed playback buffer and output duration in seconds. Read them together through `version` when audio and peaks must agree.                                                                                                                                                                                                                                                                                                                                                          |
| `setSelection(range: AudioRange \| null)`                                         | Sets a defensive copy. Finite endpoints must satisfy `0 <= start < end <= duration`. Invalid edits leave state unchanged. Clearing disables looping. A stopped player stays stopped; a playing session follows the new bounds while playing: a looping run whose playhead is inside the new range continues without a gap, anything else restarts from the playhead clamped into the new range.                                                                                                  |
| `play(options?: { when?: number; quantize?: Quantize }): Promise<number \| null>` | Resumes the supplied context, then starts or resumes from the playhead clamped into the current range (whole source without a range): a playhead before the range or at its end starts at the range start. `stop()` rewinds the playhead to the range start. `when` schedules the first sound and `quantize` waits for a clock boundary; see [Scheduled start](#scheduled-start). Resolves with the effective start time, or `null` when the call started nothing. Context resume errors reject. |
| `attachSourceAutomation(binding): () => void`                                     | Borrows a core `AutomationBinding` in source seconds for non-looping playback. Starts, re-anchors and stops it with the player; the returned function detaches and stops it without disposing the binding or player. See [Source-time automation](#source-time-automation-on-a-selection).                                                                                                                                                                                                       |
| `audition(): Promise<void>`                                                       | Enables looping, seeks to the selected start and plays. No selection means no action.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `pause()` / `stop()`                                                              | Pause holds position; stop resets to the selection start, or zero. Both cancel pending play requests.                                                                                                                                                                                                                                                                                                                                                                                            |
| `seek(seconds)`                                                                   | Clamps finite seconds to the committed output duration. A playing session continues from the new position, clamped into its bounds (a position outside the selection starts at the selection start); a stopped session remains stopped.                                                                                                                                                                                                                                                          |
| `setLooping(boolean)`                                                             | Loops the selection, or the whole source. Changing this during playback restarts from the current position (a re-trigger, not a seamless switch) and cancels an obsolete scheduled stop.                                                                                                                                                                                                                                                                                                         |
| `position`                                                                        | Current output seconds, a plain getter read per animation frame. It follows the audio clock at the committed buffer's native playback speed. Playback flags, selection and everything else observable are in `cells`.                                                                                                                                                                                                                                                                            |
| `cancelLoad(): void`                                                              | Cancels the active load, clears progress without an error, and ignores late results. Idle calls preserve the committed version.                                                                                                                                                                                                                                                                                                                                                                  |
| `dispose()`                                                                       | Idempotently cancels loads, edits and play requests, stops/disconnects owned audio and releases buffers/listeners. It never disposes the borrowed stretch processor. Leaves the caller context open. Mutating a disposed player throws `WavePlayer is disposed.` `options.signal` calls it on abort; `[Symbol.dispose]()` is the same call.                                                                                                                                                      |

`AudioRange` is `{ start: number; end: number }`. `WavePlayerSource`, `WavePlayerCells`, `WavePlayerOptions`, `WavePlayOptions`, `WaveStretchProcessor`, and `PlaybackVersion` are exported. Playback, selection, seek, and position use **committed output seconds**. Original source seconds remain available through `sourceDuration` and the mapping helpers below. With ratio 1 the timelines coincide.

### Scheduled start

`play({ when })` starts the sound at an absolute `AudioContext` time. For a source-time envelope, attach an [`AutomationBinding`](./automation.md#domain-adapters-and-waveform-composition) before playing so the player shares the effective start and handles edits:

```typescript
const detach = player.attachSourceAutomation(binding);
const when = context.currentTime + 0.1; // lookahead: leaves room for the context to resume
const started = await player.play({ when });
// started is the actual start time or null; the attachment schedules no envelope on null.
```

| Situation                                                 | Rule                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `when` omitted or already past when the start is issued   | Clamps to the current audio time, the same rule as `AutomationBinding`. `play()` awaits `context.resume()` first, so a near `when` can pass while it waits.                                                                                   |
| Resolved value                                            | The effective start time: `when` itself, or the clamped time. Anchor other schedules to this value, never to the requested one. A start at the requested future `when` is sample-accurate; a clamped start begins on the next render quantum. |
| Resolved `null`                                           | This call started nothing: no source, already playing or queued, or superseded before it resolved by any call that cancels or re-issues the start. Schedule nothing against it.                                                               |
| Before `when`                                             | The start is queued. `cells.isPlaying` is already true, the output is silent, and `position` holds the start offset. It advances from `when`.                                                                                                 |
| `play()` while queued                                     | No-op that resolves `null`. Pause or stop first to schedule a different time.                                                                                                                                                                 |
| `pause`, `stop`, `load`, a `setStretch` commit, `dispose` | Cancel the queued start; nothing sounds. Pause holds the start offset.                                                                                                                                                                        |
| `seek`, `setSelection`, `setLooping` while queued         | Keep the session and the same `when`. The start is re-issued from the new position and bounds, and a one-shot's end is measured from `when`. Only the re-issued start sounds.                                                                 |
| `when` is not a finite, non-negative number               | Rejects with `Start time must be finite, non-negative seconds.`                                                                                                                                                                               |

### Starting on a bar

`WavePlayer` is a clock scheduler like `AudioRecorder` and `ClipLauncher`: attach it, and `play({ quantize })` starts on the clock's next boundary with no beat arithmetic in the app.

```typescript
import { Clock } from "@audiorective/clock";

clock.attach(player);
clock.start();
const startedAt = await player.play({ quantize: "1m" }); // the next bar line of clock.meter
// player.cells.startsAt holds that time until the sound begins
```

`quantize` is `"none"` (default), `"1m"` (the next bar of `clock.meter`), `"2m"`, or a note value such as `"4n"` (the next beat). A call exactly on a boundary starts there, not on the next one; otherwise the boundary is the first one at least 50 ms ahead. `quantize` needs the player attached with `clock.attach(player)` and the clock playing, else `play()` rejects with `InvalidStateError`; pass `when` or `quantize`, not both. `play()` without options works unattached and plays now. `cells.startsAt` is the audio time a queued start (a future `when` or a quantize boundary) begins, `null` once it has begun. `stop()` or `pause()` cancels a queued start, and, while attached, leaving the transport (stop, pause, seek, detach) cancels any queued start, `when` or quantized; sound already playing continues. During a count-in (negative beats) a boundary can fall inside the count-in; to start at bar 1 pass `when: clock.timeline.beatToTime(0)`.

### Source-time automation on a selection

For a non-looping waveform selection with an `AutomationBinding` in original source seconds, attach the borrowed binding to the player. The player starts both on the same effective audio time and maps its output selection and committed stretch ratio into the binding's source-time range. No app operation token or copied selection state is needed.

```typescript
import { AutomationBinding, AutomationCurve, audioParamTarget } from "@audiorective/core/automation";

const envelope = new GainNode(context);
// Route the output through this envelope once; remove any direct destination connection.
player.output.connect(envelope);
envelope.connect(context.destination);
const curve = new AutomationCurve([
  { time: 0, value: 1, shape: "linear" },
  { time: player.sourceBuffer!.duration, value: 0, shape: "hold" },
]);
const binding = new AutomationBinding(context, curve, audioParamTarget(envelope.gain));
const detach = player.attachSourceAutomation(binding);

player.setSelection({ start: 1, end: 2 }); // output seconds
await player.play({ when: context.currentTime + 0.1 });
// curve.value = updatedPoints; // reprograms the remaining native automation
// Manual takeover: detach(); envelope.gain.value = 0.5;
// Cleanup: detach(); binding.dispose(); player.dispose(); envelope.disconnect();
```

The binding must use the player's exact `AudioContext`; the player borrows and stops it but never disposes it. Detaching stops automation and leaves playback running. Attach before playback or during a non-looping run; `setLooping(true)` and `audition()` are unavailable while a source binding is attached because a finite binding does not repeat over loops. Detach before manual target writes or changing the target. Curve edits remain live through `AutomationBinding` itself.

If selection changes while `play()` is still awaiting `context.resume()`, that play resolves `null` and starts neither sound nor automation. A selection edit after a future start has been queued reissues both at the same `when` with the new range. Starting a stretch edit cancels a queued start; an already-sounding run continues on its committed version until the stretch commits, then stops with its binding. Unattached WavePlayer playback keeps its normal behavior. See [Automation](./automation.md#domain-adapters-and-waveform-composition) for target adapters and manual control.

## Observing state reactively

`player.cells` is the only way to observe a WavePlayer, like every core processor: `selection`, `isLooping`, `isPlaying`, `loading`, `loadProgress`, `error`, `processing`, `version`, `playhead` and `startsAt`. Each is a `ReadonlyCell<T>`. Read `.value` (or call `$()`) inside an `effect`, a `computed`, or `useValue` from `@audiorective/react`, and the reader re-runs when the value changes; `cells.x.subscribe(listener, { immediate })` is the callback form. No manual teardown is involved beyond the effect's own.

```typescript
import { effect } from "@audiorective/core";

const stop = effect(() => {
  const { selection, loading, error } = player.cells;
  console.log(loading.value, selection.value, error.value);
});
// React: const loading = useValue(player.cells.loading);
```

The cells are read-only from outside: assigning `.value` is a type error and throws, and `$` takes no argument. Change state through the owner's methods (`setSelection`, `setLooping`, `load`, `cancelLoad`, `setStretch`, `play`, `pause`). An operation that changes several fields commits them as one batch, so an effect sees one coherent state, never a half-applied one: a finished load updates `version`, `selection`, `looping`, `loading`, `loadProgress` and `error` together, and a finished stretch updates `version`, the scaled `selection` and `processing` together. Calling owner methods inside an effect does not subscribe that effect to the state those methods read.

`buffer`, `duration` and `sourceBuffer` are tracked reads that change together with `cells.version`. The time-mapping helpers `sourceToOutput` and `outputToSource` are plain calculations that never subscribe an effect; an effect that only uses them reads `cells.version.value` first so it follows source replacement and stretch.

`cells.playhead` is `{ position, startedAt }`: it changes whenever the playhead is moved or restarted (play, pause, stop, seek, a loop or selection change, load, a stretch commit), so a paused seek is observable. `startedAt` is the audio-context time the playhead began advancing and `null` while it holds still. Read `player.position` per frame while it advances.

`cells.isPlaying` follows the transport: it turns true when a start is issued, including one queued for a future `when`, and false when playback stops. `position` is derived from the audio clock and stays a plain getter; read it per animation frame instead of observing it. `volume` is `params.volume`, a standard `SchedulableParam`.

## Loading state, progress and cancellation

`cells.loading` covers the whole source load. `loadProgress` is an immutable snapshot:

```typescript
type WaveLoadProgress = { phase: "download" | "read"; loadedBytes: number; totalBytes: number | null } | { phase: "decode" } | { phase: "peaks" };
```

URL streams report `download`; File streams report `read`. `totalBytes: null` means the size is unknown, including encoded HTTP bodies whose Content-Length describes compressed bytes. Show the bytes received and an indeterminate indicator. A trustworthy positive total supports a download fraction; decode and peaks have no percentage. Peaks reduction is synchronous: observers see its phase, but the browser need not paint it before completion. An AudioBuffer skips I/O and decode.

Progress is `null` when idle and briefly before a custom adapter reports its first phase. Successful load, failure, `cancelLoad()` and disposal clear it. `processing` remains the separate stretch-render state. `cells.loadProgress` changes with every phase and byte report:

```typescript
import { effect } from "@audiorective/core";

const stop = effect(() => {
  const { loading, loadProgress, error } = player.cells;
  console.log({ loading: loading.value, loadProgress: loadProgress.value, error: error.value });
});
// In the cancel button handler: player.cancelLoad();
// On observer cleanup: stop();
```

Cancellation or replacement prevents stale progress/results from updating the player. A superseded/cancelled `load` settles without publishing an error; inspect the current state rather than treating every resolution as a successful commit. Web Audio decoding already in progress cannot be interrupted; its result is ignored. Cancellation cannot interrupt synchronous peaks work once it has started. Current failures reject and populate `error`; retry with `load`.

### Reusing an existing URL/decode cache

`WavePlayerOptions.loadSource?: WaveSourceLoader` replaces **URL** loading; File inputs use the built-in loader. The adapter receives `(url, { context, signal, onProgress })` and returns `Promise<AudioBuffer>`. It reports actual `download`/`read` or `decode` phases through `onProgress`; the player owns the `peaks` phase, loading/error state, version commit and stale-result guards. A decoded cache hit can return its buffer without reporting artificial I/O phases. The buffer is borrowed and must be treated as immutable.

Detach this waiter's progress observers when `signal` aborts or the adapter settles. Shared cache work may continue for other readers; cancellation does not require aborting their request. Byte reports require non-negative safe integers, `totalBytes: null` or a total at least as large as `loadedBytes`. Invalid progress rejects the current load. `WaveLoadProgress` and `WaveSourceLoader` are exported from `@audiorective/player`.

Built-in HTTP loading rejects unsuccessful responses, text/SPA fallback content, and known-length transfers whose actual bytes do not match Content-Length. These failures clear loading/progress and permit retry; decoding errors retain the browser's message.

## Committed versions and offline stretch

Construct `new WavePlayer(context, { stretch })` with any structural `WaveStretchProcessor` exposing `process(input: AudioBuffer, options: { ratio: number; signal?: AbortSignal }): Promise<AudioBuffer>`. The player borrows that processor; the application owns its lifetime. A custom processor must leave the borrowed source buffer unchanged and return a new `AudioBuffer`. [`TimeStretch`](./effects-pitch.md#timestretch) implements this interface and takes private copies before processing.

`sourceBuffer: AudioBuffer | null` keeps the original loaded buffer. Treat its channel data as immutable while loaded. `cells.version: ReadonlyCell<PlaybackVersion | null>` publishes one committed revision:

```typescript
interface PlaybackVersion {
  readonly revision: number;
  readonly sourceRevision: number;
  readonly buffer: AudioBuffer;
  readonly peaks: import("@audiorective/core/peaks").PeakSummary;
  readonly ratio: number;
}
```

The metadata object is frozen. Its borrowed buffer and peak arrays are read-only by contract, rather than deeply frozen. `revision` increases on every committed load or edit; `sourceRevision` identifies the source across its edits. `ratio` is the requested duration ratio; actual output duration uses a whole-frame `Math.round(sourceBuffer.length * ratio)` target. Read `version.buffer` and `version.peaks` together for matching audio and display data.

`await player.setStretch(ratio)` always processes the original source, so successive ratios do not compound. While it runs, `processing` is true and the old version remains playable and visible. A current failure is one rejected promise: `setStretch` rejects with the cause, `cells.error` stays for load failures, and the version, selection, position and playback are preserved. Catch it at the call site and clear any busy indicator in `finally`; `cells.processing` reports the render meanwhile. Invalid arguments and a missing source or processor reject the same way. A newer edit cancels the older signal; stale results or failures settle without publication. Loading another source or disposing the player also cancels pending edits.

`setStretch` rejects with the cause on failure (the previous playable version stays), and a request superseded by a newer `setStretch`, `load` or `dispose` resolves without publishing. A successful edit commits audio and peaks together, stops playback, and scales selection and held position by the new duration divided by the previous duration. Loop mode is retained. Call `play()` or `audition()` from a user gesture to start the committed version. `setStretch(1)` restores the original buffer without invoking a processor. Ratios must be finite and positive; edits require a loaded source, and ratios other than 1 require a processor.

`sourceToOutput(seconds)` and `outputToSource(seconds)` map uniformly between the original and committed timelines using their actual durations. They clamp finite input to the relevant duration, return zero without a source, and reject nonfinite time. This is uniform offline editing, with no seamless live warp or arbitrary warp-marker map.

| Error                                                     | Fix                                                                                                                                                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Stretch ratio must be finite and positive.`              | Supply a finite ratio greater than zero.                                                                                                                                           |
| `No audio source is loaded.`                              | Await a successful load before editing.                                                                                                                                            |
| `WavePlayer needs a stretch processor.`                   | Supply `{ stretch }` at construction for a ratio other than 1.                                                                                                                     |
| `Stretch processor returned an incompatible AudioBuffer.` | Return the original sample rate and channel count, with exactly the rounded target frames. Samples must also satisfy the [PCM summary contract](./core-pcm.md#pcm-peak-summaries). |
| `Time must be finite seconds.`                            | Pass finite time to the mapping helpers.                                                                                                                                           |

## Compose offline stretch and a selector

This browser example uses the default Signalsmith engine (install the optional peer `signalsmith-stretch`). To use Rubber Band, pass `{ wasmUrl }` to `TimeStretch.load`: the file must implement the compatible C ABI and Audiorective does not supply it. Call playback methods from a user gesture.

```typescript
import { TimeStretch } from "@audiorective/effects/time-stretch";
import { WavePlayer } from "@audiorective/player";
import { mountWaveformSelector } from "@audiorective/widgets";

async function createEditor(context: AudioContext, root: HTMLElement) {
  const stretch = await TimeStretch.load(); // Signalsmith; pass { wasmUrl } to use Rubber Band instead
  const player = new WavePlayer(context, { stretch });
  const gain = new GainNode(context, { gain: 0.8 });
  player.output.connect(gain);
  gain.connect(context.destination);
  let selector: ReturnType<typeof mountWaveformSelector>;
  try {
    selector = mountWaveformSelector(root, { player });
  } catch (error) {
    player.dispose();
    stretch.dispose();
    gain.disconnect();
    throw error;
  }

  return {
    player,
    async load(source: string | File) {
      try {
        await player.load(source);
      } catch (error) {
        console.error(player.cells.error.value, error);
        throw error;
      }
    },
    async setStretch(ratio: number) {
      await player.setStretch(ratio); // returns after the coherent commit
    },
    dispose() {
      selector.dispose(); // detach every view before its shared owner
      player.dispose();
      stretch.dispose(); // player does not dispose this borrowed processor
      gain.disconnect();
      // context remains open for the application
    },
  };
}

const context = new AudioContext(); // or the application's existing context
let editor: Awaited<ReturnType<typeof createEditor>> | undefined;
try {
  editor = await createEditor(context, document.querySelector<HTMLElement>("#waveform")!);
  await editor.load("/audio/loop.wav"); // a File can be passed here too
  await editor.setStretch(1.5);
} catch (error) {
  console.error("Module loading, audio loading or rendering failed", error);
}
// From a file-input handler: await editor?.load(input.files![0]);
// From a play-button handler: await editor?.player.play();
// On unmount: editor?.dispose();
```

URL loading follows browser CORS rules; URL fetch and File decode failures reject and appear in player/selector error state. Catch module-fetch and compilation errors when calling `createEditor`; module hosting is separate from loading the audio source.

## Share a player between widgets

```typescript
import { WavePlayer } from "@audiorective/player";
import { mountWaveformSelector } from "@audiorective/widgets";

const context = new AudioContext();
const player = new WavePlayer(context);
player.output.connect(context.destination); // route once, even with two views
await player.load("/audio/loop.wav");

const first = mountWaveformSelector(document.querySelector<HTMLElement>("#first")!, { player });
const second = mountWaveformSelector(document.querySelector<HTMLElement>("#second")!, { player });
if (player.duration >= 1) player.setSelection({ start: 0.1, end: 1 });

first.dispose(); // player and second view remain usable
// Later: second.dispose(); player.dispose();
```

Loading through either view replaces the shared source. Each view keeps its own zoom, scroll, renderer, snap policy and plugin resources; audio and selection have one owner. Shared outputs are identical: route `player.output` once to avoid doubling the signal.

The [pure waveform selection plugin](./widgets-advanced.md#selection-plugin-api) can use `model: player` without importing audio into the pure view entry. An application can supply any structural model with a `cells.selection` cell and a `setSelection()` method. Pointer previews stay local to the view; release writes one selection command to the shared model, and `onCommit` runs afterward. Escape, cancellation, capture loss, detachment or external model replacement discards the preview. Detaching a view does not clear an external model.

See [Core](./core-pcm.md#pcm-peak-summaries) for pure PCM summaries, [TimeStretch](./effects-pitch.md#timestretch) for offline DSP, and [Widgets: advanced](./widgets-advanced.md) for visual plugins, custom drawing and snapping.

## LivePlayer

`LivePlayer` is one playhead on an `AudioBuffer` that you can move, re-time and scratch while it plays: a DJ deck, a practice loop with tempo and keylock, a sampler that scrubs. It extends `AudioProcessor`; unlike `WavePlayer` it has no selection, loading or stretch-render lifecycle, and it is built for live control. The caller supplies the context, routes `output`, and calls `dispose()`.

```typescript
import { LivePlayer } from "@audiorective/player";

const context = new AudioContext();
const player = new LivePlayer(context); // keylock needs the optional peer "signalsmith-stretch"
player.output.connect(context.destination);

await player.load(new AudioBuffer({ length: 48000 * 60, sampleRate: 48000 })); // your decoded AudioBuffer
player.params.keylock.value = true; // keep the pitch while the rate changes
player.params.rate.value = 1.08; // 8% faster, same pitch
player.params.pitch.value = 2; // key shift: two semitones up, same speed
player.play();

player.seek(30); // jump without a click, playing or not
player.setLoop({ start: 30, end: 38 });
player.params.rate.linearRampToValueAtTime(0.92, context.currentTime + 4); // a ramp the player follows
player.cells.position.subscribe((seconds) => console.log(seconds)); // display only: source seconds, wrapped inside the loop, refreshed every ~20 ms
const loopStart = player.positionAt(context.currentTime + 0.1); // audio maths (sync, loop decisions): the exact position at a scheduled time
```

Read `cells.position` to draw the playhead and `positionAt(contextTime)` for anything that decides audio, such as sync or a loop point: the cell lags by up to 20 ms and `positionAt` is exact at the time you ask for.

| Member                                                         | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new LivePlayer(context, options?)`                            | `options.rate`, `options.keylock` and `options.pitch` set the initial params. `options.stretch` is the Signalsmith factory (the default export of `signalsmith-stretch`); omit it to import the optional peer lazily, or pass `false` to skip it (no keylock, no pitch shift, no scrub, nothing to install).                                                                                                                                                                                                                                                                                                                                 |
| `ready: Promise<void>`                                         | Settles when the keylock engine exists. Rejects with an install hint when `signalsmith-stretch` is missing; playback without keylock, pitch and scrub works either way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `load(buffer)` / `unload()`                                    | Stops the player, clears the loop and puts the buffer on the deck. `load` resolves when the keylock engine holds the samples (if it is ready).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `play()` / `pause()`                                           | Start and hold at the playhead. Each fades in or out over 4 ms, so neither clicks. `onEnded` fires when playback reaches the end outside a loop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `seek(seconds)`                                                | Clamps into the buffer. While playing the new position is heard 10 ms later behind a 4 ms fade each way; while paused it only moves the playhead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `params.rate`                                                  | Playback rate 0.1 to 4, a `SchedulableParam`. `.value`, `setValueAtTime` and the ramp methods all work; the player samples the param every 20 ms and re-times the engine, so a ramp is followed in steps well under a cent of pitch. Negative rates are not accepted here; use `scrub`.                                                                                                                                                                                                                                                                                                                                                      |
| `params.keylock`                                               | `true` plays through Signalsmith Stretch (pitch stays), `false` through an `AudioBufferSourceNode` (pitch follows rate, like vinyl). Switchable while playing: a 4 ms fade out, the other engine started at the same source position, a 4 ms fade in. Until `cells.stretchReady`, `true` quietly keeps the buffer engine.                                                                                                                                                                                                                                                                                                                    |
| `params.pitch`                                                 | Key shift in semitones, -12 to +12 (fractions allowed, 0.01 is a cent), default 0; a plain `Param<number>`, not schedulable. Moves the pitch without changing the speed, independent of `keylock`: keylock on gives original pitch + `pitch`; keylock off gives the record-like pitch of `rate` + `pitch`. Values outside the range are clamped. Switchable while playing. A non-zero `pitch` plays through Signalsmith Stretch even with keylock off; `pitch` 0 with keylock off plays the buffer engine. Needs `cells.stretchReady`: until then, and for good with `stretch: false` or a failed load, the value is kept and has no effect. |
| `setLoop({ start, end } \| null)`                              | Loops a region in source seconds. Set it while the playhead is inside; `null` releases without a jump.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.position`                                               | Source seconds of the playhead, refreshed every ~20 ms while it moves and wrapped inside a loop. `positionAt(contextTime?)` is the exact read, and extrapolates from the model for any `contextTime` after the latest change.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.playing`, `loaded`, `stretchReady`, `loop`, `scrubbing` | Observable state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `scrub(rate \| null)`                                          | Scratch: plays at `rate` (any sign, zero allowed) from the playhead, playing or paused, until `scrub(null)`. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `stretchLatency`                                               | Seconds of delay the keylock engine adds, readable once `stretchReady` (about 0.12 s). The player already schedules the engine that much early, so heard audio and `positionAt` agree and `latency` (the `AudioProcessor` param) stays 0; delay compensation must not add it a second time. Read it when you align the output to another signal by hand.                                                                                                                                                                                                                                                                                     |
| `output`, `duration`, `buffer`, `effectiveRate`, `dispose()`   | The output node, buffer length, loaded buffer, the rate the playhead is moving at, and cleanup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

**Position model.** Neither engine reports a playhead, so the player keeps `anchorPos + (t - anchorTime) * rate` and re-anchors it on every rate, seek, loop, scrub or engine change. Measured against the heard audio (3 kHz bursts at rate 1.08, through a loop, both engines) it stays within 5 ms; the browser test `live-player.browser.test.ts` checks it.

**Pitch.** With keylock on, pitch stays within 2 cents of the source over rates 0.92 to 1.16 and through a live ramp (same test file).

**Key shift.** `params.pitch` adds semitones on top of that, at the same speed. The stretcher is told `pitch` with keylock on, and `pitch + 12 * log2(rate)` with keylock off, re-told on every rate change (a ramp is followed in the same ~20 ms steps as with the buffer engine). Measured at +12 and -12: 880.6 and 221.0 Hz from a 440 Hz sine at rate 1, 933.2 and 234.0 Hz at rate 1.06 with keylock off. Position, `stretchLatency` compensation, loops, seek, pause and scrub are unchanged; changing `pitch` re-tunes the running stretcher without a jump, and a change that moves between the buffer engine and the stretcher uses the 4 ms swap (`live-player-pitch.browser.test.ts`). Read `cells.stretchReady` to show whether the key shift can sound.

**Memory.** The Signalsmith node keeps its own copy of the samples on top of your `AudioBuffer`: about 21 MB for a 2-minute stereo track at 48 kHz. `unload()` and `load()` release it.

### Scratch

A platter or jog wheel moves the playhead at whatever speed the hand moves it: slowly, stopped, backwards. `scrub(rate)` does that. Call it **once per animation frame** while the hand is on the platter, with the rate the hand moved since the last frame (source seconds per second), and `scrub(null)` on release. Pointer events alone are not enough: a hand that stops sends no more moves, so the last rate would keep playing; a frame loop sees no movement and sends rate 0.

```ts fragment: pointer handlers on your own platter element, which the docs page does not have
let held = false;
let moved = 0; // source seconds the hand turned since the last frame
platter.onpointerdown = () => {
  held = true;
  let last = performance.now();
  const frame = (now: number) => {
    if (!held) return;
    const dt = (now - last) / 1000;
    last = now;
    player.scrub(dt > 0 ? moved / dt : 0); // 0 while the hand holds still
    moved = 0;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};
platter.onpointermove = (event) => {
  if (held) moved += event.movementX / 200; // your gesture: pixels to source seconds
};
platter.onpointerup = () => {
  held = false;
  player.scrub(null); // a playing deck resumes at params.rate, a paused one stays put
};
```

Signalsmith Stretch accepts zero and negative rates (checked by rendering a chirp: rate 0 holds one spectral frame, rate -1 plays the chirp backwards at its original pitch), so scrub uses it directly and the package needs no worklet player of its own. Three things follow from that engine:

- With keylock off the pitch follows the rate like a record (`12 * log2(|rate|)` semitones, clamped to -24..+12); with keylock on it stays. `params.pitch` is added on top of either.
- Rates under 0.03 in magnitude are muted. A frozen frame would otherwise hum while a held platter is still; the sound returns the moment the rate moves again.
- Reverse and slow scrubs come out a few dB quieter than forward play; scale `output` if that matters.

`scrub` needs `cells.stretchReady`; before that it does nothing. Scrubbing a playing player pauses nothing: `cells.playing` stays `true`, and `scrub(null)` resumes at `params.rate` (through a 4 ms swap if the engine changes).

### Signalsmith types

`StretchNode`, `StretchSchedule` and `StretchFactory` describe the `signalsmith-stretch` node, which ships no types, so an app that drives the node itself needs no local declaration. One trap they document: the offline render engine creates the node with `numberOfInputs: 0`, which is silent in a live `AudioContext` with no error. `LivePlayer` creates it as `{ numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }`; do the same if you build one yourself.

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/player`

```text
values: LivePlayer, WavePlayer
types: AudioRange, LivePlayerCells, LivePlayerOptions, LivePlayerParams, LoopRegion, PlaybackVersion, PlayerResetReason,
  PlayerTransport, Quantize, StretchConfigureOptions, StretchFactory, StretchNode, StretchSchedule, StretchSpan,
  WaveLoadProgress, WavePlayOptions, WavePlayerCells, WavePlayerOptions, WavePlayerSource, WaveSourceLoader,
  WaveStretchAnchor, WaveStretchProcessor
```

## Common errors

Loading, selection and playback messages from `WavePlayer`. Stretch and time-mapping messages are listed with [stretch](#committed-versions-and-offline-stretch); waveform view and plugin messages are in [Widgets](./widgets.md#common-errors).

| Message                                                                                                                | Cause                                                           | Fix                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `WavePlayer is disposed.`                                                                                              | Mutating after player cleanup                                   | Create a new WavePlayer; shared views must not dispose their caller's player.                                       |
| `Position must be finite seconds.` / `Start time must be finite, non-negative seconds.`                                | Invalid `seek` position or `play({ when })` time                | Pass finite seconds; `when` is an absolute `AudioContext` time, clamped to now.                                     |
| `WavePlayer play() takes `when`or`quantize`, not both.`                                                                | Both an absolute time and a boundary were given                 | Pass one.                                                                                                           |
| `WavePlayer requires a note value such as "4n" or "1m", got "…".`                                                      | Invalid `quantize`                                              | Use `"none"`, `"<n>m"` or `"<n>n"` such as `"1m"`.                                                                  |
| `WavePlayer quantize needs clock.attach(player).` (`InvalidStateError`)                                                | A boundary was asked of a player with no clock                  | `clock.attach(player)` first, or play now with no `quantize`.                                                       |
| `WavePlayer quantize needs a playing clock.` (`InvalidStateError`)                                                     | The attached clock is stopped or paused                         | `clock.start()` first, or play now with no `quantize`.                                                              |
| `Enter an audio URL.`                                                                                                  | Empty URL passed to `load`                                      | Supply a URL or File.                                                                                               |
| `Audio request failed: HTTP 404.` (status varies)                                                                      | URL response is unsuccessful                                    | Check the URL, access, and server response; call `load` again to recover.                                           |
| `Audio request returned text instead of audio.`                                                                        | URL served HTML/text                                            | Fix routing/proxy to return audio, then retry load.                                                                 |
| `Audio download size does not match Content-Length.`                                                                   | Truncated or incorrect byte length                              | Fix the transfer/length, then retry load.                                                                           |
| `Load progress needs non-negative byte counts and a null or matching total.` / `Unknown audio loading phase.`          | Invalid cache adapter reports                                   | Use download/read with safe byte counts or decode; total may be null.                                               |
| `Audio file has no playable duration.`                                                                                 | Decoded audio has zero duration                                 | Supply audio with a positive duration.                                                                              |
| `Selection must satisfy 0 <= start < end <= duration (finite seconds).`                                                | Invalid programmatic range                                      | Await loading, then pass ordered finite endpoints within duration, or `null`.                                       |
| `LivePlayer keylock and scrub need the optional peer dependency "signalsmith-stretch" (pnpm add signalsmith-stretch).` | `LivePlayer.ready` rejected: the optional peer is not installed | `pnpm add signalsmith-stretch`, or construct with `{ stretch: false }` to use the player without keylock and scrub. |
| `LivePlayer loop needs 0 <= start < end.`                                                                              | `setLoop` got a region that is empty, reversed or negative      | Pass `{ start, end }` with `0 <= start < end` in source seconds, or `null`.                                         |
| `Source automation must use the player's AudioContext.`                                                                | Binding uses another audio clock                                | Construct it with the same `AudioContext` as the player.                                                            |
| `Source automation requires non-looping playback.`                                                                     | Loop requested with finite source automation                    | Detach the binding before looping, or play the selection once.                                                      |
