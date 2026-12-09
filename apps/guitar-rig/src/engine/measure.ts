// Offline measurements of the rig, run in the page (`window.exam`). Every number comes from rendered audio.
import { BufferPlayer, defineGraph as defineStandalone, renderOffline, type AudioProcessor } from "@audiorective/core";
import { assertLatency, measureLatency } from "@audiorective/devtools";
import { Amp, type AmpOptions } from "./Amp";
import { Cab } from "./Cab";
import { riffLoop } from "./dsp";
import { buildRig, loadRigWorklets, wireRig, type DefineGraph, type Rig } from "./rig";

type Mode = "chain" | "amp" | "cab" | "stage";

interface Spec {
  mode: Mode;
  seconds: number;
  sampleRate: number;
  amp?: AmpOptions;
  /** The feed signal; started at `feedAt`. Without it the test riff plays from 0. */
  feed?: (ctx: BaseAudioContext) => AudioBuffer;
  feedLoop?: boolean;
  feedAt?: number;
  prepare?: (rig: Rig, ctx: OfflineAudioContext) => void;
}

interface Result {
  y: Float32Array;
  sampleRate: number;
  /** Declared latency from the graph solve: arrival (samples) at the destination. */
  declared: number;
  rig: Rig;
}

async function render(spec: Spec): Promise<Result> {
  let declared = -1;
  let rigOut!: Rig;
  const out = await renderOffline({ seconds: spec.seconds, channels: 2, sampleRate: spec.sampleRate }, async (ctx) => {
    await loadRigWorklets(ctx);
    const rig = buildRig(ctx, { live: false, amp: spec.amp });
    rigOut = rig;
    const dg: DefineGraph = (fn, opts) => defineStandalone(fn, { context: ctx, ...opts }) as never;
    let feed: BufferPlayer | null = null;
    if (spec.feed) {
      feed = new BufferPlayer(ctx, { buffer: spec.feed(ctx), loop: !!spec.feedLoop });
    }
    let handle;
    if (spec.mode === "chain") {
      handle = wireRig(rig, ctx.destination, dg, feed ?? undefined);
      if (!feed) rig.test.setRiff(true, 0);
    } else {
      const target: AudioProcessor = spec.mode === "amp" ? rig.amp : spec.mode === "stage" ? rig.stage : rig.cab;
      handle = dg(() => [
        [feed!, target],
        [target, ctx.destination],
      ]);
    }
    spec.prepare?.(rig, ctx as OfflineAudioContext);
    feed?.start(spec.feedAt ?? 0);
    const snap = handle.snapshot();
    const id = handle.idOf(ctx.destination);
    declared = snap.nodes.find((n) => n.id === id)?.arrival ?? -1;
  });
  return { y: out.getChannelData(0).slice(), sampleRate: spec.sampleRate, declared, rig: rigOut };
}

// ---- latency ---------------------------------------------------------------------------------------------------

function firstAbove(y: Float32Array, from: number, thr: number): number {
  for (let i = from; i < y.length; i++) if (Math.abs(y[i]!) > thr) return i;
  return -1;
}

function peakIndex(y: Float32Array, from: number): number {
  let best = from;
  for (let i = from; i < y.length; i++) if (Math.abs(y[i]!) > Math.abs(y[best]!)) best = i;
  return best;
}

export async function latencyImpulse(sampleRate: number, mode: Mode = "chain", oversample: OverSampleType = "4x", latencyDeclared?: number) {
  const at = 2400; // impulse at sample 2400 so nothing is cut off at the start
  const r = await render({
    mode,
    seconds: 0.4,
    sampleRate,
    amp: { oversample, latency: latencyDeclared },
    feedAt: at / sampleRate,
    feed: (ctx) => {
      const b = ctx.createBuffer(1, 64, ctx.sampleRate);
      b.getChannelData(0)[0] = 1; // a unit impulse, as the devtools measure sends
      return b;
    },
  });
  let max = 0;
  for (const v of r.y) max = Math.max(max, Math.abs(v));
  const first60 = firstAbove(r.y, at, 1e-4); // devtools' rule: first |sample| above 1e-4 (absolute)
  const first40 = firstAbove(r.y, at, max * 1e-3); // and, relative: -60 dB below the peak
  const peak = peakIndex(r.y, 0);
  return {
    sampleRate,
    mode,
    oversample,
    declaredSamples: r.declared,
    impulseAt: at,
    firstArrivalAbs1e4: first60 - at,
    firstArrivalRelMinus60dB: first40 - at,
    peak: peak - at,
    max,
  };
}

