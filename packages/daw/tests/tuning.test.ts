import { describe, expect, test } from "vitest";
import { MidiClip, Project, openDawProject, portabilityReport, saveDawProject, sessionFor, tuningFrequency, type Tuning } from "../src";
import { clipTimedEvents } from "../src/clip-events";
import { GeneratorPlayback, type GeneratorHost } from "../src/generator-playback";
import { defineGenerator } from "../src/generator";
import { sessionNotes } from "../src/session-notes";
import { soundingPitch, tuneNote } from "../src/tuning";
import { apply, applyAndUndo, fingerprint, reject, version } from "./edit-ops-support";

/** Tuning tables on the song and on tracks: the key-to-Hz mapping, the setters, undo, operations, files, and what playback is handed. */
/** Exact 12-TET C4, so a table built on it lands on semitones exactly; 261.63 is the rounded figure the guide uses. */
const C4 = 440 * 2 ** (-9 / 12);
const edo = (divisions: number, reference = { key: 60, hz: C4 }): Tuning => ({
  reference,
  period: 1200,
  degrees: Array.from({ length: divisions }, (_, i) => (i * 1200) / divisions),
});
const pelog: Tuning = { reference: { key: 60, hz: C4 }, period: 1200, degrees: [0, 120, 270, 540, 670, 785, 950] };
const twelve: Tuning = edo(12, { key: 69, hz: 440 });
const hzOf = (k: number) => 440 * 2 ** ((k - 69) / 12);

function song() {
  const project = new Project({ bpm: 120 });
  const keys = project.addTrack("Keys", "midi");
  const bass = project.addTrack("Bass", "midi");
  return { project, keys, bass };
}

describe("tuningFrequency", () => {
  test("null is 12-TET with A4 at 440 Hz for every key", () => {
    expect(tuningFrequency(null, 69)).toBe(440);
    for (const key of [0, 21, 60, 69, 100, 127]) expect(tuningFrequency(null, key)).toBeCloseTo(hzOf(key), 9);
  });

  // The guide's figures: reference key 60 at 261.63 Hz.
  const guide19 = edo(19, { key: 60, hz: 261.63 });
  const guidePelog: Tuning = { ...pelog, reference: { key: 60, hz: 261.63 } };

  test("19-EDO from key 60 at 261.63 Hz: key 67 is 261.63 * 2^(7/19) Hz", () => {
    expect(tuningFrequency(guide19, 60)).toBeCloseTo(261.63, 9);
    // 261.63 * 2^(7/19) is 337.75 Hz (the probe's 338.69 was an arithmetic slip).
    expect(tuningFrequency(guide19, 67)).toBeCloseTo(337.75, 2);
    expect(tuningFrequency(guide19, 67)).toBeCloseTo(261.63 * 2 ** (7 / 19), 9);
    // Key 79 is one period (19 keys) up.
    expect(tuningFrequency(guide19, 79)).toBeCloseTo(523.26, 2);
  });

  test("a seven-degree pelog: key 62 is 305.79 Hz and key 67 is the octave 523.26 Hz", () => {
    expect(tuningFrequency(guidePelog, 62)).toBeCloseTo(261.63 * 2 ** (270 / 1200), 9);
    expect(tuningFrequency(guidePelog, 62)).toBeCloseTo(305.79, 2);
    expect(tuningFrequency(guidePelog, 67)).toBeCloseTo(523.26, 2);
    expect(tuningFrequency(guidePelog, 74)).toBeCloseTo(1046.52, 2);
  });

  test("keys below the reference wrap downward", () => {
    // Key 59 is the last degree (950 cents) of the period below the reference: 1200 - 950 = 250 cents under it.
    expect(tuningFrequency(guidePelog, 59)).toBeCloseTo(261.63 * 2 ** ((-1200 + 950) / 1200), 9);
    // Key 53 is degree 0 of the period below that.
    expect(tuningFrequency(guidePelog, 53)).toBeCloseTo(130.815, 3);
    expect(tuningFrequency(guidePelog, 52)).toBeCloseTo(130.815 * 2 ** (950 / 1200 - 1), 9);
    expect(tuningFrequency(guide19, 41)).toBeCloseTo(130.815, 3);
    expect(tuningFrequency(guide19, 59)).toBeCloseTo(261.63 * 2 ** (-1 / 19), 9);
  });

  test("the same table at the same key always gives the same Hz as a table's reference", () => {
    expect(tuningFrequency(twelve, 69)).toBe(440);
    expect(tuningFrequency(twelve, 60)).toBeCloseTo(hzOf(60), 9);
    expect(tuningFrequency(twelve, 0)).toBeCloseTo(hzOf(0), 9);
  });

  test("sounding pitch: the nearest semitone and the cents left, nothing for 12-TET", () => {
    expect(soundingPitch(null, 64)).toEqual({ pitch: 64, cents: 0 });
    expect(soundingPitch(twelve, 64)).toEqual({ pitch: 64, cents: 0 });
    expect(soundingPitch(edo(12), 67)).toEqual({ pitch: 67, cents: 0 });
    // A reference given to two decimals is 0.03 cents sharp of C4: that is a remainder, and it is kept.
    expect(soundingPitch(edo(12, { key: 60, hz: 261.63 }), 60).cents).toBeCloseTo(0.0293, 3);
    // 24-EDO from key 60: key 61 is a quarter tone, 50 cents above semitone 60; the tie goes up.
    expect(soundingPitch(edo(24), 61)).toEqual({ pitch: 61, cents: -50 });
    expect(soundingPitch(edo(24), 62)).toEqual({ pitch: 61, cents: 0 });
    const high = soundingPitch(edo(19), 67);
    expect(high.pitch + high.cents / 100).toBeCloseTo(69 + 12 * Math.log2(tuningFrequency(edo(19), 67) / 440), 6);
    // The semitone stays inside 0-127.
    expect(soundingPitch(edo(24), 127).pitch).toBeLessThanOrEqual(127);
  });

  test("tuneNote keeps the note, adds the cents to its own detune and drops a zero", () => {
    const note = { id: "a", pitch: 61, velocity: 1, start: 0, duration: 1, detune: 10 };
    expect(tuneNote(null, note)).toBe(note);
    expect(tuneNote(twelve, note)).toBe(note);
    expect(tuneNote(edo(24), note)).toMatchObject({ pitch: 61, detune: -40 });
    expect(tuneNote(edo(24), { ...note, detune: 50 })).not.toHaveProperty("detune");
    expect(tuneNote(edo(24), { ...note, detune: undefined })).toMatchObject({ pitch: 61, detune: -50 });
  });
});

