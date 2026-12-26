import { describe, expect, test } from "vitest";
import { BarMap, clickPoints, countInClicks, foldBars, pulseBeats } from "../src/bars";
import type { MeterChange } from "../src/bars";
import { Clock } from "../src/Clock";
import type { SongFold } from "../src/song-clock";
import { ManualTickSource } from "../src/TickSource";
import { Timeline } from "../src/Timeline";
import { LinearBarRuler } from "../src/rulers/LinearBarRuler";
import { CycleBarRuler } from "../src/rulers/CycleBarRuler";

// A song that goes 4/4 -> 3/4 -> 6/8. Bars from 0: 0-4, 4-8 (4/4), 8-11, 11-14, 14-17 (3/4), 17-20, 20-23 (6/8, three quarter beats each).
const SONG: readonly MeterChange[] = [
  { beat: 8, numerator: 3, denominator: 4 },
  { beat: 17, numerator: 6, denominator: 8 },
];
const half: { beatToTime(beat: number): number; timeToBeat(time: number): number } = {
  beatToTime: (beat) => beat / 2,
  timeToBeat: (time) => time * 2,
};

describe("BarMap: bars through signature changes", () => {
  const map = new BarMap([4, 4], SONG);

  test("reports the bar, its edges and its signature at every position", () => {
    expect(map.barAt(0)).toEqual({ bar: 0, barStart: 0, barEnd: 4, beatInBar: 0, numerator: 4, denominator: 4 });
    expect(map.barAt(5.5)).toEqual({ bar: 1, barStart: 4, barEnd: 8, beatInBar: 1.5, numerator: 4, denominator: 4 });
    expect(map.barAt(8)).toMatchObject({ bar: 2, barStart: 8, barEnd: 11, beatInBar: 0, numerator: 3, denominator: 4 });
    expect(map.barAt(13.25)).toMatchObject({ bar: 3, barStart: 11, barEnd: 14, beatInBar: 2.25 });
    expect(map.barAt(17)).toMatchObject({ bar: 5, barStart: 17, barEnd: 20, numerator: 6, denominator: 8 });
    expect(map.barAt(22.999)).toMatchObject({ bar: 6, barStart: 20, barEnd: 23 });
    expect(map.barAt(100).bar).toBe(5 + Math.floor((100 - 17) / 3));
  });

  test("a change inside a bar cuts that bar short and starts a new one", () => {
    const cut = new BarMap([4, 4], [{ beat: 6, numerator: 3, denominator: 4 }]);
    expect(cut.barAt(5)).toMatchObject({ bar: 1, barStart: 4, barEnd: 6, beatInBar: 1 });
    expect(cut.barAt(6)).toMatchObject({ bar: 2, barStart: 6, barEnd: 9, numerator: 3 });
  });

  test("the starting signature continues before beat 0, for a count-in", () => {
    expect(map.barAt(-1)).toMatchObject({ bar: -1, barStart: -4, barEnd: 0, beatInBar: 3 });
    expect(map.barAt(-4)).toMatchObject({ bar: -1, barStart: -4 });
  });

  test("the next bar line is the next one per the map", () => {
    expect(map.ceilToBar(0)).toBe(0);
    expect(map.ceilToBar(0.001)).toBe(4);
    expect(map.ceilToBar(7.5)).toBe(8);
    expect(map.ceilToBar(8.2)).toBe(11);
    expect(map.ceilToBar(14.0001)).toBe(17);
    expect(map.ceilToBar(17.5)).toBe(20);
  });

  test("a quantization of several bars lands on bars whose number is a multiple of it", () => {
    // bar numbers 0, 2, 4, 6 start at beats 0, 8, 14, 20
    expect(map.ceilToBar(0.5, 2)).toBe(8);
    expect(map.ceilToBar(8, 2)).toBe(8);
    expect(map.ceilToBar(9, 2)).toBe(14);
    expect(map.ceilToBar(14.5, 2)).toBe(20);
    expect(map.ceilToBar(9, 4)).toBe(14); // bar 4
    expect(() => map.ceilToBar(1, 0)).toThrow(RangeError);
    expect(() => map.ceilToBar(1, 1.5)).toThrow(RangeError);
  });

  test("a length of bars is measured where it starts", () => {
    expect(map.advanceBars(0, 1)).toBe(4);
    expect(map.advanceBars(4, 2)).toBe(11); // one 4/4 bar, one 3/4 bar
    expect(map.advanceBars(8, 2)).toBe(14); // two 3/4 bars
    expect(map.advanceBars(14, 2)).toBe(20); // 3/4 then 6/8
    expect(map.advanceBars(17, 3)).toBe(26);
    expect(map.advanceBars(2, 1)).toBe(6); // keeps its place in the bar
    expect(map.advanceBars(9, 1)).toBe(12);
    expect(map.advanceBars(9, 0)).toBe(9);
  });

  test("rejects invalid meters and changes", () => {
    expect(() => new BarMap([0, 4])).toThrow(RangeError);
    expect(() => new BarMap([4, 4], [{ beat: 0, numerator: 3, denominator: 4 }])).toThrow(RangeError);
    expect(
      () =>
        new BarMap(
          [4, 4],
          [
            { beat: 4, numerator: 3, denominator: 4 },
            { beat: 4, numerator: 5, denominator: 4 },
          ],
        ),
    ).toThrow(RangeError);
  });

  test("a single signature counts like the fixed arithmetic", () => {
    const plain = new BarMap([6, 8]);
    for (const beat of [0, 1.5, 2.9, 3, 17.25]) {
      expect(plain.barAt(beat).bar).toBe(Math.floor(beat / 3));
      expect(plain.barAt(beat).beatInBar).toBeCloseTo(beat - Math.floor(beat / 3) * 3, 12);
    }
  });
});

