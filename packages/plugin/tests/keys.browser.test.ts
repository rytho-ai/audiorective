// The plugin's note rules (keyRules.ts) and MidiToCv's are two pieces of code. Random playing through both has to give the same signals.
import { MidiToCv } from "@audiorective/midi/web";
import { describe, expect, it } from "vitest";
import { advance, allNotesOff, newKeys, noteOff, noteOn, setPedal, setVoices, settle } from "../src/keyRules";

const RATE = 48000;
const FRAMES = 36000;
type Event = readonly [at: number, what: "on" | "off" | "pedal" | "all" | "voices", key: number, velocity: number];
const OUTPUTS = ["pitch", "gate", "velocity", "trig"] as const;

/** Few keys, so that they meet; 10 ms apart at least, as a strike takes 9 ms to its end. */
function tune(seed: number): Event[] {
  let s = seed * 7919 + 13;
  const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const down = new Set<number>();
  const out: Event[] = [];
  let pedal = 0;
  for (let at = 200; at < FRAMES - 600; at += 480 + Math.floor(random() * 1500)) {
    const x = random();
    const key = 55 + Math.floor(random() * 7);
    if (x < 0.52) (out.push([at, "on", key, 0.2 + 0.8 * random()]), down.add(key));
    else if (x < 0.9 && down.size) {
      const up = [...down][Math.floor(random() * down.size)]!;
      out.push([at, "off", up, 0]);
      down.delete(up);
    } else if (x < 0.97) out.push([at, "pedal", (pedal = 1 - pedal), 0]);
    else (out.push([at, "all", 0, 0]), down.clear());
  }
  return out;
}
async function page(events: readonly Event[], voices: number, glide: number) {
  const context = new OfflineAudioContext(voices * 4, FRAMES, RATE);
  await MidiToCv.load(context);
  const keys = new MidiToCv(context, { voices, params: { glide } });
  const merge = new ChannelMergerNode(context, { numberOfInputs: voices * 4 });
  merge.connect(context.destination);
  OUTPUTS.forEach((name, o) => {
    const split = new ChannelSplitterNode(context, { numberOfOutputs: voices });
    keys.jacks[name].node.connect(split);
    for (let v = 0; v < voices; v++) split.connect(merge, v, o * voices + v);
  });
  for (const [at, what, key, velocity] of events) {
    const when = (at - 0.01) / RATE;
    if (what === "on") keys.noteOn(key, { velocity, when });
    else if (what === "off") keys.noteOff(key, when);
    else if (what === "pedal") keys.scheduleMidi(Uint8Array.of(0xb0, 64, key * 127), when);
    else keys.allNotesOff(when);
  }
  const heard = await context.startRendering();
  return OUTPUTS.map((_, o) => Array.from({ length: voices }, (_, v) => heard.getChannelData(o * voices + v)));
}
function rules(events: readonly Event[], voices: number, glide: number) {
  const k = newKeys();
  k.voices = voices;
  k.glide = glide;
  k.sampleRate = RATE;
  const out = OUTPUTS.map(() => Array.from({ length: voices }, () => new Float32Array(FRAMES)));
  let next = 0;
  for (let t = 0; t < FRAMES; t++) {
    for (let v = 0; v < voices; v++) settle(k, v, t);
    for (; next < events.length && events[next]![0] <= t; next++) {
      const [, what, key, velocity] = events[next]!;
      if (what === "on") noteOn(k, key, velocity, t);
      else if (what === "off") noteOff(k, key, -1);
      else if (what === "pedal") setPedal(k, key);
      else if (what === "voices") setVoices(k, key);
      else allNotesOff(k);
    }
    for (let v = 0; v < voices; v++) {
      [k.pitch[v]!, k.gate[v]!, k.velocity[v]!, k.triggerEnd[v]! >= 0 ? 1 : 0].forEach((x, o) => (out[o]![v]![t] = x));
      advance(k, v);
    }
  }
  return out;
}

describe("the plugin's note rules", () => {
  it.each([
    [1, 0],
    [1, 0.1],
    [2, 0],
    [3, 0.05],
    [4, 0],
  ])("play as MidiToCv does: %i voices, glide %f", async (voices, glide) => {
    for (let seed = 1; seed <= 24; seed++) {
      const events = tune(seed * 10 + voices);
      const [a, b] = [await page(events, voices, glide), rules(events, voices, glide)];
      OUTPUTS.forEach((name, o) => {
        const slack = name === "pitch" && glide ? 5e-4 : 1e-6; // Chromium turns a glide round one sample late, and jumps the last 5e-5 of an octave
        for (let v = 0; v < voices; v++) {
          const at = a[o]![v]!.findIndex((x, i) => Math.abs(x - b[o]![v]![i]!) > slack);
          if (at < 0) continue;
          const before = events.filter((e) => e[0] <= at).slice(-4);
          throw new Error(
            `${name} of voice ${v} parts at sample ${at}: MidiToCv ${a[o]![v]![at]}, keyRules ${b[o]![v]![at]}; tune ${seed * 10 + voices}, just played ${JSON.stringify(before)}`,
          );
        }
      });
    }
  });
  it("play a key struck again and let go at once as MidiToCv does", async () => {
    const events: Event[] = [
      [200, "on", 60, 0.5],
      [2000, "on", 60, 1],
      [2050, "off", 60, 0],
      [6000, "on", 64, 0.7],
      [9000, "off", 64, 0],
    ];
    for (const voices of [1, 2]) {
      const [a, b] = [await page(events, voices, 0), rules(events, voices, 0)];
      OUTPUTS.forEach((_, o) => a[o]!.forEach((x, v) => expect(x.findIndex((y, i) => Math.abs(y - b[o]![v]![i]!) > 1e-6)).toBe(-1)));
    }
  });
  // here MidiToCv goes wrong: what it had scheduled for the end of the 4 ms still happens
  it("forget a strike that a newer one overtook", () => {
    const two = rules(
      [
        [0, "on", 48, 1],
        [100, "on", 50, 1],
        [1000, "on", 72, 1],
        [1048, "off", 72, 0],
        [1096, "on", 62, 1],
      ],
      2,
      0,
    );
    expect([Math.round(two[0]![0]![9000]! * 12 + 60), two[1]![0]![9000]]).toEqual([62, 1]);
    const one = rules(
      [
        [0, "on", 60, 1],
        [1000, "on", 62, 1],
        [1096, "off", 62, 0],
      ],
      1,
      0,
    );
    expect([one[0]![0]![9000], one[1]![0]![9000]]).toEqual([0, 1]);
  });
  it("silence the voices above a lower limit, and go on with the note of the first", () => {
    const out = rules(
      [
        [0, "on", 60, 1],
        [100, "on", 64, 1],
        [500, "voices", 1, 0],
        [1000, "on", 67, 1],
        [2000, "off", 67, 0],
      ],
      2,
      0,
    );
    const [pitch, gate] = [out[0]!, out[1]!];
    expect([gate[1]![400], gate[1]![600], gate[0]![600]]).toEqual([1, 0, 1]);
    expect(pitch[0]![2500]).toBe(0); // back to C4, still held
    expect(gate[0]![2500]).toBe(1);
  });
});
