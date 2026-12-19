/**
 * Key signatures, checked against music21 as the answer key. Its source (BSD-3-Clause) was read, never run or copied: each
 * case below is an input and expected output taken from a doctest in music21/key.py, with the line of its `>>>` call.
 * The rest are the same facts worked out for all 15 keys.
 */
import { openDawProject, saveDawProject } from "@audiorective/daw/dawproject";
import { describe, expect, it } from "vitest";
import { keyExt, measureMapOf, midiClip, readKey, readOperation, readParts, setKey, setKeyOperation, setTimeSignature } from "../src/binding";
import { builtinRegistry } from "../src/score/builtin";
import { INSTRUMENTS, writtenKey } from "../src/score/instruments";
import { LETTERS, LETTER_PC, MAJOR_KEYS, alteredLetters, keyAlter, keyLabel, keyName, majorTonic, signatureText, tonicName } from "../src/score/key";
import { uniformMap } from "../src/score/meter";
import { layoutStaff, pitchName, spell, type SourceNote } from "../src/score/notation";
import { createScore } from "../src/templates";

/** Tonic of a major key as "F#" or "Bb" (plain ASCII, like music21's names). */
const ascii = (fifths: number, mode?: "minor") => tonicName(fifths, mode).replace("♯", "#").replace("♭", "b");
/** The pitch class of a key's tonic, from the circle of fifths: seven semitones per step. */
const tonicPc = (fifths: number) => (((fifths * 7) % 12) + 12) % 12;
const SHARP_LETTERS = ["F", "C", "G", "D", "A", "E", "B"];
const FLAT_LETTERS = ["B", "E", "A", "D", "G", "C", "F"];

describe("key names (music21 key.py: sharpsToPitch, pitchToSharps, asKey)", () => {
  it.each([
    [1, "G", 93],
    [2, "D", 95],
    [-2, "Bb", 97],
    [-6, "Gb", 99],
    [6, "F#", 104],
  ])("sharpsToPitch(%d) is %s (key.py:%d)", (fifths, tonic) => {
    expect(ascii(fifths)).toBe(tonic);
  });

  it.each([
    ["C", 0, 181],
    ["D", 2, 187],
    ["Eb", -3, 189],
    ["A", 3, 191],
    ["F#", 6, 195],
    ["Gb", -6, 197],
    ["C#", 7, 199],
  ])("pitchToSharps('%s') is %d, so tonicName(%d) names it (key.py:%d)", (tonic, fifths) => {
    expect(ascii(fifths)).toBe(tonic);
    expect(keyLabel({ fifths })).toBe(`${tonicName(fifths)} 大調`);
  });

  it.each([
    ["C", -3, 183],
    ["A", 0, 185],
    ["E", 1, 193],
    ["B", 2, 404],
  ])("the minor key on %s has signature %d (key.py:%d)", (tonic, fifths) => {
    expect(ascii(fifths, "minor")).toBe(tonic);
    expect(keyName({ fifths, mode: "minor" })).toBe(`${tonic} minor`);
  });

  it("names every one of the 15 major keys by stacking fifths from C (the construction in sharpsToPitch, key.py:88-)", () => {
    expect(MAJOR_KEYS).toHaveLength(15);
    expect(new Set(MAJOR_KEYS).size).toBe(15);
    const names = MAJOR_KEYS.map((f) => ascii(f));
    expect(names).toEqual(["C", "G", "D", "A", "E", "B", "F#", "C#", "F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb"]);
    for (const f of MAJOR_KEYS) {
      const { letter, alter } = majorTonic(f);
      expect((LETTER_PC[letter] + alter + 12) % 12).toBe(tonicPc(f));
    }
  });

  it("shows the signature as a count of sharps or flats", () => {
    expect(MAJOR_KEYS.map(signatureText)).toEqual(["0", "1♯", "2♯", "3♯", "4♯", "5♯", "6♯", "7♯", "1♭", "2♭", "3♭", "4♭", "5♭", "6♭", "7♭"]);
  });
});

