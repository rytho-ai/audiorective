import { describe, expect, test } from "vitest";
import { effect, formatParamValue, fromNormalized, Param, SchedulableParam, toNormalized } from "../src";

describe("toNormalized / fromNormalized", () => {
  test("linear maps min..max onto 0..1 and clamps", () => {
    const spec = { min: 10, max: 20 };
    expect(toNormalized(spec, 10)).toBe(0);
    expect(toNormalized(spec, 15)).toBe(0.5);
    expect(toNormalized(spec, 99)).toBe(1);
    expect(toNormalized(spec, -5)).toBe(0);
    expect(fromNormalized(spec, 0.25)).toBe(12.5);
    expect(fromNormalized(spec, 2)).toBe(20);
    expect(fromNormalized(spec, -1)).toBe(10);
  });

  test("log travels the same ratio per equal distance", () => {
    const spec = { min: 20, max: 20000, scale: "log" as const };
    expect(toNormalized(spec, 20)).toBeCloseTo(0, 12);
    expect(toNormalized(spec, 632.455532)).toBeCloseTo(0.5, 6);
    expect(fromNormalized(spec, 0.5)).toBeCloseTo(632.455532, 4);
    expect(fromNormalized(spec, 1)).toBeCloseTo(20000, 8);
    for (const t of [0, 0.1, 0.37, 0.9, 1]) expect(toNormalized(spec, fromNormalized(spec, t))).toBeCloseTo(t, 10);
  });

  test("the ends are exact, and a dB-style fader taper is a log scale from 0.01 to 1", () => {
    const taper = { min: 0.01, max: 1, scale: "log" as const };
    expect(fromNormalized(taper, 1)).toBe(1);
    expect(fromNormalized(taper, 0)).toBe(0.01);
    for (let n = 0.01; n <= 1; n += 0.01) {
      const gain = 10 ** ((n - 1) * 2); // dj-booth's channel fader curve: 1 is unity, 0.5 is -20 dB
      expect(fromNormalized(taper, n) / gain).toBeCloseTo(1, 12);
      expect(toNormalized(taper, gain)).toBeCloseTo(1 + Math.log10(gain) / 2, 12);
    }
    expect(toNormalized(taper, 0)).toBe(0); // silence reads as the bottom of the fader
  });

  test("step snaps the value, counted from min, and never leaves the range", () => {
    const spec = { min: 0, max: 1, step: 0.1 };
    expect(fromNormalized(spec, 0.33)).toBe(0.3);
    expect(fromNormalized(spec, 0.97)).toBe(1);
    expect(fromNormalized({ min: 1, max: 10, step: 2 }, 1)).toBe(9);
  });

  test("non-finite input gives NaN instead of throwing", () => {
    expect(toNormalized({ min: 0, max: 1 }, NaN)).toBeNaN();
    expect(fromNormalized({ min: 0, max: 1 }, NaN)).toBeNaN();
  });

  test("a log scale without a positive min, and a range that is not finite and increasing, throw", () => {
    expect(() => toNormalized({ min: 0, max: 1, scale: "log" }, 0.5)).toThrow(RangeError);
    expect(() => fromNormalized({ min: -1, max: 1, scale: "log" }, 0.5)).toThrow(/positive min/);
    expect(() => toNormalized({ min: 1, max: 1 }, 1)).toThrow(/finite min below max/);
    expect(() => fromNormalized({ min: 0, max: Infinity }, 0.5)).toThrow(RangeError);
  });
});

describe("Param metadata", () => {
  test("unit, scale, defaultValue and kind come from the options", () => {
    const cutoff = new Param<number>({ default: 1000, min: 20, max: 20000, unit: "Hz", scale: "log" });
    expect(cutoff.unit).toBe("Hz");
    expect(cutoff.scale).toBe("log");
    expect(cutoff.defaultValue).toBe(1000);
    expect(cutoff.kind).toBe("number");
    expect(new Param<number>({ default: 1 }).scale).toBe("linear");
    expect(new Param<number>({ default: 1 }).unit).toBeUndefined();
    expect(new Param<string>({ default: "a", choices: ["a", "b"] }).kind).toBe("choice");
    expect(new Param<boolean>({ default: false }).kind).toBe("toggle");
    expect(new Param<string>({ default: "free text" }).kind).toBe("other");
    expect(new Param<number[]>({ default: [] }).kind).toBe("other");
  });

  test("scale log without a positive min throws at construction", () => {
    expect(() => new Param<number>({ default: 1, scale: "log" })).toThrow(/Param scale "log" needs a positive min/);
    expect(() => new Param<number>({ default: 1, min: 0, max: 10, scale: "log" })).toThrow(RangeError);
    expect(() => new Param<number>({ default: 1, min: -1, max: 10, scale: "log" })).toThrow(RangeError);
  });

  test("defaultValue stays the option when bind.get seeded another value, and reset() returns to it", () => {
    let external = 7;
    const p = new Param<number>({ default: 3, bind: { get: () => external, set: (v) => (external = v) } });
    expect(p.value).toBe(7);
    p.reset();
    expect(p.value).toBe(3);
    expect(external).toBe(3);
  });

  test("writes outside min and max are still stored; only choices and validate refuse", () => {
    const p = new Param<number>({ default: 1, min: 0, max: 2 });
    p.value = 50;
    expect(p.value).toBe(50);
  });
});

