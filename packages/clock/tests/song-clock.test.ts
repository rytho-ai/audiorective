import { describe, expect, test } from "vitest";
import { Clock } from "../src/Clock";
import { createSongClock, type SongFold } from "../src/song-clock";
import { Timeline } from "../src/Timeline";
import { renderTimeline } from "../src/renderTimeline";

const SR = 48000;
const NAMES = ["beat", "bar", "phase", "run", "x4", "x2", "x1", "d2", "d4"] as const;
type Name = (typeof NAMES)[number];

type Rendered = { channels: Record<Name, Float32Array>; clock: Clock; timeline: Timeline };

/** Renders the song clock of a fresh clock for `seconds`; `act` runs inside the render with the clock, `setup` before the transport starts. */
async function render(
  seconds: number,
  options: {
    bpm?: number;
    fold?: () => SongFold | undefined;
    params?: Record<string, string | number>;
    setup?: (clock: Clock, ctx: OfflineAudioContext) => void;
    actions?: (clock: Clock, ctx: OfflineAudioContext) => Array<{ at: number; run: () => unknown }>;
    start?: (clock: Clock) => void;
  } = {},
): Promise<Rendered> {
  let clock!: Clock;
  let timeline!: Timeline;
  let ctxRef!: OfflineAudioContext;
  const actionList: Array<{ at: number; run: () => unknown }> = [];
  const buffer = await renderTimeline(
    {
      seconds,
      channels: NAMES.length,
      sampleRate: SR,
      get actions() {
        return actionList;
      },
    },
    async (ctx, tickSource) => {
      ctxRef = ctx;
      timeline = new Timeline({ audioContext: ctx, bpm: options.bpm ?? 120 });
      clock = new Clock({ timeline, tickSource, lookAhead: 0.1 });
      options.setup?.(clock, ctx);
      const Type = createSongClock(clock, { fold: options.fold });
      const module = new Type(ctx, { id: "song", params: options.params as never });
      const merger = new ChannelMergerNode(ctx, { numberOfInputs: NAMES.length });
      NAMES.forEach((name, k) => module.jack(name)!.node.connect(merger, 0, k));
      merger.connect(ctx.destination);
      actionList.push(...(options.actions?.(clock, ctx) ?? []));
      if (options.start) options.start(clock);
      else clock.start();
    },
  );
  const channels = Object.fromEntries(NAMES.map((name, k) => [name, buffer.getChannelData(k)])) as Record<Name, Float32Array>;
  void ctxRef;
  return { channels, clock, timeline };
}

/** The sample indices where `x` steps from low to high (a sample that is high at index 0 counts). */
const rises = (x: Float32Array, level = 0.5): number[] => {
  const out: number[] = [];
  for (let i = 0; i < x.length; i++) if (x[i]! > level && (i === 0 || x[i - 1]! <= level)) out.push(i);
  return out;
};
const falls = (x: Float32Array, level = 0.5): number[] => {
  const out: number[] = [];
  for (let i = 1; i < x.length; i++) if (x[i]! <= level && x[i - 1]! > level) out.push(i);
  return out;
};
const frame = (seconds: number) => Math.round(seconds * SR);
const lowest = (x: ArrayLike<number>) => Array.from(x).reduce((m, v) => Math.min(m, v), Infinity);
const highest = (x: ArrayLike<number>) => Array.from(x).reduce((m, v) => Math.max(m, v), -Infinity);

