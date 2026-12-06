import { CABLE_COLORS, emptyPatch, type PatchData } from "../patch/patch";
import { defaultValues, ROW_CAPACITY, SPECS, type ModuleType } from "../modules/specs";
import { FACTORY } from "../patch/factory";
import { MidiCvModule, OutModule } from "../engine/modules";
import { RackEngine } from "../engine/rack-engine";
import { PatchStore } from "../patch/patch";
import { WavRecording } from "../engine/capture";
import { renderPatch } from "./offline";
import { risingCrossings } from "./dsp";
import { CpuStat } from "../engine/modules";
import { WORKLET_PRELUDE } from "../engine/signal";
import { registerWorklet, renderOffline } from "@audiorective/core";

/**
 * P6 acceptance measurements (limiter, recording, load, sample rate). Everything renders through the real module processors.
 * Run in the page: `await import('/src/measure/p6.ts')`, then `await window.p6.<name>()`.
 */
export const dB = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));
const outOf = (p: PatchData) => p.modules.find((m) => m.type === "out")!.id;
const EIGHT = [48, 52, 55, 59, 60, 64, 67, 72];

/** sample peak and true peak (BS.1770 style: 4x oversampling with a windowed sinc, 24 taps a side) in dBFS */
export function peaks(x: ArrayLike<number>, skip = 0) {
  let sp = 0;
  for (let i = skip; i < x.length; i++) sp = Math.max(sp, Math.abs(x[i]!));
  const T = 12; // taps each side of the sample, per phase
  const h: number[][] = [1, 2, 3].map((ph) => {
    const f = ph / 4;
    return Array.from({ length: 2 * T }, (_, k) => {
      const n = k - T + 1 - f; // distance in input samples from the output point to tap k
      const w = 0.5 + 0.5 * Math.cos((Math.PI * n) / (T + 1)); // Hann
      return n === 0 ? 1 : (Math.sin(Math.PI * n) / (Math.PI * n)) * w;
    });
  });
  let tp = sp;
  for (let i = Math.max(skip, T); i < x.length - T; i++)
    for (const taps of h) {
      let s = 0;
      for (let k = 0; k < 2 * T; k++) s += x[i + k - T + 1]! * taps[k]!;
      tp = Math.max(tp, Math.abs(s));
    }
  return { samplePeakDb: +dB(sp).toFixed(2), truePeakDb: +dB(tp).toFixed(2) };
}
export const rmsDb = (x: ArrayLike<number>, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return +dB(Math.sqrt(s / Math.max(1, b - a))).toFixed(2);
};

/** Keys patch, `notes` held from time 0 */
export function keysPatch(): PatchData {
  return FACTORY.find((f) => f.id === "keys")!.make();
}
/** Drone loop pushed to run away: every gain in the loop at its top, the filter resonant */
export function runawayPatch(): PatchData {
  const p = FACTORY.find((f) => f.id === "drone")!.make();
  const val = (type: string, k: string, v: number) => {
    for (const m of p.modules) if (m.type === type) m.values[k] = v;
  };
  val("mixer", "ch1", 1);
  val("mixer", "ch2", 1);
  val("mixer", "ch3", 1);
  val("mixer", "master", 1);
  val("echo", "feedback", 0.92);
  val("echo", "mix", 1);
  val("vcf", "reso", 12);
  val("out", "volume", 1);
  return p;
}

/** Mod/Wire helper for small test patches: modules go in row 0 in order */
export function small(
  name: string,
  mods: Array<[string, ModuleType, Record<string, number>?]>,
  wires: Array<[string, string, string, string]>,
): PatchData {
  const p = emptyPatch(name);
  p.modules = mods.map(([, type, v], i) => ({ id: `m${i + 1}`, type, row: 0, slot: i, values: { ...defaultValues(type), ...v } }));
  const id = (k: string) => `m${mods.findIndex((m) => m[0] === k) + 1}`;
  p.cables = wires.map(([a, ja, b, jb], i) => ({
    id: `c${i + 1}`,
    from: { module: id(a), jack: ja },
    to: { module: id(b), jack: jb },
    color: CABLE_COLORS[i % CABLE_COLORS.length]!,
  }));
  return p;
}
/** sines a quarter of the sample rate (12 kHz at 48 kHz): the worst case for inter-sample peaks, since the samples sit 3 dB under the true peak */
export function nyquistPatch(): PatchData {
  return small(
    "quarter-rate sines",
    [
      ["v1", "vco", { frequency: 12000, fm: 0 }],
      ["v2", "vco", { frequency: 12000, fm: 0 }],
      ["mix", "mixer", { ch1: 1, ch2: 1, ch3: 0, ch4: 0, master: 1 }],
      ["out", "out", { volume: 1 }],
    ],
    [
      ["v1", "sin", "mix", "in1"],
      ["v2", "sin", "mix", "in2"],
      ["mix", "mix", "out", "l"],
      ["mix", "mix", "out", "r"],
    ],
  );
}

