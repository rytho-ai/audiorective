# @audiorective/sequencer

A headless step sequencer: pattern strings per lane, played on a `Clock`. Use it for drum machines and step grids, where you bring your own UI and sounds (a few simple ones are built in).

## Install

Not on npm yet (`npm view @audiorective/sequencer` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/sequencer... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/sequencer @audiorective/clock @audiorective/core
```

## Example

```ts
import { Clock } from "@audiorective/clock";
import { StepSequencer } from "@audiorective/sequencer";

const seq = new StepSequencer({ kick: "X...X...X...X...", hat: "x.x.x.x.x.x.x.x." }, { context });
const clock = new Clock({ context, bpm: 120 });
const detach = clock.attach(seq);
clock.start(context.currentTime + 0.5); // clock.bpm.value = 140 changes tempo
```

## What's inside

- `StepSequencer`: lanes written as pattern strings (`X`, `x`, `1`-`9` for velocity, `.` for a rest), attached to a `Clock`.
- `Lane`: live `pattern`, `rate`, `swing`, `direction`, `muted`, `solo`, `sound` and `length`, plus per-lane params.
- Per-lane options: a custom `sound`, triplet or polymeter rates and swing.
- `HitEvent`: what each lane reports when it fires.

## Docs

- [Sequencer guide](https://audiorective-showroom.vercel.app/docs/sequencer/)
- [Sequencer: advanced](https://audiorective-showroom.vercel.app/docs/sequencer-advanced/)

Part of [audiorective](https://github.com/audiorective/audiorective).
