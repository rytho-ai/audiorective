import { describe, expect, it } from "vitest";
import { Clock, ManualTickSource } from "@audiorective/clock";
import type { ModuleOf } from "@audiorective/core";
import { MidiClip, mpeEvents, sliceExpression, validateNote, type HitExpression } from "../src";
import { createMpeState, mpeNoteVoice } from "../src/mpe";
import { MidiToCv } from "../src/web";
import { driveOffline } from "./offline";

const RATE = 48000;
const at = (a: Float32Array, seconds: number) => a[Math.round(seconds * RATE)]!;

describe("MidiToCv note expression from a MidiClip", () => {
  /** Plays a held plain note and a note bent 0 to 1200 cents over 1 s (2 beats at 120 bpm) into two voices, and renders one jack. */
  async function play(jack: "pitch" | "bend") {
    const channels = jack === "pitch" ? 2 : 1;
    const ctx = new OfflineAudioContext(channels, RATE, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 2 });
    m.jacks[jack].node.connect(ctx.destination);
    const clip = new MidiClip(
      [
        { pitch: 60, velocity: 1, start: 0, duration: 2 },
        {
          pitch: 64,
          velocity: 1,
          start: 0,
          duration: 2,
          expression: {
            pitch: [
              { time: 0, value: 0 },
              { time: 2, value: 1200 },
            ],
          },
        },
      ],
      { instrument: m },
    );
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    clock.attach(clip);
    const out = await driveOffline(ctx, ticks, [], () => clock.start());
    clock.dispose();
    return Array.from({ length: channels }, (_, c) => out.getChannelData(c));
  }

  it("moves only the bent note's own pitch channel, and leaves the shared bend at 0", async () => {
    const pitch = await play("pitch");
    const [bend] = await play("bend");
    for (const t of [0.1, 0.5, 0.9]) {
      expect(at(pitch[0]!, t), `plain voice at ${t}`).toBe(0);
      expect(at(pitch[1]!, t), `bent voice at ${t}`).toBeCloseTo(4 / 12 + t, 4);
      expect(at(bend!, t), `bend at ${t}`).toBe(0);
    }
  });
});

type Jack = "pitch" | "gate" | "velocity" | "trig" | "timbre" | "bend" | "mod" | "ccA" | "ccB";
const MONO: readonly Jack[] = ["bend", "mod", "ccA", "ccB"];
type M = ModuleOf<typeof MidiToCv>;
type Options = { voices?: number; seconds?: number; scale?: object; during?: [number, (m: M) => void][] };

/** Runs `script` on a fresh MidiToCv, then `during` while it renders, and returns one jack: one channel per voice for a voices jack. */
async function read(jack: Jack, script: (m: M) => void, { voices = 1, seconds = 1, scale, during = [] }: Options = {}) {
  const channels = MONO.includes(jack) ? 1 : voices;
  const ctx = new OfflineAudioContext(channels, Math.round(seconds * RATE), RATE);
  await MidiToCv.load(ctx);
  const m = new MidiToCv(ctx, { voices, scale });
  script(m);
  m.jacks[jack].node.connect(ctx.destination);
  const waits = during.map(([time, run]) =>
    ctx.suspend(time).then(() => {
      run(m);
      return ctx.resume();
    }),
  );
  const out = await ctx.startRendering();
  await Promise.all(waits);
  return Array.from({ length: channels }, (_, c) => out.getChannelData(c));
}

/** A straight line from `from` at the strike to `to` after `seconds`. */
const line = (from: number, to: number, seconds: number) => [
  { time: 0, value: from },
  { time: seconds, value: to },
];
const flat = (value: number) => [{ time: 0, value }];
/** All three curves at once: pitch 0 to 1200 cents, gain 1 to 0, timbre 0 to 1, over `seconds`. */
const all = (seconds = 1): HitExpression => ({ pitch: line(0, 1200, seconds), gain: line(1, 0, seconds), timbre: line(0, 1, seconds) });
/** `jack` of each voice at each time, to 3 places. */
async function probe(jack: Jack, script: (m: M) => void, times: number[], options?: Options) {
  const out = await read(jack, script, options);
  return out.map((channel) => times.map((t) => +at(channel, t).toFixed(3)));
}

