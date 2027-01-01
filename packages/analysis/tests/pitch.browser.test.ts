import { describe, expect, expectTypeOf, test } from "vitest";
import {
  AnalysisResultError,
  catalog,
  createAnalyzer,
  defaultAnalyzerId,
  httpAnalyzer,
  normalizeAnalysis,
  staticAnalyzer,
  type PitchResult,
} from "../src/index";
import { dspPitchAnalyzer, hzFromMidi, noteFromHz, noteName, pitchCatalog } from "../src/pitch";
import { createLiveTracker, type PitchReading } from "../src/dsp-pitch";
import { NOTES, after, centsBetween, colouredNoise, glide, harmonics, noise, pcm, pluck, sine } from "./pitch-audio";

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Voiced frames of `result` between `from` and `to` seconds, as cents from `hz`; `null` entries are unvoiced frames. */
function errors(result: PitchResult, hz: number, from: number, to: number): (number | null)[] {
  return result.frames.filter((f) => f.time >= from && f.time <= to).map((f) => (f.hz === null ? null : centsBetween(f.hz, hz)));
}

/** Milliseconds a fixed amount of arithmetic takes now: about 40 on an idle machine, more on a busy one. */
function yardstick(): number {
  const started = performance.now();
  let sum = 0;
  for (let i = 1; i < 6_500_000; i++) sum = (sum + i * 1.000001) / 1.0000001;
  expect(sum).toBeGreaterThan(0);
  return performance.now() - started;
}

/** What `work` costs in milliseconds of an idle machine: the median of 15 runs, each against the yardstick beside it, so a busy machine slows both. */
async function idleMs(work: () => unknown): Promise<number> {
  const costs: number[] = [];
  for (let run = 0; run < 15; run++) {
    const before = yardstick();
    const started = performance.now();
    await work();
    const spent = performance.now() - started;
    costs.push((spent / ((before + yardstick()) / 2)) * 40);
  }
  return costs.sort((a, b) => a - b)[7];
}

