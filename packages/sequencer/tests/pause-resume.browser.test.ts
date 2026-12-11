// A StepSequencer on a Clock across pause and resume (docs/clock-advanced.md "Transport"): pause retracts the queued hits, resume queues every
// hit due after the resume point once, ahead of the audio clock.
import { expect, test } from "vitest";
import { Clock, ManualTickSource } from "@audiorective/clock";
import { StepSequencer } from "../src/StepSequencer";

const TICK = 0.025;

/** 120 BPM, 16n steps (0.125 s); each hit logs its time, the audio time it was reported at and whether it still stands. */
function rig() {
  const time = { currentTime: 0 };
  const source = new ManualTickSource();
  const clock = new Clock({ context: time, tickSource: source, bpm: 120, lookAhead: 0.1, tickInterval: TICK });
  const hits: Array<{ step: number; when: number; margin: number; live: boolean }> = [];
  const seq = new StepSequencer(
    { a: { pattern: "XXXXXXXXXXXXXXXX" } },
    {
      onHit: (hit) => {
        const rec = { step: hit.index + 16 * hit.loop, when: hit.when, margin: hit.when - time.currentTime, live: true };
        hits.push(rec);
        // a retraction before the hit's time withdraws it; one after it only ends a hit that already sounded
        return () => void (rec.live = time.currentTime >= rec.when);
      },
    },
  );
  clock.attach(seq);
  const advance = async (to: number) => {
    while (time.currentTime < to - 1e-9) {
      time.currentTime = Math.min(to, Math.round((time.currentTime + TICK) * 1e6) / 1e6);
      source.tick();
      await Promise.resolve();
    }
  };
  return { clock, seq, hits, time, advance, live: () => hits.filter((h) => h.live) };
}

test("hits retracted by a pause are queued again by the resume: every step once, none dropped, each ahead of the clock", async () => {
  const { clock, seq, hits, advance, live } = rig();
  clock.start();
  let resumedFrom: number | undefined;
  await advance(0.3);
  // pauses at 0.3, 0.9, 1.5, 1.75 and 2.5 s (each lands with hits queued ahead), resumed 0.2 s later
  for (const at of [0.3, 0.9, 1.5, 1.75, 2.5]) {
    await advance(at);
    clock.pause();
    await advance(at + 0.2);
    resumedFrom ??= hits.length;
    clock.resume();
  }
  await advance(4);
  const steps = live().map((h) => h.step);
  expect(steps.slice(0, 20)).toEqual(Array.from({ length: 20 }, (_, n) => n)); // a gap-free ladder, each step once
  expect(new Set(steps).size).toBe(steps.length);
  // every hit queued after a resume has at least a tick of margin; none is reported late
  for (const h of hits.slice(resumedFrom)) expect(h.margin, `step ${h.step}`).toBeGreaterThanOrEqual(TICK - 1e-6);
  seq.dispose();
  clock.dispose();
});
