import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { MidiClip, Project, exportMidiFile, openDawProject, saveDawProject, sessionFor, type ProjectEditOperation } from "../src";
import { TempoMap } from "../src/tempo-map";
import { mpeEvents } from "@audiorective/midi";
import { clipTimedEvents } from "../src/clip-events";
import { LiveNotes } from "../src/live-notes";
import { sessionNotes } from "../src/session-notes";
import type { MidiSink } from "../src/midi-sink";
import { apply, applyAndUndo, reject } from "./edit-ops-support";
import { projectXmlOf } from "./helpers/xml-tree";

/** Notes beyond the twelve-tone grid (detune, per-note curves) and MIDI clips placed in seconds, through the project model, edit operations and the file. */
const glide = [
  { time: 0, value: 0 },
  { time: 1, value: 100 },
];
const note = {
  id: "n1",
  pitch: 60,
  velocity: 0.8,
  start: 0,
  duration: 2,
  detune: 33.5,
  expression: { pitch: glide, gain: [{ time: 1, value: 0.5 }] },
};
const asMidi = (clip: unknown): MidiClip => clip as MidiClip;

function song(timeBase: "beats" | "seconds" = "beats", notes: object[] = [note], duration = 8) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  const clip = project.addMidiClip(track.id, { duration, notes: notes as never, timeBase }, 0, { name: "Clip" });
  return { project, track, clip };
}

