// A MidiClip on a Clock across pause and resume (docs/clock-advanced.md "Transport"): pause retracts the queued notes and releases the sounding
// ones, resume queues every note due after the resume point once, with its on-time ahead of the audio clock, and does not restart a cut note.
import { afterEach, expect, test } from "vitest";
import { Clock, ManualTickSource } from "@audiorective/clock";
import { MidiClip, type Instrument, type NoteInit } from "../src";
import { driveOffline, type Step } from "./offline";

const SR = 8000;
const TICK = 0.025;
type Call = { kind: "on" | "off"; pitch: number; when: number; at: number; live: boolean };

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

/** 120 bpm (a beat is 0.5 s) over an offline context ticked every 25 ms; the instrument logs each call with the audio time it was made at. */
function rig(seconds: number, notes: NoteInit[]) {
  const ctx = new OfflineAudioContext(1, Math.round(seconds * SR), SR);
  const ticks = new ManualTickSource();
  const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
  const calls: Call[] = [];
  const inst: Instrument = {
    noteOn(pitch, options) {
      const call: Call = { kind: "on", pitch, when: options?.when ?? NaN, at: ctx.currentTime, live: true };
      calls.push(call);
      return { cancel: () => void (call.live = false) }; // a revocable voice, like the library's own instruments
    },
    noteOff(pitch, when) {
      const call: Call = { kind: "off", pitch, when: when ?? NaN, at: ctx.currentTime, live: true };
      calls.push(call);
      return { cancel: () => void (call.live = false) };
    },
  };
  const clip = new MidiClip(notes, { instrument: inst });
  clock.attach(clip);
  disposers.push(
    () => clip.dispose(),
    () => clock.dispose(),
  );
  const run = (steps: Step[]) => driveOffline(ctx, ticks, steps, () => clock.start());
  return { clock, calls, run };
}
const note = (pitch: number, start: number, duration: number): NoteInit => ({ pitch, velocity: 0.8, start, duration });
/** The note-ons that stand (a retracted one is not heard). */
const ons = (calls: Call[]) => calls.filter((c) => c.kind === "on" && c.live);

/** Short notes on every half beat (0.25 s): pitch 60 + n sounds at beat n / 2. */
const ladder = (count: number) => Array.from({ length: count }, (_, n) => note(60 + n, n / 2, 0.25));

test("pause then resume plays every note after the resume point once, none dropped, each queued ahead of the audio clock", async () => {
  const { clock, calls, run } = rig(5, ladder(16));
  // pause at 1.2 s (beat 2.4) with the note at 1.25 s (n = 5) queued 50 ms ahead, resume at 2.0 s: pause retracts it, resume must play it
  await run([
    { at: 1.2, run: () => clock.pause() },
    { at: 2.0, run: () => clock.resume() },
  ]);
  const played = ons(calls);
  const pitches = played.map((c) => c.pitch);
  expect(pitches).toEqual([...new Set(pitches)]); // no note twice
  expect(pitches).toEqual(Array.from({ length: 16 }, (_, n) => 60 + n)); // and none missing
  const resumed = played.filter((c) => c.at >= 2.0);
  expect(resumed.length).toBeGreaterThan(8);
  for (const c of resumed) expect(c.when - c.at, `note ${c.pitch} is queued ahead of the audio clock`).toBeGreaterThanOrEqual(TICK - 1e-4);
  // the notes keep their half-beat spacing across the resume: time is continuous
  for (let i = 1; i < resumed.length; i++) expect(resumed[i]!.when - resumed[i - 1]!.when).toBeCloseTo(0.25, 4);
});

test("several pauses in a row, one right before a note, lose no note", async () => {
  const { clock, calls, run } = rig(8, ladder(24));
  const steps: Step[] = [];
  let t = 0.3;
  // pauses at 0.3, 0.9 (the note at 1.0 s is queued 100 ms ahead), 1.7, 2.5 and 3.2 s, each resumed 0.2 s later
  for (const at of [0.3, 0.9, 1.7, 2.5, 3.2]) {
    steps.push({ at, run: () => clock.pause() }, { at: at + 0.2, run: () => clock.resume() });
    t = at;
  }
  expect(t).toBeLessThan(4);
  await run(steps);
  const pitches = ons(calls).map((c) => c.pitch);
  expect(pitches).toEqual(Array.from({ length: 24 }, (_, n) => 60 + n));
});

test("a note cut by the pause stays cut: it is released at the pause and not restarted on resume", async () => {
  const { clock, calls, run } = rig(4, [note(60, 0, 8), note(62, 1, 0.5), note(64, 2.5, 1)]);
  await run([
    { at: 0.6, run: () => clock.pause() },
    { at: 1.4, run: () => clock.resume() },
  ]);
  const long = calls.filter((c) => c.pitch === 60 && c.live);
  expect(long.map((c) => c.kind)).toEqual(["on", "off"]); // sounded once, released once at the pause
  expect(long[1]!.when).toBeLessThanOrEqual(0.65);
  expect(calls.filter((c) => c.pitch === 62 && c.live).map((c) => c.kind)).toEqual(["on", "off"]); // starts after the resume point: plays whole
  expect(calls.filter((c) => c.pitch === 64 && c.live).map((c) => c.kind)).toEqual(["on", "off"]);
});
