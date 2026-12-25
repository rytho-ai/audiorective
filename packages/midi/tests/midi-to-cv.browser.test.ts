import { describe, expect, it } from "vitest";
import { effect, type ModuleOf } from "@audiorective/core";
import { MidiKeyboard, MidiToCv } from "../src/web";
import type { Instrument } from "../src";

const RATE = 48000;
const at = (a: Float32Array, seconds: number) => a[Math.round(seconds * RATE)]!;

type Output = "pitch" | "gate" | "velocity" | "trig" | "bend" | "mod" | "ccA" | "ccB";
const MONO: Output[] = ["bend", "mod", "ccA", "ccB"];

/** Builds a MidiToCv with `voices` voices on an offline context, runs `script` on it, and renders one output jack: one channel per voice for a voices jack. */
async function read(
  output: Output,
  voices: number,
  script: (m: ModuleOf<typeof MidiToCv>, ctx: OfflineAudioContext) => void,
  options: { scale?: object; seconds?: number } = {},
) {
  const channels = MONO.includes(output) ? 1 : voices;
  const ctx = new OfflineAudioContext(channels, Math.round((options.seconds ?? 0.5) * RATE), RATE);
  await MidiToCv.load(ctx);
  const m = new MidiToCv(ctx, { voices, ...options });
  script(m, ctx);
  (m.jacks as unknown as Record<string, { node: AudioNode }>)[output]!.node.connect(ctx.destination);
  const out = await ctx.startRendering();
  return Array.from({ length: channels }, (_, c) => out.getChannelData(c));
}

describe("MidiToCv jacks", () => {
  it("describes four voices outputs and four mono outputs", () => {
    const d = MidiToCv.describe();
    expect(d.type).toBe("midi-to-cv");
    for (const k of ["pitch", "gate", "velocity", "trig"]) expect(d.jacks[k]).toMatchObject({ direction: "out", signal: "control", voices: true });
    for (const k of ["bend", "mod", "ccA", "ccB"]) expect(d.jacks[k]).toMatchObject({ direction: "out", signal: "control" });
    for (const k of ["bend", "mod", "ccA", "ccB"]) expect(d.jacks[k]!.voices).toBeUndefined();
    expect(Object.keys(d.params)).toEqual(["voices", "glide", "bend", "ccA", "ccB"]);
  });

  it("is an Instrument a DAW can play into", () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    return MidiToCv.load(ctx).then(() => {
      const instrument: Instrument = new MidiToCv(ctx);
      expect(typeof instrument.noteOn).toBe("function");
      expect(typeof instrument.noteOff).toBe("function");
      expect(typeof instrument.scheduleMidi).toBe("function");
    });
  });
});

describe("MidiToCv voices param", () => {
  it("sets the live voices, within the instance's, while notes sound", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 4 });
    expect(m.params.voices.value).toBe(16); // the default: every voice the instance has
    expect(m.activeVoices).toBe(4);
    for (const n of [60, 62, 64, 65]) m.noteOn(n);
    expect(m.voiceNotes.value).toEqual([60, 62, 64, 65]);
    m.params.voices.value = 2;
    expect(m.activeVoices).toBe(2);
    expect(m.voiceNotes.value).toEqual([60, 62, -1, -1]); // the voices above it are released
    m.params.voices.value = 9;
    expect(m.activeVoices).toBe(4);
    expect(new MidiToCv(ctx, { voices: 4, params: { voices: 3 } }).activeVoices).toBe(3);
    m.dispose();
  });
});

