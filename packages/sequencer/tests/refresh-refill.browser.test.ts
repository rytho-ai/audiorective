// Pins the refresh contract in docs/sequencer.md ("Hits are scheduled ahead and can be retracted"): after `clock.refresh()` every hit that is
// still ahead of now exists exactly once, including a swung or offset hit whose grid slot is already behind the new window.
import { expect, test } from "vitest";
import { Clock, ManualTickSource } from "@audiorective/clock";
import { StepSequencer } from "../src/StepSequencer";

type Rec = { index: number; loop: number; when: number; live: boolean };

/** Runs a sequencer on a hand-driven clock (120 BPM: a beat is 0.5 s) and refreshes at the given times; returns every hit the callback saw. */
async function run(options: { lane: object; refreshAt: number[]; until?: number }) {
  const time = { currentTime: 0 };
  const source = new ManualTickSource();
  const clock = new Clock({ context: time, tickSource: source, bpm: 120, lookAhead: 0.1 });
  const hits: Rec[] = [];
  const seq = new StepSequencer(
    { a: options.lane as never },
    {
      onHit: (hit) => {
        const rec = { index: hit.index, loop: hit.loop, when: hit.when, live: true };
        hits.push(rec);
        return () => void (rec.live = false);
      },
    },
  );
  clock.attach(seq);
  clock.start();
  const refreshAt = [...options.refreshAt];
  for (let t = 0; t <= (options.until ?? 2); t += 0.01) {
    time.currentTime = Math.round(t * 1000) / 1000;
    if (refreshAt.length && time.currentTime >= refreshAt[0]!) {
      refreshAt.shift();
      await clock.refresh();
    }
    source.tick();
  }
  seq.dispose();
  clock.dispose();
  return { hits, live: hits.filter((rec) => rec.live) };
}

/** Steps `0..count-1` of an all-hits 16n lane, each exactly once among the live hits. */
const countsOf = (live: Rec[], count: number) =>
  Array.from({ length: count }, (_, step) => live.filter((rec) => rec.index === step % 16 && rec.loop === Math.floor(step / 16)).length);

test("a refresh between a swung hit's slot and its sound refills the hit once", async () => {
  // slot 3 is at 0.375 s, its swung hit at 0.4375 s; the refresh at 0.40 s retracts it and the new window starts after the slot
  const { hits, live } = await run({ lane: { pattern: "XXXXXXXXXXXXXXXX", swing: 1 }, refreshAt: [0.4] });
  expect(hits.some((rec) => rec.index === 3 && !rec.live)).toBe(true); // it was retracted ...
  expect(countsOf(live, 12)).toEqual(Array(12).fill(1)); // ... and every step up to 12 sounds exactly once
});

test("a refresh before a negative offset's hit and a repeat's later hits keeps every hit once", async () => {
  const { live } = await run({ lane: { pattern: "XXXXXXXXXXXXXXXX", swing: 0.6 }, refreshAt: [0.19, 0.2, 0.41, 0.83, 1.04] });
  expect(countsOf(live, 14)).toEqual(Array(14).fill(1));
});

test("refreshes at every 10 ms inside the first second never lose or double a swung hit", async () => {
  const at = Array.from({ length: 100 }, (_, i) => 0.01 * (i + 1));
  const { live } = await run({ lane: { pattern: "XXXXXXXXXXXXXXXX", swing: 1 }, refreshAt: at, until: 1.5 });
  expect(countsOf(live, 8)).toEqual(Array(8).fill(1));
});

test("a cleanup tells a retraction from a cut of a sounding hit by comparing now with hit.when", async () => {
  const time = { currentTime: 0 };
  const source = new ManualTickSource();
  const clock = new Clock({ context: time, tickSource: source, bpm: 120, lookAhead: 0.1 });
  const seen: Array<{ when: number; now: number }> = [];
  const seq = new StepSequencer(
    { a: "X..............." },
    {
      onHit: (hit) => () => void seen.push({ when: hit.when, now: time.currentTime }),
    },
  );
  clock.attach(seq);
  clock.start();
  source.tick();
  time.currentTime = 0.05; // the hit at 0 s is queued and has started; step 0 lasts 0.125 s
  clock.pause(); // a transport change cuts it while it sounds
  expect(seen).toHaveLength(1);
  expect(seen[0]!.now >= seen[0]!.when).toBe(true); // started: not a retraction
  seq.dispose();
  clock.dispose();
});
