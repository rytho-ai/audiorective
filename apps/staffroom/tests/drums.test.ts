import { describe, expect, it } from "vitest";
import {
  DRUM_PATTERNS,
  GM_DRUMS,
  drumForKey,
  drumTokens,
  formatDrumPattern,
  keyForShortcut,
  layoutDrumStaff,
  parseDrumPattern,
  readDrumStaff,
  staffStep,
  type DrumEvent,
  type DrumMap,
} from "../src/score/drums";
import { uniformMap, type Signature } from "../src/score/meter";
import type { SourceNote } from "../src/score/notation";

const BD = 36;
const SD = 38;
const HH = 42;
const HHO = 46;
const HHP = 44;
const CR = 49;

let next = 0;
const hit = (pitch: number, beat: number, duration = 0.25): SourceNote => ({ id: `n${next++}`, pitch, start: beat, duration });
const lay = (notes: SourceNote[], sig: Signature = [4, 4], bars = 1, options = {}) => layoutDrumStaff(notes, uniformMap(sig, bars), options);
const tok = (events: readonly DrumEvent[]) => drumTokens(events, { ids: false });
/** Per measure: [up tokens, down tokens]. */
const show = (notes: SourceNote[], sig: Signature = [4, 4], bars = 1, options = {}) =>
  lay(notes, sig, bars, options).measures.map((m) => [tok(m.up), tok(m.down)]);