describe("MidiToCv voices param, raised from one while keys are held", () => {
  /** A live MidiToCv whose clock moves on 10 ms with every step. */
  const live = async (voices: number) => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    let now = 0;
    Object.defineProperty(ctx, "currentTime", { get: () => now });
    const m = new MidiToCv(ctx, { voices });
    return (step: (keys: typeof m) => void) => {
      now += 0.01;
      step(m);
      return m.voiceNotes.value.filter((n) => n >= 0);
    };
  };
  it("still goes back to the key below", async () => {
    const play = await live(4);
    play((m) => (m.params.voices.value = 1));
    play((m) => m.noteOn(60));
    expect(play((m) => m.noteOn(64))).toEqual([64]);
    expect(play((m) => (m.params.voices.value = 4))).toEqual([64]);
    expect(play((m) => m.noteOff(64))).toEqual([60]);
    expect(play((m) => m.noteOff(60))).toEqual([]);
  });
  it("lets go of a key it had gone back to", async () => {
    const play = await live(4);
    play((m) => (m.params.voices.value = 1));
    play((m) => m.noteOn(60));
    play((m) => m.noteOn(64));
    expect(play((m) => m.noteOff(64))).toEqual([60]);
    play((m) => (m.params.voices.value = 4));
    expect(play((m) => m.noteOff(60))).toEqual([]);
  });
  it("leaves nothing sounding once every key is up, whatever was played", async () => {
    for (let seed = 1; seed <= 150; seed++) {
      let s = seed * 7919 + 13;
      const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
      const play = await live(4);
      const down = new Set<number>();
      for (let i = 0; i < 40; i++) {
        const x = random();
        const note = 60 + Math.floor(random() * 6);
        if (x < 0.2) play((m) => (m.params.voices.value = random() < 0.5 ? 1 : 2 + Math.floor(random() * 3)));
        else if (x < 0.65) play((m) => (down.add(note), m.noteOn(note)));
        else play((m) => (down.delete(note), m.noteOff(note)));
      }
      for (const note of down) play((m) => m.noteOff(note));
      expect(
        play(() => {}),
        `tune ${seed}`,
      ).toEqual([]);
    }
  });
});