describe("dspPitchAnalyzer accuracy", () => {
  const analyze = dspPitchAnalyzer();
  const rows: string[] = [];

  for (const rate of [44_100, 48_000]) {
    for (const [name, hz] of Object.entries(NOTES)) {
      for (const kind of ["sine", "plucked"] as const) {
        test(`${name} (${hz} Hz) ${kind} at ${rate} Hz: median error 1 cent or less, no octave errors`, async () => {
          const samples = kind === "sine" ? sine(hz, 1.4, rate) : pluck(hz, 1.4, rate, 7);
          const result = await analyze(pcm(samples, rate));
          // a plucked string dies away (the high ones within half a second), so it is judged while it still sounds
          const cents = kind === "sine" ? errors(result, hz, 0.2, 1.2) : errors(result, hz, 0.1, 0.5);
          const voiced = cents.filter((c): c is number => c !== null);
          const wrong = voiced.filter((c) => Math.abs(c) > 50).length;
          const median_ = median(voiced.map(Math.abs));
          rows.push(
            `${String(rate).padEnd(6)} ${name.padEnd(3)} ${kind.padEnd(8)} median |err| ${median_.toFixed(3)} c, max ${Math.max(...voiced.map(Math.abs)).toFixed(3)} c, octave errors ${wrong}/${cents.length}, voiced ${voiced.length}/${cents.length}`,
          );
          expect(voiced.length).toBe(cents.length);
          expect(wrong).toBe(0);
          expect(median_).toBeLessThanOrEqual(1);
        });
      }
    }
  }

  test("the top of the range: a 2 kHz sine is within 1 cent", async () => {
    const result = await analyze(pcm(sine(2000, 0.8, 48_000), 48_000));
    const voiced = errors(result, 2000, 0.1, 0.7).filter((c): c is number => c !== null);
    expect(voiced.length).toBeGreaterThan(50);
    expect(median(voiced.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  test("prints the accuracy table", () => {
    console.info(`pitch accuracy (median over the frames of each note, 40 to 100):\n${rows.sort().join("\n")}`);
  });

  const octaveCases: [string, number[]][] = [
    ["a weak fundamental (15 % of harmonic 2)", [0.15, 1, 0.9, 0.7, 0.5, 0.4, 0.3]],
    ["a sawtooth (40 harmonics)", Array.from({ length: 40 }, (_, i) => 1 / (i + 1))],
    ["odd harmonics only (a clarinet-like tone)", Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 1 / (i + 1) : 0))],
    ["a missing fundamental (harmonics 2 to 6)", [0, 1, 0.9, 0.8, 0.7, 0.6]],
  ];
  for (const hz of [41.203, 110, 440, 1046.502]) {
    for (const [label, amplitudes] of octaveCases) {
      test(`${label} at ${hz} Hz: no octave errors, within 3 cents`, async () => {
        const result = await analyze(pcm(harmonics(hz, 1.2, 48_000, amplitudes), 48_000));
        const cents = errors(result, hz, 0.2, 1);
        const voiced = cents.filter((c): c is number => c !== null);
        expect(voiced.length).toBe(cents.length);
        expect(voiced.filter((c) => Math.abs(c) > 50).length).toBe(0);
        expect(median(voiced.map(Math.abs))).toBeLessThan(3);
      });
    }
  }

  test("a louder layer an octave below wins, and clarity stays high (the documented limit)", async () => {
    const low = sine(110, 1, 48_000, 0.4);
    const high = sine(220, 1, 48_000, 0.2);
    const result = await analyze(
      pcm(
        low.map((v, i) => v + high[i]),
        48_000,
      ),
    );
    const c = errors(result, 110, 0.2, 0.8).filter((v): v is number => v !== null);
    expect(Math.abs(median(c))).toBeLessThan(2);
  });
});

describe("dspPitchAnalyzer unvoiced and edges", () => {
  const analyze = dspPitchAnalyzer();

  test("silence, white noise and strongly low-passed noise are unvoiced", async () => {
    const rows: string[] = [];
    for (const [label, samples] of [
      ["silence", new Float32Array(96_000)],
      ["white noise at -20 dBFS", noise(2, 48_000, 0.3)],
      ["noise low-passed at 0.9", colouredNoise(2, 48_000, 0.9)],
      ["noise low-passed at 0.98", colouredNoise(2, 48_000, 0.98)],
    ] as const) {
      const result = await analyze(pcm(samples, 48_000));
      rows.push(
        `${label}: voiced ${(result.voicedRatio * 100).toFixed(1)} % of ${result.frames.length}, max clarity ${Math.max(...result.frames.map((f) => f.clarity)).toFixed(2)}`,
      );
      expect(result.voicedRatio).toBeLessThan(0.01);
      expect(result.medianHz).toBeNull();
    }
    console.info(`unvoiced detection:\n${rows.join("\n")}`);
  });

  test("a note between two stretches of silence is voiced only around the note", async () => {
    const note = pluck(220, 1, 48_000, 3);
    const samples = new Float32Array(48_000 * 3);
    samples.set(note, 48_000);
    const result = await analyze(pcm(samples, 48_000));
    const at = (t: number) => result.frames[Math.round(t / result.hop)];
    expect(at(0.5).hz).toBeNull();
    expect(at(1.5).hz).not.toBeNull();
    expect(at(2.7).hz).toBeNull();
    expect(Math.abs(centsBetween(result.medianHz!, 220))).toBeLessThan(1);
  });

  test("a glide is tracked within 5 cents of the frequency at the frame's time", async () => {
    const { samples, hzAt } = glide(110, 220, 2, 48_000);
    const result = await analyze(pcm(samples, 48_000));
    const diffs = result.frames.filter((f) => f.hz !== null && f.time > 0.1 && f.time < 1.9).map((f) => Math.abs(centsBetween(f.hz!, hzAt(f.time))));
    console.info(`glide 110 to 220 Hz in 2 s: ${diffs.length} frames, median ${median(diffs).toFixed(2)} c, max ${Math.max(...diffs).toFixed(2)} c`);
    expect(diffs.length).toBeGreaterThan(170);
    expect(Math.max(...diffs)).toBeLessThan(5);
  });

  test("vibrato of 50 cents at 5.5 Hz around A4 stays inside its range and averages 440 Hz", async () => {
    const rate = 48_000;
    const out = new Float32Array(rate * 2);
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const hz = 440 * 2 ** ((50 * Math.sin((2 * Math.PI * 5.5 * i) / rate)) / 1200);
      phase += (2 * Math.PI * hz) / rate;
      out[i] = 0.5 * Math.sin(phase);
    }
    const result = await analyze(pcm(out, rate));
    const voiced = errors(result, 440, 0.2, 1.8).filter((c): c is number => c !== null);
    expect(voiced.length).toBe(result.frames.filter((f) => f.time >= 0.2 && f.time <= 1.8).length);
    expect(Math.max(...voiced.map(Math.abs))).toBeLessThan(55);
    expect(Math.abs(voiced.reduce((a, b) => a + b, 0) / voiced.length)).toBeLessThan(5);
  });

  test("an empty clip has no frames; a clip shorter than a window still answers", async () => {
    const empty = await analyze(pcm(new Float32Array(0), 48_000));
    expect(empty).toEqual({ hop: 0.01, frames: [], medianHz: null, voicedRatio: 0 });
    const short = await analyze(pcm(sine(220, 0.05, 48_000), 48_000));
    expect(short.frames.length).toBe(6);
    expect(short.frames.every((f) => f.time <= 0.05)).toBe(true);
  });

  test("stereo is mixed down; the frames lie on the hop grid and inside the audio", async () => {
    const tone = sine(196, 1, 48_000);
    const result = await analyze({ sampleRate: 48_000, channels: [tone, tone] });
    expect(result.frames.length).toBe(101);
    expect(result.frames[100].time).toBeCloseTo(1, 9);
    expect(Math.abs(centsBetween(result.medianHz!, 196))).toBeLessThan(0.5);
  });

  test("options: hop, range and thresholds; invalid ones throw RangeError; a quiet tone below minLevelDb is unvoiced", async () => {
    const tone = sine(440, 1, 48_000);
    const coarse = await dspPitchAnalyzer({ hop: 0.05, minHz: 100 })(pcm(tone, 48_000));
    expect(coarse.hop).toBe(0.05);
    expect(coarse.frames.length).toBe(21);
    const quiet = await dspPitchAnalyzer({ minLevelDb: -10 })(pcm(sine(440, 1, 48_000, 0.1), 48_000));
    expect(quiet.voicedRatio).toBe(0);
    const unsmoothed = await dspPitchAnalyzer({ smoothing: 1 })(pcm(tone, 48_000));
    expect(unsmoothed.voicedRatio).toBe(1);
    for (const bad of [{ minHz: 0 }, { maxHz: 20 }, { hop: 0 }, { minClarity: 2 }, { smoothing: 4 }])
      expect(() => dspPitchAnalyzer(bad)).toThrow(RangeError);
    await expect(dspPitchAnalyzer({ maxHz: 2000 })(pcm(tone.slice(0, 4000), 6000))).rejects.toThrow(RangeError);
  });

  test("native() gives the raw detection; the analyzer is in the catalog and createAnalyzer makes it", async () => {
    const analyzer = dspPitchAnalyzer();
    const { result, native } = await analyzer.analyzeWithNative(pcm(sine(440, 0.5, 48_000), 48_000));
    expect(native.hz.length).toBe(result.frames.length);
    expect(native.window).toBeCloseTo(3600 / 48_000, 6);
    expect(Math.abs(centsBetween(native.hz[20], 440))).toBeLessThan(0.1);
    expect(analyzer.info.id).toBe("pitch/dsp");
    expect(pitchCatalog.map((i) => i.id)).toEqual(["pitch/dsp"]);
    expect(catalog("pitch").map((i) => i.id)).toEqual(["pitch/dsp"]);
    expect(defaultAnalyzerId("pitch")).toBe("pitch/dsp");
    const made = await createAnalyzer("pitch/dsp", { pitch: { hop: 0.02 } });
    expect((await made(pcm(sine(440, 0.5, 48_000), 48_000))).hop).toBe(0.02);
    await analyzer.dispose();
  });

  test("an aborted signal rejects with its reason, also while it runs", async () => {
    const controller = new AbortController();
    const running = analyze(pcm(sine(220, 60, 48_000), 48_000), { signal: controller.signal });
    setTimeout(() => controller.abort(new Error("stop")), 60);
    await expect(running).rejects.toThrow("stop");
  });

  test("progress is reported from 0 to 1", async () => {
    const seen: number[] = [];
    await analyze(pcm(sine(220, 20, 48_000), 48_000), { onProgress: (fraction) => seen.push(fraction) });
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((v, i) => i === 0 || v >= seen[i - 1])).toBe(true);
  });

  test("performance: milliseconds of work per second of audio", async () => {
    const audio = pcm(pluck(110, 1, 48_000, 2), 48_000);
    const perSecond = await idleMs(() => analyze(audio));
    const perSecond70 = await idleMs(() => dspPitchAnalyzer({ minHz: 70 })(audio));
    console.info(
      `performance (Chromium, one thread): ${perSecond.toFixed(1)} ms per second of audio at minHz 30, ${perSecond70.toFixed(1)} at minHz 70, hop 10 ms, 48 kHz`,
    );
    expect(perSecond).toBeLessThan(150);
  }, 60_000);
});

