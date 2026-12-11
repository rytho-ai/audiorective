// Pins the resume contract in docs/clock-advanced.md ("Transport"): pause cancels the owned look-ahead, so resume() queues the window again
// from the paused beat. Every beat due after the resume point is scheduled exactly once, with the same a margin of one tick.
import { describe, expect, test } from "vitest";
import { Clock } from "../src/Clock";
import type { Scheduler } from "../src/Clock";
import { ManualTickSource } from "../src/TickSource";
import { Timeline } from "../src/Timeline";

const LOOK_AHEAD = 0.1;
const TICK = 0.025;

type Hit = { beat: number; when: number; margin: number; live: boolean };

/** 120 bpm (a beat is 0.5 s); a scheduler that registers an owned hit on every 1/4 beat (0.125 s) inside each window, like a MidiClip would a note. */
function rig() {
  const ctx = { currentTime: 0 };
  const timeline = new Timeline({ audioContext: ctx, bpm: 120 });
  const ticks = new ManualTickSource();
  const clock = new Clock({ timeline, lookAhead: LOOK_AHEAD, tickInterval: TICK, tickSource: ticks });
  const hits: Hit[] = [];
  const resets: string[] = [];
  const scheduler: Scheduler = {
    schedule: (w, timing) => {
      for (let beat = Math.ceil(w.beat.start * 4 - 1e-9) / 4 + 0; beat < w.beat.end - 1e-9; beat += 0.25) {
        const when = timing.beatToTime(beat);
        const hit: Hit = { beat, when, margin: when - ctx.currentTime, live: true };
        hits.push(hit);
        w.own({ cancel: (time) => void (time === undefined || hit.when >= time ? (hit.live = false) : undefined), onEnded: () => {} }, when);
      }
    },
    reset: (reason) => void resets.push(reason),
  };
  clock.attach(scheduler);
  /** Moves the audio clock to `to`, ticking every 25 ms and letting each tick's microtasks (a resume's refill) finish. */
  const advance = async (to: number) => {
    while (ctx.currentTime < to - 1e-9) {
      ctx.currentTime = Math.min(to, Math.round((ctx.currentTime + TICK) * 1e6) / 1e6);
      ticks.tick();
      await Promise.resolve();
    }
  };
  const live = () => hits.filter((h) => h.live);
  return { ctx, timeline, ticks, clock, hits, live, resets, advance };
}

/** Beat positions of the live hits strictly after `beat`, as "never twice, never missing" needs: a sorted, gap-free quarter-beat ladder. */
const ladder = (hits: Hit[], from: number, to: number) => {
  const beats = hits.filter((h) => h.beat >= from - 1e-9 && h.beat < to - 1e-9).map((h) => h.beat);
  const want: number[] = [];
  for (let b = from; b < to - 1e-9; b += 0.25) want.push(b);
  return { beats, want };
};

