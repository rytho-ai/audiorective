import { describe, expect, it } from "vitest";
import { Project } from "@audiorective/daw/project";
import { syncExpressions, techniqueOperation, techniquesExt, type MidiProjectClip } from "../src/binding";
import { expressionFor } from "../src/score/technique";

const BPS = 84 / 60;
const n = (pitch: number, start: number, duration: number) => ({ id: `${pitch}@${start}`, pitch, start, duration });
const at = (points: readonly { time: number; value: number }[] | undefined, t: number) => {
  if (!points) return undefined;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].time <= t) {
      const a = points[i];
      const b = points[i + 1];
      return b ? a.value + ((t - a.time) / (b.time - a.time)) * (b.value - a.value) : a.value;
    }
  }
  return points[0].value;
};

describe("expressionFor", () => {
  it("gives nothing for an unmarked note", () => {
    expect(expressionFor(n(60, 0, 1), undefined, undefined, false, BPS)).toBeUndefined();
  });

  it("bends up a half or whole tone by a quarter beat and holds", () => {
    const e = expressionFor(n(60, 0, 1), { bend: 2 }, undefined, false, BPS)!;
    expect(at(e.pitch, 0)).toBe(0);
    expect(at(e.pitch, 0.25)).toBe(200);
    expect(at(e.pitch, 1)).toBe(200);
    expect(at(expressionFor(n(60, 0, 1), { bend: 1 }, undefined, false, BPS)!.pitch, 0.5)).toBe(100);
  });

  it("slides into the next note late in the note", () => {
    const e = expressionFor(n(60, 0, 1), { slide: true }, n(63, 1, 1), false, BPS)!;
    expect(at(e.pitch, 0.5)).toBe(0);
    expect(at(e.pitch, 0.95)).toBe(300);
    // no next note, or one that starts before this one ends: no slide
    expect(expressionFor(n(60, 0, 1), { slide: true }, undefined, false, BPS)).toBeUndefined();
    expect(expressionFor(n(60, 0, 1), { slide: true }, n(63, 0.5, 1), false, BPS)).toBeUndefined();
  });

  it("adds vibrato of about ±35 cents at about 5.5 Hz after the attack", () => {
    const e = expressionFor(n(60, 0, 2), { vibrato: true }, undefined, false, BPS)!;
    const values = e.pitch!.map((p) => p.value);
    expect(Math.max(...values)).toBeGreaterThanOrEqual(34);
    expect(Math.min(...values)).toBeLessThanOrEqual(-34);
    // crossings of zero going up, per second
    const ups = e.pitch!.filter((p, i, a) => i > 0 && a[i - 1].value < 0 && p.value >= 0).length;
    const seconds = (2 - 0.2) / BPS;
    expect(ups / seconds).toBeGreaterThan(4.5);
    expect(ups / seconds).toBeLessThan(6.5);
  });

  it("rides vibrato on top of a bend", () => {
    const e = expressionFor(n(60, 0, 2), { bend: 2, vibrato: true }, undefined, false, BPS)!;
    const late = e.pitch!.filter((p) => p.time > 0.5).map((p) => p.value);
    expect(Math.min(...late)).toBeGreaterThan(150);
    expect(Math.max(...late)).toBeLessThan(250);
  });

  it("damps a palm-muted note and softens a hammer-on landing", () => {
    const pm = expressionFor(n(60, 0, 1), { pm: true }, undefined, false, BPS)!;
    expect(at(pm.gain, 0)).toBe(1);
    expect(at(pm.gain, 0.3)).toBeCloseTo(0.08);
    const landed = expressionFor(n(60, 0, 1), undefined, undefined, true, BPS)!;
    expect(at(landed.gain, 0)).toBe(0.55);
    expect(landed.pitch).toBeUndefined();
  });
});

function guitarProject() {
  const project = new Project({ title: "t", bpm: 84, signature: [4, 4] });
  const track = project.addTrack("Guitar", "midi");
  project.addMidiClip(
    track.id,
    {
      duration: 4,
      notes: [
        { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
        { pitch: 62, velocity: 0.8, start: 1, duration: 1 },
        { pitch: 64, velocity: 0.8, start: 2, duration: 2 },
      ],
    },
    0,
  );
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  project.clearHistory();
  return { project, clip, ids: clip.midi.notes.value.map((x) => x.id) };
}

describe("syncExpressions", () => {
  it("writes curves for marked notes, the legato landing and clears them again", () => {
    const { project, clip, ids } = guitarProject();
    syncExpressions(project, clip, { [ids[0]]: { legato: true }, [ids[2]]: { bend: 1 } }, BPS);
    const after = clip.midi.notes.value;
    expect(after[0].expression).toBeUndefined(); // the hammer-on itself is not changed
    expect(after[1].expression?.gain?.[0]).toEqual({ time: 0, value: 0.55 }); // the note it lands on
    expect(after[2].expression?.pitch?.at(-1)?.value).toBe(100);
    syncExpressions(project, clip, {}, BPS);
    expect(clip.midi.notes.value.every((x) => x.expression === undefined)).toBe(true);
  });
});

describe("score.setTechniques operation", () => {
  it("marks notes as one undo step by the caller and undo takes the sound back too", () => {
    const { project, clip, ids } = guitarProject();
    const clips = () => [project.tracks[0].clips[0] as MidiProjectClip];
    project.operations.register(techniqueOperation(clips, () => BPS));
    expect(project.operations.list().map((o) => o.name)).toContain("score.setTechniques");

    project.operations.call("score.setTechniques", { noteIds: [ids[2]], technique: { vibrato: true } }, { author: "agent" });
    expect(project.extension(techniquesExt).value[ids[2]]).toEqual({ vibrato: true });
    expect(clip.midi.notes.value[2].expression?.pitch?.length).toBeGreaterThan(5);
    expect(project.cells.historyEntries.value.map((e) => [e.author, e.side])).toEqual([["agent", "undo"]]);

    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(project.extension(techniquesExt).value[ids[2]]).toBeUndefined();
    expect(clip.midi.notes.value[2].expression).toBeUndefined();
  });

  it("clears marks with an empty technique and rejects malformed arguments", () => {
    const { project, ids } = guitarProject();
    project.operations.register(
      techniqueOperation(
        () => [project.tracks[0].clips[0] as MidiProjectClip],
        () => BPS,
      ),
    );
    project.operations.call("score.setTechniques", { noteIds: [ids[0]], technique: { pm: true } });
    project.operations.call("score.setTechniques", { noteIds: [ids[0]], technique: {} });
    expect(project.extension(techniquesExt).value).toEqual({});
    expect(() => project.operations.call("score.setTechniques", { noteIds: [ids[0]], technique: { bend: 3 } })).toThrow(RangeError);
  });
});
