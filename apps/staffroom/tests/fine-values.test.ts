import { describe, expect, it } from "vitest";
import { measureMapOf, readOperation, readParts, writeRangeOperation } from "@audiorective/daw/score";
import { builtinRegistry, planRange } from "@audiorective/score";
import { createScore } from "../src/templates";

describe("32nd and 64th notes through score.read and score.writeRange", () => {
  const setup = () => {
    const { project } = createScore("piano");
    const env = () => ({ registry: builtinRegistry(), beatsPerSecond: 2 });
    project.operations.register(readOperation(env));
    project.operations.register(writeRangeOperation(env));
    return project;
  };
  it("reads them as 32 and 64 tokens, dotted and triplet members included", () => {
    const project = setup();
    const p = readParts(project)[0];
    project.operations.call("score.writeRange", {
      clipId: p.clipId,
      from: 0,
      to: 4,
      notes: [
        { pitch: 72, start: 0, duration: 0.125 },
        { pitch: 74, start: 0.125, duration: 0.0625 },
        { pitch: 76, start: 0.1875, duration: 0.0625 },
        { pitch: 77, start: 0.25, duration: 0.1875 },
        { pitch: 79, start: 0.4375, duration: 0.0625 },
        { pitch: 60, start: 1, duration: 1 / 12 },
        { pitch: 62, start: 1 + 1 / 12, duration: 1 / 12 },
        { pitch: 64, start: 1 + 2 / 12, duration: 1 / 12 },
      ],
    });
    const text = project.operations.call("score.read", { clipId: p.clipId }) as string;
    expect(text).toContain("w h q e s 32 64");
    const right = text.split("\n").find((l) => l.startsWith("piano-right m1:"))!;
    expect(right).toMatch(/C5 32 @\S+ \| D5 64 @\S+ \| E5 64 @\S+ \| F5 32\. @\S+ \| G5 64 @\S+/);
    expect(right).toMatch(/C4 32t @\S+ \| D4 32t @\S+ \| E4 32t @\S+/);
  });
  it("matches a rewrite of 64th notes to the stored notes, so they stay the same notes", () => {
    const old = [0, 1, 2, 3].map((i) => ({ id: `a${i}`, pitch: 60, start: i / 16, duration: 1 / 16 }));
    const plan = planRange(
      old,
      0,
      1,
      [0, 1, 2, 3].map((i) => ({ pitch: 60, start: i / 16 + 0.001, duration: 1 / 16 })),
    );
    expect(plan.keep.map((k) => k.id)).toEqual(["a0", "a1", "a2", "a3"]);
    expect(plan.add).toEqual([]);
    expect(plan.remove).toEqual([]);
  });
  it("lays the Project's notes out on the measure map", () => {
    const project = setup();
    const p = readParts(project)[0];
    project.operations.call("score.writeRange", { clipId: p.clipId, from: 0, to: 4, notes: [{ pitch: 72, start: 0.0625, duration: 0.0625 }] });
    const clip = project.tracks.find((t) => t.id === p.trackId)!.clips.find((c) => c.id === p.clipId)!;
    expect(clip.kind).toBe("midi");
    expect(measureMapOf(project).measures[0].ticks).toBe(192);
  });
});
