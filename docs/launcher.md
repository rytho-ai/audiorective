---
title: Clip Launcher
---

Tracks of clips launched on musical boundaries, from `@audiorective/launcher`. Every option, member and default is in the Reference below. Modes, follow actions, tempo, pattern clips and the host hook are in [advanced](./launcher-advanced.md).

`ClipLauncher` owns playback. A track plays one clip at a time; launching replaces it on the next boundary, with no gap and no overlap. It borrows its time from a clock (`clock.attach(launcher)`) and imports only `@audiorective/core`.

## Layer 1: tracks of buffers

One array of clips per track is the smallest launcher.

```ts
import { Clock } from "@audiorective/clock";
import { ClipLauncher } from "@audiorective/launcher";

const launcher = new ClipLauncher(
  { drums: [drumsA, drumsB], bass: [bassA, null, bassC] }, // one array per track; null leaves a slot empty
  { context, quantize: "1m" },
);
const clock = new Clock({ context, bpm: 120 });
clock.attach(launcher); // or workspace.transport.attach(launcher)
clock.play(); // from a user gesture; a launch made while stopped waits for it

launcher.tracks.drums.clips[0]?.launch(); // clips[0] is the first slot; starts on the next bar
launcher.launchScene(1); // clips[1] of every track on one shared boundary
launcher.tracks.bass.stop(); // silence one track on the next boundary
launcher.stopAll();
```

A buffer plays once and the clip is then stopped; `loop: true` repeats it. Each track has an `output`, so gain, mute and effects are the app's. Boundaries are `"none"` (at once), `"4n"` (a beat), `"8n"`, `"1m"` (a bar of `clock.meter`) or `"2m"`; `launcher.quantize` is a cell, so a UI can change it at any time.

## A session view: grid, scenes and pattern clips

A grid of clips per track, a scene row, bar-quantized launches, and drum patterns beside audio loops. `mountClipGrid` draws the buttons and keeps their state from the launcher's cells, so the app needs no polling loop and no launch-state store. Start the transport with `clock.play()`, never `clock.start()` or a "started" flag in a launch handler, because `start()` resets a transport that is already playing and the launch then misses its bar.

```ts
import { Clock } from "@audiorective/clock";
import { ClipLauncher } from "@audiorective/launcher";
import { StepSequencer } from "@audiorective/sequencer";
import { mountClipGrid } from "@audiorective/widgets";

declare const loopA: AudioBuffer, loopB: AudioBuffer;

const clock = new Clock({ context, bpm: 120 });
const beat = new StepSequencer({ kick: "X...X...X...X...", hat: "..X...X...X...X." }, { context });
const launcher = new ClipLauncher(
  {
    drums: [{ scheduler: beat, loop: true, length: "1m" }, null], // a pattern clip: the launcher routes and switches it, so no clock.attach(beat)
    bass: [
      { buffer: loopA, loop: true },
      { buffer: loopB, loop: true },
    ],
  },
  { context, quantize: "1m", scenes: [{ name: "Intro" }, { name: "Drop" }] },
);
clock.attach(launcher);

const grid = mountClipGrid(root, {
  launcher,
  launch: (command) => {
    void context.resume(); // from the click
    clock.play(); // preserves a playing transport
    command(); // clip.launch(), launcher.launchScene(index) or track.stop(), on the next bar
  },
});
const tracks = Object.values(launcher.tracks);
grid.setLayout({
  tracks: tracks.map((track) => ({ track, label: track.name })),
  scenes: launcher.scenes.map((scene, index) => ({
    label: scene.name,
    index, // the scene button calls launcher.launchScene(index)
    clips: tracks.flatMap((track) => {
      const clip = track.clips[index];
      return clip ? [{ track, clip, label: `${track.name} ${index + 1}` }] : [];
    }),
  })),
});
```