describe("the drum map", () => {
  it("covers the General MIDI keys asked for, each in one piece", () => {
    const keys = [35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 53, 54, 56, 57];
    for (const k of keys) expect(drumForKey(k), `key ${k}`).toBeDefined();
    const all = GM_DRUMS.flatMap((p) => p.keys);
    expect(new Set(all).size).toBe(all.length);
    expect(drumForKey(35)?.id).toBe("bd");
    expect(drumForKey(40)?.id).toBe("sd");
    expect(drumForKey(57)?.id).toBe("cr");
    expect(drumForKey(0)).toBeUndefined();
  });

  it("gives every piece its own position, notehead and articulation", () => {
    const seen = GM_DRUMS.map((p) => `${p.position} ${p.notehead} ${p.articulation ?? ""}`);
    expect(new Set(seen).size).toBe(seen.length);
    // The one shared position and notehead is the hi-hat; the open one differs by its circle.
    expect(GM_DRUMS.filter((p) => p.position === "g/5" && p.notehead === "x").map((p) => p.id)).toEqual(["hh", "hho"]);
  });

  it("uses the agreed conventions for the common pieces", () => {
    const at = (id: string) => GM_DRUMS.find((p) => p.id === id)!;
    expect([at("bd").position, at("bd").notehead]).toEqual(["f/4", "normal"]);
    expect([at("sd").position, at("sd").notehead]).toEqual(["c/5", "normal"]);
    expect([at("hh").position, at("hh").notehead]).toEqual(["g/5", "x"]);
    expect([at("hhp").position, at("hhp").notehead]).toEqual(["d/4", "x"]);
    expect([at("rd").position, at("rd").notehead]).toEqual(["f/5", "x"]);
    expect([at("rb").position, at("rb").notehead]).toEqual(["f/5", "diamond"]);
    expect([at("cr").position, at("cr").notehead]).toEqual(["a/5", "x"]);
    expect(at("hho").articulation).toBe("open");
    expect(staffStep("e/4")).toBe(0);
    expect(staffStep("f/5")).toBe(8);
    expect(staffStep("a/5")).toBe(10);
    expect(staffStep("d/4")).toBe(-1);
  });

  it("matches MuseScore's standard drumset: position, notehead and voice of every piece", () => {
    // MuseScore share/instruments/instruments.xml (id "drumset"), line n = step 8 - n; see the comment on GM_DRUMS.
    const expected: Record<string, [string, string, string]> = {
      hhp: ["d/4", "x", "down"],
      bd: ["f/4", "normal", "down"],
      lft: ["g/4", "normal", "up"],
      hft: ["a/4", "normal", "up"],
      lt: ["b/4", "normal", "up"],
      sd: ["c/5", "normal", "up"],
      ss: ["c/5", "x", "up"],
      lmt: ["d/5", "normal", "up"],
      hmt: ["e/5", "normal", "up"],
      tb: ["e/5", "diamond", "up"],
      cb: ["e/5", "triangle", "up"],
      ht: ["f/5", "normal", "up"],
      rd: ["f/5", "x", "up"],
      rb: ["f/5", "diamond", "up"],
      hh: ["g/5", "x", "up"],
      hho: ["g/5", "x", "up"],
      cl: ["a/5", "triangle", "up"],
      cr: ["a/5", "x", "up"],
    };
    expect(Object.fromEntries(GM_DRUMS.map((p) => [p.id, [p.position, p.notehead, p.voice]]))).toEqual(expected);
    // The map is in staff order from the bottom, which is the order the arrow keys step through.
    const steps = GM_DRUMS.map((p) => staffStep(p.position));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it("uses MuseScore's drum input letters where it has them", () => {
    const letter = (id: string) => GM_DRUMS.find((p) => p.id === id)!.shortcut;
    expect(["bd", "sd", "hh", "hho", "cr", "rd", "hmt", "hft"].map(letter)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);
    // Letters the app already gives another job stay free of drum pieces.
    for (const taken of ["N", "S", "J", "R", "V", "Q", "O"]) expect(GM_DRUMS.map((p) => p.shortcut)).not.toContain(taken);
  });

  it("puts hands in the up voice and feet in the down voice, with names in both languages", () => {
    expect(GM_DRUMS.filter((p) => p.voice === "down").map((p) => p.id)).toEqual(["hhp", "bd"]);
    for (const p of GM_DRUMS) {
      expect(p.name.en).not.toBe("");
      expect(p.name.zh).not.toBe("");
      expect(p.shortcut).toMatch(/^[A-Z]$/);
    }
  });

  it("has unique shortcuts and finds a key by letter, in either case", () => {
    const letters = GM_DRUMS.map((p) => p.shortcut);
    expect(new Set(letters).size).toBe(letters.length);
    expect(keyForShortcut("A")).toBe(BD);
    expect(keyForShortcut("b")).toBe(SD);
    expect(keyForShortcut("c")).toBe(HH);
    expect(keyForShortcut("1")).toBeUndefined();
  });

  it("works with a map the app supplies", () => {
    const custom: DrumMap = [{ ...GM_DRUMS[0], id: "kick", keys: [60], shortcut: "K" }];
    expect(drumForKey(60, custom)?.id).toBe("kick");
    expect(keyForShortcut("k", custom)).toBe(60);
    const out = lay([hit(60, 0)], [4, 4], 1, { drums: custom });
    expect(out.measures[0].down[0].keys[0].pieceId).toBe("kick");
    expect(out.problems).toEqual([]);
  });
});

describe("a basic rock beat", () => {
  const notes = () => parseDrumPattern(DRUM_PATTERNS.rock).notes;

  it("lays out the hands in the up voice and the foot in the down voice", () => {
    expect(show(notes())).toEqual([["hh e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e", "bd q | r q | bd q | r q"]]);
  });

  it("returns the exact events, keys, positions and noteheads", () => {
    const [m] = lay(notes()).measures;
    expect(m.up.map((e) => [e.start, e.length, e.duration, e.keys.map((k) => `${k.pieceId}:${k.key}:${k.notehead}`)])).toEqual([
      [0, 24, "8", ["hh:g/5:x"]],
      [24, 24, "8", ["hh:g/5:x"]],
      [48, 24, "8", ["hh:g/5:x", "sd:c/5:normal"]],
      [72, 24, "8", ["hh:g/5:x"]],
      [96, 24, "8", ["hh:g/5:x"]],
      [120, 24, "8", ["hh:g/5:x"]],
      [144, 24, "8", ["hh:g/5:x", "sd:c/5:normal"]],
      [168, 24, "8", ["hh:g/5:x"]],
    ]);
    expect(m.down.map((e) => [e.start, e.length, e.duration, e.rest, e.keys.map((k) => `${k.pieceId}:${k.key}`)])).toEqual([
      [0, 48, "q", false, ["bd:f/4"]],
      [48, 48, "q", true, []],
      [96, 48, "q", false, ["bd:f/4"]],
      [144, 48, "q", true, []],
    ]);
    expect(m.up.every((e) => e.voice === "up") && m.down.every((e) => e.voice === "down")).toBe(true);
    expect(m.up.every((e) => !e.tieNext && !e.tiedFrom)).toBe(true);
  });

  it("repeats over two measures", () => {
    const one = parseDrumPattern(DRUM_PATTERNS.rock).notes;
    const rows = show(one.concat(one.map((n) => ({ ...n, id: `b${n.id}`, start: n.start + 4 }))), [4, 4], 2);
    expect(rows[1]).toEqual(rows[0]);
  });
});

describe("the written length of a drum note", () => {
  it("ignores the stored duration", () => {
    const long = show([hit(BD, 0, 8), hit(SD, 1, 4)]);
    expect(long).toEqual(show([hit(BD, 0, 0.01), hit(SD, 1, 0.01)]));
    expect(long).toEqual([["r q | sd q | r h", "bd q | r q | r h"]]);
  });

  it("stops at the next onset of its own voice, not of the other voice", () => {
    expect(show([hit(BD, 1), hit(SD, 1.5)])).toEqual([["r q | r e | sd e | r h", "r q | bd q | r h"]]);
  });

  it("stops at the end of the beat when the gap is longer, never tying across beats", () => {
    expect(show([hit(HH, 0), hit(HH, 3)])[0][0]).toBe("hh q | r q | r q | hh q");
  });

  it("does not tie the last hit of a bar into the next bar", () => {
    const [a, b] = lay([hit(CR, 3), hit(CR, 4)], [4, 4], 2).measures;
    expect(tok(a.up)).toBe("r h | r q | cr q");
    expect(tok(b.up)).toBe("cr q | r q | r h");
    expect([...a.up, ...b.up].some((e) => e.tieNext || e.tiedFrom)).toBe(false);
  });

  it("writes a hit in the middle of a beat to the end of that beat", () => {
    expect(show([hit(HH, 0.5, 4)])[0][0]).toBe("r e | hh e | r q | r h");
  });

  it("uses the dotted-quarter beat in 6/8", () => {
    expect(show([hit(BD, 0)], [6, 8])).toEqual([["", "bd q. | r q."]]);
  });
});

describe("fills, triplets and other meters", () => {
  it("lays out a sixteenth-note tom fill and a crash on the next downbeat", () => {
    const fill = parseDrumPattern("hh: x.x.x.x.x.x. | ht: ............x... | hmt: .............x.. | lmt: ..............x. | lt: ...............x", {
      cell: "16",
    });
    const rows = show(
      [...fill.notes, { id: "crash", pitch: CR, start: 4, duration: 2 }, { id: "kick", pitch: BD, start: 4, duration: 0.25 }],
      [4, 4],
      2,
    );
    expect(rows[0][0]).toBe("hh e | hh e | hh e | hh e | hh e | hh e | ht s | hmt s | lmt s | lt s");
    expect(rows[1][0]).toBe("cr q | r q | r h");
    expect(rows[1][1]).toBe("bd q | r q | r h");
    const fillKeys = lay(fill.notes, [4, 4], 1)
      .measures[0].up.slice(-4)
      .map((e) => e.keys[0].key);
    expect(fillKeys).toEqual(["f/5", "e/5", "d/5", "b/4"]);
  });

  it("writes eighth triplets with the triplet marker and one group per beat", () => {
    const { notes } = parseDrumPattern("hh: xxxxxxxxxxxx | sd: ......x.....", { cell: "8t" });
    const [m] = lay(notes).measures;
    expect(tok(m.up)).toBe("hh et | hh et | hh et | hh et | hh et | hh et | hh+sd et | hh et | hh et | hh et | hh et | hh et");
    expect(m.up.every((e) => e.tuplet?.actual === 3 && e.tuplet.normal === 2)).toBe(true);
    expect(new Set(m.up.map((e) => e.tuplet!.id)).size).toBe(4);
    expect(m.up[0].length).toBe(16);
  });

  it("keeps a triplet in the up voice apart from a straight foot", () => {
    const { notes } = parseDrumPattern("hh: xxx | bd: x..", { cell: "8t" });
    const [m] = lay(notes).measures;
    expect(tok(m.up)).toBe("hh et | hh et | hh et | r q | r h");
    expect(tok(m.down)).toBe("bd q | r q | r h");
    expect(m.up[0].tuplet?.id).not.toBe(undefined);
    expect(m.down.some((e) => e.tuplet)).toBe(false);
  });

  it("writes a 6/8 groove on the dotted-quarter beat", () => {
    const { notes } = parseDrumPattern(DRUM_PATTERNS.sixEight, { signature: [6, 8] });
    expect(show(notes, [6, 8])).toEqual([["hh e | hh e | hh e | hh+sd e | hh e | hh e", "bd q. | r q."]]);
  });

  it("writes a 3/4 bar without hiding a beat", () => {
    const { notes } = parseDrumPattern("hh: xxxxxx | sd: ..x.x. | bd: x.....", { signature: [3, 4] });
    expect(show(notes, [3, 4])).toEqual([["hh e | hh e | hh+sd e | hh e | hh+sd e | hh e", "bd q | r q | r q"]]);
  });

  it("closes an open hi-hat with a pedal and a closed hit", () => {
    const [m] = lay([hit(HHO, 0), hit(HH, 0.5), hit(HHO, 1), hit(HHP, 2), hit(HH, 3)]).measures;
    expect(m.up.map((e) => e.keys.map((k) => `${k.pieceId}:${k.articulation ?? "-"}`).join("+") || "r")).toEqual([
      "hho:open",
      "hh:-",
      "hho:open",
      "r",
      "hh:-",
    ]);
    expect(m.up[0].keys[0]).toMatchObject({ key: "g/5", notehead: "x", articulation: "open" });
    expect(m.down.find((e) => !e.rest)?.keys[0]).toMatchObject({ pieceId: "hhp", key: "d/4", notehead: "x" });
    expect(tok(m.down)).toBe("r h | hhp q | r q");
  });
});

describe("empty voices", () => {
  it("shows nothing in the down voice when only the hands play", () => {
    expect(show([hit(SD, 0)])).toEqual([["sd q | r q | r h", ""]]);
  });

  it("shows nothing in the up voice when only the feet play", () => {
    expect(show([hit(BD, 0)])).toEqual([["", "bd q | r q | r h"]]);
  });

  it("shows one whole-measure rest when both voices are empty", () => {
    const [m] = lay([]).measures;
    expect(m.up).toHaveLength(1);
    expect(m.up[0]).toMatchObject({ rest: true, duration: "w", start: 0, length: 192, voice: "up" });
    expect(m.down).toEqual([]);
  });

  it("decides per measure", () => {
    const rows = show([hit(SD, 0), hit(BD, 8)], [4, 4], 3);
    expect(rows[1][0]).toBe("r w");
    expect(rows[1][1]).toBe("");
    expect(rows[2][0]).toBe("");
    expect(rows[2][1]).toBe("bd q | r q | r h");
    expect(rows[0][1]).toBe("");
  });

  it("uses a whole-measure rest of the meter's own length", () => {
    expect(lay([], [3, 4]).measures[0].up[0]).toMatchObject({ rest: true, length: 144 });
  });
});

describe("voice override", () => {
  it("moves a note to the other voice, and only that note", () => {
    const a = hit(BD, 0);
    const b = hit(BD, 2);
    const [m] = lay([a, b], [4, 4], 1, { voices: { [a.id]: "up" } }).measures;
    expect(tok(m.up)).toBe("bd q | r q | r h");
    expect(tok(m.down)).toBe("r h | bd q | r q");
    expect(m.up[0].keys[0].noteId).toBe(a.id);
  });

  it("makes a chord of pieces that share a voice", () => {
    const hat = hit(HH, 0);
    const kick = hit(BD, 0);
    const [m] = lay([hat, kick], [4, 4], 1, { voices: { [kick.id]: "up" } }).measures;
    expect(m.up[0].keys.map((k) => k.pieceId)).toEqual(["hh", "bd"]);
    expect(m.down).toEqual([]);
  });

  it("lets a note move to down and leave up with rests only where it is not empty", () => {
    const snare = hit(SD, 0);
    const [m] = lay([snare, hit(HH, 1)], [4, 4], 1, { voices: { [snare.id]: "down" } }).measures;
    expect(tok(m.down)).toBe("sd q | r q | r h");
    expect(tok(m.up)).toBe("r q | hh q | r h");
  });
});

describe("unknown keys", () => {
  it("reports an unknown key and writes it in the middle of the staff", () => {
    const odd = hit(60, 1);
    const layout = lay([hit(SD, 0), odd]);
    expect(layout.problems).toEqual([{ kind: "unknown-key", noteId: odd.id, key: 60 }]);
    const written = layout.measures[0].up.flatMap((e) => e.keys);
    expect(written.map((k) => [k.noteId, k.pieceId, k.key, k.notehead])).toContainEqual([odd.id, "unknown", "b/4", "normal"]);
    expect(written).toHaveLength(2);
  });

  it("keeps the unknown key in the voice an override names", () => {
    const odd = hit(60, 0);
    const [m] = lay([odd], [4, 4], 1, { voices: { [odd.id]: "down" } }).measures;
    expect(m.down[0].keys[0].pieceId).toBe("unknown");
    expect(m.up).toEqual([]);
  });
});

describe("the agent text", () => {
  it("writes kit-piece ids joined by +, with the value and the note ids", () => {
    const hat = hit(HH, 0);
    const kick = hit(BD, 0);
    const layout = lay([hat, kick, hit(HH, 0.5)], [4, 4], 1, { voices: { [kick.id]: "up" } });
    expect(drumTokens(layout.measures[0].up, { ids: false })).toBe("hh+bd e | hh e | r q | r h");
    expect(drumTokens(layout.measures[0].up.slice(0, 1))).toBe(`hh+bd e @${hat.id},${kick.id}`);
  });

  it("writes triplets and ties the way readScore does", () => {
    const { notes } = parseDrumPattern("hh: xxx", { cell: "8t" });
    expect(drumTokens(lay(notes).measures[0].up, { ids: false }).startsWith("hh et | hh et | hh et")).toBe(true);
    const tied: DrumEvent = { ...lay([hit(BD, 0)]).measures[0].down[0], tieNext: true, duration: "h", dots: 1 };
    expect(drumTokens([tied], { ids: false })).toBe("bd h.~");
    expect(drumTokens([{ ...tied, tieNext: false, tiedFrom: true }])).toBe("bd h.");
  });

  it("lists a staff measure by measure and voice, leaving out a silent voice", () => {
    const layout = lay(parseDrumPattern(DRUM_PATTERNS.rock).notes, [4, 4], 2);
    const lines = readDrumStaff(layout, { ids: false });
    expect(lines).toEqual([
      "drums m1 up: hh e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e",
      "drums m1 down: bd q | r q | bd q | r q",
      "drums m2 up: r w",
    ]);
    expect(readDrumStaff(layout, { label: "kit" })[0]).toMatch(/^kit m1 up: hh e @hh0 \| /);
  });
});

describe("the pattern helper", () => {
  it("reads lanes on an eighth grid with beats as starts", () => {
    const { notes, bars } = parseDrumPattern(DRUM_PATTERNS.rock);
    expect(bars).toBe(1);
    expect(notes.filter((n) => n.pitch === SD).map((n) => n.start)).toEqual([1, 3]);
    expect(notes.filter((n) => n.pitch === BD).map((n) => n.start)).toEqual([0, 2]);
    expect(notes.filter((n) => n.pitch === HH)).toHaveLength(8);
    expect(notes.map((n) => n.id)).toContain("sd2");
  });

  it("ignores spaces, pads short lanes and runs on over bars", () => {
    const { notes, bars } = parseDrumPattern("bd: x... x... x... x... | sd: ..x.");
    expect(bars).toBe(2);
    expect(notes.filter((n) => n.pitch === BD).map((n) => n.start)).toEqual([0, 2, 4, 6]);
    expect(notes.filter((n) => n.pitch === SD).map((n) => n.start)).toEqual([1]);
  });

  it("supports sixteenth and triplet cells and other meters", () => {
    expect(
      parseDrumPattern("hh: xxxxxxxxxxxxxxxx", { cell: "16" })
        .notes.map((n) => n.start)
        .slice(0, 3),
    ).toEqual([0, 0.25, 0.5]);
    expect(parseDrumPattern("hh: xxx", { cell: "8t" }).notes[1].start).toBeCloseTo(1 / 3);
    expect(parseDrumPattern("hh: xxxxxxxxxxxx", { cell: "16", signature: [6, 8] }).bars).toBe(1);
    expect(parseDrumPattern("hh: xxxxxxxxxxxxx", { cell: "16", signature: [6, 8] }).bars).toBe(2);
  });

  it("rejects what it cannot read", () => {
    expect(() => parseDrumPattern("zz: x...")).toThrow(RangeError);
    expect(() => parseDrumPattern("hh: x-x.")).toThrow(RangeError);
    expect(() => parseDrumPattern("hh x...")).toThrow(RangeError);
    expect(() => parseDrumPattern("hh: x", { signature: [7, 16] })).toThrow(RangeError);
  });

  it("round-trips through text and back", () => {
    for (const [text, options] of [
      [DRUM_PATTERNS.rock, {}],
      [DRUM_PATTERNS.sixEight, { signature: [6, 8] as Signature }],
      ["hh: xxxxxxxxxxxx | cr: x...........", { cell: "8t" as const }],
      ["bd: x...x...x...x... | sd: ..x...x.", {}],
    ] as const) {
      const first = parseDrumPattern(text, options);
      const formatted = formatDrumPattern(first.notes, { ...options, bars: first.bars });
      const second = parseDrumPattern(formatted, options);
      const byId = (a: SourceNote, b: SourceNote) => a.id.localeCompare(b.id);
      expect(second.notes.sort(byId)).toEqual(first.notes.sort(byId));
      expect(second.bars).toBe(first.bars);
    }
    expect(formatDrumPattern(parseDrumPattern(DRUM_PATTERNS.rock).notes)).toBe("bd: x...x... | sd: ..x...x. | hh: xxxxxxxx");
  });
});