describe("the pitch gate", () => {
  const good = {
    hop: 0.01,
    frames: [
      { time: 0, hz: 440, clarity: 0.9 },
      { time: 0.01, hz: null, clarity: 0.1 },
    ],
    medianHz: 440,
    voicedRatio: 0.5,
  };

  test("accepts a valid result and returns a fresh copy", () => {
    const out = normalizeAnalysis("pitch", good, 1);
    expect(out).toEqual(good);
    expect(out).not.toBe(good);
  });

  const bad: [string, unknown, string][] = [
    ["not an object", null, "result"],
    ["hop 0", { ...good, hop: 0 }, "hop"],
    ["frames not an array", { ...good, frames: 3 }, "frames"],
    ["a frame not an object", { ...good, frames: [1] }, "frames[0]"],
    ["time past the end", { ...good, frames: [{ time: 2, hz: 1, clarity: 1 }] }, "frames[0].time"],
    [
      "time not increasing",
      {
        ...good,
        frames: [
          { time: 0.1, hz: 1, clarity: 1 },
          { time: 0.1, hz: 1, clarity: 1 },
        ],
      },
      "frames[1].time",
    ],
    ["hz zero", { ...good, frames: [{ time: 0, hz: 0, clarity: 1 }] }, "frames[0].hz"],
    ["hz NaN", { ...good, frames: [{ time: 0, hz: NaN, clarity: 1 }] }, "frames[0].hz"],
    ["clarity above 1", { ...good, frames: [{ time: 0, hz: 1, clarity: 1.5 }] }, "frames[0].clarity"],
    ["medianHz negative", { ...good, medianHz: -1 }, "medianHz"],
    ["voicedRatio above 1", { ...good, voicedRatio: 2 }, "voicedRatio"],
  ];
  test.each(bad)("rejects %s", (_label, raw, field) => {
    try {
      normalizeAnalysis("pitch", raw, 1);
      expect.unreachable("the gate accepted it");
    } catch (error) {
      expect(error).toBeInstanceOf(AnalysisResultError);
      expect((error as AnalysisResultError).field).toBe(field);
    }
  });

  test("staticAnalyzer and httpAnalyzer take the kind", async () => {
    expect(await staticAnalyzer("pitch", good)(pcm(new Float32Array(48_000), 48_000))).toEqual(good);
    const fetchMock = (async () => new Response(JSON.stringify({ version: 1, kind: "pitch", result: good }))) as typeof fetch;
    expect(await httpAnalyzer("pitch", { url: "http://x/pitch", fetch: fetchMock })(pcm(new Float32Array(48_000), 48_000))).toEqual(good);
  });
});

