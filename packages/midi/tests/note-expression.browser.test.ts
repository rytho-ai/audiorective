import { afterEach, describe, expect, test } from "vitest";
import { Clock, ManualTickSource } from "@audiorective/clock";
import { MidiClip, sliceExpression, compileMidiPlaybackEvents, mpeEvents, validateNote, type MpeEvent, type Instrument } from "../src";
import { expressionValue } from "../src/midi-data";
import { mpeNoteVoice, createMpeState } from "../src/mpe";
import { edoNote, justNote } from "./tuning-recipe";
import { driveOffline } from "./offline";

/** Notes beyond the twelve-tone grid: validation, edits, tuning helpers, and the MPE messages an instrument without expression support receives. */
const SR = 8000;
const base = { pitch: 60, velocity: 0.8, start: 0, duration: 2 };
const glide = [
  { time: 0, value: 0 },
  { time: 1, value: 100 },
];

describe("note validation", () => {
  const rejected: Array<[string, object, string]> = [
    ["a detune that is not a number", { detune: "50" }, "detune must be finite cents from -1200 to 1200"],
    ["a detune that is not finite", { detune: Number.NaN }, "detune must be finite cents"],
    ["a detune above 1200", { detune: 1201 }, "detune must be finite cents"],
    ["a detune below -1200", { detune: -1201 }, "detune must be finite cents"],
    ["an expression that is not an object", { expression: [] }, "expression must be an object"],
    ["an unknown curve", { expression: { vibrato: [] } }, 'unknown curve "vibrato"'],
    ["a curve that is not a list", { expression: { pitch: 3 } }, "expression.pitch must be a list"],
    ["a point that is not an object", { expression: { pitch: [3] } }, "points must be { time, value } objects"],
    ["a point with another field", { expression: { pitch: [{ time: 0, value: 0, shape: "hold" }] } }, "hold only time and value"],
    ["a point before the note", { expression: { pitch: [{ time: -1, value: 0 }] } }, "time must be finite and from 0 to the note's duration"],
    ["a point past the note", { expression: { pitch: [{ time: 2.5, value: 0 }] } }, "time must be finite and from 0 to the note's duration"],
    ["a point at a non-finite time", { expression: { gain: [{ time: Number.POSITIVE_INFINITY, value: 1 }] } }, "time must be finite"],
    ["a pitch above 4800 cents", { expression: { pitch: [{ time: 0, value: 4801 }] } }, "-4800 to 4800"],
    ["a pitch that is not finite", { expression: { pitch: [{ time: 0, value: Number.NaN }] } }, "-4800 to 4800"],
    ["a negative gain", { expression: { gain: [{ time: 0, value: -0.1 }] } }, "gain of 0 or more"],
    [
      "points out of order",
      {
        expression: {
          pitch: [
            { time: 1, value: 0 },
            { time: 0.5, value: 0 },
          ],
        },
      },
      "sorted and unique",
    ],
    [
      "two points at one time",
      {
        expression: {
          gain: [
            { time: 1, value: 0 },
            { time: 1, value: 1 },
          ],
        },
      },
      "sorted and unique",
    ],
  ];
  test.each(rejected)("rejects %s", (_name, extra, message) => {
    expect(() => new MidiClip([{ ...base, ...extra }])).toThrow(message);
  });

  test("keeps detune and curves frozen, JSON-safe, and drops the defaults", () => {
    const clip = new MidiClip([
      { ...base, id: "a", detune: 50, expression: { pitch: glide, gain: [{ time: 0, value: 0.5 }] } },
      { ...base, id: "b", detune: 0, expression: { pitch: [] } },
    ]);
    const [a, b] = clip.notes.value;
    expect(a).toMatchObject({ detune: 50, expression: { pitch: glide, gain: [{ time: 0, value: 0.5 }] } });
    expect(Object.isFrozen(a!.expression!.pitch)).toBe(true);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect("detune" in b!).toBe(false);
    expect("expression" in b!).toBe(false);
  });
});

