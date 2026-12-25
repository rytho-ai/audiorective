import { describe, expect, it } from "vitest";
import { fingerNotes, INSTRUMENTS, isTab, MAX_FRET, type FingerNote, type FingerOptions, type Fret } from "../src/index";

const GUITAR = INSTRUMENTS.drive.staves.find(isTab)!.tab;
const BASS = INSTRUMENTS.bassguitar.staves.find(isTab)!.tab;

type Row = [pitch: number, start: number, duration: number];
const notes = (rows: Row[]): FingerNote[] => rows.map(([pitch, start, duration], i) => ({ id: `n${i}`, pitch, start, duration }));
/** One note after another, `step` beats each. */
const line = (pitches: number[], step = 0.25) => notes(pitches.map((p, i) => [p, i * step, step]));
const places = (list: FingerNote[], options?: FingerOptions, tuning = GUITAR): Fret[] => {
  const map = fingerNotes(list, tuning, options);
  return list.map((n) => map.get(n.id)!);
};
const text = (list: Fret[]) => list.map((f) => (f ? `${f.string}:${f.fret}` : "-")).join(" ");
const sounds = (list: FingerNote[], found: Fret[], tuning = GUITAR) =>
  list.forEach((n, i) => expect(tuning[found[i].string - 1] + found[i].fret).toBe(n.pitch));