describe("note helpers", () => {
  test("noteFromHz names the nearest note and the cents off it", () => {
    expect(noteFromHz(440)).toEqual({ midi: 69, note: "A4", cents: 0 });
    expect(noteFromHz(82.407).note).toBe("E2");
    expect(noteFromHz(30.868).note).toBe("B0");
    expect(noteFromHz(261.626).note).toBe("C4");
    expect(noteFromHz(466.164).note).toBe("A#4");
    const sharp = noteFromHz(440 * 2 ** (30 / 1200));
    expect(sharp.note).toBe("A4");
    expect(sharp.cents).toBeCloseTo(30, 6);
    expect(noteFromHz(440 * 2 ** (-70 / 1200))).toMatchObject({ note: "G#4" });
    expect(noteFromHz(442, 442).cents).toBeCloseTo(0, 9);
    expect(() => noteFromHz(0)).toThrow(RangeError);
    expect(() => noteFromHz(NaN)).toThrow(RangeError);
  });
  test("hzFromMidi and noteName", () => {
    expect(hzFromMidi(69)).toBe(440);
    expect(hzFromMidi(60)).toBeCloseTo(261.6256, 3);
    expect(noteName(61)).toBe("C#4");
    expect(noteName(23)).toBe("B0");
    expect(noteName(0)).toBe("C-1");
  });
});