describe("MidiToCv note expression", () => {
  const script = (m: M) => {
    m.noteOn(72, { velocity: 0.8, when: 0.1, detune: 600, expression: all(0.8) });
  };

  it("adds detune and the pitch curve to the key pitch, multiplies the velocity by the gain and gives the timbre", async () => {
    const times = [0.05, 0.1, 0.5, 0.95];
    expect(await probe("pitch", script, times)).toEqual([[0, 1.5, 2, 2.5]]);
    expect(await probe("velocity", script, times)).toEqual([[0, 0.8, 0.4, 0]]);
    expect(await probe("timbre", script, times)).toEqual([[0, 0, 0.5, 1]]);
  });

  it("applies detune alone", async () => {
    expect(await probe("pitch", (m) => void m.noteOn(60, { detune: -50 }), [0.5])).toEqual([[-0.042]]);
  });

  it("scales the curves with their outputs", async () => {
    const options = { scale: { pitch: 2, velocity: 3, timbre: 5 } };
    expect(await probe("pitch", script, [0.5], options)).toEqual([[4]]);
    expect(await probe("velocity", script, [0.5], options)).toEqual([[1.2]]);
    expect(await probe("timbre", script, [0.5], options)).toEqual([[2.5]]);
  });

  it("leaves bend, mod and the controllers to the channel messages", async () => {
    for (const jack of ["bend", "mod", "ccA", "ccB"] as const) {
      const [out] = await read(jack, script);
      expect(Math.max(...out!), jack).toBe(0);
    }
  });

  it("is sample accurate at the start of the strike", async () => {
    const [timbre] = await read("timbre", (m) => void m.noteOn(60, { when: 0.1, expression: { timbre: flat(1) } }));
    const start = Math.round(0.1 * RATE);
    expect([timbre![start - 1], timbre![start]]).toEqual([0, 1]);
  });

  it("keeps the key glide and adds the curve to it", async () => {
    const play = (expression?: HitExpression) => (m: M) => {
      m.params.glide.value = 0.2;
      m.noteOn(60, { when: 0.05 });
      m.noteOn(72, { when: 0.2, expression });
    };
    const [plain] = await read("pitch", play());
    const [bent] = await read("pitch", play({ pitch: flat(100) }));
    for (const t of [0.25, 0.3, 0.9]) expect(at(bent!, t) - at(plain!, t), `at ${t}`).toBeCloseTo(1 / 12, 5);
  });

  it("starts the curve of a `when` in the past at the call", async () => {
    const options: Options = { during: [[0.4, (m) => void m.noteOn(60, { when: 0.1, expression: all(0.4) })]] };
    expect(await probe("timbre", () => {}, [0.3, 0.6, 0.9], options)).toEqual([[0, 0.5, 1]]);
  });
});

describe("MidiToCv expression belongs to the strike", () => {
  it("is replaced by a stealing note when that note sounds, and only on its voice", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: all() });
      m.noteOn(62, { when: 0.1, expression: { timbre: flat(0.25) } });
      m.noteOn(64, { when: 0.5 }); // takes voice 0, whose gate is low until 0.504
    };
    const times = [0.3, 0.502, 0.51, 0.9];
    const options = { voices: 2 };
    expect(await probe("timbre", script, times, options)).toEqual([
      [0.3, 0.502, 0, 0],
      [0.25, 0.25, 0.25, 0.25],
    ]);
    expect(await probe("velocity", script, times, options)).toEqual([
      [0.7, 0.498, 1, 1],
      [1, 1, 1, 1],
    ]);
    const [pitch] = await read("pitch", script, options);
    expect(at(pitch!, 0.51)).toBe(Math.fround(4 / 12));
  });

  it("begins the curve of a restruck note anew from that strike's start", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: all() });
      m.noteOn(60, { when: 0.5, expression: all() });
    };
    expect(await probe("timbre", script, [0.4, 0.502, 0.6, 0.9])).toEqual([[0.4, 0.502, 0.1, 0.4]]);
  });

  it("with one voice, goes back to a held note's curve where it is by then", async () => {
    const script = (m: M) => {
      m.noteOn(60, { velocity: 1, when: 0, expression: all() });
      m.noteOn(72, { velocity: 0.5, when: 0.2, expression: { timbre: flat(1), gain: flat(2) } });
      m.noteOff(72, 0.6);
    };
    const times = [0.1, 0.4, 0.6, 0.8];
    expect(await probe("timbre", script, times)).toEqual([[0.1, 1, 0.6, 0.8]]);
    // the velocity stays that of the released note, under the held note's gain
    expect(await probe("velocity", script, times)).toEqual([[0.9, 1, 0.2, 0.1]]);
    expect(await probe("pitch", script, times)).toEqual([[0.1, 1, 0.6, 0.8]]);
  });

  it("goes back to the held note's curve when the top note is let go before it sounded", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: all() });
      m.noteOn(72, { when: 0.5, expression: { timbre: flat(1) } });
      m.noteOff(72, 0.502);
    };
    expect(await probe("timbre", script, [0.501, 0.51, 0.9])).toEqual([[0.501, 0.51, 0.9]]);
  });

  it("gives the key under a restruck top key with its own curves while the gate is low", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: { timbre: flat(0.25) } });
      m.noteOn(72, { when: 0.1, detune: 700, expression: { timbre: flat(0.75) } });
      m.noteOn(72, { when: 0.5, detune: 700, expression: { timbre: flat(0.75) } });
    };
    const times = [0.4, 0.502, 0.6];
    expect(await probe("pitch", script, times)).toEqual([[1.583, 0, 1.583]]);
    expect(await probe("timbre", script, times)).toEqual([[0.75, 0.25, 0.75]]);
  });

  it("returns to the held note's curve after the number of voices was lowered to one", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: { timbre: flat(0.7) } });
      m.noteOn(72, { when: 0.5, expression: { timbre: flat(0.2) } });
      m.noteOff(72, 0.7);
    };
    const options: Options = { voices: 2, during: [[0.3, (m) => (m.activeVoices = 1)]] };
    // the later note is on voice 1, which is gone by then: it is asked for again on the one voice left
    options.during!.push([0.4, (m) => (m.noteOn(72, { when: 0.5, expression: { timbre: flat(0.2) } }), m.noteOff(72, 0.7))]);
    expect((await probe("timbre", script, [0.2, 0.6, 0.8], options))[0]).toEqual([0.7, 0.2, 0.7]);
  });

  it("returns to the held note's curve through a raised number of voices", async () => {
    const script = (m: M) => {
      m.activeVoices = 1;
      m.noteOn(60, { when: 0, expression: all() });
      m.noteOn(72, { when: 0.2 });
      m.noteOff(72, 0.6);
    };
    const options: Options = { voices: 2, during: [[0.4, (m) => (m.activeVoices = 2)]] };
    expect((await probe("timbre", script, [0.1, 0.5, 0.8], options))[0]).toEqual([0.1, 0, 0.8]);
  });

  it("runs on through the release and holds the last value", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: all(0.4) });
      m.noteOff(60, 0.2);
    };
    expect(await probe("timbre", script, [0.1, 0.3, 0.9])).toEqual([[0.25, 0.75, 1]]);
    expect(await probe("pitch", script, [0.9])).toEqual([[1]]);
  });

  it("does so too while the sustain pedal holds the note, and after allNotesOff", async () => {
    const script = (m: M) => {
      m.scheduleMidi(Uint8Array.of(0xb0, 64, 127), 0);
      m.noteOn(60, { when: 0, expression: all(0.4) });
      m.noteOff(60, 0.2);
      m.allNotesOff(0.6);
    };
    expect(await probe("timbre", script, [0.3, 0.5, 0.9])).toEqual([[0.75, 1, 1]]);
    expect(await probe("gate", script, [0.5, 0.9])).toEqual([[1, 0]]);
  });

  it("leaves a voice exact for the next plain note", async () => {
    const plain = (m: M) => {
      m.noteOn(67, { velocity: 0.7, when: 0.5 });
      m.noteOff(67, 0.8);
    };
    const bent = (m: M) => {
      m.noteOn(60, { when: 0, detune: 33, expression: { pitch: line(0, 700, 1), gain: line(2, 3, 1), timbre: line(0.2, 1, 1) } });
      m.noteOff(60, 0.3);
      plain(m);
    };
    for (const jack of ["pitch", "velocity", "gate", "timbre"] as const) {
      const [a] = await read(jack, bent);
      const [b] = await read(jack, plain);
      const from = Math.round(0.5 * RATE);
      expect(a!.slice(from), jack).toEqual(b!.slice(from));
    }
  });
});