interface Run {
  patch: PatchData;
  seconds: number;
  notes?: number[];
  limiter: boolean;
  sampleRate?: number;
}
/** render the OUT module's phones jack; returns the samples and, per quantum block of 1024, the limiter's reduction when it can be read */
export async function run(r: Run) {
  const reductions: number[] = [];
  const res = await renderPatch(r.patch, r.seconds, [{ module: outOf(r.patch), jack: "phones" }], {
    sampleRate: r.sampleRate,
    before: (e) => {
      for (const m of e.modules.values()) {
        if (m instanceof MidiCvModule) for (const n of r.notes ?? []) m.noteOn(n);
        if (m instanceof OutModule) m.limiter.params.bypass.value = !r.limiter;
      }
    },
  });
  void reductions;
  return res.channels[0]!;
}

/** limiter with 8 keys and with the runaway loop, limiter off and on */
export async function limiter() {
  const rows: Record<string, unknown>[] = [];
  const cases: Array<[string, () => PatchData, number[] | undefined, number]> = [
    ["Keys, 8 keys", keysPatch, EIGHT, 6],
    ["runaway ECHO loop", runawayPatch, undefined, 20],
    ["two 12 kHz sines (inter-sample worst case)", nyquistPatch, undefined, 2],
  ];
  for (const [name, mk, notes, seconds] of cases)
    for (const on of [false, true]) {
      const x = await run({ patch: mk(), seconds, notes, limiter: on });
      // the limiter's lookahead is 5 ms and it starts at unity: skip nothing, the guarantee holds from the first sample
      rows.push({ name, limiter: on, ...peaks(x), rmsDb: rmsDb(x), seconds });
    }
  return rows;
}

/**
 * Does the limiter change a patch that stays under its ceiling? Renders each factory patch (Keys: 4 keys) with the limiter bypassed and on,
 * aligns the two by the limiter's lookahead (found by the largest cross-correlation within 400 samples) and reports the largest difference.
 */
export async function pumping() {
  const rows = [];
  for (const f of FACTORY) {
    const notes = f.id === "keys" ? [57, 60, 64, 69] : undefined;
    const off = await run({ patch: f.make(), seconds: 8, notes, limiter: false });
    const on = await run({ patch: f.make(), seconds: 8, notes, limiter: true });
    let best = 0,
      bestC = -Infinity;
    for (let lag = 0; lag < 400; lag++) {
      let c = 0;
      for (let i = 48000; i < 48000 + 20000; i++) c += off[i]! * on[i + lag]!;
      if (c > bestC) ((bestC = c), (best = lag));
    }
    let maxDiff = 0,
      ref = 0;
    for (let i = 4800; i < off.length - 500; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(off[i]! - on[i + best]!));
      ref = Math.max(ref, Math.abs(off[i]!));
    }
    rows.push({ id: f.id, peakDb: +dB(ref).toFixed(2), lagSamples: best, maxDiff, maxDiffDb: +dB(maxDiff).toFixed(1) });
  }
  return rows;
}

/**
 * Does the Date.now() estimator tell the truth? A test worklet spins for a known number of loop iterations per process() call; the same loop is
 * timed on the main thread with performance.now() (microsecond resolution). The estimator in the worklet should report the same mean.
 */
