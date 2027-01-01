import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, renderMixRange } from "../src";
import { StoredSampler } from "../src/stored-sampler";
import { normalizeTrackSampler, tuneRate } from "../src/track-sampler";

/** A zone's `tune` in what plays: the detune each zone's voices are handed, and the pitch of an offline render of a sine sample. */
const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const A4 = 69;
const sine = (hz: number, seconds: number) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));
/** Frequency from the spacing of rising zero crossings, interpolated between samples. */
function hertz(data: ArrayLike<number>, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1] < 0 && data[i] >= 0) crossings.push(i - 1 + -data[i - 1] / (data[i] - data[i - 1]));
  return ((crossings.length - 1) * RATE) / (crossings[crossings.length - 1] - crossings[0]);
}
const centsBetween = (measured: number, expected: number) => 1200 * Math.log2(measured / expected);

/** An offline render of one note of `pitch` on a track whose single zone is a 440 Hz sine sample with `extra` fields. */
async function render(pitch: number, extra: object) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addMidiClip(track.id, { duration: 8, notes: [{ pitch, velocity: 1, start: 0, duration: 6 }] }, 0);
  project.setTrackSampler(track.id, {
    zones: [{ id: "tone", audio: { sampleRate: RATE, channels: [sine(440, 4)] }, rootNote: A4, release: 0.05, ...extra }],
  });
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  const result = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startBeat: 0, endBeat: 8 },
    prerollSeconds: 0,
  });
  if (result.status !== "rendered") throw new Error(result.status);
  return Float32Array.from(result.audio.channels[0]);
}

describe("an offline render of a tuned zone", () => {
  test("a sine sample at its root note sounds 440 Hz without tune, and 50 cents sharp, 100 cents flat and 33.3 cents flat with it", async () => {
    // Zero-crossing spacing over 2.8 s resolves well under a cent; the tolerance is 1 cent against differences of 33 to 100 cents.
    const plain = await render(A4, {});
    expect(Math.abs(centsBetween(hertz(plain, 0.2, 3), 440))).toBeLessThan(1);
    for (const tune of [50, -100, -33.3]) {
      const tuned = await render(A4, { tune });
      expect(Math.abs(centsBetween(hertz(tuned, 0.2, 3), 440 * tuneRate(tune)))).toBeLessThan(1);
    }
  }, 120_000);

  test("adds to the transposition from the root note: a note a fifth up with tune 25 sounds 725 cents above the sample", async () => {
    const audio = await render(A4 + 7, { tune: 25 });
    expect(Math.abs(centsBetween(hertz(audio, 0.2, 3), 440 * 2 ** (725 / 1200)))).toBeLessThan(1);
  }, 120_000);
});

describe("what a zone's tune hands the sampler", () => {
  test("is added to a note's own detune, per zone, for note-ons only", () => {
    const seen: Array<[string, number | undefined]> = [];
    const audio = { sampleRate: RATE, channels: [sine(440, 0.01)] };
    const context = new OfflineAudioContext(1, 128, RATE);
    const source = normalizeTrackSampler(
      {
        zones: [
          { id: "flat", audio, tune: -30 },
          { id: "plain", audio },
          { id: "sharp", audio, tune: 20 },
        ],
      },
      null,
    );
    const stored = new StoredSampler(context, source);
    const done = { cancel() {}, onEnded() {} };
    const sinks = (stored as unknown as { zones: Array<{ zone: { id: string }; sink: Record<string, unknown> }> }).zones;
    for (const { zone, sink } of sinks) {
      sink.noteOn = (_note: number, options: { detune?: number } = {}) => (seen.push([zone.id, options.detune]), done);
      sink.scheduleMidi = (data: number[], _when: number, note?: { detune: number }) => (
        seen.push([`${zone.id}:${data[0] & 0xf0}`, note?.detune]),
        done
      );
      sink.replaceNotes = (_ended: unknown, started: Array<{ detune?: number }>) => seen.push([`${zone.id}:replace`, started[0]!.detune]);
    }
    stored.noteOn(60, { detune: 10 });
    stored.scheduleMidi([0x90, 60, 100], 0, { detune: 5 });
    stored.scheduleMidi([0x80, 60, 0], 0, { detune: 5 });
    stored.noteOn(60);
    stored.replaceNotes([], [{ pitch: 60, velocity: 1 }]);
    expect(seen).toEqual([
      ["flat", -20],
      ["plain", 10],
      ["sharp", 30],
      ["flat:144", -25],
      ["plain:144", 5],
      ["sharp:144", 25],
      ["flat:128", 5],
      ["plain:128", 5],
      ["sharp:128", 5],
      ["flat", -30],
      ["plain", undefined],
      ["sharp", 20],
      ["flat:replace", -30],
      ["plain:replace", undefined],
      ["sharp:replace", 20],
    ]);
    stored.dispose();
  });
});