describe("detune and expression through the project model", () => {
  test("edit operations add, change and clear them, each one Undo step", () => {
    const { project, clip } = song("beats", []);
    const receipt = applyAndUndo(project, [
      {
        type: "addNotes",
        clip: { clipId: clip.id },
        notes: [{ pitch: 64, start: 1, duration: 2, detune: -20, expression: { pitch: glide, gain: [{ time: 0, value: 1 }] } }],
      },
    ]);
    const [added] = asMidi(project.tracks[0]!.clips[0]).midi.notes.value;
    expect(added).toMatchObject({ pitch: 64, detune: -20, expression: { pitch: glide, gain: [{ time: 0, value: 1 }] } });
    expect(receipt.createdNotes[0]!.ids).toEqual([added!.id]);
    applyAndUndo(project, [{ type: "editNotes", clip: { clipId: clip.id }, notes: [{ id: added!.id, detune: 10 }] }]);
    expect(asMidi(project.tracks[0]!.clips[0]).midi.notes.value[0]!.detune).toBe(10);
    // A shorter note keeps the part of its curve that is still inside it; 0 and null clear.
    apply(project, [{ type: "editNotes", clip: { clipId: clip.id }, notes: [{ id: added!.id, duration: 0.5 }] }]);
    expect(asMidi(project.tracks[0]!.clips[0]).midi.notes.value[0]!.expression).toEqual({
      pitch: [{ time: 0, value: 0 }],
      gain: [{ time: 0, value: 1 }],
    });
    apply(project, [{ type: "editNotes", clip: { clipId: clip.id }, notes: [{ id: added!.id, detune: 0, expression: null }] }]);
    const cleared = asMidi(project.tracks[0]!.clips[0]).midi.notes.value[0]!;
    expect("detune" in cleared || "expression" in cleared).toBe(false);
    project.dispose();
  });

  test("the operations reject a bad detune or curve with the field named", () => {
    const { project, clip } = song("beats", [{ ...note }]);
    const add = (extra: object) => ({ type: "addNotes", clip: { clipId: clip.id }, notes: [{ pitch: 60, start: 0, duration: 1, ...extra }] });
    expect(reject(project, add({ detune: 1300 })).reason).toContain("detune must be cents from -1200 to 1200");
    expect(reject(project, add({ detune: "x" })).reason).toContain("detune must be a finite number");
    expect(reject(project, add({ expression: { pitch: [{ time: 2, value: 0 }] } })).reason).toContain(
      "time must be finite and from 0 to the note's duration",
    );
    expect(reject(project, add({ expression: { vibrato: [] } })).reason).toContain('unknown curve "vibrato"');
    expect(reject(project, add({ expression: null })).reason).toContain("expression must be { pitch?, gain?, timbre? }");
    expect(
      reject(project, { type: "editNotes", clip: { clipId: clip.id }, notes: [{ id: "n1", expression: { gain: [{ time: 0, value: -1 }] } }] }).reason,
    ).toContain("gain of 0 or more");
    project.dispose();
  });

  test("copies and Undo keep them; a split cuts the curve with the value inserted at the new start", () => {
    const { project, clip } = song("beats", [note]);
    const copy = asMidi(project.duplicateClip(clip.id, 16));
    expect(copy.midi.notes.value[0]).toMatchObject({ detune: 33.5, expression: note.expression });
    const [left, right] = project.splitClip(clip.id, 0.5);
    const events = (piece: unknown) => asMidi(piece).playbackEvents();
    const leftOn = events(left).find((event) => event.expressive)!;
    expect(leftOn.expressive).toEqual({ detune: 33.5, expression: { pitch: [{ time: 0, value: 0 }], gain: [{ time: 0, value: 0.5 }] } });
    const rightOn = events(right).find((event) => event.expressive)!;
    expect(rightOn.beat).toBe(0);
    expect(rightOn.expressive).toEqual({
      detune: 33.5,
      expression: {
        pitch: [
          { time: 0, value: 50 },
          { time: 0.5, value: 100 },
        ],
        gain: [
          { time: 0, value: 0.5 },
          { time: 0.5, value: 0.5 },
        ],
      },
    });
    // The stored note is untouched: the cut is a window.
    expect(asMidi(right).midi.notes.value[0]!.expression).toEqual(note.expression);
    project.undo();
    expect(asMidi(project.tracks[0]!.clips.find((item) => item.id === clip.id)).midi.notes.value[0]).toMatchObject({ detune: 33.5 });
    project.dispose();
  });

  test("a song without detune or expression plays and exports exactly the plain stream", () => {
    const plain = [
      { id: "a", pitch: 60, velocity: 0.8, start: 0, duration: 1 },
      { id: "b", pitch: 62, velocity: 0.5, start: 0.5, duration: 1, channel: 2 },
    ];
    const { project, clip } = song("beats", plain, 4);
    const events = asMidi(clip).playbackEvents();
    expect(events.map((event) => [event.beat, ...event.data])).toEqual([
      [0, 0x90, 60, 102],
      [0.5, 0x92, 62, 64],
      [1, 0x80, 60, 0],
      [1.5, 0x82, 62, 0],
    ]);
    expect(events.some((event) => "expressive" in event)).toBe(false);
    const tempo = new TempoMap(120);
    const timed = clipTimedEvents(asMidi(clip), tempo);
    expect(mpeEvents(timed, tempo)).toBe(timed);
    expect(timed.map((event) => [event.beat, ...event.data])).toEqual(events.map((event) => [event.beat, ...event.data]));
    // The file bytes do not depend on the new fields: the same notes written in a project that never heard of them.
    const twin = song("beats", plain, 4);
    expect(exportMidiFile(project)).toEqual(exportMidiFile(twin.project));
    project.dispose();
    twin.project.dispose();
  });

  test("overlapping expressive notes are sent as MPE on their own channels, note-offs on the same channel", () => {
    const { project, clip } = song("beats", [
      { id: "a", pitch: 60, velocity: 1, start: 0, duration: 2, detune: 50 },
      { id: "b", pitch: 64, velocity: 1, start: 1, duration: 2, expression: { pitch: glide } },
      { id: "p", pitch: 67, velocity: 1, start: 0, duration: 1 },
    ]);
    const tempo = new TempoMap(120);
    const out = mpeEvents(clipTimedEvents(asMidi(clip), tempo), tempo);
    const channel = (pitch: number, status: number) => out.find((event) => event.data[0] >> 4 === status && event.data[1] === pitch)!.data[0] & 15;
    expect(channel(60, 9)).toBe(1);
    expect(channel(60, 8)).toBe(1);
    expect(channel(64, 9)).toBe(2);
    expect(channel(64, 8)).toBe(2);
    expect(channel(67, 9)).toBe(0);
    expect(channel(67, 8)).toBe(0);
    // Each channel's bend range comes first and is marked, so a run that starts later can send it again.
    expect(out.filter((event) => event.mpeSetup).map((event) => event.data[0] & 15)).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    const setupAt = out.findIndex((event) => event.mpeSetup && (event.data[0] & 15) === 2);
    const noteAt = out.findIndex((event) => event.data[0] === 0x92);
    expect(setupAt).toBeLessThan(noteAt);
    expect(out.map((event) => event.beat)).toEqual([...out.map((event) => event.beat)].sort((a, b) => a - b));
    // The curve of the second note becomes bends between its note-on and the end of the ramp (one beat is 0.5 s: a bend every 10 ms).
    const bends = out.filter((event) => event.data[0] === 0xe2);
    expect(bends.length).toBeGreaterThan(40);
    project.dispose();
  });
});