export async function cpuCheck(live = false) {
  const SPIN = `class Spin extends AudioWorkletProcessor{constructor(o){super();this.n=o.processorOptions.n;this.x=0}process(i,o){let x=this.x;for(let k=0;k<this.n;k++)x=Math.sin(x+k)*0.5+x*0.001;this.x=x;return true}}registerProcessor("rack-spin",Spin)`;
  const timeMain = (n: number) => {
    let x = 0;
    for (let w = 0; w < 200; w++) for (let k = 0; k < n; k++) x = Math.sin(x + k) * 0.5 + x * 0.001; // warm up
    const t0 = performance.now();
    const R = 2000;
    for (let w = 0; w < R; w++) for (let k = 0; k < n; k++) x = Math.sin(x + k) * 0.5 + x * 0.001;
    void x;
    return (performance.now() - t0) / R;
  };
  const rows = [];
  for (const n of [200, 1000, 4000, 16000]) {
    const truth = timeMain(n);
    let stat: CpuStat | null = null;
    const seconds = 12;
    const make = async (ctx: BaseAudioContext) => {
      await registerWorklet(ctx, "rack-spin", WORKLET_PRELUDE + SPIN);
      const node = new AudioWorkletNode(ctx, "rack-spin", { processorOptions: { n, cpu: true }, numberOfInputs: 0 });
      node.connect(ctx.destination);
      stat = new CpuStat(node);
      return node;
    };
    if (live) {
      const ctx = new AudioContext({ sampleRate: 48000 });
      await make(ctx);
      await new Promise((r) => setTimeout(r, seconds * 1000));
      rows.push({
        spinIterations: n,
        mainThreadMs: +truth.toFixed(4),
        workletEstimateMs: +stat!.meanMs.toFixed(4),
        reports: stat!.reports,
        mode: "live",
      });
      await ctx.close();
    } else {
      await renderOffline({ seconds, channels: 1, sampleRate: 48000 }, async (ctx) => void (await make(ctx)));
      await new Promise((r) => setTimeout(r, 300));
      rows.push({
        spinIterations: n,
        mainThreadMs: +truth.toFixed(4),
        workletEstimateMs: +stat!.meanMs.toFixed(4),
        reports: stat!.reports,
        mode: "offline",
      });
    }
  }
  return rows;
}

/* ---------- load: 40 modules, 80 cables ---------- */
/**
 * A busy patch with exactly 40 modules and 80 cables: an eight-voice MIDI·CV feeding four polyphonic voices (VCO, VCF, ENV, VCA each), two more
 * polyphonic VCOs, three LFOs, two NOISE, two CLOCKs, two SEQs with a mono voice each, three MIXERs, three ECHOs, two SCOPEs and OUT. Modules sit in
 * rows of 1360 px as the case would hold them, but the case has two rows and cannot show them all: the engine does not mind.
 */
