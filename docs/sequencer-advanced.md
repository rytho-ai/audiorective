---
title: "Step Sequencer: advanced"
---

Deep topics for the lane-record `StepSequencer` from `@audiorective/sequencer`: custom `transform`, per-step field semantics, sharing a transport, the step grid. Start with [Step Sequencer](./sequencer.md) (layers 1-4, the reference and the errors table).

## Custom transform

`transform(hit, random)` is the last hook before a hit is scheduled. It returns the hit, changed or not, or `null` to drop it. Each hit carries `beat` and `durationBeats` (the musical grid) and `when` and `duration` (audio-context seconds). The rules for each field and for validation are on the `transform` option in the [reference](./sequencer.md#stepsequencer).

```ts
const seq = new StepSequencer(lanes, {
  context,
  seed: 7,
  transform: (hit, random) => {
    if (hit.lane === "hat" && hit.loop % 4 === 3 && random("fill") < 0.5) return null; // thin the hats every 4th loop
    return { ...hit, when: hit.when + (random("jitter") - 0.5) * 0.01, velocity: Math.min(1, hit.velocity * (0.9 + 0.2 * random("vel"))) };
  },
});
```

- **Beats or seconds.** Move `beat` for a musical shift that stays on the grid under tempo automation (`beat: hit.beat + 0.125` is always a 32nd late). Move `when` for a millisecond nudge.
- **Keep it pure.** The same hit passes through `transform` again after every re-queue, so keep no state across calls.
- **Use fields for fixed timing.** A constant push, swing or ratchet belongs in `offset`, lane `swing` and `repeat`. Use `transform` for rules, randomness and conditions.
- **State it reads.** Call `clock.refresh()` (`workspace.transport.refresh()` for a Workspace) after changing a value the transform closes over.

## Per-step fields

Units and ranges are in the `Step` reference. The semantics of each field are in its JSDoc:

- `offset`, `length`, `repeat`, `pitch` and `chance` each describe how that field changes the hit.
- Prefer `offset` or lane `swing` over a `transform` for a fixed per-step push.
- Pass a different `seed` per instance or run for a different `chance` pattern. The `random` option replaces the stable draw with a sequential one, so a re-queue draws fresh numbers; use it only to script exact draws in tests.
- Swing counts from the start of each loop, so odd steps are late.

## Sharing a transport

Several sequencers can share one clock, and one sequencer can follow a project transport.

```ts
const clock = new Clock({ context, bpm: 120 });
const detachDrums = clock.attach(drums);
const detachBass = clock.attach(bass); // two sequencers on one clock stay beat-aligned
workspace.transport.attach(seq); // follows the project transport: play, pause, seek, tempo
```

- `attach` returns a detach function. Detaching retracts that sequencer's pending hits and clears its playheads; the transport and other schedulers continue.
- Stop, pause and seek on the clock reset every attached scheduler. One sequencer attached to two clocks queues on both.
- Dispose the sequencer, not a clock others share.
- `schedule(window, timing)` and `reset()` are the transport's calls, not the application's. See [Clock](./clock-advanced.md#attach-several-schedulers).

## Step grid

`mountStepGrid(root, { sequencer: seq })` edits a `StepSequencer` directly: click toggles, drag edits the active per-step field, header controls change length, rate, direction and swing, and each lane shows its `playhead` and `progress`. `laneLabel(name)` names a lane for display. Disposing the grid leaves the sequencer running. Options, keyboard and styling are in [Widgets](./widgets-advanced.md#step-grid-reference).

## Standalone drum machine

The runnable drum machine (`StepSequencer` + `PadBank` choke group + `Clock` + step grid) is on [Step Sequencer](./sequencer.md#standalone-drum-machine).
