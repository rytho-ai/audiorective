/**
 * The first set of a score, heard: an offline render with only the zones a piano part's notes play on sounds the notes at the edge of that range and,
 * shifted from the nearest zone, a note far outside it; with the full set the same notes sound from their own zones (a different, nearer sample).
 */
import { Project } from "@audiorective/daw/project";
import { expect, test } from "vitest";
import { loadNeededZones, loadZones } from "../src/samples";
import { BPM, RATE, renderProject, rms } from "./render-helpers";

const decoder = new AudioContext({ sampleRate: RATE });
const BEAT = 60 / BPM;
const NOTES = [60, 67, 100, 30]; // the span's two edges, then one far above and one far below it, one a second each (two beats)

async function render(zones: Awaited<ReturnType<typeof loadZones>>) {
  const project = new Project({ bpm: BPM });
  const track = project.addTrack("Piano", "midi");
  project.addMidiClip(track.id, { duration: 8, notes: NOTES.map((pitch, i) => ({ pitch, velocity: 0.8, start: i * 2, duration: 1.5 })) }, 0);
  project.setTrackSampler(track.id, { zones: [...zones] });
  return renderProject(project, 4 * 2 * BEAT + 1);
}

/** Each note's loudness over its first 0.3 s. */
const levels = (data: Float32Array) => NOTES.map((_, i) => rms(data, i * 2 * BEAT, i * 2 * BEAT + 0.3));

test("the first set sounds its edge notes and the notes outside it; the full set then plays them from their own zones", async () => {
  const first = await loadNeededZones(decoder, "piano", [60, 67], "/samples");
  expect(first.complete).toBe(false);
  expect(first.zones.length).toBeLessThan(21);
  const partial = await render(first.zones);
  const full = await render(await loadZones(decoder, "piano", "/samples"));
  for (const [i, note] of NOTES.entries()) {
    expect(levels(partial)[i], `note ${note} on the first set`).toBeGreaterThan(0.001);
    expect(levels(full)[i], `note ${note} on the full set`).toBeGreaterThan(0.001);
  }
  // inside the span the first set plays the same zones as the full one: the same sound; outside it the nearer zone differs
  expect(levels(partial)[0]).toBeCloseTo(levels(full)[0], 4);
  expect(levels(partial)[1]).toBeCloseTo(levels(full)[1], 4);
  expect(Math.abs(levels(partial)[2] - levels(full)[2])).toBeGreaterThan(1e-4);
}, 60000);
