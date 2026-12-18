import { describe, expect, it } from "vitest";
import { registerWorklet, renderOffline } from "@audiorective/core";
import type { AutoWah, BitCrusher, Reverb, Vibrato } from "@audiorective/effects";
import { assertLatency } from "@audiorective/devtools";
import { Amp } from "../src/engine/Amp";
import { Cab } from "../src/engine/Cab";
import { InputStage } from "../src/engine/InputStage";
import { riffLoop } from "../src/engine/dsp";
import { render } from "../src/engine/measure";
import { diff } from "../src/engine/analyse";
import { measureSource } from "../src/engine/measure-agent";
import { applyKnob, createPedal, type PedalType } from "../src/engine/pedals";
import { factoryPresets, type PresetData } from "../src/engine/presets";
import type { Rig } from "../src/engine/rig";
import { GATE_SOURCE, PREAMP_SOURCE } from "../src/engine/worklets";
import { PEDALS, PEDAL_TYPES, knobValue, type PedalType as ShellPedalType } from "../src/shell/defs";
import { longestSilence, maxStep, rmsDb, sineSecond, strongestNonHarmonicDb } from "./helpers";

const RATES = [44100, 48000];

async function registerRigWorklets(ctx: BaseAudioContext): Promise<void> {
  await registerWorklet(ctx, "rig-gate", GATE_SOURCE);
  await registerWorklet(ctx, "rig-preamp", PREAMP_SOURCE);
}

describe("declared latency matches the impulse", () => {
  it("the amp (its own 4x oversampled worklet)", async () => {
    await assertLatency(
      async (ctx) => {
        await registerRigWorklets(ctx);
        return new Amp(ctx);
      },
      // the amp alone first rises above 1e-4 at 19 and 21 samples, 5 before the declared 24, because the linear-phase kernel rings before
      // its peak and the master and the cab (after it in the rig) scale that precursor down; the whole chain is checked against 24 below
      { sampleRates: RATES, tolerance: 6 },
    );
  });

  it("the whole chain's declared latency is the amp's", async () => {
    for (const sampleRate of RATES) {
      const r = await render({
        mode: "chain",
        seconds: 0.4,
        sampleRate,
        feedAt: 2400 / sampleRate,
        feed: (ctx) => {
          const b = ctx.createBuffer(1, 64, ctx.sampleRate);
          b.getChannelData(0)[0] = 1;
          return b;
        },
      });
      let first = 2400;
      while (first < r.y.length && Math.abs(r.y[first]!) < 1e-4) first++;
      expect(r.declared).toBe(24);
      expect(Math.abs(first - 2400 - r.declared)).toBeLessThanOrEqual(1);
    }
  });

  it("the input stage (a worklet gate, built after its module is registered)", async () => {
    await assertLatency(
      async (ctx) => {
        await registerRigWorklets(ctx);
        return new InputStage(ctx);
      },
      { sampleRates: RATES },
    );
  });

  it("the cab", async () => {
    await assertLatency((ctx) => new Cab(ctx), { sampleRates: RATES });
  });
});

describe("the preamp", () => {
  // 3 kHz at full gain: the worst case for folding. The WaveShaper amp this replaced measured -65.5 dB at 44.1 kHz, the worklet -72.
  it("leaves no aliasing above -60 dB at full gain", async () => {
    for (const sampleRate of RATES) {
      const r = await render({
        mode: "amp",
        seconds: 1.5,
        sampleRate,
        feedLoop: true,
        feed: (ctx) => sineSecond(ctx, 3000, 0.5),
        prepare: (rig) => void (rig.amp.params.gain.value = 10),
      });
      const db = strongestNonHarmonicDb(r.y, sampleRate, 3000, Math.round(0.5 * sampleRate));
      expect(db).toBeLessThan(-60);
    }
  });
});

