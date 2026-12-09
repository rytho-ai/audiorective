// Offline measurements of the pedals and of chain edits (`window.examPedals`). Every number comes from rendered audio.
import { BufferPlayer, defineGraph as defineStandalone, renderOffline } from "@audiorective/core";
import type { AnyEffect } from "@audiorective/effects";
import { Board } from "./board";
import { createPedal, PEDAL_TYPES, type Knobs, type PedalType } from "./pedals";
import { firstAbove, longestSilence, maxStep, render, spectrum } from "./measure";
import { riffLoop } from "./dsp";
import { loadRigWorklets } from "./rig";

const SHELL_DEFAULTS: Record<PedalType, Knobs> = {
  compressor: { sustain: 5.5, level: 5.4 },
  overdrive: { drive: 5.5, tone: 5, level: 6 },
  fuzz: { fuzz: 6, volume: 5 },
  chorus: { rate: 1.5, depth: 3, mix: 50 },
  echo: { time: 393, repeats: 34, mix: 35 },
  reverb: { decay: 2.2, mix: 30 },
  tremolo: { speed: 6.5, depth: 50 },
};

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));
const rms = (y: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let i = a; i < b; i++) s += y[i]! * y[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
};

/** One pedal alone: feed -> pedal -> destination, both channels returned. */
async function pedalRender(
  type: PedalType,
  knobs: Knobs,
  seconds: number,
  sampleRate: number,
  feed: (ctx: BaseAudioContext) => AudioBuffer,
  bypass = false,
) {
  let fx!: AnyEffect;
  let declared = 0;
  const buf = await renderOffline({ seconds, channels: 2, sampleRate }, async (ctx) => {
    await loadRigWorklets(ctx);
    fx = await createPedal(type, ctx, { ...SHELL_DEFAULTS[type], ...knobs });
    fx.params.bypass.value = bypass;
    const player = new BufferPlayer(ctx, { buffer: feed(ctx) });
    const handle = defineStandalone(
      () => [
        [player, fx],
        [fx, ctx.destination],
      ],
      { context: ctx },
    );
    declared = handle.snapshot().nodes.find((n) => n.id === handle.idOf(ctx.destination))?.arrival ?? -1;
    player.start(0);
  });
  return { l: buf.getChannelData(0).slice(), r: buf.getChannelData(1).slice(), sampleRate, declared, fx };
}

const sineFeed = (f: number, amp: number, seconds: number) => (ctx: BaseAudioContext) => {
  const n = Math.round(seconds * ctx.sampleRate);
  const b = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = amp * Math.sin((2 * Math.PI * f * i) / ctx.sampleRate);
  return b;
};
const impulseFeed = (at: number) => (ctx: BaseAudioContext) => {
  const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.25), ctx.sampleRate);
  b.getChannelData(0)[Math.round(at * ctx.sampleRate)] = 1;
  return b;
};

/** Amplitude envelope (peak per window) and its strongest modulation frequency (Hz) and depth (min/max). */
function envelope(y: Float32Array, sr: number, from: number, to: number, win = 0.002) {
  const w = Math.round(win * sr);
  const env: number[] = [];
  for (let i = from; i + w <= to; i += w) {
    let m = 0;
    for (let k = 0; k < w; k++) m = Math.max(m, Math.abs(y[i + k]!));
    env.push(m);
  }
  const n = 1 << Math.floor(Math.log2(env.length));
  const mean = env.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) arr[i] = env[i]! - mean;
  const mag = spectrum(arr, 0, n);
  let best = 1;
  for (let k = 2; k < mag.length; k++) if (mag[k]! > mag[best]!) best = k;
  const envRate = 1 / win;
  const hz = (best * envRate) / n;
  return { hz, min: Math.min(...env), max: Math.max(...env) };
}

function harmonics(y: Float32Array, sr: number, f0: number, from: number, N = 16384) {
  const mag = spectrum(y, from, N);
  const at = (hz: number) => {
    const k = Math.round((hz * N) / sr);
    let m = 0;
    for (let j = k - 3; j <= k + 3; j++) m = Math.max(m, mag[j] ?? 0);
    return m;
  };
  const fund = at(f0);
  const out: Record<string, number> = {};
  for (let h = 2; h <= 7; h++) if (h * f0 < sr / 2) out[`h${h}_dB`] = +db(at(h * f0) / fund).toFixed(1);
  let sumsq = 0;
  for (let h = 2; h <= 9; h++) if (h * f0 < sr / 2) sumsq += at(h * f0) ** 2;
  return { fundamentalPeak: +fund.toFixed(4), ...out, thd_dB: +db(Math.sqrt(sumsq) / fund).toFixed(1) };
}

