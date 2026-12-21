import { expect, test } from "vitest";
import { drawDrumEvent, layoutDrumStaff, uniformMap } from "@audiorective/score";
import { patternToNotes, type PatternLane } from "../../src/components/landing/notationSource";

const steps = (...on: number[]) => Array.from({ length: 16 }, (_, i) => on.includes(i));
const lanes = (muted = false): PatternLane[] => [
  { id: "kick", pattern: steps(0, 4, 8, 12), muted: false },
  { id: "snare", pattern: steps(4, 12), muted: false },
  { id: "hat", pattern: steps(2, 6, 10, 14), muted },
  { id: "clap", pattern: steps(), muted: false },
];

test("each step that is on becomes a sixteenth note on the General MIDI key", () => {
  const { notes, bars } = patternToNotes(lanes());
  expect(bars).toBe(1);
  expect(notes).toHaveLength(10);
  expect(notes.find((n) => n.id === "snare4")).toMatchObject({ pitch: 38, start: 1, duration: 0.25 });
  expect(notes.find((n) => n.id === "hat14")).toMatchObject({ pitch: 42, start: 3.5 });
});

test("a muted voice is left out of the score", () => {
  expect(patternToNotes(lanes(true)).notes.some((n) => n.id.startsWith("hat"))).toBe(false);
});

test("the notes lay out as a drum staff with hands up and the kick down", () => {
  const { notes, bars } = patternToNotes(lanes());
  const { measures, problems } = layoutDrumStaff(notes, uniformMap([4, 4], bars));
  expect(problems).toEqual([]);
  expect(measures).toHaveLength(1);
  const struck = (events: (typeof measures)[number]["up"]) => events.filter((e) => !e.rest).flatMap((e) => drawDrumEvent(e).keys);
  expect(struck(measures[0].down)).toHaveLength(4); // kick
  expect(struck(measures[0].up).filter((k) => k.endsWith("/x"))).toHaveLength(4); // hat crosses
});

test("an empty pattern is one rest, not an error", () => {
  const { notes, bars } = patternToNotes(lanes().map((l) => ({ ...l, pattern: steps() })));
  const { measures } = layoutDrumStaff(notes, uniformMap([4, 4], bars));
  expect(measures[0].up.every((e) => e.rest)).toBe(true);
});