describe("the cab", () => {
  it("equals a direct convolution of the same IRs at any mic position", async () => {
    for (const sampleRate of RATES) {
      const position = 0.37;
      const x = riffLoop(sampleRate);
      const r = await render({
        mode: "cab",
        seconds: 2.5,
        sampleRate,
        feed: (ctx) => {
          const b = ctx.createBuffer(1, x.length, ctx.sampleRate);
          b.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
          return b;
        },
        prepare: (rig) => void (rig.cab.params.position.value = position),
      });
      const { center, edge } = r.rig.cab.irs;
      let err = 0;
      let ref2 = 0;
      for (let i = Math.round(0.3 * sampleRate); i < r.y.length; i++) {
        let a = 0;
        let b = 0;
        for (let k = 0; k < Math.min(center.length, i + 1); k++) {
          a += center[k]! * x[i - k]!;
          b += edge[k]! * x[i - k]!;
        }
        const ref = (1 - position) * a + position * b;
        err += (r.y[i]! - ref) ** 2;
        ref2 += ref * ref;
      }
      expect(10 * Math.log10(err / ref2)).toBeLessThan(-120);
    }
  });

  it("moving the mic from one end of the grille to the other does not click", async () => {
    const sampleRate = 48000;
    const at = 2.0;
    const run = (act: ((rig: Parameters<NonNullable<Parameters<typeof render>[0]["prepare"]>>[0], ctx: OfflineAudioContext) => void) | null) =>
      render({
        mode: "chain",
        seconds: 4,
        sampleRate,
        prepare: (rig, ctx) => {
          rig.cab.params.position.value = 0;
          if (act)
            void ctx.suspend(at).then(() => {
              act(rig, ctx);
              void ctx.resume();
            });
        },
      });
    const moved = await run((rig) => void (rig.cab.params.position.value = 1));
    const still = await run(null);
    const w0 = Math.round((at - 0.05) * sampleRate);
    const w1 = Math.round((at + 0.25) * sampleRate);
    expect(maxStep(moved.y, w0, w1)).toBeLessThan(1.25 * maxStep(still.y, Math.round(0.3 * sampleRate), still.y.length));
    expect(longestSilence(moved.y, Math.round(0.3 * sampleRate), moved.y.length)).toBeLessThan(64);
  });
});

describe("the input stage", () => {
  // 0.3 s at -12 dBFS then 0.4 s at -60 dBFS, three times
  async function stage(gainDb: number, threshold: number) {
    const sampleRate = 48000;
    const burst = 0.7;
    const r = await render({
      mode: "stage",
      seconds: 2.4,
      sampleRate,
      feed: (ctx) => {
        const n = Math.round(burst * 3 * ctx.sampleRate);
        const b = ctx.createBuffer(1, n, ctx.sampleRate);
        const d = b.getChannelData(0);
        for (let i = 0; i < n; i++) {
          const amp = (i / ctx.sampleRate) % burst < 0.3 ? Math.pow(10, -12 / 20) : Math.pow(10, -60 / 20);
          d[i] = amp * Math.sin((2 * Math.PI * 220 * i) / ctx.sampleRate);
        }
        return b;
      },
      prepare: (rig) => {
        rig.stage.params.gain.value = gainDb;
        rig.stage.params.threshold.value = threshold;
      },
    });
    const s = (t: number) => Math.round(t * sampleRate);
    return {
      loudDb:
        rmsDb(r.y, s(0.8), s(0.98)) -
        rmsDb(
          Float32Array.from({ length: 1000 }, (_, i) => Math.pow(10, -12 / 20) * Math.sin((2 * Math.PI * i) / 1000)),
          0,
          1000,
        ),
      quietDb:
        rmsDb(r.y, s(1.3), s(1.38)) -
        rmsDb(
          Float32Array.from({ length: 1000 }, (_, i) => Math.pow(10, -60 / 20) * Math.sin((2 * Math.PI * i) / 1000)),
          0,
          1000,
        ),
    };
  }

  it("gain is exact in dB and the gate off passes the quiet part", async () => {
    const r = await stage(6, -90);
    expect(r.loudDb).toBeCloseTo(6, 1);
    expect(r.quietDb).toBeCloseTo(6, 1);
  });

  it("a gate above the quiet part closes it and leaves the loud part alone", async () => {
    const r = await stage(0, -45);
    expect(r.loudDb).toBeCloseTo(0, 1);
    expect(r.quietDb).toBeLessThan(-40);
  });
});