Pattern clips and their rules are in [advanced](./launcher-advanced.md#pattern-clips). A performance grid that needs progress bars or colours reads the same cells (`clip.playing`, `clip.queued`, `clip.position`) in its own framework; see the [widget's scope](./widgets.md#clip-grid).

## Layer 2: per-clip options

A clip takes options for gain, pitch, loop, length, quantize and mode, and `configure` edits them live.

```ts
const launcher = new ClipLauncher(
  {
    bass: [
      { buffer: loop, loop: true, quantize: "4n", gainDb: -3 },
      { buffer: loop, offsetBeats: 2, loop: { startBeat: 4, endBeat: 12 }, mode: "gate" },
      { sound: (ctx) => new OscillatorNode(ctx, { frequency: 110 }), length: "2m" }, // a voice made per start
    ],
  },
  { context },
);
const clip = launcher.tracks.bass.clips[0];
if (!clip) throw new Error("The first bass slot is empty");
clip.gainDb.value = -6; // live
clip.pitch.value = 3; // semitones, live for a buffer
clip.configure({ quantize: "1m", loop: false }); // every other option
```

- **A clip is a buffer, a `sound` or a `scheduler`.** `sound` is a core `Sound`. A `scheduler` is a `StepSequencer` or any clock scheduler (see [advanced](./launcher-advanced.md#pattern-clips)).
- **Material is in beats from its first beat.** See `ClipOptions` for how `offsetBeats`, `loop`, `length` and `bpm` relate.
- **Buffer clips follow the song tempo** by default, and `warp: false` keeps a clip's own speed. `warp: "stretch"` follows the tempo and keeps the pitch; it needs the optional `signalsmith-stretch` package and otherwise plays by repitch (`LauncherOptions.warn` says so once).
- **`quantize` per clip** overrides `launcher.quantize` for that clip's launch, stop and release. `launch({ quantize, legato })` overrides it for one call.
- **`configure(patch)`** edits any option after construction; its JSDoc says when each takes effect. `configure({ buffer })` replaces a buffer clip's audio without a gap, so an overdub or punch needs no second copy (`overdub` and `punch` in [recorder](./recorder.md#placing-a-take-in-a-loop)).

## Layer 3: scenes, cancel and the wait

A scene is one slot across every track, and a launch waits for its boundary until it is cancelled or replaced.

```ts
const launcher = new ClipLauncher(tracks, { context, scenes: [{ name: "Intro" }, { name: "Drop", tempo: 140 }] });
launcher.launchScene(1); // the clips in slot 1, and the tempo changes to 140 at that boundary
launcher.tracks.drums.cancelQueued(); // withdraw one track's waiting launch; what plays keeps playing
launcher.cancelQueued(); // withdraw every waiting launch, stop and scene tempo
```

- **One waiting launch per track.** Launching a track again replaces only that track's waiting launch; the playing clip is untouched until a boundary lands.
- **A scene lands every track on one boundary, sample-aligned**, and ignores each clip's own `quantize`. Empty slots are left alone unless the launcher is made with `emptySlots: "stop"`.
- **Stopped transport:** launches made while the clock is stopped wait and start exactly at `clock.start(when, offsetBeats)`.

### Song chains

`playChain` runs scenes in order, each for its length, and stops every track when the last one ends.

```ts
launcher.playChain([0, 0, 1, 2]); // scene 0 twice, then 1, then 2, each for its length, then every track stops
effect(() => (positionEl.textContent = launcher.chain.value ? `${launcher.chain.value.index + 1} / ${launcher.chain.value.scenes.length}` : "—"));
```

`launcher.chain` holds `{ scenes, index }` while a chain plays, and null otherwise. A scene lasts as long as its longest clip. `scene.rename(name)`, `insertScene`, `removeScene` and `moveScene` edit the scene slots while the launcher plays; a removed scene's clips stop. Any other launch, stop or `cancelQueued`, and the transport stopping, pausing or seeking, ends the chain. A chain started while the clock is stopped begins with `clock.start()`.

### Add and remove tracks

`addTrack` and `removeTrack` change the track list while the launcher plays, and the other tracks play on.

```ts
declare const padLoop: AudioBuffer, padGain: GainNode;

const pads = launcher.addTrack("pads", [{ buffer: padLoop, loop: true }]); // the clips fill the scene slots from the first
pads.connect(padGain);
pads.clips[0]?.launch();

launcher.removeTrack("pads"); // its clip stops at once, so fade padGain first for a smooth end
```

`launcher.tracks` is a tracked read, so a grid that reads it in an effect follows the track list.

## Layer 4: state and events

State is in read-only cells, so an effect or a framework hook tracks it like any other cell:

```ts prelude=clip:LauncherClip
effect(() => render(launcher.queued.value, launcher.playing.value)); // every waiting launch (soonest first) and every playing clip
effect(() => (cellEl.dataset.state = clip.queued.value ? "queued" : clip.playing.value ? "playing" : "idle"));
// per clip: playing, queued, startsAt, startedAt, options; per track: playing, queued; position: read it each frame, it is not tracked
launcher.addEventListener("started", (event) => log(event.track.name, event.clip?.name, event.when, event.offsetBeats));
```

Events are `queued`, `started`, `ended`, `cancelled` and `skipped`; `started` and `ended` carry the exact audio time. Commands (`launch`, `stop`, `launchScene`, `configure`, ...) never subscribe a calling effect.

## Standalone vs the DAW

`workspace.cells.session` is a launcher over the scenes and slot clips a Project saves (`sessionFor(project)`): its clips play through each track's devices and mixer strip, and it is made with `emptySlots: "stop"`, so a scene launch stops the tracks whose slot is empty. See [the DAW Session](./daw-session.md#session-scenes-and-clip-slots). A grid view over a launcher is `mountClipGrid` in [widgets](./widgets.md).

## When not to use it

For lanes of steps use `StepSequencer`; for a one-off sound, a player. A launcher fits looping and one-shot material switched in time with a transport. For arrangement-style timelines use the DAW `Project`.

## Launch as if it started earlier

`clip.launch({ at: beat })` starts a buffer clip as if it had started at transport beat `at`, with no quantize. A take that resolved after its bar then loops in phase: `clip.launch({ at: take.startBeat + 8 })` for a two-bar take. The exact rules are on `LaunchOptions`.

## Recipe: note values as beats

`quantize` and clip `length` take note values. A bar-based value follows the clock's time signature changes. An app that needs the same length in beats for one signature converts it with that bar length in beats:

```typescript
/** "4n" is one beat, "8n" half a beat, "1m" one bar of `barBeats`, "2m" two bars. */
function noteBeats(value: string, barBeats: number): number {
  const match = /^(\d+(?:\.\d+)?)([mn])$/.exec(value);
  if (!match) throw new RangeError(`Expected a note value such as "4n" or "1m", got "${value}".`);
  const amount = Number(match[1]);
  return match[2] === "m" ? amount * barBeats : 4 / amount;
}

noteBeats("2m", 4); // 8
noteBeats("8n", 4); // 0.5
```

## Reference

Everything below is generated from the declarations and their JSDoc.

### ClipLauncher

<!-- api: launcher ClipLauncher LauncherOptions Quantize LaunchOptions LaunchRequest LaunchSource LaunchTransform ScheduledChange QueuedChange ScheduleHandle SceneChain Random -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/launcher. Edit the JSDoc in packages/launcher/src, not this block. -->

Tracks of clips over a borrowed clock: `new ClipLauncher({ bass: [loopA, null, loopB] }, { context })`, then `clock.attach(launcher)`. A launch made while the clock is stopped waits, survives `clock.start(when, offsetBeats)` and starts exactly at `when`, on beat `offsetBeats` (beat 0 by default; `when` defaults to now). Pausing freezes the launcher: the clips go silent, and on `resume()` playing clips continue from the material position they paused at, waiting launches and pending follows keep their beats and happen as the transport reaches them (a launch made while paused waits for `resume()`); no event is dispatched for the pause itself. Stopping, seeking or detaching silences every clip and clears the waiting changes and pending follows; `start()` while playing silences the clips but keeps the waiting ones. A waiting launch per track: launching a track replaces only that track's waiting launch. A waiting boundary is fixed in beats (one that came from a bar quantize is resolved again when the meter edits, see `followMeter`): when the tempo changes its `when` moves (the `queued` cells and the "queued" event carry the new `when`, a host's `onSchedule` is called again after its `cancel()`). Commands never subscribe a calling effect. A one-shot ends at its exact end. A `scheduler` clip (a step sequencer or any clock scheduler) is played by the launcher, not attached to the clock: it sees windows whose beat 0 is the clip's start and is reset when the clip stops. Its sound is routed into the track's output by the launcher, so the caller never connects it. Several pattern clips playing at once share this launcher's one scheduler on the clock: a switch inside the look-ahead retracts the launcher's events from the boundary on and feeds every playing pattern clip again, so no hit is doubled or missing; other schedulers on the clock are untouched. Events: "queued", "started", "ended", "cancelled" and "skipped" (`ClipEvent`).

```typescript fragment: generated from the declarations
class ClipLauncher extends EventTarget implements Scheduler {
  readonly context: BaseAudioContext;
  get tracks(): Readonly<Record<string, Track>>;
  get scenes(): readonly Scene[];
  readonly quantize: Cell<Quantize>;
  readonly playing: ReadonlyCell<readonly Clip[]>;
  readonly queued: ReadonlyCell<readonly QueuedChange[]>;
  readonly chain: ReadonlyCell<SceneChain | null>;
  constructor(tracks: Readonly<Record<string, readonly (ClipSpec | null)[]>>, options: LauncherOptions);
  prepare(clips?: readonly Clip[]): Promise<void>;
  stopAll(options?: LaunchOptions): void;
  launchScene(scene: number | readonly Clip[], options?: LaunchOptions): void;
  playChain(scenes: readonly number[], options?: LaunchOptions): void;
  cancelQueued(): boolean;
  addTrack(name: string, clips?: readonly (ClipSpec | null)[]): Track;
  removeTrack(name: string): boolean;
  insertScene(index: number, spec?: SceneSpec): Scene;
  removeScene(index: number): void;
  moveScene(from: number, to: number): void;
  attached(handle: TransportAttachment): () => void;
  schedule(window: TransportWindow, timing: BeatTiming): void;
  reset(reason: ResetReason): void;
  transport(change: TransportChange): void;
  addEventListener(
    type: ClipEventType,
    listener: (this: ClipLauncher, event: ClipEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(
    type: ClipEventType,
    listener: (this: ClipLauncher, event: ClipEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`               | The context the clips play into.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tracks`                | One per key: `launcher.tracks.bass.clips[0]`. Grows and shrinks with `addTrack` and `removeTrack`, which put a new object here; a tracked read.                                                                                                                                                                                                                                                                                                                                                                                  |
| `scenes`                | One per slot: `launcher.scenes[0]` is the first scene. Grows and shrinks with `insertScene` and `removeScene`; a tracked read.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `quantize`              | Boundary used when a call and the clip give none. Writable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `playing`               | The playing clip of every track that has one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `queued`                | Every waiting launch and stop, soonest first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `chain`                 | The chain `playChain` is playing: its scenes and the index of the entry sounding (-1 until the first starts); null when no chain plays.                                                                                                                                                                                                                                                                                                                                                                                          |
| `prepare()`             | Loads the audio of stretch clips into their stretch nodes now, so that their launch starts on its boundary: `clips`, or by default the clips whose launch waits. A launch of a stretch clip whose node is not loaded yet waits for it. Resolves when the nodes are loaded, at once for clips that need none (not stretch clips, or no `signalsmith-stretch`); never rejects.                                                                                                                                                     |
| `stopAll()`             | Silences every track at the next boundary of `options.quantize`, else `launcher.quantize`; the clock keeps running.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `launchScene()`         | Starts `clips[scene]` of every track on one shared boundary (`options.quantize`, else `launcher.quantize`; the clips' own `quantize` is not used) and, with a scene tempo, changes the tempo there; a track whose slot is empty is left alone, unless the launcher was made with `emptySlots: "stop"`, which stops it at the same boundary. A clip list starts exactly those clips, one per track. A scene launch never toggles a clip off, and a gate or repeat clip started this way has no press to release (see `ClipMode`). |
| `playChain()`           | Plays `scenes` (scene indices) once, in order: the first starts on the next boundary of `options.quantize` (else `launcher.quantize`), each next one on the exact beat the previous one ends, and every track stops when the last one ends. A scene lasts as long as its longest clip (a bar when none has a length). Any other launch, stop or `cancelQueued` ends the chain; the transport stopping, pausing or seeking ends it too. Read the position from `chain`.                                                           |
| `cancelQueued()`        | Withdraws every waiting launch and stop, and a waiting scene tempo. Returns whether any was withdrawn.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `addTrack()`            | Adds a track named `name` while the launcher runs: the clips of the other tracks play and wait on. `clips` fills its scene slots from the first; missing ones are empty, and more clips than scenes add scenes at the end. Its sound goes to the context destination until `track.connect`. Throws a RangeError for a name that is taken.                                                                                                                                                                                        |
| `removeTrack()`         | Removes the track named `name` with its clips: one that plays or waits there is stopped or withdrawn at once, and the other tracks play on. Returns false when there is no such track.                                                                                                                                                                                                                                                                                                                                           |
| `insertScene()`         | Adds an empty scene slot at `index` (0 to `scenes.length`) on every track. Later scenes and their clips move one slot later and keep playing, queued or not; `scene.index` and `clip.index` follow. A `playChain` in progress keeps naming the same scenes.                                                                                                                                                                                                                                                                      |
| `removeScene()`         | Removes the scene slot at `index` and the clips in it: a clip playing or waiting there is stopped or withdrawn at once. Later scenes and their clips move one slot earlier and keep playing. A `playChain` that includes the scene ends.                                                                                                                                                                                                                                                                                         |
| `moveScene()`           | Moves the scene slot at `from` to `to` (both 0 to `scenes.length - 1`) on every track: the scenes between shift one slot toward `from`. Nothing stops or restarts: clips playing or waiting keep their state (a waiting `launchScene` still starts the same clips), `scene.index` and `clip.index` follow, and a `playChain` in progress keeps naming the same scenes.                                                                                                                                                           |
| `attached()`            | Called by `clock.attach(launcher)`; applications do not call it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `schedule()`            | Called by the clock it is attached to; applications do not call it.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `reset()`               | Called by the clock before it starts, stops, pauses, seeks or detaches; applications do not call it.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `transport()`           | Called by the clock after start, stop, pause, resume, seek and tempo changes; applications do not call it.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `addEventListener()`    | Listens for `ClipEvent`s of the given type (`queued`, `started`, `ended`, `cancelled`, `skipped`); `started` and `ended` arrive on the first clock tick at or after `event.when`.                                                                                                                                                                                                                                                                                                                                                |
| `removeEventListener()` | Removes a listener added with `addEventListener`; unknown listeners are ignored.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dispose()`             | Detaches from every clock, silences the clips and removes listeners. Idempotent.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `[Symbol.dispose]`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

```typescript fragment: generated from the declarations
interface LauncherOptions {
  context: BaseAudioContext;
  quantize?: Quantize;
  seed?: number;
  scenes?: readonly SceneSpec[];
  emptySlots?: "keep" | "stop";
  transform?: LaunchTransform;
  signal?: AbortSignal;
  stretch?: StretchFactory | false;
  warn?: (message: string, code: LauncherWarningCode) => void;
  onSchedule?: (change: ScheduledChange) => ScheduleHandle | void;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `context`    | The context the clips play into.                                                                                                                                                                                                                                                                                                                                                                                               |
| `quantize`   | Initial value of `launcher.quantize`. Default "1m".                                                                                                                                                                                                                                                                                                                                                                            |
| `seed`       | Seeds every random draw (`chance`, `follow`, `transform`): each is a pure function of the seed, the clip and the launch count. Default 0.                                                                                                                                                                                                                                                                                      |
| `scenes`     | One name and tempo per scene slot.                                                                                                                                                                                                                                                                                                                                                                                             |
| `emptySlots` | What a scene launch (`launchScene(index)` and each entry of `playChain`) does to a track whose slot in that scene is empty: "keep" leaves whatever it plays alone, "stop" stops it on the scene's boundary, as a Session view does. Default "keep". A `launchScene` given a clip list always leaves the other tracks alone.                                                                                                    |
| `transform`  | Runs on every launch and stop before it is queued, so one rule can rewrite or drop them.                                                                                                                                                                                                                                                                                                                                       |
| `signal`     | Aborting the signal calls `dispose()`.                                                                                                                                                                                                                                                                                                                                                                                         |
| `stretch`    | The stretch engine of the clips with `warp: "stretch"`: the default export of the optional peer `signalsmith-stretch`, or `false` to play them by repitch. Default: the peer is imported when the first stretch clip is launched. A clip whose node is not loaded yet waits for it, so its first launch can start a moment after its boundary: it comes in at the place that boundary gives it, in time with the other tracks. |
| `warn`       | Called with a sentence and a stable code when stretch clips play by repitch because `signalsmith-stretch` is missing, `stretch` is `false` or a node could not be loaded; once per launcher. Default `console.warn`.                                                                                                                                                                                                           |
| `onSchedule` | Called once per launch or stop when it is handed to the audio graph, so a host can switch other audio at the same boundary; a launch made while the clock is stopped or paused is reported when it starts or resumes. A tempo change while a change waits calls the returned `cancel()` and then `onSchedule` again with the new `when`. Returns optional callbacks.                                                           |

"none" starts at once; otherwise the next boundary: "1m" the next bar line of the clock (a bar of `clock.meter`, 4 beats in 4/4, through every `clock.meterChanges` signature), "2m" every second bar, "4n" a beat, "8n" half a beat. A call exactly on a boundary starts there, not on the next one.

```typescript fragment: generated from the declarations
type Quantize = "none" | `${number}m` | `${number}n`;
```

```typescript fragment: generated from the declarations
interface LaunchOptions {
  quantize?: Quantize;
  legato?: boolean;
  at?: number;
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quantize` | Overrides the clip's `quantize`, then `launcher.quantize`, for this call.                                                                                                                                                                                                                                                                                 |
| `legato`   | Start the new clip where the playing one has reached at the boundary (its position within its loop), not at its `offsetBeats`. Default the clip's `legato`.                                                                                                                                                                                               |
| `at`       | `clip.launch` only: start the clip as if it had started at transport beat `at` (no quantize): a beat still ahead starts there; a beat already past starts now, from its `offsetBeats` advanced by the beats elapsed since `at` (wrapped by the loop), so a take that resolved late loops in phase. It applies to buffer clips; `legato` takes precedence. |

A launch or stop as it is about to be scheduled.

```typescript fragment: generated from the declarations
type LaunchRequest = Readonly<{
  track: Track;
  clip: Clip | null;
  source: LaunchSource;
  quantize: Quantize;
  beat: number | null;
  when: number | null;
  legato: boolean;
}>;
```

| Member     | What it does                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `track`    | Track whose current clip will be replaced or stopped.                                                                                                                                               |
| `clip`     | The clip that will start; null for a stop.                                                                                                                                                          |
| `source`   | What caused it.                                                                                                                                                                                     |
| `quantize` | Boundary rule resolved for this request; "none" starts immediately.                                                                                                                                 |
| `beat`     | Beat of the boundary; null while the clock is stopped or paused (the launch waits for `start` or `resume`, so there is no boundary yet and setting `beat` or `when` is ignored: change `quantize`). |
| `when`     | Audio-context time of that beat at the current tempo; null like `beat`.                                                                                                                             |
| `legato`   | Whether to preserve the playing clip's material phase at replacement.                                                                                                                               |

What caused a launch or stop: a clip `launch`, a `scene` launch, a clip's `follow`, a gate or repeat `release`, a `repeat` retrigger, or a track `stop`.

```typescript fragment: generated from the declarations
type LaunchSource = "launch" | "scene" | "follow" | "release" | "repeat" | "stop";
```

Return the request to schedule or `null` to drop it. Change `quantize` to aim at another boundary, or `beat` for an exact one (`when` follows); the clip is fixed.

```typescript fragment: generated from the declarations
type LaunchTransform = (launch: LaunchRequest, random: Random) => LaunchRequest | null;
```

A launch (`clip`) or stop (`clip` null) that was just scheduled.

```typescript fragment: generated from the declarations
interface ScheduledChange {
  readonly track: Track;
  readonly clip: Clip | null;
  readonly when: number;
  readonly endsAt: number | null;
}
```

| Member   | What it does                                                                              |
| -------- | ----------------------------------------------------------------------------------------- |
| `track`  | Track affected when the scheduled boundary is reached.                                    |
| `clip`   | Clip to start at the boundary; null schedules a stop.                                     |
| `when`   | Audio-context time the change takes effect; the current time for quantize "none".         |
| `endsAt` | Audio-context time a playing one-shot ends; null for a loop, a stop or an unknown length. |

A launch or stop waiting for its boundary.

```typescript fragment: generated from the declarations
interface QueuedChange {
  track: Track;
  clip: Clip | null;
  when: number | null;
  beat: number | null;
}
```

| Member  | What it does                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------------- |
| `track` | Track waiting for a start or stop boundary.                                                           |
| `clip`  | The clip that will start; null for a stop.                                                            |
| `when`  | Audio-context time of the boundary; null while the clock is stopped or paused. Follows tempo changes. |
| `beat`  | Beat of the boundary; null while the clock is stopped or paused.                                      |

What a host returns from `onSchedule` to follow one change.

```typescript fragment: generated from the declarations
interface ScheduleHandle {
  cancel?(): void;
  commit?(): void;
  reset?(): void;
}
```

| Member     | What it does                                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel()` | The change was withdrawn, replaced or reset before `when` (also when the tempo changed while it waited: the launcher then calls `onSchedule` again with the new `when`): undo what the host scheduled. Never runs after `commit`. |
| `commit()` | `when` has arrived.                                                                                                                                                                                                               |
| `reset()`  | The change was already underway and the launcher silenced the track: the clock stopped or seeked, the launcher was detached, or the clip was removed with `setClip`. A pause does not call it.                                    |

The chain `playChain` is playing.

```typescript fragment: generated from the declarations
interface SceneChain {
  readonly scenes: readonly number[];
  readonly index: number;
}
```

| Member   | What it does                                                          |
| -------- | --------------------------------------------------------------------- |
| `scenes` | The scene indices, in play order.                                     |
| `index`  | The entry sounding: `scenes[index]`; -1 until the first entry starts. |

A number in [0, 1) fixed by the seed, this request and `key`.

```typescript fragment: generated from the declarations
type Random = (key?: number | string) => number;
```

<!-- /api -->

### Track, Scene and Clip

<!-- api: launcher Track Scene SceneSpec Clip ClipEvent ClipEventType -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/launcher. Edit the JSDoc in packages/launcher/src, not this block. -->

Plays one clip at a time.

```typescript fragment: generated from the declarations
class Track {
  readonly name: string;
  readonly launcher: ClipLauncher;
  readonly output: GainNode;
  readonly playing: ReadonlyCell<Clip | null>;
  readonly queued: ReadonlyCell<QueuedChange | null>;
  get clips(): readonly (Clip | null)[];
  stop(options?: LaunchOptions): void;
  cancelQueued(): boolean;
  setClip(index: number, spec: ClipSpec | null): Clip | null;
  connect(node: AudioNode, output?: number, input?: number): AudioNode;
  disconnect(): void;
}
```

| Member           | What it does                                                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`           | The key this track has in `launcher.tracks`.                                                                                                                                             |
| `launcher`       | The launcher that owns this track.                                                                                                                                                       |
| `output`         | Where the track's sound arrives; joined to the context destination until `connect` reroutes it.                                                                                          |
| `playing`        | The clip playing on this track now, or null.                                                                                                                                             |
| `queued`         | The track's waiting launch or stop, or null.                                                                                                                                             |
| `clips`          | One entry per scene slot: clips[0] is the first slot (scene 1); an empty slot is null.                                                                                                   |
| `stop()`         | Silences the track at the next boundary of `options.quantize`, else the playing clip's `quantize`, else `launcher.quantize`; replaces its waiting launch. Does nothing on an idle track. |
| `cancelQueued()` | Withdraws the waiting launch or stop; what plays keeps playing. Returns whether one was withdrawn.                                                                                       |
| `setClip()`      | Puts `spec` (or nothing) in slot `index`, growing `clips` if needed. A playing or waiting clip that is replaced is stopped or withdrawn at once.                                         |
| `connect()`      | Route the output to `node` instead of the destination, like `AudioNode.connect`. Returns `node`.                                                                                         |
| `disconnect()`   | Undo `connect`: detach the output from its current destination; it then plays to no destination until `connect` is called again.                                                         |

One row of clip slots across all tracks; `launchScene(index)` starts its clips together on one boundary.

```typescript fragment: generated from the declarations
class Scene {
  get name(): string;
  rename(name: string): void;
  index: number;
  readonly tempo: Cell<number | null>;
  constructor(index: number, spec: SceneSpec | undefined);
}
```

| Member     | What it does                                                                                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`     | Tracked.                                                                                                                                                                                                                                                                   |
| `rename()` | Sets the display name `name` (any string); `name` is tracked. Use it to keep a scene in step with a host's own record.                                                                                                                                                     |
| `index`    | Slot index; 0 is the first scene. Follows `insertScene`, `removeScene` and `moveScene`.                                                                                                                                                                                    |
| `tempo`    | BPM set at the scene's shared boundary when `launchScene(index)` lands; null leaves the tempo. Writable. It is not subject to `transform` or `chance`: it changes at that boundary even when `transform` delays or drops, or a draw skips, some or all clips of the scene. |

One scene: the clips at one slot across all tracks.

```typescript fragment: generated from the declarations
interface SceneSpec {
  name?: string;
  tempo?: number;
}
```

| Member  | What it does                                                                        |
| ------- | ----------------------------------------------------------------------------------- |
| `name`  | Optional display text; omitted to use the launcher's generated scene name.          |
| `tempo` | BPM the transport changes to at the scene's boundary; warped audio clips follow it. |

One slot on a track: a looped or one-shot sound source, pattern or scheduler with its launch options; `track.clips[i]` is scene `i`.

```typescript fragment: generated from the declarations
class Clip {
  readonly track: Track;
  index: number;
  readonly options: ReadonlyCell<ClipSettings>;
  readonly gainDb: Cell<number>;
  readonly pitch: Cell<number>;
  readonly playing: ReadonlyCell<boolean>;
  readonly queued: ReadonlyCell<boolean>;
  readonly startsAt: ReadonlyCell<number | null>;
  readonly startedAt: ReadonlyCell<number | null>;
  readonly buffer: ReadonlyCell<AudioBuffer | null>;
  get name(): string;
  get mode(): ClipMode;
  get duration(): number | null;
  get lengthBeats(): number | null;
  get position(): number | null;
  launch(options?: LaunchOptions): void;
  release(): void;
  configure(patch: ClipPatch): void;
  cancelQueued(): boolean;
}
```

| Member           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `track`          | The track this clip sits on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `index`          | Slot in `track.clips`; the scene this clip belongs to. Follows `insertScene`, `removeScene` and `moveScene`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `options`        | Every option with its default; replaced by `configure`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `gainDb`         | Live volume in decibels; a write that gives no finite gain (NaN, +Infinity) throws RangeError and is not stored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pitch`          | Live pitch in semitones (NaN or an infinite rate throws RangeError and is not stored); a buffer's playback rate follows it (a stretch clip shifts its pitch and keeps its speed), a factory reads it at start, a scheduler clip ignores it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `playing`        | True from the clip's start until it is replaced, stopped or ends; independent of `queued`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `queued`         | True while a launch of this clip waits, whether or not the clip is playing now.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `startsAt`       | Audio-context time the waiting launch starts; null when none waits or the clock is stopped or paused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `startedAt`      | Audio-context time the playing clip started, moved later by every pause so that `position` follows from it; null when not playing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `buffer`         | The audio of a buffer clip (null for a `sound` factory or `scheduler` clip); replace it with `configure({ buffer })`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `name`           | Display name: `options.value.name`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `mode`           | `options.value.mode`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `duration`       | One pass in seconds at the current tempo (a warped buffer clip changes with it; otherwise a buffer's own length); null for an endless factory or scheduler clip.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `lengthBeats`    | One pass in material beats, the unit of `position`, `offsetBeats` and `loop`; null for an endless clip.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `position`       | Beats into the material now (material beats, 0 is its first beat), inside the loop region while looping; frozen while paused; null when not playing. Read it each frame, not tracked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `launch()`       | Replaces the track's playing clip at the next boundary of `quantize`, and the track's waiting launch if any; the playing clip is untouched until then. Launching the clip that is playing restarts it at the boundary; it never plays twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `release()`      | Lets go of a held clip: gate and repeat stop at the next boundary of the clip's quantize (a repeat still retriggers until then); other modes ignore it. A gate released while its launch still waits cancels that launch ("cancelled"), and what plays keeps playing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `configure()`    | Changes options after construction (`name`, `loop`, `length`, `offsetBeats`, `quantize`, `mode`, `repeatBeats`, `chance`, `follow`, `legato`, `bpm`, `warp`; `null` clears a nullable one), in one batch. `quantize`, `chance`, `legato` and `name` apply to the next launch or stop (a launch already waiting keeps its quantize and its draw; its bar line follows a meter edit, see `queued`); `repeatBeats` to the next retrigger; `follow` at once, also on a playing clip (re-armed from its start, due immediately and still quantized if the new `after` has passed; `null` cancels it); `loop` at the playing buffer clip's next loop wrap (the current pass finishes first); `mode`, `length`, `offsetBeats`, `bpm` and `warp` from the clip's next start, so a playing clip keeps them. Throws RangeError for `chance` outside 0..1, `repeatBeats` <= 0, or a loop with endBeat <= startBeat. |
| `cancelQueued()` | Withdraws this clip's waiting launch; a playing clip keeps playing. Returns whether one was withdrawn.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Tells that something happened; the state itself is in the cells. "started" and "ended" are dispatched on the first clock tick at or after `when` (up to ~25 ms later), never before.

```typescript fragment: generated from the declarations
class ClipEvent extends Event {
  readonly type: ClipEventType;
  readonly track: Track;
  readonly clip: Clip | null;
  readonly when: number | null;
  readonly offsetBeats: number | null;
  constructor(type: ClipEventType, track: Track, clip: Clip | null, when: number | null, offsetBeats: number | null);
}
```

| Member        | What it does                                                                                                                                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`        | What happened: queued, started, ended, cancelled or skipped.                                                                                                                                                                                        |
| `track`       | The track the event belongs to.                                                                                                                                                                                                                     |
| `clip`        | The clip queued, started, ended, cancelled or skipped; null for a queued or cancelled stop.                                                                                                                                                         |
| `when`        | Exact audio-context time it takes effect (started, ended) or would have; use it, not `currentTime` at delivery. null only for "queued" and "cancelled" of a launch made while the clock is stopped or paused, and for "skipped" by `transform`.     |
| `offsetBeats` | Material beat reached at `when`: where a "started" clip begins (its `offsetBeats`, or the legato phase), where an "ended" one is (its length, or its position when stopped); null for the other types and for a stop. Same unit as `Clip.position`. |

"queued" when a launch or stop is accepted, "started" and "ended" when it takes effect, "cancelled" when withdrawn, "skipped" when a draw or `transform` dropped it.

```typescript fragment: generated from the declarations
type ClipEventType = "queued" | "started" | "ended" | "cancelled" | "skipped";
```

<!-- /api -->

### Clip options

<!-- api: launcher ClipSpec ClipOptions ClipSettings ClipPatch ClipMode ClipLength ClipWarp LoopSetting FollowSetting FollowTarget -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/launcher. Edit the JSDoc in packages/launcher/src, not this block. -->

A clip: an AudioBuffer, or options with one of `buffer`, `sound` or `scheduler`. A buffer alone plays once.

```typescript fragment: generated from the declarations
type ClipSpec = AudioBuffer | ClipOptions;
```

One clip, from exactly one of `buffer`, `sound` or `scheduler`. `sound` takes a `Sound`: a buffer plays like `buffer`; a factory is one hit held for the clip's `length` (endless without one, or while it loops), built with `hit.pitch` = the clip's `pitch` at its start and released over the shared 5 ms fade when the clip ends. Material is measured in beats from its first beat (a buffer's seconds x `bpm` / 60; a factory or scheduler clip's beats are transport beats), and one rule relates the options: the material is [0, `length`) (a buffer's own length when `length` is not given, endless for a factory or scheduler); `loop` picks the part that repeats (`true`: all of it, a region: that region of a buffer; a factory or scheduler clip loops its whole `length`); `offsetBeats` only says where the first pass begins inside the material; `bpm` only converts a buffer's seconds into material beats.

```typescript fragment: generated from the declarations
type ClipOptions = {
  name?: string;
  loop?: LoopSetting;
  length?: ClipLength;
  offsetBeats?: number;
  quantize?: Quantize;
  gainDb?: number;
  pitch?: number;
  mode?: ClipMode;
  repeatBeats?: number;
  chance?: number;
  follow?: FollowSetting;
  legato?: boolean;
  bpm?: number;
  warp?: ClipWarp;
} & (
  | {
      buffer: AudioBuffer;
    }
  | {
      sound: Sound;
    }
  | {
      scheduler: ClipScheduler;
    }
);
```

Every option a clip can change after construction, with defaults filled in; `null` means unset.

```typescript fragment: generated from the declarations
type ClipSettings = Readonly<{
  name: string;
  loop: LoopSetting;
  length: ClipLength | null;
  offsetBeats: number;
  quantize: Quantize | null;
  mode: ClipMode;
  repeatBeats: number;
  chance: number;
  follow: FollowSetting | null;
  legato: boolean;
  bpm: number;
  warp: ClipWarp;
}>;
```

| Member        | What it does                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Resolved display text; defaults to the track name and slot number.                                                                       |
| `loop`        | Resolved repeat rule; false plays once, true repeats all material, a range is half-open.                                                 |
| `length`      | null: a buffer's own length, else endless.                                                                                               |
| `offsetBeats` | Initial position in quarter-note material beats; defaults to 0.                                                                          |
| `quantize`    | null: follows `launcher.quantize`.                                                                                                       |
| `mode`        | Press/release response; defaults to "trigger".                                                                                           |
| `repeatBeats` | Retrigger interval in quarter-note beats for repeat mode; defaults to 1.                                                                 |
| `chance`      | Probability of accepting a launch, 0..1; defaults to 1.                                                                                  |
| `follow`      | Weighted follow action; null disables automatic follow launches.                                                                         |
| `legato`      | Preserve the playing clip's material phase on launch; defaults to false.                                                                 |
| `bpm`         | Tempo of a buffer's material; the clock tempo when the clip was created (or attached) for a buffer clip without `bpm`, unused otherwise. |
| `warp`        | Tempo-following rule for buffers; defaults to "repitch", "stretch" keeps the pitch, false keeps natural speed.                           |

What `Clip.configure` takes: any subset of `ClipSettings`, writable so a patch can be built field by field; a nullable setting accepts `null`.

```typescript fragment: generated from the declarations
type ClipPatch = {
  -readonly [K in keyof ClipSettings]?: ClipSettings[K];
} & {
  buffer?: AudioBuffer;
};
```

| Member        | What it does                                                                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Resolved display text; defaults to the track name and slot number.                                                                                                                                        |
| `loop`        | Resolved repeat rule; false plays once, true repeats all material, a range is half-open.                                                                                                                  |
| `length`      | null: a buffer's own length, else endless.                                                                                                                                                                |
| `offsetBeats` | Initial position in quarter-note material beats; defaults to 0.                                                                                                                                           |
| `quantize`    | null: follows `launcher.quantize`.                                                                                                                                                                        |
| `mode`        | Press/release response; defaults to "trigger".                                                                                                                                                            |
| `repeatBeats` | Retrigger interval in quarter-note beats for repeat mode; defaults to 1.                                                                                                                                  |
| `chance`      | Probability of accepting a launch, 0..1; defaults to 1.                                                                                                                                                   |
| `follow`      | Weighted follow action; null disables automatic follow launches.                                                                                                                                          |
| `legato`      | Preserve the playing clip's material phase on launch; defaults to false.                                                                                                                                  |
| `bpm`         | Tempo of a buffer's material; the clock tempo when the clip was created (or attached) for a buffer clip without `bpm`, unused otherwise.                                                                  |
| `warp`        | Tempo-following rule for buffers; defaults to "repitch", "stretch" keeps the pitch, false keeps natural speed.                                                                                            |
| `buffer`      | Buffer clips: replaces the audio. A playing clip swaps to it at once, at the same position and without a gap (so an overdubbed or punched loop takes over seamlessly); `bpm` and the other settings stay. |

How a clip reacts: "trigger" starts it; "gate" plays while held (`release()` ends it); "toggle" stops it when launched while playing or waiting; "repeat" restarts it every `repeatBeats` while held. A gate or repeat clip started without a press (by `launchScene` or a follow) has nothing to release: a gate plays like a trigger, a repeat retriggers until the track is stopped or another clip replaces it.

```typescript fragment: generated from the declarations
type ClipMode = "trigger" | "gate" | "toggle" | "repeat";
```

A length: seconds, or a note value ("1m" is a bar, "4n" a beat) measured at the tempo when the clip starts; bars are counted from where the clip starts, through the clock's signature changes.

```typescript fragment: generated from the declarations
type ClipLength = number | Exclude<Quantize, "none">;
```

How a buffer clip follows the transport tempo. "repitch" plays at clock tempo / `bpm` times its natural speed (pitch moves with it); "stretch" plays at the same speed through a Signalsmith Stretch node, so the pitch stays; false always plays at natural speed. A scene `tempo`, a `clock.bpm` step and a `clock.bpm` ramp move a warped clip too (a stretch clip follows a ramp in steps of a quarter of a second). With "stretch", `clip.pitch` shifts the pitch only and the clip keeps its speed. A stretch clip needs the optional peer `signalsmith-stretch`; without it (or with `LauncherOptions.stretch` false) it plays by repitch and `LauncherOptions.warn` is called once. A stretch clip holds a copy of its buffer in its node while it is in use, about 46 MB for 2 minutes of stereo, and gives it up after 20 idle seconds.

```typescript fragment: generated from the declarations
type ClipWarp = "repitch" | "stretch" | false;
```

A loop: `true` repeats the whole material, a region repeats [startBeat, endBeat) of it (material beats from the first beat).

```typescript fragment: generated from the declarations
type LoopSetting =
  | boolean
  | {
      startBeat: number;
      endBeat: number;
    };
```

A follow action: `after` the clip's start one of `next` is picked by weight.

```typescript fragment: generated from the declarations
type FollowSetting = {
  after: ClipLength;
  next: readonly FollowTarget[];
};
```

| Member  | What it does                                                                       |
| ------- | ---------------------------------------------------------------------------------- |
| `after` | Delay from the clip's start in seconds, or a tempo-aware note value such as "1m".  |
| `next`  | Weighted follow outcomes; "stay" keeps the current clip without launching another. |

One outcome of a clip's `follow`, picked with probability weight / sum of the weights of `next`.

```typescript fragment: generated from the declarations
type FollowTarget = {
  clip: number | "next" | "previous" | "random" | "stay";
  weight?: number;
};
```

| Member   | What it does                                                                                                                                                                                                                                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clip`   | A slot index (0 is the first clip), the track's "next" or "previous" filled slot (wrapping) or a random other clip, or "stay": nothing is launched and the clip carries on (a loop keeps looping, a one-shot ends at its end). A looping clip re-arms its follow and draws again `after` later; a one-shot does not (it draws again when the clip next starts). |
| `weight` | Relative, so weights summing to 100 read as percentages. Default 1.                                                                                                                                                                                                                                                                                             |

<!-- /api -->

### Transport types

<!-- api: launcher ClipScheduler TransportAttachment TransportHandle TransportWindow TransportTempo TransportChange ResetReason Scheduler -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/launcher. Edit the JSDoc in packages/launcher/src, not this block. -->

A scheduler a clip can play. The launcher routes its sound into the track's output: for a `StepSequencer` it connects every lane's output to the clip's gain on the track (the caller does not call `lanes.x.connect`); for another scheduler that has `connect(node)` it calls `connect` once. A scheduler with neither makes no sound of its own (it drives something else). It sees windows whose beat 0 is the clip's start, so a loop is the scheduler's own loop or a `length` period; the clip's `pitch` is not applied to it, `gainDb` is. Do not also `clock.attach` it. Switching, stopping and replacing land on the boundary beat with no doubled or missing hit. Several pattern clips playing at once share the launcher's one scheduler on the clock; a switch inside the look-ahead retracts the launcher's events from the boundary and feeds every playing pattern clip again, and another scheduler attached to the same clock is untouched. Edits to a playing pattern re-queue the look-ahead through its own `attached` handle.

```typescript fragment: generated from the declarations
type ClipScheduler = {
  schedule(window: TransportWindow, timing: BeatTiming): void;
  reset?(reason: ResetReason): void;
  attached?(handle: TransportHandle): void | (() => void);
  connect?(destination: AudioNode): unknown;
  readonly lanes?: Readonly<
    Record<
      string,
      {
        connect(node: AudioNode): AudioNode;
      }
    >
  >;
};
```

| Member     | What it does                                                                     |
| ---------- | -------------------------------------------------------------------------------- |
| `schedule` | Fills one clip-relative half-open beat window; beat 0 is the clip's start.       |
| `reset`    | Optional notification when this clip's scheduled playback is reset.              |
| `attached` | Optional attachment callback; a returned cleanup runs when the scheduler leaves. |
| `connect`  | Optional whole-scheduler output routing; used when no lane outputs are exposed.  |
| `lanes`    | Optional per-lane outputs; the launcher connects each to the clip's track path.  |

What a launcher learns about the clock it is attached to (a clock's `SchedulerHandle`).

```typescript fragment: generated from the declarations
type TransportAttachment = Readonly<{
  timeline: BeatTiming & {
    readonly bpm: TransportTempo;
  };
  state: Readonly<{
    readonly value: "stopped" | "playing" | "paused";
  }>;
  meter: Readonly<{
    readonly value: readonly [number, number];
  }>;
  bars?: Readonly<{
    ceilToBar(beat: number, every?: number): number;
    advanceBars(beat: number, bars: number): number;
  }>;
  meterMap?: Readonly<{
    readonly value: unknown;
  }>;
  refresh(): void;
  cancelFrom(time: number): void;
  detach(): void;
}>;
```

| Member       | What it does                                                                                                                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeline`   | Borrowed beat/audio-time mapping and live tempo curve.                                                                                                                                                                           |
| `state`      | Borrowed transport-state reader; never mutated by the scheduler.                                                                                                                                                                 |
| `meter`      | Borrowed meter reader used to resolve bar-based note values: the starting signature.                                                                                                                                             |
| `bars`       | Optional bar lines of the transport (a clock's `bars`): when present, a bar-based quantize or length ("1m", "2m") follows every signature change instead of the starting `meter`. Without it, bars are `meter` bars from beat 0. |
| `meterMap`   | Optional bar arithmetic of the transport (a clock's `meterMap`): replaced whenever a signature changes. A launcher watches it so a waiting bar-quantized launch follows the edit.                                                |
| `refresh`    | Retracts and refills this scheduler's pending events after an edit.                                                                                                                                                              |
| `cancelFrom` | Revokes events scheduled at or after audio-context `time` (seconds).                                                                                                                                                             |
| `detach`     | Stops following the transport and cancels this scheduler's owned events.                                                                                                                                                         |

What a transport hands a scheduler when it attaches (the part of a clock's `SchedulerHandle` a clip's own scheduler may use).

```typescript fragment: generated from the declarations
type TransportHandle = Readonly<{
  refresh(): void;
  detach(): void;
  loopBeats(): number | null;
  now(): number;
}>;
```

| Member      | What it does                                                                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `refresh`   | Retracts and refills this scheduler's pending events after an edit.                                                                                                                        |
| `detach`    | Stops following the transport and cancels this scheduler's owned events.                                                                                                                   |
| `loopBeats` | The beats the launcher clip's `loop` and `length` repeat every, or null when the clip does not loop (or has no `length`). A scheduler that loops itself, such as a `MidiClip`, follows it. |
| `now`       | The audio-context time now.                                                                                                                                                                |

The part of a transport window `schedule` reads. Internal to transports: `clock.attach(launcher)` passes it; applications never build one.

```typescript fragment: generated from the declarations
type TransportWindow = Readonly<{
  beat: {
    start: number;
    end: number;
  };
  time: {
    current: number;
  };
  own(event: CancellableEvent, when: number): void;
}>;
```

| Member | What it does                                                                           |
| ------ | -------------------------------------------------------------------------------------- |
| `beat` | Clip-relative scheduling interval in quarter-note beats, half-open [start, end).       |
| `time` | `current`: the audio-context time of the tick, in seconds.                             |
| `own`  | Registers an event at absolute AudioContext `when` seconds for transport cancellation. |

The tempo curve of the transport a launcher follows (a clock's `timeline.bpm`).

```typescript fragment: generated from the declarations
type TransportTempo = Readonly<{
  readonly value: number;
  valueAtTime(time: number): number;
  setValueAtTime(value: number, time: number): unknown;
  cancelScheduledValues(time: number): unknown;
}>;
```

| Member                  | What it does                                                              |
| ----------------------- | ------------------------------------------------------------------------- |
| `value`                 | Current tempo in quarter-note beats per minute.                           |
| `valueAtTime`           | Tempo in BPM at audio-context `time` (seconds).                           |
| `setValueAtTime`        | Sets the tempo to `value` BPM at audio-context `time` (seconds).          |
| `cancelScheduledValues` | Drops tempo changes scheduled at or after audio-context `time` (seconds). |

One change of the transport as a clock reports it: `when` is the audio time it takes effect, `beat` the beat position there.

```typescript fragment: generated from the declarations
type TransportChange = Readonly<{
  type: "start" | "stop" | "pause" | "resume" | "seek" | "tempo";
  when: number;
  beat: number;
}>;
```

| Member | What it does                                                                      |
| ------ | --------------------------------------------------------------------------------- |
| `type` | Transport operation that produced this notification; used to retime pending work. |
| `when` | Absolute AudioContext seconds at which the change takes effect.                   |
| `beat` | Quarter-note transport beat position at the effective audio time.                 |

Why a transport resets its schedulers: it started, stopped, paused or jumped, or the scheduler is leaving.

```typescript fragment: generated from the declarations
type ResetReason = "start" | "stop" | "pause" | "seek" | "detach";
```

A scheduler a launcher can be attached as: `clock.attach(launcher)`.

```typescript fragment: generated from the declarations
type Scheduler = {
  schedule(window: TransportWindow, timing: BeatTiming): void;
  reset?(reason: ResetReason): void;
  transport?(change: TransportChange): void;
};
```

| Member      | What it does                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------- |
| `schedule`  | Fills one half-open quarter-note beat window and registers cancellable events with own.            |
| `reset`     | Optional notification after transport cancellation; reason distinguishes restart, jump and detach. |
| `transport` | Optional notification after a transport change has been applied.                                   |

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/launcher`

```text
values: Clip, ClipEvent, ClipLauncher, Scene, Track
types: ClipEventType, ClipLength, ClipMode, ClipOptions, ClipPatch, ClipScheduler, ClipSettings, ClipSpec, ClipWarp,
  FollowSetting, FollowTarget, LaunchOptions, LaunchRequest, LaunchSource, LaunchTransform, LauncherOptions,
  LauncherWarningCode, LoopSetting, Quantize, QueuedChange, Random, ResetReason, SceneChain, SceneSpec, ScheduleHandle,
  ScheduledChange, Scheduler, StretchFactory, StretchNode, TransportAttachment, TransportChange, TransportHandle,
  TransportTempo, TransportWindow
```

## Common errors

<!-- prettier-ignore -->
| Clip Launcher message | Cause and fix |
| --- | --- |
| `Clip Launcher requires a note value such as "4n" or "1m", got "…".` | A `quantize`, `length` or `follow.after` string is not a note value. Use `"none"`, `"4n"`, `"8n"`, `"1m"`, `"2m"` (`"1m"` is a bar of `clock.meter`). |
| `playChain needs scene indices from 0 to ….` | The chain is empty or names a scene the launcher does not have. Pass whole indices into `launcher.scenes`. |
| `addTrack: the launcher already has a track "…".` | Track names are unique. Pass another name, or call `removeTrack` with that name first. Nothing changed. |
| `insertScene needs an index from 0 to ….` / `removeScene needs an index from 0 to ….` | The index is not a whole number inside the scene slots (`insertScene` also accepts `scenes.length`, to append). Nothing changed. |
| `moveScene needs indices from 0 to ….` | `from` or `to` is not a whole number inside the scene slots. Nothing changed. |
| `Clip Launcher requires chance in 0..1, got ….` | `chance` is a probability. Pass a number from 0 to 1. |
| `Clip Launcher can only replace the buffer of a buffer clip.` | `configure({ buffer })` on a `sound` factory or `scheduler` clip | Replace the clip with `track.setClip(slot, { buffer })`, or configure a buffer clip. |
| `Clip Launcher requires a finite beat for `at`.` | `launch({ at })` got NaN or Infinity | Pass a transport beat. |
| `Clip Launcher requires a gainDb that gives a finite gain (-Infinity mutes), got ….` | `gainDb` (option or `clip.gainDb.value`) was NaN, +Infinity or so large that the gain overflows. Nothing is stored. Pass decibels; `-Infinity` is silence. |
| `Clip Launcher requires a finite pitch in semitones, got ….` | `pitch` (option or `clip.pitch.value`) was NaN or gives an infinite playback rate. Nothing is stored, and a playing clip keeps its rate. Pass semitones. |
| `Clip Launcher requires repeatBeats above 0, got ….` | `repeatBeats` is the retrigger interval in beats of a `mode: "repeat"` clip. Pass a number above 0. |
| `Clip Launcher requires a loop with endBeat after startBeat.` | A loop region needs `endBeat > startBeat`, in material beats. |
