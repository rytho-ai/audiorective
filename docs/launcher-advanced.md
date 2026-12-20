---
title: "Clip Launcher: advanced"
---

Deep topics for `ClipLauncher` from `@audiorective/launcher`: launch modes, follow actions, legato and probability, a rewrite hook, tempo and warp, pattern clips, the host hook and transport edge cases. Start with [Clip Launcher](./launcher.md) (layers 1-4, the reference and the errors table).

## Launch modes

`mode` is how a clip reacts to the press that launches it: `"trigger"` (default), `"toggle"`, `"gate"` or `"repeat"`. The behavior of each, and what a scene launch or a follow does to a gate or repeat clip, is on `ClipMode`.

A grid cell does `pointerdown -> clip.launch()` and `pointerup -> clip.release()`.

## Follow actions, legato, chance

`follow` launches another clip after a delay, picked by weight. `legato` keeps the playing clip's loop phase, and `chance` makes a launch probabilistic.

```ts
const options: ClipOptions = {
  buffer: loop,
  loop: true,
  follow: {
    after: "2m",
    next: [
      { clip: "next", weight: 70 },
      { clip: 0, weight: 20 },
      { clip: "stay", weight: 10 },
    ],
  },
};
```

Each option is described on `ClipOptions` and `LaunchOptions`. Every draw (`chance`, `follow`, `transform`) is a pure function of `options.seed`, the clip and the launch count, so a seed makes a run repeatable.

## Rewriting launches: `transform`

`transform` rewrites or drops every launch and stop before it is queued; `launch.source` says why.

```ts
const launcher = new ClipLauncher(tracks, {
  context,
  transform: (launch, random) => (leadSolo.value && launch.track.name === "lead" && launch.clip ? { ...launch, quantize: "2m" } : launch),
});
```

Return the request, change `quantize` for another boundary or `beat` for an exact one, or return `null` to drop it (`skipped`). While the clock is stopped `beat` and `when` are null.

## Tempo, scenes and warp

A scene's `tempo` (a cell on `launcher.scenes[i].tempo`) becomes the clock tempo at the scene's boundary. Buffer clips follow it, and `clock.bpm` ramps, because `warp` defaults to `"repitch"`, which moves the pitch with the speed. Use `warp: "stretch"` to keep the pitch, or `warp: false` for a clip that keeps its own speed; its `bpm` then only describes its beat grid (see `ClipWarp`).

A waiting boundary is fixed in beats, so when the tempo changes its `when` moves with it and the `queued` cells show the new time. A boundary that came from a bar quantize (`"1m"`, `"2m"`) also follows a meter edit: when `clock.meterChanges` or `clock.meter` changes, each waiting launch resolves its bar line again from the moment it was requested, a new `queued` event reports the new `when`, and a line that is by then behind the playhead (its bar no longer exists or is in the past) becomes the next line after now. A launch already handed to the audio graph (inside the look-ahead) does not move; an exact beat (`launch({ at })`, a scene chain) never does. A `scene` boundary is one beat for every track. A buffer's material beats are its seconds x `bpm` / 60; a `sound` factory or scheduler clip's beats are transport beats. `clip.duration` is one pass in seconds at the current tempo.

## Pattern clips

A `scheduler` clip plays a `StepSequencer` (or any clock scheduler) as a clip: `{ scheduler: new StepSequencer({ kick: "X..." }, { context }), loop: true, length: "1m" }`. The launcher routes its sound into the track and switches it on the boundary beat, so do not also `clock.attach` it. The rules are on `ClipScheduler`.

## Sharing a transport

A launcher attached to a clock is one scheduler among others: a separate `StepSequencer` on the same clock keeps playing in sync. `launcher.dispose()` (also on `AbortSignal` abort) detaches only the launcher, silences its clips and removes its listeners; the clock keeps running.

## Host hook: `onSchedule`

`onSchedule` lets a host switch other audio at the same boundary as a launch or stop.

```ts
const launcher = new ClipLauncher(tracks, {
  context,
  onSchedule: ({ track, clip, when, endsAt }) => ({
    cancel: () => undoWhatIDid(), // withdrawn, replaced or the tempo changed before `when`; onSchedule runs again after a tempo change
    commit: () => {}, // `when` has arrived
    reset: () => {}, // the track was silenced after it began: stop, seek, dispose, or the clip was removed by setClip
  }),
});
```

`clip` is null for a stop and `endsAt` is the exact end of a one-shot. A tempo change while a change waits calls the old handle's `cancel()` and then `onSchedule` again with the new `when`.

## Transport edge cases

- **Pause** freezes the launcher: waiting launches and pending follows keep their beats, and `resume()` continues playing clips from the paused material position.
- **Stop, seek and detach** silence every clip, cancel the waiting launches and clear pending follows. `clock.start()` while playing silences clips but keeps waiting launches.
- A launch exactly on a boundary starts at once, not on the next one.
- `track.setClip(index, spec)` replaces a slot; a playing or waiting clip that is replaced is stopped or withdrawn at once.