describe("tuning tables on the song and on tracks", () => {
  test("a new song and track have none", () => {
    const { project, keys } = song();
    expect(project.tuning).toBeNull();
    expect(keys.tuning).toBeNull();
    expect(project.overview().tuning).toBeNull();
    expect(project.overview().tracks.map((track) => track.tuning)).toEqual([null, null]);
  });

  test("setTuning and setTrackTuning store a frozen copy, tracked, and clear with null", () => {
    const { project, keys, bass } = song();
    project.setTuning(pelog);
    project.setTrackTuning(keys.id, edo(19));
    expect(project.tuning).toEqual(pelog);
    expect(project.tuning).not.toBe(pelog);
    expect(Object.isFrozen(project.tuning)).toBe(true);
    expect(project.tracks.map((track) => track.tuning)).toEqual([edo(19), null]);
    // The effective table is the track's own, else the song's.
    const effective = (id: string) => project.tracks.find((track) => track.id === id)!.tuning ?? project.tuning;
    expect(effective(keys.id)).toEqual(edo(19));
    expect(effective(bass.id)).toEqual(pelog);
    project.setTrackTuning(keys.id, null);
    expect(effective(keys.id)).toEqual(pelog);
    project.setTuning(null);
    expect(effective(keys.id)).toBeNull();
  });

  test("a track plays plain 12-TET under a song table by holding its own 12-EDO table", () => {
    const { project, keys } = song();
    project.setTuning(pelog);
    project.setTrackTuning(keys.id, twelve);
    for (const key of [48, 60, 69, 72]) expect(tuningFrequency(project.tracks[0]!.tuning ?? project.tuning, key)).toBeCloseTo(hzOf(key), 9);
  });

  test("notes keep their keys when a table changes", () => {
    const { project, keys } = song();
    const clip = project.addMidiClip(keys.id, { duration: 4, notes: [{ id: "n", pitch: 62, velocity: 1, start: 0, duration: 1 }] }, 0);
    project.setTuning(pelog);
    project.setTrackTuning(keys.id, edo(19));
    expect((project.tracks[0]!.clips[0] as MidiClip).midi.notes.value[0]).toMatchObject({ pitch: 62 });
    expect(clip.id).toBeDefined();
  });

  test("a write that changes nothing makes no new version, no undo step and no history entry", () => {
    const { project, keys } = song();
    project.setTuning(pelog);
    project.setTrackTuning(keys.id, edo(19));
    const v = version(project);
    const entries = project.cells.historyEntries.value.length;
    project.setTuning({ ...pelog, degrees: [...pelog.degrees] });
    project.setTrackTuning(keys.id, edo(19));
    project.setTrackTuning(project.tracks[1]!.id, null);
    expect(version(project)).toBe(v);
    expect(project.cells.historyEntries.value).toHaveLength(entries);
    // The same through operations: the receipt makes no entry and keeps the version.
    const receipt = project.applyEdits({
      expectedVersion: v,
      label: "Same",
      ops: [
        { type: "setTuning", tuning: pelog },
        { type: "setTrackTuning", trackId: keys.id, tuning: edo(19) },
      ],
    });
    expect(receipt).toMatchObject({ status: "applied", version: v, song: [], changedTracks: [] });
    expect(project.cells.historyEntries.value).toHaveLength(entries);
  });

  test("a write is a new version and an undo step; in project.edit it joins the group", () => {
    const { project, keys } = song();
    const v = version(project);
    project.setTuning(pelog);
    expect(version(project)).not.toBe(v);
    project.edit("Tune both", () => {
      project.setTuning(edo(19));
      project.setTrackTuning(keys.id, pelog);
    });
    expect(project.cells.history.value.undo).toBe("Tune both");
    expect(project.undo().status).toBe("applied");
    expect(project.tuning).toEqual(pelog);
    expect(project.tracks[0]!.tuning).toBeNull();
    expect(project.redo().status).toBe("applied");
    expect(project.tuning).toEqual(edo(19));
    expect(project.tracks[0]!.tuning).toEqual(pelog);
  });

  test("an invalid table is refused with a RangeError and changes nothing", () => {
    const { project, keys } = song();
    project.setTuning(pelog);
    const before = fingerprint(project);
    const v = version(project);
    const bad: Array<[string, unknown]> = [
      ["no degrees", { ...pelog, degrees: [] }],
      ["first degree not 0", { ...pelog, degrees: [10, 200] }],
      ["not ascending", { ...pelog, degrees: [0, 300, 200] }],
      ["repeated degree", { ...pelog, degrees: [0, 200, 200] }],
      ["degree at the period", { ...pelog, period: 1200, degrees: [0, 1200] }],
      ["degree above the period", { ...pelog, period: 600, degrees: [0, 700] }],
      ["period 0", { ...pelog, period: 0 }],
      ["negative period", { ...pelog, period: -1200 }],
      ["period not finite", { ...pelog, period: Infinity }],
      ["degree not finite", { ...pelog, degrees: [0, NaN] }],
      ["hz 0", { ...pelog, reference: { key: 60, hz: 0 } }],
      ["hz negative", { ...pelog, reference: { key: 60, hz: -440 } }],
      ["hz not finite", { ...pelog, reference: { key: 60, hz: NaN } }],
      ["key not an integer", { ...pelog, reference: { key: 60.5, hz: 440 } }],
      ["key above 127", { ...pelog, reference: { key: 128, hz: 440 } }],
      ["key below 0", { ...pelog, reference: { key: -1, hz: 440 } }],
      ["no reference", { period: 1200, degrees: [0] }],
      ["degrees not an array", { ...pelog, degrees: "0" }],
      ["not an object", 440],
    ];
    for (const [why, table] of bad) {
      expect(() => project.setTuning(table as Tuning), why).toThrow(RangeError);
      expect(() => project.setTrackTuning(keys.id, table as Tuning), why).toThrow(RangeError);
    }
    expect(() => project.setTrackTuning("nope", pelog)).toThrow("existing track");
    expect(fingerprint(project)).toBe(before);
    expect(version(project)).toBe(v);
  });

  test("a table with one degree (a drone scale) and a non-octave period is valid", () => {
    const { project } = song();
    project.setTuning({ reference: { key: 60, hz: 220 }, period: 1902, degrees: [0] });
    expect(tuningFrequency(project.tuning, 61)).toBeCloseTo(220 * 2 ** (1902 / 1200), 6);
    expect(tuningFrequency(project.tuning, 59)).toBeCloseTo(220 * 2 ** (-1902 / 1200), 6);
  });
});