export function load40(voices = 8): PatchData {
  const mods: Array<[string, ModuleType, Record<string, number>?]> = [
    ["kb", "midicv", { voices }],
    ...[1, 2, 3, 4].flatMap(
      (k): Array<[string, ModuleType, Record<string, number>?]> => [
        [`vco${k}`, "vco", { frequency: 261.63, fm: 0.1 * k, fine: k * 3 }],
        [`vcf${k}`, "vcf", { cutoff: 1200 + 300 * k, reso: 4, cvamt: 0.6 }],
        [`env${k}`, "env", { attack: 0.01, decay: 0.4, sustain: 0.6, release: 0.5 }],
        [`vca${k}`, "vca", { level: 0, cv: 1 }],
      ],
    ),
    ["vco5", "vco", { frequency: 130.8, fm: 0.2 }],
    ["vco6", "vco", { frequency: 130.8, fm: 0.2 }],
    ["lfo1", "lfo", { rate: 0.3 }],
    ["lfo2", "lfo", { rate: 0.7 }],
    ["lfo3", "lfo", { rate: 2 }],
    ["noise1", "noise"],
    ["noise2", "noise"],
    ["clock1", "clock"],
    ["clock2", "clock"],
    ["seq1", "seq"],
    ["seq2", "seq"],
    ["vco7", "vco", { frequency: 110 }],
    ["vco8", "vco", { frequency: 220 }],
    ["vcf5", "vcf", { cutoff: 900, reso: 6 }],
    ["mix1", "mixer", { ch1: 0.5, ch2: 0.5, ch3: 0.5, ch4: 0.5, master: 0.8 }],
    ["mix2", "mixer", { ch1: 0.5, ch2: 0.5, ch3: 0.1, ch4: 0, master: 0.8 }],
    ["mix3", "mixer", { ch1: 0.5, ch2: 0.5, ch3: 0.1, ch4: 0, master: 0.8 }],
    ["echo1", "echo", { time: 0.3, feedback: 0.4, mix: 0.3 }],
    ["echo2", "echo", { time: 0.45, feedback: 0.4, mix: 0.3 }],
    ["echo3", "echo", { time: 0.2, feedback: 0.4, mix: 0.3 }],
    ["scope1", "scope"],
    ["scope2", "scope"],
    ["out", "out", { volume: 0.7 }],
  ];
  const w: Array<[string, string, string, string]> = [];
  for (const k of [1, 2, 3, 4]) {
    w.push(
      ["kb", "voct", `vco${k}`, "voct"],
      ["kb", "gate", `env${k}`, "gate"],
      [`vco${k}`, "saw", `vcf${k}`, "in"],
      [`env${k}`, "env", `vcf${k}`, "cutoff"],
    );
    w.push([`vcf${k}`, "lp", `vca${k}`, "in"], [`env${k}`, "env", `vca${k}`, "cv"], [`vca${k}`, "out", "mix1", `in${k}`]);
  } // 28
  w.push(["kb", "voct", "vco5", "voct"], ["kb", "voct", "vco6", "voct"], ["vco5", "tri", "mix2", "in1"], ["vco6", "sqr", "mix2", "in2"]); // 32
  w.push(["lfo1", "sin", "vcf1", "cutoff"], ["lfo1", "tri", "vcf2", "cutoff"], ["lfo2", "sin", "vco5", "fm"], ["lfo2", "tri", "vco6", "pwm"]); // 36
  w.push(["lfo3", "sin", "vcf3", "reso"], ["lfo3", "saw", "vcf4", "cutoff"], ["noise1", "pink", "mix3", "in3"], ["noise2", "white", "vcf1", "reso"]); // 40
  w.push(["clock1", "x2", "seq1", "clock"], ["clock2", "x1", "seq2", "clock"], ["seq1", "cv", "vco7", "voct"], ["seq2", "cv", "vco8", "voct"]); // 44
  w.push(["seq1", "gate", "lfo1", "reset"], ["seq2", "gate", "lfo2", "reset"], ["clock1", "x1", "lfo3", "clock"], ["clock2", "d2", "scope2", "trig"]); // 48
  w.push(["vco7", "saw", "vcf5", "in"], ["vcf5", "lp", "mix3", "in1"], ["vco8", "sqr", "mix3", "in2"], ["noise1", "white", "mix2", "in3"]); // 52
  w.push(["mix1", "mix", "echo1", "in"], ["mix2", "mix", "echo2", "in"], ["mix3", "mix", "echo3", "in"], ["lfo2", "sin", "echo1", "time"]); // 56
  w.push(["echo1", "outl", "out", "l"], ["echo1", "outr", "out", "r"], ["echo2", "outl", "out", "l"], ["echo2", "outr", "out", "r"]); // 60
  w.push(["echo3", "outl", "out", "l"], ["echo3", "outr", "out", "r"], ["mix1", "mix", "scope1", "ina"], ["echo1", "outl", "scope1", "inb"]); // 64
  w.push(["vcf5", "lp", "scope2", "ina"], ["vco7", "sin", "scope2", "inb"], ["lfo3", "sqr", "scope1", "trig"], ["noise2", "pink", "vcf5", "reso"]); // 68
  w.push(["lfo1", "saw", "vcf5", "cutoff"], ["lfo2", "saw", "vcf3", "cutoff"], ["lfo3", "tri", "vcf2", "reso"], ["seq1", "trig", "lfo3", "reset"]); // 72
  w.push(["kb", "mod", "vcf1", "cutoff"], ["kb", "mod", "vcf2", "cutoff"], ["kb", "bend", "vco5", "voct"], ["kb", "bend", "vco6", "voct"]); // 76
  w.push(["kb", "cca", "vcf3", "reso"], ["kb", "ccb", "vcf4", "reso"], ["mix2", "inv", "mix3", "in4"], ["lfo3", "sqr", "mix2", "in4"]); // 80
  const p = small("Load 40/80", mods, w);
  // rows of the case's width, as many as it takes (the case itself has two)
  let row = 0,
    used = 0,
    slot = 0;
  for (const m of p.modules) {
    const wd = SPECS[m.type].width;
    if (used + wd > ROW_CAPACITY) (row++, (used = 0), (slot = 0));
    used += wd;
    m.row = row;
    m.slot = slot++;
  }
  return p;
}
const EIGHT_HELD = [48, 52, 55, 59, 60, 64, 67, 72];