describe("the timbre curve", () => {
  const timbre = [
    { time: 0, value: 0 },
    { time: 2, value: 1 },
  ];

  test("edit operations take it from 0 to 1 and a shorter note keeps the part inside it", () => {
    const { project, clip } = song("beats", []);
    const add = (value: number) =>
      ({
        type: "addNotes",
        clip: { clipId: clip.id },
        notes: [{ pitch: 64, start: 0, duration: 2, expression: { timbre: [{ time: 0, value }] } }],
      }) as const;
    expect(reject(project, add(1.5)).reason).toContain("expression.timbre point value must be from 0 to 1");
    apply(project, [{ type: "addNotes", clip: { clipId: clip.id }, notes: [{ pitch: 64, start: 0, duration: 2, expression: { timbre } }] }]);
    const id = asMidi(project.tracks[0]!.clips[0]).midi.notes.value[0]!.id;
    apply(project, [{ type: "editNotes", clip: { clipId: clip.id }, notes: [{ id, duration: 1 }] }]);
    // points past the new end are dropped, as for the other curves
    expect(asMidi(project.tracks[0]!.clips[0]).midi.notes.value[0]!.expression).toEqual({ timbre: [timbre[0]] });
    project.dispose();
  });

  test("clip events carry it in seconds and MPE sends it as CC 74", () => {
    const { project, clip } = song("beats", [{ id: "a", pitch: 60, velocity: 1, start: 0, duration: 2, expression: { timbre } }]);
    const tempo = new TempoMap(120);
    const events = clipTimedEvents(asMidi(clip), tempo);
    expect(events.find((event) => event.expressive)!.expressive!.expression).toEqual({
      timbre: [
        { time: 0, value: 0 },
        { time: 1, value: 1 },
      ],
    });
    const sent = mpeEvents(events, tempo).filter((event) => event.data[0] === 0xb1 && event.data[1] === 74);
    expect([sent[0]!.data[2], sent.at(-1)!.data[2]]).toEqual([0, 127]);
    project.dispose();
  });

  test("a Session clip that plays a window of its notes cuts their curves to it", () => {
    const { project, track } = song("beats", []);
    const session = sessionFor(project);
    const scene = session.addScene({ name: "A" });
    const line = [
      { time: 0, value: 0 },
      { time: 4, value: 1 },
    ];
    const heard = (sourceOffset: number, duration: number) => {
      const clip = session.setMidiClip(
        { sceneId: scene.id, trackId: track.id },
        { duration, sourceOffset, notes: [{ id: "a", pitch: 60, velocity: 1, start: 0, duration: 4, expression: { timbre: line, gain: line } }] },
      ) as MidiClip;
      const notes: unknown[] = [];
      const host = {
        appliesExpression: true,
        noteOn: (_note: number, options: { expression?: unknown }) => void notes.push(options.expression),
        noteOff() {},
      };
      project.setTuning({ reference: { key: 60, hz: 440 * 2 ** (-9 / 12) }, period: 1200, degrees: [0] });
      const window = { beat: { start: 0, end: 8 }, time: { current: 0 }, own() {} };
      const timing = { beatToTime: (beat: number) => beat / 2, timeToBeat: (time: number) => time * 2 };
      sessionNotes(project, clip, track.id, host as never).schedule(window as never, timing as never);
      return notes;
    };
    const cut = (...points: [number, number][]) => {
      const curve = points.map(([time, value]) => ({ time, value }));
      return [{ gain: curve, timbre: curve }];
    };
    expect(heard(0, 4)).toEqual(cut([0, 0], [2, 1]));
    // the point past the window's end goes, as in the Arrangement
    expect(heard(0, 2)).toEqual(cut([0, 0]));
    // the value where the window starts is put in, and times count from there
    expect(heard(1, 3)).toEqual(cut([0, 0.25], [1.5, 1]));
    project.dispose();
  });

  test("live notes on a device send CC 74 only once one has had a timbre curve, and then every one sends its own", () => {
    const sent: number[][] = [];
    const event = { cancel() {}, onEnded() {} };
    const sink = {
      scheduleMidi: (data: ArrayLike<number>) => (sent.push(Array.from(data)), event),
    } as unknown as MidiSink;
    const live = new LiveNotes({ currentTime: 0 } as BaseAudioContext, () => sink);
    /** The CC 74 values sent on the note's channel before its note-on. */
    const play = (when: number, note: object) => {
      sent.length = 0;
      const started = live.start("t", sink, { pitch: 60, ...note }, when, 60);
      const on = sent.findIndex((data) => data[0]! >> 4 === 9);
      const channel = sent[on]![0]! & 15;
      expect(sent.slice(on).some((data) => data[0]! >> 4 === 0xb)).toBe(false);
      return { started, values: sent.slice(0, on).filter((data) => data[0] === (0xb0 | channel) && data[1] === 74), channel };
    };
    const before = play(0, { detune: 10 });
    expect(before.values).toEqual([]);
    before.started.noteOff(0.5);
    const curved = play(1, { expression: { timbre: [{ time: 0, value: 1 }] } });
    expect(curved.values).toEqual([[0xb0 | curved.channel, 74, 127]]);
    const beside = play(1.5, { detune: 10 }); // the curved note is still held
    expect(beside.values).toEqual([[0xb0 | beside.channel, 74, 0]]);
    expect(beside.channel).not.toBe(curved.channel);
    curved.started.noteOff(2);
    beside.started.noteOff(2);
    const after = play(3, { detune: 10 });
    expect(after.values).toEqual([[0xb0 | after.channel, 74, 0]]);
  });
});

