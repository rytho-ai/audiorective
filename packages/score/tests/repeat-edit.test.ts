import { describe, expect, it } from "vitest";
import { checkMeasureMarks, describeRepeats, trimRepeats, withMeasureMarks } from "../src/repeat-edit";

describe("the marks of a measure", () => {
  it("accepts every mark and rejects what is not one", () => {
    expect(
      checkMeasureMarks({ startRepeat: true, endRepeat: { times: 3 }, volta: { passes: [1, 2], measures: 2 }, jump: "dsAlCoda", segno: true }),
    ).toBeNull();
    expect(checkMeasureMarks({})).toBeNull();
    expect(checkMeasureMarks({ repeat: true })).toMatch(/unknown mark "repeat"/);
    expect(checkMeasureMarks({ startRepeat: "yes" })).toMatch(/true or false/);
    expect(checkMeasureMarks({ endRepeat: { times: 1 } })).toMatch(/2 to/);
    expect(checkMeasureMarks({ endRepeat: { count: 2 } })).toMatch(/unknown property/);
    expect(checkMeasureMarks({ volta: { passes: [] } })).toMatch(/pass numbers/);
    expect(checkMeasureMarks({ volta: { passes: [1], measures: 0 } })).toMatch(/at least 1/);
    expect(checkMeasureMarks({ jump: "goto" })).toMatch(/one of/);
    expect(checkMeasureMarks([])).toMatch(/object/);
  });

  it("sets, replaces and clears one measure and leaves the others alone", () => {
    const a = withMeasureMarks({}, 2, { startRepeat: true });
    expect(a).toEqual({ 2: { startRepeat: true } });
    const b = withMeasureMarks(a, 5, { segno: true });
    expect(withMeasureMarks(b, 2, { fine: true })).toEqual({ 2: { fine: true }, 5: { segno: true } });
    expect(withMeasureMarks(b, 2, null)).toEqual({ 5: { segno: true } });
    expect(withMeasureMarks(b, 5, { segno: false })).toEqual({ 2: { startRepeat: true } });
  });

  it("trims marks past the end of the piece and cuts a volta that runs over", () => {
    const marks = { 1: { volta: { passes: [1], measures: 4 } }, 6: { fine: true } };
    expect(trimRepeats(marks, 4)).toEqual({ 1: { volta: { passes: [1], measures: 3 } } });
    expect(trimRepeats(marks, 8)).toBe(marks);
  });

  it("says nothing for a score without repeat marks", () => {
    expect(describeRepeats({}, 8)).toEqual([]);
  });
});
