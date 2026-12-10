import { describe, expect, it } from "vitest";
import { registerWorklet, renderOffline } from "@audiorective/core";
import type { Reverb } from "@audiorective/effects";
import { assertLatency } from "@audiorective/devtools";
import { Amp } from "../src/engine/Amp";
import { Cab } from "../src/engine/Cab";
import { InputStage } from "../src/engine/InputStage";
import { riffLoop } from "../src/engine/dsp";
import { render } from "../src/engine/measure";
import { createPedal, type PedalType } from "../src/engine/pedals";
import type { Rig } from "../src/engine/rig";
import { GATE_SOURCE, PREAMP_SOURCE } from "../src/engine/worklets";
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
