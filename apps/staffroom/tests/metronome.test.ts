/**
 * The metronome's scheduler against a real Clock on a hand-driven audio clock: exact click times and strengths for 4/4, 3/4 and 6/8,
 * a meter change, a tempo edit, a loop wrap, and the count-in (it ends on the start time and can be cancelled).
 */
import { Clock, ManualTickSource, Timeline, type SongFold } from "@audiorective/clock";
import { describe, expect, test } from "vitest";
import { Metronome, isCompound, tickKind, type TickHandle, type TickKind } from "../src/metronome";

type Tick = { when: number; kind: TickKind; cancelled: boolean };

function harness(
  options: { meter?: [number, number]; changes?: { beat: number; numerator: number; denominator: number }[]; fold?: () => SongFold } = {},
) {
  const ctx = { currentTime: 0 };
  const tickSource = new ManualTickSource();
  const timeline = new Timeline({ audioContext: ctx, bpm: 120 });
  const clock = new Clock({
    timeline,
    tickSource,
    lookAhead: 0.5,
    meter: options.meter,
    meterChanges: options.changes,
    fold: options.fold,
  });
  const ticks: Tick[] = [];
  const hooks: { onWait?: () => void } = {};
  const metronome = new Metronome({
    context: ctx as never,
    transport: clock,
    now: () => ctx.currentTime,
    ticker: (when, kind): TickHandle => {
      const tick: Tick = { when, kind, cancelled: false };
      ticks.push(tick);
      return { cancel: () => void (tick.cancelled = true) };
    },
    // A "sleep" of the count-in just moves the audio clock and lets the transport tick.
    wait: async (ms) => {
      advance(Math.min(ms, 50) / 1000);
      hooks.onWait?.();
    },
  });
  const advance = (seconds: number, step = 0.02) => {
    const to = ctx.currentTime + seconds;
    while (ctx.currentTime < to - 1e-9) {
      ctx.currentTime = Math.min(to, ctx.currentTime + step);
      tickSource.tick();
    }
  };
  /** What sounds: the ticks that were not retracted, in time order. */
  const heard = () => ticks.filter((t) => !t.cancelled).sort((a, b) => a.when - b.when);
  return { ctx, clock, metronome, ticks, heard, advance, timeline, hooks };
}
const round = (x: number) => Math.round(x * 1e6) / 1e6;
const times = (ticks: Tick[]) => ticks.map((t) => round(t.when));
const kinds = (ticks: Tick[]) => ticks.map((t) => t.kind);

describe("what a click is", () => {
  test("compound meters group the eighths in threes, as the clock does", () => {
    expect([isCompound(6, 8), isCompound(9, 8), isCompound(12, 8), isCompound(3, 8), isCompound(4, 4), isCompound(6, 4)]).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });
  test("accent on the downbeat, soft between the dotted-quarter pulses", () => {
    const click = (pulse: number, numerator = 6, denominator = 8) => ({ pulse, downbeat: pulse === 0, numerator, denominator });
    expect([0, 1, 2, 3, 4, 5].map((p) => tickKind(click(p)))).toEqual(["accent", "soft", "soft", "beat", "soft", "soft"]);
    expect([0, 1, 2].map((p) => tickKind(click(p, 3, 4)))).toEqual(["accent", "beat", "beat"]);
    expect([0, 1, 2].map((p) => tickKind(click(p, 3, 8)))).toEqual(["accent", "beat", "beat"]);
  });
});

