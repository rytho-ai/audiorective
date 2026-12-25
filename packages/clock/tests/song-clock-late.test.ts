import { expect, test, vi } from "vitest";
import { Clock } from "../src/Clock";
import { createSongClock } from "../src/song-clock";
import { ManualTickSource } from "../src/TickSource";

const SR = 48000;
const QUANTUM = 128 / SR;
/** Offline renders pause only on a render quantum. */
const onQuantum = (seconds: number) => Math.round(seconds / QUANTUM) * QUANTUM;

/** Renders the phase and beat outputs at 120 bpm with a 100 ms look-ahead, ticking the clock only at `ticks`. The song starts at `start`. */
async function render(start: number, ticks: readonly number[], seconds: number) {
  const context = new OfflineAudioContext(2, Math.round(seconds * SR), SR);
  const tickSource = new ManualTickSource();
  const clock = new Clock({ context, bpm: 120, lookAhead: 0.1, tickSource });
  const Type = createSongClock(clock);
  const song = new Type(context, { id: "song", params: { division: "4 beats" } as never });
  const merger = new ChannelMergerNode(context, { numberOfInputs: 2 });
  song.jack("phase")!.node.connect(merger, 0, 0);
  song.jack("beat")!.node.connect(merger, 0, 1);
  merger.connect(context.destination);
  clock.start(start);
  for (const at of ticks) void context.suspend(at).then(() => (tickSource.tick(), context.resume()));
  const buffer = await context.startRendering();
  clock.dispose();
  return { phase: buffer.getChannelData(0), beat: buffer.getChannelData(1) };
}

/** The largest distance of the phase from the song position between two times. */
function phaseError(phase: Float32Array, start: number, from: number, to: number) {
  let worst = 0;
  for (let i = Math.ceil(from * SR); i < Math.floor(to * SR); i++) worst = Math.max(worst, Math.abs(phase[i]! - (i / SR - start) / 2));
  return worst;
}

const steady = (from: number, to: number) => {
  const out: number[] = [];
  for (let at = from; at < to; at += 0.05) out.push(onQuantum(at));
  return out;
};

test("a first window filled after the start puts the phase on the song position at once", async () => {
  const start = onQuantum(0.1);
  const late = onQuantum(0.16); // the page stopped for 60 ms between start() and the first tick
  const { phase } = await render(start, [late, ...steady(0.21, 0.6)], 0.6);
  expect(phaseError(phase, start, late + 0.001, 0.59)).toBeLessThan(1e-4);
});

test("a window that arrives after the look-ahead ran out continues on the song position, and a late beat pulse still ends on time", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const start = onQuantum(0.05);
  const late = onQuantum(0.62); // beat 1 is at 0.55 s; the last window before the stall ended at about 0.4 s
  const { phase, beat } = await render(start, [...steady(0.05, 0.32), late, ...steady(0.67, 1)], 1);
  expect(phaseError(phase, start, start + 0.001, 0.38)).toBeLessThan(1e-4);
  expect(phaseError(phase, start, late + 0.001, 0.99)).toBeLessThan(1e-4);
  expect(beat[Math.round(0.65 * SR)]).toBe(1); // inside the pulse of beat 1 (0.55 to 0.675 s)
  expect(beat[Math.round(0.69 * SR)]).toBe(0);
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});