/** offline speed of a patch: wall seconds per second of audio (0.3 means a third of one core) */
export async function offlineSpeed(p: PatchData, seconds = 20, notes: number[] | undefined = undefined) {
  const t0 = performance.now();
  const r = await renderPatch(p, seconds, [{ module: outOf(p), jack: "phones" }], {
    before: (e) => {
      for (const m of e.modules.values()) if (m instanceof MidiCvModule) for (const n of notes ?? []) m.noteOn(n);
    },
  });
  const wall = (performance.now() - t0) / 1000;
  return { wallSeconds: +wall.toFixed(2), audioSeconds: seconds, timesRealTime: +(wall / seconds).toFixed(3), ...peaks(r.channels[0]!, 0) };
}

/**
 * Play a patch live for `seconds` on its own AudioContext (the app's own engine is suspended meanwhile) with `notes` held, recording the
 * output with the Record button's class: report the browser's underrun counters, the recorder's dropouts, the worklet CPU estimate and the output peak.
 */
export async function liveLoad(p: PatchData, seconds = 30, notes: number[] = EIGHT_HELD) {
  const main = rack().engine;
  await main.suspend();
  const store = new PatchStore(p);
  const engine = await RackEngine.create(store);
  const rec = new WavRecording(engine);
  await engine.resume();
  for (const m of engine.modules.values()) if (m instanceof MidiCvModule) for (const n of notes) m.noteOn(n);
  await new Promise((r) => setTimeout(r, 1500)); // let the first underruns of start-up pass
  const s0 = engine.playbackStats();
  await rec.start();
  const t0 = performance.now();
  const samples: number[] = [];
  let reduction = 0;
  const out = [...engine.modules.values()].find((m): m is OutModule => m instanceof OutModule)!;
  while (performance.now() - t0 < seconds * 1000) {
    await new Promise((r) => setTimeout(r, 500));
    samples.push(engine.cpuReport().load);
    reduction = Math.min(reduction, out.reduction());
  }
  const take = await rec.stop();
  const s1 = engine.playbackStats();
  const rep = engine.cpuReport();
  const result = {
    modules: p.modules.length,
    cables: p.cables.length,
    seconds: +take.seconds.toFixed(2),
    contextRate: engine.ctx.sampleRate,
    underrunEvents: s1 && s0 ? s1.underrunEvents - s0.underrunEvents : null,
    underrunMs: s1 && s0 ? +((s1.underrunSeconds - s0.underrunSeconds) * 1000).toFixed(1) : null,
    underrunsBeforeRecording: s0?.underrunEvents ?? null,
    recorderDropoutFrames: take.dropouts,
    workletCpuPct: { mean: +((samples.reduce((a, b) => a + b, 0) / samples.length) * 100).toFixed(1), max: +(Math.max(...samples) * 100).toFixed(1) },
    top: [...rep.modules]
      .sort((a, b) => b.load - a.load)
      .slice(0, 5)
      .map((m) => `${m.id}:${m.type} ${(m.load * 100).toFixed(1)}%`),
    limiterMinReductionDb: +reduction.toFixed(2),
    wavBytes: take.blob.size,
  };
  engine.dispose();
  await engine.ctx.close();
  await main.resume();
  return result;
}

/** a bare context playing one oscillator, for the underruns the machine itself makes (headless Chrome has no real device) */
export async function idleBaseline(seconds = 30) {
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const osc = new OscillatorNode(ctx, { frequency: 220 });
  osc.connect(new GainNode(ctx, { gain: 0.01 })).connect(ctx.destination);
  osc.start();
  await ctx.resume();
  await new Promise((r) => setTimeout(r, 1500));
  const s0 = (ctx as AudioContext & { playbackStats: { underrunEvents: number; underrunDuration: number } }).playbackStats;
  const a = { e: s0.underrunEvents, d: s0.underrunDuration };
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const s1 = (ctx as AudioContext & { playbackStats: { underrunEvents: number; underrunDuration: number } }).playbackStats;
  const r = { seconds, underrunEvents: s1.underrunEvents - a.e, underrunMs: +((s1.underrunDuration - a.d) * 1000).toFixed(1), before: a.e };
  await ctx.close();
  return r;
}