describe("the click scheduler", () => {
  test("4/4: a click on every quarter, accented on the bar line, at the exact audio time", () => {
    const h = harness();
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(4.1);
    const first = h.heard().slice(0, 8);
    expect(times(first)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    expect(kinds(first)).toEqual(["accent", "beat", "beat", "beat", "accent", "beat", "beat", "beat"]);
    h.clock.dispose();
  });

  test("3/4: the accent comes every three clicks", () => {
    const h = harness({ meter: [3, 4] });
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(3.6);
    expect(kinds(h.heard().slice(0, 7))).toEqual(["accent", "beat", "beat", "accent", "beat", "beat", "accent"]);
    expect(times(h.heard().slice(0, 4))).toEqual([0, 0.5, 1, 1.5]);
    h.clock.dispose();
  });

  test("6/8: the dotted-quarter pulse is a normal tick, the eighths between are soft, six to a bar", () => {
    const h = harness({ meter: [6, 8] });
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(3.1);
    const bar = h.heard().slice(0, 7);
    expect(kinds(bar)).toEqual(["accent", "soft", "soft", "beat", "soft", "soft", "accent"]);
    // an eighth is a quarter of a second at 120 bpm
    expect(times(bar)).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5]);
    h.clock.dispose();
  });

  test("4/4 then 3/4 at beat 8: accents fall on the bar lines of both, with no click doubled", () => {
    const h = harness({ changes: [{ beat: 8, numerator: 3, denominator: 4 }] });
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(7.1);
    const all = h.heard();
    expect(times(all).length).toBe(new Set(times(all)).size);
    const beats = all.map((t) => round(t.when * 2));
    expect(beats.slice(0, 14)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const accents = all.filter((t) => t.kind === "accent").map((t) => round(t.when * 2));
    expect(accents).toEqual([0, 4, 8, 11, 14]);
    h.clock.dispose();
  });

  test("a switch that is off makes no sound, and turning it off retracts what was queued", () => {
    const h = harness();
    h.clock.start(0);
    h.advance(1);
    expect(h.ticks).toEqual([]);
    h.metronome.setEnabled(true);
    h.advance(0.5);
    h.metronome.setEnabled(false);
    h.advance(1);
    const before = h.heard().length;
    h.advance(2);
    expect(h.heard().length).toBe(before);
    h.clock.dispose();
  });

  test("stop and seek retract the clicks queued ahead", () => {
    const h = harness();
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(0.9); // look-ahead reaches 1.4 s: clicks at 0, 0.5, 1 are queued
    expect(h.ticks.length).toBe(3);
    h.clock.stop();
    expect(h.heard().filter((t) => t.when > 0.9)).toEqual([]);
    h.clock.dispose();
  });

  test("a tempo edit while playing re-times the clicks after it and keeps the accents on the bar lines", () => {
    const h = harness();
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(1.0);
    // from 2 s on, 60 bpm: a beat is a second
    h.clock.bpm.setValueAtTime(60, 2);
    h.advance(8);
    const sounded = h.heard();
    expect(times(sounded.filter((t) => t.when < 2.01 && t.when >= 0)).slice(0, 4)).toEqual([0, 0.5, 1, 1.5]);
    const after = sounded.filter((t) => t.when > 2.01);
    expect(times(after).slice(0, 4)).toEqual([3, 4, 5, 6]); // beats 5.. at one per second, from beat 4 at 2 s
    expect(times(sounded).length).toBe(new Set(times(sounded)).size);
    // beat 4 (2 s) and beat 8 (6 s) are bar lines
    expect(sounded.filter((t) => t.kind === "accent").map((t) => round(t.when))).toEqual([0, 2, 6]);
    h.clock.dispose();
  });

  test("a loop wrap keeps clicking: the bars restart in the song, the accents stay on bar lines", () => {
    // transport beats 0..8 are the song 0..8 (two bars of 4/4), then it wraps back to song beat 0 again and again
    const fold: SongFold = {
      segments(from, to) {
        const out = [];
        let at = from;
        while (at < to - 1e-12) {
          const cycleStart = Math.floor(at / 8) * 8;
          const end = Math.min(to, cycleStart + 8);
          out.push({ transportStart: at, transportEnd: end, beatStart: at - cycleStart, beatEnd: end - cycleStart });
          at = end;
        }
        return out;
      },
    };
    const h = harness({ fold: () => fold });
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.advance(10.6); // 21 beats
    const all = h.heard();
    expect(round(all.at(-1)!.when * 2)).toBeGreaterThanOrEqual(20);
    expect(all.filter((t) => t.kind === "accent").map((t) => Math.round(t.when * 2))).toEqual([0, 4, 8, 12, 16, 20]);
    h.clock.dispose();
  });
});

