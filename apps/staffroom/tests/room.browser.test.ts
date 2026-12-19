/**
 * The shared room, measured on offline renders of one sine part (a note of two seconds, the sampler's own release of
 * 5 ms): at 0% the render is the same as a song with no bus, at 50% a tail follows the last note while the attack is unchanged.
 */
import { expect, test } from "vitest";
import { ROOM_DECAY, ROOM_PREDELAY, roomExt, syncRoom } from "../src/binding";
import { RATE, db, renderProject, rms } from "./render-helpers";
import { instrumentSong } from "./timbre.helpers";

const NOTES = [{ start: 0, duration: 4 }]; // 2 s
const END = 2;

async function render(room: number | undefined, seconds = 6) {
  const { project } = await instrumentSong("flute", NOTES, { sampler: "sine" });
  if (room !== undefined) {
    project.extension(roomExt).set({ amount: room });
    syncRoom(project);
  }
  return renderProject(project, seconds);
}

/** Seconds after `from` until the level (RMS of 100 ms windows) first falls under `threshold` dB below the note's level. */
function tailLength(data: Float32Array, from: number, noteDb: number, below: number): number {
  for (let t = from; t < data.length / RATE - 0.1; t += 0.05) if (db(rms(data, t, t + 0.1)) < noteDb - below) return t - from;
  return Infinity;
}

test("reverb at 0% leaves the render identical to a song with no bus", async () => {
  const none = await render(undefined);
  const zero = await render(0);
  let max = 0;
  for (let i = 0; i < none.length; i++) max = Math.max(max, Math.abs(none[i]! - zero[i]!));
  console.log("ROOM 0% " + JSON.stringify({ maxAbsDifference: max, samples: none.length }));
  expect(max).toBeLessThan(1e-6);
});

test("reverb at 50% adds a tail after the last note and leaves the first 50 ms alone", async () => {
  const none = await render(undefined);
  const half = await render(0.5);
  const dry = db(rms(none, 0.5, 1.5));
  const first = (a: Float32Array, b: Float32Array, ms: number) => {
    let diff = 0;
    let peak = 0;
    for (let i = 0; i < (ms / 1000) * RATE; i++) {
      diff = Math.max(diff, Math.abs(a[i]! - b[i]!));
      peak = Math.max(peak, Math.abs(a[i]!));
    }
    return { diff, peak };
  };
  const early = first(none, half, 50);
  const before = first(none, half, ROOM_PREDELAY * 1000 - 5); // the milliseconds before the pre-delay ends
  // The dry note stops at END (plus 5 ms release): what is left after that is the room.
  const dryTail = db(rms(none, END + 0.1, END + 0.6));
  const wetTail = db(rms(half, END + 0.1, END + 0.6));
  const seconds = tailLength(half, END + 0.05, db(rms(half, 1.5, 2)), 50);
  console.log(
    "ROOM 50% " +
      JSON.stringify({
        noteLevelDb: +dry.toFixed(1),
        dryAfterEndDb: +dryTail.toFixed(1),
        roomAfterEndDb: +wetTail.toFixed(1),
        tailSecondsTo50dBDown: +seconds.toFixed(2),
        first50msMaxDiffOverPeak: +(early.diff / early.peak).toExponential(2),
        beforePreDelayMaxDiffOverPeak: +(before.diff / before.peak).toExponential(2),
        decay: ROOM_DECAY,
      }),
  );
  expect(dryTail).toBeLessThan(-100); // the dry part is silent once the note and its 5 ms release are over
  expect(wetTail).toBeGreaterThan(dry - 40); // a tail is there
  expect(seconds).toBeGreaterThan(0.5);
  expect(seconds).toBeLessThan(ROOM_DECAY * 2.5);
  expect(early.diff / early.peak).toBeLessThan(1e-4); // the room starts after its 50 ms pre-delay: the attack is the dry one
  expect(before.diff).toBe(0);
});