describe("a DAWproject file keeps detune and expression", () => {
  test("they are written as standard note expression and the exact values come back from Audiorective's details", () => {
    const { project } = song("beats", [note, { id: "n2", pitch: 62, velocity: 0.5, start: 3, duration: 1 }]);
    const bytes = saveDawProject(project);
    const xml = projectXmlOf(bytes);
    expect(xml).toContain('<Target expression="transpose"/>');
    expect(xml).toContain('unit="semitones"');
    expect(xml).toContain('<Target expression="gain"/>');
    const reopened = openDawProject(bytes);
    expect(reopened.warnings).toEqual([]);
    const notes = asMidi(reopened.project.tracks[0]!.clips[0]).midi.notes.value;
    expect(notes[0]).toMatchObject({ id: "n1", detune: 33.5, expression: note.expression });
    expect("detune" in notes[1]!).toBe(false);
    expect(xml.match(/Target expression="transpose"/g)).toHaveLength(1);
    project.dispose();
    reopened.project.dispose();
  });

  test("without Audiorective's details the standard points still carry the sound: the detune is folded into the pitch curve", () => {
    const { project } = song("beats", [{ id: "n1", pitch: 60, velocity: 0.8, start: 0, duration: 2, detune: 40, expression: { pitch: glide } }]);
    const files = unzipSync(saveDawProject(project));
    for (const name of Object.keys(files)) if (name.startsWith("audiorective/")) delete files[name];
    const reopened = openDawProject(zipSync(files));
    const read = asMidi(reopened.project.tracks[0]!.clips[0]).midi.notes.value[0]!;
    expect(read.expression!.pitch).toEqual([
      { time: 0, value: 40 },
      { time: 1, value: 140 },
    ]);
    expect(read.detune).toBeUndefined();
    project.dispose();
    reopened.project.dispose();
  });

  test("a note with only a detune is written as a flat transpose curve and reopens as the same detune", () => {
    const { project } = song("beats", [{ id: "n1", pitch: 60, velocity: 0.8, start: 0, duration: 2, detune: -50 }]);
    const bytes = saveDawProject(project);
    expect(projectXmlOf(bytes)).toContain('value="-0.5"');
    expect(asMidi(openDawProject(bytes).project.tracks[0]!.clips[0]).midi.notes.value[0]!.detune).toBe(-50);
    project.dispose();
  });

  test("a timbre curve is written as the standard timbre expression and reopens, with and without Audiorective's details", () => {
    const timbre = [
      { time: 0, value: 0.2 },
      { time: 1, value: 0.9 },
    ];
    const { project } = song("beats", [{ id: "n1", pitch: 60, velocity: 0.8, start: 0, duration: 2, expression: { timbre } }]);
    const bytes = saveDawProject(project);
    const xml = projectXmlOf(bytes);
    expect(xml).toContain('<Target expression="timbre"/>');
    expect(xml).toContain('unit="normalized"');
    expect(xml).not.toContain('expression="transpose"');
    const files = unzipSync(bytes);
    for (const name of Object.keys(files)) if (name.startsWith("audiorective/")) delete files[name];
    for (const archive of [bytes, zipSync(files)]) {
      const reopened = openDawProject(archive);
      expect(reopened.warnings.join(" ")).not.toContain("Note/");
      expect(asMidi(reopened.project.tracks[0]!.clips[0]).midi.notes.value[0]!.expression).toEqual({ timbre });
      reopened.project.dispose();
    }
    project.dispose();
  });

  test.each([' unit="linear"', ""])("a timbre curve that does not say it is normalized (%j) stays in the file as it is", (unit) => {
    const timbre = [
      { time: 0, value: 0.2 },
      { time: 1, value: 0.9 },
    ];
    const { project } = song("beats", [{ id: "n1", pitch: 60, velocity: 0.8, start: 0, duration: 2, expression: { timbre } }]);
    const files = unzipSync(saveDawProject(project));
    for (const name of Object.keys(files)) if (name.startsWith("audiorective/")) delete files[name];
    const lane = strFromU8(files["project.xml"]!).replace(
      ' unit="normalized"><Target expression="timbre"/>',
      `${unit}><Target expression="timbre"/>`,
    );
    expect(lane).toContain(`${unit}><Target expression="timbre"/>`);
    files["project.xml"] = strToU8(lane);
    const reopened = openDawProject(zipSync(files));
    expect(reopened.warnings.join(" ")).toContain("Note/");
    expect(asMidi(reopened.project.tracks[0]!.clips[0]).midi.notes.value[0]!.expression).toBeUndefined();
    const again = projectXmlOf(saveDawProject(reopened.project));
    expect(again).toContain(`${unit}><Target expression="timbre"/>`);
    reopened.project.dispose();
    project.dispose();
  });

  test("expression Audiorective cannot model stays in the file as before", () => {
    const { project } = song("beats", [note]);
    const files = unzipSync(saveDawProject(project));
    const xml = strFromU8(files["project.xml"]!).replace('expression="gain"', 'expression="pressure"');
    files["project.xml"] = strToU8(xml);
    const reopened = openDawProject(zipSync(files));
    expect(reopened.warnings.join(" ")).toContain("Note/Lanes");
    reopened.project.dispose();
  });
});

