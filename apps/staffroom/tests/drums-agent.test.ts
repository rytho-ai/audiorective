/** What an agent sees and does on a drum part: `score.read` names the pieces, `score.writeRange` takes MIDI keys, `score.writeDrumPattern` takes a pattern. */
import { describe, expect, it } from "vitest";
import {
  marksExt,
  midiClip,
  readOperation,
  readParts,
  setMark,
  writeDrumPatternOperation,
  writeRangeOperation,
  type WriteDrumPatternResult,
} from "@audiorective/daw/score";
import { builtinRegistry } from "@audiorective/score";
import { createScore } from "../src/templates";
import { instrumentName } from "../src/names";

const ENV = { registry: builtinRegistry(), beatsPerSecond: 112 / 60, instrumentName };

function setup() {
  const project = createScore("rock").project;
  project.operations.register(readOperation(() => ENV));
  project.operations.register(writeRangeOperation(() => ENV));
  project.operations.register(writeDrumPatternOperation(() => ENV));
  const part = readParts(project).find((p) => p.instrument === "drums")!;
  const read = () => project.operations.call("score.read", { clipId: part.clipId }) as string;
  const pattern = (args: { fromMeasure: number; pattern: string; cell?: "8" | "16" | "8t" | "16t"; repeat?: number }, author = "agent") =>
    project.operations.call("score.writeDrumPattern", { clipId: part.clipId, ...args }, { author }) as WriteDrumPatternResult;
  const notes = () => midiClip(project, part.clipId)!.midi.notes.value;
  return { project, part, read, pattern, notes };
}
const line = (text: string, m: number, voice: "up" | "down") => text.split("\n").find((l) => l.startsWith(`drums m${m} ${voice}:`));

const strip = (l: string | undefined) => (l ?? "").replace(/ @[\w,-]+/g, "");

describe("score.read on a drum part", () => {
  it("names the kit pieces in two voices, with note ids, and says what the pieces are", () => {
    const { read } = setup();
    const text = read();
    expect(text).toContain("Part 鼓組 (drums)");
    expect(text).toContain("Drum parts name each hit by its kit piece, not a pitch");
    expect(text).toContain("bd 36/35 bass drum");
    expect(text).toContain("score.writeDrumPattern");
    expect(strip(line(text, 1, "up"))).toBe("drums m1 up: cr e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e");
    expect(strip(line(text, 1, "down"))).toBe("drums m1 down: bd q | r q | bd q | r q");
    expect(line(text, 1, "up")).toMatch(/@note-\d+,note-\d+ \|/); // a chord lists the id of each piece
    // the fill in bar 8: a run of sixteenths on the toms
    expect(strip(line(text, 8, "up"))).toBe(
      "drums m8 up: hh e | hh e | hh+sd e | hh+sd e | ht s | ht s | ht s | ht s | hft s | hft s | lft s | lft s",
    );
  });

  it("shows an accent on a hit in braces", () => {
    const { project, part, read, notes } = setup();
    const snare = notes().find((n) => n.pitch === 38)!;
    setMark(project, [midiClip(project, part.clipId)!], ENV, { mark: "accent", noteIds: [snare.id], data: {} });
    expect(read()).toMatch(/hh\+sd e \{accent\} @/);
  });

  it("says when a key is not in the drum map", () => {
    const { project, part, read } = setup();
    project.operations.call(
      "score.writeRange",
      { clipId: part.clipId, from: 0, to: 4, notes: [{ pitch: 20, start: 0, duration: 1 }] },
      { author: "agent" },
    );
    const text = read();
    expect(strip(line(text, 1, "up"))).toBe("drums m1 up: unknown q | r q | r h");
    expect(text).toContain('drums: MIDI keys 20 are not in the drum map (drawn on the middle line as "unknown").');
  });
});

