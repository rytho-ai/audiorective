import { describe, expect, it } from "vitest";
import { measureMapOf, midiClip, readOperation, readParts, writeRangeOperation } from "@audiorective/daw/score";
import { builtinRegistry, layoutStaff, planRange } from "@audiorective/score";
import { createScore } from "../src/templates";

const T = 1 / 3;

describe("triplets through score.read and score.writeRange", () => {
  const setup = () => {
    const { project } = createScore("piano");
    const env = () => ({ registry: builtinRegistry(), beatsPerSecond: 2 });
    project.operations.register(readOperation(env));
    project.operations.register(writeRangeOperation(env));
    return project;
  };
  const triplet = (pitch: number) => [0, 1, 2].map((i) => ({ pitch: pitch + i, start: 1 + i * T, duration: T }));

  it("marks triplet members with a t after the value", () => {
    const project = setup();
    const part = readParts(project)[0];
    project.operations.call("score.writeRange", {
      clipId: part.clipId,
      from: 0,
      to: 4,
      notes: [{ pitch: 72, start: 0, duration: 1 }, ...triplet(72), { pitch: 79, start: 2, duration: 2 }],
    });
    const text = project.operations.call("score.read", { clipId: part.clipId }) as string;
    expect(text).toContain('"t" after the value a triplet member');
    const line = text.split("\n").find((l) => l.startsWith("piano-right m1:"))!;
    expect(line).toMatch(/^piano-right m1: C5 q @\S+ \| C5 et @\S+ \| C#5 et @\S+ \| D5 et @\S+ \| G5 h @\S+$/);
  });

  it("reads a quarter triplet, and a rest in a triplet, with their own markers", () => {
    const project = setup();
    const part = readParts(project)[0];
    project.operations.call("score.writeRange", {
      clipId: part.clipId,
      from: 0,
      to: 4,
      notes: [
        { pitch: 72, start: 0, duration: 2 * T },
        { pitch: 74, start: 4 * T, duration: 2 * T },
      ],
    });
    const line = (project.operations.call("score.read", { clipId: part.clipId }) as string).split("\n").find((l) => l.startsWith("piano-right m1:"))!;
    expect(line).toMatch(/^piano-right m1: C5 qt @\S+ \| r qt \| D5 qt @\S+ \| r h/);
  });

  it("matches a rewrite of triplet notes to the stored notes, so they stay the same notes", () => {
    const project = setup();
    const part = readParts(project)[0];
    const clip = midiClip(project, part.clipId)!;
    project.operations.call("score.writeRange", { clipId: part.clipId, from: 0, to: 4, notes: triplet(72) });
    const ids = clip.midi.notes.value.filter((n) => n.start >= 1 && n.start < 2).map((n) => n.id);
    expect(ids).toHaveLength(3);
    // the agent writes thirds as decimals, and changes the last pitch and the first length
    const again = project.operations.call("score.writeRange", {
      clipId: part.clipId,
      from: 0,
      to: 4,
      notes: [
        { pitch: 72, start: 1, duration: 0.6667 },
        { pitch: 73, start: 1.3333, duration: 0.3333 },
        { pitch: 79, start: 1.6667, duration: 0.3333 },
      ],
    }) as { kept: number; added: number; removed: number };
    expect(again).toMatchObject({ kept: 3, added: 0, removed: 0 });
    expect(clip.midi.notes.value.filter((n) => ids.includes(n.id)).map((n) => n.pitch)).toEqual([72, 73, 79]);
  });

  it("plans a range rewrite by ticks: thirds written as decimals are the same place", () => {
    const old = [{ id: "a", pitch: 60, start: 1 + T, duration: T }];
    expect(planRange(old, 0, 4, [{ pitch: 60, start: 1.3333, duration: 0.3333 }])).toMatchObject({
      keep: [{ id: "a", changed: false }],
      add: [],
      remove: [],
    });
    expect(planRange(old, 0, 4, [{ pitch: 60, start: 1.3333 + 0.05, duration: T }]).remove).toEqual(["a"]);
  });

  it("lays the Project's triplet notes out in the measure map", () => {
    const project = setup();
    const part = readParts(project)[0];
    project.operations.call("score.writeRange", { clipId: part.clipId, from: 0, to: 4, notes: triplet(72) });
    const clip = midiClip(project, part.clipId)!;
    const starts = layoutStaff(
      clip.midi.notes.value.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, duration: n.duration })),
      measureMapOf(project),
      {},
    )[0].filter((e) => e.tuplet);
    expect(starts.map((e) => e.start)).toEqual([48, 64, 80]);
  });
});