describe("tuning through operations and history", () => {
  test("setTuning and setTrackTuning are one undo step each and restore the exact earlier state", () => {
    const { project, keys } = song();
    const receipt = applyAndUndo(project, [{ type: "setTuning", tuning: pelog }]);
    expect(receipt.song).toEqual(["tuning"]);
    const second = applyAndUndo(project, [{ type: "setTrackTuning", trackId: keys.id, tuning: edo(19) }]);
    expect(second.changedTracks).toEqual([keys.id]);
    expect(project.tracks[0]!.tuning).toEqual(edo(19));
    applyAndUndo(project, [{ type: "setTuning", tuning: null }]);
    expect(project.tuning).toBeNull();
  });

  test("a track made in the same request can take a table, and a table can be cleared with null", () => {
    const { project } = song();
    const receipt = apply(project, [
      { type: "addTrack", name: "Gamelan", kind: "midi", as: "g" },
      { type: "setTrackTuning", trackId: { fromCopy: "g" }, tuning: pelog },
    ]);
    const made = project.tracks.find((track) => track.id === receipt.createdTracks[0]!.id)!;
    expect(made.tuning).toEqual(pelog);
    apply(project, [{ type: "setTrackTuning", trackId: made.id, tuning: null }]);
    expect(project.tracks.find((track) => track.id === made.id)!.tuning).toBeNull();
  });

  test("invalid operations are rejected whole with the model's message", () => {
    const { project, keys } = song();
    expect(reject(project, { type: "setTuning", tuning: { ...pelog, degrees: [5] } }).code).toBe("edit-failed");
    expect(reject(project, { type: "setTrackTuning", trackId: keys.id, tuning: 440 }).code).toBe("invalid-operation");
    expect(reject(project, { type: "setTrackTuning", trackId: keys.id }).code).toBe("invalid-operation");
    expect(reject(project, { type: "setTuning" }).code).toBe("invalid-operation");
    expect(reject(project, { type: "setTrackTuning", trackId: "nope", tuning: null }).code).toBe("track-not-found");
    expect(reject(project, { type: "setTuning", tuning: { ...pelog, extra: 1 } }).reason).toContain("unknown field");
    expect(reject(project, { type: "setTuning", tuning: { ...pelog, reference: { key: 60, hz: 440, name: "A" } } }).reason).toContain(
      "unknown field",
    );
    expect(reject(project, { type: "setTuning", tuning: null, extra: 1 }).reason).toContain("extra");
  });

  test("undo of the song's table conflicts when a later change touched it, and leaves that change in place", () => {
    const { project } = song();
    project.edit("First table", () => project.setTuning(pelog));
    project.setTuning(edo(31));
    const result = project.undo();
    expect(result.status).toBe("conflict");
    expect(project.tuning).toEqual(edo(31));
    // Redo of a step nothing touched works: undo the later change's edit by hand and the first edit is undoable again.
    project.setTuning(pelog);
    expect(project.undo().status).toBe("applied");
    expect(project.tuning).toBeNull();
    expect(project.redo().status).toBe("applied");
    expect(project.tuning).toEqual(pelog);
  });

  test("a track table's undo conflicts with a later change to that track's table only", () => {
    const { project, keys, bass } = song();
    project.edit("Keys", () => project.setTrackTuning(keys.id, pelog));
    project.edit("Bass", () => project.setTrackTuning(bass.id, edo(19)));
    // Undo and redo out of order per author: each entry touches its own track.
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[1]!.tuning).toBeNull();
    expect(project.tracks[0]!.tuning).toEqual(pelog);
    project.setTrackTuning(keys.id, edo(24));
    expect(project.undo().status).toBe("conflict");
    expect(project.tracks[0]!.tuning).toEqual(edo(24));
  });

  test("removing a track and undoing brings back its table", () => {
    const { project, keys } = song();
    project.setTrackTuning(keys.id, pelog);
    project.edit("Remove", () => project.removeTrack(keys.id));
    expect(project.tracks.map(({ name }) => name)).toEqual(["Bass"]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks.find((track) => track.id === keys.id)!.tuning).toEqual(pelog);
  });

  test("a snapshot copies the song's and the tracks' tables", () => {
    const { project, keys } = song();
    project.setTuning(pelog);
    project.setTrackTuning(keys.id, edo(19));
    const copy = project.snapshot();
    expect(copy.tuning).toEqual(pelog);
    expect(copy.tracks.map((track) => track.tuning)).toEqual([edo(19), null]);
    copy.dispose();
  });
});