describe("score.writeDrumPattern", () => {
  it("writes a pattern into the measures asked for and leaves the others alone", () => {
    const { read, pattern, notes } = setup();
    const before = notes().length;
    const result = pattern({ fromMeasure: 2, pattern: "hh: xxxxxxxx | sd: ..x...x. | bd: x.x.x.x.", repeat: 2 });
    expect(result.measures).toEqual({ from: 2, to: 3 });
    const text = read();
    expect(strip(line(text, 2, "up"))).toBe("drums m2 up: hh e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e");
    expect(strip(line(text, 2, "down"))).toBe("drums m2 down: bd q | bd q | bd q | bd q");
    expect(strip(line(text, 3, "down"))).toBe("drums m3 down: bd q | bd q | bd q | bd q");
    expect(strip(line(text, 1, "down"))).toBe("drums m1 down: bd q | r q | bd q | r q");
    expect(strip(line(text, 4, "down"))).toBe("drums m4 down: bd q | r q | bd q | r q");
    expect(notes().length).toBe(before + 4); // bars 2 and 3 each gain two bass drum hits
  });

  it("is one undo step for the agent, and undoing it puts the old notes back", () => {
    const { project, read, pattern, notes } = setup();
    const before = read();
    const count = notes().length;
    pattern({ fromMeasure: 5, pattern: "cr: x....... | sd: xxxx....", repeat: 2 });
    expect(notes().length).not.toBe(count);
    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(read()).toBe(before);
    expect(project.undo({ author: "agent" }).status).not.toBe("applied"); // one step only: nothing more of the agent's to undo
  });

  it("keeps a hit, and its marks, when the same pattern is written again", () => {
    const { project, part, pattern, notes } = setup();
    pattern({ fromMeasure: 2, pattern: "hh: xxxxxxxx | sd: ..x...x. | bd: x...x..." });
    const snare = notes().find((n) => n.pitch === 38 && n.start === 4 + 1)!;
    setMark(project, [midiClip(project, part.clipId)!], ENV, { mark: "accent", noteIds: [snare.id], data: {} });
    const result = pattern({ fromMeasure: 2, pattern: "hh: xxxxxxxx | sd: ..x...x. | bd: x...x..." });
    expect(result.removed).toBe(0);
    expect(result.added).toBe(0);
    expect(notes().some((n) => n.id === snare.id)).toBe(true);
    expect(project.extension(marksExt).value.notes[snare.id]?.accent).toBeDefined();
  });

  it("writes sixteenths and eighth triplets with the cell size", () => {
    const { read, pattern } = setup();
    pattern({ fromMeasure: 1, pattern: "hh: xxxxxxxxxxxxxxxx | bd: x.......x.......", cell: "16" });
    expect(strip(line(read(), 1, "up"))).toBe(`drums m1 up: ${Array(16).fill("hh s").join(" | ")}`);
    pattern({ fromMeasure: 1, pattern: "hh: xxxxxxxxxxxx | sd: ......x.....", cell: "8t" });
    expect(strip(line(read(), 1, "up"))).toContain("hh+sd et");
  });

  it("refuses with a sentence an agent can act on", () => {
    const { project, pattern, part } = setup();
    expect(() => pattern({ fromMeasure: 8, pattern: "hh: xxxxxxxxxxxxxxxx" })).toThrow(
      /needs 2 measures from measure 8 but the score ends at measure 8/,
    );
    expect(() => pattern({ fromMeasure: 9, pattern: "hh: x" })).toThrow(/measures count from 1 to 8/);
    expect(() => pattern({ fromMeasure: 1, pattern: "zz: x" })).toThrow(/Unknown drum piece "zz"/);
    expect(() => pattern({ fromMeasure: 1, pattern: "hh: xo" })).toThrow(/use "x" or "\."/);
    const guitar = readParts(project)[1];
    expect(() => project.operations.call("score.writeDrumPattern", { clipId: guitar.clipId, fromMeasure: 1, pattern: "hh: x" })).toThrow(
      /not a drum part/,
    );
    expect(part.instrument).toBe("drums");
  });

  it("is refused where the meter changes inside the pattern", () => {
    const { project, pattern } = setup();
    project.setTimeSignatureChanges([
      { beat: 0, numerator: 4, denominator: 4 },
      { beat: 8, numerator: 3, denominator: 4 },
    ]);
    expect(() => pattern({ fromMeasure: 2, pattern: "hh: xxxxxxxxxxxxxxxx" })).toThrow(/Measure 3 is 3\/4 but the pattern starts in 4\/4/);
  });
});

describe("score.writeRange on a drum part", () => {
  it("takes drum notes as MIDI keys, whatever length they are given", () => {
    const { project, part, read } = setup();
    project.operations.call(
      "score.writeRange",
      {
        clipId: part.clipId,
        from: 0,
        to: 4,
        notes: [
          { pitch: 36, start: 0, duration: 4 },
          { pitch: 42, start: 2, duration: 0.01 },
        ],
      },
      { author: "agent" },
    );
    expect(strip(line(read(), 1, "up"))).toBe("drums m1 up: r h | hh q | r q");
    expect(strip(line(read(), 1, "down"))).toBe("drums m1 down: bd q | r q | r h");
  });
});