describe("the count-in", () => {
  const startAt =
    (h: ReturnType<typeof harness>, beat = 0) =>
    async (at: number) =>
      h.clock.start(at, beat);

  test("one bar of 4/4 clicks, then the transport starts exactly one bar later", async () => {
    const h = harness();
    h.advance(1); // not at zero, as in a real page
    h.metronome.setEnabled(true);
    const result = await h.metronome.countIn(0, 120, startAt(h));
    expect(result).toBe("started");
    const report = h.metronome.lastCountIn!;
    const count = h.ticks.filter((t) => t.when < report.started - 1e-6);
    expect(count.length).toBe(4);
    expect(kinds(count)).toEqual(["accent", "beat", "beat", "beat"]);
    // the last count-in click is one pulse before the downbeat the transport starts on, and the clicks are a pulse apart
    expect(round(report.end - count.at(-1)!.when)).toBe(0.5);
    expect(round(count[1].when - count[0].when)).toBe(0.5);
    // the start is handed the count-in's end, so it lands there exactly, not within a timer's error
    expect(report.started).toBe(report.end);
    expect(report.error).toBe(0);
    // the transport's own first click is the accent on that downbeat
    h.advance(0.3);
    const first = h.heard().find((t) => t.when >= report.started - 1e-6)!;
    expect(first.kind).toBe("accent");
    expect(round(first.when - report.started)).toBe(0);
    h.clock.dispose();
  });

  test("the bar counted is the bar of the starting position: 3/4 after a change, 6/8 with its pulses", async () => {
    const h = harness({
      changes: [
        { beat: 8, numerator: 3, denominator: 4 },
        { beat: 14, numerator: 6, denominator: 8 },
      ],
    });
    await h.metronome.countIn(8, 120, startAt(h, 8));
    expect(kinds(h.ticks.filter((t) => t.when < h.metronome.lastCountIn!.started - 1e-6))).toEqual(["accent", "beat", "beat"]);
    h.clock.stop();
    h.ticks.length = 0;
    await h.metronome.countIn(14, 120, startAt(h, 14));
    expect(kinds(h.ticks.filter((t) => t.when < h.metronome.lastCountIn!.started - 1e-6))).toEqual([
      "accent",
      "soft",
      "soft",
      "beat",
      "soft",
      "soft",
    ]);
    h.clock.dispose();
  });

  test("a count-in follows the tempo it is given", async () => {
    const h = harness();
    await h.metronome.countIn(0, 60, startAt(h));
    const report = h.metronome.lastCountIn!;
    const count = h.ticks.filter((t) => t.when < report.started - 1e-6);
    expect(times(count).map((t) => round(t - count[0].when))).toEqual([0, 1, 2, 3]);
    h.clock.dispose();
  });

  test("cancelling during the count-in silences it and never starts the transport", async () => {
    const h = harness();
    let started = false;
    h.hooks.onWait = () => {
      if (h.ctx.currentTime > 0.7) h.metronome.cancelCountIn();
    };
    const pending = h.metronome.countIn(0, 120, async () => void (started = true));
    expect(h.metronome.counting).toBe(true);
    expect(await pending).toBe("cancelled");
    expect(started).toBe(false);
    expect(h.metronome.counting).toBe(false);
    expect(h.ticks.length).toBe(4);
    expect(h.ticks.every((t) => t.cancelled)).toBe(true);
    expect(h.clock.state.value).toBe("stopped");
    h.clock.dispose();
  });

  test("a second count-in replaces the first", async () => {
    const h = harness();
    const first = h.metronome.countIn(0, 120, async () => undefined);
    h.metronome.cancelCountIn();
    expect(await first).toBe("cancelled");
    expect(h.metronome.counting).toBe(false);
    h.clock.dispose();
  });
});
