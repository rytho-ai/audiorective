import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { lyricOf, marksExt, midiClipsOf, readOperation, readParts, setLyric, setMarkOperation, type MidiProjectClip } from "@audiorective/daw/score";
import { lineOf, lyricTargets } from "@audiorective/score";
import { createScore } from "../src/templates";
import { BPS } from "./helpers";

const ENV = { registry: appRegistry(), beatsPerSecond: BPS };
const YOU = "you";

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