describe("MidiToCv outputs", () => {
  it("puts a note on the lowest free voice: pitch 1 per octave from C4, gate 0 or 1, velocity 0..1", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { velocity: 0.5, when: 0.1 });
      m.noteOn(64, { velocity: 1, when: 0.2 });
    };
    const pitch = await read("pitch", 3, script);
    const gate = await read("gate", 3, script);
    const velocity = await read("velocity", 3, script);
    expect(at(pitch[0]!, 0.15)).toBeCloseTo(0, 6);
    expect(at(pitch[1]!, 0.25)).toBeCloseTo(4 / 12, 6);
    expect([at(gate[0]!, 0.05), at(gate[0]!, 0.15), at(gate[1]!, 0.15), at(gate[1]!, 0.25)]).toEqual([0, 1, 0, 1]);
    expect(at(gate[2]!, 0.45)).toBe(0);
    expect(at(velocity[0]!, 0.15)).toBeCloseTo(0.5, 6);
    expect(at(velocity[1]!, 0.25)).toBeCloseTo(1, 6);
  });

  it("pitch is 1 per octave with 0 at C4", async () => {
    const pitch = await read("pitch", 1, (m) => {
      m.noteOn(72, { when: 0.1 });
      m.noteOff(72, 0.2);
      m.noteOn(48, { when: 0.3 });
    });
    expect(at(pitch[0]!, 0.15)).toBeCloseTo(1, 6);
    expect(at(pitch[0]!, 0.35)).toBeCloseTo(-1, 6);
  });

  it("releases only the voice of the note that ended, which then takes the next note", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(62, { when: 0.1 });
      m.noteOn(64, { when: 0.15 });
      m.noteOff(62, 0.2);
      m.noteOn(65, { when: 0.3 });
    };
    const gate = await read("gate", 3, script);
    const pitch = await read("pitch", 3, script);
    expect([at(gate[0]!, 0.25), at(gate[1]!, 0.25), at(gate[2]!, 0.25)]).toEqual([1, 0, 1]);
    expect(at(pitch[1]!, 0.35)).toBeCloseTo(5 / 12, 6);
    expect(at(gate[1]!, 0.35)).toBe(1);
  });

  it("steals the oldest note when every voice is held, dropping that voice's gate for about 4 ms so an envelope retriggers", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(62, { when: 0.1 });
      m.noteOn(64, { when: 0.15 });
      m.noteOn(67, { when: 0.2 }); // steals voice 1 (note 60)
    };
    const gate = await read("gate", 3, script);
    const pitch = await read("pitch", 3, script);
    // the stolen voice: gate low from 0.2 to 0.204, high after; pitch is the new note once the gate is back
    expect(at(gate[0]!, 0.199)).toBe(1);
    expect(at(gate[0]!, 0.202)).toBe(0);
    expect(at(gate[0]!, 0.206)).toBe(1);
    expect(at(pitch[0]!, 0.21)).toBeCloseTo(7 / 12, 6);
    // the others are untouched
    expect(at(pitch[1]!, 0.21)).toBeCloseTo(2 / 12, 6);
    expect(at(gate[1]!, 0.202)).toBe(1);
    expect(at(gate[2]!, 0.202)).toBe(1);
  });

  it("strikes a note that is already sounding again on its own voice", async () => {
    const gate = await read("gate", 3, (m) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(60, { when: 0.2 });
    });
    expect(at(gate[0]!, 0.202)).toBe(0);
    expect(at(gate[0]!, 0.21)).toBe(1);
    expect(at(gate[1]!, 0.21)).toBe(0);
  });

  it("answers a release only for the note-on it answers: a note struck again later keeps sounding (`since`)", async () => {
    const gate = await read("gate", 2, (m) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(60, { when: 0.2 }); // struck again, as another clip would
      m.noteOff(60, 0.3, 0.05); // the first note's release must not end the second
    });
    expect(at(gate[0]!, 0.35)).toBe(1);
  });

  it("gives a trigger of about 5 ms on every new note", async () => {
    const trig = await read("trig", 2, (m) => {
      m.noteOn(60, { when: 0.1 });
    });
    expect(at(trig[0]!, 0.102)).toBe(1);
    expect(at(trig[0]!, 0.108)).toBe(0);
    expect(at(trig[0]!, 0.05)).toBe(0);
  });

  it("allocates within activeVoices only", async () => {
    const gate = await read("gate", 4, (m) => {
      m.activeVoices = 2;
      m.noteOn(60, { when: 0.05 });
      m.noteOn(62, { when: 0.1 });
      m.noteOn(64, { when: 0.15 }); // steals one of the two
    });
    expect([at(gate[2]!, 0.3), at(gate[3]!, 0.3)]).toEqual([0, 0]);
    expect(at(gate[0]!, 0.3) + at(gate[1]!, 0.3)).toBe(2);
  });

  it("lets voices above a lowered activeVoices go: their gates fall and they leave voiceNotes", async () => {
    const gate = await read("gate", 3, (m) => {
      m.noteOn(60);
      m.noteOn(62);
      m.noteOn(64);
      m.activeVoices = 2; // takes effect at the context's current time
      expect([...m.voiceNotes.value]).toEqual([60, 62, -1]);
    });
    expect([at(gate[0]!, 0.3), at(gate[1]!, 0.3), at(gate[2]!, 0.3)]).toEqual([1, 1, 0]);
  });

  it("with one voice, keeps a stack: releasing the top note returns to the one below it, gate held", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(64, { when: 0.1 });
      m.noteOff(64, 0.2);
      m.noteOff(60, 0.3);
    };
    const pitch = await read("pitch", 1, script);
    const gate = await read("gate", 1, script);
    expect(at(pitch[0]!, 0.15)).toBeCloseTo(4 / 12, 6);
    expect(at(pitch[0]!, 0.25)).toBeCloseTo(0, 6);
    expect(at(gate[0]!, 0.25)).toBe(1);
    expect(at(gate[0]!, 0.35)).toBe(0);
  });

  it("multiplies each output by its scale", async () => {
    const scale = { pitch: 0.2, gate: 2, velocity: 2, trig: 2, bend: 0.2, mod: 2, cc: 2 };
    const script = (m: ModuleOf<typeof MidiToCv>) => m.noteOn(72, { velocity: 0.5, when: 0.1 });
    expect(at((await read("pitch", 1, script, { scale }))[0]!, 0.15)).toBeCloseTo(0.2, 6);
    expect(at((await read("gate", 1, script, { scale }))[0]!, 0.15)).toBe(2);
    expect(at((await read("velocity", 1, script, { scale }))[0]!, 0.15)).toBeCloseTo(1, 6);
  });

  it("glides the pitch of a note struck on a voice that is still sounding", async () => {
    const pitch = await read("pitch", 1, (m) => {
      m.params.glide.value = 0.1;
      m.noteOn(60, { when: 0.05 });
      m.noteOn(72, { when: 0.1 });
    });
    const mid = at(pitch[0]!, 0.15);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.99);
    expect(at(pitch[0]!, 0.49)).toBeGreaterThan(0.98);
  });
});