// ---- spectrum --------------------------------------------------------------------------------------------------

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

function spectrum(y: Float32Array, start: number, n: number): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let cg = 0;
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / (n - 1);
    const w = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    re[i] = y[start + i]! * w;
    cg += w;
  }
  fft(re, im);
  const mag = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) mag[k] = (2 * Math.hypot(re[k]!, im[k]!)) / cg;
  return mag;
}

export async function aliasing(sampleRate: number, oversample: OverSampleType, gain = 10, f0 = 3000, latencyDeclared?: number) {
  const N = 32768;
  const r = await render({
    mode: "amp",
    seconds: 1.5,
    sampleRate,
    amp: { oversample, latency: latencyDeclared },
    feedLoop: true,
    feed: (ctx) => {
      // an exact whole number of cycles in one second, so the loop has no seam
      const len = ctx.sampleRate;
      const b = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = 0.5 * Math.sin((2 * Math.PI * f0 * i) / ctx.sampleRate);
      return b;
    },
    prepare: (rig) => {
      rig.amp.params.gain.value = gain;
    },
  });
  const start = Math.round(0.5 * sampleRate);
  const mag = spectrum(r.y, start, N);
  const bin = (hz: number) => (hz * N) / sampleRate;
  const f0bin = Math.round(bin(f0));
  let fund = 0;
  for (let k = f0bin - 4; k <= f0bin + 4; k++) fund = Math.max(fund, mag[k]!);
  const guard = 9; // bins either side of a harmonic that count as that harmonic
  const isHarmonic = (k: number): boolean => {
    if (k <= 12) return true; // DC and its skirt
    const h = Math.round(k / bin(f0));
    return h >= 1 && Math.abs(k - h * bin(f0)) <= guard;
  };
  let worst = 0;
  let worstK = 0;
  for (let k = 0; k < mag.length; k++) {
    if (isHarmonic(k)) continue;
    if (mag[k]! > worst) {
      worst = mag[k]!;
      worstK = k;
    }
  }
  const harmonics: Record<string, number> = {};
  for (let h = 1; h * f0 < sampleRate / 2 && h <= 7; h++) {
    let m = 0;
    for (let k = Math.round(bin(h * f0)) - 4; k <= Math.round(bin(h * f0)) + 4; k++) m = Math.max(m, mag[k]!);
    harmonics[`h${h}`] = +(20 * Math.log10(m / fund)).toFixed(1);
  }
  return {
    sampleRate,
    oversample,
    gain,
    fundamentalPeak: fund,
    strongestNonHarmonicHz: +((worstK * sampleRate) / N).toFixed(1),
    strongestNonHarmonicDbRelFundamental: +(20 * Math.log10(worst / fund)).toFixed(1),
    harmonicsDb: harmonics,
  };
}

// ---- cab against an offline convolution -----------------------------------------------------------------------

export async function cabAgainstConvolution(sampleRate: number, position: number, seconds = 2.5) {
  const x = riffLoop(sampleRate);
  const r = await render({
    mode: "cab",
    seconds,
    sampleRate,
    feed: (ctx) => {
      const b = ctx.createBuffer(1, x.length, ctx.sampleRate);
      b.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
      return b;
    },
    prepare: (rig) => {
      rig.cab.params.position.value = position;
    },
  });
  const { center, edge } = r.rig.cab.irs;
  const n = r.y.length;
  const ref = new Float64Array(n);
  const wc = Math.fround(1 - position);
  const we = Math.fround(position);
  for (let i = 0; i < n; i++) {
    let a = 0;
    let b = 0;
    const kmax = Math.min(center.length, i + 1);
    for (let k = 0; k < kmax; k++) {
      const xv = x[i - k]!;
      a += center[k]! * xv;
      b += edge[k]! * xv;
    }
    ref[i] = wc * a + we * b;
  }
  // the knob glides from its default to `position` over ~30 ms after construction; compare from 0.3 s on, and report the head too
  const i0 = Math.round(0.3 * sampleRate);
  const stats = (from: number, to: number) => {
    let e = 0;
    let rr = 0;
    let maxErr = 0;
    let maxRef = 0;
    for (let i = from; i < to; i++) {
      const d = r.y[i]! - ref[i]!;
      e += d * d;
      rr += ref[i]! * ref[i]!;
      maxErr = Math.max(maxErr, Math.abs(d));
      maxRef = Math.max(maxRef, Math.abs(ref[i]!));
    }
    return { rmsDb: +(10 * Math.log10(e / rr)).toFixed(1), peakDb: +(20 * Math.log10(maxErr / maxRef)).toFixed(1), peakRef: maxRef };
  };
  const steady = stats(i0, n);
  const head = stats(0, i0);
  return {
    sampleRate,
    position,
    irLength: center.length,
    seconds,
    errorRmsDb_from0p3s: steady.rmsDb,
    errorPeakDbRelPeak_from0p3s: steady.peakDb,
    errorRmsDb_first0p3s_knobGlide: head.rmsDb,
    peakRef: steady.peakRef,
    declared: r.declared,
  };
}