describe("fingerNotes", () => {
  it("keeps a fast run in one position instead of sending every note to its lowest fret", () => {
    // The fast bar of a real rock solo. One hand holds it all, but for one move after the high D.
    const run = line([77, 74, 72, 74, 72, 69, 67, 74, 67, 65, 62, 67, 62, 65, 62, 60, 57, 55, 57, 60, 57, 53], 0.125);
    const found = places(run);
    sounds(run, found);
    const frets = found.map((f) => f.fret).slice(8);
    expect(Math.max(...frets) - Math.min(...frets.filter(Boolean))).toBeLessThanOrEqual(4);
    expect(found.filter((f, i) => i > 0 && Math.abs(f.fret - found[i - 1].fret) > 5).length).toBeLessThanOrEqual(1);
  });

  it("plays a pentatonic run down and up across all six strings without moving the hand", () => {
    const run = line([74, 72, 69, 67, 65, 62, 60, 57, 55, 53, 50, 53, 55, 57, 60, 62], 0.25);
    const found = places(run);
    sounds(run, found);
    const frets = found.map((f) => f.fret);
    expect(Math.max(...frets) - Math.min(...frets)).toBe(3);
    expect(new Set(found.map((f) => f.string)).size).toBe(6);
  });

  it("plays a written guitar lick the way its author did", () => {
    // The lick of Staffroom's guitar template: fifth position, with a bend, a pull-off, a slide and palm-muted notes.
    const lick = notes([
      [62, 0, 1],
      [60, 1, 0.5],
      [62, 1.5, 0.5],
      [64, 2, 1],
      [67, 3, 1],
      [55, 4, 0.5],
      [55, 4.5, 0.5],
      [57, 5, 0.5],
      [55, 5.5, 0.5],
      [62, 6, 2],
    ]);
    const marks = { n0: { "guitar.bend": { semitones: 2 } }, n1: { "guitar.legato": {} }, n3: { "guitar.slide": {} }, n9: { "guitar.vibrato": {} } };
    expect(text(places(lick, { marks }))).toBe("3:7 3:5 3:7 2:5 2:8 4:5 4:5 4:7 4:5 3:7");
  });

  it("does not jump between the top of the neck and an open string", () => {
    // Fret 17, then G3, then fret 13: the G is played up there, not on the open third string.
    const found = places(line([81, 67, 77]));
    expect(found[1].fret).toBeGreaterThan(8);
  });

  it("keeps a simple tune near the nut", () => {
    const found = places(line([64, 64, 65, 67, 67, 65, 64, 62, 60, 60, 62, 64, 64, 62, 62], 1));
    expect(Math.max(...found.map((f) => f.fret))).toBeLessThanOrEqual(5);
  });

  it("plays an open chord as an open chord", () => {
    // E major, all six strings.
    const chord = notes([64, 59, 56, 52, 47, 40].map((p): Row => [p, 0, 4]));
    expect(text(places(chord))).toBe("1:0 2:0 3:1 4:2 5:2 6:0");
  });

  it("puts the notes of a chord on strings of their own within reach of one hand", () => {
    for (const chord of [
      [45, 52, 57, 60, 64],
      [53, 60, 65, 69],
      [58, 62, 65, 70],
      [50, 57, 62, 66],
    ]) {
      const found = places(notes(chord.map((p): Row => [p, 0, 1])));
      const fretted = found.map((f) => f.fret).filter(Boolean);
      expect(new Set(found.map((f) => f.string)).size).toBe(chord.length);
      expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(4);
    }
  });

  it("moves in the rest between two phrases, not inside one", () => {
    const low = [52, 53, 55, 53];
    const high = [76, 79, 81, 79];
    const found = places(notes([...low.map((p, i): Row => [p, i * 0.25, 0.25]), ...high.map((p, i): Row => [p, 8 + i * 0.25, 0.25])]));
    const spread = (list: Fret[]) => Math.max(...list.map((f) => f.fret)) - Math.min(...list.map((f) => f.fret));
    expect(spread(found.slice(0, 4))).toBeLessThanOrEqual(4);
    expect(spread(found.slice(4))).toBeLessThanOrEqual(4);
  });

  it("keeps a chosen position and lets its neighbours follow", () => {
    const list = line([64, 67, 64, 62]);
    const fixed = { n0: { string: 3, fret: 9 } };
    const found = places(list, { fixed });
    expect(found[0]).toEqual(fixed.n0);
    expect(Math.min(...found.map((f) => f.fret))).toBeGreaterThanOrEqual(6);
  });

  it("ignores a chosen position that no longer sounds the pitch, or lies behind the nut", () => {
    sounds(line([65]), places(line([65]), { fixed: { n0: { string: 3, fret: 9 } } }));
    sounds(line([62]), places(line([62]), { fixed: { n0: { string: 1, fret: -2 } } }));
  });

  it("keeps chosen positions no hand could hold together, and gives the rest strings of their own", () => {
    const list = notes([
      [79, 0, 1],
      [60, 0, 1],
      [41, 0, 1],
    ]);
    const fixed = { n0: { string: 1, fret: 15 }, n2: { string: 6, fret: 1 } };
    const found = places(list, { fixed });
    expect([found[0], found[2]]).toEqual([fixed.n0, fixed.n2]);
    sounds(list, found);
    expect(new Set(found.map((f) => f.string)).size).toBe(3);
  });

  it("stays on one string through a slide and a hammer-on, also under a chord", () => {
    for (const mark of ["guitar.slide", "guitar.legato"]) {
      const slide = places(line([64, 71]), { marks: { n0: { [mark]: {} } } });
      expect(slide[0].string).toBe(slide[1].string);
    }
    // Two power chords a fourth apart, both notes sliding.
    const chords = notes([
      [45, 0, 1],
      [52, 0, 1],
      [50, 1, 1],
      [57, 1, 1],
    ]);
    const found = places(chords, { marks: { n0: { "guitar.slide": {} }, n1: { "guitar.slide": {} } } });
    expect([found[2].string, found[3].string]).toEqual([found[0].string, found[1].string]);
  });

  it("keeps a held slide on its string while another note sounds under it", () => {
    // G4 held for two beats and sliding to A4, with a D4 under its second half.
    const list = notes([
      [67, 0, 2],
      [69, 2, 2],
      [62, 1, 1],
    ]);
    const found = places(list, { marks: { n0: { "guitar.slide": {} } } });
    expect(found[1].string).toBe(found[0].string);
    expect(found[2].string).not.toBe(found[0].string);
  });

  it("does not count the slide itself as a move of the hand, so it starts a slide near where the hand is", () => {
    // From fret 12, a slide of a fourth and back to fret 12: E4 is played at fret 9, not at fret 5, seven frets away.
    const list = notes([
      [79, 0, 0.25],
      [77, 0.25, 0.25],
      [76, 0.5, 1.25],
      [64, 1.75, 0.25],
      [69, 2, 0.5],
      [76, 2.75, 0.5],
      [74, 3.25, 0.25],
    ]);
    expect(text(places(list, { marks: { n3: { "guitar.slide": {} } } }).slice(2, 5))).toBe("1:12 3:9 3:14");
  });

  it("slides an octave on one string, and never into an open string", () => {
    expect(text(places(line([45, 57], 1), { marks: { n0: { "guitar.slide": {} } } }))).toBe("6:5 6:17");
    for (const pair of [
      [62, 59],
      [57, 55],
      [66, 64],
    ]) {
      const [from, to] = places(line(pair, 0.5), { marks: { n0: { "guitar.slide": {} } } });
      expect(to.fret).toBeGreaterThan(0);
      expect(to.string).toBe(from.string);
    }
    // A pull-off to the open string is fine.
    expect(text(places(line([62, 59], 0.5), { marks: { n0: { "guitar.legato": {} } } }))).toBe("2:3 2:0");
  });

  it("bends where a string gives", () => {
    for (const pitch of [65, 60, 57, 67, 62])
      expect(places(line([pitch]), { marks: { n0: { "guitar.bend": { semitones: 2 } } } })[0].fret).toBeGreaterThanOrEqual(5);
  });

  it("plays the chord shapes every guitarist knows", () => {
    const chord = (pitches: number[]) => text(places(notes(pitches.map((p): Row => [p, 0, 1]))));
    expect(chord([66, 62, 57])).toBe("1:2 2:3 3:2"); // D
    expect(chord([67, 62, 57])).toBe("1:3 2:3 3:2"); // Dsus4
    expect(chord([64, 60, 55, 52, 48])).toBe("1:0 2:1 3:0 4:2 5:3"); // C
    // Power chords on neighbouring strings, not across a dead one.
    expect(chord([55, 48])).toBe("4:5 5:3"); // C5
    expect(chord([50, 43])).toBe("5:5 6:3"); // G5
    expect(chord([60, 55, 48])).toBe("3:5 4:5 5:3"); // C5 with the octave
  });

  it("comes back to where the hand was after an open string", () => {
    // A low E pedal with fretted notes between: the hand stays near the nut.
    const riff = places(line([40, 40, 52, 40, 40, 47, 40, 40, 48, 40, 47, 40, 46, 40]));
    expect(text(riff)).toBe("6:0 6:0 4:2 6:0 6:0 5:2 6:0 6:0 5:3 6:0 5:2 6:0 5:1 6:0");
    expect(text(places(line([38, 38, 45, 38], 0.5), {}, BASS))).toBe("2:0 2:0 1:2 2:0");
  });

  it("plays a first scale and first arpeggios in open position", () => {
    expect(text(places(line([48, 50, 52, 53, 55, 57, 59, 60], 0.5)))).toBe("5:3 4:0 4:2 4:3 3:0 3:2 2:0 2:1");
    expect(text(places(line([48, 52, 55, 60, 64, 60, 55, 52], 0.5)))).toBe("5:3 4:2 3:0 2:1 1:0 2:1 3:0 4:2");
    expect(text(places(line([45, 52, 57, 60, 64, 60], 0.5)))).toBe("5:0 4:2 3:2 2:1 1:0 2:1");
  });

  it("treats notes the staff writes at one place as a chord, though they start a hair apart", () => {
    const strum = notes([
      [69, 0, 0.1],
      [72, 0.02, 0.1],
      [64, 0.04, 0.1],
    ]);
    expect(new Set(places(strum).map((f) => f.string)).size).toBe(3);
  });

  it("never bends or shakes an open string", () => {
    for (const mark of ["guitar.bend", "guitar.vibrato"])
      for (const open of GUITAR.slice(0, 5)) expect(places(line([open]), { marks: { n0: { [mark]: {} } } })[0].fret).toBeGreaterThan(0);
  });

  it("does not cut a held note off with the next one", () => {
    // A bass note held under a melody that could be played on its string.
    const list = notes([
      [45, 0, 4],
      [52, 1, 1],
      [50, 2, 1],
      [48, 3, 1],
    ]);
    const found = places(list);
    expect(found.slice(1).map((f) => f.string)).not.toContain(found[0].string);
  });

  it("leaves out only the pitches no string reaches", () => {
    const list = notes([
      [30, 0, 1],
      [64, 0, 1],
      [64 + MAX_FRET + 1, 1, 1],
      [67, 2, 1],
    ]);
    expect([...fingerNotes(list, GUITAR).keys()].sort()).toEqual(["n1", "n3"]);
  });

  it("fingers more notes than there are strings as far as they go", () => {
    const list = notes([76, 72, 69, 64, 60, 57, 52, 48].map((p): Row => [p, 0, 1]));
    const found = fingerNotes(list, GUITAR);
    expect(found.size).toBeGreaterThan(3);
    expect(new Set([...found.values()].map((f) => f.string)).size).toBe(found.size);
  });

  it("works on a bass and on nothing", () => {
    const riff = line([40, 43, 45, 47, 50, 47, 45, 43], 0.5);
    const found = places(riff, {}, BASS);
    sounds(riff, found, BASS);
    expect(fingerNotes([], GUITAR).size).toBe(0);
  });

  it("does not depend on the order the notes are given in", () => {
    const run = line([74, 67, 65, 62, 67, 62, 65, 62], 0.125);
    const unison = notes([
      [52, 0, 0.5],
      [52, 0, 1],
      [50, 0.5, 1],
    ]);
    for (const list of [run, unison]) expect(fingerNotes([...list].reverse(), GUITAR)).toEqual(fingerNotes(list, GUITAR));
  });

  it("changes the positions around an edit and not those of the rest of the part", () => {
    const phrase = [69, 72, 74, 76, 74, 72, 69, 67];
    const part = line([...phrase, ...phrase, ...phrase, ...phrase, ...phrase], 0.5);
    const edited = part.map((n, i) => (i >= 16 && i < 24 ? { ...n, pitch: n.pitch - 5 } : n));
    const [before, after] = [places(part), places(edited)];
    expect(text(after.slice(0, 8))).toBe(text(before.slice(0, 8)));
    expect(text(after.slice(32))).toBe(text(before.slice(32)));
  });
});