describe("edits keep or trim expression", () => {
  test("edit keeps detune and curves of notes it does not touch, copies them and takes new ones", () => {
    const clip = new MidiClip([{ ...base, id: "a", detune: 25, expression: { pitch: glide } }]);
    clip.edit((draft) => {
      draft[0]!.velocity = 0.5;
      draft.push({ ...base, pitch: 64, start: 4, detune: -30, expression: { gain: [{ time: 1, value: 2 }] } });
    });
    const [a, b] = clip.notes.value;
    expect(a).toMatchObject({ id: "a", velocity: 0.5, detune: 25, expression: { pitch: glide } });
    expect(b).toMatchObject({ pitch: 64, detune: -30, expression: { gain: [{ time: 1, value: 2 }] } });
    const copy = new MidiClip(clip.notes.value);
    expect(copy.notes.value).toEqual(clip.notes.value);
  });

  test("a note shortened under its curve is refused until the curve fits", () => {
    const clip = new MidiClip([{ ...base, id: "a", expression: { pitch: glide } }]);
    expect(() =>
      clip.edit((draft) => {
        draft[0]!.duration = 0.5;
      }),
    ).toThrow("time must be finite and from 0 to the note's duration");
    clip.edit((draft) => {
      draft[0]!.duration = 0.5;
      draft[0]!.expression = sliceExpression(draft[0]!.expression, 0, 0.5);
    });
    // Points past the new end are dropped; the note is over before they would matter.
    expect(clip.notes.value[0]!.expression).toEqual({ pitch: [{ time: 0, value: 0 }] });
  });

  test("cutting a note at a later start drops the points before it and inserts the curve value there", () => {
    const sliced = sliceExpression(
      {
        pitch: [
          { time: 0, value: 0 },
          { time: 1, value: 100 },
          { time: 2, value: 0 },
        ],
      },
      0.5,
      1,
    );
    expect(sliced).toEqual({
      pitch: [
        { time: 0, value: 50 },
        { time: 0.5, value: 100 },
      ],
    });
    // Extending a note earlier shifts its curve later and holds the first value over the new lead-in.
    expect(sliceExpression({ pitch: glide }, -0.5, 2)).toEqual({
      pitch: [
        { time: 0, value: 0 },
        { time: 0.5, value: 0 },
        { time: 1.5, value: 100 },
      ],
    });
    // A point on the cut is not doubled; a single point survives.
    expect(sliceExpression({ gain: [{ time: 0.5, value: 2 }] }, 0.5, 1)).toEqual({ gain: [{ time: 0, value: 2 }] });
    expect(sliceExpression(undefined, 0, 1)).toBeUndefined();
    expect(expressionValue(glide, 0.25, 0)).toBe(25);
    expect(expressionValue(undefined, 1, 7)).toBe(7);
  });

  test("the playback projection marks an expressive note-on and leaves plain notes alone", () => {
    const events = compileMidiPlaybackEvents(
      { events: [] },
      {
        duration: 4,
        notes: new MidiClip([
          { ...base, id: "a", detune: 40, expression: { pitch: glide } },
          { ...base, id: "b", pitch: 62, start: 2, duration: 1 },
        ]).notes.value,
      },
    );
    const on = events.filter((event) => (event.data[0] & 0xf0) === 0x90);
    expect(on[0]!.expressive).toEqual({ detune: 40, expression: { pitch: glide } });
    expect("expressive" in on[1]!).toBe(false);
  });
});