describe("MidiToCv expression of notes scheduled ahead", () => {
  const timbre = (seconds = 1) => ({ expression: { timbre: line(0, 1, seconds) } });

  it("keeps a ramp whole when later notes end it, one asked after another", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, ...timbre() });
      m.noteOn(62, { when: 0.4, expression: { timbre: flat(0.9) } });
      m.noteOn(64, { when: 0.6, expression: { timbre: flat(0.1) } });
      m.noteOn(65, { when: 0.8 });
    };
    expect(await probe("timbre", script, [0.2, 0.399, 0.5, 0.7, 0.9])).toEqual([[0.2, 0.399, 0.9, 0.1, 0]]);
  });

  it("gives the voice back when a note is retracted", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, ...timbre() });
      m.noteOn(62, { when: 0.3, expression: { timbre: flat(0.9) } }).cancel();
      m.noteOn(64, { when: 0.5 }).cancel();
    };
    expect(await probe("timbre", script, [0.2, 0.4, 0.6, 0.9])).toEqual([[0.2, 0.4, 0.6, 0.9]]);
  });

  it("takes the curve of a retracted note with it", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0.2, detune: 100, expression: { timbre: flat(1), gain: flat(3) } }).cancel();
      m.noteOn(60, { when: 0.5 });
    };
    expect(await probe("timbre", script, [0.3, 0.6])).toEqual([[0, 0]]);
    expect(await probe("velocity", script, [0.3, 0.6])).toEqual([[0, 1]]);
    expect(await probe("pitch", script, [0.3, 0.6])).toEqual([[0, 0]]);
  });

  it("retracts while a curve is under way", async () => {
    let note: { cancel(): void };
    const options: Options = { during: [[0.3, () => note.cancel()]] };
    const script = (m: M) => {
      m.noteOn(60, { when: 0, ...timbre() });
      note = m.noteOn(62, { when: 0.5, expression: { timbre: flat(0) } });
    };
    expect(await probe("timbre", script, [0.2, 0.4, 0.7, 0.9], options)).toEqual([[0.2, 0.4, 0.7, 0.9]]);
  });

  it("keeps curves through setVoices, and drops those of notes that never start", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, ...timbre() });
      m.noteOn(62, { when: 0, ...timbre() });
      m.noteOn(64, { when: 0, expression: { timbre: flat(0.5) } });
      m.noteOn(65, { when: 0.7, expression: { timbre: flat(1) } }); // steals voice 0
      m.noteOn(67, { when: 0.8, ...timbre(0.1) }); // steals voice 1, which is gone by then
    };
    const options: Options = { voices: 3, during: [[0.4, (m) => (m.activeVoices = 1)]] };
    expect(await probe("timbre", script, [0.2, 0.6, 0.75], options)).toEqual([
      [0.2, 0.6, 1],
      [0.2, 0.6, 0.75],
      [0.5, 0.5, 0.5],
    ]);
  });

  it.each([
    ["directly under them", false],
    ["under another held note", true],
  ])("remembers a held note's curve after many later strikes, %s", async (_name, deeper) => {
    const seconds = 8;
    const ctx = new OfflineAudioContext(1, seconds * RATE, RATE);
    await MidiToCv.load(ctx);
    let now = 0;
    Object.defineProperty(ctx, "currentTime", { get: () => now });
    const m = new MidiToCv(ctx, { voices: 1 });
    m.jacks.timbre.node.connect(ctx.destination);
    m.noteOn(40, { when: 0, expression: { timbre: line(0, 1, 8) } });
    if (deeper) m.noteOn(41, { when: 0.05, expression: { timbre: flat(0.3) } });
    for (let i = 0; i < 150; i++) {
      now = 0.1 + i * 0.04;
      m.noteOn(60 + (i % 12), { expression: { timbre: flat(0) } });
      m.noteOff(60 + (i % 12), now + 0.02);
    }
    if (deeper) m.noteOff(41, 6.6);
    expect((m as unknown as { shapes: Map<number, unknown> }).shapes.size).toBeLessThan(100);
    const out = (await ctx.startRendering()).getChannelData(0);
    expect(at(out, 6.4)).toBeCloseTo(deeper ? 0.3 : 6.4 / 8, 4);
    expect(at(out, 7)).toBeCloseTo(7 / 8, 4);
  });

  it("costs a plain note no extra source", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 4 });
    m.noteOn(60);
    m.noteOn(62, { expression: {} });
    const { pitchOffsets, timbres, shapes } = m as unknown as { pitchOffsets: unknown[]; timbres: unknown[]; shapes: Map<number, unknown> };
    expect([pitchOffsets.length, timbres.length, shapes.size]).toEqual([0, 0, 0]);
    m.dispose();
  });
});

