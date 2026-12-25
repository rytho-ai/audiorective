/** How an agent's edit is shown along the staff (src/reveal.ts). */
import { describe, expect, it } from "vitest";
import { changedBeats, revealedNotes, stepTime } from "../src/reveal";

const note = (id: string, pitch: number, start: number, duration = 1) => ({ id, pitch, start, duration });
const shown = (notes: { id: string }[]) => notes.map((n) => n.id).sort();

describe("changedBeats", () => {
  it("lists where notes came, went, moved or changed, once each and in order", () => {
    const before = [note("a", 60, 0), note("b", 62, 1), note("c", 64, 2), note("d", 65, 5)];
    const after = [note("a", 60, 0), note("c", 67, 2), note("d", 65, 4), note("e", 72, 2)];
    expect(changedBeats(before, after)).toEqual([1, 2, 4, 5]);
    expect(changedBeats(before, before)).toEqual([]);
  });
});

describe("revealedNotes", () => {
  const before = [note("keep", 60, 0), note("x", 62, 1), note("y", 64, 2), note("z", 65, 3)];
  const after = [note("keep", 60, 0), note("new", 70, 1, 3)];
  const beats = changedBeats(before, after);

  it("shows the new notes up to the writing and the old ones after it", () => {
    expect(beats).toEqual([1, 2, 3]);
    expect(shown(revealedNotes(before, after, beats, 0))).toEqual(["keep", "new", "y", "z"]);
    expect(shown(revealedNotes(before, after, beats, 1))).toEqual(["keep", "new", "z"]);
  });

  it("draws a new note short while an old one still stands in its way", () => {
    const at = (step: number) => revealedNotes(before, after, beats, step).find((n) => n.id === "new")!.duration;
    expect([at(0), at(1), at(2)]).toEqual([1, 2, 3]);
  });

  it("tells a note that moved forward from its old self while both are on the staff", () => {
    const [from, to] = [
      [note("k", 64, 0), note("x", 76, 2)],
      [note("k", 64, 0), note("x", 52, 1)],
    ];
    expect(revealedNotes(from, to, changedBeats(from, to), 0).map((n) => [n.id, n.pitch])).toEqual([
      ["k", 64],
      ["x", 52],
      ["was:x", 76],
    ]);
  });

  it("ends with the score as it is", () => {
    expect(revealedNotes(before, after, beats, beats.length - 1)).toEqual(after);
  });
});

it("takes the same time for each note of a small edit, and a few seconds at most for a large one", () => {
  expect(stepTime(5)).toBe(110);
  expect(stepTime(200) * 200).toBeCloseTo(3600);
});
