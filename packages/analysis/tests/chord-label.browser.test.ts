import { describe, expect, test } from "vitest";
import { chordLabel } from "../src/chords";
import chordNames from "./fixtures/lv-chordia-chords.json";

describe("chordLabel", () => {
  test.each([
    // the spec's examples
    ["C:maj", "C"],
    ["A:min7", "Am7"],
    ["D:maj/3", "D/F#"],
    ["N", "N.C."],
    ["X", "?"],
    // triads and the qualities of the LV vocabulary
    ["C:min", "Cm"],
    ["C:dim", "Cdim"],
    ["C:aug", "Caug"],
    ["C:sus2", "Csus2"],
    ["C:sus4", "Csus4"],
    ["G:sus4(b7)", "G7sus4"],
    ["C:7", "C7"],
    ["C:maj7", "Cmaj7"],
    ["C:min7", "Cm7"],
    ["C:dim7", "Cdim7"],
    ["B:hdim7", "Bm7b5"],
    ["C:9", "C9"],
    ["C:maj9", "Cmaj9"],
    ["C:min9", "Cm9"],
    ["C:11", "C11"],
    ["C:13", "C13"],
    // roots keep their spelling
    ["Eb:maj", "Eb"],
    ["F#:min7", "F#m7"],
    ["Bb:7", "Bb7"],
    ["C#:maj7", "C#maj7"],
    // bass degrees of the LV vocabulary
    ["C:maj/3", "C/E"],
    ["C:maj/5", "C/G"],
    ["C:maj/2", "C/D"],
    ["C:maj/b7", "C/Bb"],
    ["C:min/b3", "Cm/Eb"],
    ["C:min/5", "Cm/G"],
    ["C:min/2", "Cm/D"],
    ["C:min/b7", "Cm/Bb"],
    ["D:maj/3", "D/F#"],
    ["A:min/b3", "Am/C"],
    ["A:min/b7", "Am/G"],
    ["E:maj/5", "E/B"],
    ["F#:maj/3", "F#/A#"],
    ["Bb:maj/3", "Bb/D"],
    ["Eb:maj/5", "Eb/Bb"],
    ["Ab:min/b7", "Abm/Gb"],
    ["C#:maj/b7", "C#/B"],
    ["B:maj/2", "B/C#"],
    ["F:maj/2", "F/G"],
    // E# and B# are written as the notes they sound as
    ["C#:maj/3", "C#/F"],
    ["G#:maj/3", "G#/C"],
    // general Harte: a bare root is major; other shorthands and degree lists
    ["G", "G"],
    ["D:min6", "Dm6"],
    ["D:maj6", "D6"],
    ["D:minmaj7", "Dm(maj7)"],
    ["D:5", "D5"],
    ["D:maj(9)", "Dadd9"],
    ["D:min7(9)", "Dm7(9)"],
    ["D:maj7/7", "Dmaj7/C#"],
    ["D:maj/#4", "D/G#"],
    ["D:maj/9", "D/E"],
  ])("%s is shown as %s", (harte, shown) => {
    expect(chordLabel(harte)).toBe(shown);
  });

  test("a label it does not understand comes back unchanged and nothing throws", () => {
    for (const odd of ["", "H:maj", "C:wobble", "C:maj/x", "C:maj/", "hello", "C:maj/b", "NC", "n"]) expect(chordLabel(odd)).toBe(odd);
  });

  test("every label of the LV vocabulary has a display form, distinct for distinct chords and never the Harte text", () => {
    const names = (chordNames as { name: string }[]).map((entry) => entry.name);
    expect(names).toHaveLength(301);
    const shown = names.map(chordLabel);
    for (let i = 0; i < names.length; i++) {
      if (names[i] !== "N") expect(shown[i], names[i]).not.toContain(":");
      expect(shown[i]).not.toBe("");
    }
    expect(shown[names.indexOf("N")]).toBe("N.C.");
    // `C:maj/3` and `A:min/b3` are different chords with different bass notes; a distinct label per distinct chord keeps the display lossless for this vocabulary
    expect(new Set(shown).size).toBe(301);
  });

  test("is pure: the same input gives the same output and the Harte string is not modified", () => {
    const harte = "A:min7/b7";
    expect(chordLabel(harte)).toBe("Am7/G");
    expect(chordLabel(harte)).toBe("Am7/G");
    expect(harte).toBe("A:min7/b7");
  });
});