describe("MidiToCv messages", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it("turns pitch bend into the bend output in octaves of the bend range", async () => {
    const bend = await read("bend", 1, (m) => {
      m.params.bend.value = 2;
      m.scheduleMidi(bytes(0xe0, 0x7f, 0x7f), 0.1); // full up
      m.scheduleMidi(bytes(0xe0, 0x00, 0x40), 0.3); // centre
    });
    expect(at(bend[0]!, 0.2)).toBeCloseTo((16383 - 8192) / 8192 / 6, 5);
    expect(at(bend[0]!, 0.4)).toBeCloseTo(0, 6);
  });

  it("turns the mod wheel and the two chosen controllers into 0..1", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.scheduleMidi(bytes(0xb0, 1, 127), 0.1);
      m.scheduleMidi(bytes(0xb0, 74, 64), 0.1);
      m.scheduleMidi(bytes(0xb0, 71, 127), 0.1);
      m.scheduleMidi(bytes(0xb3, 20, 127), 0.1); // another controller number: ignored
    };
    expect(at((await read("mod", 1, script))[0]!, 0.2)).toBeCloseTo(1, 6);
    expect(at((await read("ccA", 1, script))[0]!, 0.2)).toBeCloseTo(64 / 127, 6);
    expect(at((await read("ccB", 1, script))[0]!, 0.2)).toBeCloseTo(1, 6);
  });

  it("follows the controller numbers set on its params", async () => {
    const ccA = await read("ccA", 1, (m) => {
      m.params.ccA.value = 20;
      m.scheduleMidi(bytes(0xb0, 74, 127), 0.1);
      m.scheduleMidi(bytes(0xb0, 20, 127), 0.2);
    });
    expect(at(ccA[0]!, 0.15)).toBe(0);
    expect(at(ccA[0]!, 0.25)).toBeCloseTo(1, 6);
  });

  it("takes note messages sent as raw MIDI as well", async () => {
    const gate = await read("gate", 2, (m) => {
      m.scheduleMidi(bytes(0x90, 60, 100), 0.1);
      m.scheduleMidi(bytes(0x80, 60, 0), 0.2);
    });
    expect([at(gate[0]!, 0.15), at(gate[0]!, 0.25)]).toEqual([1, 0]);
  });

  it("holds released notes while the sustain pedal is down and lets them go when it lifts", async () => {
    const gate = await read("gate", 2, (m) => {
      m.scheduleMidi(bytes(0xb0, 64, 127), 0.05);
      m.noteOn(60, { when: 0.1 });
      m.noteOff(60, 0.2);
      m.scheduleMidi(bytes(0xb0, 64, 0), 0.3);
    });
    expect([at(gate[0]!, 0.25), at(gate[0]!, 0.35)]).toEqual([1, 0]);
  });

  it("allNotesOff releases every voice", async () => {
    const gate = await read("gate", 3, (m) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(62, { when: 0.05 });
      m.allNotesOff(0.2);
    });
    expect([at(gate[0]!, 0.25), at(gate[1]!, 0.25)]).toEqual([0, 0]);
  });
});

describe("MidiToCv state", () => {
  it("tracks the note each voice plays in a cell (-1 when free)", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 3 });
    const seen: number[][] = [];
    const stop = effect(() => void seen.push([...m.voiceNotes.value]));
    m.noteOn(60);
    m.noteOn(64);
    m.noteOff(60);
    stop();
    expect(seen).toEqual([
      [-1, -1, -1],
      [60, -1, -1],
      [60, 64, -1],
      [-1, 64, -1],
    ]);
  });

  it("plays from a MidiKeyboard", async () => {
    const ctx = new OfflineAudioContext(2, RATE / 2, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 2 });
    const keys = await MidiKeyboard.open(ctx as unknown as BaseAudioContext, { instrument: m, access: null });
    keys.press(60);
    m.jacks.gate.node.connect(ctx.destination);
    const out = await ctx.startRendering();
    expect(at(out.getChannelData(0), 0.25)).toBe(1);
    keys.dispose();
  });

  it("releases its nodes on dispose", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 4 });
    m.dispose();
    m.dispose();
    expect(() => m.noteOn(60)).not.toThrow();
  });
});

