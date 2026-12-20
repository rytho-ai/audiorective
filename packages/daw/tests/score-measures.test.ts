/** `score.setMeasureCount`: grow and shrink every part in one undo step, trimming what points past the end. */
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { measureCount, partsExt, repeatsExt, setMeasureCountOperation, setRepeatOperation, setTimeSignatureOperation } from "../src/score";

function twoParts() {
  const p = new Project({ title: "Piece", bpm: 120, signature: [4, 4] });
  const a = p.addTrack("Piano", "midi");
  const b = p.addTrack("Bass", "midi");
  p.addMidiClip(a.id, { duration: 32, notes: [{ pitch: 60, velocity: 0.8, start: 0, duration: 1 }] }, 0);
  p.addMidiClip(b.id, { duration: 32, notes: [] }, 0);
  p.extension(partsExt).set({ [a.id]: "piano", [b.id]: "bass" });
  p.operations.register(setMeasureCountOperation());
  p.operations.register(setRepeatOperation());
  p.operations.register(setTimeSignatureOperation());
  p.clearHistory();
  return p;
}
const lengths = (p: Project) => p.tracks.flatMap((t) => t.clips.map((c) => c.duration));

describe("score.setMeasureCount", () => {
  it("grows every part from 8 to 24 measures in one undo step, and undo puts the length back", () => {
    const p = twoParts();
    expect(p.operations.call("score.setMeasureCount", { count: 24 }, { author: "agent" })).toEqual({ measures: 24, endBeat: 96 });
    expect(measureCount(p)).toBe(24);
    expect(lengths(p)).toEqual([96, 96]);
    expect(p.cells.historyEntries.value.filter((e) => e.side === "undo")).toHaveLength(1);
    expect(p.undo({ author: "agent" }).status).toBe("applied");
    expect(lengths(p)).toEqual([32, 32]);
  });

  it("shrinks, dropping repeat marks and meter changes past the new end", () => {
    const p = twoParts();
    p.operations.call("score.setRepeat", { measure: 7, marks: { endRepeat: { times: 2 } } });
    p.operations.call("score.setTimeSignature", { numerator: 3, denominator: 4, fromMeasure: 6 });
    const before = measureCount(p);
    p.operations.call("score.setMeasureCount", { count: 4 }, { author: "agent" });
    expect(measureCount(p)).toBe(4);
    expect(before).toBeGreaterThan(4);
    expect(p.extension(repeatsExt).value).toEqual({});
    expect(p.meterMap.changes).toEqual([]);
    expect(p.undo({ author: "agent" }).status).toBe("applied");
    expect(measureCount(p)).toBe(before);
    expect(Object.keys(p.extension(repeatsExt).value)).toEqual(["6"]);
  });

  it("new measures repeat the last measure's signature, and a bad count names the range with an example", () => {
    const p = twoParts();
    p.operations.call("score.setTimeSignature", { numerator: 3, denominator: 4 });
    p.operations.call("score.setMeasureCount", { count: 12 });
    expect(lengths(p)).toEqual([36, 36]);
    expect(() => p.operations.call("score.setMeasureCount", { count: 0 })).toThrow(/at least 1/);
    expect(() => p.operations.call("score.setMeasureCount", { count: 600 })).toThrow(/at most 512/);
  });
});