/* ---------- live checks, driven from the page of the running app ---------- */
type Rack = {
  store: import("../patch/patch").PatchStore;
  engine: import("../engine/rack-engine").RackEngine;
  capture: import("../engine/capture").OutputCapture;
  recording: import("../engine/capture").WavRecording;
};
const rack = () => (window as unknown as { rack: Rack }).rack;

/** a sine VCO at A4 (the knob is the frequency at 0 V) straight to OUT, loaded as the current patch */
export function loadA4() {
  const p = small(
    "A4 sine",
    [
      ["vco", "vco", { frequency: 440, fm: 0 }],
      ["out", "out", { volume: 0.6 }],
    ],
    [
      ["vco", "sin", "out", "l"],
      ["vco", "sin", "out", "r"],
    ],
  );
  rack().store.dispatch({ type: "loadPatch", patch: p });
  return JSON.stringify(rack().store.patch).length;
}
/** capture the OUT output for `seconds` and return the sine's frequency from rising zero crossings (fractional positions, a regression over every cycle), the cents against 440 Hz, rms and peak */
export async function liveA4(seconds = 2) {
  const cap = rack().capture;
  await cap.start();
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const take = await cap.stop();
  const x = take.channels[0]!;
  const from = Math.round(take.sampleRate * 0.25);
  const cr = risingCrossings(x, 0, from, x.length);
  const n = cr.length - 1;
  // least squares of crossing position against cycle index: the slope is the period in samples
  let sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0;
  cr.forEach((c, i) => ((sx += i), (sy += c), (sxx += i * i), (sxy += i * c)));
  const m = cr.length;
  const period = (m * sxy - sx * sy) / (m * sxx - sx * sx);
  const f = take.sampleRate / period;
  return {
    sampleRate: take.sampleRate,
    cycles: n,
    frequencyHz: +f.toFixed(4),
    cents: +(1200 * Math.log2(f / 440)).toFixed(3),
    rmsDb: rmsDb(x, from),
    ...peaks(x, from),
  };
}

/** capture the playing patch for `seconds`; report the level and the median spacing of note onsets (5 ms rms windows that jump to 3x the quietest of the 25 ms before, as `p5.auditOne`) */
export async function liveOnsets(seconds = 8) {
  const cap = rack().capture;
  await cap.start();
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const take = await cap.stop();
  const x = take.channels[0]!;
  const sr = take.sampleRate;
  const win = Math.round(sr * 0.005);
  const env: number[] = [];
  for (let i = 0; i + win <= x.length; i += win) {
    let s = 0;
    for (let k = i; k < i + win; k++) s += x[k]! * x[k]!;
    env.push(Math.sqrt(s / win));
  }
  const on: number[] = [];
  for (let i = 5; i < env.length; i++) {
    const before = Math.min(...env.slice(i - 5, i));
    if (env[i]! > 3.2e-3 && env[i]! > 3 * before + 1e-4 && (!on.length || (i - on.at(-1)!) * 5 > 80)) on.push(i);
  }
  const iois = on.slice(1).map((o, k) => (o - on[k]!) * 5);
  const median = [...iois].sort((a, b) => a - b)[Math.floor(iois.length / 2)] ?? 0;
  return { sampleRate: sr, seconds: +(x.length / sr).toFixed(2), onsets: on.length, medianStepMs: median, rmsDb: rmsDb(x), ...peaks(x, 0) };
}

/**
 * The Keys factory patch played live with eight real key events (the computer keyboard's listener on the document), the OUT output recorded after the limiter,
 * the limiter's reduction sampled, with the limiter on and then bypassed on the same keys.
 */