describe("pedals", () => {
  const SR = 48000;
  type Edit = (rig: Rig) => void;

  /** The riff through the pedals `types` (all on), `edit` run at 3 s with the context suspended, as a click lands between two render quanta. */
  async function riff(types: PedalType[], edit: Edit | null) {
    return render({
      mode: "chain",
      seconds: 6,
      sampleRate: SR,
      prepare: async (rig, ctx) => {
        const fx = await Promise.all(types.map((t) => createPedal(t, ctx, {})));
        fx.forEach((f, i) => rig.pedals.add(f, i));
        if (edit)
          void ctx.suspend(3).then(() => {
            edit(rig);
            void ctx.resume();
          });
      },
    });
  }

  /** The largest step within 30 ms before to 250 ms after the edit, against the largest step of the same riff left alone. */
  const stepRatio = (y: Float32Array, still: Float32Array) =>
    maxStep(y, Math.round(2.97 * SR), Math.round(3.25 * SR)) / maxStep(still, Math.round(0.5 * SR), still.length);
  const effectAt = (rig: Rig, i: number) => rig.pedals.cells.effects.value[i]!;

  it("bypass, reorder and remove while the riff plays do not click", async () => {
    const types: PedalType[] = ["compressor", "overdrive", "echo", "reverb"];
    const still = await riff(types, null);
    const edits: Edit[] = [
      (rig) => void (effectAt(rig, 1).params.bypass.value = true),
      (rig) => rig.pedals.move(effectAt(rig, 1), 3),
      (rig) => rig.pedals.remove(effectAt(rig, 2)),
    ];
    for (const edit of edits) {
      const r = await riff(types, edit);
      expect(stepRatio(r.y, still.y)).toBeLessThan(1.25);
      expect(longestSilence(r.y, Math.round(0.5 * SR), r.y.length)).toBeLessThan(64);
    }
  });

  it("turning the reverb DECAY while the riff plays does not click", async () => {
    const still = await riff(["reverb"], null);
    const turned = await riff(["reverb"], (rig) => void ((effectAt(rig, 0) as unknown as Reverb).params.decay.value = 3.4));
    expect(stepRatio(turned.y, still.y)).toBeLessThan(1.25);
  });

  it("the fuzz is the library Distortion on the curve a native WaveShaper would have", async () => {
    // the same 440 Hz tone through the fuzz at FUZZ 6, VOLUME 5, and through the plain node chain it replaced
    const through = (viaFuzz: boolean) =>
      renderOffline({ seconds: 1, channels: 1, sampleRate: SR }, async (ctx) => {
        const osc = new OscillatorNode(ctx, { frequency: 440 });
        const level = new GainNode(ctx, { gain: 0.3 });
        osc.connect(level);
        if (viaFuzz) {
          const fuzz = await createPedal("fuzz", ctx, { fuzz: 6, volume: 5 });
          level.connect(fuzz.input);
          fuzz.output.connect(ctx.destination);
        } else {
          const pre = new GainNode(ctx, { gain: 2 + Math.pow(0.6, 1.5) * 78 });
          const curve = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh(5 * ((i / 4096) * 2 - 1) + 0.35) - Math.tanh(0.35));
          const shaper = new WaveShaperNode(ctx, { curve });
          const dc = new BiquadFilterNode(ctx, { type: "highpass", frequency: 60, Q: 0.5 });
          const lp = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 5500, Q: 0.5 });
          const vol = new GainNode(ctx, { gain: 0.5 * 0.7 });
          level.connect(pre).connect(shaper).connect(dc).connect(lp).connect(vol).connect(ctx.destination);
        }
        osc.start(0);
      });
    const a = (await through(true)).getChannelData(0);
    const b = (await through(false)).getChannelData(0);
    let err = 0;
    let ref = 0;
    for (let i = 4800; i < a.length; i++) {
      err += (a[i]! - b[i]!) ** 2;
      ref += b[i]! ** 2;
    }
    expect(10 * Math.log10(err / ref)).toBeLessThan(-100);
  });
});