describe("MidiToCv scheduled voices", () => {
  /** The gates of every voice at each probe time: `rows[time][voice]`. */
  const gates = (gate: Float32Array[], times: number[]) => times.map((t) => gate.map((g) => at(g, t)));

  it("puts a chord scheduled ahead on one voice per note", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      for (const n of [60, 64, 67]) {
        m.noteOn(n, { when: 0.1 });
        m.noteOff(n, 0.3); // the look-ahead pattern: the note-off goes with the note-on
      }
    };
    const gate = await read("gate", 4, script);
    const pitch = await read("pitch", 4, script);
    expect(gates(gate, [0.2])).toEqual([[1, 1, 1, 0]]);
    expect([at(pitch[0]!, 0.2), at(pitch[1]!, 0.2), at(pitch[2]!, 0.2)].map((p) => Math.round(p * 12))).toEqual([0, 4, 7]);
    expect(gates(gate, [0.35])).toEqual([[0, 0, 0, 0]]);
  });

  it("gives overlapping notes their own voices and lets a voice in its release tail take the next note", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOff(60, 0.15);
      m.noteOn(62, { when: 0.1 });
      m.noteOff(62, 0.2);
      m.noteOn(64, { when: 0.12 });
      m.noteOff(64, 0.3);
      m.noteOn(65, { when: 0.16 }); // voice 0 is free again at 0.16, so it takes the note
    };
    const gate = await read("gate", 3, script);
    const pitch = await read("pitch", 3, script);
    expect(gates(gate, [0.07, 0.11, 0.13, 0.155, 0.17, 0.25])).toEqual([
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [0, 1, 1],
      [1, 1, 1],
      [1, 0, 1],
    ]);
    expect(Math.round(at(pitch[0]!, 0.18) * 12)).toBe(5);
  });

  it("allocates against the voices as they are at `when`, not as they are now", async () => {
    // 2 voices: a long note on voice 0 and a short one on voice 1 that ends before a third note starts
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOff(60, 0.4);
      m.noteOn(62, { when: 0.1 });
      m.noteOff(62, 0.15);
      m.noteOn(64, { when: 0.2 }); // voice 1 is free at 0.2: nothing is stolen
    };
    const gate = await read("gate", 2, script);
    expect(gates(gate, [0.12, 0.17, 0.25, 0.3])).toEqual([
      [1, 1],
      [1, 0],
      [1, 1],
      [1, 1],
    ]);
  });

  it("with one voice, keeps the stack for notes scheduled ahead", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOff(60, 0.3);
      m.noteOn(64, { when: 0.1 });
      m.noteOff(64, 0.2);
    };
    const pitch = await read("pitch", 1, script);
    const gate = await read("gate", 1, script);
    expect(Math.round(at(pitch[0]!, 0.15) * 12)).toBe(4);
    expect(Math.round(at(pitch[0]!, 0.25) * 12)).toBe(0); // back to the note below
    expect(gates(gate, [0.25, 0.35])).toEqual([[1], [0]]);
  });

  it("returns the voice the note went to with the note event", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 3 });
    expect(m.noteOn(60, { when: 0.1 }).voice).toBe(0);
    expect(m.noteOn(64, { when: 0.1 }).voice).toBe(1);
    m.dispose();
  });
});

describe("MidiToCv cancel", () => {
  it("retracts a note that has not started, with its pending note-off, and frees its voice", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      const note = m.noteOn(60, { when: 0.2 });
      m.noteOff(60, 0.3);
      note.cancel();
      m.noteOn(62, { when: 0.2 }); // takes voice 0, the voice the retracted note had
    };
    const gate = await read("gate", 2, script);
    const trig = await read("trig", 2, script);
    const pitch = await read("pitch", 2, script);
    expect([at(gate[0]!, 0.25), at(gate[0]!, 0.35), at(gate[1]!, 0.25)]).toEqual([1, 1, 0]);
    expect(Math.round(at(pitch[0]!, 0.25) * 12)).toBe(2);
    expect(at(trig[1]!, 0.201)).toBe(0);
  });

  it("makes no sound at all when the only note is retracted", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      const note = m.noteOn(60, { when: 0.2 });
      note.cancel();
    };
    const gate = await read("gate", 1, script);
    const trig = await read("trig", 1, script);
    const velocity = await read("velocity", 1, script);
    expect(Math.max(...gate[0]!, ...trig[0]!, ...velocity[0]!)).toBe(0);
  });

  it("hands a stolen voice back: the retracted note's steal never happens", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(62, { when: 0.1 });
      m.noteOn(64, { when: 0.2 }).cancel(); // would steal voice 0
    };
    const gate = await read("gate", 2, script);
    const pitch = await read("pitch", 2, script);
    expect([at(gate[0]!, 0.202), at(gate[0]!, 0.25)]).toEqual([1, 1]);
    expect(Math.round(at(pitch[0]!, 0.25) * 12)).toBe(0);
  });

  it("retracts a note in the stack of a single voice", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOn(64, { when: 0.2 }).cancel();
    };
    const gate = await read("gate", 1, script);
    const pitch = await read("pitch", 1, script);
    expect(at(gate[0]!, 0.202)).toBe(1);
    expect(at(pitch[0]!, 0.25)).toBeCloseTo(0, 6);
  });

  it("does nothing to a note that has started, or when called twice", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 2 });
    const note = m.noteOn(60); // now: already sounding
    note.cancel();
    note.cancel();
    expect([...m.voiceNotes.value]).toEqual([60, -1]);
    const ahead = m.noteOn(62, { when: 1 });
    ahead.cancel(2); // a cut after its start: the note started before the cut
    expect([...m.voiceNotes.value]).toEqual([60, 62]);
    ahead.cancel(0.5);
    expect([...m.voiceNotes.value]).toEqual([60, -1]);
    m.dispose();
  });

  it("tells onEnded listeners when the note is retracted", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 2 });
    const note = m.noteOn(60, { when: 1 });
    let ended = 0;
    note.onEnded(() => ended++);
    note.cancel();
    expect(ended).toBe(1);
    m.dispose();
  });
});