describe("clicks: beats and downbeats ahead of the playhead", () => {
  const map = new BarMap([4, 4], SONG);
  const summary = (beats: ReturnType<typeof clickPoints>) => [...beats].map((c) => `${c.bar}.${c.pulse}${c.downbeat ? "!" : ""}@${c.beat}`);

  test("the pulse follows the denominator: quarters in 4/4 and 3/4, eighths in 6/8", () => {
    const clicks = [...clickPoints(map, 0, 23, half)];
    expect(clicks.slice(0, 8).map((c) => [c.beat, c.downbeat])).toEqual([
      [0, true],
      [1, false],
      [2, false],
      [3, false],
      [4, true],
      [5, false],
      [6, false],
      [7, false],
    ]);
    // 3/4: downbeats at 8, 11, 14
    expect(clicks.filter((c) => c.downbeat).map((c) => c.beat)).toEqual([0, 4, 8, 11, 14, 17, 20]);
    // 6/8 on the eighth: six clicks per bar, half a quarter apart
    expect(clicks.filter((c) => c.bar === 5).map((c) => c.beat)).toEqual([17, 17.5, 18, 18.5, 19, 19.5]);
    expect(clicks.filter((c) => c.bar === 5).every((c) => c.pulses === 6 && c.numerator === 6 && c.denominator === 8)).toBe(true);
    // the audio time is the timeline's
    expect(clicks.every((c) => c.when === c.beat / 2)).toBe(true);
  });

  test("a compound meter can pulse on the dotted quarter, and a pulse length can be given", () => {
    expect(pulseBeats(6, 8)).toBe(0.5);
    expect(pulseBeats(6, 8, "compound")).toBe(1.5);
    expect(pulseBeats(12, 8, "compound")).toBe(1.5);
    expect(pulseBeats(3, 8, "compound")).toBe(0.5); // 3/8 is one group already: it stays on the eighth
    expect(pulseBeats(7, 8, "compound")).toBe(0.5);
    expect(pulseBeats(4, 4, "compound")).toBe(1);
    expect(pulseBeats(4, 4, 2)).toBe(2);
    expect(() => pulseBeats(4, 4, 0)).toThrow(RangeError);
    expect(summary(clickPoints(map, 17, 23, half, { pulse: "compound" }))).toEqual(["5.0!@17", "5.1@18.5", "6.0!@20", "6.1@21.5"]);
    // 3/4 and 4/4 are unchanged by "compound"
    expect(summary(clickPoints(map, 8, 11, half, { pulse: "compound" }))).toEqual(["2.0!@8", "2.1@9", "2.2@10"]);
  });

  test("a bar cut short has fewer pulses", () => {
    const cut = new BarMap([4, 4], [{ beat: 6, numerator: 3, denominator: 4 }]);
    expect(summary(clickPoints(cut, 4, 9, half))).toEqual(["1.0!@4", "1.1@5", "2.0!@6", "2.1@7", "2.2@8"]);
    expect([...clickPoints(cut, 4, 6, half)].every((c) => c.pulses === 2)).toBe(true);
  });

  test("a click belongs to exactly one window, however the windows are cut", () => {
    const whole = [...clickPoints(map, 0, 23, half)].map((c) => c.beat);
    const cuts = [0, 0.3, 3.999999, 4, 7.5, 8, 10.7, 11, 16.9999, 17, 19.25, 23];
    const pieced: number[] = [];
    for (let i = 1; i < cuts.length; i++) pieced.push(...[...clickPoints(map, cuts[i - 1]!, cuts[i]!, half)].map((c) => c.beat));
    expect(pieced).toEqual(whole);
  });

  test("times follow the tempo, and a tempo change moves the click after it", () => {
    const timeline = new Timeline({ audioContext: { currentTime: 0 }, bpm: 120 });
    timeline.bpm.setValueAtTime(60, 4); // beat 8 sounds at 4 s; slower after
    const clock = new Clock({ timeline, tickSource: new ManualTickSource(), meterChanges: SONG });
    clock.start(0);
    const clicks = [...clickPoints(clock.bars, 6, 12, timeline)];
    expect(clicks.map((c) => [c.beat, c.when])).toEqual([
      [6, 3],
      [7, 3.5],
      [8, 4],
      [9, 5],
      [10, 6],
      [11, 7],
    ]);
    expect(clicks.map((c) => c.downbeat)).toEqual([false, false, true, false, false, true]);
    clock.dispose();
  });
});

