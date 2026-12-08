---
title: Pad Bank
---

Sound hits with choke groups and a voice cap from `@audiorective/pads`.

## Pad Bank

`PadBank` plays named pads that each play their own `Sound` (a note name, a buffer or a sound factory) and owns reversible same-group choke policy and an optional voice cap. Use it when a sequencer can edit or cancel a hit after the Clock has scheduled it, or when a future closed-hat hit must choke an open-hat hit only if that closed hit still exists. Independent one-shot pads without choke can keep using core `Sampler`; both take the same `Sound` and the same `PlayOptions`.

```typescript
import { PadBank } from "@audiorective/pads";

const instruments = new PadBank(context, [
  { id: "open-hat", sound: openHat, group: "hat" },
  { id: "closed-hat", sound: closedHat, group: "hat" },
]);
instruments.connect(context.destination);
instruments.routePad("open-hat", hatFilter); // optional: this pad feeds `hatFilter` instead of the bank output; hatFilter is a node you own
const manual = instruments.trigger("open-hat"); // caller owns this voice
const queued = instruments.trigger("closed-hat", { when: context.currentTime + 0.2 });
queued?.stop(); // removes both the hit and its future choke; manual keeps sounding
// Later: manual?.stop(); instruments.dispose(); context.close();
```

```typescript fragment: signature listing, not runnable code
type PadSpec = Readonly<{ id: string; sound: Sound; group?: string; loop?: boolean; loopStart?: number; loopEnd?: number }>;
type PadSettings = Readonly<{ group?: string | null; loop?: boolean; loopStart?: number; loopEnd?: number }>;
type PadBankOptions = Readonly<{ release?: number; voices?: number; signal?: AbortSignal }>;
class PadBank {
  constructor(context: BaseAudioContext, pads: readonly PadSpec[], options?: PadBankOptions); // an OfflineAudioContext works
  trigger(id: string, options?: PlayOptions): Voice | null;
  assign(id: string, sound: Sound): void;
  configure(id: string, settings: PadSettings): void;
  stopAll(when?: number): void;
}
```

