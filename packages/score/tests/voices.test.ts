/** Two voices on one staff: the automatic rule, explicit voices, rests and ties per voice. */
import { describe, expect, it } from "vitest";
import { uniformMap } from "../src/meter";
import { layoutStaff, type SourceNote, type WrittenEvent } from "../src/notation";
import { assignVoices, type Voice } from "../src/voices";

let next = 0;
const note = (pitch: number, start: number, duration: number, voice?: Voice): SourceNote => ({
  id: `n${next++}`,
  pitch,
  start,
  duration,
  ...(voice ? { voice } : {}),
});
const lay = (notes: SourceNote[], measures = 2) => layoutStaff(notes, uniformMap([4, 4], measures), {});
const text = (events: readonly WrittenEvent[]) =>
  events.map((e) => `${e.rest ? "r" : e.keys.map((k) => k.key).join("+")}:${e.duration}${e.dots ? "." : ""}${e.tieNext ? "~" : ""}`).join(" ");
const lane = (events: readonly WrittenEvent[], voice: Voice) => text(events.filter((e) => (e.voice ?? 1) === voice));

describe("assignVoices", () => {
  it("keeps notes that never overlap, and chords, in voice 1", () => {
    const notes = [note(60, 0, 1), note(64, 0, 1), note(67, 0, 1), note(62, 1, 1)];
    expect([...assignVoices(notes).values()]).toEqual([1, 1, 1, 1]);
  });

  it("puts a held bass in voice 2 and the notes moving over it in voice 1", () => {
    const bass = note(36, 0, 4);
    const run = [60, 62, 64, 65].map((p, i) => note(p, i, 1));
    const v = assignVoices([bass, ...run]);
    expect(v.get(bass.id)).toBe(2);
    expect(run.map((n) => v.get(n.id))).toEqual([1, 1, 1, 1]);
  });

  it("puts a held top note in voice 1 and the moving notes below it in voice 2", () => {
    const top = note(76, 0, 4);
    const run = [48, 50, 52, 53].map((p, i) => note(p, i, 1));
    const v = assignVoices([...run, top]);
    expect(v.get(top.id)).toBe(1);
    expect(run.map((n) => v.get(n.id))).toEqual([2, 2, 2, 2]);
  });

  it("decides a bass that starts before the notes over it the same way", () => {
    const bass = note(36, 0, 4);
    const run = [note(60, 0.5, 0.5), note(62, 1, 1)];
    const v = assignVoices([bass, ...run]);
    expect([v.get(bass.id), v.get(run[0].id), v.get(run[1].id)]).toEqual([2, 1, 1]);
  });

  it("lets an explicit voice win, and a note keeps one voice for its whole length", () => {
    const a = note(60, 0, 4, 2);
    const b = note(40, 0, 1);
    const c = note(41, 1, 1);
    const v = assignVoices([a, b, c]);
    expect(v.get(a.id)).toBe(2);
    expect([v.get(b.id), v.get(c.id)]).toEqual([1, 1]);
  });

  it("does not read a legato overlap of less than a sixteenth as a second voice", () => {
    const notes = [note(60, 0, 1.1), note(62, 1, 1)];
    expect([...assignVoices(notes).values()]).toEqual([1, 1]);
  });
});

describe("layoutStaff in two voices", () => {
  it("writes the held bass as one whole note and the moving notes in their own voice", () => {
    const measures = lay([note(36, 0, 4), ...[60, 62, 64, 65].map((p, i) => note(p, i, 1))]);
    expect(lane(measures[0], 1)).toBe("c/4:q d/4:q e/4:q f/4:q");
    expect(lane(measures[0], 2)).toBe("c/2:w");
    expect(measures[0].every((e) => e.voice)).toBe(true);
    expect(new Set(measures[0].map((e) => e.id)).size).toBe(measures[0].length);
  });

  it("gives each voice its own rests", () => {
    const measures = lay([note(60, 0, 1), note(62, 1, 1), note(36, 2, 2, 2), note(64, 2, 2, 1)], 1);
    expect(lane(measures[0], 1)).toBe("c/4:q d/4:q e/4:h");
    expect(lane(measures[0], 2)).toBe("r:h c/2:h");
    const second = lay([note(64, 0, 1, 1), note(36, 1, 1, 2)], 1);
    expect(lane(second[0], 1)).toBe("e/4:q r:q r:h");
    expect(lane(second[0], 2)).toBe("r:q c/2:q r:h");
  });

  it("writes a measure with one voice exactly as before, without voice marks", () => {
    const notes = [note(60, 0, 1), note(62, 1, 1), note(64, 2, 2)];
    const measures = lay(notes);
    expect(measures[0].some((e) => e.voice)).toBe(false);
    expect(measures[1].map((e) => e.rest)).toEqual([true]);
  });

  it("keeps a note that crosses the bar line in the same voice across its tie", () => {
    const bass = note(36, 0, 8);
    const measures = lay([bass, note(60, 0, 1), note(62, 1, 1), note(64, 2, 2)]);
    expect(lane(measures[0], 2)).toBe("c/2:w~");
    // measure 2 holds only the tail of the bass: a plain one-voice measure
    expect(text(measures[1])).toBe("c/2:w");
    expect(measures[1][0].tiedFrom).toBe(true);
    expect(measures[1][0].voice).toBeUndefined();
  });

  it("writes a measure with an explicit voice 2 in two voices, with a rest in voice 1", () => {
    const measures = lay([note(36, 0, 4, 2)], 1);
    expect(lane(measures[0], 1)).toBe("r:w");
    expect(lane(measures[0], 2)).toBe("c/2:w");
  });

  it("shares the accidentals of a bar between the voices", () => {
    const measures = lay([note(61, 0, 1), note(49, 0, 4), note(61, 1, 1), note(61, 2, 1)], 1);
    const high = measures[0].filter((e) => e.voice === 1 && !e.rest);
    expect(high.map((e) => e.keys[0].accidental)).toEqual(["#", undefined, undefined]);
    expect(measures[0].find((e) => e.voice === 2)!.keys[0].accidental).toBe("#");
  });

  it("keeps the notes of a voice that start together and last differently apart", () => {
    const measures = lay([note(72, 0, 2), note(64, 0, 1), note(65, 1, 1)], 1);
    expect(lane(measures[0], 1)).toBe("c/5:h r:h");
    expect(lane(measures[0], 2)).toBe("e/4:q f/4:q r:h");
  });

  it("writes a dotted quarter that starts on an offbeat as an eighth tied to a quarter, not three pieces", () => {
    const measures = lay([note(60, 0.5, 1.5), note(36, 0, 2, 2)], 1);
    expect(lane(measures[0], 1)).toBe("r:8 c/4:8~ c/4:q r:h");
  });
});
