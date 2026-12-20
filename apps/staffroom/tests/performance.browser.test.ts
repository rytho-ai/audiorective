/**
 * The sustain pedal, the fermata and the tempo words, measured on offline renders of the PLAYBACK Project (a sine through a saved sampler,
 * 120 BPM so a beat is half a second). The written Project is rendered too, to show it does not change.
 */
import { expect, test } from "vitest";
import { createPlayback, setMark, type MidiProjectClip } from "@audiorective/daw/score";
import { appRegistry } from "../src/app-marks";
import { BPM, RATE, renderProject, rms, sineProject, type SongNote } from "./render-helpers";

const registry = appRegistry();
const env = { registry, beatsPerSecond: BPM / 60 };

/** A written project of `notes` with marks applied by `setup`, and its playback copy (with the marks' playback on, or off). */
function build(notes: readonly SongNote[], setup: (mark: (args: Parameters<typeof setMark>[3]) => void, ids: string[]) => void, duration = 16) {
  const project = sineProject(notes, duration);
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  const ids = clip.midi.notes.value.map((n) => n.id);
  project.edit("marks", () => setup((args) => void setMark(project, [clip], env, args), ids));
  const played = (on = true) => createPlayback(project, on ? { registry } : {});
  return { project, played };
}

/**
 * Times (seconds) at which a legato run of alternating pitches (A4 and A5) changes pitch: the onsets of every note after the first. The
 * pitch is read from the spacing of upward zero crossings (2.27 ms at A4, 1.14 ms at A5), so a change is found to within a period.
 */
function switches(data: Float32Array, from: number, to: number): number[] {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1]! < 0 && data[i]! >= 0) crossings.push((i - 1 + -data[i - 1]! / (data[i]! - data[i - 1]!)) / RATE);
  const out: number[] = [];
  let last: boolean | undefined;
  for (let i = 1; i < crossings.length; i++) {
    const gap = crossings[i]! - crossings[i - 1]!;
    if (gap > 0.004) {
      last = undefined; // silence between notes
      continue;
    }
    const high = gap < 0.0017;
    if (last !== undefined && high !== last) out.push(crossings[high ? i - 1 : i]!);
    last = high;
  }
  return out;
}
/** A legato run: `count` notes of a beat each, alternating A4 and A5 so each onset shows as a change of pitch. */
const run = (count: number): SongNote[] => Array.from({ length: count }, (_, i) => ({ pitch: i % 2 ? 81 : 69, start: i, duration: 1 }));

test("sustain pedal: a short written note rings until pedal-up and stops after it; the written Project is unchanged", async () => {
  const notes: SongNote[] = [
    { start: 0, duration: 0.25 },
    { start: 6, duration: 1 },
  ];
  const { project, played } = build(notes, (mark, ids) => mark({ mark: "pedal", range: { from: ids[0], to: ids[1] } }));
  const writtenBefore = JSON.stringify([project.tracks[0].clips[0], project.tempoMap.changes]);
  const pedal = played();
  const noPedal = played(false);
  const withPedal = await renderProject(pedal.project, 5);
  const without = await renderProject(noPedal.project, 5);
  const during = rms(withPedal, 1.0, 3.0);
  const plain = rms(without, 1.0, 3.0);
  const after = rms(withPedal, 3.7, 4.7);
  const before = rms(withPedal, 0.02, 0.1);
  console.log(
    "PEDAL " +
      JSON.stringify({
        rmsWhileHeld: +during.toFixed(4),
        rmsWithoutPedal: +plain.toExponential(2),
        rmsAfterPedalUp: +after.toExponential(2),
        rmsAtAttack: +before.toFixed(4),
      }),
  );
  expect(before).toBeGreaterThan(0.05); // the written note's own sound
  expect(during).toBeGreaterThan(0.05); // 0.125 s of written note, held for 3.5 s
  expect(plain).toBeLessThan(0.002);
  expect(after).toBeLessThan(0.005);
  expect(JSON.stringify([project.tracks[0].clips[0], project.tempoMap.changes])).toBe(writtenBefore);
  expect(project.tracks[0].controllerLanes).toEqual([]);
  pedal.dispose();
  noPedal.dispose();
});

test("fermata: the gap to the next onset is the factor longer, and the written tempo is untouched", async () => {
  const { project, played } = build(run(6), (mark, ids) => mark({ mark: "fermata", noteIds: [ids[2]] }));
  const playback = played();
  const out = await renderProject(playback.project, 6);
  const t = switches(out, 0.05, 6).slice(0, 5); // onsets of notes 1 to 5 (the last switch is the end of the sound)
  const gaps = t.slice(1).map((x, i) => x - t[i]);
  console.log(
    "FERMATA " +
      JSON.stringify({ onsets: t.map((x) => +x.toFixed(3)), gaps: gaps.map((x) => +x.toFixed(3)), ratio: +(gaps[1] / gaps[0]).toFixed(3) }),
  );
  expect(t).toHaveLength(5);
  expect(gaps[0]).toBeCloseTo(0.5, 1); // beat 1 to beat 2
  expect(gaps[1] / gaps[0]).toBeGreaterThan(1.8 * 0.96);
  expect(gaps[1] / gaps[0]).toBeLessThan(1.8 * 1.04);
  expect(gaps[2]).toBeCloseTo(0.5, 1);
  expect(project.tempoMap.changes).toEqual([]);
  playback.dispose();
});

test("rit. over two bars: the gaps grow, and the time from its start to its end matches the computed ramp within 10 ms", async () => {
  const { project, played } = build(run(12), (mark, ids) => mark({ mark: "rit", range: { from: ids[2], to: ids[9] } }));
  const playback = played();
  const out = await renderProject(playback.project, 10);
  const t = switches(out, 0.05, 10); // onsets of notes 1 to 11
  const gaps = t.slice(1).map((x, i) => x - t[i]);
  // the exact straight-line ramp from 120 to 96 bpm over beats 2 to 10 (note 2 starts at beat 2, note 9 ends at beat 10)
  const exact = ((60 * 8) / (96 - 120)) * Math.log(96 / 120);
  const measured = t[9] - t[1]; // onset of note 10 minus onset of note 2: beats 2 to 10
  console.log(
    "RIT " +
      JSON.stringify({
        gaps: gaps.map((x) => +x.toFixed(3)),
        measuredSeconds: +measured.toFixed(4),
        computedSeconds: +exact.toFixed(4),
        errorMs: +(Math.abs(measured - exact) * 1000).toFixed(2),
      }),
  );
  // Onsets alternate A4 and A5 and the two are found about 10 ms apart in bias, so each gap is compared with the one two before it.
  for (let i = 3; i < 10; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 2]);
  expect(gaps[9]).toBeGreaterThan(gaps[1] * 1.15);
  expect(Math.abs(measured - exact)).toBeLessThan(0.01);
  expect(project.tempoMap.changes).toEqual([]);
  playback.dispose();
});