describe("MIDI clips in seconds", () => {
  test("a seconds clip stays put when the tempo changes while a beats clip moves", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    const beats = project.addMidiClip(track.id, { duration: 4, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 1 }] }, 8);
    const seconds = project.addMidiClip(
      track.id,
      { duration: 2, notes: [{ pitch: 60, velocity: 1, start: 0.5, duration: 0.5 }], timeBase: "seconds" },
      10,
    );
    expect([beats.timeBase, seconds.timeBase]).toEqual(["beats", "seconds"]);
    expect(project.clipTimeSeconds(beats)).toBe(4);
    expect(project.clipTimeSeconds(seconds)).toBe(10);
    project.setTempoChanges([{ beat: 1, bpm: 60 }]);
    const [first, second] = project.tracks[0]!.clips.map(asMidi);
    expect(first!.id).toBe(beats.id);
    expect(project.clipTimeSeconds(first!)).toBeGreaterThan(4);
    expect(project.clipTimeSeconds(second!)).toBe(10);
    expect(project.clipTimeSeconds(second!, second!.duration)).toBe(12);
    // Its events sit on the beat axis through the tempo map, so playback lands on the same seconds.
    const timed = clipTimedEvents(second!, project.tempoMap);
    expect(project.tempoMap.beatToSeconds(timed[0]!.beat)).toBeCloseTo(10.5, 9);
    expect(project.tempoMap.beatToSeconds(timed[1]!.beat)).toBeCloseTo(11, 9);
    // The edit operations place and summarise it in seconds too.
    const overview = project.overview();
    const summary = overview.tracks[0]!.clips.find((clip) => clip.id === second!.id)!;
    expect(summary).toMatchObject({ timeBase: "seconds", startSeconds: 10, durationSeconds: 2 });
    expect(overview.tracks[0]!.clips.find((clip) => clip.id === first!.id)).toMatchObject({ timeBase: "beats" });
    project.dispose();
  });

  test("move, resize, split, duplicate and ripple delete work in the clip's unit", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    const clip = project.addMidiClip(track.id, { duration: 4, notes: [{ pitch: 60, velocity: 1, start: 1, duration: 1 }], timeBase: "seconds" }, 2);
    apply(project, [{ type: "moveClip", clip: { clipId: clip.id }, position: { atBeat: 8 } }]);
    expect(project.tracks[0]!.clips[0]!.time).toBe(4);
    project.setTempoChanges([{ beat: 1, bpm: 240 }]);
    expect(project.tracks[0]!.clips[0]!.time).toBe(4);
    const receipt = apply(project, [{ type: "splitClip", clip: { clipId: clip.id }, atSeconds: 5, as: "right" }]);
    expect(project.tracks[0]!.clips.map((item) => [item.time, item.duration])).toEqual([
      [4, 1],
      [5, 3],
    ]);
    expect(receipt.copies.right).toHaveLength(1);
    apply(project, [{ type: "duplicateClip", clip: { clipId: clip.id }, atSeconds: 20 }]);
    expect(project.tracks[0]!.clips.at(-1)).toMatchObject({ time: 20, timeBase: "seconds" });
    apply(project, [{ type: "resizeClip", clip: { clipId: clip.id }, end: project.tempoMap.secondsToBeat(4.5) }]);
    expect(project.tracks[0]!.clips[0]!.duration).toBeCloseTo(0.5, 9);
    apply(project, [{ type: "rippleDelete", range: { startSeconds: 4, endSeconds: 5 } }]);
    expect(project.tracks[0]!.clips.map((item) => item.time)).toEqual([4, 19]);
    project.dispose();
  });

  test("addMidiClip adds a seconds clip at atSeconds", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    apply(project, [
      {
        type: "addMidiClip",
        trackId: track.id,
        timeBase: "seconds",
        atSeconds: 3.5,
        duration: 2,
        notes: [{ pitch: 60, start: 0.25, duration: 0.25 }],
      },
    ]);
    expect(project.tracks[0]!.clips[0]).toMatchObject({ timeBase: "seconds", time: 3.5, duration: 2 });
    reject(project, { type: "addMidiClip", trackId: track.id, timeBase: "beats", atSeconds: 3.5, duration: 2 });
    reject(project, { type: "addMidiClip", trackId: track.id, timeBase: "frames", atBeat: 1, duration: 2 });
    reject(project, { type: "addMidiClip", trackId: track.id, timeBase: "beats", duration: 2 });
    project.dispose();
  });

  test("it refuses a loop, a link and a Session slot with a message that says why", () => {
    const { project, clip } = song("seconds", [{ pitch: 60, velocity: 1, start: 0, duration: 1 }], 4);
    expect(() => project.setClipLoop(clip.id, { startBeat: 0, endBeat: 1 })).toThrow("seconds MIDI clips cannot loop");
    expect(reject(project, { type: "setClipLoop", clip: { clipId: clip.id }, loop: { startBeat: 0, endBeat: 1 } }).reason).toContain(
      "cannot loop a seconds MIDI clip",
    );
    expect(() => project.duplicateClip(clip.id, 8, { linked: true })).toThrow("seconds MIDI clips cannot be linked");
    expect(() => project.addMidiClip(project.tracks[0]!.id, { duration: 1, notes: [], timeBase: "seconds" }, 8, { linkedTo: clip.id })).toThrow(
      "seconds MIDI clips cannot be linked",
    );
    const session = sessionFor(project);
    const scene = session.addScene({ name: "Verse" });
    const slot = { sceneId: scene.id, trackId: project.tracks[0]!.id };
    expect(() => session.copyToSlot(clip.id, slot)).toThrow("Session slots hold MIDI clips in beats only");
    expect(() => session.setMidiClip(slot, { duration: 1, notes: [], timeBase: "seconds" })).toThrow("Session slots hold MIDI clips in beats only");
    expect(() => project.addMidiClip(project.tracks[0]!.id, { duration: 1, notes: [], loop: undefined, timeBase: "hours" as never }, 20)).toThrow(
      'timeBase must be "beats" or "seconds"',
    );
    const ops: ProjectEditOperation = { type: "setMidiClip", slot, duration: 1, notes: [] };
    expect(ops.type).toBe("setMidiClip");
    project.dispose();
  });

  test("save and open keep a seconds clip in seconds, with its notes, at the same place after a tempo change", () => {
    const project = new Project({ bpm: 120 });
    const track = project.addTrack("Keys", "midi");
    project.addMidiClip(track.id, { duration: 4, notes: [{ id: "b1", pitch: 60, velocity: 1, start: 0, duration: 1 }] }, 8, { name: "Beats" });
    project.addMidiClip(
      track.id,
      {
        duration: 3,
        timeBase: "seconds",
        sourceOffset: 0.5,
        notes: [{ id: "s1", pitch: 64, velocity: 0.5, start: 1, duration: 0.5, detune: 20, expression: { gain: [{ time: 0.25, value: 2 }] } }],
      },
      1.5,
      { name: "Seconds" },
    );
    project.setTempoChanges([{ beat: 4, bpm: 90 }]);
    const bytes = saveDawProject(project);
    expect(projectXmlOf(bytes)).toContain('contentTimeUnit="seconds"');
    const reopened = openDawProject(bytes);
    expect(reopened.warnings).toEqual([]);
    const clips = reopened.project.tracks[0]!.clips.map(asMidi);
    const seconds = clips.find((clip) => clip.timeBase === "seconds")!;
    expect(seconds).toMatchObject({ time: 1.5, duration: 3, sourceOffset: 0.5 });
    expect(reopened.project.clipName(seconds.id)).toBe("Seconds");
    expect(seconds.midi.notes.value[0]).toMatchObject({
      id: "s1",
      start: 1,
      duration: 0.5,
      detune: 20,
      expression: { gain: [{ time: 0.25, value: 2 }] },
    });
    expect(clips.find((clip) => clip.timeBase === "beats")).toMatchObject({ time: 8, duration: 4 });
    reopened.project.setTempoChanges([{ beat: 1, bpm: 200 }]);
    expect(reopened.project.clipTimeSeconds(seconds)).toBe(1.5);
    // Saving the reopened file again is stable.
    expect(projectXmlOf(saveDawProject(reopened.project))).toBe(
      projectXmlOf(saveDawProject(openDawProject(saveDawProject(reopened.project)).project)),
    );
    project.dispose();
    reopened.project.dispose();
  });
});
