import { describe, expect, it } from "vitest";
import type { Project } from "@audiorective/daw/project";
import { appRegistry } from "../src/app-marks";
import { readOperation, readParts, readRepeats, repeatsExt, setRepeatOperation, trimRepeatMarks } from "@audiorective/daw/score";
import { problemText, PROBLEM_CODES } from "../src/repeat-text";
import { createScore } from "../src/templates";
import { BPS } from "./helpers";

const ENV = { registry: appRegistry(), beatsPerSecond: BPS };
const waltz = () => {
  const { project } = createScore("waltz");
  project.operations.register(setRepeatOperation());
  project.operations.register(readOperation(() => ENV));
  return project;
};
const call = (project: Project, args: object, author = "agent") => project.operations.call("score.setRepeat", args as never, { author });
const human = (order: number[]) => order.map((i) => i + 1);

describe("score.setRepeat", () => {
  it("counts measures from 1, is one undo step by the caller, and reports the order length", () => {
    const { project } = createScore("piano");
    project.operations.register(setRepeatOperation());
    const first = call(project, { measure: 1, marks: { startRepeat: true } }) as { order: number; problems: string[] };
    expect(first.order).toBe(8); // a start repeat with no end repeat plays straight
    const second = call(project, { measure: 4, marks: { endRepeat: { times: 2 } } }) as { order: number };
    expect(second.order).toBe(12); // 1-4 twice, then 5-8
    expect(project.extension(repeatsExt).value).toEqual({ 0: { startRepeat: true }, 3: { endRepeat: { times: 2 } } });
    expect(project.cells.historyEntries.value.filter((e) => e.side === "undo" && e.author === "agent")).toHaveLength(2);
    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(project.extension(repeatsExt).value).toEqual({ 0: { startRepeat: true } });
    call(project, { measure: 1, clear: true });
    expect(project.extension(repeatsExt).value).toEqual({});
  });

  it("stores a structure that cannot play and says what is wrong, instead of guessing", () => {
    const { project } = createScore("piano");
    project.operations.register(setRepeatOperation());
    const r = call(project, { measure: 6, marks: { jump: "ds" } }) as { order: number; problems: string[] };
    expect(r.problems).toEqual(["segno-missing"]);
    expect(r.order).toBe(8);
    expect(project.extension(repeatsExt).value).toEqual({ 5: { jump: "ds" } });
    const plan = readRepeats(project);
    expect(human(plan.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(plan.problems.map((p) => [p.measure, p.code])).toEqual([[5, "segno-missing"]]);
  });

  it("refuses a measure the piece lacks and marks that are not marks, and changes nothing", () => {
    const project = waltz();
    const version = project.overview().version;
    expect(() => call(project, { measure: 9, marks: {} })).toThrow(/measures 1 to 8/);
    expect(() => call(project, { measure: 0, marks: {} })).toThrow(/at least 1|outside/);
    expect(() => call(project, { measure: 2, marks: { bounce: true } })).toThrow(/bounce/);
    expect(() => call(project, { measure: 2 })).toThrow(/Give marks/);
    expect(project.overview().version).toBe(version);
  });

  it("drops marks past the end after a bar is removed", () => {
    const project = waltz();
    const [part] = readParts(project);
    project.edit("remove bars", () => {
      project.resizeClip(part.clipId, { end: 15 }); // five bars of 3/4
      trimRepeatMarks(project);
    });
    expect(Object.keys(project.extension(repeatsExt).value)).toEqual(["0", "3", "4"]);
    project.edit("remove more", () => {
      project.resizeClip(part.clipId, { end: 12 });
      trimRepeatMarks(project);
    });
    expect(Object.keys(project.extension(repeatsExt).value)).toEqual(["0", "3"]);
  });
});

describe("score.read and the templates", () => {
  it("the waltz repeats bars 1-3 with a first and a second ending", () => {
    const project = waltz();
    const plan = readRepeats(project);
    expect(human(plan.order)).toEqual([1, 2, 3, 4, 1, 2, 3, 5, 6, 7, 8]);
    expect(plan.problems).toEqual([]);
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain("Repeats: m1 start repeat; m4 ending 1, end repeat x2; m5 ending 2.");
    expect(text).toContain("Playback order: 11 measures: 1 2 3 4 1 2 3 5 6 7 8.");
    expect(text).not.toContain("Repeat problems");
  });

  it("the D.S. al Coda template jumps back to the Segno and leaves at To Coda", () => {
    const { project } = createScore("dscoda");
    expect(human(readRepeats(project).order)).toEqual([1, 2, 3, 4, 5, 6, 2, 3, 4, 7, 8]);
  });

  it("score.read lists the problems of a broken structure and says nothing for a score without marks", () => {
    const project = waltz();
    call(project, { measure: 8, marks: { jump: "dcAlFine" } });
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain("Repeat problems: m8 fine-missing.");
    const { project: plain } = createScore("piano");
    plain.operations.register(readOperation(() => ENV));
    expect(plain.operations.call("score.read", {}) as string).not.toMatch(/Repeats:|Playback order/);
  });
});

describe("the words for a problem", () => {
  it("every problem code has a sentence in Traditional Chinese that names the measure from 1", () => {
    expect(PROBLEM_CODES.length).toBeGreaterThanOrEqual(28);
    for (const code of PROBLEM_CODES) {
      const text = problemText({ measure: 5, code, message: "" });
      expect(text.startsWith("第 6 小節：")).toBe(true);
      expect(text).toMatch(/[一-鿿]/);
    }
    expect(problemText({ measure: -1, code: "bad-measure-key", message: "" })).not.toContain("第 0");
  });
});
