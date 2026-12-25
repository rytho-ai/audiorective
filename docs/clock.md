---
title: Clock
---

`@audiorective/clock` owns one musical transport and its look-ahead scheduling. Attach patterns, recorders, players and automation to it; UI handlers edit those owners and read their state. The clock reads absolute `AudioContext` seconds, while its musical axis uses quarter-note beats.

For a Play button or a launcher command that should preserve the current transport, call `clock.play()`. The caller resumes its AudioContext from the user gesture:

```typescript
await context.resume();
clock.play();
```

Use `clock.start(when?, offsetBeats?)` for an explicit fresh start or position jump.

## Start a pattern from a click

This Vanilla browser example plays a built-in tone; it needs no sample download.

```typescript
import { Clock } from "@audiorective/clock";
import { StepSequencer } from "@audiorective/sequencer";

const context = new AudioContext();
const seq = new StepSequencer({ click: { pattern: "X...x...x...x...", sound: "C5" } }, { context });
const clock = new Clock({ context, bpm: 120 });
const detach = clock.attach(seq);

const button = document.createElement("button");
button.textContent = "Play";
button.addEventListener("click", async () => {
  await context.resume();
  clock.start();
});
document.body.append(button);

// Call when removing this app: it owns these resources.
function dispose() {
  button.remove();
  detach();
  seq.dispose();
  clock.dispose();
  void context.close();
}
```

With an existing shared clock, `clock.attach(seq)` is enough. To close one panel, detach and dispose its owner; the shared context and clock stay with their host. See [Sequencer](./sequencer.md) for lane sounds, step edits and hooks, and [Automation](./automation.md) for a repeating curve attached to the same clock.

## Run your own code on every step

Attach a scheduler when the sound is your own synth, worklet or grain and not a `StepSequencer` lane. `clock.clicks(window, { pulse })` lists the steps to queue. `pulse` is the step length in quarter-note beats, so `0.5` is an eighth note.

```ts
import { Clock } from "@audiorective/clock";

declare function pluck(step: number, when: number): void;
declare const tempo: HTMLInputElement;
const clock = new Clock({ context, bpm: 94 });
clock.attach({
  schedule(window) {
    for (const { when, bar, pulse, pulses } of clock.clicks(window, { pulse: 0.5 })) {
      pluck((bar * pulses + pulse) % 16, when); // `when` is AudioContext seconds
    }
  },
});

tempo.oninput = () => (clock.bpm.value = Number(tempo.value));
const draw = () => {
  const row = Math.floor(Math.max(0, clock.beat) * 2) % 16; // the drawing reads the same position
  requestAnimationFrame(draw);
};
```

This replaces a `setInterval` that calls the synth, and a `while (next < context.currentTime + 0.1)` loop with its own step counter. Keep these in mind when you port one:

- Swing or humanize by adding an offset to `when`. The step itself is still handed out once.
- Give an `AudioWorklet` voice the `when` in its message and let the processor wait for that sample. A message without a time sounds whenever it arrives.
- Loop a recorded phrase by making one beat last one pass: `bpm = 60 / seconds`. A note's place in the phrase is then a fraction of a beat.
- Move visuals for a queued note with `engine.time.atHeard(when, show)`; see [Time](./core-time.md).

## Transport and tempo

The transport starts, pauses, stops and seeks on the quarter-note axis, and the tempo is a curve you can ramp.

| Action                                       | Call / reading                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| Start / resume while preserving playback     | `clock.play()`                                                         |
| Start at an audio instant and musical offset | `clock.start(when?, offsetBeats?)`                                     |
| Count in from beat −3                        | `clock.start(context.currentTime, -3)`                                 |
| Pause / continue                             | `clock.pause()` / `clock.resume()`                                     |
| Stop and reset to beat 0                     | `clock.stop()`                                                         |
| Seek on the quarter-note axis                | `clock.seek(beat)`                                                     |
| Current beat / state                         | `clock.beat` (live getter), `clock.state.value` (readonly cell)        |
| Read / set BPM                               | `clock.bpm.value`                                                      |
| Linear BPM ramp                              | `clock.bpm.linearRampToValueAtTime(targetBpm, endAudioTime)`           |
| Slider takes over a ramp                     | `clock.bpm.cancelAndHoldAtTime(context.currentTime)` then set `.value` |

