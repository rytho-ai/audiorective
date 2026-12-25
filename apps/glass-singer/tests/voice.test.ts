import { describe, expect, it } from "vitest";
import { faceCurves, outlineAt } from "../src/voice/face.js";
import { planSong, type Note } from "../src/voice/plan.js";
import { Singer, midiToHz, packPlan, unpackPlan, type Body, type Vowel } from "../src/voice/singer.js";

const SR = 48000;

function run(singer: Singer, seconds: number, block = 128): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i += block) singer.process(out, i, Math.min(out.length, i + block));
  return out;
}

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

/** Fundamental near `expected`, by autocorrelation with a parabolic peak. */
function pitch(x: Float32Array, expected: number): number {
  const lo = Math.floor(SR / (expected * 1.2));
  const hi = Math.ceil(SR / (expected * 0.8));
  const n = x.length - hi - 1;
  const r = (lag: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += x[i]! * x[i + lag]!;
    return s;
  };
  let best = lo;
  let top = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    const v = r(lag);
    if (v > top) [top, best] = [v, lag];
  }
  const a = r(best - 1);
  const c = r(best + 1);
  return SR / (best + (0.5 * (a - c)) / (a - 2 * top + c));
}

const SAINTS: Note[] = [
  { midi: 53, beats: 1, syllable: { nucleus: "oʊ" } },
  { midi: 57, beats: 1, syllable: { onset: ["w"], nucleus: "ɛ", coda: ["n"] } },
  { midi: 58, beats: 1, syllable: { onset: ["ð"], nucleus: "ə" } },
  { midi: 60, beats: 2, syllable: { onset: ["s"], nucleus: "eɪ", coda: ["n", "ts"] } },
  { midi: 0, beats: 1 },
  { midi: 60, beats: 2, syllable: { onset: ["m"], nucleus: "ɑ", coda: ["ɹ"] } },
  { midi: 58, beats: 1 },
];

describe("singer", () => {
  it.each<[Body, number]>([
    ["man", 53],
    ["man", 60],
    ["woman", 65],
    ["woman", 72],
  ])("holds %s's note %i within 10 cents", (body, midi) => {
    for (const vowel of ["a", "i"] as Vowel[]) {
      const singer = new Singer(SR, body);
      singer.live.vibrato = 0;
      singer.noteOn({ midi, vowel });
      const out = run(singer, 2);
      const cents = 1200 * Math.log2(pitch(out.subarray(SR / 2), midiToHz(midi)) / midiToHz(midi));
      expect(Math.abs(cents), `${vowel}: ${cents.toFixed(1)} cents`).toBeLessThan(10);
    }
  });

  it("falls silent after noteOff and then computes nothing", () => {
    const singer = new Singer(SR, "man");
    singer.noteOn({ midi: 55 });
    expect(rms(run(singer, 1))).toBeGreaterThan(0.05);
    singer.noteOff();
    const tail = run(singer, 1.5);
    expect(rms(tail.subarray(SR))).toBe(0);
    expect(singer.idle).toBe(true);
  });

  it("gives the same samples in blocks of 128 and 512", () => {
    const render = (block: number) => {
      const singer = new Singer(SR, "woman");
      singer.noteOn({ midi: 67 });
      const a = run(singer, (512 * 40) / SR, block);
      singer.noteOn({ midi: 70, vowel: "o" });
      const b = run(singer, (512 * 40) / SR, block);
      return [...a, ...b];
    };
    expect(render(128)).toEqual(render(512));
  });

  it("stays finite and bounded through 60 s of random legal events", { timeout: 240_000 }, () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const vowels: Vowel[] = ["a", "e", "i", "o", "u", "ɑ", "ɛ", "ɔ", "ə"];
    for (const body of ["man", "woman"] as Body[]) {
      const singer = new Singer(SR, body);
      let bad = 0;
      let peak = 0;
      for (let t = 0; t < 30; ) {
        const what = random();
        if (what < 0.55) singer.noteOn({ midi: 36 + Math.floor(random() * 50), velocity: random(), vowel: vowels[Math.floor(random() * 9)] });
        else if (what < 0.8) singer.noteOff();
        else singer.vowel(vowels[Math.floor(random() * 9)]!);
        const d = 0.005 + random() ** 3;
        for (const v of run(singer, d)) {
          if (!Number.isFinite(v)) bad++;
          peak = Math.max(peak, Math.abs(v));
        }
        t += d;
      }
      expect(bad).toBe(0);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });
});

describe("plan", () => {
  const plan = planSong(SAINTS, { bpm: 92, body: "man" });

  it("is plain data, splits at rests and puts every vowel on its beat", () => {
    expect(structuredClone(plan)).toEqual(plan);
    expect(plan.phrases).toHaveLength(2);
    for (const note of plan.notes.filter((n) => n.syllable)) {
      const vowel = plan.segments.find((s) => s.kind === "vowel" && Math.abs(s.t0 - note.t) < 1e-6);
      expect(vowel, `beat at ${note.t}`).toBeDefined();
    }
  });

  it("survives the trip through the worklet table", () => {
    const data = packPlan(plan, 65536);
    const back = unpackPlan((i) => data[i]!);
    expect(back.gestures).toHaveLength(plan.gestures.length);
    expect(back.gestures[3]!.t0).toBeCloseTo(plan.gestures[3]!.t0, 5);
  });

  it("sings every consonant it knows without blowing up", { timeout: 120_000 }, () => {
    const consonants = [
      "p",
      "b",
      "t",
      "d",
      "k",
      "g",
      "m",
      "n",
      "ŋ",
      "f",
      "v",
      "θ",
      "ð",
      "s",
      "z",
      "ʃ",
      "ʒ",
      "h",
      "ʔ",
      "ts",
      "dz",
      "tʃ",
      "dʒ",
      "w",
      "ɹ",
      "j",
      "l",
      "ɾ",
    ];
    const notes: Note[] = consonants.map((c) => ({ midi: 60, beats: 0.5, syllable: { onset: [c], nucleus: "a" } }));
    const song = planSong(notes, { bpm: 120, body: "woman" });
    const singer = new Singer(SR, "woman");
    singer.setScore(song);
    const out = run(singer, song.end + 0.4);
    expect(out.every(Number.isFinite)).toBe(true);
    for (const note of song.notes) expect(rms(out.subarray(Math.round((note.t + 0.1) * SR), Math.round((note.t + 0.2) * SR)))).toBeGreaterThan(0.02);
  });

  it("gives the picture curves that follow the words", () => {
    const face = faceCurves(plan);
    expect(face.jaw).toHaveLength(face.frames);
    expect(face.jaw.every(Number.isFinite)).toBe(true);
    // lips shut for the /m/ of "mar", open on its vowel
    const m = plan.segments.find((s) => s.ipa === "m")!;
    const at = (curve: Float32Array, t: number) => curve[Math.round(t * face.rate)]!;
    expect(at(face.lipOpening, (m.t0 + m.t1) / 2)).toBeLessThan(0.05);
    expect(at(face.lipOpening, plan.notes[4]!.t + 0.4)).toBeGreaterThan(0.5);
    expect(at(face.voiced, plan.notes[4]!.t + 0.4)).toBe(1);
    const s = plan.segments.find((s) => s.ipa === "s")!;
    expect(at(face.foldsOpen, (s.t0 + s.t1) / 2)).toBe(1);
    expect(outlineAt(face, "tongue", 1).length).toBeGreaterThan(60);
  });
});
