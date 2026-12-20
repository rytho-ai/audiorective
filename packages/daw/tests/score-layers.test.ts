import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { layersExt, marksExt, partsExt, syncScore, type MidiProjectClip } from "../src/score";
import { builtinRegistry, evalAt, defineMark, emptyMarks, type Expression, type MarksData } from "@audiorective/score";

const BPS = 1.4;
// A mark of the test's own, to push a velocity past 1.
const loud = defineMark({
  id: "test.loud",
  attachTo: "note",
  data: { type: "object" },
  sound: (c) => new Map(c.instances.map((i) => [i.note, { velocity: 2 }])),
  describe: () => "loud",
});
const ENV = { registry: builtinRegistry().with(loud), beatsPerSecond: BPS };
type NoteMarks = Record<string, Record<string, Record<string, unknown>>>;
const marksOf = (notes: NoteMarks): MarksData => ({ ...emptyMarks(), notes });
const VIBRATO = { "guitar.vibrato": {} };
const BEND2 = { "guitar.bend": { semitones: 2 } };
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

const ACCENT = { accent: {} }; // velocity x 1.2

// X has a hand-drawn pitch curve, Y and Z are plain.
function setup() {
  const project = new Project({ title: "t", bpm: 84, signature: [4, 4] });
  const track = project.addTrack("Guitar", "midi");
  project.extension(partsExt).set({ [track.id]: "guitar" }); // the guitar techniques below are only for parts with a tab staff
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
  const mark = (marks: NoteMarks) =>
    project.edit(
      "mark",
      () => {
        project.extension(marksExt).set(marksOf(marks));
        return syncScore(project, ENV, [clip()]);
      },
      { author: "you" },
    );
  return { project, clip, X, Y, Z, note, mark };
}