describe("the live tracker (the code behind LivePitch)", () => {
  const RATE = 48_000;
  const HOP = 0.01;
  const tracker = (options: { minHz?: number } = {}) =>
    createLiveTracker({ sampleRate: RATE, minHz: options.minHz ?? 30, maxHz: 2000, hop: HOP, minClarity: 0.8, a4: 440, floor: 10 ** (-55 / 20) });
  /** The readings for `samples`: reading k is made at `(k + 1) * HOP` seconds. */
  const run = (samples: Float32Array, t = tracker()) => t.push(samples);

  for (const [name, hz] of [
    ["E1", 41.203],
    ["E2", 82.407],
    ["A4", 440],
    ["C6", 1046.502],
  ] as const) {
    test(`a held ${name} (plucked, starts at 0.2 s) settles and then never flickers`, () => {
      const minHz = hz < 60 ? 30 : 70;
      const readings = run(after(0.2, RATE, pluck(hz, 1.5, RATE, 4)), tracker({ minHz }));
      const expected = noteFromHz(hz);
      const settled = readings.findIndex((r) => r.voiced && r.note === expected.note && Math.abs(r.cents! - expected.cents) < 2);
      const settleTime = (settled + 1) * HOP - 0.2;
      const rest = readings.slice(settled, settled + 40); // 0.4 s of the held note, while the string still sounds
      const cents = rest.map((r) => r.cents!);
      console.info(
        `live ${name} ${hz} Hz (window ${((2.25 / minHz) * 1000).toFixed(0)} ms): settled ${(settleTime * 1000).toFixed(0)} ms after the onset, then ${rest.length} readings, ` +
          `note changes ${rest.filter((r, i) => i > 0 && r.note !== rest[i - 1].note).length}, unvoiced ${rest.filter((r) => !r.voiced).length}, cents spread ${(Math.max(...cents) - Math.min(...cents)).toFixed(3)}`,
      );
      expect(settled).toBeGreaterThan(-1);
      expect(settleTime).toBeLessThan((2.25 / minHz) * 1.6 + 0.05);
      expect(rest.every((r) => r.voiced && r.note === expected.note)).toBe(true);
      expect(Math.max(...cents) - Math.min(...cents)).toBeLessThan(1);
    });
  }

  test("silence is unvoiced with null fields, and a note followed by silence goes silent within window + 60 ms", () => {
    const quiet = run(new Float32Array(RATE));
    expect(quiet.every((r) => !r.voiced && r.hz === null && r.note === null && r.cents === null && r.midi === null)).toBe(true);
    const readings = run(after(0, RATE, new Float32Array([...sine(220, 0.5, RATE), ...new Float32Array(RATE)])));
    const ended = readings.findIndex((r, i) => i > 40 && !r.voiced);
    expect((ended + 1) * HOP - 0.5).toBeLessThan(2.25 / 30 + 0.06 + 0.03);
    expect(readings.slice(ended).every((r) => !r.voiced)).toBe(true);
  });

  test("`hold` sets how long the last reading stays after the sound stops (default 0.06 s)", () => {
    const sound = Float32Array.from([...sine(220, 0.5, RATE), ...new Float32Array(RATE * 2)]);
    const withHold = (hold?: number) =>
      createLiveTracker({
        sampleRate: RATE,
        minHz: 30,
        maxHz: 2000,
        hop: HOP,
        minClarity: 0.8,
        a4: 440,
        floor: 10 ** (-55 / 20),
        ...(hold === undefined ? {} : { hold }),
      });
    /** Seconds after the sound stops until the first reading that is not voiced. */
    const endedAfter = (readings: PitchReading[]) => (readings.findIndex((r, i) => i > 40 && !r.voiced) + 1) * HOP - 0.5;
    const none = run(sound, withHold(0));
    const normal = run(sound, withHold());
    const same = run(sound, withHold(0.06));
    const long = run(sound, withHold(1));
    console.info(
      `hold: the reading ends ${(endedAfter(none) * 1000).toFixed(0)} ms (hold 0), ${(endedAfter(normal) * 1000).toFixed(0)} ms (default), ${(endedAfter(long) * 1000).toFixed(0)} ms (hold 1) after the sound stops`,
    );
    expect(same.map((r) => r.hz)).toEqual(normal.map((r) => r.hz)); // the default is 0.06
    expect(endedAfter(none)).toBeLessThan(endedAfter(normal));
    expect(endedAfter(normal) - endedAfter(none)).toBeGreaterThan(0.04);
    expect(endedAfter(long) - endedAfter(normal)).toBeGreaterThan(0.9);
    expect(endedAfter(long) - endedAfter(normal)).toBeLessThan(1.1);
    // while held, the note stays; afterwards it is silent for good
    const heldRange = long.slice(Math.round(0.5 / HOP) + 10, Math.round(1.4 / HOP));
    expect(heldRange.every((r) => r.voiced && r.note === "A3")).toBe(true);
    expect(long.slice(Math.round(1.7 / HOP)).every((r) => !r.voiced)).toBe(true);
  });

  test("a reading narrows on `voiced`", () => {
    const r: PitchReading = run(sine(220, 0.5, RATE)).at(-1)!;
    if (r.voiced) {
      expectTypeOf(r.note).toEqualTypeOf<string>();
      expectTypeOf(r.hz).toEqualTypeOf<number>();
      expectTypeOf(r.cents).toEqualTypeOf<number>();
      expectTypeOf(r.midi).toEqualTypeOf<number>();
    } else {
      expectTypeOf(r.note).toEqualTypeOf<null>();
      expectTypeOf(r.hz).toEqualTypeOf<null>();
    }
    expect(r.voiced).toBe(true);
  });

  test("a change to another note is followed after 3 agreeing frames, an octave glitch of one frame is not", () => {
    const a = sine(220, 1, RATE);
    const b = sine(330, 1, RATE);
    const readings = run(Float32Array.from([...a, ...b]));
    const first = readings.slice(30, 95);
    expect(first.every((r) => r.note === "A3")).toBe(true);
    const switched = readings.findIndex((r, i) => i > 100 && r.note === "E4");
    expect((switched + 1) * HOP - 1).toBeLessThan(0.2);
    // a glitch: one frame's worth of an octave-up tone cannot move a steady reading (feed the detector's view directly through a tone with a 10 ms burst)
    const burst = Float32Array.from(sine(220, 2, RATE));
    burst.set(sine(440, 0.012, RATE), 48_000);
    const glitched = run(burst).slice(30);
    expect(glitched.every((r) => r.voiced && r.note === "A3")).toBe(true);
  });

  test("a tone right at the edge between two note names keeps one name", () => {
    const edge = 440 * 2 ** (50 / 1200); // halfway between A4 and A#4
    const wobble = new Float32Array(RATE * 2);
    let phase = 0;
    for (let i = 0; i < wobble.length; i++) {
      phase += (2 * Math.PI * edge * 2 ** ((8 * Math.sin((2 * Math.PI * 3 * i) / RATE)) / 1200)) / RATE;
      wobble[i] = 0.5 * Math.sin(phase);
    }
    const readings = run(wobble).slice(30);
    const names = new Set(readings.map((r) => r.note));
    expect(names.size).toBe(1);
  });

  test("push accepts any chunk size and gives the same readings", () => {
    const x = pluck(147, 1, RATE, 9);
    const whole = run(x);
    const t = tracker();
    const chunked: PitchReading[] = [];
    for (let i = 0; i < x.length; i += 333) chunked.push(...t.push(x.subarray(i, i + 333)));
    expect(chunked.length).toBe(whole.length);
    expect(chunked.map((r) => r.hz)).toEqual(whole.map((r) => r.hz));
  });
});