Calling `start()` again resets the transport, so a handler that must keep playing calls `play()`. `new Clock({ context, bpm })` creates its own timeline; pass `{ timeline }` to share an existing one. Both expose `clock.timeline` for beat and time conversion. For live tempo curves, custom tick input, count-in and start boundaries, see [advanced](./clock-advanced.md#transport).

## Pattern edits and completion

A sequencer attached with `clock.attach` rebuilds its queued events after each committed edit. A custom scheduler edits its own cell and calls `clock.refresh()`. Several edits in one task share one refill, so `batch` is only for observers that should see one coherent change.

```typescript
pattern.value = nextPattern; // the existing custom scheduler's cell
await clock.refresh();
const audio = await offlineContext.startRendering();
```

Await `refresh()` when later work needs the rebuilt look-ahead, as before an offline render. A realtime edit handler can ignore the Promise.

A scheduler hook that throws does not stop the clock. Subscribe to `clock.error` to show that a window was not scheduled:

```typescript
declare function showWarning(error: Error | null): void;
clock.error.subscribe(showWarning);
```

For custom events, pair sound or cue cleanup with `withCancel` and register them with the window's `own`; [advanced ownership](./clock-advanced.md#own-cancellable-events-when-transport-edits-must-cut-queued-sound) shows how.

## Positions and rulers

A `Timeline` projects one transport into bars, cycles and a seconds position. Rulers hold no position of their own. Read `timeline.rulers.name.current.value` for UI that tracks the transport, and call a ruler's `at` to project a chosen beat.

- `clock.beat` is in quarter-note beats and is negative during a count-in.
- `LinearBarRuler` and `CycleBarRuler` count bars from 0 and give a beat position within the bar. Add 1 to a bar reading for display. Given `clock.bars` (or changes), they follow every time signature change; see [Bars and time signature changes](#bars-and-time-signature-changes).
- `LinearTimeRuler` and `CycleTimeRuler` read the pause-aware seconds position.
- A grid point's `when` is an absolute audio timestamp: pass it directly to `trigger({ when })` or `start(when)`.

A grid's range is half-open: it includes the start and excludes the end. A linear grid's `division` is steps per bar, and a cycle grid's is steps per whole cycle. In 6/8 one bar is three quarter-note beats, so twelve eighth steps span two bars, and musician-facing bar 5 is axis beat 12.

See [advanced rulers](./clock-advanced.md#rulers--reading-the-beat-axis) for several projections on one timeline and for typing a custom scheduling window.

## Bars and time signature changes

A transport counts its bars through every time signature change. `clock.meter` is the starting signature and `clock.meterChanges` the later ones, each at a quarter-note beat (`{ beat, numerator, denominator }`, writable while playing). `clock.bars` answers every question about bar lines for the whole song, and the things that think in bars all read it: `"1m"` launch quantization and bar-long clip lengths (a launcher attached to the clock), `LinearBarRuler({ bars: clock.bars })`, the song clock's bar pulse and phase, and the clicks below. A clock with one signature behaves as it always did. A DAW `Workspace` fills both cells from the Project's meter map, so `workspace.transport.bars` is right for the whole song, through a loop and a seek.

A metronome asks the window for its clicks. Each click is handed out once, at its audio time, with the bar's number, its place in the bar and `downbeat` on the first, so an app never re-derives the map:

```ts
import { Clock } from "@audiorective/clock";

const clock = new Clock({ context, bpm: 120, meterChanges: [{ beat: 8, numerator: 3, denominator: 4 }] });
const detach = clock.attach({
  schedule(window) {
    for (const click of clock.clicks(window)) {
      const tick = new OscillatorNode(context, { frequency: click.downbeat ? 1568 : 1046 });
      tick.connect(context.destination);
      tick.start(click.when);
      tick.stop(click.when + 0.03);
    }
  },
});
clock.start(); // clicks fall on beats 0 to 7 in 4/4 (accent on 0 and 4), then every beat of the 3/4 bars from beat 8 (accent on 8, 11, ...)
```

The pulse is one beat of the signature's denominator: a quarter in 4/4 and 3/4, an eighth in 6/8 (six clicks a bar). For a compound meter, `clock.clicks(window, { pulse: "compound" })` groups the eighths in threes (6/8, 9/8 and 12/8 click on the dotted quarter, with the accent on the first); other signatures keep their denominator pulse, and a number is a pulse length in quarter-note beats. `countInClicks(clock.bars, startBeat, { when, bpm, bars? })` returns the clicks of a count-in that ends at `when` in the signature that starts at `startBeat`. The same clicks come from `ruler.read(window, timeline).clicks()` on a `LinearBarRuler`, and from `clickPoints(clock.bars, startBeat, endBeat, timeline)` for any beat range.

## Offline rendering and custom scheduling

- Clock-driven graph or scripted edits during a print: [renderTimeline](./clock-advanced.md#rendering-offline--rendertimeline) supplies the render's tick input. Wait for edited look-ahead with `await clock.refresh()` before starting an offline render yourself.
- Several attached components or one removable panel: [scheduler lifecycle](./clock-advanced.md#attach-several-schedulers).
- Custom pattern rules, cancellation and paired cues: [window ownership](./clock-advanced.md#own-cancellable-events-when-transport-edits-must-cut-queued-sound).
- Source-second loops: [RangeLoop](./clock-advanced.md#repeat-a-source-second-range).
- Controlled time and native audio tests: [deterministic tests](./clock-advanced.md#testing-scheduling-deterministically).

## The song position as signals

`createSongClock(clock, options?)` makes a module type (see [Modules](./modules.md)) whose output jacks carry the song position as beat pulses, bar pulses, a phase ramp, a run gate and square clocks, so modulators and other modules can lock to the beat. Build one per clock and `new Type(context)` on the context the clock runs on.

```ts fragment: a module type bound to one clock
const SongClock = createSongClock(clock);
const song = new SongClock(context, { id: "song" });
song.jack("x1")!.node.connect(lfo.jack("clock")!.node); // an Lfo set to Sync follows the beat
```

Pass `options.fold` to map the transport's beats onto song beats for a looped arrangement; the DAW passes its loop. Its bar pulse and a bar-long phase follow `clock.meterChanges`. The DAW's Workspace adds one to its module catalog as `song-clock`, so a patch or a track's modulators can use it.

## Reference

Everything below is generated from the declarations and their JSDoc.

### Clock

<!-- api: clock Clock -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/clock. Edit the JSDoc in packages/clock/src, not this block. -->

Owns the worker tick loop and the transport. Ticks run continuously from construction (refreshing bpm/ruler `current` readings every tick) whether or not the transport is playing; scheduling windows are only emitted while playing.

```typescript fragment: generated from the declarations
class Clock<TRulers extends Record<string, Ruler<unknown, unknown>> = Record<never, never>> {
  readonly state: ReadonlyCell<TransportState>;
  readonly meter: Cell<TimeSignature>;
  readonly meterChanges: Cell<readonly MeterChange[]>;
  readonly meterMap: ReadonlyCell<BarMap>;
  readonly bars: BarLines;
  readonly error: ReadonlyCell<Error | null>;
  readonly lookAhead: ReadonlyCell<number>;
  readonly misses: ReadonlyCell<number>;
  constructor(options: ClockOptions<TRulers>);
  get bpm(): TempoParam;
  get beat(): number;
  get timeline(): Timeline<TRulers>;
  clicks(
    window: Readonly<{
      beat: Readonly<{
        start: number;
        end: number;
      }>;
    }>,
    options?: ClickOptions,
  ): Generator<Click>;
  attach(scheduler: Scheduler): () => void;
  play(): void;
  start(when?: number, offsetBeats?: number): void;
  pause(): void;
  resume(): void;
  stop(): void;
  seek(beat: number): void;
  refresh(from?: number): Promise<void>;
  dispose(): void;
}
```

| Member         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`        | Transport state: `"stopped"`, `"playing"` or `"paused"` (not the AudioContext's `"running"`). Read-only: only `start/pause/resume/stop` change it. Shared with `timeline.state`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `meter`        | The starting time signature: the one bars (`"1m"`) are measured in from beat 0 until the first of `meterChanges`. Default `[4, 4]`; writable. Attached schedulers read it through their handle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `meterChanges` | The signatures that take over later, each at a quarter-note beat above 0 (`{ beat, numerator, denominator }`, a bar starts where a change sits). Default none; writable, also while playing: bars read after the edit (`bars`, a launch's quantization, `clicks`) follow it, and a scheduler that places bar-aligned events watches `handle.meterMap`. An invalid list makes the next bar reading throw a `RangeError`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `meterMap`     | The bar arithmetic over `meter` and `meterChanges` in song beats, replaced whenever either changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `bars`         | Where the bar lines of this transport are, through every signature change (and the `fold`, when one was passed). Always current: read it where you need a bar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `error`        | The latest error thrown by an attached scheduler's `schedule`, `reset` or `transport` hook; null until one throws. Only that call is skipped: the other schedulers and the transport keep running, and the console still logs it. A thrown non-`Error` is wrapped with the value as `cause`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `lookAhead`    | How far ahead of the audio clock the transport schedules now, in seconds. Starts at the `lookAhead` option and grows after a late tick, up to `maxLookAhead`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `misses`       | How many late ticks (missed windows) this clock has seen: the main thread was busy for longer than the look-ahead covered. Each one is also reported to `onMiss`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `bpm`          | The tempo: this clock's `timeline.bpm`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `beat`         | The transport's current beat, read live from the audio clock (a plain getter, not tracked: read it per frame). It advances while playing, holds the paused beat, is reset to 0 by stop(), and is negative during a count-in started with `start(when, -4)`; a `start(when)` still ahead reads its start beat.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `timeline`     | The beat/time mapping this clock plays.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `clicks()`     | The clicks of a window: one per pulse of every bar in `window.beat`, at their audio time, with the bar's number, the pulse's place in it and `downbeat` on the first. Pass the window an `onTick` callback or a scheduler's `schedule` receives; each click is handed out once, so a metronome built on it never doubles a click. Bars follow `meter`, `meterChanges` and the tempo. `options.pulse` picks what counts as one pulse (see `ClickPulse`). A number makes this a step grid for any sound of your own: `{ pulse: 0.5 }` hands out every eighth note.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `attach()`     | Follow this clock with a scheduler: it receives every window after `onTick`, with this clock's timeline as its timing. Several schedulers share one transport and stay beat-aligned. Returns an idempotent detach function: it cancels this scheduler's owned events at now, calls `scheduler.reset("detach")`, and stops its windows while other registrations keep playing. A scheduler with an `attached(handle)` hook is called synchronously with its transport's `timeline`, `state` and `meter` (and `refresh()` after its own edits) and may return a cleanup that runs on detach. A scheduler with a `transport(change)` hook hears every start, stop, pause, resume, seek and tempo change. Attaching while playing refreshes the look-ahead so the scheduler's first hits are not missed. An error thrown by a scheduler is logged and does not stop the others.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `play()`       | Starts from stopped, resumes a pause, and preserves position and queued events when already playing. Call context.resume() from the user gesture.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `start()`      | Begins playback with the Web Audio shape: beat `offsetBeats` sounds at audio-context time `when`, exactly, following the tempo curve from there. Always a position jump (bumps `generation`). - `when` defaults to now. A `when` in the past is clamped to now (like `AudioScheduledSourceNode.start`). - A `when` in the future puts the transport in `"playing"` immediately; no window reaches past `offsetBeats`, so nothing is scheduled to sound before `when`, and `position` stays at its start value until `when`. - `offsetBeats` defaults to 0 and may be negative (a count-in before beat 0). The V1 tempo-automation caveat applies when the start lands on/after a scheduled tempo event; see the clock design spec's ST-6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pause()`      | Stops without resetting position. Unowned look-ahead audio keeps sounding; events registered with a tick window are cancelled. A no-op unless the transport is playing. Pausing a _stopped_ clock would otherwise mint a resumable paused state that no `start()` ever anchored: `stop()` resets `_previousWindowEndBeat` to 0 without bumping `generation`, so the following `resume()` produces a segment the miss check treats as continuous, and the first tick reports a spurious gap and skips past beat 0 — dropping the events there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `resume()`     | Continues from the frozen position — not a position jump, `generation` unchanged. A no-op unless the transport is paused, so a stray resume can't rewind a running clock or start a stopped one (see `Timeline._resume`). `pause()` cancelled the owned events of the look-ahead window, so the first window after a resume starts at the paused beat (not where the pre-pause window ended) and is queued at once, in one microtask like `refresh()`. The paused beat sounds one `tickInterval` from now, like a `start(when)` still ahead: every beat from the resume point on is queued before it is due, and `change.when` of the "resume" report is that time. A note that pause, stop or seek cut stays cut: a window plays the notes that start inside it, so resume does not retrigger the rest of a note that began before the resume point.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `stop()`       | Stops and resets position to beat 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `seek()`       | Jumps to `beat`. Bumps `generation`; the next window starts exactly at `beat` (beats may re-appear).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `refresh()`    | Revoke owned events starting at or after now, then refill from that same audio-clock boundary. The retraction and the boundary capture are synchronous. The refill is not: it runs as one microtask after the current synchronous work, so `onTick` is never re-entered from inside the caller (a callback, an effect or a launcher method that edits and refreshes). Further calls before that microtask are no-ops: nothing has been refilled yet, so there is nothing new to retract, and the first boundary stays the refill's start so no beat is skipped. Any transport call (`start`, `pause`, `stop`, `seek`, `dispose`) cancels the pending refill; a tick that runs first performs it. `from` (audio-context seconds, default now) moves the boundary: events starting before it stay, those at or after it are retracted, and the refill starts at the beat the transport reaches there. Use it for a change that takes effect at a known time ahead, such as a tempo edit scheduled with `setValueAtTime(bpm, from)`. Resolves after the coalesced refill, including any further refresh requested synchronously by its callbacks, or when a transport call cancels it. Stopped, paused or disposed: already resolved, no refill. Await it before starting an offline render; no manual tick or microtask fence is needed. Acts only while playing. A hit exactly at now belongs to the refill and is emitted once; an already-started hit (`when` before now) stays active. It does not touch manual pad hits or other unregistered sound. Any number of edits in one task rebuild the look-ahead once, so `batch()` is not needed for the re-queue. |
| `dispose()`    | Stops the tick loop for good (terminates the underlying worker/timer).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

<!-- /api -->

### createSongClock

<!-- api: clock createSongClock SongClockOptions SongFold SongFoldSegment -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/clock. Edit the JSDoc in packages/clock/src, not this block. -->

Makes the song-clock module type that follows `clock`: the song position as signals, scheduled on the audio clock against the clock's timeline, so edges land on exact samples and stay right across a seek, a loop (with `options.fold`), a pause and a tempo change. Every output is 0 while the transport is stopped or paused. Params: `division` is the length of the `phase` ramp (a quarter, half, one, two or four beats, or one, two or four bars of the song's signatures); `gate` is the width of the `beat` and `bar` pulses in beats. Outputs: `beat` and `bar` pulse on every beat and bar line; `phase` ramps 0 to 1 over `division`; `run` is high while playing; `x4`, `x2`, `x1`, `d2` and `d4` are 50 % square waves with one rising edge every quarter, half, one, two and four beats (a synth `Lfo` set to Sync follows any of them on its `clock` input). A module built on a context other than the clock's has no meaning: build it on the context the clock runs on (an offline render builds its own clock and its own type).

```typescript fragment: generated from the declarations
function createSongClock(clock: Pick<Clock, "attach">, options?: SongClockOptions): ModuleType;
```

What `createSongClock` takes.

```typescript fragment: generated from the declarations
interface SongClockOptions {
  fold?: () => SongFold | undefined;
  title?: string;
  high?: number;
}
```

| Member  | What it does                                                                                                                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fold`  | Maps the clock's transport beats onto song beats (see {@link SongFold}). Read on every window, so a loop edited while playing is followed after the clock's next `refresh()`. Without it the song position is the transport's beat. |
| `title` | Display name of the module type (default `"SongClock"`).                                                                                                                                                                            |
| `high`  | The sample value of a high gate and of the end of a phase ramp (default 1). A rack whose cables use another convention (skiff-rack: 2) sets it.                                                                                     |

Maps the clock's continuous transport beats onto song beats, as a looped arrangement does: the transport runs on past the loop end while the song position wraps back.

```typescript fragment: generated from the declarations
type SongFold = Readonly<{
  segments(from: number, to: number): readonly SongFoldSegment[];
}>;
```

| Member     | What it does                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `segments` | Splits the half-open transport window `[from, to)` at each wrap into segments that each play a straight run of song beats. |

One stretch of the transport and the song beats it plays: the shape `LoopFold.segments` of `@audiorective/daw` returns.

```typescript fragment: generated from the declarations
type SongFoldSegment = Readonly<{
  transportStart: number;
  transportEnd: number;
  beatStart: number;
  beatEnd: number;
}>;
```

| Member           | What it does                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `transportStart` | Inclusive start, in the clock's continuous transport beats.                                                  |
| `transportEnd`   | Exclusive end, in transport beats.                                                                           |
| `beatStart`      | The song beat the segment starts on.                                                                         |
| `beatEnd`        | The song beat the segment ends on (exclusive); `beatEnd - beatStart` equals `transportEnd - transportStart`. |

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/clock`

```text
values: BarMap, Clock, CycleBarRuler, CycleTimeRuler, IntervalTickSource, LinearBarRuler, LinearTimeRuler,
  ManualTickSource, RangeLoop, TempoParam, Timeline, WorkerTickSource, beatsPerBar, clickPoints, countInClicks,
  createSongClock, cycleGridPoints, foldBars, gridPoints, pulseBeats, renderTimeline
types: BarLines, BarReading, BeatTiming, CancellableEvent, Click, ClickOptions, ClickPulse, ClockOptions,
  CoreTickWindow, CountInOptions, CycleBarPoint, CycleBarRulerOptions, CycleBarWindow, CycleGridPoint, CycleSpan,
  CycleTimePoint, CycleTimeRulerOptions, GridPoint, LinearBarPoint, LinearBarRulerOptions, LinearBarWindow,
  LinearTimePoint, LoopRange, LoopSlice, MeterChange, MissedGap, RenderAction, RenderTimelineOptions, ResetReason,
  Ruler, Scheduler, SchedulerHandle, SchedulerWindow, SongClockOptions, SongFold, SongFoldSegment, TempoParamOptions,
  TickSource, TickWindow, TimeSignature, TimeSource, TimelineLike, TransportChange, TransportChangeType, TransportState
```

## Common errors

Invalid constructor option combinations throw `TypeError`; numeric scheduling and meter limits throw `RangeError`. Attaching to a disposed Clock or attaching the same scheduler twice throws `DOMException` with `name === "InvalidStateError"`.

| Message                                                                                                                                                                | Cause                                                                                                                                                    | Fix                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `Clock owned event time must be finite, non-negative seconds.`                                                                                                         | `window.own(event, when)` received an invalid audio time; the event is cancelled before the error is thrown.                                             | Pass the same absolute `AudioContext` time used to schedule that event.                                                      |
| `RangeLoop needs increasing finite source seconds and a non-negative audio start.` / `RangeLoop window needs finite audio seconds.`                                    | The time range or window contains an invalid bound.                                                                                                      | Use finite seconds and place the source end after its start.                                                                 |
| `TempoParam ramp end time must be finite, got …`                                                                                                                       | `linearRampToValueAtTime` or `exponentialRampToValueAtTime` received NaN or an infinite end time.                                                        | Pass the absolute `AudioContext` time at which the ramp reaches its value.                                                   |
| `Clock takes either timeline or context, not both.` / `Clock needs a timeline or a context.` / `Clock bpm only applies with context; set it on the timeline you pass.` | The options named both a Timeline and a context, neither, or a `bpm` next to a `timeline`.                                                               | Pass `{ context, bpm? }` for a Clock-made Timeline, or `{ timeline }` and set the tempo on that Timeline.                    |
| `Clock is disposed.` / `Clock already has this scheduler attached.`                                                                                                    | `attach` was called on a disposed clock, or with a scheduler that is already attached.                                                                   | Create a new Clock, or detach the scheduler first.                                                                           |
| `Clock scheduler failed.`                                                                                                                                              | `clock.error` holds it when a scheduler hook threw a value that is not an `Error`; the thrown value is its `cause`. Nothing was thrown to the caller.    | Throw `Error` objects from scheduler hooks, and fix the hook named by the console log.                                       |
| `Clock meter must be [numerator, denominator] positive integers, got [n, d].`                                                                                          | `ClockOptions.meter` held a non-integer or a value below 1.                                                                                              | Pass whole numbers, for example `[4, 4]` or `[6, 8]`.                                                                        |
| `Clock maxLookAhead must be at least lookAhead (n), got m.` / `Clock lateTolerance must be zero or more seconds, got n.`                                               | `maxLookAhead` was below `lookAhead`, or `lateTolerance` was negative.                                                                                   | Pass `maxLookAhead >= lookAhead` (equal keeps the window fixed) and `lateTolerance >= 0`.                                    |
| `Clock start time must be finite seconds, got …` / `Clock start offset must be finite beats, got …`                                                                    | `start(when, offsetBeats)` or `start({ atBeat })` received NaN or an infinite number.                                                                    | Pass a finite audio time and a finite beat.                                                                                  |
| `TempoParam start time must be finite, got …` / `TempoParam time constant must be finite and >= 0, got …`                                                              | `setTargetAtTime` or `setValueCurveAtTime` received a non-finite start, or a negative or non-finite time constant.                                       | Pass an absolute `AudioContext` time and a time constant of 0 or more.                                                       |
| `TempoParam value curve needs at least 2 values.` / `TempoParam value curve duration must be finite and > 0, got …`                                                    | `setValueCurveAtTime` got fewer than two values, or a zero, negative or non-finite duration.                                                             | Pass two or more bpm values and a duration above 0 seconds.                                                                  |
| `RangeLoop period is below audio time precision.`                                                                                                                      | Consecutive repeat boundaries collapse at the current audio time.                                                                                        | Use a longer source range.                                                                                                   |
| `bpm must be a finite number > 0, got …`                                                                                                                               | A tempo point or the `bpm` value is zero, negative or not finite.                                                                                        | Pass a finite bpm above 0.                                                                                                   |
| `renderTimeline: tickInterval must be positive, got …`                                                                                                                 | `options.tickInterval` is zero, negative or NaN.                                                                                                         | Omit it for the default, or pass seconds above 0 (and below the clock look-ahead).                                           |
| `<option> must be a finite number > 0, got …`                                                                                                                          | A ruler option (`seconds`, `bars`, `numerator`, `denominator`) is zero, negative or not finite.                                                          | Pass a finite length above 0; the ruler rejects it at construction because a zero-length cycle would hang the tick callback. |
| `<option> must be a finite number, got …`                                                                                                                              | A ruler `from` offset is NaN or infinite.                                                                                                                | Pass a finite offset, or omit `from`.                                                                                        |
| `Meter must be … ` / `Meter changes need …`                                                                                                                            | `clock.meterChanges` (or `new BarMap`) held a signature with a non-integer part or one below 1, a change at beat 0 or below, or two changes at one beat. | Use positive integers, changes above beat 0 in unique beats, and set the starting signature with `clock.meter`.              |
| `Bar lookup needs …` / `Bar quantization needs …` / `Bar length needs …`                                                                                               | A bar reading got a non-finite beat, `every` that is not a whole number of bars at least 1, or a bar count that is not a whole number of 0 or more.      | Pass a finite beat and whole bar counts.                                                                                     |
| `Click pulse must be …`                                                                                                                                                | `options.pulse` was not `"beat"`, `"compound"` or a finite length in beats above 0.                                                                      | Pass one of those.                                                                                                           |
| `Count-in needs …`                                                                                                                                                     | `countInClicks` got a non-finite `when`, a `bpm` of 0 or less, or `bars` that is not a whole number of 1 or more.                                        | Pass the audio time the song starts, its tempo, and whole bars.                                                              |

## Reference links

<span id="the-mental-model"></span>[the mental model](#_top).
<span id="one-time-unit-absolute-audiocontext-time"></span>[one time unit absolute audiocontext time](#positions-and-rulers).
<span id="quick-start--one-object"></span>[quick start — one object](#start-a-pattern-from-a-click).
<span id="quick-start--a-metronome"></span>[quick start — a metronome](./clock-advanced.md#quick-start--a-metronome).
<span id="clockoptions"></span>[clockoptions](./clock-advanced.md#clockoptions).
<span id="handing-a-grid-point-to-a-core-player"></span>[handing a grid point to a core player](./clock-advanced.md#handing-a-grid-point-to-a-core-player).
<span id="typing-the-window"></span>[typing the window](./clock-advanced.md#typing-the-window).
<span id="the-window-convention"></span>[the window convention](./clock-advanced.md#the-window-convention).
<span id="repeat-a-source-second-range"></span>[repeat a source second range](./clock-advanced.md#repeat-a-source-second-range).
<span id="timeline--the-beattime-mapping"></span>[timeline — the beattime mapping](./clock-advanced.md#timeline--the-beattime-mapping).
<span id="transport"></span>[transport](./clock-advanced.md#transport).
<span id="attach-several-schedulers"></span>[attach several schedulers](./clock-advanced.md#attach-several-schedulers).
<span id="start-at-an-audio-time"></span>[start at an audio time](./clock-advanced.md#start-at-an-audio-time).
<span id="start-with-a-count-in"></span>[start with a count in](./clock-advanced.md#start-with-a-count-in).
<span id="own-cancellable-events-when-transport-edits-must-cut-queued-sound"></span>[own cancellable events when transport edits must cut queued sound](./clock-advanced.md#own-cancellable-events-when-transport-edits-must-cut-queued-sound).
<span id="rulers--reading-the-beat-axis"></span>[rulers — reading the beat axis](./clock-advanced.md#rulers--reading-the-beat-axis).
<span id="linear-grids-count-cycle-grids-fold"></span>[linear grids count cycle grids fold](./clock-advanced.md#linear-grids-count-cycle-grids-fold).
<span id="miss-detection"></span>[miss detection](./clock-advanced.md#miss-detection).
<span id="live-pattern-editing"></span>[live pattern editing](./clock-advanced.md#live-pattern-editing).
<span id="tick-sources"></span>[tick sources](./clock-advanced.md#tick-sources).
<span id="rendering-offline--rendertimeline"></span>[rendering offline — rendertimeline](./clock-advanced.md#rendering-offline--rendertimeline).
<span id="scripted-user-actions-during-an-offline-render"></span>[scripted user actions during an offline render](./clock-advanced.md#scripted-user-actions-during-an-offline-render).
<span id="testing-scheduling-deterministically"></span>[testing scheduling deterministically](./clock-advanced.md#testing-scheduling-deterministically).
<span id="when-you-cant-inject--testing-a-type-that-owns-its-clock"></span>[when you cant inject — testing a type that owns its clock](./clock-advanced.md#when-you-cant-inject--testing-a-type-that-owns-its-clock).
<span id="non-goals"></span>[non goals](./clock-advanced.md#non-goals).
