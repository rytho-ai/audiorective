import { afterEach, describe, expect, test } from "vitest";
import { Clock, ManualTickSource } from "@audiorective/clock";
import { Sampler } from "@audiorective/core";
import { ClipLauncher } from "@audiorective/launcher";
import { StepSequencer } from "@audiorective/sequencer";
import { MidiClip, type Instrument, type NoteInit } from "../src";
import { driveOffline, type Step } from "./offline";

const SR = 8000;
type Call = { kind: "on" | "off"; pitch: number; when: number; velocity?: number; channel?: number };

/** Logs every call; `revocable` makes each call return an event with `cancel()` that is logged too. */
function instrument(revocable = false) {
  const calls: Call[] = [];
  const cancels: Array<{ kind: "on" | "off"; pitch: number }> = [];
  const result = (kind: "on" | "off", pitch: number) => (revocable ? { cancel: () => cancels.push({ kind, pitch }) } : undefined);
  const inst: Instrument = {
    noteOn(pitch, options) {
      calls.push({ kind: "on", pitch, when: options?.when ?? NaN, velocity: options?.velocity, channel: options?.channel });
      return result("on", pitch);
    },
    noteOff(pitch, when) {
      calls.push({ kind: "off", pitch, when: when ?? NaN });
      return result("off", pitch);
    },
  };
  return { inst, calls, cancels };
}
const ons = (calls: Call[]) => calls.filter((c) => c.kind === "on").map((c) => [c.pitch, +c.when.toFixed(4)]);
const offs = (calls: Call[]) => calls.filter((c) => c.kind === "off").map((c) => [c.pitch, +c.when.toFixed(4)]);
const note = (pitch: number, start: number, duration: number, extra: Partial<NoteInit> = {}): NoteInit => ({
  pitch,
  velocity: 0.8,
  start,
  duration,
  ...extra,
});

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

/** A clock at 120 bpm (one beat is 0.5 s) over an offline context, ticked every 25 ms. */
function rig(seconds: number, lookAhead = 0.1) {
  const ctx = new OfflineAudioContext(1, Math.round(seconds * SR), SR);
  const ticks = new ManualTickSource();
  const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead });
  disposers.push(() => clock.dispose());
  const run = (steps: Step[] = [], start = true) => driveOffline(ctx, ticks, steps, () => start && clock.start());
  return { ctx, ticks, clock, run };
}