// ---- changing gear while the riff plays -----------------------------------------------------------------------

function maxStep(y: Float32Array, from: number, to: number): { step: number; at: number } {
  let step = 0;
  let at = from;
  for (let i = Math.max(1, from); i < Math.min(y.length, to); i++) {
    const s = Math.abs(y[i]! - y[i - 1]!);
    if (s > step) {
      step = s;
      at = i;
    }
  }
  return { step, at };
}

function longestSilence(y: Float32Array, from: number, to: number, thr = 1e-4): number {
  let run = 0;
  let best = 0;
  for (let i = from; i < Math.min(y.length, to); i++) {
    if (Math.abs(y[i]!) < thr) {
      run++;
      if (run > best) best = run;
    } else run = 0;
  }
  return best;
}

export async function micMove(sampleRate: number, from: number, to: number, eventAt = 2.0, glideInstant = true) {
  const seconds = 4;
  const sec = (s: number) => Math.round(s * sampleRate);
  const A = await render({
    mode: "chain",
    seconds,
    sampleRate,
    prepare: (rig, ctx) => {
      rig.cab.params.position.value = from;
      void ctx.suspend(eventAt).then(() => {
        rig.cab.params.position.value = to; // a jump from one end of the grille to the other
        void ctx.resume();
      });
    },
  });
  const Bfrom = await render({ mode: "chain", seconds, sampleRate, prepare: (rig) => void (rig.cab.params.position.value = from) });
  const Bto = await render({ mode: "chain", seconds, sampleRate, prepare: (rig) => void (rig.cab.params.position.value = to) });
  const w0 = sec(eventAt) - sec(0.05);
  const w1 = sec(eventAt) + sec(0.25);
  const a = maxStep(A.y, w0, w1);
  const bf = maxStep(Bfrom.y, w0, w1);
  const bt = maxStep(Bto.y, w0, w1);
  const l0 = sec(eventAt) - sec(0.03);
  const l1 = sec(eventAt) + sec(0.03);
  const localA = maxStep(A.y, l0, l1);
  const localB = maxStep(Bfrom.y, l0, l1);
  const global = maxStep(Bfrom.y, sec(0.3), Bfrom.y.length);
  return {
    sampleRate,
    from,
    to,
    eventAt,
    windowMs: [-50, 250],
    maxStepWithEventPlusMinus30ms: +localA.step.toFixed(5),
    maxStepUntouchedPlusMinus30ms: +localB.step.toFixed(5),
    maxStepWithEvent: +a.step.toFixed(5),
    maxStepSameWindowUntouchedFrom: +bf.step.toFixed(5),
    maxStepSameWindowUntouchedTo: +bt.step.toFixed(5),
    maxStepWholeUntouchedRender: +global.step.toFixed(5),
    longestSilenceSamplesInWindowWithEvent: longestSilence(A.y, w0, w1),
    longestSilenceSamplesWholeRenderWithEvent: longestSilence(A.y, sec(0.3), A.y.length),
    peak: A.y.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
    glideInstant,
  };
}

// ---- devtools: each processor's declaration against its own impulse -------------------------------------------

export async function devtoolsLatency() {
  const out: Record<string, unknown> = {};
  const reports: Record<string, () => Promise<unknown>> = {
    amp4x: () => measureLatency((ctx) => new Amp(ctx), { sampleRates: [44100, 48000] }),
    amp2x: () => measureLatency((ctx) => new Amp(ctx, { oversample: "2x" }), { sampleRates: [44100, 48000] }),
    ampNone: () => measureLatency((ctx) => new Amp(ctx, { oversample: "none" }), { sampleRates: [44100, 48000] }),
    cab: () => measureLatency((ctx) => new Cab(ctx), { sampleRates: [44100, 48000] }),
  };
  for (const [k, fn] of Object.entries(reports)) {
    try {
      out[k] = await fn();
    } catch (e) {
      out[k] = String(e);
    }
  }
  return out;
}