describe("tuning in the overview and in .dawproject files", () => {
  test("overview lists the song's table and each track's own table or null", () => {
    const { project, keys } = song();
    project.setTuning(pelog);
    project.setTrackTuning(keys.id, edo(19));
    const overview = project.overview();
    expect(overview.tuning).toEqual(pelog);
    expect(overview.tracks.map((track) => track.tuning)).toEqual([edo(19), null]);
    expect(JSON.parse(JSON.stringify(overview)).tuning).toEqual(pelog);
  });

  test("a saved and reopened file keeps both, the exact degrees, and clearing removes them", async () => {
    const { project, keys } = song();
    const degrees = [0, 33.3333333333, 120.5, 700.123456789];
    const table: Tuning = { reference: { key: 57, hz: 219.999 }, period: 1901.955, degrees };
    project.setTuning(table);
    project.setTrackTuning(keys.id, pelog);
    const reopened = await openDawProject(await saveDawProject(project));
    expect(reopened.project.tuning).toEqual(table);
    expect(reopened.project.tracks.map((track) => track.tuning)).toEqual([pelog, null]);
    expect(reopened.warnings).toEqual([]);
    reopened.project.dispose();

    project.setTuning(null);
    project.setTrackTuning(keys.id, null);
    const plain = await openDawProject(await saveDawProject(project));
    expect(plain.project.tuning).toBeNull();
    expect(plain.project.tracks.map((track) => track.tuning)).toEqual([null, null]);
    plain.project.dispose();
  });

  test("an invalid table in the file is skipped with a warning", async () => {
    const { project } = song();
    project.setTuning(pelog);
    const { unzipSync, zipSync, strFromU8, strToU8 } = await import("fflate");
    const files = unzipSync(await saveDawProject(project));
    const state = JSON.parse(strFromU8(files["audiorective/state.json"]!));
    state.tuning.period = -1;
    state.trackTunings = { [project.tracks[0]!.id]: { reference: { key: 60 } } };
    files["audiorective/state.json"] = strToU8(JSON.stringify(state));
    const opened = await openDawProject(zipSync(files));
    expect(opened.project.tuning).toBeNull();
    expect(opened.project.tracks[0]!.tuning).toBeNull();
    expect(opened.warnings.filter((warning) => warning.includes("tuning"))).toHaveLength(2);
    opened.project.dispose();
  });

  test("the portability report says the tables stay in Audiorective's details", () => {
    const { project } = song();
    expect(portabilityReport(project).limitations.some((line) => line.includes("Tuning"))).toBe(false);
    project.setTuning(pelog);
    expect(portabilityReport(project).limitations.some((line) => line.includes("Tuning"))).toBe(true);
  });
});