export async function pedalChecks(sampleRate = 48000) {
  const out: Record<string, unknown> = {};

  // compressor: gain reduction on a loud vs quiet 440 Hz sine at the shell defaults, makeup 0 dB
  {
    const quiet = await pedalRender("compressor", { level: 0 }, 2, sampleRate, sineFeed(440, 0.01, 2));
    const loud = await pedalRender("compressor", { level: 0 }, 2, sampleRate, sineFeed(440, 0.5, 2));
    const from = Math.round(1.5 * sampleRate);
    const to = Math.round(2 * sampleRate);
    const gq = db(rms(quiet.l, from, to) / (0.01 / Math.SQRT2));
    const gl = db(rms(loud.l, from, to) / (0.5 / Math.SQRT2));
    const heavy = await pedalRender("compressor", { level: 0, sustain: 10 }, 2, sampleRate, sineFeed(440, 0.5, 2));
    const gh = db(rms(heavy.l, from, to) / (0.5 / Math.SQRT2));
    const mk = await pedalRender("compressor", { level: 12 }, 2, sampleRate, sineFeed(440, 0.01, 2));
    out.compressor = {
      gainQuiet_dB_minus40dBFS: +gq.toFixed(2),
      gainLoud_dB_minus6dBFS_sustain5_5: +gl.toFixed(2),
      gainLoud_dB_sustain10: +gh.toFixed(2),
      makeup12_on_quiet_dB: +db(rms(mk.l, from, to) / (0.01 / Math.SQRT2)).toFixed(2),
      reductionCell_dB: (loud.fx as unknown as { cells: { reduction: { value: number } } }).cells.reduction.value,
      declaredLatencySamples: loud.declared,
    };
  }
  // overdrive and fuzz: harmonic content of a 220 Hz sine at 0.3, knob low vs high
  for (const type of ["overdrive", "fuzz"] as const) {
    const knob = type === "overdrive" ? "drive" : "fuzz";
    const r: Record<string, unknown> = {};
    for (const v of [0, 5.5, 10]) {
      const y = await pedalRender(type, { [knob]: v }, 1.2, sampleRate, sineFeed(220, 0.3, 1.2));
      r[`${knob}=${v}`] = {
        ...harmonics(y.l, sampleRate, 220, Math.round(0.5 * sampleRate)),
        outRms_dB: +db(rms(y.l, Math.round(0.5 * sampleRate), y.l.length)).toFixed(1),
      };
    }
    out[type] = r;
  }
  // chorus: 1 kHz sine, the output envelope's modulation frequency = rate; depth 0 gives none
  {
    const r: Record<string, unknown> = {};
    for (const [rate, depth] of [
      [1.5, 3],
      [3, 3],
      [1.5, 0],
    ] as const) {
      const y = await pedalRender("chorus", { rate, depth, mix: 50 }, 4, sampleRate, sineFeed(1000, 0.4, 4));
      const e = envelope(y.l, sampleRate, Math.round(0.5 * sampleRate), y.l.length);
      r[`rate=${rate}Hz depth=${depth}ms`] = {
        envelopeModHz: +e.hz.toFixed(2),
        envMin: +e.min.toFixed(3),
        envMax: +e.max.toFixed(3),
        ripple_dB: +db(e.max / Math.max(e.min, 1e-6)).toFixed(1),
      };
    }
    out.chorus = r;
  }
  // echo: impulse at 0.1 s; peaks in |L|+|R| above 0.01
  {
    const r: Record<string, unknown> = {};
    for (const time of [393, 120, 700]) {
      const y = await pedalRender("echo", { time, mix: 100, repeats: 50 }, 3.5, sampleRate, impulseFeed(0.1));
      const s = new Float32Array(y.l.length);
      for (let i = 0; i < s.length; i++) s[i] = Math.abs(y.l[i]!) + Math.abs(y.r[i]!);
      const peaks: number[] = [];
      for (let i = 2; i < s.length - 2; i++)
        if (s[i]! > 0.02 && s[i]! >= s[i - 1]! && s[i]! > s[i + 1]! && (peaks.length === 0 || i - peaks[peaks.length - 1]! > 0.02 * sampleRate))
          peaks.push(i);
      r[`time=${time}ms`] = {
        peaksMs: peaks.slice(0, 6).map((p) => +(((p - 0.1 * sampleRate) / sampleRate) * 1000).toFixed(2)),
        peakLevels: peaks.slice(0, 6).map((p) => +s[p]!.toFixed(3)),
      };
    }
    out.echo = r;
  }
  // reverb: impulse, wet only; time until the short-window rms falls 60 dB below its early peak
  {
    const r: Record<string, unknown> = {};
    for (const decay of [2.2, 0.4, 4.0]) {
      const y = await pedalRender("reverb", { decay, mix: 100 }, decay + 1.5, sampleRate, impulseFeed(0.05));
      const w = Math.round(0.02 * sampleRate);
      const env: number[] = [];
      for (let i = 0; i + w <= y.l.length; i += w) env.push(rms(y.l, i, i + w));
      const peak = Math.max(...env);
      const pk = env.indexOf(peak);
      let t60 = -1;
      for (let i = pk; i < env.length; i++)
        if (env[i]! < peak * 1e-3) {
          t60 = ((i - pk) * w) / sampleRate;
          break;
        }
      let t20 = -1;
      for (let i = pk; i < env.length; i++)
        if (env[i]! < peak * 0.1) {
          t20 = ((i - pk) * w) / sampleRate;
          break;
        }
      r[`decay=${decay}s`] = {
        timeToMinus20dB_s: +t20.toFixed(2),
        timeToMinus60dB_s: +t60.toFixed(2),
        peakAt_ms: +((pk * w * 1000) / sampleRate).toFixed(0),
      };
    }
    out.reverb = r;
  }
  // tremolo: 1 kHz sine, envelope modulation Hz and depth
  {
    const r: Record<string, unknown> = {};
    for (const [speed, depth] of [
      [6.5, 50],
      [3, 100],
      [6.5, 0],
    ] as const) {
      const y = await pedalRender("tremolo", { speed, depth }, 4, sampleRate, sineFeed(1000, 0.5, 4));
      const e = envelope(y.l, sampleRate, Math.round(0.5 * sampleRate), y.l.length, 0.004);
      r[`speed=${speed}Hz depth=${depth}%`] = {
        envelopeModHz: +e.hz.toFixed(2),
        envMin: +e.min.toFixed(3),
        envMax: +e.max.toFixed(3),
        minOverMax: +(e.min / e.max).toFixed(3),
      };
    }
    out.tremolo = r;
  }
  return out;
}

