import { describe, expect, it } from "vitest";
import { lineOf, type LyricCursor, type LyricData, type LyricKey, lyricStep, lyricTargets, syllabicFor, syllablesOf, withLine } from "../src/lyrics";

describe("lyric syllables", () => {
  it("splits words by spaces and syllables by hyphens", () => {
    expect(syllablesOf("Morn-ing light a-wakes")).toEqual([
      { text: "Morn", syllabic: "begin" },
      { text: "ing", syllabic: "end" },
      { text: "light", syllabic: "single" },
      { text: "a", syllabic: "begin" },
      { text: "wakes", syllabic: "end" },
    ]);
    expect(syllablesOf("glo-ri-a").map((s) => s.syllabic)).toEqual(["begin", "middle", "end"]);
  });

  it("gives a syllable its place in the word from the key and the syllable before", () => {
    expect(syllabicFor(undefined, false)).toBe("single");
    expect(syllabicFor("single", true)).toBe("begin");
    expect(syllabicFor("end", true)).toBe("begin");
    expect(syllabicFor("begin", true)).toBe("middle");
    expect(syllabicFor("middle", true)).toBe("middle");
    expect(syllabicFor("begin", false)).toBe("end");
    expect(syllabicFor("middle", false)).toBe("end");
  });

  it("keeps verses by index and drops the mark when none is left", () => {
    const one = withLine(undefined, 1, { text: "b", syllabic: "single" })!;
    expect(one.lines).toEqual([null, { text: "b", syllabic: "single" }]);
    expect(lineOf(one, 0)).toBeNull();
    const both = withLine(one, 0, { text: "a", syllabic: "single" })!;
    expect(both.lines.map((l) => l?.text)).toEqual(["a", "b"]);
    expect(withLine(both, 1, null)!.lines).toHaveLength(1);
    expect(withLine(withLine(both, 1, null), 0, null)).toBeNull();
    expect(() => withLine(undefined, 8, null)).toThrow(/Verse 9/);
  });
});

describe("where syllables go", () => {
  it("takes one note per start (the top of a chord) and skips the gaps rests leave", () => {
    const notes = [
      { id: "a", pitch: 60, start: 0 },
      { id: "b", pitch: 64, start: 0 },
      { id: "c", pitch: 62, start: 2 },
    ];
    const { order, targetOf } = lyricTargets(notes);
    expect(order).toEqual(["b", "c"]);
    expect(targetOf.get("a")).toBe("b");
  });
});

/** Type `keys` the way a person would: each entry is text then the key that ends it. Returns the store and the ends. */
function type(order: string[], keys: [string, LyricKey][], start: LyricCursor = { noteId: order[0], verse: 0 }) {
  const store = new Map<string, LyricData>();
  let cursor: LyricCursor | null = start;
  const log: (LyricCursor | null)[] = [];
  for (const [text, key] of keys) {
    if (!cursor) break;
    const step = lyricStep(order, (id) => store.get(id), cursor, text, key);
    if (step.write) {
      const next = withLine(store.get(step.write.noteId), step.write.verse, step.write.line);
      if (next) store.set(step.write.noteId, next);
      else store.delete(step.write.noteId);
    }
    cursor = step.next;
    log.push(cursor);
  }
  return { store, cursor, log };
}
const ORDER = ["n1", "n2", "n3", "n4", "n5"];
const texts = (store: Map<string, LyricData>, verse = 0) =>
  ORDER.map((id) => lineOf(store.get(id), verse)).map((l) => (l ? `${l.text}:${l.syllabic}` : "-"));

describe("typing lyrics", () => {
  it("Space ends a word and `-` keeps it open, across notes", () => {
    const { store, cursor } = type(ORDER, [
      ["Morn", "hyphen"],
      ["ing", "space"],
      ["light", "space"],
      ["a", "hyphen"],
      ["wakes", "space"],
    ]);
    expect(texts(store)).toEqual(["Morn:begin", "ing:end", "light:single", "a:begin", "wakes:end"]);
    expect(cursor).toBeNull(); // space on the last note ends the entry
  });

  it("a middle syllable continues the word and the last one closes it", () => {
    const { store } = type(ORDER, [
      ["glo", "hyphen"],
      ["ri", "hyphen"],
      ["a", "space"],
    ]);
    expect(texts(store).slice(0, 3)).toEqual(["glo:begin", "ri:middle", "a:end"]);
  });

  it("a hyphen with nothing typed does nothing and stays on the note", () => {
    const { store, log } = type(ORDER, [["", "hyphen"]]);
    expect(store.size).toBe(0);
    expect(log[0]).toEqual({ noteId: "n1", verse: 0 });
  });

  it("Enter and the down arrow go to the next verse on the same note, up goes back (never before verse 1)", () => {
    const { store, log } = type(ORDER, [
      ["one", "enter"],
      ["uno", "down"],
      ["", "up"],
      ["uno", "up"],
      ["one", "up"],
    ]);
    expect(log.map((c) => c && `${c.noteId}/${c.verse}`)).toEqual(["n1/1", "n1/2", "n1/1", "n1/0", "n1/0"]);
    expect(texts(store, 0)[0]).toBe("one:single");
    expect(texts(store, 1)[0]).toBe("uno:single");
  });

  it("Left and Right move between notes and keep what is there when the text is unchanged", () => {
    const first = type(ORDER, [
      ["Morn", "hyphen"],
      ["ing", "space"],
    ]);
    // Go back to the first note: its text is unchanged, so its syllabic stays `begin`.
    const back = lyricStep(ORDER, (id) => first.store.get(id), { noteId: "n2", verse: 0 }, "ing", "left");
    expect(back.write).toBeUndefined();
    expect(back.next).toEqual({ noteId: "n1", verse: 0 });
    const again = lyricStep(ORDER, (id) => first.store.get(id), { noteId: "n1", verse: 0 }, "Morn", "right");
    expect(again.write).toBeUndefined();
    // Left on the first note stays; Right on the last ends.
    expect(lyricStep(ORDER, () => undefined, { noteId: "n1", verse: 0 }, "", "left").next).toEqual({ noteId: "n1", verse: 0 });
    expect(lyricStep(ORDER, () => undefined, { noteId: "n5", verse: 0 }, "", "right").next).toBeNull();
  });

  it("changed text through Right or Enter becomes single or end, and Escape stores it and ends", () => {
    const { store, cursor } = type(ORDER, [
      ["la", "right"],
      ["la", "escape"],
    ]);
    expect(texts(store).slice(0, 2)).toEqual(["la:single", "la:single"]);
    expect(cursor).toBeNull();
  });

  it("emptying a syllable clears it, and clearing the last one removes the lyric", () => {
    const first = type(ORDER, [["la", "space"]]);
    const cleared = type(ORDER, [["", "space"]], { noteId: "n1", verse: 0 });
    expect(cleared.store.size).toBe(0);
    const step = lyricStep(ORDER, (id) => first.store.get(id), { noteId: "n1", verse: 0 }, "  ", "space");
    expect(step.write).toEqual({ noteId: "n1", verse: 0, line: null });
  });
});
