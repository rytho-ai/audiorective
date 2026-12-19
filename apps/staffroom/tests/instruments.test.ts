import { describe, expect, it } from "vitest";
import { INSTRUMENTS, finger, isTab, writtenKey } from "../src/score/instruments";

const GUITAR = [64, 59, 55, 50, 45, 40];

describe("finger", () => {
  it("plays each pitch at its lowest fret", () => {
    expect(finger([40], GUITAR)).toEqual([{ string: 6, fret: 0 }]);
    expect(finger([67], GUITAR)).toEqual([{ string: 1, fret: 3 }]);
  });

  it("puts the notes of a chord on different strings", () => {
    // an open E major shape, highest note first
    const f = finger([64, 59, 56, 52, 47, 40], GUITAR);
    expect(new Set(f.map((x) => x!.string)).size).toBe(6);
    f.forEach((x, i) => expect(GUITAR[x!.string - 1] + x!.fret).toBe([64, 59, 56, 52, 47, 40][i]));
  });

  it("keeps a chosen string and fret when it still sounds the pitch", () => {
    const fixed = new Map([[0, { string: 3, fret: 9 }]]);
    expect(finger([64], GUITAR, fixed)).toEqual([{ string: 3, fret: 9 }]);
    // a stale choice that no longer matches the pitch is re-fingered
    expect(finger([65], GUITAR, fixed)).toEqual([{ string: 1, fret: 1 }]);
  });

  it("returns undefined for a pitch no free string can reach", () => {
    expect(finger([30], GUITAR)).toEqual([undefined]);
  });
});

describe("instrument data", () => {
  it("shows the B♭ key signature shift and none for octave instruments", () => {
    expect(writtenKey(0, INSTRUMENTS.clarinet.transpose)).toBe(2);
    expect(writtenKey(-1, INSTRUMENTS.trumpet.transpose)).toBe(1);
    expect(writtenKey(0, INSTRUMENTS.guitar.transpose)).toBe(0);
    expect(writtenKey(5, 2)).toBe(-5); // B major on a B♭ instrument is written in D♭
  });

  it("gives guitar and bass a linked tab staff and the viola an alto clef", () => {
    expect(INSTRUMENTS.guitar.staves.map((s) => (isTab(s) ? "tab" : s.clef))).toEqual(["treble", "tab"]);
    expect(INSTRUMENTS.bassguitar.staves.filter(isTab)[0].tab).toHaveLength(4);
    expect(INSTRUMENTS.viola.staves[0]).toEqual({ clef: "alto" });
  });
});