describe("what a signature alters (music21 key.py: KeySignature.alteredPitches, accidentalByStep)", () => {
  const names = (f: number) => alteredLetters(f).map((a) => a.letter + (a.alter > 0 ? "#" : "b"));
  it.each([
    [3, ["F#", "C#", "G#"], 459],
    [1, ["F#"], 462],
    [-3, ["Bb", "Eb", "Ab"], 470],
    [-1, ["Bb"], 474],
    [-6, ["Bb", "Eb", "Ab", "Db", "Gb", "Cb"], 478],
  ])("signature %d alters %j (key.py:%d)", (fifths, expected) => {
    expect(names(fifths)).toEqual(expected);
  });

  it("alters the first n letters of F C G D A E B, or of B E A D G C F, for all 15 keys", () => {
    for (const f of MAJOR_KEYS) {
      const expected = f >= 0 ? SHARP_LETTERS.slice(0, f).map((l) => `${l}#`) : FLAT_LETTERS.slice(0, -f).map((l) => `${l}b`);
      expect(names(f)).toEqual(expected);
    }
  });

  // accidentalByStep: the alteration a signature gives a step. Letters here count C = 0 ... B = 6.
  const step = (l: string) => LETTERS.indexOf(l.toLowerCase() as (typeof LETTERS)[number]);
  it.each([
    [1, "F", 1, 555],
    [1, "G", 0, 557],
    [-1, "B", -1, 562],
    [4, "C", 1, 600],
    [4, "E", 0, 601],
    [-4, "A", -1, 603],
    [-4, "F", 0, 604],
    [-4, "B", -1, 614],
  ])("signature %d gives %s an alteration of %d (key.py:%d)", (fifths, letter, alter) => {
    expect(keyAlter(step(letter), fifths)).toBe(alter);
  });
});

describe("transposing a key signature (music21 key.py: KeySignature.transpose)", () => {
  it.each([
    // by a perfect fifth (7 semitones): D major to A major (key.py:661)
    [2, 7, 3, 661],
    // by a semitone, the integer form: C to D flat, D flat to D, D to E flat (key.py:683-690)
    [0, 1, -5, 684],
    [-5, 1, 2, 687],
    [2, 1, -3, 690],
  ])("a piece in %d moved by %d semitones is written with %d (key.py:%d)", (fifths, semitones, written) => {
    expect(writtenKey(fifths, semitones)).toBe(written);
  });

  it("takes the simpler enharmonic key when an integer transposition needs more than six accidentals (key.py:710)", () => {
    expect(writtenKey(6, 2)).toBe(-4); // F# major up a tone is G# major (8 sharps), written as A flat major
    expect(writtenKey(7, 2)).toBe(-3); // C# major up a tone is D# major (9 sharps): E flat major
    expect(writtenKey(5, 2)).toBe(-5); // B major up a tone is C# major (7 sharps): D flat major
    expect(writtenKey(-7, 2)).toBe(-5); // C flat major up a tone is D flat major
  });

  it("moves the tonic up a whole tone for a B flat instrument, in every one of the 15 keys, with at most six accidentals", () => {
    for (const f of MAJOR_KEYS) {
      const k = writtenKey(f, INSTRUMENTS.clarinet.transpose);
      expect(tonicPc(k)).toBe((tonicPc(f) + 2) % 12);
      expect(Math.abs(k)).toBeLessThanOrEqual(6);
    }
  });

  it("leaves octave instruments in the piece's own signature, even at seven accidentals", () => {
    for (const f of MAJOR_KEYS) expect(writtenKey(f, INSTRUMENTS.guitar.transpose)).toBe(f);
    expect(writtenKey(7, 0)).toBe(7);
    expect(writtenKey(-7, 24)).toBe(-7);
  });

  it("gives flute, clarinet and trumpet their signatures in D flat major", () => {
    expect(["flute", "clarinet", "trumpet"].map((id) => writtenKey(-5, INSTRUMENTS[id as "flute"].transpose))).toEqual([-5, -3, -3]);
  });
});

/** The seven notes of the major scale from the tonic of `fifths`, spelled by the rules: ASCII names with octave 4. */
function scaleNames(fifths: number): string[] {
  const tonic = tonicPc(fifths) + 60;
  return [0, 2, 4, 5, 7, 9, 11].map((step) =>
    pitchName(tonic + step, undefined, fifths)
      .replace("♯", "#")
      .replace("♭", "b")
      .slice(0, -1),
  );
}

