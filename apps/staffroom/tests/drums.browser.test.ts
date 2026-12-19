/**
 * The drum kit, measured on offline renders of the real samples through the playback Project (the path the app plays):
 * an open hi-hat is stopped by the next closed hit and rings on without it, a crash written as an eighth note is still
 * sounding a second later, and an accent plays a louder layer than an unmarked hit. At 120 BPM one beat is half a second.
 */
import { expect, test } from "vitest";
import { createPlayback } from "@audiorective/daw/score";
import { RATE, centroid, db, renderProject, rms } from "./render-helpers";
import { instrumentSong } from "./timbre.helpers";

const HH = 42;
const HHO = 46;
const CRASH = 49;
const SNARE = 38;

/** The playback render of a drum part: the written hits through `createPlayback`, as the page plays them. */
async function played(
  notes: { pitch: number; start: number; duration: number }[],
  seconds: number,
  accentIds: (ids: string[]) => string[] = () => [],
) {
  const { project } = await instrumentSong("drums", notes, {
    setup: ({ ids, mark }) => {
      const chosen = accentIds(ids);
      if (chosen.length) mark({ mark: "accent", noteIds: chosen, data: {} });
    },
  });
  const mirror = createPlayback(project);
  const channel = await renderProject(mirror.project, seconds);
  const written = await renderProject(project, seconds); // the written Project straight, without the hold
  return { channel, written, project };
}

const subtract = (a: Float32Array, b: Float32Array) => a.map((x, i) => x - b[i]!);

/** Milliseconds after `at` seconds until the 5 ms level first falls `below` dB under the level just before `at`; undefined when it never does in `within` ms. */
function msUntilDown(data: Float32Array, at: number, below: number, within = 400): { ms?: number; beforeDb: number } {
  const before = db(rms(data, at - 0.02, at));
  for (let ms = 5; ms <= within; ms += 1) if (db(rms(data, at + (ms - 5) / 1000, at + ms / 1000)) < before - below) return { ms, beforeDb: before };
  return { beforeDb: before };
}

test("a closed hi-hat stops an open one within 60 ms, and the open one rings on without it", async () => {
  // Open hi-hat on beat 1 (0 s); a closed hit on beat 3 (1 s) closes it.
  const open = { pitch: HHO, start: 0, duration: 0.5 };
  const close = { pitch: HH, start: 2, duration: 0.5 };
  const both = (await played([open, close], 2.4)).channel;
  const closedOnly = (await played([close], 2.4)).channel;
  const openOnly = (await played([open], 2.4)).channel;
  // What the open hi-hat contributes in the song with the closing hit: the whole render without the closing hit's own sound.
  const openPart = subtract(both, closedOnly);
  const ringing = db(rms(openOnly, 0.98, 1));
  const stopped = msUntilDown(openPart, 1, 30);
  const after60 = db(rms(openPart, 1.045, 1.06));
  const withoutAfter60 = db(rms(openOnly, 1.045, 1.06));
  console.log(
    "DRUMS choke " +
      JSON.stringify({
        openLevelJustBeforeCloseDb: +stopped.beforeDb.toFixed(1),
        msUntil30dBDown: stopped.ms,
        levelAt45to60msDb: +after60.toFixed(1),
        dropAt60msDb: +(stopped.beforeDb - after60).toFixed(1),
        withoutClosingHitLevelAt45to60msDb: +withoutAfter60.toFixed(1),
        withoutClosingHitDropDb: +(ringing - withoutAfter60).toFixed(1),
      }),
  );
  expect(stopped.ms).toBeDefined();
  expect(stopped.ms!).toBeLessThanOrEqual(60);
  expect(stopped.beforeDb - after60).toBeGreaterThanOrEqual(30);
  // Without the closing hit the open hi-hat is still there (less than 6 dB lower than a moment before).
  expect(ringing - withoutAfter60).toBeLessThan(6);
  expect(withoutAfter60).toBeGreaterThan(-70);
});

test("a crash written as an eighth note is still sounding a second later", async () => {
  const crash = [{ pitch: CRASH, start: 0, duration: 0.5 }]; // 0.25 s written
  const { channel, written } = await played(crash, 3);
  const peak = db(rms(channel, 0.0, 0.1));
  const later = db(rms(channel, 1.0, 1.2));
  const plain = db(rms(written, 1.0, 1.2));
  console.log(
    "DRUMS crash " +
      JSON.stringify({
        writtenLengthSeconds: 0.25,
        peakLevelDb: +peak.toFixed(1),
        levelAt1sDb: +later.toFixed(1),
        dropDb: +(peak - later).toFixed(1),
        writtenProjectPlayedStraightAt1sDb: +plain.toFixed(1),
      }),
  );
  expect(later).toBeGreaterThan(peak - 35);
  expect(later).toBeGreaterThan(-60);
  expect(plain).toBeLessThan(later - 20); // the hold is what keeps it ringing: played at its written length the crash is long gone
});

test("an accented snare plays a louder layer, a different recording, than an unaccented one", async () => {
  const hit = [{ pitch: SNARE, start: 0, duration: 0.5 }];
  const plain = await played(hit, 1);
  const accented = await played(hit, 1, (ids) => ids);
  const velocityOf = (project: Awaited<ReturnType<typeof played>>["project"]) => {
    const clip = project.tracks[0].clips[0];
    if (clip.kind !== "midi") throw new Error("not a MIDI clip");
    return clip.midi.notes.value[0].velocity;
  };
  const level = (c: Float32Array) => db(rms(c, 0, 0.25));
  const bright = (c: Float32Array) => centroid(c, 0.002, 0.25);
  console.log(
    "DRUMS accent " +
      JSON.stringify({
        velocityPlain: +velocityOf(plain.project).toFixed(3),
        velocityAccent: +velocityOf(accented.project).toFixed(3),
        levelPlainDb: +level(plain.channel).toFixed(1),
        levelAccentDb: +level(accented.channel).toFixed(1),
        centroidPlainHz: Math.round(bright(plain.channel)),
        centroidAccentHz: Math.round(bright(accented.channel)),
      }),
  );
  expect(velocityOf(accented.project)).toBeGreaterThan(velocityOf(plain.project));
  expect(level(accented.channel)).toBeGreaterThan(level(plain.channel) + 1);
  // A different layer is a different recording: its spectrum moves (the loud snare has more body, so its centroid is lower).
  expect(Math.abs(bright(accented.channel) / bright(plain.channel) - 1)).toBeGreaterThan(0.05);
  expect(RATE).toBe(48000);
});