describe("curve layering in a Project (the six checks of probe B)", () => {
  it("marking another note leaves a manual curve alone", () => {
    const s = setup();
    s.mark({ [s.Y]: VIBRATO });
    expect(same(s.note(s.X).expression, MANUAL)).toBe(true);
    expect(s.note(s.Y).expression?.pitch?.length).toBeGreaterThan(5);
  });

  it("sounds the manual curve and the mark together", () => {
    const s = setup();
    s.mark({ [s.X]: BEND2 });
    // at 1.5 beats: the bend holds +200 cents and the manual curve has reached -37.5
    expect(evalAt(s.note(s.X).expression?.pitch, 1.5, 0)).toBeCloseTo(162.5, 0);
  });

  it("hands the manual curve back, exactly, when the mark goes", () => {
    const s = setup();
    s.mark({ [s.X]: BEND2 });
    s.mark({});
    expect(same(s.note(s.X).expression, MANUAL)).toBe(true);
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("changes nothing when it runs twice", () => {
    const s = setup();
    s.mark({ [s.Y]: VIBRATO, [s.Z]: { "guitar.pm": {} } });
    const version = s.project.overview().version;
    s.project.edit("again", () => syncScore(s.project, ENV, [s.clip()]), { author: "you" });
    expect(s.project.overview().version).toBe(version);
  });

  it("takes mark, curve and bookkeeping back in one undo", () => {
    const s = setup();
    s.mark({ [s.X]: VIBRATO });
    expect(Object.keys(s.project.extension(layersExt).value)).toEqual([s.X]);
    expect(s.project.undo({ author: "you" }).status).toBe("applied");
    expect(same(s.note(s.X).expression, MANUAL)).toBe(true);
    expect(s.project.extension(marksExt).value.notes).toEqual({});
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("does not overwrite a curve an agent drew on a marked note; it reports the note as detached", () => {
    const s = setup();
    s.mark({ [s.Y]: VIBRATO });
    const receipt = s.project.applyEdits({
      expectedVersion: s.project.overview().version,
      label: "swell",
      author: "agent",
      ops: [{ type: "editNotes", clip: { clipId: s.clip().id }, notes: [{ id: s.Y, expression: SWELL }] }],
    });
    expect(receipt.status).toBe("applied");
    const result = s.mark({ [s.Y]: VIBRATO, [s.Z]: { "guitar.pm": {} } });
    expect(same(s.note(s.Y).expression, SWELL)).toBe(true);
    expect(result.detached).toEqual([s.Y]);
    expect(s.note(s.Z).expression?.gain?.[0]).toEqual({ time: 0, value: 1 });
  });

  it("lets go of a detached note once its marks are gone", () => {
    const s = setup();
    s.mark({ [s.Y]: VIBRATO });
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

// ---------------------------------------------------------------- velocity, the same six checks (plus letting go)

/** X, Y, Z carry velocities 0.5, 0.6 and 0.8, so a scaled note shows up clearly. */
function velocitySetup() {
  const project = new Project({ title: "t", bpm: 84, signature: [4, 4] });
  const track = project.addTrack("Part", "midi");
  project.extension(partsExt).set({ [track.id]: "guitar" }); // the palm mute below is a guitar technique
  project.addMidiClip(
    track.id,
    {
      duration: 8,
      notes: [
        { pitch: 60, velocity: 0.5, start: 0, duration: 2 },
        { pitch: 62, velocity: 0.6, start: 2, duration: 2 },
        { pitch: 64, velocity: 0.8, start: 4, duration: 2 },
      ],
    },
    0,
  );
  project.clearHistory();
  const clip = () => project.tracks[0].clips[0] as MidiProjectClip;
  const [X, Y, Z] = clip().midi.notes.value.map((n) => n.id);
  const note = (id: string) => clip().midi.notes.value.find((n) => n.id === id)!;
  const mark = (marks: NoteMarks) =>
    project.edit(
      "mark",
      () => {
        project.extension(marksExt).set(marksOf(marks));
        return syncScore(project, ENV, [clip()]);
      },
      { author: "you" },
    );
  const setVelocity = (id: string, velocity: number) =>
    project.applyEdits({
      expectedVersion: project.overview().version,
      label: "velocity",
      author: "agent",
      ops: [{ type: "editNotes", clip: { clipId: clip().id }, notes: [{ id, velocity }] }],
    });
  return { project, clip, X, Y, Z, note, mark, setVelocity };
}

describe("velocity layering in a Project (probe B's checks, repeated for velocity)", () => {
  it("marking one note leaves every other velocity alone", () => {
    const s = velocitySetup();
    s.mark({ [s.Y]: ACCENT });
    expect(s.note(s.X).velocity).toBe(0.5);
    expect(s.note(s.Z).velocity).toBe(0.8);
    expect(s.note(s.Y).velocity).toBeCloseTo(0.72, 4); // 0.6 x 1.2
    expect(s.project.extension(layersExt).value[s.Y].velocity).toEqual({ base: 0.6, wrote: 0.72 });
  });

  it("writes the base times the mark's multiplier, clamped to 1", () => {
    const s = velocitySetup();
    s.mark({ [s.Z]: ACCENT, [s.X]: ACCENT });
    expect(s.note(s.X).velocity).toBeCloseTo(0.6, 4);
    expect(s.note(s.Z).velocity).toBe(0.96);
    s.mark({ [s.Z]: { accent: {}, "test.loud": {} } });
    expect(s.note(s.Z).velocity).toBe(1); // 0.8 x 1.2 x 2 = 1.92 -> 1
  });

  it("hands the base velocity back, exactly, when the mark goes", () => {
    const s = velocitySetup();
    s.mark({ [s.X]: ACCENT });
    s.mark({});
    expect(s.note(s.X).velocity).toBe(0.5);
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("changes nothing when it runs twice", () => {
    const s = velocitySetup();
    s.mark({ [s.Y]: ACCENT, [s.Z]: { "test.loud": {} } });
    const version = s.project.overview().version;
    s.project.edit("again", () => syncScore(s.project, ENV, [s.clip()]), { author: "you" });
    expect(s.project.overview().version).toBe(version);
  });

  it("takes mark, velocity and bookkeeping back in one undo", () => {
    const s = velocitySetup();
    s.mark({ [s.X]: ACCENT });
    expect(s.note(s.X).velocity).toBeCloseTo(0.6, 4);
    expect(s.project.undo({ author: "you" }).status).toBe("applied");
    expect(s.note(s.X).velocity).toBe(0.5);
    expect(s.project.extension(marksExt).value.notes).toEqual({});
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("does not overwrite a velocity an agent set on a marked note; it reports the note as detached", () => {
    const s = velocitySetup();
    s.mark({ [s.Y]: ACCENT });
    expect(s.setVelocity(s.Y, 0.3).status).toBe("applied");
    const result = s.mark({ [s.Y]: ACCENT, [s.Z]: ACCENT });
    expect(s.note(s.Y).velocity).toBe(0.3);
    expect(result.detached).toEqual([s.Y]);
    expect(s.note(s.Z).velocity).toBe(0.96);
  });

  it("lets go of a detached note once its marks are gone", () => {
    const s = velocitySetup();
    s.mark({ [s.Y]: ACCENT });
    s.setVelocity(s.Y, 0.3);
    s.mark({});
    expect(s.note(s.Y).velocity).toBe(0.3);
    expect(s.project.extension(layersExt).value).toEqual({});
  });

  it("manages curve and velocity independently on one note", () => {
    const s = velocitySetup();
    s.mark({ [s.Y]: { accent: {}, "guitar.pm": {} } });
    const record = s.project.extension(layersExt).value[s.Y];
    expect(record.curve).toBeDefined();
    expect(record.velocity).toBeDefined();
    s.setVelocity(s.Y, 0.3); // velocity changed by someone else; the curve is still ours
    const result = s.mark({ [s.Y]: { accent: {}, "guitar.pm": {} }, [s.Z]: ACCENT });
    expect(result.detached).toEqual([s.Y]);
    s.mark({ [s.Y]: { staccato: {} } });
    expect(s.note(s.Y).velocity).toBe(0.3);
    expect(s.note(s.Y).expression?.gain?.at(-1)?.value).toBe(0); // staccato's curve replaced the palm mute's
  });
});