/**
 * The render quanta from `from` to `to` seconds worth a look: those whose time comes back a little above its own frame when it is multiplied by the rate again,
 * so that what is written at the current time counts from one sample later (about 7% of all), and some of the others.
 */
const quanta = (from: number, to: number, others = 16) =>
  Array.from({ length: Math.floor((to * RATE) / 128) }, (_, q) => q).filter(
    (q) => q * 128 >= from * RATE && (((q * 128) / RATE) * RATE > q * 128 || q % others === 0),
  );

describe("MidiToCv expression of notes asked for while it plays", () => {
  /** The sample before a call at the start of a render quantum and the two after it, for many quanta. */
  async function around(jack: Jack, before: (m: M) => void, call: (m: M, now: number) => void) {
    return Promise.all(
      quanta(0.05, 0.9).map(async (q) => {
        const during: Options["during"] = [[((q - 0.5) * 128) / RATE, (m) => call(m, m.context.currentTime)]];
        const [out] = await read(jack, before, { during });
        return { quantum: q, samples: [...out!.slice(q * 128 - 1, q * 128 + 2)] };
      }),
    );
  }

  it("does not disturb a curve under way when a later note is asked for or taken back", async () => {
    const swell = (m: M) => void m.noteOn(60, { when: 0, expression: { pitch: line(0, 1200, 1), gain: line(0, 1, 1), timbre: line(0, 1, 1) } });
    const calls: Record<string, (m: M) => void> = {
      asked: (m) => void m.noteOn(62, { when: 0.97 }),
      "asked and taken back": (m) => m.noteOn(62, { when: 0.97, detune: 50 }).cancel(),
    };
    for (const jack of ["pitch", "velocity", "timbre"] as const)
      for (const [name, call] of Object.entries(calls))
        for (const { quantum: q, samples } of await around(jack, swell, call))
          samples.forEach((x, i) => expect(Math.abs(x - (q * 128 - 1 + i) / RATE), `${jack}, ${name} at quantum ${q}`).toBeLessThan(1e-4));
  });

  it("moves key and curves at the same sample for a note at or before the current time", async () => {
    const bent = (note: number) => (m: M) => {
      m.noteOn(note, { when: 0, detune: 700, velocity: 0.5, expression: { gain: flat(0.5), timbre: flat(0.5) } });
      m.noteOff(note, 0.02);
    };
    const plain = (note: number) => (m: M) => void m.noteOn(note, { when: 0 });
    const next = (late: number, options: object) => (m: M, now: number) => void m.noteOn(72, { when: now - late, ...options });
    const mixed = async (jack: Jack, before: (m: M) => void, call: (m: M, now: number) => void, allowed: number[]) => {
      for (const { quantum: q, samples } of await around(jack, before, call))
        for (const x of samples) expect(Math.min(...allowed.map((y) => Math.abs(x - y))), `${jack} ${x} at quantum ${q}`).toBeLessThan(1e-6);
    };
    // key 60 is the pitch a voice starts at, so its first note writes no key pitch
    for (const late of [0, 0.005])
      for (const note of [60, 62]) {
        const key = (note - 60) / 12;
        await mixed("pitch", bent(note), next(late, {}), [key + 7 / 12, 1]);
        await mixed("velocity", bent(note), next(late, {}), [0.25, 1]);
        await mixed("pitch", (m) => (plain(note)(m), m.noteOff(note, 0.02)), next(late, { detune: 700 }), [key, 1 + 7 / 12]);
        await mixed(
          "velocity",
          (m) => (plain(note)(m), m.noteOff(note, 0.02)),
          next(late, { velocity: 0.5, expression: { gain: flat(3) } }),
          [1, 1.5],
        );
      }
    await mixed("pitch", () => {}, next(0, { detune: 700 }), [0, 1 + 7 / 12]);
    await mixed("velocity", () => {}, next(0, { velocity: 0.5, expression: { gain: flat(3) } }), [0, 1.5]);
  });

  it("moves key and curves at the same sample for a note asked for ahead, at the start of a render quantum too", async () => {
    const before: Record<string, (m: M) => void> = {
      nothing: () => {},
      "a plain note": (m) => (m.noteOn(62, { when: 0, velocity: 0.5 }), m.noteOff(62, 0.02)),
      "a bent note": (m) => (m.noteOn(62, { when: 0, velocity: 0.5, detune: 700, expression: { gain: flat(3) } }), m.noteOff(62, 0.02)),
    };
    const next = { plain: {}, bent: { detune: 300, expression: { gain: flat(2) } } };
    for (const [name, first] of Object.entries(before))
      for (const [kind, options] of Object.entries(next))
        for (const jack of ["pitch", "velocity"] as const) {
          const [from] = await read(jack, first, { seconds: 0.05 });
          const to = jack === "pitch" ? 1 + (kind === "bent" ? 0.25 : 0) : kind === "bent" ? 2 : 1;
          for (const q of quanta(0.05, 0.9, 64)) {
            const [out] = await read(jack, (m) => (first(m), void m.noteOn(72, { when: (q * 128) / RATE, ...options })));
            for (const x of out!.slice(q * 128 - 1, q * 128 + 2))
              expect(Math.min(Math.abs(x - from!.at(-1)!), Math.abs(x - to)), `${jack}, ${kind} after ${name}: ${x} at quantum ${q}`).toBeLessThan(
                1e-6,
              );
          }
        }
  });

  it("lets nothing be heard of a strike that a late one puts off at the same moment", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: { timbre: line(0, 1, 1) } });
      m.noteOff(60, 0.04);
    };
    const call = (m: M, now: number) => {
      m.noteOn(62, { expression: { timbre: flat(0.95) } });
      m.noteOn(64, { when: now - 0.01 }); // the voice is struck again now, so 62 speaks when its gate has been low
    };
    for (const { quantum: q, samples } of await around("timbre", script, call))
      samples.forEach((x, i) => {
        const swell = (q * 128 - 1 + i) / RATE;
        expect(Math.min(Math.abs(x - swell), i ? Math.abs(x) : 1), `sample ${i} at quantum ${q}: ${x}`).toBeLessThan(1e-4);
      });
  });

  it("knows what a voice played long ago", async () => {
    for (const q of quanta(2.05, 2.3, 32)) {
      const script = (m: M) => void m.noteOn(72, { when: 0, detune: 100 });
      const during: Options["during"] = Array.from({ length: 48 }, (_, i) => [
        0.05 + i * 0.04,
        (m) => {
          m.noteOn(62, { velocity: 0.5 });
          m.noteOff(62, m.context.currentTime + 0.02);
        },
      ]);
      during.push([2, (m) => m.noteOff(72)], [((q - 0.5) * 128) / RATE, (m) => void m.noteOn(74)]);
      const [out] = await read("pitch", script, { voices: 2, seconds: 2.5, during });
      for (const x of out!.slice(q * 128 - 1, q * 128 + 2))
        expect(Math.min(Math.abs(x - 13 / 12), Math.abs(x - 14 / 12)), `${x} at quantum ${q}`).toBeLessThan(1e-6);
    }
  });

  it("plays the later of two strikes on a voice, whichever was asked for first", async () => {
    const script = (m: M) => {
      m.noteOn(60, { when: 0.5, expression: { timbre: flat(0.9) } });
      m.noteOn(64, { when: 0.1, expression: { timbre: flat(0.2) } });
    };
    expect(await probe("timbre", script, [0.05, 0.3, 0.7])).toEqual([[0, 0.2, 0.9]]);
  });

  it("goes back to the note before when a change that was heard is taken back by a late call", async () => {
    const options: Options = {
      during: [
        [0.032, (m) => void m.noteOn(57, { when: 0 })],
        [0.0453, (m) => void m.noteOn(60, { when: 0 })],
      ],
    };
    let heard: M;
    const script = (m: M) => void (heard = m).noteOn(60, { when: 0, expression: { timbre: flat(0.5) } });
    expect(await probe("pitch", script, [0.02, 0.04, 0.5], options)).toEqual([[0, -0.25, 0]]);
    expect(heard!.voiceNotes.value).toEqual([60]);
    expect(await probe("timbre", script, [0.02, 0.04, 0.5], options)).toEqual([[0.5, 0, 0]]);
  });

  it("refuses numbers a parameter cannot take, and leaves the voices as they were", async () => {
    const bad = [
      { detune: Number.NaN },
      { detune: Infinity },
      { expression: { pitch: flat(Number.NaN) } },
      { expression: { gain: [{ time: Number.NaN, value: 1 }] } },
      { expression: { timbre: [{ time: -1, value: 1 }] } },
    ];
    const script = (m: M) => {
      m.noteOn(60, { when: 0, expression: { timbre: flat(0.5) } });
      for (const options of bad) {
        expect(() => m.noteOn(62, { when: 0.3, ...options }), JSON.stringify(options)).toThrow(RangeError);
        expect(m.voiceNotes.value).toEqual([60]);
      }
      m.noteOn(64, { when: 0.5 });
      expect(m.voiceNotes.value).toEqual([64]);
    };
    expect(await probe("timbre", script, [0.2, 0.4, 0.6])).toEqual([[0.5, 0.5, 0]]);
    expect(await probe("pitch", script, [0.2, 0.4, 0.6])).toEqual([[0, 0, 0.333]]);
  });

  type Asked = {
    note: number;
    velocity: number;
    when: number;
    asked: number;
    voice: number;
    expression?: HitExpression;
    off: number;
    offAsked: number;
  };
  /** What a voice should speak at `t`, worked out from the notes alone: with one voice the last key still down, else the last strike on the voice. */
  function speaking(notes: readonly Asked[], voice: number, single: boolean, t: number) {
    const known = notes.filter((n) => n.voice === voice && n.when <= t && n.asked <= t).sort((a, b) => a.when - b.when);
    if (!single || !known.length) return { speaker: known.at(-1), velocity: known.at(-1)?.velocity ?? 0 };
    const down: Asked[] = [];
    let speaker: Asked | undefined;
    const events = known.flatMap((n) => [{ n, time: n.when, on: true }, ...(n.off <= t && n.offAsked <= t ? [{ n, time: n.off, on: false }] : [])]);
    for (const { n, on } of events.sort((a, b) => a.time - b.time)) {
      if (on) down.push((speaker = n));
      else {
        down.splice(down.indexOf(n), 1);
        speaker = down.at(-1) ?? speaker;
      }
    }
    return { speaker, velocity: known.at(-1)!.velocity };
  }

  it("follows the notes, whatever the order they are asked for and taken back in", async () => {
    for (let seed = 1; seed <= 36; seed++) {
      const voices = 1 + (seed % 3);
      for (const jack of ["pitch", "velocity", "timbre"] as const) {
        let s = seed * 7919 + 13;
        const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        const curve = (scale: number, length: number) => (random() < 0.6 ? line(scale * random(), scale * random(), length) : undefined);
        const notes: Asked[] = [];
        const events = new Map<Asked, { cancel(): void }>();
        let struck = 0; // every note has a key of its own
        // 36 calls, most of them ahead of time, spread over the render; every note and release has a time of its own, 10 ms from the others
        const slots = Array.from({ length: 72 }, (_, i) => 0.011 + i * 0.0137);
        const slot = (from: number) => {
          const free = slots.filter((x) => x > from);
          return free.length ? slots.splice(slots.indexOf(free[Math.floor(random() * Math.min(20, free.length))]!), 1)[0]! : undefined;
        };
        const call = (m: M) => {
          const now = m.context.currentTime;
          for (let k = 0; k < 3; k++) {
            const x = random();
            const start = slot(now - 0.02);
            const off = start && slot(start);
            const length = 0.05 + random() * 0.4;
            const expression = { pitch: curve(1200, length), gain: curve(2, length), timbre: curve(1, length) };
            if (x < 0.8 && start && off) {
              const note: Asked = { note: 40 + struck++, velocity: random(), when: start, asked: now, voice: 0, expression, off, offAsked: now };
              const event = m.noteOn(note.note, { when: start, velocity: note.velocity, expression });
              m.noteOff(note.note, off);
              note.voice = event.voice;
              notes.push(note);
              events.set(note, event);
            } else if (notes.length) {
              const note = notes[Math.floor(random() * notes.length)]!;
              events.get(note)!.cancel();
              if (note.when > now) notes.splice(notes.indexOf(note), 1);
            }
          }
        };
        const during = Array.from({ length: 11 }, (_, i): [number, (m: M) => void] => [0.03 + i * 0.0713, call]);
        const out = await read(jack, call, { voices, during });
        const wrong: string[] = [];
        out.forEach((channel, voice) => {
          // the strike speaks for good some 4 ms after its start, or after the call when that is late
          const heard = notes.filter((n) => n.voice === voice);
          const turns = heard.flatMap((n) => [Math.max(n.when, n.asked), Math.max(n.off, n.offAsked)]).sort((a, b) => a - b);
          [0, ...turns].forEach((turn, i, all) => {
            const [first, last] = [Math.ceil((turn + 0.0045) * RATE), Math.min(RATE, Math.floor((all[i + 1] ?? 1) * RATE) - 1)];
            const { speaker, velocity } = speaking(notes, voice, voices === 1, first / RATE);
            const origin = Math.max(speaker?.when ?? 0, speaker?.asked ?? 0);
            const follow = (curve: keyof HitExpression, rest: number, t: number) => {
              const [a, b] = speaker?.expression?.[curve] ?? [];
              return a && b ? a.value + (b.value - a.value) * Math.min(1, (t - origin) / b.time) : rest;
            };
            for (let n = first; n < last; n++) {
              const t = n / RATE;
              const expected =
                jack === "pitch"
                  ? (speaker ? speaker.note - 60 : 0) / 12 + follow("pitch", 0, t) / 1200
                  : jack === "velocity"
                    ? velocity * follow("gain", 1, t)
                    : follow("timbre", 0, t);
              if (Math.abs(channel[n]! - expected) > 5e-4) wrong.push(`${jack} seed ${seed} voice ${voice} at ${t}: ${channel[n]} for ${expected}`);
            }
          });
        });
        expect(wrong.slice(0, 5)).toEqual([]);
      }
    }
  });
});