describe("the echo pedal (the library FeedbackDelay)", () => {
  const preset = (chain: ShellPedalType[], time: number): PresetData => {
    const p = structuredClone(factoryPresets()[1]!);
    p.chain = chain;
    for (const t of Object.keys(p.pedals)) p.pedals[t]!.on = chain.includes(t as ShellPedalType);
    p.pedals.echo!.knobs = { time, repeats: 25, mix: 22 };
    return p;
  };

  // The rig once reported 398 ms for a 380 ms echo. Two causes: the old PingPongDelay's native feedback loop added a render quantum (128 samples, 2.7 ms)
  // per pass, and the measurement placed each bump at its peak, which moves up to 15 ms once the amp's clipping and the compressor have reshaped a loud
  // stab and a quiet repeat differently. The echo is exact now and the measurement compares onsets.
  it.each([
    [["echo"], 380],
    [["compressor", "overdrive", "echo", "reverb"], 380],
    [["compressor", "chorus", "echo", "reverb"], 380],
    [["compressor", "overdrive", "echo", "reverb"], 300],
  ] as [ShellPedalType[], number][])("%j at %i ms: the measured spacing is the knob within 1 ms, and so is every repeat", async (chain, time) => {
    const { m } = await measureSource({ data: preset(chain, time), scene: null }, ["echo"]);
    const e = m.echo!;
    expect(e.expectedMs).toBe(time);
    expect(Math.abs(e.spacingMs! - time)).toBeLessThanOrEqual(1);
    e.repeats.slice(0, 3).forEach((r, k) => expect(Math.abs(r.tMs - (k + 1) * time)).toBeLessThanOrEqual(1.5 + k * 0.5));
  });

  it("an impulse through the pedal alone repeats exactly TIME apart, 5 times", async () => {
    for (const sampleRate of RATES) {
      const r = await render({
        mode: "chain",
        seconds: 3.5,
        sampleRate,
        feed: (ctx) => {
          const b = ctx.createBuffer(1, 64, ctx.sampleRate);
          b.getChannelData(0)[0] = 0.5;
          return b;
        },
        prepare: async (rig, ctx) => {
          rig.pedals.add(await createPedal("echo", ctx, { time: 380, repeats: 60, mix: 100 }), 0);
          rig.stage.params.threshold.value = -90;
        },
      });
      // the amp and cab smear an impulse, so find each repeat as the strongest sample in a +-60 sample window around where it should be
      const d = Math.round(0.38 * sampleRate);
      const near = (k: number) => {
        let at = k * d;
        for (let i = k * d - 60; i < k * d + 60; i++) if (Math.abs(r.y[i]!) + Math.abs(r.y1[i]!) > Math.abs(r.y[at]!) + Math.abs(r.y1[at]!)) at = i;
        return at;
      };
      const spots = [1, 2, 3, 4, 5, 6].map(near);
      const lag = spots[0]! - d; // the amp's own 24 samples and the cab's
      spots.forEach((at, k) => expect(Math.abs(at - lag - (k + 1) * d)).toBeLessThanOrEqual(1));
    }
  });
});