export async function liveKeys(limiterOn: boolean, seconds = 3, chord = false) {
  const r = rack() as Rack & {
    files: { openFactory(id: string): void };
    player: { press(n: number): void; release(n: number): void; setVelocity(v: number): void };
  };
  r.files.openFactory("keys");
  await new Promise((res) => setTimeout(res, 600));
  const out = [...r.engine.modules.values()].find((m): m is OutModule => m instanceof OutModule)!;
  out.limiter.params.bypass.value = !limiterOn;
  const keys = ["a", "s", "d", "f", "g", "h", "j", "k"];
  await r.capture.start();
  let red = 0;
  // chord: the eight notes of the offline P5 chord at full velocity through the player (the on-screen keys' path); otherwise real key events at the default velocity
  if (chord) r.player.setVelocity(127);
  if (chord) EIGHT.forEach((n) => r.player.press(n));
  else for (const k of keys) document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  const t0 = performance.now();
  while (performance.now() - t0 < seconds * 1000) {
    await new Promise((res) => setTimeout(res, 20));
    red = Math.min(red, out.reduction());
  }
  if (chord) EIGHT.forEach((n) => r.player.release(n));
  else for (const k of keys) document.dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true }));
  await new Promise((res) => setTimeout(res, 800));
  const take = await r.capture.stop();
  out.limiter.params.bypass.value = false;
  const x = take.channels[0]!;
  return {
    limiter: limiterOn,
    held: keys.length,
    chord,
    ...peaks(x, 0),
    rmsDb: rmsDb(x),
    minReductionDb: +red.toFixed(2),
    seconds: +(x.length / take.sampleRate).toFixed(2),
  };
}

/**
 * SCOPE with a polyphonic cable: MIDI·CV (4 voices) -> sine VCO (4 voices) -> SCOPE A, and a mono sine into B. Two notes held (C3, G3: a fifth).
 * The worklet sums the channels of a mono-only input (`monoSum`), so A should show the two sines added; the check reads the captured frame and finds its lines.
 */
export async function liveScope(notes = [48, 55], voices = 4) {
  const r = rack() as Rack & { player: { press(n: number): void; release(n: number): void } };
  const p = small(
    "scope poly",
    [
      ["kb", "midicv", { voices }],
      ["vco", "vco", { frequency: 261.63, fm: 0 }],
      ["mono", "vco", { frequency: 110, fm: 0 }],
      ["scope", "scope", { time: 400 }],
      ["out", "out", { volume: 0.4 }],
    ],
    [
      ["kb", "voct", "vco", "voct"],
      ["vco", "sin", "scope", "ina"],
      ["mono", "sin", "scope", "inb"],
      ["vco", "sin", "out", "l"],
      ["vco", "sin", "out", "r"],
    ],
  );
  r.store.dispatch({ type: "loadPatch", patch: p });
  await new Promise((res) => setTimeout(res, 600));
  notes.forEach((n) => r.player.press(n));
  const scopeMod = [...r.engine.modules.values()].find((m) => "frame" in (m as unknown as { cells: object }).cells) as unknown as {
    cells: { frame: { value: { a: Float32Array; b: Float32Array; sampleRate: number; triggered: boolean } | null } };
  };
  await new Promise((res) => setTimeout(res, 1200));
  const f = scopeMod.cells.frame.value!;
  notes.forEach((n) => r.player.release(n));
  // lines of the A trace: autocorrelation is overkill, take the spectrum of the frame (zero-padded to 2^14, Blackman-Harris)
  const { spectrum, bh } = await import("./dsp");
  const n = 1 << 15;
  const padded = new Float32Array(n);
  padded.set(f.a.subarray(0, Math.min(f.a.length, n)));
  const win = bh(Math.min(f.a.length, n));
  const w = new Float64Array(n);
  w.set(win);
  const sp = spectrum(padded, 0, n, w);
  const top: Array<[number, number]> = [];
  for (let k = 3; k < sp.length - 1; k++) if (sp[k]! > sp[k - 1]! && sp[k]! >= sp[k + 1]!) top.push([+((k * f.sampleRate) / n).toFixed(1), sp[k]!]);
  top.sort((a, b) => b[1] - a[1]);
  const max = Math.max(...f.a.map(Math.abs));
  return {
    frameSamples: f.a.length,
    triggered: f.triggered,
    peakA: +max.toFixed(3),
    peakB: +Math.max(...f.b.map(Math.abs)).toFixed(3),
    linesHz: top.slice(0, 3).map(([hz]) => hz),
    expectedHz: notes.map((nn) => +(261.63 * 2 ** ((nn - 60) / 12)).toFixed(1)),
  };
}