// The recipe in docs/midi.md ("Tune notes outside twelve-tone equal temperament"); `tuning-recipe.ts` is its copy.
describe("tuning recipe", () => {
  const total = (note: { pitch: number; detune: number }) => note.pitch * 100 + note.detune;
  const major = [1, 9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 15 / 8];

  test("19-EDO step 7 is within 0.01 cent", () => {
    const note = edoNote(19, 7);
    expect(Math.abs(total(note) - (6000 + (7 * 1200) / 19))).toBeLessThanOrEqual(0.01);
    expect(note.pitch).toBe(64);
    expect(Math.abs(note.detune)).toBeLessThanOrEqual(50);
  });

  test("every step of 19-EDO, 24-EDO and 31-EDO across the octaves is within 0.01 cent, and the base step is exact", () => {
    for (const steps of [19, 31, 24]) {
      const base = { step: 3, pitch: 62 };
      expect(edoNote(steps, 3, base)).toEqual({ pitch: 62, detune: 0 });
      for (let step = -steps; step <= 2 * steps; step++) {
        expect(Math.abs(total(edoNote(steps, step, base)) - (6200 + ((step - 3) * 1200) / steps))).toBeLessThanOrEqual(0.01);
      }
    }
  });

  test("just ratios give the cents of each ratio", () => {
    expect(justNote(major, 0)).toEqual({ pitch: 60, detune: 0 });
    expect(Math.abs(total(justNote(major, 2)) - (6000 + 1200 * Math.log2(5 / 4)))).toBeLessThanOrEqual(0.01);
    expect(justNote(major, 2).pitch).toBe(64);
    expect(justNote(major, 4)).toMatchObject({ pitch: 67 });
    expect(Math.abs(total(justNote(major, 7)) - 7200)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(total(justNote(major, -1)) - (6000 + 1200 * Math.log2(15 / 8) - 1200))).toBeLessThanOrEqual(0.01);
    expect(justNote([1, 3 / 2], 2, 48)).toEqual({ pitch: 60, detune: 0 });
  });

  test("a step off the MIDI range throws", () => {
    expect(() => edoNote(19, 1000)).toThrow("outside the MIDI range");
  });
});

type Call = { kind: "on" | "off" | "msg"; value: number[]; when: number; options?: object };
function recorder(extra: Partial<Instrument> = {}) {
  const calls: Call[] = [];
  const instrument: Instrument = {
    noteOn(pitch, options) {
      calls.push({ kind: "on", value: [pitch], when: options?.when ?? NaN, options });
    },
    noteOff(pitch, when) {
      calls.push({ kind: "off", value: [pitch], when: when ?? NaN });
    },
    scheduleMidi(data, when) {
      calls.push({ kind: "msg", value: [...data], when });
      return { cancel() {} };
    },
    ...extra,
  };
  return { instrument, calls };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});
/** 120 bpm: a beat is 0.5 s. */
async function play(clip: MidiClip, seconds = 3) {
  const ctx = new OfflineAudioContext(1, Math.round(seconds * SR), SR);
  const ticks = new ManualTickSource();
  const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
  disposers.push(() => clock.dispose());
  clock.attach(clip);
  await driveOffline(ctx, ticks, [], () => clock.start());
}
const bend = (cents: number) => {
  const value = Math.round(8192 + (cents / 4800) * 8192);
  return [value & 0x7f, value >> 7];
};