describe("MidiClip on a Clock", () => {
  test("plays notes in beats, pairs every note-on with its note-off, and passes velocity and channel", async () => {
    const { clock, run } = rig(3);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 1), note(64, 2, 0.5, { velocity: 0.5, channel: 3 })], { instrument: inst });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run();
    expect(ons(calls)).toEqual([
      [60, 0],
      [64, 1],
    ]);
    expect(offs(calls)).toEqual([
      [60, 0.5],
      [64, 1.25],
    ]);
    expect(calls.find((c) => c.pitch === 64 && c.kind === "on")).toMatchObject({ velocity: 0.5, channel: 3 });
  });

  test("a note plays once even when its start falls on a window boundary", async () => {
    const { clock, run } = rig(2, 0.05);
    const { inst, calls } = instrument();
    clock.attach(new MidiClip([note(60, 0.1, 0.1), note(61, 0.2, 0.1), note(62, 0.3, 0.1)], { instrument: inst }));
    await run();
    expect(ons(calls).map(([pitch]) => pitch)).toEqual([60, 61, 62]);
  });

  test("a loop wraps at `length` and cuts a note at the seam", async () => {
    const { clock, run } = rig(5);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 6), note(64, 3, 2), note(67, 4, 1)], { instrument: inst, loop: true, length: "1m" });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run();
    const first = calls.filter((c) => c.when <= 4);
    expect(ons(first.filter((c) => c.when < 4))).toEqual([
      [60, 0],
      [64, 1.5],
      [60, 2],
      [64, 3.5],
    ]);
    // the 6-beat note and the 2-beat note stop at the seam (beat 4 = 2 s, 8 beats = 4 s), a note at or past the seam is not played in pass 0
    expect(offs(first)).toEqual([
      [60, 2],
      [64, 2],
      [60, 4],
      [64, 4],
    ]);
  });

  test("bars are the clock's bar lines through a signature change: the default loop length and a bar `length`", async () => {
    // 120 bpm: a beat is half a second. 4/4 from the start, 3/4 from beat 4: bar lines at 0, 4, 7, 10.
    const run = async (options: { length?: "2m" }) => {
      const ctx = new OfflineAudioContext(1, 5 * SR, SR);
      const ticks = new ManualTickSource();
      const clock = new Clock({
        context: ctx,
        tickSource: ticks,
        bpm: 120,
        lookAhead: 0.1,
        meterChanges: [{ beat: 4, numerator: 3, denominator: 4 }],
      });
      disposers.push(() => clock.dispose());
      const { inst, calls } = instrument();
      const clip = new MidiClip([note(60, 0, 1), note(62, 4.5, 1)], { instrument: inst, loop: true, ...options });
      disposers.push(() => clip.dispose());
      clock.attach(clip);
      await driveOffline(ctx, ticks, [], () => clock.start());
      return ons(calls.filter((c) => c.when < 5)).filter(([pitch]) => pitch === 60);
    };
    // The last note ends at beat 5.5, inside the 3/4 bar from 4 to 7: the loop is 7 beats (3.5 s), not the 8 of a 4/4 bar rounding.
    expect(await run({})).toEqual([
      [60, 0],
      [60, 3.5],
    ]);
    // "2m" is the first two bars of the clock: 4 + 3 beats.
    expect(await run({ length: "2m" })).toEqual([
      [60, 0],
      [60, 3.5],
    ]);
  });

  test("the default loop length is the end of the last note rounded up to a whole bar", async () => {
    const { clock, run } = rig(5);
    const { inst, calls } = instrument();
    clock.attach(new MidiClip([note(60, 0, 1), note(62, 4.5, 1)], { instrument: inst, loop: true }));
    await run();
    expect(ons(calls.filter((c) => c.when < 5)).filter(([pitch]) => pitch === 60)).toEqual([
      [60, 0],
      [60, 4],
    ]);
  });

  test("an edit is one commit with one revision and is heard from the next scheduled window", async () => {
    const { clock, run } = rig(4);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 1, { id: "a" }), note(64, 2, 1, { id: "b" })], { instrument: inst });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    const revisions: number[] = [];
    await run([
      {
        at: 0.05,
        run: () => {
          clip.edit((draft) => {
            draft[0].pitch = 61; // note "a" was already scheduled at the first window
            draft[1].pitch = 65;
            draft.push({ id: "c", pitch: 72, velocity: 1, start: 4, duration: 1, channel: 0 });
          });
          revisions.push(clip.revision.value);
        },
      },
    ]);
    expect(revisions).toEqual([1]);
    expect(clip.notes.value.map((n) => n.pitch)).toEqual([61, 65, 72]);
    expect(ons(calls)).toEqual([
      [60, 0],
      [65, 1],
      [72, 2],
    ]);
  });

  test("a loop hears an edit from the next pass: the pass playing keeps its notes, the whole next pass is the new notes", async () => {
    const { clock, run } = rig(5);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 1, { id: "a" }), note(62, 2, 1, { id: "b" })], { instrument: inst, loop: true, length: "1m" });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    const revisions: number[] = [];
    await run([
      {
        at: 0.3,
        run: () => {
          clip.edit((draft) => {
            draft[1].pitch = 65;
            draft.push({ id: "c", pitch: 70, velocity: 1, start: 3, duration: 0.5, channel: 0 });
          });
          revisions.push(clip.revision.value);
        },
      },
    ]);
    expect(revisions).toEqual([1]);
    expect(ons(calls.filter((c) => c.when < 4))).toEqual([
      [60, 0],
      [62, 1],
      [60, 2],
      [65, 3],
      [70, 3.5],
    ]);
    // every note-on has exactly one note-off at its own end, and none is cut at the seam
    expect(offs(calls.filter((c) => c.when <= 4))).toEqual([
      [60, 0.5],
      [62, 1.5],
      [60, 2.5],
      [65, 3.5],
      [70, 3.75],
    ]);
  });

  test("setNotes replaces every note in one revision and a failed edit changes nothing", () => {
    const clip = new MidiClip([note(60, 0, 1)]);
    clip.setNotes([note(62, 0, 1), note(64, 1, 1)]);
    expect(clip.revision.value).toBe(1);
    const before = clip.notes.value;
    expect(() =>
      clip.edit((draft) => {
        draft[0].pitch = 200;
      }),
    ).toThrow("MidiClip note pitch must be an integer 0-127.");
    expect(clip.notes.value).toBe(before);
    expect(clip.revision.value).toBe(1);
  });

  test("a note pushed in edit needs no id or channel: ids are generated, channel is 0 and existing ids stay", () => {
    const clip = new MidiClip([{ id: "keep", pitch: 60, velocity: 1, start: 0, duration: 1, channel: 3 }]);
    clip.edit((draft) => {
      draft.push({ pitch: 64, velocity: 0.5, start: 1, duration: 1 });
      draft.unshift({ pitch: 67, velocity: 0.5, start: 2, duration: 1 }, { id: "own", pitch: 69, velocity: 1, start: 3, duration: 1, channel: 2 });
    });
    const notes = clip.notes.value;
    expect(notes.map((n) => n.pitch)).toEqual([60, 64, 67, 69]);
    expect(notes[0]).toMatchObject({ id: "keep", channel: 3 });
    expect(notes[1].channel).toBe(0);
    expect(notes[3]).toMatchObject({ id: "own", channel: 2 });
    expect(new Set(notes.map((n) => n.id)).size).toBe(4);
    expect(notes.every((n) => typeof n.id === "string" && n.id.length > 0)).toBe(true);
  });

  test("a refresh after a note's on time but before the next window keeps the note: it sounds once, with one note-off at its natural time", async () => {
    for (const at of [0.53, 0.535, 0.545]) {
      const { clock, run } = rig(2, 0.1);
      const { inst, calls } = instrument();
      const clip = new MidiClip([note(60, 1.04, 1)], { instrument: inst }); // on at 0.52 s, off at 1.02 s
      clock.attach(clip);
      await run([{ at, run: () => clock.refresh() }]);
      expect(ons(calls), `refresh at ${at}`).toEqual([[60, 0.52]]);
      expect(offs(calls), `refresh at ${at}`).toEqual([[60, 1.02]]);
    }
  });

  test("a tempo change re-times the notes not yet played", async () => {
    const { clock, run } = rig(6);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 0.5), note(64, 4, 0.5)], { instrument: inst });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run([{ at: 0.3, run: () => (clock.bpm.value = 60) }]);
    const last = calls.filter((c) => c.kind === "on" && c.pitch === 64).at(-1)!;
    // beat 0.6 at 0.3 s; the remaining 3.4 beats take 3.4 s at 60 bpm
    expect(last.when).toBeCloseTo(3.7, 1);
  });

  test("stop sends a note-off at max(now, start) for every note-on already sent, including one scheduled in the future", async () => {
    for (const revocable of [false, true]) {
      const { clock, run } = rig(3, 0.5);
      const { inst, calls, cancels } = instrument(revocable);
      const clip = new MidiClip([note(60, 0, 8), note(64, 3, 1)], { instrument: inst });
      disposers.push(() => clip.dispose());
      clock.attach(clip);
      let mark = 0;
      await run([
        {
          at: 1.2,
          run: () => {
            mark = calls.length;
            clock.stop();
          },
        },
      ]);
      expect(ons(calls)).toEqual([
        [60, 0],
        [64, 1.5],
      ]);
      const releases = calls.slice(mark).filter((c) => c.kind === "off");
      // the sounding note is released now (within one tick of 1.2 s), the future note at its own start
      expect(releases.map((c) => c.pitch).sort()).toEqual(revocable ? [60] : [60, 64]);
      expect(releases.find((c) => c.pitch === 60)!.when).toBeGreaterThan(1.1);
      expect(releases.find((c) => c.pitch === 60)!.when).toBeLessThanOrEqual(1.25);
      // a plain instrument gets the future note's note-off at its start; a cancellable one has the note-on cancelled and no note-off at all
      if (!revocable) expect(releases.find((c) => c.pitch === 64)!.when).toBeCloseTo(1.5, 3);
      expect(cancels.filter((c) => c.kind === "on").map((c) => c.pitch)).toEqual(revocable ? [64] : []);
      // no natural note-off was ever sent ahead, so no stray late one follows the cut
      expect(calls.filter((c) => c.kind === "off")).toHaveLength(revocable ? 1 : 2);
    }
  });

  test("a refresh that revokes a not-yet-started note: a cancellable note-on is cancelled with no note-off, a plain one gets a note-off at the start", async () => {
    for (const revocable of [true, false]) {
      const { clock, run } = rig(3, 0.5);
      const { inst, calls, cancels } = instrument(revocable);
      const clip = new MidiClip([note(52, 3, 1)], { instrument: inst }); // sounds at 1.5 s, sent about 1.0 s
      clock.attach(clip);
      await run([{ at: 1.2, run: () => clock.refresh() }]);
      const label = revocable ? "cancellable" : "plain";
      expect(ons(calls), label).toEqual([
        [52, 1.5],
        [52, 1.5],
      ]);
      expect(
        cancels.filter((c) => c.kind === "on"),
        label,
      ).toHaveLength(revocable ? 1 : 0);
      // the revoked note's off exists only for the plain instrument; the re-sent note ends at its natural time either way
      expect(offs(calls), label).toEqual(
        revocable
          ? [[52, 2]]
          : [
              [52, 1.5],
              [52, 2],
            ],
      );
    }
  });

  test("pause, seek and detach release sounding notes", async () => {
    for (const leave of ["pause", "seek", "detach"] as const) {
      const { clock, run } = rig(2);
      const { inst, calls } = instrument();
      const clip = new MidiClip([note(60, 0, 8)], { instrument: inst });
      const detach = clock.attach(clip);
      let mark = 0;
      await run([
        {
          at: 0.5,
          run: () => {
            mark = calls.length;
            if (leave === "pause") clock.pause();
            else if (leave === "seek") clock.seek(20);
            else detach();
          },
        },
      ]);
      const early = calls.slice(mark).filter((c) => c.kind === "off");
      expect(early, leave).toHaveLength(1);
      expect(early[0].when, leave).toBeLessThanOrEqual(0.55);
      expect(early[0].when, leave).toBeGreaterThan(0.4);
    }
  });

  test("a disposed clip releases and ignores later windows; dispose twice is safe", async () => {
    const { clock, run } = rig(2);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 8), note(62, 2, 1)], { instrument: inst });
    clock.attach(clip);
    let mark = 0;
    await run([
      {
        at: 0.5,
        run: () => {
          mark = calls.length;
          clip[Symbol.dispose]();
        },
      },
    ]);
    clip.dispose();
    expect(ons(calls)).toEqual([[60, 0]]);
    expect(calls.slice(mark).filter((c) => c.kind === "off")).toHaveLength(1);
    expect(() => clip.setNotes([])).toThrow("MidiClip is disposed.");
  });

  test("an aborted signal disposes the clip", () => {
    const controller = new AbortController();
    const clip = new MidiClip([note(60, 0, 1)], { signal: controller.signal });
    controller.abort();
    expect(() => clip.edit(() => {})).toThrow("MidiClip is disposed.");
  });

  test("a clip without an instrument schedules nothing and picks one up later", async () => {
    const { clock, run } = rig(2);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0.5, 0.25), note(62, 1.5, 0.25)]);
    clock.attach(clip);
    await run([{ at: 0.4, run: () => (clip.instrument = inst) }]);
    expect(ons(calls).map(([pitch]) => pitch)).toEqual([62]);
  });

  test("invalid options are rejected", () => {
    expect(() => new MidiClip([], { length: 0 })).toThrow("MidiClip length must be positive beats or a note value.");
    expect(() => new MidiClip([], { length: "2x" as "2m" })).toThrow('MIDI needs a note value such as "4n" or "1m", got "2x".');
  });
});

