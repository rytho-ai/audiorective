import { describe, expect, it } from "vitest";
import { uniformMap } from "../src/meter";
import { keyAlter } from "../src/key";
import {
  clearSpan,
  clearVoiceSpan,
  layoutStaff,
  parseSpelledName,
  pitchForLetter,
  pitchName,
  pitchOfName,
  resolveSpelling,
  spell,
  spellingOf,
  spellingsOf,
  voicesOnStaff,
  type SourceNote,
} from "../src/notation";

let next = 0;
const note = (pitch: number, start: number, duration: number): SourceNote => ({ id: `n${next++}`, pitch, start, duration });
/** Compact view of one staff: "key[acc]:duration[.][~]" per event, "r" for rests, one string per measure. */
const show = (notes: SourceNote[], measures = 2, key = 0, transpose = 0, spelling = {}) =>
  layoutStaff(notes, uniformMap([4, 4], measures), spelling, key, transpose).map((m) =>
    m
      .map(
        (e) =>
          (e.rest ? "r" : e.keys.map((k) => k.key + (k.accidental ?? "")).join("+")) +
          ":" +
          e.duration +
          (e.dots ? "." : "") +
          (e.tieNext ? "~" : ""),
      )
      .join(" "),
  );

describe("layoutStaff: rhythm", () => {
  it("writes an empty measure as one whole rest", () => {
    expect(show([], 1)).toEqual(["r:w"]);
  });

  it("fills the rest of a bar with beat-aligned, undotted rests", () => {
    expect(show([note(69, 0, 1)], 1)).toEqual(["a/4:q r:q r:h"]);
    expect(show([note(69, 1, 1)], 1)).toEqual(["r:q a/4:q r:h"]);
  });

  it("splits a note at the bar line with a tie", () => {
    const [m1, m2] = layoutStaff([note(69, 3, 2)], uniformMap([4, 4], 2), {});
    expect(m1.at(-1)).toMatchObject({ duration: "q", tieNext: true, tiedFrom: false });
    expect(m2[0]).toMatchObject({ duration: "q", tieNext: false, tiedFrom: true });
  });

  it("keeps a dotted note inside its half bar unless it starts the bar", () => {
    expect(show([note(69, 0, 1.5)], 1)).toEqual(["a/4:q. r:8 r:h"]);
    // three beats from beat 2 cross the half bar: quarter tied to half, not a dotted half
    expect(show([note(69, 1, 3)], 1)).toEqual(["r:q a/4:q~ a/4:h"]);
    expect(show([note(69, 0, 3)], 1)).toEqual(["a/4:h. r:q"]);
  });

  it("writes sixteenth and dotted-eighth figures", () => {
    expect(show([note(69, 0, 0.75), note(71, 0.75, 0.25)], 1)).toEqual(["a/4:8. b/4:16 r:q r:h"]);
  });

  it("cuts a note at the next onset and groups simultaneous notes into a chord at the shortest length", () => {
    // a legato overlap shorter than a sixteenth is cut, not a second voice; chord members within a sixteenth share the shortest length
    expect(show([note(60, 0, 2.1), note(64, 0, 2), note(67, 2, 2)], 1)).toEqual(["c/4+e/4:h g/4:h"]);
  });

  it("ignores notes outside the piece", () => {
    expect(show([note(60, 8, 1), note(60, -1, 1)], 2)).toEqual(["r:w", "r:w"]);
  });
});

describe("layoutStaff: accidentals and keys", () => {
  it("prints an accidental once per bar and a natural when it is cancelled", () => {
    expect(show([note(61, 0, 1), note(60, 1, 1), note(61, 2, 1), note(61, 3, 1)], 1)).toEqual(["c#/4#:q c/4n:q c#/4#:q c#/4:q"]);
  });

  it("starts every bar from the key signature again", () => {
    expect(show([note(70, 3, 1), note(70, 4, 1)], 2)).toEqual(["r:h r:q bb/4b:q", "bb/4b:q r:q r:h"]);
  });

  it("follows the key signature: no sign for F# in D major, a natural for F", () => {
    expect(show([note(66, 0, 1), note(65, 1, 1)], 1, 2)).toEqual(["f#/4:q f/4n:q r:h"]);
  });

  it("writes a transposing part at its written pitch", () => {
    // sounding B♭4 on a B♭ clarinet is written C5: plain in a piece in B♭ (written C major) ...
    expect(show([note(70, 0, 4)], 1, 0, 2)).toEqual(["c/5:w"]);
    // ... and with a natural in a piece in C (written D major, where C is sharp)
    expect(show([note(70, 0, 4)], 1, 2, 2)).toEqual(["c/5n:w"]);
  });

  it("uses a stored enharmonic choice", () => {
    const n = note(61, 0, 4);
    expect(show([n], 1, 0, 0, { [n.id]: "flat" })).toEqual(["db/4b:w"]);
  });
});