export async function assertAmp() {
  try {
    await assertLatency((ctx) => new Amp(ctx), { sampleRates: [44100, 48000] });
    return "ok";
  } catch (e) {
    return String(e);
  }
}

export const exam = { stageTest, cabDebug, render, latencyImpulse, aliasing, cabAgainstConvolution, micMove, devtoolsLatency, assertAmp };

export async function cabDebug(sampleRate: number, position: number) {
  const x = riffLoop(sampleRate);
  const r = await render({
    mode: "cab",
    seconds: 1.5,
    sampleRate,
    feed: (ctx) => {
      const b = ctx.createBuffer(1, x.length, ctx.sampleRate);
      b.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
      return b;
    },
    prepare: (rig) => {
      rig.cab.params.position.value = position;
    },
  });
  const h = r.rig.cab.irs.center;
  const n = r.y.length;
  const ref = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0;
    for (let k = 0; k < Math.min(h.length, i + 1); k++) a += h[k]! * x[i - k]!;
    ref[i] = a;
  }
  const out: Record<string, number> = {};
  for (let lag = -3; lag <= 3; lag++) {
    let num = 0,
      den = 0,
      e = 0,
      rr = 0;
    for (let i = 10; i < n - 10; i++) {
      num += r.y[i + lag]! * ref[i]!;
      den += ref[i]! * ref[i]!;
    }
    const g = num / den;
    for (let i = 10; i < n - 10; i++) {
      const d = r.y[i + lag]! - g * ref[i]!;
      e += d * d;
      rr += ref[i]! * ref[i]!;
    }
    out[`lag${lag}`] = +(10 * Math.log10(e / rr)).toFixed(1);
    out[`gain${lag}`] = +g.toFixed(4);
  }
  const seg = 4800;
  for (let s0 = 0; s0 + seg <= n; s0 += seg * 2) {
    let e = 0,
      rr = 0;
    for (let i = s0; i < s0 + seg; i++) {
      const d = r.y[i]! - ref[i]!;
      e += d * d;
      rr += ref[i]! * ref[i]!;
    }
    out[`seg${s0}`] = +(10 * Math.log10(e / rr)).toFixed(1);
  }
  return out;
}

// ---- input stage: gain and gate --------------------------------------------------------------------------------

/** 0.3 s loud (-12 dBFS) then 0.4 s quiet (-60 dBFS) tone bursts, three times; gate at `threshold` dBFS, gain in dB. */
export async function stageTest(sampleRate: number, gainDb: number, threshold: number) {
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
        const t = (i / ctx.sampleRate) % burst;
        const amp = t < 0.3 ? Math.pow(10, -12 / 20) : Math.pow(10, -60 / 20);
        d[i] = amp * Math.sin((2 * Math.PI * 220 * i) / ctx.sampleRate);
      }
      return b;
    },
    prepare: (rig) => {
      rig.stage.params.gain.value = gainDb;
      rig.stage.params.threshold.value = threshold;
    },
  });
  const rms = (from: number, to: number) => {
    let e = 0;
    for (let i = from; i < to; i++) e += r.y[i]! * r.y[i]!;
    return Math.sqrt(e / (to - from));
  };
  const sec = (s: number) => Math.round(s * sampleRate);
  // second burst: loud 0.7..1.0 s, quiet 1.0..1.4 s (skip 150 ms after each edge for the gate and gain glides)
  const loud = rms(sec(0.7 + 0.1), sec(1.0 - 0.02));
  const quiet = rms(sec(1.0 + 0.3), sec(1.4 - 0.02));
  const loudIn = Math.pow(10, -12 / 20) / Math.SQRT2;
  const quietIn = Math.pow(10, -60 / 20) / Math.SQRT2;
  const db = (x: number) => +(20 * Math.log10(x)).toFixed(2);
  // largest step across the whole render, against the largest step of the 220 Hz loud sine itself
  let step = 0;
  for (let i = sec(0.2) + 1; i < r.y.length; i++) step = Math.max(step, Math.abs(r.y[i]! - r.y[i - 1]!));
  return {
    sampleRate,
    gainDb,
    threshold,
    loudGainDb: db(loud / loudIn),
    quietGainDb: db(quiet / quietIn),
    maxSampleStep: +step.toFixed(5),
    sineMaxStep: +((Math.pow(10, gainDb / 20) * Math.pow(10, -12 / 20) * 2 * Math.PI * 220) / sampleRate).toFixed(5),
  };
}
