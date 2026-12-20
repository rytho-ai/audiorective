import { strFromU8, unzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { Project, openDawProject, saveDawProject } from "../src";
import { MAX_ZONE_TUNE, normalizeTrackSampler, summarizeTrackSampler, tuneRate } from "../src/track-sampler";

/** A saved sampler zone's fine tuning in cents: validation, rate, the note it hands the sampler, summary, and the file. */
const RATE = 48_000;
const audio = { sampleRate: RATE, channels: [Float32Array.from({ length: 480 }, (_, i) => Math.sin(i / 7) * 0.5)] };

describe("tune", () => {
  test("rate math: 100 cents is a semitone, -100 the one below, 0 is unchanged", () => {
    expect(tuneRate(0)).toBe(1);
    expect(tuneRate(100)).toBeCloseTo(2 ** (1 / 12), 12);
    expect(tuneRate(-100)).toBeCloseTo(2 ** (-1 / 12), 12);
    expect(tuneRate(50) * tuneRate(-50)).toBeCloseTo(1, 12);
    expect(MAX_ZONE_TUNE).toBe(100);
  });

  test("is kept as given, left out at 0 or when not set, and rejected outside -100..100 or when not a number", () => {
    const zones = normalizeTrackSampler(
      {
        zones: [
          { id: "a", audio, tune: -37.5 },
          { id: "b", audio, tune: 0 },
          { id: "c", audio },
          { id: "d", audio, tune: 100 },
          { id: "e", audio, tune: -100 },
        ],
      },
      null,
    ).zones;
    expect(zones.map((zone) => zone.tune)).toEqual([-37.5, undefined, undefined, 100, -100]);
    expect("tune" in zones[1]).toBe(false);
    for (const tune of [100.01, -100.5, Number.NaN, Infinity, "10" as never])
      expect(() => normalizeTrackSampler({ zones: [{ id: "a", audio, tune }] }, null)).toThrow(/tune must be cents from -100 to 100/);
  });

  test("a project edit stores it as one undo step, and the overview lists it", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.edit("Tune it", () => project.setTrackSampler(track.id, { zones: [{ id: "a", audio, tune: 25 }] }));
    expect(project.tracks[0].sampler!.zones[0].tune).toBe(25);
    expect(summarizeTrackSampler(project.tracks[0].sampler!).zones[0].tune).toBe(25);
    project.edit("Retune it", () => project.setTrackSampler(track.id, { zones: [{ id: "a", tune: -25 }] }));
    expect(project.tracks[0].sampler!.zones[0].tune).toBe(-25);
    project.undo();
    expect(project.tracks[0].sampler!.zones[0].tune).toBe(25);
    project.dispose();
  });

  test("survives a .dawproject round trip inside Audiorective's own sampler entry", async () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.setTrackSampler(track.id, {
      zones: [
        { id: "a", audio, tune: -12.5 },
        { id: "b", audio, lowNote: 0, highNote: 10 },
      ],
    });
    const bytes = saveDawProject(project);
    const state = JSON.parse(strFromU8(unzipSync(bytes)["audiorective/state.json"]));
    const rows = Object.values(state.samplers as Record<string, { zones: Array<Record<string, unknown>> }>)[0].zones;
    expect(rows[0]).toMatchObject({ id: "a", tune: -12.5 });
    expect(rows[1]).not.toHaveProperty("tune");
    const opened = await openDawProject(bytes);
    expect(opened.warnings).toEqual([]);
    expect(opened.project.tracks[0].sampler!.zones.map((zone) => zone.tune)).toEqual([-12.5, undefined]);
    opened.project.dispose();
    project.dispose();
  });
});
