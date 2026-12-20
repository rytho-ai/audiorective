import { describe, expect, it } from "vitest";
import { marksExt, syncScore, readParts, type MidiProjectClip } from "@audiorective/daw/score";
import { TEMPLATES, createScore } from "../src/templates";
import { acceptsGuitarMarks, isGuitarMark } from "@audiorective/score";
import { BPS, ENV, at, guitarProject, note, soundFor } from "./helpers";

const expressionOf = (n: ReturnType<typeof note>, marks: Record<string, Record<string, unknown>>, notes = [n]) =>
  soundFor(notes, { [n.id]: marks }).get(n.id)?.expression;

describe("the five guitar marks (the sound the techniques had before they became marks)", () => {
  it("gives nothing for an unmarked note", () => {
    expect(soundFor([note(60, 0, 1)], {}).size).toBe(0);
  });

  it("bends up a half or whole tone by a quarter beat and holds", () => {
    const n = note(60, 0, 1);
    const e = expressionOf(n, { "guitar.bend": { semitones: 2 } })!;
    expect(at(e.pitch, 0)).toBe(0);
    expect(at(e.pitch, 0.25)).toBe(200);
    expect(at(e.pitch, 1)).toBe(200);
    expect(at(expressionOf(n, { "guitar.bend": { semitones: 1 } })!.pitch, 0.5)).toBe(100);
  });

  it("slides into the next note late in the note", () => {
    const a = note(60, 0, 1);
    const b = note(63, 1, 1);
    const e = expressionOf(a, { "guitar.slide": {} }, [a, b])!;
    expect(at(e.pitch, 0.5)).toBe(0);
    expect(at(e.pitch, 0.95)).toBe(300);
    // no next note, or one that starts before this one ends: no slide
    expect(expressionOf(a, { "guitar.slide": {} })).toBeUndefined();
    expect(expressionOf(a, { "guitar.slide": {} }, [a, note(63, 0.5, 1)])).toBeUndefined();
  });

  it("adds vibrato of about ±35 cents at about 5.5 Hz after the attack", () => {
    const n = note(60, 0, 2);
    const e = expressionOf(n, { "guitar.vibrato": {} })!;
    const values = e.pitch!.map((p) => p.value);
    expect(Math.max(...values)).toBeGreaterThanOrEqual(34);
    expect(Math.min(...values)).toBeLessThanOrEqual(-34);
    // crossings of zero going up, per second
    const ups = e.pitch!.filter((p, i, a) => i > 0 && a[i - 1].value < 0 && p.value >= 0).length;
    const seconds = (2 - 0.2) / BPS;
    expect(ups / seconds).toBeGreaterThan(4.5);
    expect(ups / seconds).toBeLessThan(6.5);
  });

  it("rides vibrato on top of a bend: pitch curves of two marks add", () => {
    const n = note(60, 0, 2);
    const e = expressionOf(n, { "guitar.bend": { semitones: 2 }, "guitar.vibrato": {} })!;
    const late = e.pitch!.filter((p) => p.time > 0.5).map((p) => p.value);
    expect(Math.min(...late)).toBeGreaterThan(150);
    expect(Math.max(...late)).toBeLessThan(250);
  });

  it("damps a palm-muted note and softens a hammer-on landing", () => {
    const n = note(60, 0, 1);
    const pm = expressionOf(n, { "guitar.pm": {} })!;
    expect(at(pm.gain, 0)).toBe(1);
    expect(at(pm.gain, 0.3)).toBeCloseTo(0.08);
    const next = note(62, 1, 1);
    const landed = soundFor([n, next], { [n.id]: { "guitar.legato": {} } }).get(next.id)!.expression!;
    expect(at(landed.gain, 0)).toBe(0.55);
    expect(landed.pitch).toBeUndefined();
    expect(soundFor([n, next], { [n.id]: { "guitar.legato": {} } }).has(n.id)).toBe(false); // the hammer-on itself is not changed
  });
});

describe("syncExpressions", () => {
  it("writes curves for marked notes, the legato landing and clears them again", () => {
    const { project, clip, ids } = guitarProject();
    project.extension(marksExt).set({
      notes: { [ids[0]]: { "guitar.legato": {} }, [ids[2]]: { "guitar.bend": { semitones: 1 } } },
      ranges: [],
      settings: {},
    });
    syncScore(project, ENV, [clip]);
    const after = clip.midi.notes.value;
    expect(after[0].expression).toBeUndefined();
    expect(after[1].expression?.gain?.[0]).toEqual({ time: 0, value: 0.55 });
    expect(after[2].expression?.pitch?.at(-1)?.value).toBe(100);
    project.extension(marksExt).set({ notes: {}, ranges: [], settings: {} });
    syncScore(project, ENV, [clip]);
    expect(clip.midi.notes.value.every((x) => x.expression === undefined)).toBe(true);
  });
});

describe("the guitar template", () => {
  it("sounds its lick: bend, hammer-on landing, slide, palm mutes and vibrato land in the notes", () => {
    const { project } = createScore("guitar");
    const clip = project.tracks[0].clips[0] as MidiProjectClip;
    syncScore(project, ENV, [clip]);
    const lick = clip.midi.notes.value.filter((n) => n.start >= 16);
    expect(lick[0].expression?.pitch?.at(-1)?.value).toBe(200);
    expect(lick.some((n) => n.expression?.gain?.[0].value === 0.55)).toBe(true);
    expect(lick.filter((n) => n.expression?.gain?.at(-1)?.value === 0.03)).toHaveLength(4);
    expect(readParts(project)).toHaveLength(1);
  });
});

describe("guitar techniques stay on parts with a tab staff", () => {
  it("no template writes one anywhere else", () => {
    for (const { id } of TEMPLATES) {
      const { project } = createScore(id);
      const marks = project.extension(marksExt).value;
      for (const part of readParts(project)) {
        if (acceptsGuitarMarks(part.instrument)) continue;
        const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === part.clipId) as MidiProjectClip;
        for (const n of clip.midi.notes.value)
          expect(Object.keys(marks.notes[n.id] ?? {}).filter(isGuitarMark), `${id}: ${part.instrument}`).toEqual([]);
      }
    }
  });
});