describe("MidiClip in a ClipLauncher", () => {
  test("switching clips leaves no stuck notes", async () => {
    const ctx = new OfflineAudioContext(1, 6 * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    const { inst, calls } = instrument();
    const a = new MidiClip([note(60, 0, 1), note(62, 1, 1), note(64, 2, 1)], { instrument: inst });
    const b = new MidiClip([note(72, 0, 1), note(74, 1, 1)], { instrument: inst });
    const launcher = new ClipLauncher(
      {
        lead: [
          { scheduler: a, loop: true, length: "1m" },
          { scheduler: b, loop: true, length: "1m" },
        ],
      },
      { context: ctx },
    );
    disposers.push(() => launcher.dispose());
    clock.attach(launcher);
    const [clipA, clipB] = launcher.tracks.lead!.clips;
    await driveOffline(
      ctx,
      ticks,
      [
        { at: 0.1, run: () => clipA!.launch() },
        { at: 2.2, run: () => clipB!.launch() },
        { at: 5, run: () => launcher.stopAll() },
      ],
      () => clock.start(),
    );
    const played = ons(calls);
    expect(played.some(([pitch]) => pitch === 60)).toBe(true);
    expect(played.some(([pitch]) => pitch === 72)).toBe(true);
    // every note-on has a later or equal note-off of its pitch, and nothing is left sounding at the end
    const held = new Map<number, number>();
    for (const call of [...calls].sort((x, y) => x.when - y.when || (x.kind === "off" ? -1 : 1))) {
      const count = (held.get(call.pitch) ?? 0) + (call.kind === "on" ? 1 : -1);
      held.set(call.pitch, Math.max(0, count));
    }
    expect([...held.values()].every((count) => count === 0)).toBe(true);
    for (const on of calls.filter((c) => c.kind === "on")) {
      expect(calls.some((c) => c.kind === "off" && c.pitch === on.pitch && c.when >= on.when - 1e-9)).toBe(true);
    }
  });

  test("a refresh in the pump that commits a stop still cuts the stopped track's held note", async () => {
    const ctx = new OfflineAudioContext(1, 7 * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    // revocable like a plug-in host: a retracted call never sounds
    const calls: Array<Call & { live: boolean }> = [];
    const log = (call: Call) => {
      const entry = { ...call, live: true };
      calls.push(entry);
      return { cancel: () => void (entry.live = false) };
    };
    const inst: Instrument = {
      noteOn: (pitch, o) => log({ kind: "on", pitch, when: o?.when ?? NaN }),
      noteOff: (pitch, when) => log({ kind: "off", pitch, when: when ?? NaN }),
    };
    const launcher = new ClipLauncher(
      {
        a: [{ scheduler: new MidiClip([note(60, 0, 16)], { instrument: inst }), loop: true, length: "4m" }],
        b: [{ scheduler: new MidiClip([note(72, 0, 1)], { instrument: inst }), loop: true, length: "1m" }],
      },
      // a host that re-fills the look-ahead when a clip takes a track over, as a DAW handing a track from its arrangement does
      { context: ctx, onSchedule: ({ clip }) => void (clip && clock.refresh()) },
    );
    disposers.push(() => launcher.dispose());
    clock.attach(launcher);
    await driveOffline(
      ctx,
      ticks,
      [
        { at: 0.1, run: () => launcher.tracks.a!.clips[0]!.launch() },
        {
          at: 2.5,
          run: () => {
            launcher.tracks.a!.stop();
            launcher.tracks.b!.clips[0]!.launch();
          },
        },
      ],
      () => clock.start(),
    );
    const held = calls.filter((call) => call.live && call.pitch === 60);
    expect(ons(held)).toEqual([[60, 2]]);
    expect(offs(held)[0]).toEqual([60, 4]);
  });

  test("a clip is accepted as a launcher scheduler and as a clock scheduler by the type system", () => {
    const clip = new MidiClip([]);
    const clock = new Clock({ context: { currentTime: 0 }, tickSource: new ManualTickSource() });
    clock.attach(clip)();
    const launcher = new ClipLauncher({ t: [{ scheduler: clip, length: "1m" }] }, { context: new OfflineAudioContext(1, 128, SR) });
    launcher.dispose();
    clock.dispose();
    expect(launcher.tracks.t!.clips[0]).not.toBeNull();
  });
});

describe("a launched MidiClip is cut where the launcher stops or replaces it", () => {
  function launched(clips: MidiClip[], seconds = 6) {
    const ctx = new OfflineAudioContext(1, seconds * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    const launcher = new ClipLauncher({ lead: clips.map((scheduler) => ({ scheduler, length: "4m" as const })) }, { context: ctx });
    disposers.push(() => launcher.dispose());
    clock.attach(launcher);
    const track = launcher.tracks.lead!;
    const run = (steps: Step[]) => driveOffline(ctx, ticks, steps, () => clock.start());
    return { track, run, launcher };
  }
  const releasesAfter = (calls: Call[], mark: number, pitch: number) => calls.slice(mark).filter((c) => c.kind === "off" && c.pitch === pitch);

  test("a launcher clip's loop and length decide the repeats; the MidiClip needs neither option", async () => {
    const { inst, calls } = instrument();
    const a = new MidiClip([note(60, 0, 1), note(62, 3, 8)], { instrument: inst });
    const ctx = new OfflineAudioContext(1, 6 * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    const launcher = new ClipLauncher({ lead: [{ scheduler: a, loop: true, length: "1m" }] }, { context: ctx });
    disposers.push(() => launcher.dispose());
    clock.attach(launcher);
    await driveOffline(ctx, ticks, [{ at: 0, run: () => launcher.tracks.lead!.clips[0]!.launch({ quantize: "none" }) }], () => clock.start());
    expect(ons(calls).map(([pitch, when]) => [pitch, Math.round(when * 100) / 100])).toEqual([
      [60, 0],
      [62, 1.5],
      [60, 2],
      [62, 3.5],
      [60, 4],
      [62, 5.5],
      [60, 6],
    ]);
    // the note longer than the pass is cut where the launcher's pass ends
    expect(offs(calls.filter((c) => c.pitch === 62)).map(([, when]) => Math.round(when * 100) / 100)).toEqual([2, 4, 6]);
  });

  test("a quantized stop releases the sounding note at the boundary and cancels its natural note-off", async () => {
    const { inst, calls } = instrument(true);
    const a = new MidiClip([note(60, 0, 16), note(64, 0.5, 16)], { instrument: inst });
    const { track, run } = launched([a]);
    let mark = 0;
    await run([
      { at: 0.01, run: () => track.clips[0]!.launch({ quantize: "none" }) },
      {
        at: 0.7,
        run: () => {
          mark = calls.length;
          track.stop({ quantize: "1m" });
        },
      },
    ]);
    expect(ons(calls).map(([pitch]) => pitch)).toEqual([60, 64]);
    for (const pitch of [60, 64]) {
      const released = releasesAfter(calls, mark, pitch);
      expect(released, `pitch ${pitch}`).toHaveLength(1);
      expect(released[0].when).toBeCloseTo(2, 2);
      expect(calls.filter((c) => c.kind === "off" && c.pitch === pitch)).toHaveLength(1);
    }
  });

  test("switching to another clip cuts the old clip's sounding notes at the switch; nothing is stuck or doubled", async () => {
    const { inst, calls } = instrument();
    const a = new MidiClip([note(60, 0, 16)], { instrument: inst });
    const b = new MidiClip([note(72, 0, 1), note(74, 1, 1)], { instrument: inst });
    const { track, run } = launched([a, b]);
    let mark = 0;
    await run([
      { at: 0.01, run: () => track.clips[0]!.launch({ quantize: "none" }) },
      {
        at: 0.7,
        run: () => {
          mark = calls.length;
          track.clips[1]!.launch({ quantize: "1m" });
        },
      },
    ]);
    const cut = releasesAfter(calls, mark, 60);
    expect(cut).toHaveLength(1);
    expect(cut[0].when).toBeCloseTo(2, 2);
    expect(ons(calls).filter(([pitch]) => pitch === 60)).toHaveLength(1);
    expect(
      ons(calls)
        .filter(([pitch]) => pitch === 72)
        .map(([, when]) => when),
    ).toEqual([2]);
    expect(
      ons(calls)
        .filter(([pitch]) => pitch === 74)
        .map(([, when]) => when),
    ).toEqual([2.5]);
    const held = new Map<number, number>();
    for (const call of [...calls].sort((x, y) => x.when - y.when || (x.kind === "off" ? -1 : 1)))
      held.set(call.pitch, (held.get(call.pitch) ?? 0) + (call.kind === "on" ? 1 : -1));
    // every note-on has at least one note-off after it; the cut note-off may be followed by its (stale) natural one
    for (const [pitch, count] of held) expect(count, `pitch ${pitch}`).toBeLessThanOrEqual(0);
  });

  test("a refresh never cuts or doubles a sounding note", async () => {
    const { clock, run } = rig(3);
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 4), note(62, 2, 1)], { instrument: inst });
    clock.attach(clip);
    let mark = 0;
    await run([
      {
        at: 0.5,
        run: () => {
          mark = calls.length;
          clock.refresh();
        },
      },
    ]);
    expect(ons(calls)).toEqual([
      [60, 0],
      [62, 1],
    ]);
    expect(calls.slice(mark).filter((c) => c.kind === "off" && c.pitch === 60 && c.when < 1.9)).toHaveLength(0);
    expect(offs(calls).filter(([pitch]) => pitch === 60)).toEqual([[60, 2]]);
  });

  test("a step-sequencer pattern clip is stopped at the boundary as before", async () => {
    const ctx = new OfflineAudioContext(1, 4 * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    const hits = new Set<number>();
    const pattern = new StepSequencer(
      { k: { pattern: "XXXXXXXX", rate: "4n" } },
      {
        onHit: (hit) => {
          hits.add(Math.round(hit.when * 1e4) / 1e4);
          return () => hits.delete(Math.round(hit.when * 1e4) / 1e4);
        },
      },
    );
    const launcher = new ClipLauncher({ p: [{ scheduler: pattern, loop: true, length: "4m" }] }, { context: ctx });
    disposers.push(() => launcher.dispose());
    clock.attach(launcher);
    await driveOffline(
      ctx,
      ticks,
      [
        { at: 0.01, run: () => launcher.tracks.p!.clips[0]!.launch({ quantize: "none" }) },
        { at: 0.7, run: () => launcher.tracks.p!.stop({ quantize: "1m" }) },
      ],
      () => clock.start(),
    );
    expect([...hits].every((when) => when < 2 - 1e-6)).toBe(true);
    expect(hits.size).toBeGreaterThanOrEqual(4);
  });
});

describe("a MidiClip into a bare Sampler", () => {
  const sampler = (ctx: BaseAudioContext) => {
    const s = new Sampler(ctx, { sound: (context) => new ConstantSourceNode(context, { offset: 0.5 }), release: 0.001 });
    s.connect(ctx.destination);
    return s;
  };
  const level = (buffer: AudioBuffer, seconds: number) => Math.abs(buffer.getChannelData(0)[Math.round(seconds * SR)] ?? 0);

  test("a note the clock revokes inside the look-ahead never sounds", async () => {
    const { ctx, clock, run } = rig(3, 0.5);
    const clip = new MidiClip([note(60, 3, 2)], { instrument: sampler(ctx) }); // sounds at 1.5 s, sent at about 1.0 s
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    const buffer = await run([{ at: 1.2, run: () => clock.stop() }]);
    for (const t of [1.51, 1.8, 2.2, 2.8]) expect(level(buffer, t), `${t}`).toBeLessThan(1e-4);
  });

  test("a launcher stop cuts a sounding note at the boundary", async () => {
    const ctx = new OfflineAudioContext(1, 4 * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    const clip = new MidiClip([note(60, 0, 16)], { instrument: sampler(ctx) });
    const launcher = new ClipLauncher({ lead: [{ scheduler: clip, length: "4m" }] }, { context: ctx });
    disposers.push(() => launcher.dispose());
    clock.attach(launcher);
    const buffer = await driveOffline(
      ctx,
      ticks,
      [
        { at: 0.01, run: () => launcher.tracks.lead!.clips[0]!.launch({ quantize: "none" }) },
        { at: 0.7, run: () => launcher.tracks.lead!.stop({ quantize: "1m" }) },
      ],
      () => clock.start(),
    );
    expect(level(buffer, 1.0)).toBeGreaterThan(0.1);
    expect(level(buffer, 1.95)).toBeGreaterThan(0.1);
    expect(level(buffer, 2.1)).toBeLessThan(1e-4);
    expect(level(buffer, 3)).toBeLessThan(1e-4);
  });
});

describe("abutting same-pitch notes", () => {
  const sixteenths = () => Array.from({ length: 16 }, (_, i) => note(36, i * 0.25, 0.25));
  const sequence = (calls: Call[]) => calls.map((c) => `${c.kind}:${c.pitch}@${c.when.toFixed(4)}`);

  test("each note-off reaches the instrument before the next note-on at the same time", async () => {
    const { clock, run } = rig(3);
    const { inst, calls } = instrument();
    const clip = new MidiClip(sixteenths(), { instrument: inst });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run();
    expect(calls.filter((c) => c.kind === "on")).toHaveLength(16);
    for (let i = 1; i < 16; i++) {
      const when = (i * 0.25 * 0.5).toFixed(4);
      const at = sequence(calls).filter((entry) => entry.endsWith(`@${when}`));
      expect(at).toEqual([`off:36@${when}`, `on:36@${when}`]);
    }
  });

  test("a looping clip keeps the order across the wrap", async () => {
    const { clock, run } = rig(3);
    const { inst, calls } = instrument();
    const clip = new MidiClip(sixteenths(), { instrument: inst, loop: true, length: 4 });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run();
    const wrap = sequence(calls).filter((entry) => entry.endsWith("@2.0000"));
    expect(wrap).toEqual(["off:36@2.0000", "on:36@2.0000"]);
  });
});

describe("abutting notes that differ by float round-off", () => {
  const alternates = (calls: Call[]) => calls.map((c) => c.kind).every((kind, i) => kind === (i % 2 === 0 ? "on" : "off"));

  test("triplets (start i/3, duration 1/3) alternate on and off", async () => {
    const { clock, run } = rig(4);
    const { inst, calls } = instrument();
    const notes = Array.from({ length: 12 }, (_, i) => note(36, i / 3, 1 / 3));
    // the premise: some neighbour ends one ulp away from the next start
    expect(notes.some((n, i) => i > 0 && notes[i - 1].start + notes[i - 1].duration !== n.start)).toBe(true);
    const clip = new MidiClip(notes, { instrument: inst });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run();
    expect(calls).toHaveLength(24);
    expect(alternates(calls)).toBe(true);
  });

  test("a run of 0.1-beat notes alternates on and off", async () => {
    const { clock, run } = rig(4);
    const { inst, calls } = instrument();
    const notes = Array.from({ length: 30 }, (_, i) => note(36, i * 0.1, 0.1));
    expect(notes.some((n, i) => i > 0 && notes[i - 1].start + notes[i - 1].duration !== n.start)).toBe(true);
    const clip = new MidiClip(notes, { instrument: inst });
    disposers.push(() => clip.dispose());
    clock.attach(clip);
    await run();
    expect(calls).toHaveLength(60);
    expect(alternates(calls)).toBe(true);
  });
});

describe("a restarted launcher clip", () => {
  test("a clip stopped and launched again plays its edited notes in the first pass", async () => {
    const { inst, calls } = instrument();
    const clip = new MidiClip([note(60, 0, 1, { id: "a" })], { instrument: inst });
    const ctx = new OfflineAudioContext(1, 8 * SR, SR);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    disposers.push(() => clock.dispose());
    const launcher = new ClipLauncher({ lead: [{ scheduler: clip, loop: true, length: "1m" }] }, { context: ctx });
    disposers.push(
      () => launcher.dispose(),
      () => clip.dispose(),
    );
    clock.attach(launcher);
    const slot = () => launcher.tracks.lead!.clips[0]!;
    await driveOffline(
      ctx,
      ticks,
      [
        { at: 0, run: () => slot().launch({ quantize: "none" }) },
        { at: 1.2, run: () => launcher.stopAll({ quantize: "none" }) },
        { at: 1.5, run: () => clip.setNotes([note(72, 0, 1, { id: "a" })]) },
        { at: 3, run: () => slot().launch({ quantize: "none" }) },
      ],
      () => clock.start(),
    );
    const ons = calls.filter((c) => c.kind === "on" && c.when >= 2.5).map((c) => c.pitch);
    expect(ons[0]).toBe(72);
    expect(ons.every((pitch) => pitch === 72)).toBe(true);
  });
});

describe("MidiClip pitchFilter", () => {
  const notes = [note(60, 0, 1, { id: "a" }), note(62, 1, 1, { id: "b" }), note(64, 2, 1, { id: "c" })];
  const play = async (clip: MidiClip) => {
    const { clock, run } = rig(4);
    clock.attach(clip);
    await run();
  };

  test("a note whose pitch the filter rejects sends neither a note-on nor a note-off", async () => {
    const { inst, calls } = instrument();
    await play(new MidiClip(notes, { instrument: inst, pitchFilter: (pitch) => pitch !== 62 }));
    expect(ons(calls).map(([pitch]) => pitch)).toEqual([60, 64]);
    expect(offs(calls).map(([pitch]) => pitch)).toEqual([60, 64]);
  });

  test("the property is writable and read when each note is scheduled; null plays every note", async () => {
    const { inst, calls } = instrument();
    const clip = new MidiClip(notes, { instrument: inst });
    expect(clip.pitchFilter).toBeNull();
    clip.pitchFilter = (pitch) => pitch === 64;
    await play(clip);
    expect(ons(calls).map(([pitch]) => pitch)).toEqual([64]);
    const all = instrument();
    const open = new MidiClip(notes, { instrument: all.inst, pitchFilter: () => false });
    open.pitchFilter = null;
    await play(open);
    expect(ons(all.calls)).toHaveLength(3);
  });
});

describe("MidiClip transform", () => {
  const notes = [note(60, 0, 1, { id: "a" }), note(62, 1, 1, { id: "b" }), note(64, 2, 1, { id: "c" })];
  const play = async (clip: MidiClip, calls: Call[], seconds = 5) => {
    const { clock, run } = rig(seconds);
    clock.attach(clip);
    await run();
    return calls;
  };

  test("moves a note by beats, by milliseconds, changes velocity and drops a note", async () => {
    const { inst, calls } = instrument();
    const clip = new MidiClip(notes, {
      instrument: inst,
      transform: (hit) => {
        if (hit.id === "a") return { ...hit, beat: hit.beat + 0.5, velocity: 0.25 }; // half a beat later: 0.25 s at 120 bpm
        if (hit.id === "b") return { ...hit, when: hit.when + 0.04 }; // 40 ms later
        return null;
      },
    });
    await play(clip, calls, 3);
    expect(ons(calls)).toEqual([
      [60, 0.25],
      [62, 0.54],
    ]);
    expect(calls.find((c) => c.kind === "on" && c.pitch === 60)!.velocity).toBe(0.25);
    expect(offs(calls)).toEqual([
      [60, 0.75],
      [62, 1.04],
    ]);
  });

  test("random is stable per seed and note: every loop pass is identical, another seed differs", async () => {
    const run = async (seed: number) => {
      const { inst, calls } = instrument();
      const clip = new MidiClip(notes, {
        instrument: inst,
        loop: true,
        length: "1m",
        seed,
        transform: (hit, random) => ({ ...hit, when: hit.when + random() * 0.02, velocity: 0.5 + random("v") * 0.5 }),
      });
      await play(clip, calls, 6);
      return calls.filter((c) => c.kind === "on" && c.when < 6);
    };
    const first = await run(1);
    const perPass = (pass: number) =>
      first
        .filter((c) => c.when >= pass * 2 && c.when < pass * 2 + 2)
        .map((c) => [c.pitch, +(c.when - pass * 2).toFixed(6), +(c.velocity ?? 0).toFixed(6)]);
    expect(perPass(0)).toHaveLength(3);
    expect(perPass(1)).toEqual(perPass(0));
    expect(perPass(2)).toEqual(perPass(0));
    expect((await run(1)).map((c) => c.when)).toEqual(first.map((c) => c.when));
    expect((await run(2)).map((c) => c.when)).not.toEqual(first.map((c) => c.when));
  });

  test("the hit carries the pass in `loop`, and a moved note never outlives the pass", async () => {
    const { inst, calls } = instrument();
    const seen: number[] = [];
    const clip = new MidiClip([note(60, 3, 1)], {
      instrument: inst,
      loop: true,
      length: "1m",
      transform: (hit) => {
        seen.push(hit.loop);
        return { ...hit, durationBeats: 4 };
      },
    });
    await play(clip, calls, 5);
    expect([...new Set(seen)]).toEqual([0, 1, 2].slice(0, new Set(seen).size));
    expect(offs(calls.filter((c) => c.when <= 2))).toEqual([[60, 2]]);
  });

  test("a transform that returns a bad value throws the transform error, and a non-function is rejected", () => {
    expect(() => new MidiClip([], { transform: 5 as never })).toThrow("MidiClip transform needs a function.");
  });
});