describe("count-in", () => {
  const map = new BarMap([4, 4], SONG);

  test("counts the bars before the start in the signature that starts, ending on `when`", () => {
    const clicks = countInClicks(map, 8, { when: 10, bpm: 120, bars: 2 });
    // 3/4 at the start: two bars of three, a beat is 0.5 s
    expect(clicks.map((c) => [c.bar, c.pulse, c.downbeat, c.when])).toEqual([
      [-2, 0, true, 7],
      [-2, 1, false, 7.5],
      [-2, 2, false, 8],
      [-1, 0, true, 8.5],
      [-1, 1, false, 9],
      [-1, 2, false, 9.5],
    ]);
    expect(clicks.map((c) => c.beat)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  test("a compound start counts in dotted quarters, and a bad tempo or bar count throws", () => {
    const clicks = countInClicks(map, 17, { when: 5, bpm: 60, pulse: "compound" });
    expect(clicks.map((c) => [c.downbeat, c.when])).toEqual([
      [true, 2],
      [false, 3.5],
    ]);
    expect(() => countInClicks(map, 0, { when: 1, bpm: 0 })).toThrow(RangeError);
    expect(() => countInClicks(map, 0, { when: 1, bpm: 120, bars: 0 })).toThrow(RangeError);
  });
});

/** Transport beats 0.. play song beats 0..12, then the song loops 4..12 again and again (a LoopFold of the Workspace). */
const loop: SongFold = {
  segments(from, to) {
    const out: Array<{ transportStart: number; transportEnd: number; beatStart: number; beatEnd: number }> = [];
    let at = from;
    while (at < to - 1e-12) {
      if (at < 12) {
        const end = Math.min(to, 12);
        out.push({ transportStart: at, transportEnd: end, beatStart: at, beatEnd: end });
        at = end;
      } else {
        const cycleStart = 12 + Math.floor((at - 12) / 8) * 8;
        const end = Math.min(to, cycleStart + 8);
        out.push({ transportStart: at, transportEnd: end, beatStart: 4 + (at - cycleStart), beatEnd: 4 + (end - cycleStart) });
        at = end;
      }
    }
    return out;
  },
};

describe("looping and seeking keep the bar count", () => {
  const map = new BarMap([4, 4], SONG);
  const folded = foldBars(map, () => loop);

  test("a transport beat after the wrap reports the bar of the song beat it plays", () => {
    // song beats 0..12: bars 0, 1 (4/4), 2 (3/4 from 8), 3 (from 11). The loop wraps 12 -> 4: transport 12..20 plays song beats 4..12, then again
    expect(folded.barAt(11.5)).toMatchObject({ bar: 3, beatInBar: 0.5, numerator: 3, barEnd: 12 });
    expect(folded.barAt(12)).toMatchObject({ bar: 1, beatInBar: 0, barStart: 12, barEnd: 16, numerator: 4 });
    expect(folded.barAt(17)).toMatchObject({ bar: 2, beatInBar: 1, barStart: 16, barEnd: 19, numerator: 3 });
    expect(folded.barAt(19.5)).toMatchObject({ bar: 3, beatInBar: 0.5, barStart: 19, barEnd: 20 }); // the bar the loop end cuts
    expect(folded.barAt(20.5)).toMatchObject({ bar: 1, beatInBar: 0.5, barStart: 20, barEnd: 24 });
  });

  test("a launch quantized across the wrap lands on the transport beat that plays a bar line", () => {
    expect(folded.ceilToBar(10.5)).toBe(11); // song bar 3 starts at beat 11
    expect(folded.ceilToBar(11.5)).toBe(12); // the wrap: the loop starts on song beat 4, a bar line
    expect(folded.ceilToBar(12.5)).toBe(16); // song beat 8
    expect(folded.ceilToBar(20.5)).toBe(24); // the second pass: song beat 8
    expect(folded.ceilToBar(11.5, 2)).toBe(16); // song bar 1 (beat 4) is odd: the next even bar is song beat 8
  });

  test("a loop that never plays the line it is asked for is given up after one pass", () => {
    let asked = 0;
    // song beats 4..8 again and again: bar 1 of 4/4, which holds no line of every eighth bar
    const short: SongFold = {
      segments(from, to) {
        const out = [];
        for (let at = from; at < to; at += 4) out.push({ transportStart: at, transportEnd: at + 4, beatStart: 4, beatEnd: 8 });
        asked += out.length;
        return out;
      },
    };
    const line = foldBars(new BarMap([4, 4]), () => short).ceilToBar(4, 8);
    expect(line).toBe(32); // the line the song has without the loop
    expect(asked).toBeLessThan(1000);
  });

  test("without a fold it is the plain map", () => {
    const none = foldBars(map, () => undefined);
    expect(none.barAt(9)).toEqual(map.barAt(9));
    expect(none.ceilToBar(9)).toBe(11);
    expect(none.advanceBars(9, 1)).toBe(12);
  });
});

describe("Clock: the bars of a transport", () => {
  function harness(options: { meterChanges?: readonly MeterChange[]; fold?: () => SongFold | undefined } = {}) {
    const ctx = { currentTime: 0 };
    const tickSource = new ManualTickSource();
    const timeline = new Timeline({ audioContext: ctx, bpm: 120 });
    const clicks: Array<{ bar: number; pulse: number; beat: number; when: number; downbeat: boolean }> = [];
    const clock: Clock = new Clock({
      timeline,
      tickSource,
      lookAhead: 0.5,
      meterChanges: options.meterChanges,
      fold: options.fold,
      onTick: (window) => {
        for (const click of clock.clicks(window)) clicks.push(click);
      },
    });
    return { ctx, clock, tickSource, clicks, timeline };
  }
  const advance = (h: ReturnType<typeof harness>, to: number, step = 0.25) => {
    while (h.ctx.currentTime < to) {
      h.ctx.currentTime = Math.min(to, h.ctx.currentTime + step);
      h.tickSource.tick();
    }
  };

  test("a metronome built on clock.clicks accents every downbeat of 4/4 -> 3/4 -> 6/8 exactly once", () => {
    const h = harness({ meterChanges: SONG });
    h.clock.start(0);
    advance(h, 11.5 - 0.5); // 120 bpm: beat 22 sounds at 11 s; the look-ahead reaches 11.5 s = beat 23
    const beats = h.clicks.map((c) => c.beat);
    expect(beats).toEqual([...clickPoints(h.clock.bars, 0, beats[beats.length - 1]! + 0.25, h.timeline)].map((c) => c.beat));
    expect(new Set(beats).size).toBe(beats.length);
    expect(h.clicks.filter((c) => c.downbeat).map((c) => [c.bar, c.beat, c.when])).toEqual([
      [0, 0, 0],
      [1, 4, 2],
      [2, 8, 4],
      [3, 11, 5.5],
      [4, 14, 7],
      [5, 17, 8.5],
      [6, 20, 10],
    ]);
    h.clock.dispose();
  });

  test("a meter edit while playing changes the clicks that follow, without a restart", () => {
    const h = harness();
    h.clock.start(0);
    advance(h, 1.0); // look-ahead reaches 1.5 s = beat 3: clicks 0..2 handed out under 4/4
    expect(h.clicks.map((c) => c.beat)).toEqual([0, 1, 2]);
    h.clock.meterChanges.value = [{ beat: 4, numerator: 3, denominator: 4 }];
    advance(h, 5.2);
    expect(h.clicks.filter((c) => c.downbeat).map((c) => c.beat)).toEqual([0, 4, 7, 10]);
    expect(h.clock.state.value).toBe("playing");
    expect(h.clock.bars.barAt(8)).toMatchObject({ bar: 2, numerator: 3 });
    h.clock.dispose();
  });

  test("a seek across a change keeps the bar numbers right", () => {
    const h = harness({ meterChanges: SONG });
    h.clock.start(0);
    advance(h, 0.5);
    h.clicks.length = 0;
    h.clock.seek(9);
    advance(h, 2);
    expect(h.clicks.slice(0, 4).map((c) => [c.bar, c.pulse, c.beat, c.downbeat])).toEqual([
      [2, 1, 9, false],
      [2, 2, 10, false],
      [3, 0, 11, true],
      [3, 1, 12, false],
    ]);
    h.clock.dispose();
  });

  test("with a fold, the bars after a wrap follow the song beat the transport plays", () => {
    const h = harness({ meterChanges: SONG, fold: () => loop });
    h.clock.start(0, 11);
    expect(h.clock.bars.barAt(11.5)).toMatchObject({ bar: 3 });
    expect(h.clock.bars.barAt(13)).toMatchObject({ bar: 1, numerator: 4 });
    expect(h.clock.bars.ceilToBar(11.2)).toBe(12);
    h.clock.dispose();
  });

  test("a window that starts a rounding error before a loop wrap hands the wrap's downbeat out once", () => {
    // Two 4/4 bars (eight beats) repeat: transport beats 8, 16, 24 are wraps. At 120 bpm with a tick every 0.1 s some windows start a hair short of a wrap
    // (15.999999999999979 is measured below); the clock used to read that beat as a third bar and then the wrap's own downbeat.
    const cycle: SongFold = {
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
    for (const step of [0.1, 0.05, 0.02, 0.025]) {
      const h = harness({ fold: () => cycle });
      h.clock.start(0);
      advance(h, 13, step);
      const beats = h.clicks.map((c) => c.beat);
      expect(
        beats.every((b, i) => i === 0 || b - beats[i - 1] > 0.5),
        `step ${step}`,
      ).toBe(true);
      const downbeats = h.clicks.filter((c) => c.downbeat);
      expect(
        downbeats.map((c) => Math.round(c.beat)),
        `step ${step}`,
      ).toEqual([0, 4, 8, 12, 16, 20, 24].filter((b) => b < beats[beats.length - 1] + 1));
      // bars alternate 0, 1 through the loop; a bar number past the loop is the misread
      expect(new Set(h.clicks.map((c) => c.bar)), `step ${step}`).toEqual(new Set([0, 1]));
      h.clock.dispose();
    }
  });

  test("a clock with one signature is the fixed arithmetic", () => {
    const h = harness();
    h.clock.start(0);
    expect(h.clock.meter.value).toEqual([4, 4]);
    expect(h.clock.meterChanges.value).toEqual([]);
    expect(h.clock.bars.barAt(9.5)).toEqual({ bar: 2, barStart: 8, barEnd: 12, beatInBar: 1.5, numerator: 4, denominator: 4 });
    h.clock.meter.value = [3, 4];
    expect(h.clock.bars.ceilToBar(4)).toBe(6);
    h.clock.dispose();
  });

  test("handles of an attached scheduler read the same bars and are told of an edit", () => {
    const h = harness();
    let seen: { bars: Clock["bars"]; changes: number } | undefined;
    h.clock.attach({
      schedule() {},
      attached(handle) {
        seen = { bars: handle.bars, changes: 0 };
        return handle.meterMap.subscribe(() => seen!.changes++);
      },
    });
    h.clock.meterChanges.value = [{ beat: 4, numerator: 3, denominator: 4 }];
    expect(seen!.changes).toBe(1);
    expect(seen!.bars.ceilToBar(4.5)).toBe(7);
    h.clock.dispose();
  });
});

describe("rulers over signature changes", () => {
  const timeline = { ...half, position: 0 };
  const window = (start: number, end: number) => ({ beat: { start, end } });

  test("LinearBarRuler with changes reports bar, beat in bar and signature", () => {
    const ruler = new LinearBarRuler({ numerator: 4, denominator: 4, changes: SONG });
    expect(ruler.at(9.5)).toEqual({ bar: 2, beatInBar: 1.5, numerator: 3, denominator: 4 });
    expect(ruler.at(18)).toEqual({ bar: 5, beatInBar: 1, numerator: 6, denominator: 8 });
  });

  test("its grid aligns to each bar line, and index is bar * division + step", () => {
    const ruler = new LinearBarRuler({ numerator: 4, denominator: 4, changes: SONG });
    const grid = [...ruler.read(window(6, 12), timeline).grid(2)];
    expect(grid.map((p) => [p.beat, p.index])).toEqual([
      [6, 3],
      [8, 4],
      [9.5, 5],
      [11, 6],
    ]);
    expect(ruler.read(window(8, 11), timeline).clicks().next().value).toMatchObject({ beat: 8, downbeat: true, bar: 2 });
  });

  test("without changes it is exactly as before, and its clicks use its meter", () => {
    const ruler = new LinearBarRuler({ numerator: 6, denominator: 8 });
    expect(ruler.at(7)).toEqual({ bar: 2, beatInBar: 1, numerator: 6, denominator: 8 });
    expect([...ruler.read(window(0, 3), timeline).grid(3)].map((p) => p.beat)).toEqual([0, 1, 2]);
    expect([...ruler.read(window(0, 3), timeline).clicks({ pulse: "compound" })].map((c) => c.beat)).toEqual([0, 1.5]);
  });

  test("a ruler on clock.bars follows the clock's meter edits", () => {
    const clock = new Clock({ context: { currentTime: 0 }, tickSource: new ManualTickSource() });
    const ruler = new LinearBarRuler({ bars: clock.bars });
    expect(ruler.at(9).bar).toBe(2);
    clock.meterChanges.value = [{ beat: 4, numerator: 3, denominator: 4 }];
    expect(ruler.at(9)).toEqual({ bar: 2, beatInBar: 2, numerator: 3, denominator: 4 });
    clock.dispose();
  });

  test("CycleBarRuler measures its cycle in the bars of the lines it is given", () => {
    const map = new BarMap([4, 4], SONG);
    const ruler = new CycleBarRuler({ numerator: 4, denominator: 4, bars: 3, from: 4, lines: map });
    // three bars from beat 4: 4/4, 3/4, 3/4 = 4 + 3 + 3 = 10 beats
    expect(ruler.at(4 + 10 + 4.5)).toMatchObject({ cycle: 1, barInCycle: 1, beatInBar: 1.5 }); // cycle 1 starts at 14: bar 4 (3/4) then bar 5 (6/8) from 17
    expect(ruler.at(12)).toMatchObject({ cycle: 0, barInCycle: 2, beatInBar: 1 });
    const spans = ruler.read(window(12, 16), timeline).spans;
    expect(spans.map((s) => [s.fromCycle, s.toCycle])).toEqual([
      [8, 10],
      [0, 2],
    ]);
  });
});
