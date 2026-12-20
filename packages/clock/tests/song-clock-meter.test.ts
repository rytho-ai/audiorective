import { describe, expect, test } from "vitest";
import { Clock } from "../src/Clock";
import type { MeterChange } from "../src/bars";
import { createSongClock } from "../src/song-clock";
import { Timeline } from "../src/Timeline";
import { renderTimeline } from "../src/renderTimeline";

const SR = 48000;
const BEAT = 24000; // 120 bpm
const NAMES = ["bar", "phase"] as const;

async function render(
  seconds: number,
  options: {
    meterChanges?: readonly MeterChange[];
    params?: Record<string, string | number>;
    at?: Array<{ at: number; run: (clock: Clock) => void }>;
  } = {},
) {
  const actions: Array<{ at: number; run: () => unknown }> = [];
  let clock!: Clock;
  const buffer = await renderTimeline({ seconds, channels: NAMES.length, sampleRate: SR, actions }, async (ctx, tickSource) => {
    clock = new Clock({ timeline: new Timeline({ audioContext: ctx, bpm: 120 }), tickSource, lookAhead: 0.1, meterChanges: options.meterChanges });
    const Type = createSongClock(clock);
    const module = new Type(ctx, { id: "song", params: options.params as never });
    const merger = new ChannelMergerNode(ctx, { numberOfInputs: NAMES.length });
    NAMES.forEach((name, k) => module.jack(name)!.node.connect(merger, 0, k));
    merger.connect(ctx.destination);
    for (const action of options.at ?? []) actions.push({ at: action.at, run: () => action.run(clock) });
    clock.start();
  });
  return { bar: buffer.getChannelData(0), phase: buffer.getChannelData(1) };
}

const rises = (x: Float32Array, level = 0.5): number[] => {
  const out: number[] = [];
  for (let i = 0; i < x.length; i++) if (x[i]! > level && (i === 0 || x[i - 1]! <= level)) out.push(i);
  return out;
};

describe("song clock: bars through signature changes", () => {
  test("the bar pulse sits on every bar line of 4/4 -> 3/4 -> 6/8, on its exact sample", async () => {
    const changes = [
      { beat: 4, numerator: 3, denominator: 4 },
      { beat: 10, numerator: 6, denominator: 8 },
    ];
    const { bar } = await render(8.05, { meterChanges: changes });
    // bars start at beats 0, 4 (4/4), 7 (3/4), 10, 13 (6/8 = three quarter beats), 16
    expect(rises(bar)).toEqual([0, 4, 7, 10, 13, 16].map((beat) => beat * BEAT));
  });

  test("a bar-long phase ramp is as long as the bar it is in", async () => {
    const { phase } = await render(4, { meterChanges: [{ beat: 4, numerator: 3, denominator: 4 }], params: { division: "1 bar" } });
    expect(phase[2 * BEAT]).toBeCloseTo(0.5, 3); // beat 2 of the 4-beat bar
    expect(phase[4 * BEAT + BEAT]).toBeCloseTo(1 / 3, 3); // beat 5: one beat into the three-beat bar
    expect(phase[4 * BEAT + 2.5 * BEAT]).toBeCloseTo(2.5 / 3, 3);
  });

  test("a meter edit while playing re-times the bar pulses already queued", async () => {
    const { bar } = await render(6.05, {
      at: [{ at: 1.1, run: (clock) => (clock.meterChanges.value = [{ beat: 4, numerator: 3, denominator: 4 }]) }],
    });
    expect(rises(bar)).toEqual([0, 4, 7, 10].map((beat) => beat * BEAT));
  });

  test("one signature is unchanged: a pulse every bar, and phase over two bars", async () => {
    const { bar, phase } = await render(8.05, { params: { division: "2 bars" } });
    expect(rises(bar)).toEqual([0, 4, 8, 12, 16].map((beat) => beat * BEAT));
    expect(phase[4 * BEAT]).toBeCloseTo(0.5, 3);
  });
});