// ---- chain operations while the riff plays ------------------------------------------------------------------------------

type Op = "bypass-on" | "bypass-off" | "reorder" | "add" | "remove" | "knob-sweep";
const BASE: PedalType[] = ["compressor", "overdrive", "chorus", "echo", "reverb"];

async function chainRender(
  op: Op | null,
  sampleRate: number,
  eventAt: number,
  seconds: number,
  base: PedalType[] = BASE,
  bypassedAtStart: PedalType[] = [],
  sine = false,
) {
  return render({
    mode: "chain",
    seconds,
    sampleRate,
    ...(sine ? { feedLoop: true, feed: sineFeed(220, 0.3, 1) } : {}),
    prepare: async (rig, ctx) => {
      const board = new Board(ctx, rig.pedals);
      for (let i = 0; i < base.length; i++)
        board.add(base[i]!, await board.prepare(base[i]!, SHELL_DEFAULTS[base[i]!]), i, bypassedAtStart.includes(base[i]!));
      const extra = op === "add" ? await board.prepare("fuzz", SHELL_DEFAULTS.fuzz) : null;
      if (op) {
        void ctx.suspend(eventAt).then(() => {
          if (op === "bypass-on") board.bypass("overdrive", true);
          else if (op === "bypass-off") board.bypass("overdrive", false);
          else if (op === "reorder") board.move("overdrive", 3);
          else if (op === "add") board.add("fuzz", extra!, 2);
          else if (op === "remove") board.remove("overdrive");
          else if (op === "knob-sweep") board.knob("reverb", "reverb", "decay", 3.4);
          void ctx.resume();
        });
      }
    },
  });
}