describe("Clock.resume re-queues the look-ahead window", () => {
  test("every hit after the resume point is scheduled once, none dropped (the pause retracted the window)", async () => {
    const { clock, live, advance, ctx } = rig();
    clock.start();
    await advance(1.05); // the window reaches 1.15 s: the hit at 1.125 s is queued
    const pausedAt = ctx.currentTime;
    const pausedBeat = clock.beat;
    const queuedBefore = live().filter((h) => h.when > pausedAt).length;
    expect(queuedBefore, "the window held hits ahead of the pause").toBeGreaterThan(0);
    clock.pause();
    expect(
      live().filter((h) => h.when > pausedAt),
      "pause retracts them",
    ).toHaveLength(0);
    await advance(2);
    clock.resume();
    await advance(4);
    const { beats, want } = ladder(live(), Math.ceil(pausedBeat * 4 - 1e-9) / 4, clock.beat - 0.3);
    expect(beats).toEqual(want);
  });

  test("the first hits after a resume are queued one tick ahead, not at 0 ms", async () => {
    const { clock, hits, advance, ctx } = rig();
    clock.start();
    await advance(1.01);
    clock.pause();
    await advance(2);
    const before = hits.length;
    clock.resume();
    await advance(3);
    const after = hits.slice(before);
    expect(after.length).toBeGreaterThan(4);
    const margins = after.map((h) => h.margin);
    expect(Math.min(...margins)).toBeGreaterThanOrEqual(TICK - 1e-6);
    // the hit ladder is 125 ms apart: resumed time stays continuous, hits keep their spacing
    for (let i = 1; i < after.length; i++) expect(after[i]!.when - after[i - 1]!.when).toBeCloseTo(0.125, 6);
    expect(ctx.currentTime).toBe(3);
  });

  test("several pauses in a row (and a pause straight after a resume) lose nothing", async () => {
    const { clock, live, advance } = rig();
    clock.start();
    let t = 0.4;
    await advance(t);
    for (const gap of [0.3, 0.05, 0.6, 0.01, 0.2]) {
      clock.pause();
      t += gap;
      await advance(t);
      clock.resume();
      t += 0.35;
      await advance(t);
    }
    clock.pause();
    clock.resume();
    clock.pause();
    clock.resume();
    await advance(t + 1);
    const { beats, want } = ladder(live(), 0, clock.beat - 0.3);
    expect(beats).toEqual(want);
  });

  test("a pause right before a hit retracts it and the resume plays it at its beat", async () => {
    const { clock, hits, live, advance, ctx } = rig();
    clock.start();
    await advance(0.6); // hit at beat 1.25 is at 0.625 s, queued, 25 ms away
    const target = hits.find((h) => h.beat === 1.25)!;
    expect(target.live).toBe(true);
    expect(target.when).toBeGreaterThan(ctx.currentTime);
    clock.pause();
    expect(target.live).toBe(false);
    await advance(1);
    clock.resume();
    await advance(2);
    const again = live().filter((h) => h.beat === 1.25);
    expect(again).toHaveLength(1);
    expect(again[0]!.when).toBeGreaterThan(1 - 1e-9); // it sounds after the resume, not in the past
    expect(again[0]!.margin).toBeGreaterThanOrEqual(TICK - 1e-6);
  });

  test("a pause exactly on a hit's beat keeps that hit for the resume", async () => {
    const { clock, live, advance, ctx } = rig();
    clock.start();
    await advance(0.625); // beat 1.25
    clock.pause();
    await advance(1);
    clock.resume();
    await advance(2);
    expect(live().filter((h) => h.beat === 1.25)).toHaveLength(1);
    expect(ctx.currentTime).toBe(2);
  });

  test("resume keeps position and beat continuous, and holds them for the lead", async () => {
    const { clock, timeline, advance, ctx } = rig();
    clock.start();
    await advance(1);
    clock.pause();
    const beat = clock.beat;
    const position = timeline.position;
    await advance(5);
    expect(clock.beat).toBe(beat);
    clock.resume();
    expect(clock.beat).toBeCloseTo(beat, 9); // not a jump
    expect(timeline.position).toBeCloseTo(position, 9);
    await advance(5 + TICK + 0.5);
    expect(clock.beat).toBeCloseTo(beat + 1, 6); // half a second of playing after the lead
    expect(ctx.currentTime).toBeGreaterThan(5);
  });

  test("a resume reports one transport change and calls no reset", async () => {
    const { clock, resets, advance } = rig();
    const changes: string[] = [];
    clock.attach({ schedule: () => {}, transport: (c) => void changes.push(c.type) });
    clock.start();
    await advance(0.5);
    clock.pause();
    clock.resume();
    await advance(1);
    expect(changes).toEqual(["start", "pause", "resume"]);
    expect(resets).toEqual(["start", "pause"]);
  });

  test("seeking or pausing again before the resume's refill leaves no stale hits", async () => {
    const { clock, live, advance, ctx } = rig();
    clock.start();
    await advance(1);
    clock.pause();
    clock.resume();
    clock.pause(); // cancels the pending refill
    await advance(2);
    expect(live().filter((h) => h.when > 1.05)).toHaveLength(0);
    clock.resume();
    clock.seek(8);
    await advance(3);
    const after = live().filter((h) => h.when > 2);
    expect(Math.min(...after.map((h) => h.beat))).toBeGreaterThanOrEqual(8);
    expect(ctx.currentTime).toBe(3);
  });

  test("a refresh() right after resume (the old workaround) neither doubles nor delays a hit", async () => {
    const { clock, hits, live, advance, ctx } = rig();
    clock.start();
    await advance(1.05);
    clock.pause();
    await advance(2);
    const before = hits.length;
    clock.resume();
    await clock.refresh();
    await advance(3);
    const beats = live()
      .filter((h) => h.when >= 2)
      .map((h) => h.beat);
    expect(new Set(beats).size).toBe(beats.length);
    expect(Math.min(...hits.slice(before).map((h) => h.margin))).toBeGreaterThanOrEqual(TICK - 1e-6);
    expect(ctx.currentTime).toBe(3);
  });

  test("resume reports no scheduling miss for the time spent paused", async () => {
    const { clock, advance } = rig();
    clock.start();
    await advance(1);
    clock.pause();
    await advance(6);
    clock.resume();
    await advance(7);
    expect(clock.misses.value).toBe(0);
  });
});