describe("position", () => {
  test("reads and writes the normalized travel through min, max and scale", () => {
    const lin = new Param<number>({ default: 5, min: 0, max: 10 });
    expect(lin.position).toBe(0.5);
    lin.position = 0.25;
    expect(lin.value).toBe(2.5);
    const log = new Param<number>({ default: 20000, min: 20, max: 20000, scale: "log" });
    expect(log.position).toBeCloseTo(1, 10);
    log.position = 0.5;
    expect(log.value).toBeCloseTo(632.455532, 4);
  });

  test("a value outside the range reads as 0 or 1, and a written position is clamped", () => {
    const p = new Param<number>({ default: 5, min: 0, max: 10 });
    p.value = 50;
    expect(p.position).toBe(1);
    p.position = 7;
    expect(p.value).toBe(10);
    p.position = -7;
    expect(p.value).toBe(0);
  });

  test("a position write honours step", () => {
    const p = new Param<number>({ default: 0, min: 0, max: 10, step: 1 });
    p.position = 0.34;
    expect(p.value).toBe(3);
  });

  test("is tracked: an effect that reads it reruns on a value write", () => {
    const p = new Param<number>({ default: 0, min: 0, max: 10 });
    const seen: number[] = [];
    const stop = effect(() => void seen.push(p.position));
    p.value = 10;
    p.position = 0.5;
    stop();
    expect(seen).toEqual([0, 1, 0.5]);
  });

  test("a position write goes through validate like any write", () => {
    const p = new Param<number>({
      default: 0,
      min: 0,
      max: 10,
      validate: (v) => {
        if (v > 5) throw new RangeError("too big");
      },
    });
    expect(() => (p.position = 1)).toThrow("too big");
    expect(p.value).toBe(0);
  });

  test("without a numeric finite range it reads NaN and a write throws", () => {
    const noRange = new Param<number>({ default: 1 });
    expect(noRange.position).toBeNaN();
    expect(() => (noRange.position = 0.5)).toThrow(/Param position needs a numeric param with a finite min below max/);
    const choice = new Param<string>({ default: "a", choices: ["a", "b"] });
    expect(choice.position).toBeNaN();
    expect(() => (choice.position = 0)).toThrow(RangeError);
    const flat = new Param<number>({ default: 1, min: 1, max: 1 });
    expect(flat.position).toBeNaN();
  });

  test("a position that is not a finite number is refused", () => {
    const p = new Param<number>({ default: 1, min: 0, max: 2 });
    expect(() => (p.position = NaN)).toThrow(/Param position must be a finite number/);
    expect(p.value).toBe(1);
  });

  test("SchedulableParam has it too", () => {
    const ctx = new OfflineAudioContext(1, 128, 44100);
    const gain = new GainNode(ctx);
    const p = new SchedulableParam({ default: 0.5, min: 0, max: 1, unit: "%", audioContext: ctx, audioParam: gain.gain });
    expect(p.position).toBe(0.5);
    p.position = 1;
    expect(gain.gain.value).toBe(1);
    expect(p.format()).toBe("1 %");
    p.reset();
    expect(p.value).toBe(0.5);
    p.dispose();
  });
});