describe("MPE messages for an instrument that takes MIDI", () => {
  test("overlapping detuned notes go to different channels with their bends and the bend range set first", async () => {
    const { instrument, calls } = recorder();
    const clip = new MidiClip(
      [
        { pitch: 60, velocity: 1, start: 0, duration: 2, detune: 50 },
        { pitch: 64, velocity: 1, start: 0.5, duration: 2, detune: -25 },
      ],
      { instrument },
    );
    await play(clip);
    const messages = calls.filter((call) => call.kind === "msg").map((call) => ({ data: call.value, when: call.when }));
    // Channel 2 (index 1) and channel 3 (index 2): range RPN 0 = 48 semitones, then bend, then note-on.
    const setup = (channel: number) => [
      [0xb0 | channel, 101, 0],
      [0xb0 | channel, 100, 0],
      [0xb0 | channel, 6, 48],
      [0xb0 | channel, 38, 0],
      [0xb0 | channel, 101, 127],
      [0xb0 | channel, 100, 127],
    ];
    const first = messages.filter((message) => (message.data[0]! & 15) === 1).map((message) => message.data);
    const second = messages.filter((message) => (message.data[0]! & 15) === 2).map((message) => message.data);
    expect(first).toEqual([...setup(1), [0xe1, ...bend(50)], [0x91, 60, 127], [0x81, 60, 0]]);
    expect(second).toEqual([...setup(2), [0xe2, ...bend(-25)], [0x92, 64, 127], [0x82, 64, 0]]);
    // Nothing went to channel 1 or through noteOn/noteOff.
    expect(messages.some((message) => (message.data[0]! & 15) === 0)).toBe(false);
    expect(calls.some((call) => call.kind === "on" || call.kind === "off")).toBe(false);
    // The setup precedes the bend and note-on of its channel in time order.
    const times = messages.filter((message) => (message.data[0]! & 15) === 1).map((message) => message.when);
    expect([...times]).toEqual([...times].sort((a, b) => a - b));
    expect(messages.find((message) => message.data[0] === 0x91)!.when).toBeCloseTo(0, 6);
    expect(messages.find((message) => message.data[0] === 0x92)!.when).toBeCloseTo(0.25, 6);
    expect(messages.find((message) => message.data[0] === 0x81)!.when).toBeCloseTo(1, 6);
  });

  test("a pitch curve is sent as a bend every 10 ms along the ramp, ending on the last point", async () => {
    const { instrument, calls } = recorder();
    // 2 beats = 1 s: 0 -> +100 cents over beat 0..1 (0.5 s).
    const clip = new MidiClip([{ pitch: 60, velocity: 1, start: 0, duration: 2, expression: { pitch: glide } }], { instrument });
    await play(clip);
    const bends = calls.filter((call) => call.kind === "msg" && call.value[0] === 0xe1);
    expect(bends[0]!.value.slice(1)).toEqual(bend(0));
    expect(bends.length).toBeGreaterThan(40);
    expect(bends[bends.length - 1]!.value.slice(1)).toEqual(bend(100));
    expect(bends[bends.length - 1]!.when).toBeCloseTo(0.5, 6);
    const gaps = bends.slice(1, -1).map((call, i) => call.when - bends[i]!.when);
    for (const gap of gaps) expect(gap).toBeCloseTo(0.01, 6);
    const values = bends.map((call) => call.value[1]! + 128 * call.value[2]!);
    expect([...values]).toEqual([...values].sort((a, b) => a - b));
  });

  test("notes without detune or expression stay on channel 1 and send exactly what they sent before", async () => {
    const plain = recorder();
    const clip = new MidiClip(
      [
        { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
        { pitch: 62, velocity: 0.5, start: 1, duration: 1, channel: 3 },
      ],
      { instrument: plain.instrument },
    );
    await play(clip);
    expect(plain.calls.map((call) => `${call.kind}:${call.value.join(",")}@${+call.when.toFixed(4)}`)).toEqual([
      "on:60@0",
      "off:60@0.5",
      "on:62@0.5",
      "off:62@1",
    ]);
    expect(plain.calls[0]!.options).toEqual({ velocity: 0.8, when: 0, channel: 0 });
    expect(plain.calls[2]!.options).toEqual({ velocity: 0.5, when: 0.5, channel: 3 });
  });

  test("an instrument that applies expression itself gets detune and curves in seconds through noteOn", async () => {
    const { instrument, calls } = recorder({ appliesExpression: true });
    const clip = new MidiClip(
      [{ pitch: 60, velocity: 1, start: 0, duration: 2, detune: 30, expression: { pitch: glide, gain: [{ time: 2, value: 0 }] } }],
      { instrument },
    );
    await play(clip);
    expect(calls.filter((call) => call.kind === "msg")).toHaveLength(0);
    expect(calls[0]!.options).toMatchObject({
      detune: 30,
      expression: {
        pitch: [
          { time: 0, value: 0 },
          { time: 0.5, value: 100 },
        ],
        gain: [{ time: 1, value: 0 }],
      },
    });
  });

  test("when every channel sounds the oldest is taken over, and a free channel is reused after its note", () => {
    const state = createMpeState();
    const note = (start: number, end: number) => ({ pitch: 60, velocity: 100, start, end, detune: 10 });
    const channels = Array.from({ length: 15 }, (_, i) => mpeNoteVoice(state, note(i * 0.01, 10)).channel);
    expect(channels).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(mpeNoteVoice(state, note(1, 10)).channel).toBe(1);
    // A channel that has played is reused only when no unused one is left, and its bend range is not set again.
    const fresh = createMpeState();
    const used = Array.from({ length: 15 }, (_, i) => mpeNoteVoice(fresh, note(i * 2, i * 2 + 1)));
    expect(used.map((voice) => voice.channel)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(used.every((voice) => voice.messages.some((message) => message.kind === "setup"))).toBe(true);
    const again = mpeNoteVoice(fresh, note(100, 101));
    expect(again.channel).toBe(1);
    expect(again.messages.some((message) => message.kind === "setup")).toBe(false);
  });
});

describe("mpeEvents", () => {
  const timing = { beatToSeconds: (beat: number) => beat * 0.5, secondsToBeat: (seconds: number) => seconds / 0.5 };
  const on = (beat: number, pitch: number, noteId: string, expressive?: MpeEvent["expressive"]): MpeEvent => ({
    beat,
    data: Uint8Array.of(0x90, pitch, 100),
    noteId,
    ...(expressive ? { expressive } : {}),
  });
  const off = (beat: number, pitch: number, noteId: string): MpeEvent => ({ beat, data: Uint8Array.of(0x80, pitch, 0), noteId });

  test("a track without expressive notes comes back as the same array", () => {
    const events = [on(0, 60, "a"), off(1, 60, "a")];
    expect(mpeEvents(events, timing)).toBe(events);
  });

  test("overlapping expressive notes take their own channels, the note-offs follow, and the setup is tagged", () => {
    const out = mpeEvents(
      [
        on(0, 60, "a", { detune: 50 }),
        on(0, 67, "p"),
        on(1, 64, "b", {
          detune: 0,
          expression: {
            pitch: [
              { time: 0, value: 0 },
              { time: 1, value: 100 },
            ],
          },
        }),
        off(1, 67, "p"),
        off(2, 60, "a"),
        off(3, 64, "b"),
      ],
      timing,
    );
    const channel = (pitch: number, status: number) => out.find((event) => event.data[0] >> 4 === status && event.data[1] === pitch)!.data[0] & 15;
    expect([channel(60, 9), channel(60, 8), channel(64, 9), channel(64, 8), channel(67, 9), channel(67, 8)]).toEqual([1, 1, 2, 2, 0, 0]);
    expect(out.filter((event) => event.mpeSetup).map((event) => event.data[0] & 15)).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2]);
    expect(out.findIndex((event) => event.mpeSetup && (event.data[0] & 15) === 2)).toBeLessThan(out.findIndex((event) => event.data[0] === 0x92));
    expect(out.map((event) => event.beat)).toEqual([...out.map((event) => event.beat)].sort((a, b) => a - b));
    // The curve runs 1 s from beat 1: a bend every 10 ms (beats of 0.5 s), so about 100 bends on channel 3.
    expect(out.filter((event) => event.data[0] === 0xe2).length).toBeGreaterThan(40);
  });
});

describe("validateNote", () => {
  test("returns the problem or undefined and never throws", () => {
    expect(validateNote(base)).toBeUndefined();
    expect(validateNote({ ...base, pitch: 128 })).toBe("pitch must be an integer 0-127");
    expect(validateNote({ ...base, detune: 2000 })).toBe("detune must be finite cents from -1200 to 1200");
    expect(() => validateNote({ ...base, expression: null as never })).not.toThrow();
  });
});