/* ---------- the Record button against a parallel capture ---------- */
/** step 1 (before clicking Record): start the buffered package recorder on OUT and note the audio-clock time of every click on the Record button */
export async function parallelStart() {
  const r = rack();
  (window as unknown as { __clicks: number[] }).__clicks = [];
  document.addEventListener(
    "click",
    (e) => ((e.target as HTMLElement).closest("#tb-rec") ? (window as unknown as { __clicks: number[] }).__clicks.push(r.engine.ctx.currentTime) : 0),
    true,
  );
  await r.capture.start();
  return r.engine.ctx.currentTime;
}
/** read a 24-bit PCM stereo WAV: header fields and the two channels as floats */
export function parseWav(buf: ArrayBuffer) {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  const channels = v.getUint16(22, true),
    sampleRate = v.getUint32(24, true),
    bits = v.getUint16(34, true),
    dataBytes = v.getUint32(40, true);
  const frames = dataBytes / (channels * (bits / 8));
  const ch = Array.from({ length: channels }, () => new Float32Array(frames));
  let o = 44;
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < channels; c++) {
      let x = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16);
      if (x & 0x800000) x |= ~0xffffff;
      ch[c]![i] = x / 8388608;
      o += 3;
    }
  return {
    riff: tag(0),
    wave: tag(8),
    fmt: tag(12),
    data: tag(36),
    channels,
    sampleRate,
    bits,
    frames,
    fileBytes: buf.byteLength,
    declaredData: dataBytes,
    ch,
  };
}
/** step 2 (after the second click): stop the parallel capture and compare it with the file the Record button wrote */
export async function parallelFinish() {
  const r = rack();
  const par = await r.capture.stop();
  const take = r.recording.last!;
  const buf = await take.blob.arrayBuffer();
  const w = parseWav(buf);
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
  // the browser's own decoder opens it
  const dec = await new AudioContext().decodeAudioData(buf.slice(0));
  // align by absolute frame number: both recorders report the audio-clock frame of their first sample
  const a0 = take.span.startFrame,
    b0 = par.startFrame;
  const from = Math.max(a0, b0),
    to = Math.min(take.span.endFrame, par.endFrame);
  let maxDiff = 0,
    sq = 0,
    ref = 0;
  for (let i = from; i < to; i++) {
    const x = w.ch[0]![i - a0]!,
      y = par.channels[0]![i - b0]!;
    maxDiff = Math.max(maxDiff, Math.abs(x - y));
    sq += (x - y) ** 2;
    ref += y * y;
  }
  const clicks = (window as unknown as { __clicks: number[] }).__clicks;
  const sr = w.sampleRate;
  return {
    header: { riff: w.riff, wave: w.wave, fmt: w.fmt, data: w.data, channels: w.channels, sampleRate: sr, bits: w.bits },
    fileBytes: w.fileBytes,
    sizeMatchesFrames: w.fileBytes === 44 + w.frames * w.channels * 3,
    frames: w.frames,
    seconds: +(w.frames / sr).toFixed(4),
    spanFrames: take.span.endFrame - take.span.startFrame,
    decodedByBrowser: { frames: dec.length, channels: dec.numberOfChannels, rate: dec.sampleRate },
    clickAudioSeconds: clicks.map((c) => +c.toFixed(4)),
    audioClockBetweenClicksFrames: Math.round((clicks[1]! - clicks[0]!) * sr),
    lengthErrorVsClicks: w.frames - Math.round((clicks[1]! - clicks[0]!) * sr),
    quantum: 128,
    overlapFrames: to - from,
    parallelFrames: par.endFrame - par.startFrame,
    startOffsetVsParallel: a0 - b0,
    maxAbsDiff: maxDiff,
    diffDb: +(10 * Math.log10(sq / Math.max(ref, 1e-30))).toFixed(1),
    dropouts: take.dropouts,
    sha256: digest,
    peakDb: peaks(w.ch[0]!, 0).samplePeakDb,
  };
}

Object.assign(window, {
  p6: {
    parallelStart,
    parallelFinish,
    parseWav,
    liveScope,
    liveKeys,
    load40,
    offlineSpeed,
    liveLoad,
    idleBaseline,
    liveOnsets,
    loadA4,
    liveA4,
    cpuCheck,
    pumping,
    limiter,
    run,
    peaks,
    keysPatch,
    runawayPatch,
    EIGHT,
  },
});