describe("song clock: pulses on the transport's beats", () => {
  test("at 120 bpm every edge is on its exact sample", async () => {
    const { channels } = await render(4.05);
    // a beat is 0.5 s: 24000 frames
    expect(rises(channels.x1)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => k * 24000));
    expect(rises(channels.x2)).toEqual([...Array(17).keys()].map((k) => k * 12000));
    expect(rises(channels.x4)).toEqual([...Array(33).keys()].map((k) => k * 6000));
    expect(rises(channels.d2)).toEqual([0, 2, 4, 6, 8].map((k) => k * 24000));
    expect(rises(channels.d4)).toEqual([0, 4, 8].map((k) => k * 24000));
    // the squares are high for half their period
    expect(falls(channels.x1).slice(0, 3)).toEqual([12000, 36000, 60000]);
    // trigger pulses: the beat pulse is 0.25 beat wide, the bar pulse sits on the bar line
    expect(rises(channels.beat)).toEqual(rises(channels.x1));
    expect(falls(channels.beat)[0]).toBe(6000);
    expect(rises(channels.bar)).toEqual([0, 4 * 24000, 8 * 24000]);
    // the run gate is high from the first sample to the end
    expect(lowest(channels.run)).toBe(1);
  });

  test("the phase ramps 0 to 1 over the division, the beat by default and a bar when asked", async () => {
    const beat = await render(1.2);
    const phase = beat.channels.phase;
    expect(phase[0]).toBeCloseTo(0, 5);
    expect(phase[12000]).toBeCloseTo(0.5, 3);
    expect(phase[23999]).toBeGreaterThan(0.99);
    expect(phase[24000]).toBeCloseTo(0, 3);
    const bar = await render(2.2, { params: { division: "1 bar" } });
    expect(bar.channels.phase[24000]).toBeCloseTo(0.25, 3);
    expect(bar.channels.phase[48000]).toBeCloseTo(0.5, 3);
    expect(bar.channels.phase[95999]).toBeGreaterThan(0.99);
    expect(bar.channels.phase[96000 - 1] ?? 1).toBeGreaterThan(0.99);
  });

  test("a tempo change before the render follows the tempo curve", async () => {
    // 120 bpm for two seconds, then 180
    const { channels, timeline } = await render(5, { setup: (clock) => clock.bpm.setValueAtTime(180, 2) });
    const edges = rises(channels.x1);
    expect(edges.length).toBeGreaterThan(7);
    edges.forEach((frameAt, k) => expect(Math.abs(frameAt - Math.round(timeline.beatToTime(k) * SR))).toBeLessThanOrEqual(1));
    // the beat after 2 s is 1/3 s long
    expect(edges[5]! - edges[4]!).toBe(16000);
  });

  test("a tempo change while playing moves the edges already queued", async () => {
    const { channels, timeline } = await render(5, {
      actions: (clock, ctx) => [{ at: 1.2, run: () => clock.bpm.setValueAtTime(240, ctx.currentTime) }],
    });
    const edges = rises(channels.x2);
    // every edge, queued before the change or after it, is where the timeline now says its half-beat is
    edges.forEach((frameAt, k) => expect(Math.abs(frameAt - Math.round(timeline.beatToTime(k / 2) * SR))).toBeLessThanOrEqual(1));
    // and the tempo did change: a half beat is 125 ms by the end
    expect(edges[edges.length - 1]! - edges[edges.length - 2]!).toBe(6000);
    expect(edges.length).toBeGreaterThan(15);
  });

  test("a seek restarts the pulses on the new position", async () => {
    const { channels, timeline } = await render(4, { actions: (clock) => [{ at: 1.1, run: () => clock.seek(10.5) }] });
    const edges = rises(channels.x1);
    // before the seek: beats 0, 1, 2 at 0, 0.5, 1.0 s
    expect(edges.slice(0, 3)).toEqual([0, 24000, 48000]);
    // after it: beat 11 is the next whole beat, and the edges keep the timeline's spacing
    const later = edges.filter((f) => f > frame(1.1));
    expect(later.length).toBeGreaterThan(3);
    later.forEach((frameAt, k) => expect(Math.abs(frameAt - Math.round(timeline.beatToTime(11 + k) * SR))).toBeLessThanOrEqual(1));
    // the phase restarts mid-beat: half a beat after the seek it is 0.5 at the seek frame
    const seekFrame = Math.round(timeline.beatToTime(10.5) * SR);
    expect(channels.phase[seekFrame + 100]).toBeGreaterThan(0.49);
    expect(channels.phase[seekFrame + 100]).toBeLessThan(0.52);
    expect(lowest(channels.run.slice(frame(1.3)))).toBe(1);
  });

  test("a stop silences every output, and a restart begins on beat 0 again", async () => {
    const { channels } = await render(4, {
      actions: (clock) => [
        { at: 1.1, run: () => clock.stop() },
        { at: 2.0, run: () => clock.start() },
      ],
    });
    // from a few quanta after the stop until the restart, nothing moves
    for (const name of NAMES) {
      const quiet = channels[name].slice(frame(1.12), frame(1.99));
      expect(highest(quiet), name).toBe(0);
    }
    // after the restart, the first beat edge sits on the start time
    const edges = rises(channels.x1).filter((f) => f >= frame(1.9));
    expect(Math.abs(edges[0]! - frame(2.0))).toBeLessThanOrEqual(128);
    expect(edges[1]! - edges[0]!).toBe(24000);
  });

  test("a pause holds the outputs at 0 and resume goes on from the held beat", async () => {
    const { channels, timeline } = await render(4, {
      actions: (clock) => [
        { at: 1.1, run: () => clock.pause() },
        { at: 2.0, run: () => clock.resume() },
      ],
    });
    expect(highest(channels.x1.slice(frame(1.12), frame(1.99)))).toBe(0);
    // the resume sounds one tick interval (25 ms) after the call, and the gate rises there, mid-beat: that is not a beat edge
    const edges = rises(channels.x1).filter((f) => f > frame(2.025));
    expect(edges.length).toBeGreaterThan(2);
    const beat = (k: number) => Math.round(timeline.beatToTime(k) * SR);
    // the first whole beat after the held position (beat 2.2 at the pause) is beat 3
    expect(Math.abs(edges[0]! - beat(3))).toBeLessThanOrEqual(1);
    // a resume lands between samples, so a beat is 24000 frames to within one
    expect(Math.abs(edges[1]! - edges[0]! - 24000)).toBeLessThanOrEqual(1);
  });

  test("a fold keeps the song position through a loop: the transport runs on while the song wraps", async () => {
    // transport beats 0..6 play song beats 0..6, then the song loops beats 2..6 again and again
    const fold: SongFold = {
      segments(from, to) {
        const out: Array<{ transportStart: number; transportEnd: number; beatStart: number; beatEnd: number }> = [];
        let at = from;
        while (at < to - 1e-12) {
          if (at < 6) {
            const end = Math.min(to, 6);
            out.push({ transportStart: at, transportEnd: end, beatStart: at, beatEnd: end });
            at = end;
          } else {
            const cycleStart = 6 + Math.floor((at - 6) / 4) * 4;
            const end = Math.min(to, cycleStart + 4);
            out.push({ transportStart: at, transportEnd: end, beatStart: 2 + (at - cycleStart), beatEnd: 2 + (end - cycleStart) });
            at = end;
          }
        }
        return out;
      },
    };
    const { channels } = await render(8, { fold: () => fold, params: { division: "4 beats" } });
    // transport beat 6 (3.0 s) plays song beat 2: the phase of a 4-beat cycle is 0.5 there, and the beat grid is unbroken
    const wrap = frame(3.0);
    expect(channels.phase[wrap + 10]).toBeGreaterThan(0.49);
    expect(channels.phase[wrap + 10]).toBeLessThan(0.51);
    expect(channels.phase[wrap - 10]).toBeCloseTo(1.99 / 4, 2);
    const edges = rises(channels.x1);
    expect(edges.slice(0, 9).map((f) => f / 24000)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    // song beat 4 is a bar line, which the transport crosses at transport beat 8 (4.0 s); the loop wraps song beat 6 back to 2 at transport beat 10, so the next bar line is song beat 4
    // again, at transport beat 12
    expect(rises(channels.bar).map((f) => f / 24000)).toEqual([0, 4, 8, 12]);
  });

  test("a division changed while playing re-times the queued phase ramp", async () => {
    let module!: { params: Record<string, { value: unknown }> };
    const buffer = await renderTimeline(
      { seconds: 3, channels: 1, sampleRate: SR, actions: [{ at: 1.0, run: () => (module.params.division!.value = "1 bar") }] },
      (ctx, tickSource) => {
        const clock = new Clock({ timeline: new Timeline({ audioContext: ctx, bpm: 120 }), tickSource });
        const Type = createSongClock(clock);
        module = new Type(ctx, { id: "song" }) as never;
        (module as unknown as { jack(n: string): { node: AudioNode } }).jack("phase").node.connect(ctx.destination);
        clock.start();
      },
    );
    const phase = buffer.getChannelData(0);
    // one beat per cycle before the change (1.0 s is two beats in), one bar per cycle after it: beat 3 (1.5 s) is three quarters of a bar in, beat 5 (2.5 s) a quarter into the next
    expect(phase[frame(0.75)]).toBeCloseTo(0.5, 2);
    expect(phase[frame(1.5)]).toBeCloseTo(0.75, 2);
    expect(phase[frame(2.5)]).toBeCloseTo(0.25, 2);
  });

  test("two beat gates scaled by `high`", async () => {
    let clock!: Clock;
    const buffer = await renderTimeline({ seconds: 0.6, channels: 1, sampleRate: SR }, (ctx, tickSource) => {
      clock = new Clock({ timeline: new Timeline({ audioContext: ctx, bpm: 120 }), tickSource });
      const Type = createSongClock(clock, { high: 2 });
      const module = new Type(ctx, { id: "song" });
      module.jack("x1")!.node.connect(ctx.destination);
      clock.start();
    });
    expect(highest(buffer.getChannelData(0))).toBe(2);
  });
});
