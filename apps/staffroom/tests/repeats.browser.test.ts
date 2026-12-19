/**
 * Repeats are heard: the playback Project of a four-bar sine piece whose bars 1-2 repeat is rendered offline
 * (one beat is half a second, a bar is two seconds). The render is six bars long; bars 3-4 of it are bars 1-2 again
 * and bars 5-6 are written bars 3-4.
 */
import { expect, test } from "vitest";
import { createPlayback, repeatsExt } from "@audiorective/daw/score";
import { envelope, renderProject, rms, sineProject } from "./render-helpers";

// Four bars of 4/4 that differ in loudness and shape, so a bar cannot be mistaken for another:
// bar 1 four loud quarter notes, bar 2 one quiet whole note, bar 3 two half notes with a gap, bar 4 one note then silence.
const NOTES = [
  ...[0, 1, 2, 3].map((start) => ({ start, duration: 1, velocity: 0.9 })),
  { start: 4, duration: 4, velocity: 0.3 },
  { start: 8, duration: 1.5, velocity: 0.6 },
  { start: 10, duration: 1.5, velocity: 0.6 },
  { start: 12, duration: 1, velocity: 1 },
];
const bar = 2; // seconds
const STEP = 0.25;

const maxDiff = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

test("bars 1-2 repeat: bars 3-4 of the render are bars 1-2 again, bars 5-6 are written bars 3-4", async () => {
  const written = sineProject(NOTES);
  written.extension(repeatsExt).set({ 0: { startRepeat: true }, 1: { endRepeat: { times: 2 } } });
  const mirror = createPlayback(written);
  expect(mirror.plan().order).toEqual([0, 1, 0, 1, 2, 3]);
  expect(mirror.plan().totalBeats / 2).toBe(6 * bar); // 12 seconds: six bars

  const played = await renderProject(mirror.project, 6 * bar + 0.4);
  const plain = await renderProject(written, 4 * bar + 0.4); // the written Project plays straight

  const e = (data: Float32Array, fromBar: number, toBar: number) => envelope(data, fromBar * bar, toBar * bar, STEP);
  const firstPass = e(played, 0, 2);
  const secondPass = e(played, 2, 4);
  const tail = e(played, 4, 6);
  const writtenTail = e(plain, 2, 4);
  const writtenHead = e(plain, 0, 2);
  const peak = Math.max(...firstPass, ...tail);

  const same = { bars34IsBars12: maxDiff(secondPass, firstPass) / peak, bars56IsWritten34: maxDiff(tail, writtenTail) / peak };
  const different = { bars12VsWritten34: maxDiff(firstPass, writtenTail) / peak, bars12VsFirstPassOfPlain: maxDiff(firstPass, writtenHead) / peak };
  const perBar = [0, 1, 2, 3, 4, 5].map((b) => +rms(played, b * bar, (b + 1) * bar).toFixed(4));
  console.log(
    `REPEATS ${JSON.stringify({ renderSeconds: played.length / 48000, peakRms: +peak.toFixed(4), perBarRms: perBar, ...same, ...different })}`,
  );

  expect(peak).toBeGreaterThan(0.1);
  expect(same.bars34IsBars12).toBeLessThan(0.02);
  expect(same.bars56IsWritten34).toBeLessThan(0.02);
  expect(different.bars12VsWritten34).toBeGreaterThan(0.3); // the test can tell bars apart
  expect(different.bars12VsFirstPassOfPlain).toBeLessThan(0.02); // the first pass is the written bars 1-2
  expect(written.tracks[0].clips[0].duration).toBe(16); // the written Project is untouched
});