Pad IDs must be nonempty and unique. `group` names the choke group. `release` (default 0.005 s) is the start value of `params.release`, the fade of a cut or stopped voice; `params.release.value = seconds` changes it live and applies to voices released afterwards, `voices` is the [voice cap](#voice-cap), and aborting `signal` calls `dispose()`.

`trigger(id, { velocity, when, pitch, offset, duration, loop, loopStart, loopEnd })` returns a core `Voice` (`stop(when?)` and `playing`), or `null` for an unknown pad ID. Velocity clamps to 0..1 and is applied once; a past `when` plays now; `pitch` is semitones, which a buffer follows as playback rate and a factory reads from `hit.pitch`. A hit is held until its sound ends or the voice is stopped: a buffer plays to its end, a factory returns its own `duration` or sounds until `stop`. Non-finite values throw the `Sound hit needs ...` errors listed in [Core](./core.md#common-errors).

**Looping pads.** A pad with `loop: true` repeats its buffer until the voice is stopped, so it can play while a key is held. `loopStart` and `loopEnd` (seconds into the buffer, `loopEnd` default its end) pick the repeated region; what comes before `loopStart` plays once. A hit's own `loop`, `loopStart` and `loopEnd` options override the pad's, so one pad can be a one-shot from a button and a loop from a held key. `duration` is then how long the loop is held before its release, which is what a sequencer step gives a looping pad. A looping hit counts in `cells.activeVoices` and `cells.playing` from its start until it is released, and a choke, `voice.stop()`, `stopAll` or `assign` fades it over the bank's `release` like any other voice. A factory or note-name pad ignores `loop`.

```typescript
import { PadBank } from "@audiorective/pads";
import type { Voice } from "@audiorective/core";

// A pad that plays while it is held: the buffer loops under the finger; the first 0.5 s (an intro) plays once.
const drone = new PadBank(context, [{ id: "drone", sound: loop, loop: true, loopStart: 0.5 }], { release: 0.15 });
drone.connect(context.destination);
let held: Voice | null = null;
const press = () => void (held ??= drone.trigger("drone"));
const release = () => {
  held?.stop(); // fades out over 0.15 s, then the voice ends and cells.playing drops "drone"
  held = null;
};
```

**Choke.** A hit in a choke group cuts every sounding voice of the pads in the same `group`, its own pad included, with the bank's `release` fade, at its own native audio start time, even if it was scheduled first. Pads without a `group` layer freely, whatever their sound. A factory pad is choked the same way as a sample pad.

**Moving a pad between groups.** `configure(id, { group })` changes the pad's choke group for the hits triggered after the call; `group: null` (or `undefined`) takes it out of its group. A hit keeps the group its pad had when it was triggered, and a choke compares those: a sounding hit of a pad that has since left the group is still cut by a later hit of the group, and a hit triggered before the pad joined a group is not. `configure` also takes `loop`, `loopStart` and `loopEnd`, the same defaults as in `PadSpec`; a key left out keeps its value, and a key set to `undefined` clears it. It updates `cells.pads`, and an unknown pad ID throws `Unknown pad.` An app with mute groups the player edits at run time calls `configure` instead of keeping its own list of live voices.

**Stopping.** `voice.stop()` with no time or a past time releases the voice now. `voice.stop(when)` schedules the release for `when` and is retractable like choke. A later call replaces an earlier pending Stop, matching core `Voice`; a Stop after release has begun does nothing. A committed choke still cuts at its own deadline. Stopping a hit before it starts drops it and removes its choke.

Choke is carried by a per-event gain gate, so stopping an unstarted hit retracts its future choke. A choke that already reached its deadline stays committed and cannot resurrect an earlier sound. The cleanup timer retires silent nodes; it does not time the audible cutoff.

## Voice cap

`voices` (a positive integer, default unlimited) is the most hits that sound at once. A hit that would be the `voices + 1`-th takes the oldest sounding hit (the one that starts first; a hit scheduled ahead counts from its own start time) at **its own start time**, with the `release` fade, through the same gate as choke. So a hit queued ahead for a sequencer takes its voice when it begins, not when it is queued, and stopping it before it starts retracts the take. A hit already cut by a choke or a Stop is not taken again, and a hit taken before a later choke is cut once, at the take. The count assumes every earlier hit is still sounding at that time; a hit whose sound ends on its own before then is dropped from the count when it ends, which retracts a take that is no longer needed.

`params.voices` holds the cap and can change at run time, because a polyphony setting is something a player edits: lowering it fades the oldest sounding hits over `release` from now on, raising it takes nothing back. Set it to `Infinity` for no cap. `cells.stolen` counts the takes that have happened, a number that only grows; a retracted take never shows. With a cap, `cells.activeVoices` and `cells.playing` leave out a hit from the moment it starts to fade (cut, taken or stopped), so `activeVoices` is never above `voices`; without a cap a fading hit counts until its fade ends. An app does not keep its own list of live voices to cap a bank.

```typescript
import { effect } from "@audiorective/core";
import { PadBank } from "@audiorective/pads";

const kit = new PadBank(context, [{ id: "kick", sound: "C2" }], { voices: 32, release: 0.01 });
kit.params.voices.value = 8; // later, from a settings control
effect(() => console.log(kit.cells.activeVoices.value, kit.cells.stolen.value));
```

**Per-pad routing.** Each pad owns a gain node that feeds the bank `output`. `routePad(id, destination: AudioNode | null)` sends that pad to a node you own instead (a filter, a send), and `routePad(id, null)` sends it back to `output`. Choke acts before the routing, so two pads in one `group` can feed different effects and still cut each other. A routed pad bypasses `params.volume`, which scales only the bank `output`. The bank owns its pad nodes and edges; you own every destination. `dispose()` disconnects only the bank's own nodes and leaves a destination connected to the rest of your graph. An unknown pad ID throws `Unknown pad.`

`assign(id, sound)` replaces that pad's sound, releases its current and future hits, and retracts their future choke. `stopAll(when?)` releases every voice. `cells.activeVoices` is a read-only reactive count of voices sounding (a hit scheduled ahead joins at its start time), `cells.playing` is the read-only list of pad ids with a sounding voice, in pad order, and `cells.pads` is the read-only list of current pad specs, which changes on `assign` and `configure`, `cells.stolen` is the read-only count of voices taken by the cap; `params.volume` follows the normal schedulable `.value` / `$` contract. `PadBank` owns its nodes and voices, while the caller owns output routing and the `AudioContext`. For Clock-owned sequenced hits, wrap the voice as a `CancellableEvent` and pass it to `window.own(event, when)`, then call `clock.refresh()` after pattern edits (a `StepSequencer` attached with `clock.attach` re-queues itself, see [Step Sequencer](./sequencer.md#layer-4-hooks)); manual hits remain unregistered. See [Clock](./clock-advanced.md#own-cancellable-events-when-transport-edits-must-cut-queued-sound).

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/pads`

```text
values: PadBank
types: PadBankOptions, PadSettings, PadSpec
```

## Common errors

Empty or duplicate pad IDs, a `voices` that is not a positive integer and an empty `group` throw `TypeError`; an unknown ID passed to `assign`, `configure` or `routePad` throws `RangeError`. Commands after disposal throw `DOMException` with `name === "InvalidStateError"`.

| Message                                         | Cause                                                                    | Fix                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------- |
| `Pad Bank pad IDs must be nonempty and unique.` | Empty or repeated pad ID                                                 | Give each pad a stable unique ID.              |
| `Pad Bank voices must be a positive integer.`   | `voices` option of 0, 1.5, a negative or NaN                             | Pass a whole number from 1, or leave it out.   |
| `Pad Bank group must be a nonempty string.`     | `configure()` got `group: ""` or a non-string                            | Pass a group name, or `null` to leave a group. |
| `Unknown pad.`                                  | `assign()`, `configure()` or `routePad()` received an ID not in the bank | Use a declared pad ID.                         |
| `PadBank is disposed.`                          | Trigger, assign or routePad after cleanup                                | Create a new PadBank; `dispose()` is final.    |

A choke whose deadline has arrived keeps its existing fade and endpoint when later hits are added or the choking voice ends. Cancelling a hit before its deadline still retracts its pending choke; a committed fade never jumps back to full gain.