describe("spelling follows the key", () => {
  it.each(MAJOR_KEYS.map((f) => [f]))("spells the scale of %d as consecutive letters, with the signature's alterations", (fifths) => {
    const { letter } = majorTonic(fifths);
    const spelled = scaleNames(fifths);
    expect(spelled.map((n) => n[0])).toEqual(Array.from({ length: 7 }, (_, i) => LETTERS[(letter + i) % 7].toUpperCase()));
    expect(spelled.map((n) => n.slice(1))).toEqual(
      Array.from({ length: 7 }, (_, i) => {
        const alter = keyAlter((letter + i) % 7, fifths);
        return alter > 0 ? "#" : alter < 0 ? "b" : "";
      }),
    );
  });

  it("writes E sharp in F sharp major and C flat in G flat major (and the three keys beyond five accidentals)", () => {
    expect(scaleNames(6)).toEqual(["F#", "G#", "A#", "B", "C#", "D#", "E#"]);
    expect(scaleNames(-6)).toEqual(["Gb", "Ab", "Bb", "Cb", "Db", "Eb", "F"]);
    expect(scaleNames(7)).toEqual(["C#", "D#", "E#", "F#", "G#", "A#", "B#"]);
    expect(scaleNames(-7)).toEqual(["Cb", "Db", "Eb", "Fb", "Gb", "Ab", "Bb"]);
    expect(spell(65, undefined, 6)).toEqual({ letter: 2, alter: 1, octave: 4 }); // F4 is E#4
    expect(spell(71, undefined, -6)).toEqual({ letter: 0, alter: -1, octave: 5 }); // B4 is Cb5
    expect(spell(60, undefined, 7)).toEqual({ letter: 6, alter: 1, octave: 3 }); // C4 is B#3
  });

  it("takes sharps for other notes in sharp keys and flats in flat keys; white keys stay natural", () => {
    const outside = (fifths: number) =>
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
        .filter(
          (pc) => !scaleNames(fifths).some((n) => (LETTER_PC["CDEFGAB".indexOf(n[0])] + (n[1] === "#" ? 1 : n[1] === "b" ? -1 : 0) + 12) % 12 === pc),
        )
        .map((pc) =>
          pitchName(60 + pc, undefined, fifths)
            .replace("♯", "#")
            .replace("♭", "b")
            .slice(0, -1),
        );
    expect(outside(1)).toEqual(["C#", "D#", "F", "G#", "A#"]); // G major
    expect(outside(2)).toEqual(["C", "D#", "F", "G#", "A#"]); // D major: C natural, then sharps
    expect(outside(-1)).toEqual(["Db", "Eb", "Gb", "Ab", "B"]); // F major
    expect(outside(-3)).toEqual(["Db", "E", "Gb", "A", "B"]); // E flat major
    expect(outside(0)).toEqual(["C#", "Eb", "F#", "G#", "Bb"]); // C major keeps its usual black keys
  });

  it("lets a per-note enharmonic choice win over the key, for black keys", () => {
    expect(spell(66, "flat", 6)).toEqual({ letter: 4, alter: -1, octave: 4 }); // G flat in F sharp major
    expect(spell(70, "sharp", -2)).toEqual({ letter: 5, alter: 1, octave: 4 }); // A sharp in B flat major
    expect(spell(61, "flat", 0)).toEqual({ letter: 1, alter: -1, octave: 4 });
    // a white key has no other spelling to choose, so the choice is ignored there
    expect(spell(65, "flat", 6)).toEqual({ letter: 2, alter: 1, octave: 4 });
  });

  it("keeps the old spelling in C and in the keys up to five accidentals", () => {
    for (const f of [0, 1, 2, 3, 4, 5, -1, -2, -3, -4, -5])
      for (let pitch = 48; pitch < 84; pitch++) {
        const s = spell(pitch, undefined, f);
        const white = [0, 2, 4, 5, 7, 9, 11].includes(pitch % 12);
        // a white key is written as itself, unless it is a note of the scale spelled by an altered letter
        if (white && keyAlter(s.letter, f) === 0) expect(s.alter).toBe(0);
        expect((s.octave + 1) * 12 + LETTER_PC[s.letter] + s.alter).toBe(pitch);
      }
  });
});

let next = 0;
const note = (pitch: number, start: number, duration = 1): SourceNote => ({ id: `n${next++}`, pitch, start, duration });
const show = (notes: SourceNote[], key: number, transpose = 0) =>
  layoutStaff(notes, uniformMap([4, 4], 1), {}, key, transpose)[0]
    .filter((e) => !e.rest)
    .map((e) => e.keys.map((k) => k.key + (k.accidental ?? "")).join("+"));

