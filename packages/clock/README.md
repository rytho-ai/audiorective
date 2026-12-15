# @audiorective/clock

One musical transport with look-ahead scheduling: tempo, bars and beats, loops and rulers. Reach for it when sequencers, players, recorders or automation must start and stay together on the same beat.

## Install

```sh
npm install @audiorective/clock @audiorective/core
```

## Example

```ts
import { Clock } from "@audiorective/clock";
import { StepSequencer } from "@audiorective/sequencer";

const context = new AudioContext();
const seq = new StepSequencer({ click: { pattern: "X...x...x...x...", sound: "C5" } }, { context });
const clock = new Clock({ context, bpm: 120 });
const detach = clock.attach(seq);

button.addEventListener("click", async () => {
  await context.resume(); // from a user gesture
  clock.start();
});
```

## What's inside

- `Clock`: transport (`start`, `play`, `pause`, `stop`, `seek`) that schedulers attach to.
- `Timeline` and `TempoParam`: the beat-to-time mapping and a tempo curve.
- Rulers (`LinearBarRuler`, `CycleBarRuler`, `LinearTimeRuler`) and `RangeLoop` for bar grids and loop ranges.
- Tick sources (`IntervalTickSource`, `WorkerTickSource`, `ManualTickSource`) and `createSongClock` for tempo and meter maps.

## Docs

- [Clock guide](https://audiorective-showroom.vercel.app/docs/clock/)
- [Clock: advanced](https://audiorective-showroom.vercel.app/docs/clock-advanced/)

Part of [audiorective](https://github.com/audiorective/audiorective).
