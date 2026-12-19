import { describe, expect, it } from "vitest";
import { Project } from "@audiorective/daw/project";
import { layersExt, syncScore, techniquesExt, type MidiProjectClip } from "../src/binding";
import { compose, evalAt, fitToDuration, layerClip, type LayerNote } from "../src/score/layers";
import type { Expression, Technique } from "../src/score/technique";

const BPS = 1.4;
const MANUAL: Expression = {
  pitch: [
    { time: 0, value: 0 },
    { time: 2, value: -50 },
  ],
};
const SWELL: Expression = {
  gain: [
    { time: 0, value: 0.5 },
    { time: 1, value: 1 },
    { time: 2, value: 0.7 },
  ],
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// X has a hand-drawn pitch curve, Y and Z are plain.
function setup() {
  const project = new Project({ title: "t", bpm: 84, signature: [4, 4] });
  const track = project.addTrack("Guitar", "midi");
  project.addMidiClip(
    track.id,
    {
      duration: 8,
      notes: [
        { pitch: 60, velocity: 0.8, start: 0, duration: 2, expression: MANUAL },
        { pitch: 62, velocity: 0.8, start: 2, duration: 2 },
        { pitch: 64, velocity: 0.8, start: 4, duration: 2 },
      ],
    },
    0,
  );
  project.clearHistory();
  const clip = () => project.tracks[0].clips[0] as MidiProjectClip;
  const [X, Y, Z] = clip().midi.notes.value.map((n) => n.id);
  const note = (id: string) => clip().midi.notes.value.find((n) => n.id === id)!;
  /** One edit by "you": set the marks and let score write the curves. */
  const mark = (marks: Record<string, Technique>) =>
    project.edit(
      "mark",
      () => {
        project.extension(techniquesExt).set(marks);
        return syncScore(project, BPS, [clip()]);
      },
      { author: "you" },
    );
  return { project, clip, X, Y, Z, note, mark };
}

describe("curve layering in a Project (the six checks of probe B)", () => {
  it("marking another note leaves a manual curve alone", () => {
    const s = setup();
    s.mark({ [s.Y]: { vibrato: true } });
    expect(same(s.note(s.X).expression, MANUAL)).toBe(true);
    expect(s.note(s.Y).expression?.pitch?.length).toBeGreaterThan(5);
  });

  it("sounds the manual curve and the mark together", () => {
    const s = setup();
    s.mark({ [s.X]: { bend: 2 } });
    // at 1.5 beats: the bend holds +200 cents and the manual curve has reached -37.5
    expect(evalAt(s.note(s.X).expression?.pitch, 1.5, 0)).toBeCloseTo(162.5, 0);
  });

  it("hands the manual curve back, exactly, when the mark goes", () => {
    const s = setup();
    s.mark({ [s.X]: { bend: 2 } });
    s.mark({});
    expect(same(s.note(s.X).expression, MANUAL)).toBe(true);
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("changes nothing when it runs twice", () => {
    const s = setup();
    s.mark({ [s.Y]: { vibrato: true }, [s.Z]: { pm: true } });
    const version = s.project.overview().version;
    s.project.edit("again", () => syncScore(s.project, BPS, [s.clip()]), { author: "you" });
    expect(s.project.overview().version).toBe(version);
  });

  it("takes mark, curve and bookkeeping back in one undo", () => {
    const s = setup();
    s.mark({ [s.X]: { vibrato: true } });
    expect(Object.keys(s.project.extension(layersExt).value)).toEqual([s.X]);
    expect(s.project.undo({ author: "you" }).status).toBe("applied");
    expect(same(s.note(s.X).expression, MANUAL)).toBe(true);
    expect(s.project.extension(techniquesExt).value).toEqual({});
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("does not overwrite a curve an agent drew on a marked note; it reports the note as detached", () => {
    const s = setup();
    s.mark({ [s.Y]: { vibrato: true } });
    const receipt = s.project.applyEdits({
      expectedVersion: s.project.overview().version,
      label: "swell",
      author: "agent",
      ops: [{ type: "editNotes", clip: { clipId: s.clip().id }, notes: [{ id: s.Y, expression: SWELL }] }],
    });
    expect(receipt.status).toBe("applied");
    const result = s.mark({ [s.Y]: { vibrato: true }, [s.Z]: { pm: true } });
    expect(same(s.note(s.Y).expression, SWELL)).toBe(true);
    expect(result.detached).toEqual([s.Y]);
    expect(s.note(s.Z).expression?.gain?.[0]).toEqual({ time: 0, value: 1 });
  });

  it("lets go of a detached note once its marks are gone", () => {
    const s = setup();
    s.mark({ [s.Y]: { vibrato: true } });
    s.project.applyEdits({
      expectedVersion: s.project.overview().version,
      label: "swell",
      author: "agent",
      ops: [{ type: "editNotes", clip: { clipId: s.clip().id }, notes: [{ id: s.Y, expression: SWELL }] }],
    });
    s.mark({});
    expect(same(s.note(s.Y).expression, SWELL)).toBe(true);
    expect(s.project.extension(layersExt).value).toEqual({});
  });
});

describe("layerClip, the pure rule", () => {
  const note = (id: string, start: number, expression?: Expression): LayerNote => ({
    id,
    pitch: 60,
    start,
    duration: 2,
    ...(expression ? { expression } : {}),
  });

  it("records the owning clip on every layer", () => {
    const r = layerClip({ clipId: "c1", notes: [note("a", 0)], marks: { a: { bend: 1 } }, layers: {}, beatsPerSecond: BPS });
    expect(r.layers.a.clipId).toBe("c1");
    expect(r.layers.a.manual).toBeNull();
    expect(r.writes.get("a")?.pitch?.at(-1)?.value).toBe(100);
  });

  it("does not touch a record another clip owns", () => {
    const layers = { a: { clipId: "other", manual: null, wrote: "x" } };
    const r = layerClip({ clipId: "c1", notes: [note("a", 0)], marks: { a: { bend: 1 } }, layers, beatsPerSecond: BPS });
    expect(r.writes.size).toBe(0);
    expect(r.layers).toBe(layers);
  });

  it("returns the same layers object when nothing changed", () => {
    const first = layerClip({ clipId: "c1", notes: [note("a", 0)], marks: { a: { bend: 1 } }, layers: {}, beatsPerSecond: BPS });
    const written = [note("a", 0, first.writes.get("a"))];
    const again = layerClip({ clipId: "c1", notes: written, marks: { a: { bend: 1 } }, layers: first.layers, beatsPerSecond: BPS });
    expect(again.writes.size).toBe(0);
    expect(again.layers).toBe(first.layers);
  });

  it("fits a curve to the note: points past the end go, the value at the end stays", () => {
    const long: Expression = {
      pitch: [
        { time: 0, value: 0 },
        { time: 2, value: 100 },
      ],
    };
    expect(fitToDuration(long, 1)).toEqual({
      pitch: [
        { time: 0, value: 0 },
        { time: 1, value: 50 },
      ],
    });
    expect(fitToDuration(long, 2)).toBe(long);
  });

  it("writes a curve that fits a note shorter than the manual curve it keeps", () => {
    const short = { id: "a", pitch: 60, start: 0, duration: 1, expression: MANUAL };
    const r = layerClip({ clipId: "c1", notes: [short], marks: { a: { bend: 2 } }, layers: {}, beatsPerSecond: BPS });
    expect(Math.max(...r.writes.get("a")!.pitch!.map((p) => p.time))).toBeLessThanOrEqual(1);
    expect(r.layers.a.manual).toBe(MANUAL); // the full curve stays as the base
  });

  it("adds pitch and multiplies gain", () => {
    const c = compose(
      { pitch: [{ time: 0, value: 100 }], gain: [{ time: 0, value: 0.5 }] },
      { pitch: [{ time: 0, value: 50 }], gain: [{ time: 0, value: 0.5 }] },
    )!;
    expect(c.pitch).toEqual([{ time: 0, value: 150 }]);
    expect(c.gain).toEqual([{ time: 0, value: 0.25 }]);
  });
});