describe("MidiToCv quick and out of order", () => {
  /** Pitch as a note number, and the gate, of every voice at `seconds`. */
  const heard = async (voices: number, script: (m: ModuleOf<typeof MidiToCv>) => void, seconds: number) => {
    const [pitch, gate] = [await read("pitch", voices, script), await read("gate", voices, script)];
    return pitch.map((p, v) => [Math.round(at(p, seconds) * 12 + 60), at(gate[v]!, seconds)]);
  };

  it("plays the newest note when it overtakes one that never sounded", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(48, { when: 0.01 });
      m.noteOn(50, { when: 0.02 });
      m.noteOn(72, { when: 0.1 }); // steals the voice of 48, and is let go within the 4 ms its gate is low
      m.noteOff(72, 0.101);
      m.noteOn(62, { when: 0.102 });
    };
    expect(await heard(2, script, 0.3)).toEqual([
      [62, 1],
      [50, 1],
    ]);
  });
  it("with one voice, goes on with the held note after a touch of another", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.01 });
      m.noteOn(62, { when: 0.1 });
      m.noteOff(62, 0.102);
    };
    expect(await heard(1, script, 0.3)).toEqual([[60, 1]]);
  });
  it("gives a note its length back when the one that cut it short is retracted", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      const later = m.noteOn(64, { when: 0.2 });
      m.noteOn(60, { when: 0.1 }); // asked for afterwards, on the only voice left
      m.noteOn(67, { when: 0.05 });
      later.cancel();
    };
    const notes = (await heard(2, script, 0.3)).map(([note, gate]) => (gate ? note : 0)).sort();
    expect(notes).toEqual([60, 67]);
  });
  it("keeps the voice a note was given, whatever is scheduled later for before it", async () => {
    const ctx = new OfflineAudioContext(1, 128, RATE);
    await MidiToCv.load(ctx);
    const m = new MidiToCv(ctx, { voices: 2 });
    const later = m.noteOn(60, { when: 0.5 });
    const earlier = m.noteOn(67, { when: 0.2 });
    expect([later.voice, earlier.voice, m.voiceNotes.value]).toEqual([0, 1, [60, 67]]);
  });
  it("strikes a voice anew when a note scheduled before runs into it", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.2 });
      m.noteOn(64, { when: 0.1 });
      m.noteOn(67, { when: 0.05 }); // both voices are booked by now: this one is taken over at 0.1 or 0.2
    };
    const gate = await read("gate", 2, script);
    const drops = gate.map((g) => g.filter((x, i) => i > 0 && g[i - 1] === 1 && x === 0).length);
    expect(drops.reduce((a, b) => a + b)).toBe(1);
  });
  it("lets go of the very strike a release was for", async () => {
    // the same key twice, the second asked for first: each lasts as long as it was given
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.2 });
      m.noteOff(60, 0.25, 0.2);
      m.noteOn(60, { when: 0.1 });
      m.noteOff(60, 0.4, 0.1);
    };
    const gate = await read("gate", 2, script);
    expect(gate.map((g) => at(g, 0.3)).sort()).toEqual([0, 1]);
  });
  it("holds for the pedal by the time of the events, not the order of the calls", async () => {
    const script = (m: ModuleOf<typeof MidiToCv>) => {
      m.noteOn(60, { when: 0.05 });
      m.noteOff(60, 0.2);
      m.scheduleMidi(Uint8Array.of(0xb0, 64, 127), 0.1);
      m.scheduleMidi(Uint8Array.of(0xb0, 64, 0), 0.3);
    };
    const [gate] = await read("gate", 1, script);
    expect([at(gate!, 0.25), at(gate!, 0.35)]).toEqual([1, 0]);
  });
});
