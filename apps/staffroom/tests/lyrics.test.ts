import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { lyricOf, marksExt, midiClipsOf, readOperation, readParts, setLyric, setMarkOperation, type MidiProjectClip } from "../src/binding";
import {
  lineOf,
  lyricStep,
  lyricTargets,
  syllabicFor,
  syllablesOf,
  withLine,
  type LyricCursor,
  type LyricData,
  type LyricKey,
} from "../src/score/lyrics";
import { createScore } from "../src/templates";
import { BPS } from "./helpers";

const ENV = { registry: appRegistry(), beatsPerSecond: BPS };
const YOU = "you";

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

describe("lyrics on the score", () => {
  function soprano() {
    const { project } = createScore("satb");
    const part = readParts(project)[0];
    const clip = midiClipsOf(project).find((c) => c.id === part.clipId) as MidiProjectClip;
    project.operations.register(setMarkOperation(midiClipsOf, () => ENV));
    project.operations.register(readOperation(() => ENV));
    return { project, clip };
  }
  const order = (clip: MidiProjectClip) => lyricTargets(clip.midi.notes.value).order;

  it("the SATB template carries two original verses on the soprano's first four bars", () => {
    const { project, clip } = soprano();
    const ids = order(clip);
    expect(ids).toHaveLength(7);
    expect(ids.map((id) => lineOf(lyricOf(project, id), 0)?.text).join(" ")).toBe("Morn ing light a wakes the day");
    expect(ids.map((id) => lineOf(lyricOf(project, id), 1)?.text).join(" ")).toBe("Eve ning stars a rise in gold");
    expect(lineOf(lyricOf(project, ids[0]), 0)?.syllabic).toBe("begin");
    expect(lineOf(lyricOf(project, ids[1]), 0)?.syllabic).toBe("end");
  });

  it("each committed syllable is one undo step by the person, and undo takes only that syllable back", () => {
    const { project, clip } = soprano();
    const [first, second] = order(clip);
    project.edit("歌詞", () => setLyric(project, midiClipsOf(project), ENV, { noteId: first, verse: 0, line: { text: "Hey", syllabic: "begin" } }), {
      author: YOU,
    });
    project.edit("歌詞", () => setLyric(project, midiClipsOf(project), ENV, { noteId: second, verse: 0, line: { text: "you", syllabic: "end" } }), {
      author: YOU,
    });
    expect(project.cells.historyEntries.value.filter((e) => e.side === "undo" && e.author === YOU)).toHaveLength(2);
    expect(project.undo({ author: YOU }).status).toBe("applied");
    expect(lineOf(lyricOf(project, second), 0)?.text).toBe("ing"); // back to the template's syllable
    expect(lineOf(lyricOf(project, first), 0)?.text).toBe("Hey");
    expect(project.undo({ author: YOU }).status).toBe("applied");
    expect(lineOf(lyricOf(project, first), 0)?.text).toBe("Morn");
    // The other verse on the note was never touched.
    expect(lineOf(lyricOf(project, first), 1)?.text).toBe("Eve");
  });

  it("setting verse 2 keeps verse 1, and clearing both takes the mark off the note", () => {
    const { project, clip } = soprano();
    const [, , third] = order(clip);
    const marks = () => project.extension(marksExt).value.notes[third];
    project.edit("x", () => setLyric(project, midiClipsOf(project), ENV, { noteId: third, verse: 1, line: null }));
    project.edit("x", () => setLyric(project, midiClipsOf(project), ENV, { noteId: third, verse: 0, line: null }));
    expect(marks()?.lyric).toBeUndefined();
  });

  it("score.setMark takes a lyric and rejects a malformed one", () => {
    const { project, clip } = soprano();
    const [first] = order(clip);
    const call = (data: unknown) => project.operations.call("score.setMark", { mark: "lyric", noteIds: [first], data } as never, { author: "agent" });
    call({ lines: [{ text: "Ahh", syllabic: "single" }] });
    expect(lineOf(lyricOf(project, first), 0)?.text).toBe("Ahh");
    expect(() => call({ lines: "nope" })).toThrow(/array/);
    expect(() => call({ lines: [{ text: "", syllabic: "single" }] })).toThrow(/1 to 40/);
    expect(() => call({ lines: [{ text: "x", syllabic: "sometimes" }] })).toThrow(/syllabic/);
    expect(() => call({ lines: [{ text: "x" }], extra: 1 })).toThrow(/unknown property/);
  });

  it("score.read lists the lyrics", () => {
    const { project } = soprano();
    const text = project.operations.call("score.read", {}) as string;
    expect(text).toContain('{lyric 1 "Morn-" 2 "Eve-"}');
    expect(text).toContain('{lyric 1 "day" 2 "gold"}');
  });
});