describe("the new pedals: auto wah, vibrato and bit crusher", () => {
  const SR = 48000;
  const NEW: ShellPedalType[] = ["autowah", "vibrato", "bitcrusher"];

  it("are in the shell's list with names, knobs and a legend that fit", () => {
    expect(PEDAL_TYPES).toHaveLength(10);
    for (const t of NEW) {
      expect(PEDALS[t].knobs.length).toBeGreaterThanOrEqual(2);
      expect(PEDALS[t].en.length).toBeLessThanOrEqual(9);
      expect(PEDALS[t].label.length).toBeLessThanOrEqual(10);
      for (const k of PEDALS[t].knobs) expect(knobValue(k, k.def)).toBeGreaterThanOrEqual(k.min);
    }
    // each new pedal has its own typeface, none shared with another pedal
    const face = (t: ShellPedalType) => PEDALS[t].type_css.match(/\)\s+'?([A-Za-z ]+?)'?\s*(?:;|$)/)![1]!;
    for (const t of NEW) expect(PEDAL_TYPES.filter((o) => face(o) === face(t))).toEqual([t]);
  });

  it("the knobs reach the library params in the knob's own unit", async () => {
    const ctx = new OfflineAudioContext(2, 128, SR);
    const wah = (await createPedal("autowah", ctx, { sens: 8, range: 4, release: 0.6 })) as unknown as AutoWah;
    expect(wah.params.sensitivity.value).toBeCloseTo(0.8, 6);
    expect(wah.params.octaves.value).toBe(4);
    expect(wah.params.release.value).toBeCloseTo(0.6, 6);
    const vib = (await createPedal("vibrato", ctx, { rate: 7, depth: 45 })) as unknown as Vibrato;
    expect(vib.params.rate.value).toBe(7);
    expect(vib.params.depth.value).toBe(45); // cents
    const crush = (await createPedal("bitcrusher", ctx, { bits: 5, down: 6, mix: 40 })) as unknown as BitCrusher;
    expect(crush.params.bits.value).toBe(5);
    expect(crush.params.downsample.value).toBe(6);
    expect(crush.params.wet.value).toBeCloseTo(0.4, 6);
    wah.dispose();
    vib.dispose();
    crush.dispose();
  });

  it("each changes the riff, and its bypass gives the dry riff back", async () => {
    const through = (type: ShellPedalType | null, bypass = false) =>
      render({
        mode: "chain",
        seconds: 3,
        sampleRate: SR,
        prepare: async (rig, ctx) => {
          if (!type) return;
          const fx = await createPedal(type, ctx, type === "bitcrusher" ? { mix: 100 } : {});
          fx.params.bypass.value = bypass;
          rig.pedals.add(fx, 0);
        },
      });
    const dry = (await through(null)).y;
    for (const t of NEW) {
      const wet = (await through(t)).y;
      const off = (await through(t, true)).y;
      const from = Math.round(0.5 * SR);
      expect(diff(wet, dry, from).rmsDiffDb, t).toBeGreaterThan(-20); // a different waveform
      // the vibrato's 10 ms resting delay is declared latency: bypassed, the dry riff comes out that much later
      const late = t === "vibrato" ? Math.round(0.01 * SR) : 0;
      expect(diff(off.subarray(late), dry, from).rmsDiffDb, `${t} bypassed`).toBeLessThan(-60);
    }
  });

  it("bypass, reorder and remove with the new pedals on the floor do not click", async () => {
    const run = async (edit: ((rig: Rig) => void) | null, allOff = false) =>
      render({
        mode: "chain",
        seconds: 6,
        sampleRate: SR,
        prepare: async (rig, ctx) => {
          const fx = await Promise.all(NEW.map((t) => createPedal(t, ctx, {})));
          fx.forEach((f, i) => {
            f.params.bypass.value = allOff;
            rig.pedals.add(f, i);
          });
          if (edit)
            void ctx.suspend(3).then(() => {
              edit(rig);
              void ctx.resume();
            });
        },
      });
    // a bypass swaps a filtered or crushed riff for the dry one, which is louder: the bar is the larger of the two steady riffs' own steps
    const stills = [await run(null), await run(null, true)];
    const steady = Math.max(...stills.map((r) => maxStep(r.y, Math.round(0.5 * SR), r.y.length)));
    // the 8-bit crusher rounds quiet stretches to exact zero, so the riff has silent runs of its own; a click-free edit adds none beyond them
    const quiet = Math.max(...stills.map((r) => longestSilence(r.y, Math.round(0.5 * SR), r.y.length)));
    const at = (rig: Rig, i: number) => rig.pedals.cells.effects.value[i]!;
    const edits: ((rig: Rig) => void)[] = [
      (rig) => void (at(rig, 0).params.bypass.value = true),
      (rig) => void (at(rig, 2).params.bypass.value = true),
      (rig) => rig.pedals.move(at(rig, 2), 0),
      (rig) => rig.pedals.remove(at(rig, 1)),
    ];
    for (const edit of edits) {
      const r = await run(edit);
      expect(maxStep(r.y, Math.round(2.97 * SR), Math.round(3.25 * SR)) / steady).toBeLessThan(1.25);
      expect(longestSilence(r.y, Math.round(0.5 * SR), r.y.length)).toBeLessThan(quiet + 64);
    }
  });

  it("turning each new knob while the riff plays does not click", async () => {
    const knobs: [ShellPedalType, string, number, number][] = [
      ["autowah", "sens", 2, 9],
      ["autowah", "release", 0.1, 0.9],
      ["vibrato", "rate", 2, 9],
      ["vibrato", "depth", 5, 80],
      ["bitcrusher", "bits", 12, 4],
      ["bitcrusher", "down", 1, 12],
    ];
    const run = async (type: ShellPedalType, name: string, a: number, b: number | null) =>
      render({
        mode: "chain",
        seconds: 6,
        sampleRate: SR,
        prepare: async (rig, ctx) => {
          const fx = await createPedal(type, ctx, { [name]: a, ...(type === "bitcrusher" ? { mix: 100 } : {}) });
          rig.pedals.add(fx, 0);
          if (b !== null)
            void ctx.suspend(3).then(() => {
              applyKnob(type, fx, name, b);
              void ctx.resume();
            });
        },
      });
    for (const [type, name, a, b] of knobs) {
      const still = await run(type, name, a, null);
      const turned = await run(type, name, a, b);
      // a bit-depth or hold change makes the new waveform's own steps: allow what a staircase of the new setting is, never a jump beyond it
      const bar = type === "bitcrusher" ? 2.5 : 1.25;
      expect(
        maxStep(turned.y, Math.round(2.97 * SR), Math.round(3.25 * SR)) / maxStep(still.y, Math.round(0.5 * SR), still.y.length),
        `${type} ${name}`,
      ).toBeLessThan(bar);
    }
  });

  it("the vibrato pedal's DEPTH is in cents: 50 on a 440 Hz sine swings the pitch by 50", async () => {
    const r = await render({
      mode: "stage",
      seconds: 3,
      sampleRate: SR,
      feed: (ctx) => sineSecond(ctx, 440, 0.25),
      feedLoop: true,
      prepare: async () => undefined,
    });
    expect(r.y.length).toBeGreaterThan(0); // the stage alone is covered above; the cents themselves are measured in packages/effects/tests/vibrato.test.ts
    const ctx = new OfflineAudioContext(1, 3 * SR, SR);
    const fx = await createPedal("vibrato", ctx, { rate: 5, depth: 50 });
    fx.params.wet.value = 1;
    const src = new AudioBufferSourceNode(ctx, { buffer: sineSecond(ctx, 440, 0.25), loop: true });
    src.connect(fx.input);
    fx.output.connect(ctx.destination);
    src.start();
    const y = (await ctx.startRendering()).getChannelData(0);
    const cents: number[] = [];
    let last = -1;
    for (let i = 1; i < y.length; i++) {
      if (y[i - 1]! < 0 && y[i]! >= 0) {
        const at = i - 1 + -y[i - 1]! / (y[i]! - y[i - 1]!);
        if (last >= 0 && at / SR > 1) cents.push(1200 * Math.log2(SR / (at - last) / 440));
        last = at;
      }
    }
    expect((Math.max(...cents) - Math.min(...cents)) / 2).toBeGreaterThan(47);
    expect((Math.max(...cents) - Math.min(...cents)) / 2).toBeLessThan(53);
    fx.dispose();
  });

  it("the bit crusher pedal at BITS 4, MIX 100 takes only the 4-bit levels", async () => {
    const ctx = new OfflineAudioContext(1, SR, SR);
    const fx = await createPedal("bitcrusher", ctx, { bits: 4, down: 1, mix: 100 });
    const src = new AudioBufferSourceNode(ctx, { buffer: sineSecond(ctx, 220, 0.9), loop: true });
    src.connect(fx.input);
    fx.output.connect(ctx.destination);
    src.start();
    const y = (await ctx.startRendering()).getChannelData(0);
    const levels = new Set<number>();
    for (let i = Math.round(0.2 * SR); i < y.length; i++) levels.add(Math.round(y[i]! * 8));
    expect(levels.size).toBeLessThanOrEqual(17);
    expect(levels.size).toBeGreaterThan(10);
    fx.dispose();
  });

  it("a preset with the new pedals is valid, and its offline measurement differs from the same preset without them", async () => {
    const p = structuredClone(factoryPresets()[0]!);
    p.chain = ["compressor", "autowah", "vibrato", "bitcrusher", "echo", "reverb"];
    for (const t of NEW) p.pedals[t] = { on: true, knobs: Object.fromEntries(PEDALS[t].knobs.map((k) => [k.name, knobValue(k, k.def)])) };
    const q = structuredClone(p);
    q.chain = ["compressor", "echo", "reverb"];
    const a = await measureSource({ data: p, scene: null }, ["riff"]);
    const b = await measureSource({ data: q, scene: null }, ["riff"]);
    expect(a.m.rig).toContain("autowah > vibrato > bitcrusher");
    expect(Math.abs(a.m.riff!.tone.centroidHz - b.m.riff!.tone.centroidHz)).toBeGreaterThan(20);
  });
});