describe("format", () => {
  test("uses display when the param has one", () => {
    const p = new Param<number>({ default: 0.5, unit: "dB", display: (v) => `<${v}>` });
    expect(p.format()).toBe("<0.5>");
    expect(p.format(2)).toBe("<2>");
  });

  test("scales Hz and seconds and keeps three significant digits", () => {
    const hz = new Param<number>({ default: 1200, unit: "Hz" });
    expect(hz.format()).toBe("1.2 kHz");
    expect(hz.format(440)).toBe("440 Hz");
    expect(hz.format(20000)).toBe("20 kHz");
    expect(hz.format(1234.5)).toBe("1.23 kHz");
    const s = new Param<number>({ default: 0.25, unit: "s" });
    expect(s.format()).toBe("250 ms");
    expect(s.format(1.5)).toBe("1.5 s");
    expect(s.format(0.0005)).toBe("0.5 ms");
  });

  test("dB, percent and plain units", () => {
    const db = new Param<number>({ default: -6, unit: "dB" });
    expect(db.format()).toBe("-6 dB");
    expect(db.format(-Infinity)).toBe("-∞ dB");
    expect(db.format(0.04)).toBe("0.04 dB");
    expect(new Param<number>({ default: 50, unit: "%" }).format()).toBe("50 %");
    expect(new Param<number>({ default: 7, unit: "st" }).format()).toBe("7 st");
    expect(new Param<number>({ default: 2.5 }).format()).toBe("2.5");
    expect(new Param<number>({ default: 2.5 }).format(123456)).toBe("123456");
  });

  test("understands the DAW unit words", () => {
    expect(formatParamValue(1200, "hertz")).toBe("1.2 kHz");
    expect(formatParamValue(0.25, "seconds")).toBe("250 ms");
    expect(formatParamValue(-6, "decibel")).toBe("-6 dB");
    expect(formatParamValue(0.5, "normalized")).toBe("50 %");
    expect(formatParamValue(33, "percent")).toBe("33 %");
    expect(formatParamValue(3, "semitones")).toBe("3 st");
    expect(formatParamValue(120, "bpm")).toBe("120 bpm");
  });

  test("choices show as text and toggles as on or off", () => {
    expect(new Param<string>({ default: "saw", choices: ["sine", "saw"] }).format()).toBe("saw");
    const t = new Param<boolean>({ default: true });
    expect(t.format()).toBe("on");
    expect(t.format(false)).toBe("off");
  });
});

describe("check", () => {
  const cutoff = () => new Param<number>({ default: 1000, min: 20, max: 20000 });

  test("accepts a legal value and returns it without writing", () => {
    const p = cutoff();
    expect(p.check(500)).toEqual({ ok: true, value: 500 });
    expect(p.value).toBe(1000);
  });

  test("reports out-of-range and non-finite numbers", () => {
    const p = cutoff();
    expect(p.check(50000)).toEqual({ ok: false, message: "50000 is outside 20 to 20000 (inclusive); nothing is clamped." });
    expect(p.check(-0.1)).toMatchObject({ ok: false, message: expect.stringContaining("-0.1 is outside 20 to 20000") });
    expect(p.check(NaN)).toEqual({ ok: false, message: "NaN is not a finite number; allowed: 20 to 20000 (inclusive)." });
    expect(new Param<number>({ default: 0 }).check(Infinity)).toEqual({
      ok: false,
      message: "Infinity is not a finite number; allowed: any finite number.",
    });
    expect(new Param<number>({ default: 0, min: 1 }).check(0)).toMatchObject({ message: expect.stringContaining("at least 1") });
    expect(new Param<number>({ default: 0, max: 1 }).check(2)).toMatchObject({ message: expect.stringContaining("at most 1") });
  });

  test("reports the wrong type and a value that is not a choice", () => {
    expect(cutoff().check("loud")).toEqual({ ok: false, message: "expected a number, got string." });
    expect(new Param<boolean>({ default: true }).check(1)).toEqual({ ok: false, message: "expected a boolean, got number." });
    const wave = new Param<string>({ default: "sine", choices: ["sine", "saw"] });
    expect(wave.check("saw")).toEqual({ ok: true, value: "saw" });
    expect(wave.check("tri")).toEqual({ ok: false, message: '"tri" is not one of the choices: "sine", "saw".' });
  });

  test("reports what validate throws, and never writes", () => {
    const p = new Param<number>({
      default: 1,
      validate: (v) => {
        if (v === 13) throw new RangeError("unlucky");
      },
    });
    expect(p.check(13)).toEqual({ ok: false, message: "unlucky" });
    expect(p.check(14)).toEqual({ ok: true, value: 14 });
    expect(p.value).toBe(1);
  });

  test("a value check accepts is one the write accepts", () => {
    const p = cutoff();
    const result = p.check(30);
    if (result.ok) p.value = result.value;
    expect(p.value).toBe(30);
  });
});