describe("what playback is handed under a table", () => {
  const events = (tuning: Tuning | null, notes: object[] = [{ id: "a", pitch: 61, velocity: 1, start: 0, duration: 2 }]) => {
    const { project, keys } = song();
    const clip = project.addMidiClip(keys.id, { duration: 8, notes: notes as never }, 0) as MidiClip;
    return clipTimedEvents(clip, project.tempoMap, tuning);
  };
  const bytes = (list: ReturnType<typeof events>) => list.map(({ data }) => [...data]);

  test("no table: the same bytes as before and no expressive fields", () => {
    const plain = events(null);
    expect(bytes(plain)).toEqual([
      [0x90, 61, 127],
      [0x80, 61, 0],
    ]);
    expect(plain.some((event) => event.expressive)).toBe(false);
    expect(bytes(events(twelve))).toEqual(bytes(plain));
    expect(events(twelve).some((event) => event.expressive)).toBe(false);
  });

  test("24-EDO: the note-on and note-off name the sounding semitone, the cents ride on the note-on", () => {
    const tuned = events(edo(24));
    expect(bytes(tuned)).toEqual([
      [0x90, 61, 127],
      [0x80, 61, 0],
    ]);
    expect(tuned[0]!.expressive).toEqual({ detune: -50, expression: {} });
    expect(tuned[1]!.expressive).toBeUndefined();
    // Key 62 sounds degree 2 of 24: a whole semitone above key 60's, no cents.
    const even = events(edo(24), [{ id: "a", pitch: 62, velocity: 1, start: 0, duration: 2 }]);
    expect(bytes(even)).toEqual([
      [0x90, 61, 127],
      [0x80, 61, 0],
    ]);
    expect(even[0]!.expressive).toBeUndefined();
  });

  test("the note's own detune and curves stack on the remainder", () => {
    const pitch = [
      { time: 0, value: 0 },
      { time: 1, value: 100 },
    ];
    const tuned = events(edo(24), [{ id: "a", pitch: 61, velocity: 1, start: 0, duration: 2, detune: 20, expression: { pitch } }]);
    expect(tuned[0]!.expressive).toMatchObject({ detune: -30 });
    // The curve is converted to seconds at 120 BPM: one beat is half a second.
    expect(tuned[0]!.expressive!.expression!.pitch).toEqual([
      { time: 0, value: 0 },
      { time: 0.5, value: 100 },
    ]);
  });

  test("large offsets change the sounding pitch, not the bend: a pelog key far from its 12-TET self", () => {
    const table: Tuning = { reference: { key: 60, hz: 440 * 2 ** (-21 / 12) }, period: 1200, degrees: [0, 300] };
    const [on, off] = events(table, [{ id: "a", pitch: 64, velocity: 1, start: 0, duration: 1 }]);
    // Key 64 is 4 keys above the reference with two degrees to a period: 2 periods (2400 cents) up from C3, which is semitone 72.
    expect([...on!.data]).toEqual([0x90, 72, 127]);
    expect([...off!.data]).toEqual([0x80, 72, 0]);
    expect(on!.expressive).toBeUndefined();
    const far = events({ reference: { key: 60, hz: C4 }, period: 4800, degrees: [0] }, [{ id: "a", pitch: 61, velocity: 1, start: 0, duration: 1 }]);
    expect(far[0]!.data[1]).toBe(108);
  });

  test("a note-on and its note-off always get the same pitch, and an MPE note keeps its channel pairing by noteId", () => {
    const tuned = events(edo(19), [
      { id: "a", pitch: 62, velocity: 1, start: 0, duration: 2 },
      { id: "b", pitch: 67, velocity: 1, start: 1, duration: 2 },
    ]);
    const byId = new Map<string, number[]>();
    for (const event of tuned) byId.set(event.noteId!, [...(byId.get(event.noteId!) ?? []), event.data[1]!]);
    for (const pitches of byId.values()) expect(pitches[0]).toBe(pitches[1]);
  });

  test("a Session clip plays through a private note model with the sounding pitch and detune; shared notes keep their keys", () => {
    const { project, keys } = song();
    const session = sessionFor(project);
    const scene = session.addScene({ name: "A" });
    const clip = session.setMidiClip(
      { sceneId: scene.id, trackId: keys.id },
      { duration: 4, notes: [{ id: "a", pitch: 61, velocity: 1, start: 0, duration: 1 }] },
    ) as MidiClip;
    const host = { noteOn: () => ({ cancel() {}, onEnded() {} }), noteOff: () => ({ cancel() {}, onEnded() {} }) };
    // Without a table the clip's own note model plays, as before.
    expect(sessionNotes(project, clip, keys.id, host as never)).toBe(clip.midi);
    project.setTuning(edo(24));
    const tuned = sessionNotes(project, clip, keys.id, host as never);
    expect(tuned).not.toBe(clip.midi);
    expect(clip.midi.notes.value[0]).toMatchObject({ pitch: 61 });
    expect(clip.midi.notes.value[0]).not.toHaveProperty("detune");
    // A track's own 12-TET table brings it back to plain bytes (still through a private model, with nothing added).
    project.setTrackTuning(keys.id, twelve);
    expect(sessionNotes(project, clip, keys.id, host as never)).not.toBe(clip.midi);
  });
});

