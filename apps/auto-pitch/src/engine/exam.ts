// In-page measurement for the agent tools. Records the dry input and the monitor stage with
// AudioRecorder taps and analyses the captured audio offline. Not used by the UI.
import { pcmFromAudioBuffer } from "@audiorective/core";
import { dspPitchAnalyzer } from "@audiorective/analysis/pitch";
import { AudioRecorder } from "@audiorective/recorder";
import type { Shell } from "../shell/types";
import type { AutoPitchApp } from "./app";
import type { ShifterOptions } from "./audio";
import { clickReport } from "./click-meter";
import { measureShifterImpulse } from "./latency";
import { hzToMidi, median, nearestScaleNote, percentile } from "./pitch-math";
import type { Scale } from "../shell/types";

export interface Capture {
  sr: number;
  dry: Float32Array;
  out: Float32Array;
  /** ctx time of the first captured sample of each. */
  t0: number;
  /** Phrase time (test voice) of the first captured sample, when the phrase was restarted for the run. */
  phraseT0?: number;
}

const toBuffer = (data: Float32Array, sr: number) => {
  const b = new AudioBuffer({ length: data.length, sampleRate: sr, numberOfChannels: 1 });
  b.copyToChannel(new Float32Array(data), 0);
  return b;
};

export function installExam(app: AutoPitchApp, shell: Shell) {
  const events: Array<{ t: number; ev: string; v: unknown }> = [];
  for (const ev of ["source", "stop", "key", "scale", "speed", "mix", "bypass"] as const) {
    shell.on(ev, (v: unknown) => events.push({ t: app.engine?.ctx.currentTime ?? 0, ev, v }));
  }
  let exam_last: Capture | null = null;
  let recDry: AudioRecorder | null = null;
  let recOut: AudioRecorder | null = null;

  async function taps() {
    const audio = app.engine!;
    if (!recDry) {
      recDry = new AudioRecorder(audio.ctx, { channels: 1 });
      recOut = new AudioRecorder(audio.ctx, { channels: 1 });
      await Promise.all([recDry.ready, recOut!.ready]);
      audio.tapDry.value = recDry;
      audio.tapOut.value = recOut;
      await new Promise((r) => setTimeout(r, 100)); // let the graph fade in the taps
    }
  }

  /** Record `seconds` of both the dry input and the monitor stage, starting `lead` seconds from now. */
  function startCapture(seconds: number, when: number): Promise<Capture> {
    return Promise.all([recDry!.record({ when, length: seconds }), recOut!.record({ when, length: seconds })]).then(([d, o]) => ({
      sr: d.sampleRate,
      dry: d.channels[0]!,
      out: o.channels[0]!,
      t0: d.startTime,
    }));
  }

  /** Cents off the nearest scale note for every voiced frame of a mono signal (dspPitchAnalyzer, the same range as the live tuner). */
  async function centsOffScale(pcm: Float32Array, sr: number, key: number, scale: Scale, fromSec = 0, toSec = Infinity) {
    const res = await dspPitchAnalyzer({ minHz: 70, maxHz: 1000 })(pcmFromAudioBuffer(toBuffer(pcm, sr)));
    const out: number[] = [];
    const signed: number[] = [];
    for (const f of res.frames) {
      if (f.hz === null || f.time < fromSec || f.time > toSec) continue;
      const m = hzToMidi(f.hz);
      const c = (m - nearestScaleNote(m, key, scale)) * 100;
      out.push(Math.abs(c));
      signed.push(c);
    }
    return { abs: out, signed, voicedRatio: res.voicedRatio };
  }

  const summary = (xs: number[]) => ({ n: xs.length, median: median(xs), p90: percentile(xs, 0.9) });

  const maxJump = (x: Float32Array, a = 0, b = x.length) => {
    let m = 0;
    for (let i = Math.max(1, a); i < Math.min(b, x.length); i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
    return m;
  };

  /** Start the source from its beginning at a known context time and capture it. */
  async function runSource(kind: "test" | "vox", seconds: number, settings: Parameters<AutoPitchApp["set"]>[0]) {
    const audio = app.engine!;
    await taps();
    app.set(settings);
    const when = audio.ctx.currentTime + 0.5;
    if (kind === "test") audio.useTest(when);
    else await audio.useVox();
    await new Promise((r) => setTimeout(r, 300)); // settle (glide state, detectors)
    const cap = startCapture(seconds, audio.ctx.currentTime + 0.3).then((c) => {
      if (kind === "test") c.phraseT0 = (c.t0 - audio.testStartedAt) % audio.testVoice.duration;
      return c;
    });
    return cap;
  }

  /** Cents statistics of input and output of one run. */
  async function correction(kind: "test" | "vox", seconds: number, settings: Parameters<AutoPitchApp["set"]>[0] & { key?: number; scale?: Scale }) {
    const cap = await runSource(kind, seconds, settings);
    const c = await cap;
    const key = app.settings.key;
    const scale = app.settings.scale;
    const skip = 0.3;
    const [inp, out] = await Promise.all([centsOffScale(c.dry, c.sr, key, scale, skip), centsOffScale(c.out, c.sr, key, scale, skip)]);
    const bi = summary(inp.abs);
    const bo = summary(out.abs);
    exam_last = c;
    return {
      kind,
      settings: { ...app.settings, shifter: app.engine!.shifterOptions },
      input: bi,
      output: bo,
      medianRatio: bi.median! / Math.max(bo.median!, 1e-9),
      click: click(c),
      outVoicedRatio: out.voicedRatio,
      inVoicedRatio: inp.voicedRatio,
      cap: c,
    };
  }

  /** The validated click report (click-meter.ts) of a capture made with the current shifter. */
  function click(c: Capture) {
    const audio = app.engine!;
    const o = audio.shifterOptions;
    const blockMs = o?.engine === "stretch" ? (o.blockMs ?? 40) : (o?.windowSize ?? 0.04) * 1000;
    return clickReport(c.out, c.dry, c.sr, audio.shifter?.latency.value ?? 0, Math.round((blockMs / 1000) * c.sr));
  }

  /** Where the largest sample-to-sample jumps of a capture are (seconds), merged within 20 ms. */
  function jumpPeaks(x: Float32Array, sr: number, thr: number) {
    const hits: Array<{ t: number; d: number }> = [];
    for (let i = 1; i < x.length; i++) {
      const d = Math.abs(x[i]! - x[i - 1]!);
      if (d < thr) continue;
      const t = i / sr;
      const last = hits[hits.length - 1];
      if (last && t - last.t < 0.02) last.d = Math.max(last.d, d);
      else hits.push({ t, d });
    }
    return hits;
  }

  /** Amplitude modulation on a steady note: RMS envelope over `windowSec`, depth and the strongest modulation frequency (<= 100 Hz). */
  function steadyAm(x: Float32Array, sr: number, fromSec: number, toSec: number, periodHz: number) {
    const win = Math.max(1, Math.round((Math.ceil(0.008 * periodHz) / periodHz) * sr)); // a whole number of periods, >= 8 ms
    const hop = Math.round(sr / 1000);
    const env: number[] = [];
    for (let a = Math.round(fromSec * sr); a + win < Math.min(x.length, toSec * sr); a += hop) {
      let s = 0;
      for (let i = a; i < a + win; i++) s += x[i]! * x[i]!;
      env.push(Math.sqrt(s / win));
    }
    const sorted = [...env].sort((p, q) => p - q);
    const lo = sorted[Math.floor(sorted.length * 0.02)]!;
    const hi = sorted[Math.floor(sorted.length * 0.98)]!;
    const mean = env.reduce((p, q) => p + q, 0) / env.length;
    // naive DFT of the 1 kHz-sampled envelope
    let bestF = 0;
    let bestA = 0;
    for (let f = 2; f <= 100; f += 1) {
      let re = 0,
        im = 0;
      env.forEach((v, i) => {
        const ph = (2 * Math.PI * f * i) / 1000;
        re += (v - mean) * Math.cos(ph);
        im += (v - mean) * Math.sin(ph);
      });
      const amp = (2 * Math.hypot(re, im)) / env.length / mean;
      if (amp > bestA) {
        bestA = amp;
        bestF = f;
      }
    }
    return { depth: (hi - lo) / (hi + lo), peakModHz: bestF, peakModDepth: bestA, meanRms: mean };
  }

  /** Steady-note AM of the output and the dry input for test-voice note `i` (phrase time, trimmed by `trim` seconds each side). */
  function noteAm(c: Capture, i: number, trim = 0.15) {
    const audio = app.engine!;
    const n = audio.testVoice.notes[i]!;
    const off = c.phraseT0 ?? 0;
    const a = n.start + trim - off;
    const b = n.end - trim - off;
    const targetHz = 440 * 2 ** ((nearestScaleNote(hzToMidi(n.hz), app.settings.key, app.settings.scale) - 69) / 12);
    return { out: steadyAm(c.out, c.sr, a, b, targetHz), dry: steadyAm(c.dry, c.sr, a, b, n.hz), note: i };
  }

  /** The lag (samples) at which the monitor stage best matches the dry input: cross-correlation over [0, maxLag]. */
  function bestLag(c: Capture, fromSec: number, seconds: number, maxLag: number) {
    const a = Math.round(fromSec * c.sr);
    const n = Math.round(seconds * c.sr);
    let best = 0;
    let bestV = -Infinity;
    for (let lag = 0; lag <= maxLag; lag++) {
      let s = 0;
      for (let i = a; i < a + n; i++) s += c.dry[i]! * (c.out[i + lag] ?? 0);
      if (s > bestV) {
        bestV = s;
        best = lag;
      }
    }
    return best;
  }

  /**
   * Run the test voice for `seconds` with everything on and report dropouts four ways: the audio thread's own underrun ratio
   * (AudioContext.renderCapacity), the audio clock against the wall clock, the captured frame count against the asked length and
   * runs of exact digital silence in the output while the dry input is loud, plus main-thread stalls (long tasks, timer gaps).
   */
  async function load(seconds: number) {
    const audio = app.engine!;
    const ctx = audio.ctx as AudioContext & { renderCapacity?: any };
    await taps();
    const caps: Array<{ avg: number; peak: number; under: number }> = [];
    const rc = ctx.renderCapacity;
    if (rc) {
      rc.addEventListener("update", (e: any) => caps.push({ avg: e.averageLoad, peak: e.peakLoad, under: e.underrunRatio }));
      rc.start({ updateInterval: 1 });
    }
    const longTasks: number[] = [];
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push(e.duration)));
    try {
      po.observe({ entryTypes: ["longtask"] });
    } catch {
      /* not supported */
    }
    const gaps: number[] = [];
    let last = performance.now();
    const iv = setInterval(() => {
      const n = performance.now();
      gaps.push(n - last);
      last = n;
    }, 20);
    const w0 = performance.now();
    const c0 = ctx.currentTime;
    const cap = startCapture(seconds, ctx.currentTime + 0.3);
    await new Promise((r) => setTimeout(r, seconds * 1000));
    const c = await cap;
    const wall = (performance.now() - w0) / 1000;
    const clockSec = ctx.currentTime - c0;
    clearInterval(iv);
    po.disconnect();
    rc?.stop();
    // digital-silence holes in the output where the dry input is loud (shifted by the shifter latency)
    const L = audio.shifter?.latency.value ?? 0;
    let holes = 0;
    let run = 0;
    for (let i = L; i < c.out.length; i++) {
      const loud = Math.abs(c.dry[i - L]!) > 0.05;
      if (loud && c.out[i] === 0) run++;
      else {
        if (run > 64) holes++;
        run = 0;
      }
    }
    const loadAvg = caps.length ? caps.reduce((a, b) => a + b.avg, 0) / caps.length : null;
    return {
      seconds,
      capturedFrames: c.out.length,
      expectedFrames: Math.round(seconds * c.sr),
      audioClockSec: clockSec,
      wallSec: wall,
      renderCapacity: rc
        ? {
            updates: caps.length,
            meanLoad: loadAvg,
            peakLoad: Math.max(...caps.map((x) => x.peak)),
            maxUnderrunRatio: Math.max(...caps.map((x) => x.under)),
          }
        : "unsupported",
      silenceHoles: holes,
      longTasks: { n: longTasks.length, maxMs: Math.max(0, ...longTasks), totalMs: longTasks.reduce((a, b) => a + b, 0) },
      timerGapsOver50ms: gaps.filter((g) => g > 50).length,
      maxTimerGapMs: Math.max(...gaps),
      click: click(c),
    };
  }

  return {
    load,
    impulse: (opts: ShifterOptions, pitch = 0) => measureShifterImpulse(opts, app.engine!.ctx.sampleRate, pitch),
    bestLag,
    noteAm,
    events,
    taps,
    centsOffScale,
    summary,
    maxJump,
    click,
    steadyAm,
    correction,
    jumpPeaks,
    get last() {
      return exam_last;
    },
    runSource,
    startCapture,
    async setShifter(opts: ShifterOptions) {
      return app.changeShifter(opts);
    },
  };
}