describe("pitch helpers", () => {
  it("spells black keys by key: sharps in sharp keys, flats in flat keys, C#/Eb/F#/G#/Bb in C", () => {
    expect(pitchName(61)).toBe("C♯4");
    expect(pitchName(63)).toBe("E♭4");
    expect(pitchName(70, undefined, 2)).toBe("A♯4");
    expect(pitchName(66, undefined, -1)).toBe("G♭4");
    expect(spell(60)).toEqual({ letter: 0, alter: 0, octave: 4 });
  });

  it("gives key-signature alterations in circle-of-fifths order", () => {
    expect([3, 0, 4].map((l) => keyAlter(l, 2))).toEqual([1, 1, 0]); // F#, C#, not G#
    expect([6, 2, 5].map((l) => keyAlter(l, -1))).toEqual([-1, 0, 0]); // Bb only
  });

  it("picks the nearest octave for a typed letter", () => {
    expect(pitchForLetter("e", 71)).toBe(76);
    expect(pitchForLetter("e", 66)).toBe(64);
    expect(pitchForLetter("C", 60)).toBe(60);
  });
});

describe("spelling chosen by name", () => {
  it("writes a white key under another letter: B as C-flat, C as B-sharp, E as F-flat, F as E-sharp", () => {
    expect(spell(59, "Cb")).toEqual({ letter: 0, alter: -1, octave: 4 });
    expect(pitchName(59, "Cb")).toBe("C♭4");
    expect(pitchName(60, "B#")).toBe("B♯3");
    expect(pitchName(64, "Fb")).toBe("F♭4");
    expect(pitchName(65, "E#")).toBe("E♯4");
  });
  it("takes double accidentals and a natural that cancels the key", () => {
    expect(pitchName(60, "Dbb")).toBe("D♭♭4");
    expect(pitchName(62, "C##")).toBe("C♯♯4");
    expect(pitchName(65, "F", 6)).toBe("F4"); // E-sharp by the F-sharp major signature, F natural by choice
  });
  it("ignores a name that is not the pitch, and keeps the old sharp and flat choices", () => {
    expect(spell(61, "D")).toEqual(spell(61));
    expect(spell(60, "Cbbb" as never)).toEqual(spell(60));
    expect(pitchName(61, "flat")).toBe("D♭4");
    expect(pitchName(63, "sharp")).toBe("D♯4");
  });
  it("draws the chosen spelling with the right accidentals", () => {
    const sp = { n0: "Cb", n1: "Dbb" } as const;
    const a = { id: "n0", pitch: 59, start: 0, duration: 1 };
    const b = { id: "n1", pitch: 60, start: 1, duration: 1 };
    expect(show([a, b], 1, 0, 0, sp)[0]).toBe("cb/4b:q dbb/4bb:q r:h");
  });
  it("parses names and reads pitches", () => {
    expect(parseSpelledName("Cb6")).toEqual({ letter: 0, alter: -1, octave: 6 });
    expect(parseSpelledName("f##")).toEqual({ letter: 3, alter: 2 });
    expect(parseSpelledName("H4")).toBeUndefined();
    expect(parseSpelledName("Cbbb4")).toBeUndefined();
    expect(pitchOfName("Cb6")).toBe(83);
    expect(pitchOfName("B#3")).toBe(60);
    expect(pitchOfName("C")).toBeUndefined();
    expect(spellingOf(59, 0, -1)).toBe("Cb");
    expect(spellingOf(60, 0, -1)).toBeUndefined();
  });
  it("lists the names a person cycles through, flats first", () => {
    expect(spellingsOf(59).map((s) => [s.letter, s.alter])).toEqual([
      [0, -1],
      [6, 0],
    ]);
    expect(spellingsOf(61).map((s) => [s.letter, s.alter])).toEqual([
      [1, -1],
      [0, 1],
    ]);
    expect(spellingsOf(62, 2).map((s) => [s.letter, s.alter])).toEqual([
      [2, -2],
      [1, 0],
      [0, 2],
    ]);
  });
});

