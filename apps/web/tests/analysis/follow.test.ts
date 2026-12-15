import { describe, expect, test } from "vitest";
import { beatAt, chordAt, lastAtOrBefore } from "../../src/demos/analysis/follow";

const chords = [
  { label: "C", start: 0, end: 2 },
  { label: "Am", start: 2, end: 4 },
  { label: "F", start: 5, end: 7 },
];

describe("follow-along lookups", () => {
  test("lastAtOrBefore", () => {
    expect(lastAtOrBefore([1, 2, 3], 0.5)).toBe(-1);
    expect(lastAtOrBefore([1, 2, 3], 2)).toBe(1);
    expect(lastAtOrBefore([1, 2, 3], 9)).toBe(2);
  });

  test("chordAt finds the current and next chord, and gaps", () => {
    expect(chordAt(chords, 0).current?.label).toBe("C");
    expect(chordAt(chords, 2).current?.label).toBe("Am");
    expect(chordAt(chords, 2.5).next?.label).toBe("F");
    expect(chordAt(chords, 4.5).current).toBeUndefined();
    expect(chordAt(chords, 4.5).next?.label).toBe("F");
    expect(chordAt(chords, 7.5).current).toBeUndefined();
    expect(chordAt([], 1).current).toBeUndefined();
  });

  test("beatAt reports the beat, its age and the position in the bar", () => {
    const beats = [0, 0.5, 1, 1.5, 2, 2.5];
    expect(beatAt(beats, [0, 2], -1).index).toBe(-1);
    const b = beatAt(beats, [0, 2], 1.6);
    expect(b.index).toBe(3);
    expect(b.phase).toBeCloseTo(0.1);
    expect(b.inBar).toBe(3);
    expect(b.down).toBe(false);
    const d = beatAt(beats, [0, 2], 2.01);
    expect(d.down).toBe(true);
    expect(d.inBar).toBe(0);
    expect(beatAt(beats, undefined, 1.2).inBar).toBeUndefined();
  });
});

import { noteAt, pitchNotes } from "../../src/demos/analysis/follow";
import { melColumns } from "../../src/demos/analysis/spectro";

describe("melody notes", () => {
  const frame = (time: number, hz: number | null) => ({ time, hz });
  test("pitchNotes groups semitones, splits on gaps, drops jitter", () => {
    const frames = [
      frame(0, 440),
      frame(0.01, 441),
      frame(0.02, 440),
      frame(0.03, 440),
      frame(0.04, 440),
      frame(0.05, 440),
      frame(0.06, 440),
      frame(0.07, null),
      frame(0.08, 523.25),
      frame(0.09, 261.6),
    ];
    const notes = pitchNotes(frames, 0.01);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ midi: 69, start: 0 });
    expect(notes[0]!.end).toBeCloseTo(0.07);
  });
  test("noteAt finds the sounding note", () => {
    const notes = [
      { start: 0, end: 1, midi: 60 },
      { start: 2, end: 3, midi: 64 },
    ];
    expect(noteAt(notes, 0.5)?.midi).toBe(60);
    expect(noteAt(notes, 1.5)).toBeUndefined();
    expect(noteAt(notes, 2)?.midi).toBe(64);
  });
});

describe("melColumns", () => {
  test("keeps the loudest frame per column and maps dB to brightness", () => {
    // 4 frames x 2 bins: bin 0 peaks at -20 dB in frame 1, bin 1 stays at -80 dB
    const db = [-80, -80, -20, -80, -50, -80, -80, -80];
    const image = melColumns(db, 4, 2, 2);
    expect(image.columns).toBe(2);
    expect([...image.data]).toEqual([255, 0, 128, 0]);
  });
  test("never makes more columns than frames", () => {
    expect(melColumns(new Float32Array(6), 3, 2, 10).columns).toBe(3);
  });
});