describe("accidentals against the signature", () => {
  it("prints none for the notes of the signature, and a natural for a note the signature alters", () => {
    expect(show([note(66, 0), note(65, 1), note(64, 2)], 6)).toEqual(["f#/4", "e#/4", "e/4n"]); // F#, E# (in the signature), E natural
    expect(show([note(71, 0), note(70, 1)], -7)).toEqual(["cb/5", "bb/4"]); // C flat and B flat are both in the signature
    expect(show([note(60, 0), note(61, 1)], 7)).toEqual(["b#/3", "c#/4"]);
  });

  it("carries an accidental to the bar line, then starts again from the signature", () => {
    // G major: F natural (needs a natural), F natural again (carried: none), F sharp (the natural is still in force: a sharp)
    expect(show([note(65, 0), note(65, 1), note(66, 2)], 1)).toEqual(["f/4n", "f/4", "f#/4#"]);
    const [m1, m2] = layoutStaff([note(65, 3), note(65, 4)], uniformMap([4, 4], 2), {}, 1);
    expect(m1.at(-1)!.keys[0].accidental).toBe("n");
    expect(m2[0].keys[0].accidental).toBe("n"); // the new bar forgets the natural
  });

  it("writes a transposing part in its own signature: sounding C major is D major on a B flat clarinet", () => {
    // sounding C4 on a clarinet is written D4 (no sign), sounding Bb3 is written C4: C sharp in D major, so a natural
    expect(show([note(60, 0), note(58, 1)], writtenKey(0, 2), 2)).toEqual(["d/4", "c/4n"]);
  });
});

describe("the key in the Project", () => {
  const setup = () => {
    const { project } = createScore("winds");
    project.operations.register(setKeyOperation());
    return project;
  };

  it("starts in C major, or in the template's key", () => {
    expect(readKey(setup())).toEqual({ fifths: 0 });
    expect(readKey(createScore("jig").project)).toEqual({ fifths: 1 });
  });

  it("sets the key in one undo step by an operation and undoes it", () => {
    const project = setup();
    const result = project.operations.call("score.setKey", { fifths: -5, mode: "major" }, { author: "agent" }) as { key: string };
    expect(result.key).toBe("Db major");
    expect(readKey(project)).toEqual({ fifths: -5, mode: "major" });
    expect(project.cells.historyEntries.value.filter((e) => e.side === "undo")).toHaveLength(1);
    expect(project.undo({ author: "agent" }).status).toBe("applied");
    expect(readKey(project)).toEqual({ fifths: 0 });
    expect(project.redo({ author: "agent" }).status).toBe("applied");
    expect(readKey(project).fifths).toBe(-5);
  });

  it("rejects a signature outside -7 to 7 and an unknown mode, changing nothing", () => {
    const project = setup();
    for (const args of [{ fifths: 8 }, { fifths: -8 }, { fifths: 1.5 }, { fifths: 2, mode: "dorian" as never }])
      expect(() => project.edit("bad", () => void setKey(project, args))).toThrow(RangeError);
    expect(readKey(project)).toEqual({ fifths: 0 });
    expect(project.cells.historyEntries.value).toEqual([]);
  });

  it("does not change what the piece sounds like: only the score extension moves", () => {
    const project = setup();
    const before = JSON.stringify(project.tracks.map((t) => t.clips.map((c) => (c.kind === "midi" ? c.midi.notes.value : null))));
    project.edit("key", () => void setKey(project, { fifths: 3 }));
    expect(JSON.stringify(project.tracks.map((t) => t.clips.map((c) => (c.kind === "midi" ? c.midi.notes.value : null))))).toBe(before);
  });

  it("tells an agent the key in score.read, and spells the pitches in it", () => {
    const { project } = createScore("jig");
    project.operations.register(readOperation(() => ({ registry: builtinRegistry(), beatsPerSecond: 2 })));
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain("Key G major (1 sharps)");
    expect(text).toContain("F#5 e");
    project.edit("key", () => void setKey(project, { fifths: -2 }));
    expect(project.operations.call("score.read", {}) as string).toContain("Key Bb major (2 flats)");
  });

  it("keeps the meter changes, the key and the notes through save and reopen", () => {
    const { project } = createScore("demo");
    project.edit("meter", () => void setTimeSignature(project, { numerator: 3, denominator: 4, fromMeasure: 4 }));
    project.edit("meter", () => void setTimeSignature(project, { numerator: 6, denominator: 8, fromMeasure: 7 }));
    project.edit("key", () => void setKey(project, { fifths: -3, mode: "minor" }));
    const reopened = openDawProject(saveDawProject(project)).project;
    expect(reopened.meterMap.changes).toEqual(project.meterMap.changes);
    expect(reopened.meterMap.changes).toHaveLength(2);
    expect(reopened.extension(keyExt).value).toEqual({ fifths: -3, mode: "minor" });
    const notes = (p: typeof project) =>
      readParts(p).map((part) => midiClip(p, part.clipId)!.midi.notes.value.map((n) => [n.pitch, n.start, n.duration]));
    expect(notes(reopened)).toEqual(notes(project));
    expect(measureMapOf(reopened).measures.map((m) => [m.startBeat, m.numerator, m.denominator])).toEqual(
      measureMapOf(project).measures.map((m) => [m.startBeat, m.numerator, m.denominator]),
    );
  });
});