describe("clearVoiceSpan", () => {
  const bar = () => [
    { id: "bass", pitch: 40, start: 0, duration: 4 },
    { id: "a", pitch: 64, start: 0, duration: 1 },
    { id: "b", pitch: 65, start: 1, duration: 1 },
    { id: "c", pitch: 67, start: 2, duration: 2 },
  ];
  const all = () => true;
  const ids = (d: { id: string }[]) => d.map((n) => n.id);

  it("reads a held bass under moving notes as voice 2 by the automatic rule", () => {
    const v = voicesOnStaff(bar(), all);
    expect(v.get("bass")).toBe(2);
    expect(v.get("b")).toBe(1);
  });

  it("entering in voice 1 clears only voice-1 notes of the span and leaves the held bass whole", () => {
    const draft = bar();
    clearVoiceSpan(draft, 1, 2, all, 1);
    expect(ids(draft)).toEqual(["bass", "a"]);
    expect(draft[0].duration).toBe(4);
  });

  it("entering in voice 2 clears the bass and leaves the melody", () => {
    const draft = bar();
    clearVoiceSpan(draft, 0, 4, all, 2);
    expect(ids(draft)).toEqual(["a", "b", "c"]);
  });

  it("shortens only a note of the target voice that runs into the span", () => {
    const draft = bar();
    clearVoiceSpan(draft, 2, 1, all, 1);
    expect(draft.find((n) => n.id === "bass")!.duration).toBe(4);
    expect(draft.find((n) => n.id === "c")).toBeUndefined();
  });

  it("an explicit voice wins over the automatic rule", () => {
    const draft = bar();
    // chosen voice 1 for the bass: the moving notes then fall in voice 2, so voice 1 holds the bass alone
    clearVoiceSpan(draft, 0, 1, all, 1, { bass: 1 });
    expect(ids(draft)).toEqual(["a", "b", "c"]);
  });

  it("without a second voice it clears like clearSpan", () => {
    const one = [
      { id: "x", pitch: 60, start: 0, duration: 1 },
      { id: "y", pitch: 62, start: 1, duration: 1 },
    ];
    clearVoiceSpan(one, 1, 1, all, 1);
    expect(ids(one)).toEqual(["x"]);
  });

  it("leaves notes of the other staff alone", () => {
    const draft = [
      { id: "hi", pitch: 72, start: 0, duration: 1 },
      { id: "lo", pitch: 40, start: 0, duration: 1 },
    ];
    clearVoiceSpan(draft, 0, 1, (n) => n.pitch >= 60, 1);
    expect(ids(draft)).toEqual(["lo"]);
  });
});

describe("clearSpan", () => {
  it("removes notes starting inside the span and shortens one that runs into it, on the given staff only", () => {
    const draft = [
      { start: 0, duration: 2, pitch: 60 },
      { start: 2, duration: 1, pitch: 62 },
      { start: 2, duration: 1, pitch: 40 },
      { start: 3, duration: 1, pitch: 64 },
    ];
    clearSpan(draft, 1, 2, (n) => n.pitch >= 60);
    expect(draft).toEqual([
      { start: 0, duration: 1, pitch: 60 },
      { start: 2, duration: 1, pitch: 40 },
      { start: 3, duration: 1, pitch: 64 },
    ]);
  });
});

describe("resolveSpelling", () => {
  it("accepts a name with or without its octave, and sharp or flat for a black key", () => {
    expect(resolveSpelling(59, "Cb")).toBe("Cb");
    expect(resolveSpelling(59, "Cb4")).toBe("Cb");
    expect(resolveSpelling(61, "flat")).toBe("flat");
    expect(resolveSpelling(61, "C#")).toBe("C#");
  });
  it("names what is accepted when the text does not fit", () => {
    expect(() => resolveSpelling(60, "sharp")).toThrow(/Accepted: "Dbb", "C", "B#"/);
    expect(() => resolveSpelling(59, "Cb5")).toThrow(/octave 5.*octave 4 as Cb4/);
    expect(() => resolveSpelling(59, "D")).toThrow(/not a spelling of MIDI pitch 59/);
  });
});