it("stops the sources made for curves when it is disposed", async () => {
  const ctx = new OfflineAudioContext(1, RATE, RATE);
  await MidiToCv.load(ctx);
  const m = new MidiToCv(ctx, { voices: 2 });
  for (const note of [60, 62]) m.noteOn(note, { detune: 10, expression: { timbre: flat(1) } });
  const { pitchOffsets, timbres } = m as unknown as Record<"pitchOffsets" | "timbres", ConstantSourceNode[]>;
  const ended: ConstantSourceNode[] = [];
  const made = [...pitchOffsets, ...timbres];
  expect(made).toHaveLength(4);
  for (const source of made) source.onended = () => ended.push(source);
  m.dispose();
  await ctx.startRendering();
  await new Promise((done) => setTimeout(done));
  expect(ended).toHaveLength(4);
});

describe("timbre curve in note data", () => {
  const base = { pitch: 60, velocity: 1, start: 0, duration: 2 };

  it("is held to 0..1", () => {
    expect(validateNote({ ...base, expression: { timbre: line(0, 1, 2) } })).toBeUndefined();
    for (const value of [-0.1, 1.1, Number.NaN])
      expect(validateNote({ ...base, expression: { timbre: flat(value) } })).toBe("expression.timbre point value must be from 0 to 1");
    expect(validateNote({ ...base, expression: { timbre: [{ time: 3, value: 0 }] } })).toContain("from 0 to the note's duration");
  });

  it("is sliced and frozen like the other curves", () => {
    expect(sliceExpression({ timbre: line(0, 1, 2) }, 1, 1)).toEqual({ timbre: line(0.5, 1, 1) });
    const [note] = new MidiClip([{ ...base, expression: { timbre: flat(0.5) } }]).notes.value;
    expect(note!.expression).toEqual({ timbre: flat(0.5) });
    expect(Object.isFrozen(note!.expression!.timbre![0])).toBe(true);
  });

  it("reaches MidiToCv from a MidiClip in seconds", async () => {
    const ctx = new OfflineAudioContext(1, 2 * RATE, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 1 });
    m.jacks.timbre.node.connect(ctx.destination);
    const clip = new MidiClip([{ ...base, expression: { timbre: line(0, 1, 2) } }], { instrument: m });
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    clock.attach(clip);
    const out = (await driveOffline(ctx, ticks, [], () => clock.start())).getChannelData(0);
    clock.dispose();
    expect([at(out, 0.5), at(out, 1.5)].map((x) => +x.toFixed(3))).toEqual([0.5, 1]);
  });

  it("is sent to an MPE device as controller 74 on the note's channel, before the note-on and along the curve", () => {
    const state = createMpeState();
    const note = { pitch: 60, velocity: 100, start: 1, end: 2, detune: 0 };
    const voice = mpeNoteVoice(state, { ...note, expression: { timbre: line(0.5, 1, 0.5), pitch: line(0, 100, 0.25) } });
    const controls = voice.messages.filter((x) => x.kind === "timbre");
    expect([...controls[0]!.data]).toEqual([0xb1, 74, 64]);
    expect([...controls.at(-1)!.data]).toEqual([0xb1, 74, 127]);
    expect(controls.at(-1)!.time).toBeCloseTo(1.5, 9);
    expect(voice.messages.indexOf(controls[0]!)).toBeLessThan(voice.messages.findIndex((x) => x.kind === "on"));
    const times = voice.messages.map((x) => x.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(voice.messages.filter((x) => x.kind === "bend").at(-1)!.time).toBeCloseTo(1.25, 9);
    // the channel holds the value, so a later note on it without a curve takes it back to 0; a channel that never had one gets nothing
    const others = Array.from({ length: 15 }, (_, i) => mpeNoteVoice(state, { ...note, start: 3 + i, end: 3.5 + i }));
    for (const other of others) {
      const sent = other.messages.filter((x) => x.kind === "timbre").map((x) => [...x.data]);
      expect(sent).toEqual(other.channel === voice.channel ? [[0xb0 | voice.channel, 74, 0]] : []);
    }
  });

  it("is sent with every bent note of a part that has one, so a note sounds the same wherever playback begins", async () => {
    const timing = { beatToSeconds: (beat: number) => beat * 0.5, secondsToBeat: (seconds: number) => seconds * 2 };
    /** The controller 74 value sent on each note's channel just before its note-on, null for none. */
    const before = (messages: readonly (readonly number[])[]) =>
      messages.flatMap((data, i) => {
        if (data[0]! >> 4 !== 9) return [];
        const setup = messages.slice(Math.max(0, i - 8), i).filter((m) => (m[0]! & 15) === (data[0]! & 15) && m[1] === 74 && m[0]! >> 4 === 0xb);
        return [setup.at(-1)?.[2] ?? null];
      });
    // 20 notes take all 15 channels and use some again; note 15 is the only one with a curve
    const part = (curve: boolean) =>
      Array.from({ length: 20 }, (_, i) => ({
        ...base,
        start: i,
        duration: 0.5,
        detune: 10,
        ...(curve && i === 15 ? { expression: { timbre: flat(1) } } : {}),
      }));
    const events = (curve: boolean) =>
      part(curve).flatMap((note, i) => [
        { beat: note.start, data: Uint8Array.of(0x90, 60, 100), noteId: `${i}`, expressive: { detune: 10, expression: note.expression } },
        { beat: note.start + 0.5, data: Uint8Array.of(0x80, 60, 0), noteId: `${i}` },
      ]);
    const expected = Array.from({ length: 20 }, (_, i) => (i === 15 ? 127 : 0));
    expect(before(mpeEvents(events(true), timing).map((e) => [...e.data]))).toEqual(expected);
    expect(before(mpeEvents(events(false), timing).map((e) => [...e.data]))).toEqual(expected.map(() => null));
    for (const curve of [true, false]) {
      const sent: number[][] = [];
      const device = { noteOn() {}, noteOff() {}, scheduleMidi: (data: Uint8Array) => void sent.push([...data]) };
      const ctx = new OfflineAudioContext(1, 11 * 8000, 8000);
      const ticks = new ManualTickSource();
      const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
      clock.attach(new MidiClip(part(curve), { instrument: device }));
      await driveOffline(ctx, ticks, [], () => clock.start());
      clock.dispose();
      expect(before(sent), `clip ${curve}`).toEqual(curve ? expected : expected.map(() => null));
    }
  });

  it("is taken back with the bends when a clip is cut", async () => {
    const sent: { data: number[]; when: number; cancelled: boolean }[] = [];
    const device = {
      noteOn() {},
      noteOff() {},
      scheduleMidi: (data: Uint8Array, when: number) => {
        const message = { data: [...data], when, cancelled: false };
        sent.push(message);
        return { cancel: () => void (message.cancelled = true) };
      },
    };
    const ctx = new OfflineAudioContext(1, 8000, 8000);
    const ticks = new ManualTickSource();
    const clock = new Clock({ context: ctx, tickSource: ticks, bpm: 120, lookAhead: 0.1 });
    clock.attach(new MidiClip([{ ...base, expression: { timbre: line(0, 1, 2), pitch: line(0, 100, 2) } }], { instrument: device }));
    await driveOffline(ctx, ticks, [{ at: 0.3, run: () => clock.stop() }], () => clock.start());
    clock.dispose();
    for (const match of [(d: number[]) => d[1] === 74 && d[0] === 0xb1, (d: number[]) => d[0] === 0xe1]) {
      const later = sent.filter((m) => match(m.data) && m.when > 0.31 && m.when < 0.99);
      expect(later.length).toBeGreaterThan(20);
      expect(later.every((m) => m.cancelled)).toBe(true);
    }
  });

  it("goes through mpeEvents", () => {
    const timing = { beatToSeconds: (beat: number) => beat * 0.5, secondsToBeat: (seconds: number) => seconds * 2 };
    const events = [
      { beat: 0, data: Uint8Array.of(0x90, 60, 100), noteId: "a", expressive: { detune: 0, expression: { timbre: flat(1) } } },
      { beat: 1, data: Uint8Array.of(0x80, 60, 0), noteId: "a" },
    ];
    expect(mpeEvents(events, timing).map((e) => [...e.data])).toContainEqual([0xb1, 74, 127]);
  });
});