export async function chainEvents(sampleRate = 48000, eventAt = 3.0, sine = false, only: Op[] | null = null) {
  const seconds = 6;
  const sec = (s: number) => Math.round(s * sampleRate);
  const w0 = sec(eventAt) - sec(0.03);
  const w1 = sec(eventAt) + sec(0.03);
  const wideEnd = sec(eventAt + 0.4);
  const result: Record<string, unknown> = {};
  // the untouched run of each starting configuration is the baseline
  const ops: [Op, PedalType[], PedalType[]][] = [
    ["bypass-on", BASE, []],
    ["bypass-off", BASE, ["overdrive"]],
    ["reorder", BASE, []],
    ["add", BASE, []],
    ["remove", BASE, []],
    ["knob-sweep", BASE, []],
  ];
  for (const [op, base, byp] of ops) {
    if (only && !only.includes(op)) continue;
    const ev = await chainRender(op, sampleRate, eventAt, seconds, base, byp, sine);
    const untouched = await chainRender(null, sampleRate, eventAt, seconds, base, byp, sine);
    const wholeUntouched = maxStep(untouched.y, sec(0.5), untouched.y.length);
    const a = maxStep(ev.y, w0, w1);
    const b = maxStep(untouched.y, w0, w1);
    const aw = maxStep(ev.y, w0, wideEnd);
    const bw = maxStep(untouched.y, w0, wideEnd);
    // the step the event causes in the output = difference of the two renders (zero when the edit changed nothing audible)
    let diff = 0;
    for (let i = w0; i < wideEnd; i++) diff = Math.max(diff, Math.abs(ev.y[i]! - untouched.y[i]!));
    result[op] = {
      maxStep_pm30ms_event: +a.step.toFixed(5),
      maxStep_pm30ms_untouched: +b.step.toFixed(5),
      maxStep_event_to_plus400ms: +aw.step.toFixed(5),
      maxStep_untouched_same_window: +bw.step.toFixed(5),
      maxStep_whole_untouched_render: +wholeUntouched.step.toFixed(5),
      stepAtMs: +(((a.at - sec(eventAt)) / sampleRate) * 1000).toFixed(2),
      longestSilence_samples_event_window: longestSilence(ev.y, w0, wideEnd),
      longestSilence_samples_untouched_window: longestSilence(untouched.y, w0, wideEnd),
      peak: +ev.y.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(3),
      declaredAtStartSamples: ev.declared,
    };
  }
  return result;
}

// ---- latency follows the chain -------------------------------------------------------------------------------------------

/** An impulse at t=impulseAt, after `ops` were applied at t=0.3 s; the declared arrival (from the graph at the end) against the first sample above 1e-4. */
async function latencyAfter(sampleRate: number, base: PedalType[], bypassed: PedalType[], after: (board: Board) => void | Promise<void>) {
  const at = 2.0;
  let declaredAfter = -1;
  let r!: Awaited<ReturnType<typeof render>>;
  r = await render({
    mode: "chain",
    seconds: 2.6,
    sampleRate,
    feed: (ctx) => {
      const b = ctx.createBuffer(1, 64, ctx.sampleRate);
      b.getChannelData(0)[0] = 1;
      return b;
    },
    feedAt: at,
    prepare: async (rig, ctx) => {
      const board = new Board(ctx, rig.pedals);
      for (let i = 0; i < base.length; i++)
        board.add(base[i]!, await board.prepare(base[i]!, SHELL_DEFAULTS[base[i]!]), i, bypassed.includes(base[i]!));
      await after(board);
    },
  });
  // the chain declares its sum through the graph: read the rig's current chain latency from the processor itself
  declaredAfter = (r.rig.pedals as unknown as { latency?: number }).latency ?? -1;
  const first = firstAbove(r.y, Math.round(at * sampleRate) - 100, 1e-4);
  return {
    declaredTotalAtStartOfRenderSamples: r.declared,
    chainLatencyProp: declaredAfter,
    firstArrivalAbs1e4: first - Math.round(at * sampleRate),
  };
}

export async function latencyChecks(sampleRate = 48000) {
  const out: Record<string, unknown> = {};
  out["empty chain"] = await latencyAfter(sampleRate, [], [], () => {});
  out["compressor only"] = await latencyAfter(sampleRate, ["compressor"], [], () => {});
  out["compressor bypassed"] = await latencyAfter(sampleRate, ["compressor"], ["compressor"], () => {});
  out["5 pedals"] = await latencyAfter(sampleRate, BASE, [], () => {});
  out["5 pedals, compressor removed"] = await latencyAfter(sampleRate, BASE, [], (b) => b.remove("compressor"));
  return out;
}

export const examPedals = { pedalChecks, chainEvents, latencyChecks, chainRender, riffLoop, PEDAL_TYPES };
