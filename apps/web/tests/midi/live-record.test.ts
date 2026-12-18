import { expect, test } from "vitest";
import { MidiClip } from "@audiorective/midi";
import { noteOff, noteOn, quantizeStart, soundingAt, type PendingNotes } from "../../src/demos/midi/live-record";

const LOOP = 16;
const summary = (clip: MidiClip) => clip.notes.value.map(({ pitch, start, duration }) => ({ pitch, start, duration }));

test("a key press is written at the playhead, snapped to the beat, and grows until release", () => {
  const clip = new MidiClip();
  const pending: PendingNotes = new Map();
  noteOn(clip, pending, 60, 0.8, 2.3, "beat", LOOP);
  expect(summary(clip)).toEqual([{ pitch: 60, start: 2, duration: 1 }]);
  noteOff(clip, pending, 60, 4.2, "beat", LOOP);
  expect(summary(clip)).toEqual([{ pitch: 60, start: 2, duration: 2 }]);
  expect(pending.size).toBe(0);
});

test("snap off keeps the played position and length", () => {
  const clip = new MidiClip();
  const pending: PendingNotes = new Map();
  noteOn(clip, pending, 64, 0.5, 1.37, "off", LOOP);
  noteOff(clip, pending, 64, 1.87, "off", LOOP);
  const [note] = summary(clip);
  expect(note.start).toBeCloseTo(1.37);
  expect(note.duration).toBeCloseTo(0.5);
});

test("a bar snap rounds to the nearest bar and a late hit wraps to the start of the loop", () => {
  expect(quantizeStart(5.9, "downbeat", LOOP)).toBe(4);
  expect(quantizeStart(15.8, "beat", LOOP)).toBe(0);
});

test("a note held past the end of the loop stops at the loop end", () => {
  const clip = new MidiClip();
  const pending: PendingNotes = new Map();
  noteOn(clip, pending, 67, 0.8, 14, "beat", LOOP);
  noteOff(clip, pending, 67, 1, "beat", LOOP); // the playhead wrapped while the key was down
  expect(summary(clip)).toEqual([{ pitch: 67, start: 14, duration: 2 }]);
});

test("overdubbing adds notes without touching the ones already there, and soundingAt finds what plays", () => {
  const clip = new MidiClip([{ pitch: 48, start: 0, duration: 4, velocity: 0.7 }]);
  const pending: PendingNotes = new Map();
  noteOn(clip, pending, 72, 0.8, 1, "beat", LOOP);
  noteOff(clip, pending, 72, 2, "beat", LOOP);
  expect(clip.notes.value).toHaveLength(2);
  expect(soundingAt(clip.notes.value, 1.5).map((note) => note.pitch)).toEqual([48, 72]);
  expect(soundingAt(clip.notes.value, 3).map((note) => note.pitch)).toEqual([48]);
});
