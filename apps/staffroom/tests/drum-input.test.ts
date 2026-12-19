/** The rules behind drum input: letters pick pieces, a second piece makes a chord, the arrows walk the map, pitch commands are off. */
import { describe, expect, it } from "vitest";
import { GM_DRUMS, drumForKey, drumTokens, keyForShortcut, layoutDrumStaff, neighbourKey, planDrumEntry, staffStep } from "../src/score/drums";
import { uniformMap } from "../src/score/meter";
import type { SourceNote } from "../src/score/notation";
import { commandApplies } from "../src/score/staff";

/** Enter the piece of a letter at a beat the way the page does: plan, remove what is replaced, add the hit. */
function enter(notes: SourceNote[], letter: string, beat: number, id = `${letter}${beat}`): SourceNote[] {
  const key = keyForShortcut(letter);
  if (key === undefined) throw new Error(`no piece for ${letter}`);
  const here = notes.filter((n) => Math.abs(n.start - beat) < 1e-6);
  const plan = planDrumEntry(here, key);
  const kept = notes.filter((n) => !plan.remove.includes(n.id));
  return plan.add ? [...kept, { id, pitch: key, start: beat, duration: 0.5 }] : kept;
}
const read = (notes: SourceNote[]) => {
  const [m] = layoutDrumStaff(notes, uniformMap([4, 4], 1)).measures;
  return [drumTokens(m.up, { ids: false }), drumTokens(m.down, { ids: false })];
};

describe("entering a piece by its letter", () => {
  it("picks the piece, not a pitch: every piece has one letter and it enters that piece's first key", () => {
    for (const p of GM_DRUMS) expect(keyForShortcut(p.shortcut), p.id).toBe(p.keys[0]);
    // a letter that names a pitch on other staves (A-G) names a drum here
    expect(["A", "B", "C", "D", "E", "F", "G"].map((l) => drumForKey(keyForShortcut(l)!)!.id)).toEqual(["bd", "sd", "hh", "hho", "cr", "rd", "hmt"]);
    expect(keyForShortcut("N")).toBeUndefined();
    expect(keyForShortcut("S")).toBeUndefined(); // S stays the slur key
  });

  it("enters a basic rock beat letter by letter and reads it back", () => {
    let notes: SourceNote[] = [];
    for (let i = 0; i < 8; i++) notes = enter(notes, "C", i * 0.5);
    for (const beat of [1, 3]) notes = enter(notes, "B", beat);
    for (const beat of [0, 2]) notes = enter(notes, "A", beat);
    expect(read(notes)).toEqual(["hh e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e", "bd q | r q | bd q | r q"]);
  });
});

describe("a second piece at an occupied place", () => {
  it("joins as a chord and replaces nothing", () => {
    let notes = enter([], "C", 0);
    notes = enter(notes, "B", 0);
    expect(notes.map((n) => n.pitch).sort()).toEqual([38, 42]);
    expect(read(notes)[0]).toMatch(/^hh\+sd q/);
  });

  it("keeps hands and feet apart: a bass drum on a hi-hat is two voices, not a chord", () => {
    const notes = enter(enter([], "C", 0), "A", 0);
    expect(notes).toHaveLength(2);
    const [up, down] = read(notes);
    expect(up).toMatch(/^hh q/);
    expect(down).toMatch(/^bd q/);
  });

  it("does nothing when the same piece is entered again", () => {
    const once = enter([], "B", 1);
    expect(planDrumEntry(once, 38)).toEqual({ add: false, remove: [] });
    expect(enter(once, "B", 1)).toEqual(once);
  });

  it("lets an open hi-hat take the place of a closed one, and a second snare key take the first's", () => {
    const closed = enter([], "C", 0);
    const open = enter(closed, "D", 0);
    expect(open.map((n) => n.pitch)).toEqual([46]);
    expect(planDrumEntry([{ id: "s", pitch: 38 }], 40)).toEqual({ add: true, remove: ["s"] });
  });

  it("removes one piece of a chord by deleting that selected note, and the rest stays", () => {
    const chord = enter(enter([], "C", 0), "B", 0);
    const snare = chord.find((n) => n.pitch === 38)!;
    expect(read(chord.filter((n) => n.id !== snare.id))[0]).toMatch(/^hh q/);
  });

  it("adds an unknown key as it is, once", () => {
    expect(planDrumEntry([], 20)).toEqual({ add: true, remove: [] });
    expect(planDrumEntry([{ id: "u", pitch: 20 }], 20)).toEqual({ add: false, remove: [] });
  });
});

describe("the arrows walk the map", () => {
  it("steps from the pedal hi-hat up through every piece to the crash and back, with no wrap", () => {
    const up: number[] = [GM_DRUMS[0].keys[0]];
    for (let k = neighbourKey(up[0], 1); k !== undefined; k = neighbourKey(k, 1)) up.push(k);
    expect(up).toEqual(GM_DRUMS.map((p) => p.keys[0]));
    const steps = up.map((k) => staffStep(drumForKey(k)!.position));
    expect(steps).toEqual([...steps].sort((a, b) => a - b)); // up the staff
    expect(neighbourKey(GM_DRUMS.at(-1)!.keys[0], 1)).toBeUndefined();
    expect(neighbourKey(GM_DRUMS[0].keys[0], -1)).toBeUndefined();
    expect(neighbourKey(38, -1)).toBe(45); // snare down: the low tom, one step lower
    expect(neighbourKey(38, 1)).toBe(37); // snare up: the side stick on the same line
  });

  it("works from a second key of a piece, and not from a key the map does not know", () => {
    expect(neighbourKey(40, 1)).toBe(neighbourKey(38, 1));
    expect(neighbourKey(35, -1)).toBe(neighbourKey(36, -1));
    expect(neighbourKey(0, 1)).toBeUndefined();
  });
});

describe("the commands a drum staff does not have", () => {
  it("refuses pitch, accidentals, spelling, lyrics, guitar techniques, staccato, tenuto and slurs", () => {
    for (const c of ["accidental", "respell", "pitch", "lyric", "technique", "staccato", "tenuto", "slur"] as const)
      expect(commandApplies("drums", c), c).toBe(false);
  });
  it("keeps accents, dynamics, hairpins and chord symbols", () => {
    for (const c of ["accent", "dynamic", "hairpin", "app.chord"]) expect(commandApplies("drums", c), c).toBe(true);
  });
  it("leaves the other instruments as they were: techniques only where there is a tab", () => {
    expect(commandApplies("piano", "accidental")).toBe(true);
    expect(commandApplies("piano", "technique")).toBe(false);
    expect(commandApplies("electric", "technique")).toBe(true);
    expect(commandApplies("flute", "staccato")).toBe(true);
  });
});
