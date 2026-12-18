---
title: WavePlayer
---

Range playback, selection, loading and offline stretch (`WavePlayer`), and a live seekable, rate-schedulable player with keylock and scratch (`LivePlayer`), from `@audiorective/player`.

## WavePlayer

`WavePlayer` loads audio, selects a range of it and plays that range. It can render a longer or shorter copy with an offline stretch processor. The caller supplies the `AudioContext`, routes `output` and calls `dispose()`.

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

Use `play`, `pause`, `stop`, `seek`, `setSelection`, `setLooping` and `audition` to control playback. Read `position` per animation frame. Playback, selection, seek and position use output seconds, which equal source seconds until you stretch. The [Reference](#reference) lists every member.

### Scheduled start

`play({ when })` starts the sound at an absolute `AudioContext` time and resolves with the effective start time, or `null` when it started nothing. Anchor other schedules to the resolved value. To run a source-time envelope with the sound, attach an [`AutomationBinding`](./automation.md#domain-adapters-and-waveform-composition) before playing:

```typescript
const detach = player.attachSourceAutomation(binding);
const when = context.currentTime + 0.1; // lookahead: leaves room for the context to resume
const started = await player.play({ when });
// started is the actual start time or null; the attachment schedules no envelope on null.
```

### Starting on a bar

`WavePlayer` is a clock scheduler like `AudioRecorder` and `ClipLauncher`: attach it, and `play({ quantize })` starts on the clock's next boundary with no beat arithmetic in the app.

```typescript
import { Clock } from "@audiorective/clock";

clock.attach(player);
clock.start();
const startedAt = await player.play({ quantize: "1m" }); // the next bar line of clock.meter
// player.cells.startsAt holds that time until the sound begins
```

`quantize` needs the player attached with `clock.attach(player)` and the clock playing. Pass `when` or `quantize`, not both. `cells.startsAt` holds the queued start time until the sound begins.

### Source-time automation on a selection

To follow a non-looping selection with an `AutomationBinding` in original source seconds, attach the binding to the player. The player starts both on the same audio time.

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

The binding must use the player's `AudioContext`, and looping is unavailable while it is attached. Detach before you write to the target by hand. See [Automation](./automation.md#domain-adapters-and-waveform-composition) for target adapters and manual control.

## Observing state reactively

`player.cells` is how you observe a `WavePlayer`. Read a cell's `.value` inside an `effect`, a `computed` or `useValue` from `@audiorective/react`, and the reader re-runs when it changes.

```typescript
import { effect } from "@audiorective/core";

const stop = effect(() => {
  const { selection, loading, error } = player.cells;
  console.log(loading.value, selection.value, error.value);
});
// React: const loading = useValue(player.cells.loading);
```

Change state through the player's methods. See `WavePlayerCells` in the [Reference](#reference).

## Loading state, progress and cancellation

`cells.loading` covers the whole source load, and `cells.loadProgress` reports its phase and bytes. Show the bytes received with an indeterminate indicator, because `totalBytes` can be `null`. Call `cancelLoad()` from a cancel button.

`cells.loadProgress` changes with every phase and byte report:

```typescript
import { effect } from "@audiorective/core";

const stop = effect(() => {
  const { loading, loadProgress, error } = player.cells;
  console.log({ loading: loading.value, loadProgress: loadProgress.value, error: error.value });
});
// In the cancel button handler: player.cancelLoad();
// On observer cleanup: stop();
```

A superseded or cancelled `load` settles without publishing an error, so inspect the current state instead of treating every resolution as a successful commit. A current failure rejects and fills `cells.error`; retry with `load`.

### Reusing an existing URL/decode cache

Pass `loadSource` in `WavePlayerOptions` to load URLs through your own decode cache. It receives the URL and reports progress, and the player keeps the loading state and the stale-result guards. See `WavePlayerOptions` and `WaveSourceLoader` in the [Reference](#reference).

## Committed versions and offline stretch

Construct `new WavePlayer(context, { stretch })` with a `WaveStretchProcessor`. The player borrows it, so you dispose it. [`TimeStretch`](./effects-pitch.md#timestretch) implements this interface. `cells.version` holds the committed audio and its peaks, and `sourceBuffer` keeps the original.

`await player.setStretch(ratio)` renders the original source at a new duration ratio, and `setStretch(1)` restores it. Catch its rejection at the call site and clear any busy indicator in `finally`. Playback stops when a stretch commits. `sourceToOutput(seconds)` and `outputToSource(seconds)` map between the original and committed timelines.

| Error                                                     | Fix                                                                                                                                                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Stretch ratio must be finite and positive.`              | Supply a finite ratio greater than zero.                                                                                                                                           |
| `No audio source is loaded.`                              | Await a successful load before editing.                                                                                                                                            |
| `WavePlayer needs a stretch processor.`                   | Supply `{ stretch }` at construction for a ratio other than 1.                                                                                                                     |
| `Stretch processor returned an incompatible AudioBuffer.` | Return the original sample rate and channel count, with exactly the rounded target frames. Samples must also satisfy the [PCM summary contract](./core-pcm.md#pcm-peak-summaries). |
| `Time must be finite seconds.`                            | Pass finite time to the mapping helpers.                                                                                                                                           |

## Compose offline stretch and a selector

This example uses the default Signalsmith engine (install the optional peer `signalsmith-stretch`). To use Rubber Band, pass `{ wasmUrl }` to `TimeStretch.load`. Call playback methods from a user gesture.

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

URL loading follows browser CORS rules. Catch module-fetch and compilation errors when calling `createEditor`.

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

Each view keeps its own zoom, scroll and renderer, while audio and selection have one owner. Route `player.output` once. The [pure waveform selection plugin](./widgets-advanced.md#selection-plugin-api) can take `model: player`, or any structural model with a `cells.selection` cell and a `setSelection()` method.

See [Core](./core-pcm.md#pcm-peak-summaries) for pure PCM summaries, [TimeStretch](./effects-pitch.md#timestretch) for offline DSP, and [Widgets: advanced](./widgets-advanced.md) for visual plugins, custom drawing and snapping.

## LivePlayer

`LivePlayer` is one playhead on an `AudioBuffer` that you can move, re-time and scratch while it plays: a DJ deck, a practice loop with tempo and keylock, a sampler that scrubs. Unlike `WavePlayer` it has no selection, loading or stretch-render lifecycle. The caller supplies the context, routes `output` and calls `dispose()`.

Try [DJ Booth](/showroom/apps/dj-booth/?controller). Start deck A, drag the jog wheel to scratch, then release it to resume playback. The [deck engine](https://github.com/rytho-ai/audiorective/blob/main/apps/dj-booth/src/engine/engine.ts) creates one `LivePlayer` per deck.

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

Read `cells.position` to draw the playhead and `positionAt(contextTime)` for anything that decides audio. Keylock needs the optional peer `signalsmith-stretch`; pass `stretch: false` to skip it. The [Reference](#reference) lists every member and param.

### Scratch

`scrub(rate)` moves the playhead at whatever speed a hand moves it: slowly, stopped, backwards. Call it once per animation frame while the hand is on the platter, and `scrub(null)` on release.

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

`scrub` needs `cells.stretchReady`; before that it does nothing.

### Signalsmith types

`StretchNode`, `StretchSchedule` and `StretchFactory` describe the `signalsmith-stretch` node, which ships no types, so an app that drives the node itself needs no local declaration. Create the node with `numberOfInputs: 1`, as `LivePlayer` does. The offline engine uses 0, which is silent in a live context.

## Reference

### Loading, selection and stretch

<!-- api: player WavePlayer WavePlayerOptions WavePlayerCells WavePlayOptions WavePlayerSource AudioRange PlaybackVersion WaveLoadProgress WaveSourceLoader WaveStretchProcessor WaveStretchAnchor -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/player. Edit the JSDoc in packages/player/src, not this block. -->

Headless audio loading, range playback and non-destructive stretch. The caller owns context and routing, and calls `dispose()`. It loads audio, selects a range in the committed output timeline and auditions it, and reuses core's `BufferPlayer`. `params.volume` is a standard `SchedulableParam`. Pass an optional borrowed offline stretch processor to render another duration while preserving pitch. Playback, selection, seek and `position` use committed output seconds; original source seconds remain available through `sourceBuffer` and the mapping helpers `sourceToOutput` and `outputToSource`. With ratio 1 the two timelines coincide. It is also a clock scheduler: `clock.attach(player)` lets `play({ quantize })` start on a bar line. Loading through a shared view replaces the shared source for every view. Route `output` once, even with two views, to avoid doubling the signal. `options.signal` calls `dispose()` on abort; `[Symbol.dispose]()` is the same call. Mutating a disposed player throws `WavePlayer is disposed.`

```typescript fragment: generated from the declarations
class WavePlayer extends AudioProcessor<
  {
    volume: SchedulableParam;
  },
  WavePlayerCells
> {
  constructor(context: AudioContext, options?: WavePlayerOptions);
  schedule(): void;
  reset(reason: PlayerResetReason): void;
  attached(handle: PlayerTransport): () => void;
  get output(): AudioNode;
  get buffer(): AudioBuffer | null;
  get duration(): number;
  get sourceBuffer(): AudioBuffer | null;
  sourceToOutput(seconds: number): number;
  outputToSource(seconds: number): number;
  get position(): number;
  attachSourceAutomation(binding: AutomationBinding): () => void;
  play(options?: WavePlayOptions): Promise<number | null>;
  pause(): void;
  stop(): void;
  seek(position: number): void;
  setSelection(selection: AudioRange | null): void;
  setLooping(looping: boolean): void;
  audition(): Promise<void>;
  setStretch(ratio: number): Promise<void>;
  cancelLoad(): void;
  load(source: WavePlayerSource): Promise<void>;
  dispose(): void;
}
```

| Member                     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schedule()`               | Clock scheduler contract: a player schedules nothing per window; `clock.attach(player)` only gives it the transport `play({ quantize })` reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `reset()`                  | Clock scheduler contract: leaving the transport (stop, pause, seek, detach) cancels a start still queued, quantized or `when`; playback already sounding continues.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `attached()`               | Clock scheduler contract: called by `clock.attach`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `output`                   | The player's output node; `volume` is applied here, so connect it like any node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `buffer`                   | The committed playback buffer (after any stretch), borrowed; treat its PCM as immutable while in use. Tracked; changes together with `cells.version`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `duration`                 | Seconds in the committed playback buffer. Tracked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `sourceBuffer`             | The loaded audio before any stretch (`setStretch` leaves it untouched); null when nothing is loaded. Treat its channel data as immutable while loaded. Tracked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `sourceToOutput()`         | Maps source seconds to committed output seconds, uniformly, using the actual durations. Clamps finite input, returns 0 without a source and throws `Time must be finite seconds.` for a non-finite time. Uniform offline editing only: there is no live warp or warp-marker map. Tracked: re-evaluates when a load or stretch changes the mapping.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `outputToSource()`         | Maps committed output seconds back to source seconds; the inverse of `sourceToOutput`, with the same clamping and errors. Tracked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `position`                 | Playhead in seconds of the (stretched) output audio, from 0 to `duration`; wraps inside the selection while looping. Tracked by the clock, not by cells.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `attachSourceAutomation()` | Borrow an `AutomationBinding` in original source seconds and follow this player's non-looping playback. The returned function detaches and stops it without disposing the binding or the player. The player starts and stops the binding on the same effective audio time as the sound, and maps its output selection and committed stretch ratio into the binding's source-time range, so the app needs no operation token or copied selection state. The binding must use the player's exact `AudioContext` (`Source automation must use the player's AudioContext.`). Attach before playback or during a non-looping run. `setLooping(true)` and `audition()` are unavailable while a binding is attached, because a finite binding does not repeat over loops (`Source automation requires non-looping playback.`). Detach before manual target writes or before changing the target; curve edits stay live through the binding itself. Detaching leaves playback running. If the selection changes while `play()` is still awaiting `context.resume()`, that play resolves `null` and starts neither sound nor automation. A selection edit after a future start was queued reissues both at the same `when`. A stretch edit cancels a queued start; a sounding run continues on its committed version until the stretch commits, then stops with its binding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `play()`                   | Starts playback and resolves with the audio time at which sound starts, or null when this call started nothing (nothing loaded, already playing, or superseded by a newer command). `when` is an absolute `AudioContext` time. When omitted or already past, it clamps to the current audio time; `play()` awaits `context.resume()` first, so a near `when` can pass while it waits. A non-finite or negative `when` rejects with `Start time must be finite, non-negative seconds.` The resolved value is the effective start time (`when` itself, or the clamped time): anchor other schedules to it, never to the requested time. A start at a requested future `when` is sample-accurate; a clamped start begins on the next render quantum. Before `when` the start is queued: `cells.isPlaying` is already true, the output is silent, and `position` holds the start offset. Calling `play()` while queued is a no-op that resolves `null`; pause or stop first to schedule a different time. `pause`, `stop`, `load`, a `setStretch` commit and `dispose` cancel the queued start. `seek`, `setSelection` and `setLooping` while queued keep the session and the same `when` and re-issue the start from the new position and bounds; a one-shot's end is measured from `when`. It starts at the playhead (`position`) clamped into the selection: a playhead before the selection or at/past its end starts at the selection start, otherwise it continues from where it is; `stop()` rewinds the playhead to the selection start. `quantize` waits for the clock's next boundary (see `WavePlayOptions`); `stop()` or, while attached, the clock stopping, pausing, seeking or detaching cancels a start still queued (`when` or `quantize`), resolving this call `null`; sound already playing continues. With `quantize` it rejects with `InvalidStateError` when the player is not attached to a Clock or the clock is not playing, and with `RangeError` when `when` is also given. |
| `pause()`                  | Pauses at the playhead, keeping it; also cancels a start still queued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `stop()`                   | Stops and rewinds the playhead to the selection start (or 0); also cancels a start still queued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `seek()`                   | Moves the playhead (seconds, clamped to the duration). While playing, playback continues from there (clamped into the selection, so a position outside it starts at the selection start); while stopped or paused it only moves the playhead. Throws `RangeError` for a non-finite position.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `setSelection()`           | Commits the playback range in output seconds (`0 <= start < end <= duration`), or `null` for the whole buffer (which also turns looping off). It can change while playing: a looping run whose playhead is inside the new range keeps going without a gap, anything else restarts from the playhead clamped into the new range. Throws `RangeError` for an invalid range.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `setLooping()`             | Loops the selection (or the whole buffer). While playing it restarts from the current position, so expect a re-trigger rather than a seamless switch. Throws while source automation is attached.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `audition()`               | Loops the current selection from its start and plays it; does nothing when nothing is selected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `setStretch()`             | Re-renders the output from the immutable original at `ratio` (output duration / original duration; 1 restores it) and commits audio and peaks, stopping playback at the committed playhead. It rejects with the cause on failure (and the previous playable version stays); a request superseded by a newer `setStretch()`, `load()` or `dispose()` resolves without publishing. Rejects with `RangeError` for a non-positive or non-finite ratio and `Error` when nothing is loaded or a ratio other than 1 has no stretch processor (`WavePlayer needs a stretch processor.`). It always processes the original source, so successive ratios do not compound. While it runs, `cells.processing` is true and the old version stays playable and visible; clear any busy indicator in `finally`. A failure leaves the version, selection, position and playback as they were, and `cells.error` stays for load failures. A successful edit commits audio and peaks together, stops playback, and scales the selection and held position by the new duration divided by the previous duration; loop mode is retained. Call `play()` or `audition()` from a user gesture to start the committed version. `setStretch(1)` restores the original buffer without invoking a processor. A newer edit cancels the older one; loading another source or disposing the player also cancels pending edits.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `cancelLoad()`             | Cancel this load without publishing an error, and clear progress. Late decode/cache results are ignored: Web Audio decoding already in progress cannot be interrupted, and synchronous peaks work cannot be cancelled once started. An idle call preserves the committed version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `load()`                   | Replacing the source cancels playback, selection, loop and any older load. A failed load rejects with the cause and also writes `cells.error`, so handle it in one place. A URL or File is decoded with the supplied context; an `AudioBuffer` is borrowed without decoding or copying. Loading cancels any pending stretch and restores ratio 1, and clears the range, loop and position. Retry a failed load by calling `load` again. A load superseded by a newer `load()`, `cancelLoad()` or `dispose()` resolves silently and touches neither `cells.error` nor the new load's state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `dispose()`                | Stops playback, cancels pending loads and stretches, and releases the audio nodes; safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `params.volume`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cells.selection`          | Committed selection in output seconds; the object is frozen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.isLooping`          | Whether playback repeats its selection or full buffer; initially false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cells.isPlaying`          | Transport flag: true from the moment a start is issued, including one queued for a future `when`, until playback stops.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cells.loading`            | Whether source loading is in progress; initially false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cells.loadProgress`       | Current loading phase and byte progress; null when no load is active.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `cells.error`              | Latest failure text; null when no error is recorded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cells.processing`         | Whether a stretch request is in progress; initially false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cells.version`            | The committed audio/peaks revision; null while empty or loading.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `cells.playhead`           | Changes whenever the playhead is moved or restarted (play, pause, stop, seek, loop or selection change, load, stretch): `position` is the playhead at that moment and `startedAt` the audio-context time it began advancing, null while it holds still. While advancing, read `player.position` per frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cells.startsAt`           | Audio-context time a queued start (a future `when` or a quantize boundary) begins sounding; null once it has begun or when none is queued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

```typescript fragment: generated from the declarations
interface WavePlayerOptions {
  stretch?: WaveStretchProcessor;
  loadSource?: WaveSourceLoader;
  signal?: AbortSignal;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stretch`    | Borrowed stretch processor; without one stretch requests cannot be processed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `loadSource` | Optional URL/cache adapter that replaces URL loading; File inputs use the built-in loader. It receives `(url, { context, signal, onProgress })` and returns `Promise<AudioBuffer>`. It reports actual `download`/`read` or `decode` phases through `onProgress`; the player owns the `peaks` phase, loading and error state, version commit and stale-result guards. A decoded cache hit can return its buffer without reporting artificial I/O phases. The returned buffer is borrowed and must be treated as immutable. Detach this waiter's progress observers when `signal` aborts or the adapter settles; shared cache work may continue for other readers. Byte reports need non-negative safe integers and `totalBytes: null` or a total at least as large as `loadedBytes`; invalid progress rejects the current load. The built-in HTTP loading rejects unsuccessful responses, text or SPA fallback content, and known-length transfers whose actual bytes do not match Content-Length. These failures clear loading and progress and allow a retry. |
| `signal`     | Aborting the signal calls `dispose()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Observable state. Effects, `computed` and `useValue` track these and re-run when a value changes; `cells.x.subscribe(listener, { immediate })` is the callback form. The cells are read-only from outside: assigning `.value` is a type error and throws. Change state through `setSelection`, `setLooping`, `load`, `cancelLoad`, `setStretch`, `play` and `pause`. An operation that changes several fields commits them as one batch, so an effect never sees a half-applied state: a finished load updates `version`, `selection`, `isLooping`, `loading`, `loadProgress` and `error` together, and a finished stretch updates `version`, the scaled `selection` and `processing` together. Calling owner methods inside an effect does not subscribe that effect to the state those methods read. `buffer`, `duration` and `sourceBuffer` are tracked reads that change together with `cells.version`. `sourceToOutput` and `outputToSource` are plain calculations that never subscribe an effect; an effect that only uses them reads `cells.version.value` first so it follows source replacement and stretch.

```typescript fragment: generated from the declarations
type WavePlayerCells = {
  selection: ReadonlyCell<Readonly<AudioRange> | null>;
  isLooping: ReadonlyCell<boolean>;
  isPlaying: ReadonlyCell<boolean>;
  loading: ReadonlyCell<boolean>;
  loadProgress: ReadonlyCell<WaveLoadProgress | null>;
  error: ReadonlyCell<string | null>;
  processing: ReadonlyCell<boolean>;
  version: ReadonlyCell<PlaybackVersion | null>;
  playhead: ReadonlyCell<
    Readonly<{
      position: number;
      startedAt: number | null;
    }>
  >;
  startsAt: ReadonlyCell<number | null>;
};
```

| Member         | What it does                                                                                                                                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `selection`    | Committed selection in output seconds; the object is frozen.                                                                                                                                                                                                                                               |
| `isLooping`    | Whether playback repeats its selection or full buffer; initially false.                                                                                                                                                                                                                                    |
| `isPlaying`    | Transport flag: true from the moment a start is issued, including one queued for a future `when`, until playback stops.                                                                                                                                                                                    |
| `loading`      | Whether source loading is in progress; initially false.                                                                                                                                                                                                                                                    |
| `loadProgress` | Current loading phase and byte progress; null when no load is active.                                                                                                                                                                                                                                      |
| `error`        | Latest failure text; null when no error is recorded.                                                                                                                                                                                                                                                       |
| `processing`   | Whether a stretch request is in progress; initially false.                                                                                                                                                                                                                                                 |
| `version`      | The committed audio/peaks revision; null while empty or loading.                                                                                                                                                                                                                                           |
| `playhead`     | Changes whenever the playhead is moved or restarted (play, pause, stop, seek, loop or selection change, load, stretch): `position` is the playhead at that moment and `startedAt` the audio-context time it began advancing, null while it holds still. While advancing, read `player.position` per frame. |
| `startsAt`     | Audio-context time a queued start (a future `when` or a quantize boundary) begins sounding; null once it has begun or when none is queued.                                                                                                                                                                 |

```typescript fragment: generated from the declarations
interface WavePlayOptions {
  when?: number;
  quantize?: Quantize;
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `when`     | Absolute audio-context seconds at which sound starts. A past time clamps to now. Default: now. Not with `quantize`.                                                                                                                                                                                                                                                                                                                                         |
| `quantize` | Start at the next boundary of the attached, playing clock (`"1m"` the next bar line); a call exactly on a boundary starts there, not on the next one. Default `"none"`. `play()` rejects with `InvalidStateError` when the player is not attached to a Clock (`clock.attach(player)`) or the clock is not playing. During a count-in (negative beats) a boundary can fall inside the count-in; to start at bar 1 pass `when: clock.timeline.beatToTime(0)`. |

```typescript fragment: generated from the declarations
type WavePlayerSource = string | File | AudioBuffer;
```

Seconds in the currently committed playback buffer, independent of any view.

```typescript fragment: generated from the declarations
type AudioRange = {
  start: number;
  end: number;
};
```

| Member  | What it does                                              |
| ------- | --------------------------------------------------------- |
| `start` | Inclusive selection boundary in committed output seconds. |
| `end`   | Exclusive selection boundary in committed output seconds. |

One committed revision of the playable audio, published as `cells.version`. The metadata object is frozen; its borrowed buffer and peak arrays are read-only by contract. Read `buffer` and `peaks` together for matching audio and display data.

```typescript fragment: generated from the declarations
interface PlaybackVersion {
  readonly revision: number;
  readonly sourceRevision: number;
  readonly buffer: AudioBuffer;
  readonly peaks: PeakSummary;
  readonly ratio: number;
}
```

| Member           | What it does                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `revision`       | Committed playback revision; increases on every committed load or edit.                                                                                |
| `sourceRevision` | Original-source revision; retained across stretches of the same source.                                                                                |
| `buffer`         | Committed playback audio; its duration and frame positions use output coordinates.                                                                     |
| `peaks`          | Peak summary of the committed playback buffer, aligned to its sample frames.                                                                           |
| `ratio`          | Requested output duration / original duration, rounded to a whole frame: the actual output length is `Math.round(sourceBuffer.length * ratio)` frames. |

Source I/O behind WavePlayer's loading lifecycle, published as `cells.loadProgress`; no playback or view state. It is null when idle, and before a custom adapter reports its first phase. URL streams report `download` and File streams report `read`. `totalBytes: null` means the size is unknown, including encoded HTTP bodies whose Content-Length describes compressed bytes: show the bytes received and an indeterminate indicator. A trustworthy positive total supports a download fraction; `decode` and `peaks` have no percentage. Peaks reduction is synchronous, so observers see its phase but the browser need not paint it. An `AudioBuffer` source skips I/O and decode. A successful load, a failure, `cancelLoad()` and disposal clear it.

```typescript fragment: generated from the declarations
type WaveLoadProgress =
  | Readonly<{
      phase: "download" | "read";
      loadedBytes: number;
      totalBytes: number | null;
    }>
  | Readonly<{
      phase: "decode";
    }>
  | Readonly<{
      phase: "peaks";
    }>;
```

A source adapter may borrow a shared decode cache. Respect the signal for this consumer; shared work may continue. The block discards stale progress/results.

```typescript fragment: generated from the declarations
type WaveSourceLoader = (
  url: string,
  options: {
    context: AudioContext;
    signal: AbortSignal;
    onProgress: (
      progress: Exclude<
        WaveLoadProgress,
        {
          phase: "peaks";
        }
      >,
    ) => void;
  },
) => Promise<AudioBuffer>;
```

A processor is borrowed; its lifetime belongs to the caller. `TimeStretch` from `@audiorective/effects/time-stretch` satisfies it. A custom processor must leave the borrowed input buffer unchanged and return a new `AudioBuffer` with the input's sample rate and channel count and exactly the rounded target frame count (`Math.round(sourceBuffer.length * ratio)`).

```typescript fragment: generated from the declarations
interface WaveStretchProcessor {
  process(
    input: AudioBuffer,
    options: {
      ratio: number;
      anchors?: readonly WaveStretchAnchor[];
      signal?: AbortSignal;
    },
  ): Promise<AudioBuffer>;
}
```

| Member      | What it does                                                                              |
| ----------- | ----------------------------------------------------------------------------------------- |
| `process()` | Returns a stretched buffer; the borrowed processor must honor cancellation when supplied. |

```typescript fragment: generated from the declarations
type WaveStretchAnchor = Readonly<{
  sourceFrame: number;
  outputFrame: number;
}>;
```

| Member        | What it does                                                                       |
| ------------- | ---------------------------------------------------------------------------------- |
| `sourceFrame` | Source position in sample frames per channel, measured from frame 0.               |
| `outputFrame` | Corresponding output position in sample frames per channel, measured from frame 0. |

<!-- /api -->

### Clock attachment

<!-- api: player Quantize PlayerTransport PlayerResetReason -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/player. Edit the JSDoc in packages/player/src, not this block. -->

"none" starts at once; otherwise the next boundary of an attached playing clock: "1m" a bar of its meter (4 beats in 4/4), "2m" two bars, "4n" a beat, "8n" half a beat. A call exactly on a boundary starts there, not on the next one; otherwise the first boundary at least 50 ms ahead. During a count-in (negative beats) a boundary can fall inside the count-in; to start at bar 1 pass `when: clock.timeline.beatToTime(0)`.

```typescript fragment: generated from the declarations
type Quantize = "none" | `${number}m` | `${number}n`;
```

The part of a clock's `SchedulerHandle` a player reads; `clock.attach(player)` supplies it.

```typescript fragment: generated from the declarations
type PlayerTransport = Readonly<{
  timeline: {
    timeToBeat(time: number): number;
    beatToTime(beat: number): number;
  };
  state: Readonly<{
    value: "stopped" | "playing" | "paused";
  }>;
  meter: Readonly<{
    value: readonly [number, number];
  }>;
  detach(): void;
}>;
```

| Member     | What it does                                                                     |
| ---------- | -------------------------------------------------------------------------------- |
| `timeline` | `timeToBeat` takes audio-context time in seconds; `beatToTime` returns it.       |
| `state`    | Borrowed transport-state reader used by quantized playback.                      |
| `meter`    | Borrowed meter reader used to resolve bar-based quantization.                    |
| `detach`   | Stops following the clock; later quantized playback requires another attachment. |

Why a clock resets its schedulers: it started, stopped, paused or jumped, or the scheduler is leaving.

```typescript fragment: generated from the declarations
type PlayerResetReason = "start" | "stop" | "pause" | "seek" | "detach";
```

<!-- /api -->

### Live deck

<!-- api: player LivePlayer LivePlayerOptions LivePlayerParams LivePlayerCells LoopRegion -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/player. Edit the JSDoc in packages/player/src, not this block. -->

A live player: one playhead on an `AudioBuffer` that can be moved, re-timed and scratched while it plays. - `rate` is a schedulable param; `keylock` switches pitch preservation live. Keylock off plays an `AudioBufferSourceNode` (pitch follows rate); keylock on plays a Signalsmith Stretch node. Switching, `seek()` and `pause()` hide the swap behind a 4 ms fade each way. - `pitch` shifts the key in semitones without changing the speed. A non-zero pitch always plays through Signalsmith Stretch, with keylock off too (then the stretcher is also told the record-like pitch of `rate`); at 0 with keylock off the buffer path plays. - `cells.position` is the source-time playhead, correct inside a loop. Neither engine reports a playhead, so the player keeps an (anchor, rate) model re-anchored on every change; it holds within ~3 ms of the audio. - `scrub(rate)` plays at any rate, zero or negative, including while paused. Signalsmith Stretch accepts them, so scrub always uses that engine. With keylock off, a scrub's pitch follows the rate like a record (`12 * log2(|rate|)` semitones, clamped to -24..+12); with keylock on it stays. `pitch` is added on top of either. Scrub rates under 0.03 in magnitude are muted, because a frozen frame would otherwise hum while a held platter is still. `unload()` and `load()` release the Signalsmith copy of the samples. The Signalsmith node keeps its own copy of the samples (about 21 MB for a 2-minute stereo track at 48 kHz) on top of the `AudioBuffer`. It needs the optional peer dependency `signalsmith-stretch`; without it `ready` rejects and everything but keylock, pitch and scrub works (a non-zero `pitch` is kept and has no effect).

```typescript fragment: generated from the declarations
class LivePlayer extends AudioProcessor<LivePlayerParams, LivePlayerCells> {
  buffer: AudioBuffer | null;
  stretchLatency: number;
  onEnded: (() => void) | null;
  readonly ready: Promise<void>;
  constructor(ctx: BaseAudioContext, options?: LivePlayerOptions);
  get output(): AudioNode;
  get duration(): number;
  get effectiveRate(): number;
  positionAt(at?: number): number;
  load(buffer: AudioBuffer): Promise<void>;
  unload(): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setLoop(loop: LoopRegion | null): void;
  scrub(rate: number | null): void;
  dispose(): void;
}
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `buffer`             | The decoded audio on the deck, or `null`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `stretchLatency`     | Seconds of delay the keylock engine adds (0 until `stretchReady`). Already compensated: the player schedules the engine early, so `latency` stays 0 and a graph's delay compensation must not add it again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `onEnded`            | Called when playback reaches the end of the buffer outside a loop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ready`              | Settles when the keylock engine is ready; rejects with an install hint when `signalsmith-stretch` cannot be loaded. Playback without keylock, pitch and scrub works either way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `output`             | The processor's output; connect it like any node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `duration`           | Length of the loaded buffer in seconds; 0 when empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `effectiveRate`      | The rate the playhead is moving at: `params.rate`, or the scrub rate while scrubbing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `positionAt()`       | Source-time playhead at context time `at` (default now), wrapped inside a loop. Exact at the time you ask for, and it extrapolates from the player's model for any time after the latest change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `load()`             | Puts a buffer on the player (stops it, clears the loop) and resolves when the keylock engine holds the samples, if it is ready.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `unload()`           | Stops the player and removes the buffer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `play()`             | Starts at the playhead behind a 4 ms fade-in; at the end of the buffer it starts from 0. No effect while playing or with no buffer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `pause()`            | Holds the playhead behind a 4 ms fade-out. Ends a scrub first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `seek()`             | Moves the playhead, clamped into the buffer. A playing player jumps without a click (the new position is heard 10 ms later behind a 4 ms fade each way); a paused one just remembers the position.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `setLoop()`          | Loops `{ start, end }` (source seconds, with `0 <= start < end`), set while the playhead is inside it, or `null` to release without a jump.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `scrub()`            | Scratch: plays at `rate` (any sign, zero allowed) from the playhead, playing or paused, until `scrub(null)`. Call it once per animation frame while the hand is on the platter, with the rate the hand moved since the last frame (source seconds per second), and `scrub(null)` on release. Pointer events alone are not enough: a hand that stops sends no more moves, so the last rate would keep playing, while a frame loop sees no movement and sends rate 0. Scrubbing a playing player pauses nothing: `cells.playing` stays `true`. Rates near zero are silent. With keylock off the pitch follows the rate like a record; with keylock on it stays. `scrub(null)` resumes `params.rate` if the player was playing, else stays paused. Needs `cells.stretchReady`; otherwise it does nothing. |
| `dispose()`          | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources.                                                |
| `params.rate`        | Playback rate, 0.1 to 4, 1 = original speed. Schedulable: `.value`, `setValueAtTime` and the ramp methods work, and the player samples the param every 20 ms and re-times the engine, so a ramp is followed in steps well under a cent of pitch. Negative rates are not accepted; use `scrub`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `params.keylock`     | `true` keeps the pitch when `rate` changes (Signalsmith Stretch); `false` lets pitch follow rate like a record (an `AudioBufferSourceNode`). Switchable while playing, through a 4 ms fade out, the other engine started at the same source position and a 4 ms fade in. Until `cells.stretchReady`, `true` quietly keeps the buffer engine.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `params.pitch`       | Key shift in semitones, -12 to +12 (fractions allowed: 0.01 is a cent), default 0; values outside the range are clamped. Moves the pitch without changing the speed, on top of whatever `keylock` does: keylock on gives the original pitch plus `pitch`, and keylock off gives the record-like pitch of `rate` plus `pitch`. Not schedulable. Switchable while playing. Needs the keylock engine (`cells.stretchReady`): until then, and for good with `stretch: false` or a failed load, a non-zero value is kept but has no effect. Changing it re-tunes the running stretcher without a jump; a change between the buffer engine and the stretcher uses the 4 ms swap.                                                                                                                             |
| `cells.position`     | Source-time playhead in seconds, refreshed every ~20 ms while the player moves; wraps inside a loop. Use it to draw the playhead. It lags by up to 20 ms, so use `positionAt()` for anything that decides audio, such as sync or a loop point.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cells.playing`      | `true` between `play()` and `pause()` or the end of the buffer. Stays `true` while a playing player is scrubbed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.loaded`       | `true` while a buffer is on the player.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cells.stretchReady` | `true` once the keylock engine holds the samples; keylock and scrub need it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `cells.loop`         | The active loop region, or `null`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `cells.scrubbing`    | `true` between `scrub(rate)` and `scrub(null)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

```typescript fragment: generated from the declarations
interface LivePlayerOptions {
  keylock?: boolean;
  pitch?: number;
  rate?: number;
  stretch?: StretchFactory | false;
}
```

| Member    | What it does                                                                                                                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keylock` | Initial `params.keylock`. Default false.                                                                                                                                                                         |
| `pitch`   | Initial `params.pitch` in semitones. Default 0.                                                                                                                                                                  |
| `rate`    | Start rate. Default 1.                                                                                                                                                                                           |
| `stretch` | The Signalsmith factory (the default export of `signalsmith-stretch`). Default: import the optional peer `signalsmith-stretch` lazily. Pass `false` to skip it: no keylock and no scrub, and nothing to install. |

Parameters of a {@link LivePlayer}.

```typescript fragment: generated from the declarations
type LivePlayerParams = {
  rate: SchedulableParam;
  keylock: Param<boolean>;
  pitch: Param<number>;
};
```

| Member    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rate`    | Playback rate, 0.1 to 4, 1 = original speed. Schedulable: `.value`, `setValueAtTime` and the ramp methods work, and the player samples the param every 20 ms and re-times the engine, so a ramp is followed in steps well under a cent of pitch. Negative rates are not accepted; use `scrub`.                                                                                                                                                                                                                                                                                                                                                                             |
| `keylock` | `true` keeps the pitch when `rate` changes (Signalsmith Stretch); `false` lets pitch follow rate like a record (an `AudioBufferSourceNode`). Switchable while playing, through a 4 ms fade out, the other engine started at the same source position and a 4 ms fade in. Until `cells.stretchReady`, `true` quietly keeps the buffer engine.                                                                                                                                                                                                                                                                                                                               |
| `pitch`   | Key shift in semitones, -12 to +12 (fractions allowed: 0.01 is a cent), default 0; values outside the range are clamped. Moves the pitch without changing the speed, on top of whatever `keylock` does: keylock on gives the original pitch plus `pitch`, and keylock off gives the record-like pitch of `rate` plus `pitch`. Not schedulable. Switchable while playing. Needs the keylock engine (`cells.stretchReady`): until then, and for good with `stretch: false` or a failed load, a non-zero value is kept but has no effect. Changing it re-tunes the running stretcher without a jump; a change between the buffer engine and the stretcher uses the 4 ms swap. |

Observable state of a {@link LivePlayer}.

```typescript fragment: generated from the declarations
type LivePlayerCells = {
  position: ReadonlyCell<number>;
  playing: ReadonlyCell<boolean>;
  loaded: ReadonlyCell<boolean>;
  stretchReady: ReadonlyCell<boolean>;
  loop: ReadonlyCell<LoopRegion | null>;
  scrubbing: ReadonlyCell<boolean>;
};
```

| Member         | What it does                                                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `position`     | Source-time playhead in seconds, refreshed every ~20 ms while the player moves; wraps inside a loop. Use it to draw the playhead. It lags by up to 20 ms, so use `positionAt()` for anything that decides audio, such as sync or a loop point. |
| `playing`      | `true` between `play()` and `pause()` or the end of the buffer. Stays `true` while a playing player is scrubbed.                                                                                                                               |
| `loaded`       | `true` while a buffer is on the player.                                                                                                                                                                                                        |
| `stretchReady` | `true` once the keylock engine holds the samples; keylock and scrub need it.                                                                                                                                                                   |
| `loop`         | The active loop region, or `null`.                                                                                                                                                                                                             |
| `scrubbing`    | `true` between `scrub(rate)` and `scrub(null)`.                                                                                                                                                                                                |

A loop in source seconds.

```typescript fragment: generated from the declarations
interface LoopRegion {
  start: number;
  end: number;
}
```

| Member  | What it does                                      |
| ------- | ------------------------------------------------- |
| `start` | Loop start in source seconds.                     |
| `end`   | Loop end in source seconds; greater than `start`. |

<!-- /api -->

### Signalsmith stretch node

<!-- api: player StretchNode StretchSchedule StretchFactory StretchConfigureOptions StretchSpan -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/player. Edit the JSDoc in packages/player/src, not this block. -->

The `signalsmith-stretch` AudioWorkletNode. Every method is a message round-trip to the worklet; await it before relying on its effect. The node holds its own copy of every buffer given to `addBuffers`.

```typescript fragment: generated from the declarations
interface StretchNode extends AudioNode {
  schedule(change: StretchSchedule): Promise<void>;
  start(when?: number): Promise<void>;
  stop(when?: number): Promise<void>;
  latency(): Promise<number>;
  configure(opts: StretchConfigureOptions): Promise<void>;
  addBuffers(buffers: Float32Array[]): Promise<number>;
  dropBuffers(toSeconds?: number): Promise<StretchSpan | void>;
}
```

| Member          | What it does                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| `schedule()`    | Applies `change` to the time map from `change.output`. A later call drops any change still pending in the future. |
| `start()`       | Starts playing at `when` (default now).                                                                           |
| `stop()`        | Stops at `when` (default now).                                                                                    |
| `latency()`     | Input plus output latency in seconds.                                                                             |
| `configure()`   | Reconfigures the stretcher; block and interval lengths are the engine's own milliseconds.                         |
| `addBuffers()`  | Appends channel data (one `Float32Array` per channel, copied by the node); resolves with the end time in seconds. |
| `dropBuffers()` | Drops buffers ending before `toSeconds`, or all of them; resolves with the span still held.                       |

One change to a Signalsmith Stretch node's time map. Every field is optional; an omitted field keeps its previous value.

```typescript fragment: generated from the declarations
interface StretchSchedule {
  output?: number;
  active?: boolean;
  input?: number;
  rate?: number;
  semitones?: number;
  tonalityHz?: number;
  formantSemitones?: number;
  formantCompensation?: boolean;
  formantBaseHz?: number;
  loopStart?: number;
  loopEnd?: number;
}
```

| Member                | What it does                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `output`              | AudioContext time at which the change is heard (the node compensates its own latency). Default: now. |
| `active`              | `false` outputs silence (after the stretcher's tail); `true` plays.                                  |
| `input`               | Source seconds heard at `output`. Omit to continue from where the previous segment had reached.      |
| `rate`                | Playback rate; 1 is original speed. Zero freezes the frame and a negative rate plays backwards.      |
| `semitones`           | Pitch shift in semitones.                                                                            |
| `tonalityHz`          | Frequency in Hz below which the stretcher preserves tonal structure.                                 |
| `formantSemitones`    | Formant shift in semitones.                                                                          |
| `formantCompensation` | Compensate formants for the pitch shift.                                                             |
| `formantBaseHz`       | Base frequency in Hz for formant estimation; 0 detects it.                                           |
| `loopStart`           | Loop start in source seconds.                                                                        |
| `loopEnd`             | Loop end in source seconds.                                                                          |

The default export of `signalsmith-stretch`: creates a node on a context. The offline render engine creates it with `numberOfInputs: 0`, which is silent in a live `AudioContext` with no error. Create it as `{ numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] }`, as `LivePlayer` does.

```typescript fragment: generated from the declarations
type StretchFactory = (ctx: BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>;
```

Options for `StretchNode.configure`: the engine's own block sizes (milliseconds), or a preset.

```typescript fragment: generated from the declarations
interface StretchConfigureOptions {
  blockMs?: number | null;
  intervalMs?: number;
  splitComputation?: boolean;
  preset?: "default" | "cheaper";
}
```

| Member             | What it does                                                          |
| ------------------ | --------------------------------------------------------------------- |
| `blockMs`          | STFT block length in milliseconds; `null` or omitted uses the preset. |
| `intervalMs`       | Hop between blocks in milliseconds; default a quarter of the block.   |
| `splitComputation` | Spread the per-block work over several render quanta.                 |
| `preset`           | `"cheaper"` uses less CPU at lower quality.                           |

The input span in seconds that a stretch node still holds.

```typescript fragment: generated from the declarations
interface StretchSpan {
  start: number;
  end: number;
}
```

| Member  | What it does                      |
| ------- | --------------------------------- |
| `start` | First held second.                |
| `end`   | End of the held audio in seconds. |

<!-- /api -->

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
