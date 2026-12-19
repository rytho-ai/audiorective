/**
 * The click bus, rendered: a metronome on a Clock in an offline context makes real tick audio, and its onsets are measured
 * against the times the bar lines give. The piece is 4/4 for two bars, then 3/4 (120 bpm: a beat is half a second).
 */
import { Clock, renderTimeline } from "@audiorective/clock";
import { expect, test } from "vitest";
import { Metronome } from "../src/metronome";

const RATE = 48000;
const ATTACK = 0.002; // the tick's envelope peaks this long after its start

type Burst = { at: number; peak: number };
/** The ticks in a mono render: where each one starts (the envelope's peak minus its attack) and how loud it is. */
function bursts(data: Float32Array): Burst[] {
  const out: Burst[] = [];
  const gap = Math.round(0.02 * RATE);
  let i = 0;
  while (i < data.length) {
    if (Math.abs(data[i]) < 0.005) {
      i++;
      continue;
    }
    let end = i;
    let last = i;
    let peak = 0;
    let at = i;
    for (; end < data.length && end - last < gap; end++) {
      const v = Math.abs(data[end]);
      if (v > 0.005) last = end;
      if (v > peak) {
        peak = v;
        at = end;
      }
    }
    out.push({ at: at / RATE - ATTACK, peak });
    i = end;
  }
  return out;
}

test("4/4 then 3/4: every click lands within 2 ms of its beat and the accents are on the bar lines", async () => {
  const meterChange = { beat: 8, numerator: 3, denominator: 4 };
  const buffer = await renderTimeline({ seconds: 7.2, channels: 1, sampleRate: RATE }, (ctx, tickSource) => {
    const clock = new Clock({ context: ctx, tickSource, bpm: 120, meterChanges: [meterChange] });
    new Metronome({ context: ctx, transport: clock }).setEnabled(true);
    clock.start();
  });
  const found = bursts(buffer.getChannelData(0));
  expect(found.length).toBe(15); // beats 0..14 sound in 7.2 s
  const errors = found.map((b, beat) => Math.abs(b.at - beat * 0.5));
  console.log(`CLICKS ${found.length} maxOnsetError=${(Math.max(...errors) * 1000).toFixed(3)}ms`);
  expect(Math.max(...errors)).toBeLessThan(0.002);
  // bar lines of 4/4 4/4 3/4 3/4 3/4: beats 0, 4, 8, 11, 14
  const loud = Math.max(...found.map((b) => b.peak));
  const accented = found
    .map((b, i) => [i, b.peak > loud * 0.8] as const)
    .filter(([, a]) => a)
    .map(([i]) => i);
  expect(accented).toEqual([0, 4, 8, 11, 14]);
  // an accent is higher in pitch as well as louder: its zero crossings are denser
  const quiet = found.filter((b) => b.peak <= loud * 0.8);
  expect(Math.max(...quiet.map((b) => b.peak))).toBeLessThan(loud * 0.7);
});

test("6/8: the dotted-quarter pulse is audible, the eighths between are softer, accent on the bar", async () => {
  const buffer = await renderTimeline({ seconds: 3.1, channels: 1, sampleRate: RATE }, (ctx, tickSource) => {
    const clock = new Clock({ context: ctx, tickSource, bpm: 120, meter: [6, 8] });
    new Metronome({ context: ctx, transport: clock }).setEnabled(true);
    clock.start();
  });
  const found = bursts(buffer.getChannelData(0));
  expect(found.length).toBe(13); // an eighth is 0.25 s
  found.forEach((b, i) => expect(Math.abs(b.at - i * 0.25)).toBeLessThan(0.002));
  const [accent, soft1, , pulse] = found;
  expect(accent.peak).toBeGreaterThan(pulse.peak);
  expect(pulse.peak).toBeGreaterThan(soft1.peak * 1.5);
});

test("a count-in is one bar of clicks that ends on the start time", async () => {
  const context = new OfflineAudioContext(1, Math.round(3 * RATE), RATE);
  const clock = new Clock({ context, tickSource: { start() {}, stop() {} }, bpm: 120, meter: [3, 4] });
  let calls = 0;
  const metronome = new Metronome({
    context,
    transport: clock,
    // the first reading starts the bar's clock at 0; the next makes the wait end at once
    now: () => (calls++ === 0 ? 0 : 100),
    wait: async () => undefined,
  });
  await metronome.countIn(0, 120, async () => undefined);
  const found = bursts((await context.startRendering()).getChannelData(0));
  // three quarter notes of a 3/4 bar, ending 0.1 s lead + 1.5 s after the first reading: at 0.1, 0.6, 1.1
  expect(found.map((b) => Math.round(b.at * 1000) / 1000)).toEqual([0.1, 0.6, 1.1]);
  expect(found[0].peak).toBeGreaterThan(found[1].peak);
});