describe("generated notes under a table", () => {
  const generator = defineGenerator({
    id: "test.pair",
    name: "Pair",
    parameters: [],
    generate: ({ fromBeat }) =>
      fromBeat === 0
        ? [
            { pitch: 61, velocity: 1, start: 0, duration: 3 },
            { pitch: 63, velocity: 1, start: 0.5, duration: 3 },
          ]
        : [],
  });
  const make = () => {
    const { project, keys } = song();
    project.setTrackGenerator(keys.id, generator.settings());
    const host: GeneratorHost = { project: () => project, definitions: () => [generator], touched: () => new Set(), warn: () => {} };
    return new GeneratorPlayback(keys.id, host);
  };
  const bytes = (list: ReadonlyArray<{ data: Uint8Array }>) => list.map(({ data }) => [...data]);

  test("no table: the notes as generated, no expressive fields", () => {
    const events = make().eventsIn(0, 8);
    expect(bytes(events)).toEqual([
      [0x90, 61, 127],
      [0x80, 61, 0],
      [0x90, 63, 127],
      [0x80, 63, 0],
    ]);
    expect(events.some((event) => event.expressive)).toBe(false);
  });

  test("a device that applies cents gets the sounding pitch with the cents on the note-on, and matching note-offs", () => {
    const playback = make();
    const sound = { tuning: edo(24), applies: true };
    const events = playback.eventsIn(0, 8, sound);
    expect(bytes(events)).toEqual([
      [0x90, 61, 127],
      [0x80, 61, 0],
      [0x90, 62, 127],
      [0x80, 62, 0],
    ]);
    // Key 61 is 50 cents under semitone 61 (a tie goes up); key 63 is 150 cents above 60: sounds 62 with -50.
    expect(events.filter((event) => event.expressive).map((event) => event.expressive!.detune)).toEqual([-50, -50]);
    expect(playback.heldAt(1, sound).map((data) => [...data])).toEqual([
      [0x80, 61, 0],
      [0x80, 62, 0],
    ]);
  });

  test("a device that takes MIDI gets MPE: each note on its own channel with a bend, and the note-off on the same channel", () => {
    const playback = make();
    const sound = { tuning: edo(24), applies: false };
    const events = playback.eventsIn(0, 8, sound);
    const ons = events.filter(({ data }) => (data[0] & 0xf0) === 0x90);
    const offs = events.filter(({ data }) => (data[0] & 0xf0) === 0x80);
    expect(ons.map(({ data }) => data[0]! & 15)).toEqual([1, 2]);
    expect(offs.map(({ data }) => data[0]! & 15).sort()).toEqual([1, 2]);
    expect(ons.map(({ data }) => data[1])).toEqual([61, 62]);
    expect(offs.map(({ data }) => data[1]).sort()).toEqual([61, 62]);
    // The bend-range setup and a bend go before each note-on, on its channel.
    for (const channel of [1, 2]) {
      const mine = events.filter(({ data }) => (data[0] & 15) === channel && (data[0] & 0xf0) !== 0x80);
      expect(mine.at(-1)!.data[0]).toBe(0x90 | channel);
      expect(mine.some(({ data }) => data[0] === (0xe0 | channel))).toBe(true);
      expect(mine.some(({ data }) => data[0] === (0xb0 | channel) && data[1] === 6 && data[2] === 48)).toBe(true);
    }
    // Asked again (the same window read twice) it is the same channels.
    expect(bytes(playback.eventsIn(0, 8, sound))).toEqual(bytes(events));
  });

  test("a table that gives every note its own semitone adds nothing, even for a device that takes MIDI", () => {
    const events = make().eventsIn(0, 8, { tuning: twelve, applies: false });
    expect(bytes(events)).toEqual([
      [0x90, 61, 127],
      [0x80, 61, 0],
      [0x90, 63, 127],
      [0x80, 63, 0],
    ]);
  });
});
