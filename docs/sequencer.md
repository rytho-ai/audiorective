---
title: Step Sequencer
---

Step patterns and lanes from `@audiorective/sequencer`. Deep topics (custom `transform`, per-step field semantics, shared transports, step grid wiring) are on [Step Sequencer: advanced](./sequencer-advanced.md). Every option, member and unit is in the Reference below.

`StepSequencer` owns looping lanes of steps and borrows its time from a clock or transport. It is its own note store, for live patterns an app plays. To edit the notes of a project MIDI clip with the same grid (a pattern saved in the file, shared by linked clips and undoable), use [`stepGridModel(clip.midi, …)`](./widgets-advanced.md#step-grid-over-a-midi-clip) with `mountStepGrid` instead. It imports only `@audiorective/core`.

## Layer 1: a pattern as strings

A record of named lanes, each a pattern string, is the smallest sequencer.

```ts
import { Clock } from "@audiorective/clock";
import { StepSequencer } from "@audiorective/sequencer";

const seq = new StepSequencer({ kick: "X...X...X...X...", hat: "x.x.x.x.x.x.x.x." }, { context });
const clock = new Clock({ context, bpm: 120 }); // makes its own Timeline
const detach = clock.attach(seq); // or workspace.transport.attach(seq)
clock.start(context.currentTime + 0.5); // clock.bpm.value = 140 changes tempo
```

`clock.attach(seq)` is all the wiring: each committed edit re-queues the look-ahead, and stop, pause and seek retract pending hits.

## Layer 2: per-lane options

A lane takes options for its sound, step rate, swing, direction and per-step params.

```ts
const seq = new StepSequencer(
  {
    kick: { pattern: "X...X...X...X...", sound: kickBuffer },
    hat: { pattern: "x.x.x.x.x.x.x.x.", sound: hatSynth, rate: "16n", swing: "30%", params: { cutoff: { min: 200, max: 8000, default: 1200 } } },
    perc: { pattern: "x..x.", rate: "8t", direction: "bounce" }, // 5 steps against 16: polymeter
  },
  { context },
);
seq.lanes.hat.muted = true; // live setters: pattern, rate, swing, direction, muted, solo, sound, length
```

- **Each lane loops on its own length and rate** (true polymeter), starting at beat 0 of the transport.
- **`rate`** takes note values (`"16n"`, `"16n."`, `"8t"`, `"1m"`) or a `StepRate`. Use note values to follow tempo, because seconds convert to beats at the tempo at beat 0.
- **`sound`** is a core `Sound`: a note name, an `AudioBuffer` or a factory, and it needs `options.context`. See [Core](./core.md) for `Sound`.
- **`playhead`** and **`progress`** are tracked reads, so an effect or a framework hook re-runs on them.

## Layer 3: per-step fields

Each step holds `velocity`, `offset`, `length`, `repeat`, `pitch`, `chance` and the lane's declared per-step numbers. Writes validate and commit through the sequencer, and a running transport hears them on the next pass.

```ts
seq.lanes.kick.steps[4].velocity = 0.8; // 0-based: steps[0] is the first step, as hit.index is
seq.lanes.hat.steps[3].repeat = 3; // a ratchet
seq.lanes.hat.steps[0].values.cutoff = 400; // a declared per-step number
seq.lanes.kick.pattern = "X..x"; // also sets the length
```

Units and ranges are in the `Step` reference; semantics are in [advanced](./sequencer-advanced.md#per-step-fields).

## Layer 4: hooks

Hooks react to each hit ahead of time: `onHit` for side effects, `transform` to move or drop hits.

```ts
const seq = new StepSequencer(lanes, {
  context,
  seed: 1,
  onHit: (hit) => {
    filter.frequency.setValueAtTime(hit.values.cutoff, hit.when);
    return () => filter.frequency.cancelScheduledValues(hit.when); // cleanup
  },
  transform: (hit, random) => ({ ...hit, when: hit.when + (random("t") - 0.5) * 0.01 }), // humanize; return null to drop
});
```

- **Hits are scheduled ahead and can be retracted.** `onHit(hit)`, the `hit` event (`seq.addEventListener("hit", e => e.hit)`, `seq.onhit = fn`) and a lane's own `onHit` run before the hit sounds. After a retraction `onHit` can run again for the same hit, so do not count hits in it.
- **Return a cleanup from `onHit`** to undo what it did if the hit is retracted. A voice that outlives its step keeps playing through `stop()` unless the app stops it, for example with `bank.stopAll()`.
- **`transform(hit, random)`** moves, reshapes or drops each hit. Move `hit.beat` for tempo-locked shifts and `hit.when` for millisecond nudges. See [advanced](./sequencer-advanced.md#custom-transform).
- **Seeding.** `seed` fixes `chance` draws and `random`. Use the `random` option only to script exact draws in tests.
- **Failures.** A failing `sound` or a throwing `onHit` does not stop the sequencer. Read `seq.error` to show it.
- **Teardown.** Call `seq.dispose()` (also `using seq = ...`, or the `signal` option), not a clock others share.
- **Shared transports.** See [advanced](./sequencer-advanced.md#sharing-a-transport) and [Clock](./clock-advanced.md#attach-several-schedulers).

## Standalone drum machine

A vanilla drum machine with no DAW: your decoded buffers, a `PadBank` for choke groups, a `Clock` and the step grid. Closed and open hat share a choke `group`, and each pad ID is its lane name. `onHit` triggers the pad and returns a cleanup that stops its voice, so an edit that deletes a pending closed hat also retracts its choke and the open hat keeps sounding. To give the hats separate effects, call `bank.routePad("open", openFilter)` and `bank.routePad("closed", closedFilter)`: choke still crosses them.

```ts
import { Clock } from "@audiorective/clock";
import { PadBank } from "@audiorective/pads";
import { StepSequencer } from "@audiorective/sequencer";
import { mountStepGrid } from "@audiorective/widgets";

const context = new AudioContext(); // you own it; resume() it from a user gesture
// kick, snare, closedHat, openHat: AudioBuffers you decoded yourself
const bank = new PadBank(context, [
  { id: "kick", sound: kick },
  { id: "snare", sound: snare },
  { id: "closed", sound: closedHat, group: "hat" },
  { id: "open", sound: openHat, group: "hat" }, // the open hat rings until a later closed hit chokes it
]);
bank.connect(context.destination);

const sequencer = new StepSequencer(
  {
    kick: "X...X...X...X...",
    snare: "....X.......X...",
    closed: "X...X...X...X...",
    open: "..X.......X.....",
  },
  {
    onHit: (hit) => {
      const voice = bank.trigger(hit.lane, { velocity: hit.velocity, when: hit.when, pitch: hit.pitch });
      return () => voice?.stop(); // runs if the hit is retracted before its step ends
    },
  },
);
const clock = new Clock({ context, bpm: 120 });
clock.attach(sequencer); // every edit re-queues the look-ahead
const grid = mountStepGrid(document.querySelector("#grid")!, { sequencer }); // click toggles; drag a step to edit the active field

await context.resume();
clock.start(); // clock.stop() cancels queued hits; an open hat past its step keeps ringing until bank.stopAll()
clock.bpm.value = 140; // takes effect on the next look-ahead window

// Edits in the grid or code re-queue the look-ahead at once.
// A deleted closed-hat step that has not played yet no longer chokes the open hat.
sequencer.lanes.closed.steps[4].velocity = 0;

// Teardown: the caller keeps the AudioContext.
grid.dispose();
sequencer.dispose();
clock.dispose();
bank.dispose();
```

The same wiring runs in `packages/sequencer/tests/drum-machine-doc.browser.test.ts`, which omits the DOM-only grid and decodes nothing (it synthesizes buffers).

## When not to use it

`StepSequencer` fits lanes of steps with per-step velocity, offset, length, repeat, pitch and chance. For per-lane state machines, polyrhythm rules of your own or note logic that is not a step edit, schedule directly: iterate `window.rulers.<name>.grid(division)` in a `Clock` `onTick`, trigger the sound at each point's `when`, and register the handle with `window.own(hit, when)`. See [Clock](./clock-advanced.md#own-cancellable-events-when-transport-edits-must-cut-queued-sound).

For several patterns switched on a bar line, or chained one after another, give each pattern to a `ClipLauncher` as a `scheduler` clip (`{ scheduler: new StepSequencer(...), loop: true, length: "1m" }`). A launch lands on the next boundary of its `quantize` with no doubled or missing hit, and `launcher.playChain([...])` runs scenes in order. See [Pattern clips](./launcher-advanced.md#pattern-clips) and [Song chains](./launcher.md#song-chains). Two limits apply: a clip's beat 0 is its launch instant, so `quantize: "none"` starts the new pattern at its first step at that moment, not at the bar's current phase; and each clip holds its own `StepSequencer`, whose lanes are fixed when it is built. A switch that must keep the bar phase mid-bar needs your own scheduler.

## Reference

Everything below is generated from the declarations and their JSDoc.

### StepSequencer

<!-- api: sequencer StepSequencer StepSequencerOptions HitEvent TransportHandle StepWindow -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/sequencer. Edit the JSDoc in packages/sequencer/src, not this block. -->

Looping lanes of steps over a borrowed beat transport: `new StepSequencer({ kick: "X...X...", hat: { pattern: "xx", rate: "8n" } }, options)`. Every lane loops forever on its own length at its own rate (polymeter). `clock.attach(sequencer)` is all the wiring a live edit needs: each committed change re-queues the transport's look-ahead. Hits reach `onHit`, `hit` events, a per-lane `sound` and the optional `transform`. A pattern string is `X` (velocity 1), `x` (0.8), `1`..`9` (tenths) and `.` (rest), spaces ignored; or an array of velocities. Hits are scheduled ahead and can be retracted: an edit that re-queues them, a stop, pause or seek, or `dispose()` retracts the pending ones. Without a `sound` a lane only reports hits. One sequencer attached to two clocks queues on both, and each clock re-queues after an edit. Detaching retracts that sequencer's pending hits and sets playheads and progress to `null`; the transport and other schedulers continue. Stopping a clock that others share stops them too, so dispose the sequencer, not the clock. A disposed sequencer cannot be attached again. Several step writes in one task re-queue once; wrap many in core's `batch` so observers see one change.

```typescript fragment: generated from the declarations
class StepSequencer extends EventTarget {
  readonly context: BaseAudioContext | undefined;
  readonly lanes: Readonly<Record<string, Lane>>;
  readonly error: ReadonlyCell<Error | null>;
  constructor(lanes: Readonly<Record<string, Pattern | LaneOptions>>, options?: StepSequencerOptions);
  lane(name: string): Lane;
  schedule(window: StepWindow, timing: BeatTiming): void;
  reset(): void;
  attached(handle: TransportHandle): () => void;
  get onhit(): ((this: StepSequencer, event: HitEvent) => unknown) | null;
  set onhit(handler: ((this: StepSequencer, event: HitEvent) => unknown) | null);
  addEventListener(type: "hit", listener: (this: StepSequencer, event: HitEvent) => unknown, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`            | The context lanes with a `sound` play into, when one was given.                                                                                                                                                                                                                                                                                               |
| `lanes`              | One live view per lane, by name: `sequencer.lanes.kick.steps[4].velocity = 0.8`.                                                                                                                                                                                                                                                                              |
| `error`              | The latest error thrown while firing a hit: a lane `sound` that failed to play, or an `onHit` callback (option or lane) that threw; null until one does. The other hits keep playing, the hit is still announced, and the console still logs it. A thrown non-`Error` is wrapped with the value as `cause`.                                                   |
| `lane()`             | Lane view by name; throws for an unknown lane.                                                                                                                                                                                                                                                                                                                |
| `schedule()`         | Register this window's hits with `window.own`. Called by the transport a sequencer is attached to (`clock.attach`) with the window and the Timeline it came from; applications do not call it.                                                                                                                                                                |
| `reset()`            | Cancel only this sequencer's events (running each hit's `onHit` cleanup) and clear the playheads. Called by the transport on stop, seek and detach; applications do not call it.                                                                                                                                                                              |
| `attached()`         | Called by `clock.attach(sequencer)` with a handle to that transport. Every committed edit (a step, a lane's pattern, `rate`, `swing`, `direction`, `muted`, `solo`, `sound`) then calls `handle.refresh()`, which retracts the pending hits and queues them again; several edits in one task re-queue once. Returns the cleanup the transport runs on detach. |
| `onhit`              | `onhit = fn` is `addEventListener("hit", fn)`; assigning again replaces it, `null` removes it.                                                                                                                                                                                                                                                                |
| `addEventListener()` | The **`addEventListener()`** method of the EventTarget interface sets up a function that will be called whenever the specified event is delivered to the target. [MDN Reference](https://developer.mozilla.org/docs/Web/API/EventTarget/addEventListener)                                                                                                     |
| `dispose()`          | Detach from every transport (the transport keeps running), retract pending hits and run their `onHit` cleanups, release lane outputs and remove event listeners. Idempotent; the sequencer ignores windows afterwards.                                                                                                                                        |
| `[Symbol.dispose]`   | —                                                                                                                                                                                                                                                                                                                                                             |

```typescript fragment: generated from the declarations
type StepSequencerOptions = Readonly<{
  seed?: number;
  random?: () => number;
  context?: BaseAudioContext;
  onHit?: (hit: Hit) => void | (() => void);
  transform?: HitTransform;
  signal?: AbortSignal;
}>;
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `seed`      | Seeds the stable randomness: each step's `chance` draw and `random` in `transform` are pure functions of `seed` and the step's position (lane, loop, index), so an edit, re-queue, seek or different tick size never changes them. Default 0; pass a different number per instance or run for a different pattern.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `random`    | A sequential source in [0, 1), used for `chance` instead of the stable draw. Each call advances it, so a re-queue draws new numbers and pending chance steps can flip; keep it for tests that script exact draws. Default: `chance` is stable from `seed`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `context`   | The context that lanes with a `sound` play into (and whose destination their `output` joins). Required when any lane has a sound or `lane.sound` is set later.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `onHit`     | Called ahead of time for each hit that will sound, before its `hit` event listeners. May return a cleanup that runs if the hit is retracted before its step ends (an edit re-queues it, the transport stops, pauses or seeks, or `dispose()` runs), like a React effect cleanup. After the step end nothing runs it, so a voice that outlives its step (a long sample, an open hat) keeps playing through `clock.stop()` or `pause()` unless the app stops it, for example with `bank.stopAll()`. After a retraction `onHit` can run again for the same hit, so keep it free of state a retraction cannot undo (do not count hits in it). After a refresh every hit still ahead of now is queued exactly once, a swung, offset or ratcheted hit whose step slot is already behind the new window included. The cleanup is told nothing about why it runs. A refresh retracts only hits that have not started; a stop, pause or seek also cuts the ones that sound. To take back only a hit that has not started (a duck, a choke, a counter), check `if (context.currentTime < hit.when) undo()`. `cancelScheduledValues(hit.when)` drops that value and every later one on the param, which is right only when this sequencer is the only writer of it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `transform` | Adjust or drop each hit just before it is scheduled. Move `beat` (or change `durationBeats`) for musical shifts that stay on the grid under tempo changes; move `when` (or change `duration`) for millisecond nudges. If `beat` or `durationBeats` changed, `when` and `duration` are recomputed from the beats through the transport's timing; if both `beat` and `when` changed, `when` is `beatToTime(beat)` plus the `when` delta (likewise `duration`). `random(key?)` is stable for the same `seed`, lane, loop, index and `key`, so a retracted and re-queued hit gets the same number. Return the hit (changed or not), or `null` to drop it. It sees each hit that will sound, after `offset`, `swing`, `repeat`, `chance`, `muted` and `solo`. A seconds-only change is not tempo-locked: a fixed `when` push drifts off the grid as the tempo changes. One hit in, one hit out: it cannot add a hit (use a step's `repeat`). Only `beat`, `durationBeats`, `when`, `duration`, `velocity`, `pitch` and `values` of the result are read; `lane`, `index` and `loop` stay those of the input. Every result is checked: a `when` or `beat` that is not finite, a `duration` or `durationBeats` not above 0, a `velocity` outside 0..1 or a non-object throws an `Event transform ...` error. A `velocity` of 0 drops the hit, `values` and `pitch` are not range-checked, and a `when` earlier than the window's current time plays at that time. A dropped hit never reaches `onHit`, the `hit` event or the lane's sound. A transform never starts or cancels audio. Keep it pure, because a hit passes through it again after every re-queue: draw randomness from `random(key?)` with a different `key` per independent draw. The sequencer re-queues for its own edits only. When state the transform reads changes (a humanize amount, a mode flag), call `clock.refresh()` so pending hits pass through it again; sounding hits are unchanged. For a fixed push, swing or ratchet prefer the per-step and per-lane fields (`offset`, `swing`, `repeat`), which follow tempo and need no code. |
| `signal`    | Aborting the signal calls `dispose()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Dispatched on the sequencer ahead of time for each hit that will sound.

```typescript fragment: generated from the declarations
class HitEvent extends Event {
  readonly hit: Hit;
  constructor(hit: Hit);
}
```

| Member | What it does |
| ------ | ------------ |
| `hit`  | —            |

What a transport tells a scheduler on attach (a clock's `SchedulerHandle`).

```typescript fragment: generated from the declarations
type TransportHandle = Readonly<{
  refresh(): void;
  detach(): void;
}>;
```

| Member    | What it does |
| --------- | ------------ |
| `refresh` | —            |
| `detach`  | —            |

The part of a transport window `schedule` reads. Internal to transports: `clock.attach(sequencer)` passes it; applications never build one.

```typescript fragment: generated from the declarations
type StepWindow = Readonly<{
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

| Member | What it does |
| ------ | ------------ |
| `beat` | —            |
| `time` | —            |
| `own`  | —            |

<!-- /api -->

### Lane

<!-- api: sequencer Lane LaneOptions Step ParamRange StepRate StepDirection -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/sequencer. Edit the JSDoc in packages/sequencer/src, not this block. -->

Live view of one lane. Setters validate and commit, so an attached transport hears them on the next pass.

```typescript fragment: generated from the declarations
class Lane {
  readonly name: string;
  get length(): number;
  set length(length: number);
  get pattern(): Pattern;
  set pattern(pattern: Pattern);
  get rate(): Time | StepRate;
  set rate(rate: Time | StepRate);
  get swing(): number;
  set swing(swing: number | `${number}%`);
  get direction(): StepDirection;
  set direction(direction: StepDirection);
  get muted(): boolean;
  set muted(muted: boolean);
  get solo(): boolean;
  set solo(solo: boolean);
  get sound(): Sound | undefined;
  set sound(sound: Sound | undefined);
  get params(): Readonly<Record<string, ParamRange>>;
  get playhead(): number | null;
  get progress(): number | null;
  get output(): GainNode;
  connect(node: AudioNode): AudioNode;
  disconnect(): void;
  get steps(): readonly Step[];
}
```

| Member         | What it does                                                                                                                                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | —                                                                                                                                                                                                                                                                                            |
| `length`       | Number of steps this lane loops over (integer 1..128). Growing it brings back the steps a shorter length hid.                                                                                                                                                                                |
| `pattern`      | The lane's pattern as text when notation can express every velocity, else as a number array. Assigning sets its length too.                                                                                                                                                                  |
| `rate`         | Step length: a `Time` or a `StepRate`. Each lane's counter runs from beat 0 forever, so changing `rate` or `length` on a playing lane re-derives the position from beat 0 and the lane may jump.                                                                                             |
| `swing`        | 0..1. Assign a number or a string like "30%".                                                                                                                                                                                                                                                |
| `direction`    | The order steps are walked in: "forward", "backward", or "bounce" (up and back without repeating the ends: `0 1 2 1 0 1 ...` for 3 steps; a 1-step lane stays on step 0). `hit.index` is the step played; `hit.loop` counts every `length` counter steps from beat 0 whatever the direction. |
| `muted`        | —                                                                                                                                                                                                                                                                                            |
| `solo`         | While any lane is soloed, only soloed lanes play.                                                                                                                                                                                                                                            |
| `sound`        | The voice played for each hit, or `undefined`. Setting one needs `options.context`.                                                                                                                                                                                                          |
| `params`       | The declared per-step params by name.                                                                                                                                                                                                                                                        |
| `playhead`     | Step index (0-based) the transport is on right now, or `null` while stopped. Updates once per scheduling window.                                                                                                                                                                             |
| `progress`     | 0..1 through the lane's own loop (`length` steps at `rate`), or `null` while stopped. Updates once per scheduling window.                                                                                                                                                                    |
| `output`       | Where the lane's voices arrive; joined to the context destination until `connect` reroutes it. Needs `options.context`.                                                                                                                                                                      |
| `connect()`    | Route the output to `node` instead of the destination. Returns `node`.                                                                                                                                                                                                                       |
| `disconnect()` | Disconnect the output from everything.                                                                                                                                                                                                                                                       |
| `steps`        | 0-based array; steps[0] is the first step, steps[6] the seventh. Edits take effect on the next pass.                                                                                                                                                                                         |

One lane. A string or number array is the shorthand for `{ pattern }`. Each lane loops on its own length and rate (true polymeter), starting at beat 0 of the transport; `lane.length` is the pattern's length.

```typescript fragment: generated from the declarations
type LaneOptions = Readonly<{
  pattern: Pattern;
  rate?: Time | StepRate;
  swing?: number | `${number}%`;
  direction?: StepDirection;
  sound?: Sound;
  params?: Readonly<Record<string, ParamRange>>;
  muted?: boolean;
  solo?: boolean;
  onHit?: (hit: Hit) => void | (() => void);
}>;
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pattern`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `rate`      | Step length: a `Time` ("16n" is a quarter of a beat, "16n." dotted, "8t" triplet, "1m" four beats; "250ms", "2s" or a number are seconds, converted to beats at the tempo at beat 0) or a `StepRate` ("1/16"). Default "16n".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `swing`     | 0..1 or "30%": delays every odd step (1, 3, 5 ... from each loop start) by that fraction of half a step, a fixed beat offset that follows tempo. Default 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `direction` | Order the lane walks its steps in. Default "forward".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sound`     | Plays one voice per hit into `lane.output` with the hit's `velocity`, `when` and `pitch`, held for the step's length, like `Sampler.trigger`; a retracted hit's voice is dropped. Needs `options.context`. Without it the lane only reports hits. A note name (`"C4"`, the built-in triangle tone) or an `AudioBuffer` follows a step's `pitch`; a factory `(context, hit)` reads `hit.pitch` itself. A factory builds an unconnected, unstarted voice (`AudioScheduledSourceNode` or `{ output, sources, duration? }`): the lane connects it, starts every source at `hit.when`, scales it by the step's velocity once (`hit.velocity` is for timbre only), holds it for `hit.duration`, fades it out and frees it. |
| `params`    | Per-step numbers by name; each step holds one, and `hit.values` carries them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `muted`     | Silence this lane without changing its pattern. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `solo`      | While any lane is soloed, only soloed lanes play. Default false.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `onHit`     | Called for each hit of this lane after the sequencer-level `onHit`; may return a cleanup.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

One step of a lane. Writes validate and commit through the sequencer, so a running transport hears them on the next pass.

```typescript fragment: generated from the declarations
type Step = {
  velocity: number;
  offset: number;
  length: number;
  repeat: number;
  pitch: number;
  chance: number;
  readonly values: Record<string, number>;
};
```

| Member     | What it does                                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `velocity` | 0..1; 0 is a rest.                                                                                                                                                                                                         |
| `offset`   | -0.5..0.5 of one lane step: moves the hit earlier or later, in beats before swing is added, so it follows tempo. A hit moved before the current time plays at once.                                                        |
| `length`   | 1/16..4 lane steps: how long the hit lasts, divided among the repeats of the step. It is the `hit.duration` a lane's factory voice is held for before it fades out; a one-shot buffer plays to its end.                    |
| `repeat`   | Integer 1..8: hits evenly spaced inside the step, each lasting `length / repeat` steps. All repeats of one step share one `chance` draw: all play or none.                                                                 |
| `pitch`    | Integer semitones -24..24, carried as `hit.pitch`. A note name or `AudioBuffer` lane `sound` transposes itself (frequency, playback rate); a sound factory or `PadBank.trigger(id, { pitch })` receives it and applies it. |
| `chance`   | 0..1 probability that the step plays. The draw is a pure function of `seed`, lane, loop and the step's position in the loop, so the same step gives the same answer in every window, after any edit, re-queue or seek.     |
| `values`   | Per-step values by name (the lane's declared `params`).                                                                                                                                                                    |

Describes a per-step number the way `<input type="range">` does.

```typescript fragment: generated from the declarations
type ParamRange = Readonly<{
  min: number;
  max: number;
  step?: number;
  default: number;
}>;
```

| Member    | What it does |
| --------- | ------------ |
| `min`     | —            |
| `max`     | —            |
| `step`    | —            |
| `default` | —            |

```typescript fragment: generated from the declarations
type StepRate = "1/2" | "1/4" | "1/8" | "1/16" | "1/32" | "1/64" | "1/2T" | "1/4T" | "1/8T" | "1/16T" | "1/32T" | "1/64T";
```

```typescript fragment: generated from the declarations
type StepDirection = "forward" | "backward" | "bounce";
```

<!-- /api -->

### Hits and notation

<!-- api: sequencer Hit HitTransform Random Pattern Time NoteName Sound SoundFactory SoundHit -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/sequencer. Edit the JSDoc in packages/sequencer/src, not this block. -->

One hit as `onHit`, `hit` events and `transform` see it.

```typescript fragment: generated from the declarations
type Hit = Readonly<{
  lane: string;
  index: number;
  when: number;
  duration: number;
  beat: number;
  durationBeats: number;
  velocity: number;
  pitch: number;
  values: Readonly<Record<string, number>>;
  loop: number;
}>;
```

| Member          | What it does                                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `lane`          | —                                                                                                                    |
| `index`         | Zero-based position (0 = first step).                                                                                |
| `when`          | Audio-context seconds; move it for millisecond nudges.                                                               |
| `duration`      | Seconds.                                                                                                             |
| `beat`          | Beat position, after offset, swing and repeat; move it to shift the hit and stay on the grid when the tempo changes. |
| `durationBeats` | Length in beats; change it to resize the hit tempo-locked.                                                           |
| `velocity`      | 0..1.                                                                                                                |
| `pitch`         | Semitones.                                                                                                           |
| `values`        | The step's per-step values by name.                                                                                  |
| `loop`          | How many times this lane has looped since beat 0.                                                                    |

Returns the hit to schedule, or `null` to drop it.

```typescript fragment: generated from the declarations
type HitTransform = (hit: Hit, random: Random) => Hit | null;
```

A number in [0, 1) fixed by the seed, the event and `key`: the same event gets the same number in every window, re-queue, seek and loop pass.

```typescript fragment: generated from the declarations
type Random = (key?: number | string) => number;
```

Steps as text (X = 1, x = 0.8, 1-9 = tenths, . = rest; spaces ignored) or one velocity per step.

```typescript fragment: generated from the declarations
type Pattern = string | readonly number[];
```

A step length or duration: "16n" note, "16n." dotted, "8t" triplet, "1m" bar (all in beats), or "250ms", "2s", a number (seconds).

```typescript fragment: generated from the declarations
type Time = number | `${number}n` | `${number}n.` | `${number}t` | `${number}m` | `${number}ms` | `${number}s`;
```

A note name such as "C4" or "F#3" (C4 is MIDI 60).

```typescript fragment: generated from the declarations
type NoteName = `${"A" | "B" | "C" | "D" | "E" | "F" | "G"}${"#" | "b" | ""}${number}`;
```

What a player plays per hit: a note name (the built-in triangle tone), a decoded sample or a sound factory. `Sampler`, `PadBank` pads, sequencer lanes and launcher clips all take it, so one object serves a button and a lane. A note name plays a triangle oscillator at that note's frequency times `2 ** (hit.pitch / 12)`, with a 4 ms attack and, for a finite `hit.duration` (at least 50 ms), an exponential decay over it; with `Infinity` it sustains at a peak of 0.5 (headroom for several voices) until stopped.

```typescript fragment: generated from the declarations
type Sound = NoteName | AudioBuffer | SoundFactory;
```

Builds one voice per hit without connecting or starting it: return a single source node (it is also the output), or `{ output, sources, duration? }` for a chain. Schedule envelopes from `hit.when`; the player does the connecting, starting, holding for `hit.duration`, stopping, release fade and cleanup.

```typescript fragment: generated from the declarations
type SoundFactory = (context: BaseAudioContext, hit: SoundHit) => AudioScheduledSourceNode | SoundVoice;
```

One hit as a sound factory sees it.

```typescript fragment: generated from the declarations
type SoundHit = Readonly<{
  when: number;
  velocity: number;
  pitch: number;
  duration: number;
  detune?: number;
  expression?: HitExpression;
}>;
```

| Member       | What it does                                                                                                                                                                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `when`       | Audio-context seconds the voice starts; never in the past.                                                                                                                                                                                                                                      |
| `velocity`   | 0..1. The player already scales the voice's level by it after the factory's output; use it only to shape timbre.                                                                                                                                                                                |
| `pitch`      | Semitones from the sound's natural pitch (note minus `rootNote`, plus any `pitch` option or step pitch). A factory applies it itself; a buffer follows it as `playbackRate = 2 ** (pitch / 12)`.                                                                                                |
| `duration`   | Seconds the hit is held: a step's or clip's length, or Infinity for `trigger` and `noteOn` (held until `noteOff` or `stop`).                                                                                                                                                                    |
| `detune`     | Cents added to `pitch` for the whole hit (a note's `detune`); absent or 0 for none. A buffer follows it automatically; a factory applies it itself.                                                                                                                                             |
| `expression` | Curves over the hit's length (seconds from `when`): `pitch` in cents on top of `pitch` and `detune`, `gain` a multiplier of the level, `timbre` 0 to 1. A buffer and a built-in tone follow `pitch` and `gain` automatically and ignore `timbre`; a factory reads them itself. Absent for none. |

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/sequencer`

```text
values: HitEvent, Lane, StepSequencer
types: Hit, HitTransform, LaneOptions, NoteName, ParamRange, Pattern, Random, Sound, SoundFactory, SoundHit, Step,
  StepDirection, StepRate, StepSequencerOptions, StepWindow, Time, TransportHandle
```

## Common errors

Invalid argument types, callback shapes and parameter specifications throw `TypeError`; numeric limits, unsupported pattern characters, directions and missing lane IDs throw `RangeError`. Attaching a disposed sequencer or requesting audio output from a headless lane throws `DOMException` with `name === "InvalidStateError"`. A missing context in the constructor is an invalid options shape (`TypeError`). Error messages remain the keys in the table. Internal invariant failures remain ordinary `Error`.

<!-- prettier-ignore -->
| Step Sequencer message | Cause and fix |
| --- | --- |
| `Step Sequencer hit failed.` | `seq.error` holds it when a lane `sound` or an `onHit` threw a value that is not an `Error`; the thrown value is its `cause`. Nothing was thrown to the caller. Throw `Error` objects, and fix the sound or callback named by the console log. |
| `Step Sequencer takes a record of lanes and an options object.` | The first argument is not a plain record of lanes (an array, `null`), or the second is not an options object. Pass `new StepSequencer({ kick: "X..." }, { context })`. |
| `Step Sequencer lanes need nonempty names mapped to a pattern or to lane options with a pattern.` | A lane name is empty, or its value is neither a pattern nor an object with `pattern`. Pass `{ kick: "X..." }` or `{ kick: { pattern: "X..." } }`. |
| `Step Sequencer lane needs a length from 1 to 128, a known direction and boolean muted and solo.` | `lane.length`, `direction`, `muted` or `solo` was set out of range. Use an integer length 1..128, `"forward"`, `"backward"` or `"bounce"`, and booleans. |
| `Step Sequencer cell needs velocity and chance from 0 to 1, offset from -0.5 to 0.5, length from 1/16 to 4, an integer repeat from 1 to 8 and an integer pitch from -24 to 24.` | A `steps[i]` write is out of range. Keep each field inside the ranges in the `Step` JSDoc. |
| `Step Sequencer custom values need declared param ids and finite numbers from each param's min to max.` | `steps[i].values.<id>` named an undeclared param or fell outside its `min`..`max`. Declare it in the lane's `params` and stay in range. |
| `Step Sequencer lane params need nonempty names that differ from the built-in step keys, a finite min below max, a step above 0 and a default from min to max.` | A lane `params` entry is malformed. Do not name one `velocity`, `offset`, `length`, `repeat`, `pitch`, `chance` or `custom`; keep `min < max`, `step > 0` and `default` in range. |
| `Step Sequencer pattern has an invalid character "…" at position …: use X, x, 1-9 or . (spaces are ignored).` | Write patterns with `X`, `x`, `1`..`9` and `.` only. |
| `Step Sequencer pattern velocities need numbers from 0 to 1.` / `Step Sequencer pattern needs a string like "X...x..." or an array of velocities from 0 to 1.` | Pass a string or an array of numbers from 0 to 1. |
| `Step Sequencer pattern needs from 1 to 128 steps.` | Give each lane 1..128 steps. |
| `Step Sequencer needs a Time such as "16n", "16n.", "8t", "1m", "250ms", "2s" or a number of seconds.` | Use a note value (`n`, `n.`, `t`, `m` suffix), `ms`/`s` or a number for `rate`. |
| `Step Sequencer needs a rate that is a StepRate or a Time, at least 1/128 of a beat long.` | Use a longer step length such as `"64n"`. |
| `Step Sequencer swing needs a number from 0 to 1 or a percentage like "30%".` | Pass `0.3` or `"30%"`. |
| `Step Sequencer needs options.context for a lane with a sound.` | Pass `{ context }` in the options when a lane has a `sound`, or read `lane.output`. |
| `Step Sequencer onHit and transform need functions.` | Pass functions for `onHit` and `transform`. |
| `Step Sequencer needs an existing lane.` | `seq.lane(name)` needs a lane name from the constructor record. |
| `Step Sequencer is disposed.` | Create a new sequencer; a disposed one cannot be attached again. |
| `Event transform "<id>" returned an event without a finite "when".` (also `"beat"`, `"durationBeats"`, `"duration"`, `"velocity"`, `must return an array`) | The `transform` returned a hit whose `when` or `beat` is not finite, whose `duration` or `durationBeats` is not above 0, whose `velocity` is outside 0..1, or a non-object. Fix the transform; return `null` to drop a hit. |
