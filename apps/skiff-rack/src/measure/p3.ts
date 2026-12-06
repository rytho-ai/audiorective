import { emptyPatch, type PatchData } from "../patch/patch";
import { defaultValues, type ModuleType } from "../modules/specs";
import { V, C4_HZ } from "../engine/signal";
import { renderPatch, type Tap } from "./offline";
import { MidiCvModule } from "../engine/modules";
import { bh, gateOnsets, risingCrossings, spectrum, welch } from "./dsp";

/** P3 acceptance measurements: every one renders a patch offline through the real module processors and measures the samples. */

type Mod = [id: string, type: ModuleType, values?: Record<string, number>];
type Wire = [from: string, jack: string, to: string, jack: string];
function build(mods: Mod[], wires: Wire[], settings: Partial<PatchData["settings"]> = {}): PatchData {
  const p = emptyPatch("measure");
  Object.assign(p.settings, settings);
  p.modules = mods.map(([id, type, values], i) => ({ id, type, row: 0, slot: i, values: { ...defaultValues(type), ...values } }));
  p.cables = wires.map(([a, ja, b, jb], i) => ({ id: `c${i + 1}`, from: { module: a, jack: ja }, to: { module: b, jack: jb }, color: "#000" }));
  return p;
}
const tap = (module: string, jack: string): Tap => ({ module, jack });
const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);
const dB = (x: number) => 20 * Math.log10(x);
const noteHz = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

/** VCO pitch: MIDI·CV puts a note on V/Oct (knob at C4), the sine is measured by averaging the rising zero crossings of the last second */
export async function pitch() {
  const rows = [];
  for (const note of [24, 36, 48, 60, 72, 84, 96]) {
    const p = build(
      [
        ["kb", "midicv"],
        ["vco", "vco", { frequency: C4_HZ }],
      ],
      [["kb", "voct", "vco", "voct"]],
    );
    const r = await renderPatch(p, 2.2, [tap("vco", "sin"), tap("vco", "saw")], {
      before: (e) => (e.modules.get("kb") as MidiCvModule).noteOn(note),
    });
    const out: Record<string, number> = {};
    for (const [name, x] of [
      ["sin", r.channels[0]!],
      ["saw", r.channels[1]!],
    ] as const) {
      const z = risingCrossings(x, 0, Math.round(r.sampleRate * 1.0));
      const f = ((z.length - 1) * r.sampleRate) / (z[z.length - 1]! - z[0]!);
      out[name] = +cents(f, noteHz(note)).toFixed(3);
    }
    rows.push({ note, hz: +noteHz(note).toFixed(2), centsSin: out.sin, centsSaw: out.saw });
  }
  return { rows, worstCents: Math.max(...rows.flatMap((r) => [Math.abs(r.centsSin!), Math.abs(r.centsSaw!)])) };
}

/** Aliasing at C6: spectrum of 2^18 samples under a Blackman-Harris window; the highest line that is not a harmonic, against the fundamental */
export async function alias(note = 84) {
  const f0 = noteHz(note);
  const rows = [];
  for (const [name, jack, pw] of [
    ["saw", "saw", 0.5],
    ["pulse 50%", "sqr", 0.5],
    ["pulse 25%", "sqr", 0.25],
    ["pulse 10%", "sqr", 0.1],
    ["tri", "tri", 0.5],
  ] as const) {
    const p = build(
      [
        ["kb", "midicv"],
        ["vco", "vco", { frequency: C4_HZ, pw }],
      ],
      [["kb", "voct", "vco", "voct"]],
    );
    const r = await renderPatch(p, 6.5, [tap("vco", jack)], { before: (e) => (e.modules.get("kb") as MidiCvModule).noteOn(note) });
    const n = 1 << 18,
      fs = r.sampleRate;
    const mag = spectrum(r.channels[0]!, Math.round(fs * 0.5), n, bh(n));
    const bin = (f: number) => (f * n) / fs;
    const fund = Math.max(...Array.from(mag.slice(Math.floor(bin(f0)) - 5, Math.floor(bin(f0)) + 6)));
    const masked = new Uint8Array(mag.length);
    for (let k = 1; k * f0 < fs / 2 + 100; k++)
      for (let b = Math.round(bin(k * f0)) - 24; b <= Math.round(bin(k * f0)) + 24; b++) if (b >= 0 && b < mag.length) masked[b] = 1;
    for (let b = 0; b < Math.ceil(bin(30)); b++) masked[b] = 1; // below 30 Hz: DC and the leaky triangle's slow part
    let worst = 0,
      at = 0;
    for (let b = 0; b < mag.length; b++) if (!masked[b] && mag[b]! > worst) ((worst = mag[b]!), (at = b));
    rows.push({ wave: name, aliasDbBelowFundamental: +(-dB(worst / fund)).toFixed(1), atHz: +((at * fs) / n).toFixed(0) });
  }
  return { f0: +f0.toFixed(2), rows };
}

/** VCF: white noise in, LP out; H(f) = sqrt(Pout/Pin) from Welch spectra. Cutoff = where |H| = -3 dB with Q = 1/sqrt 2; slope from 4x to 8x cutoff */
export async function vcf() {
  const rows = [];
  for (const cutoff of [200, 500, 1000, 3000, 8000]) {
    const p = build(
      [
        ["n", "noise", { level: 0.1 }],
        ["f", "vcf", { cutoff, reso: Math.SQRT1_2, drive: 1, cvamt: 0 }],
      ],
      [["n", "white", "f", "in"]],
    );
    const r = await renderPatch(p, 7, [tap("n", "white"), tap("f", "lp")]);
    const seg = 8192,
      fs = r.sampleRate,
      from = Math.round(fs * 0.5);
    const pin = welch(r.channels[0]!, seg, from),
      pout = welch(r.channels[1]!, seg, from);
    const h = (f: number) => {
      // smooth over +-3 bins
      const b = Math.round((f * seg) / fs);
      let a = 0,
        c = 0;
      for (let k = b - 3; k <= b + 3; k++) ((a += pout[k]!), (c += pin[k]!));
      return Math.sqrt(a / c);
    };
    // find the -3 dB crossing by bisection on the smoothed curve
    let lo = cutoff / 2,
      hi = cutoff * 2;
    for (let i = 0; i < 40; i++) {
      const m = Math.sqrt(lo * hi);
      if (h(m) > Math.SQRT1_2) lo = m;
      else hi = m;
    }
    const f3 = Math.sqrt(lo * hi);
    const slope = cutoff * 8 < (fs / 2) * 0.8 ? dB(h(cutoff * 8)) - dB(h(cutoff * 4)) : null;
    rows.push({
      knobHz: cutoff,
      measuredHz: +f3.toFixed(1),
      errPct: +(((f3 - cutoff) / cutoff) * 100).toFixed(2),
      slopeDbPerOct: slope === null ? null : +slope.toFixed(2),
    });
  }
  return { rows, worstPct: Math.max(...rows.map((r) => Math.abs(r.errPct))) };
}

/** VCF at full resonance with an audio-rate cutoff CV (a VCO into Cutoff at full CV Amt), noise or a saw in; the output must stay finite and bounded */
export async function vcfStable() {
  const rows = [];
  // the CV oscillator sits at 440 Hz (knob) or 440 Hz x 2^3.5 = 4.98 kHz (MIDI·CV note 102 on its V/Oct)
  for (const [label, note, inputJack, inputMod] of [
    ["noise in, CV 440 Hz", 60, "white", "n"],
    ["noise in, CV 4.98 kHz", 102, "white", "n"],
    ["saw in, CV 440 Hz", 60, "saw", "v2"],
    ["saw in, CV 4.98 kHz", 102, "saw", "v2"],
  ] as const) {
    const p = build(
      [
        ["n", "noise", { level: 0.5 }],
        ["v2", "vco", { frequency: 110 }],
        ["kb", "midicv"],
        ["m", "vco", { frequency: 440, fm: 0 }],
        ["f", "vcf", { cutoff: 1500, reso: 22, drive: 2, cvamt: 1 }],
      ],
      [
        [inputMod, inputJack, "f", "in"],
        ["kb", "voct", "m", "voct"],
        ["m", "sin", "f", "cutoff"],
        ["m", "sqr", "f", "reso"],
      ],
    );
    const r = await renderPatch(p, 6, [tap("f", "lp"), tap("f", "bp"), tap("f", "hp")], {
      before: (e) => (e.modules.get("kb") as MidiCvModule).noteOn(note),
    });
    let peak = 0,
      nan = 0,
      sumsq = 0,
      count = 0;
    for (const ch of r.channels)
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i]!;
        if (!Number.isFinite(v)) nan++;
        else {
          peak = Math.max(peak, Math.abs(v));
          sumsq += v * v;
          count++;
        }
      }
    // the last second must not be louder than the first seconds (no run-away)
    const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.slice(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
    const lp = r.channels[0]!;
    rows.push({
      label,
      nonFinite: nan,
      peak: +peak.toFixed(2),
      rmsAll: +Math.sqrt(sumsq / count).toFixed(3),
      rmsFirst: +rms(lp, 48000, 96000).toFixed(3),
      rmsLast: +rms(lp, lp.length - 48000, lp.length).toFixed(3),
    });
  }
  return rows;
}

/** ENV: an LFO square is the gate; attack, decay and release measured from the envelope output */
export async function env() {
  const rows = [];
  for (const [a, d, s, rel] of [
    [0.01, 0.05, 0.5, 0.05],
    [0.1, 0.3, 0.4, 0.3],
    [0.5, 1.0, 0.6, 1.0],
    [0.002, 0.02, 0.2, 0.02],
  ] as const) {
    const lfoRate = 0.1; // 10 s period: 5 s high, 5 s low
    const p = build(
      [
        ["l", "lfo", { rate: lfoRate, level: 1 }],
        ["e", "env", { attack: a, decay: d, sustain: s, release: rel }],
      ],
      [["l", "sqr", "e", "gate"]],
    );
    const r = await renderPatch(p, 21, [tap("e", "env"), tap("l", "sqr")]);
    const fs = r.sampleRate,
      env = r.channels[0]!,
      gate = r.channels[1]!;
    const peak = 2; // 10 V
    const ons = gateOnsets(gate, 0.1);
    const offs: number[] = [];
    for (let i = 1; i < gate.length; i++) if (gate[i - 1]! >= 0.1 && gate[i]! < 0.1) offs.push(i);
    const t0 = ons[1]!; // the second gate (the first starts at 0)
    let ia = t0;
    while (env[ia]! < peak - 1e-6) ia++;
    let id = ia;
    const sus = s * peak;
    while (Math.abs(env[id]! - sus) > 0.01 * (peak - sus)) id++;
    const t1 = offs.find((o) => o > t0)!;
    const start = env[t1 - 1]!;
    let ir = t1;
    while (env[ir]! > 0.01 * start) ir++;
    rows.push({
      knob: { attack: a, decay: d, sustain: s, release: rel },
      measured: { attack: +((ia - t0) / fs).toFixed(4), decay: +((id - ia) / fs).toFixed(4), release: +((ir - t1) / fs).toFixed(4) },
      errPct: {
        attack: +((((ia - t0) / fs - a) / a) * 100).toFixed(2),
        decay: +((((id - ia) / fs - d) / d) * 100).toFixed(2),
        release: +((((ir - t1) / fs - rel) / rel) * 100).toFixed(2),
      },
      triggers: ons.length,
      lfoCycles: Math.round(21 * lfoRate + 0.5),
    });
  }
  return rows;
}

/** SEQ step onsets (gate rising edges) against the sample clock: free-running and following a CLOCK, 60 s */
export async function seqTiming(seconds = 60) {
  const rows = [];
  for (const [label, bpm, sampleRate, viaClock] of [
    ["SEQ free, 120 BPM", 120, 48000, false],
    ["SEQ free, 117.3 BPM", 117.3, 48000, false],
    ["SEQ free, 120 BPM, 44.1 kHz", 120, 44100, false],
    ["CLOCK x2 to SEQ, 120 BPM", 120, 48000, true],
    ["CLOCK x2 to SEQ, 117.3 BPM", 117.3, 48000, true],
    ["CLOCK x2 to SEQ, 131 BPM, 44.1 kHz", 131, 44100, true],
  ] as const) {
    const mods: Mod[] = [["s", "seq", { tempo: bpm }]];
    const wires: Wire[] = [];
    if (viaClock) {
      mods.push(["c", "clock"]);
      wires.push(["c", "x2", "s", "clock"]);
    }
    const p = build(mods, wires, { tempo: bpm });
    const r = await renderPatch(p, seconds + 0.5, [tap("s", "gate")], { sampleRate });
    const ons = gateOnsets(r.channels[0]!);
    const step = 60 / bpm / 2;
    let worst = 0;
    ons.forEach((s, n) => (worst = Math.max(worst, Math.abs(s / sampleRate - n * step))));
    rows.push({ label, onsets: ons.length, expected: Math.floor(seconds / step) + 1, worstErrMs: +(worst * 1000).toFixed(4) });
  }
  return rows;
}

/** CLOCK-driven SEQ and LFO (Sync) over `seconds`: every LFO cycle must start on the same sample as every 8th SEQ step */
export async function phase(seconds = 300) {
  const p = build(
    [
      ["c", "clock"],
      ["s", "seq", { length: 8 }],
      ["l", "lfo", { rate: 0.5, level: 1, sync: 1 }],
    ],
    [
      ["c", "x2", "s", "clock"],
      ["c", "x1", "l", "clock"],
    ],
    { tempo: 120 },
  );
  const r = await renderPatch(p, seconds, [tap("l", "sqr"), tap("s", "trig"), tap("c", "x1")]);
  const fs = r.sampleRate;
  const lfo = gateOnsets(r.channels[0]!, 0.01);
  const trig = gateOnsets(r.channels[1]!, 1);
  const beats = gateOnsets(r.channels[2]!, 1);
  let worst = 0,
    pairs = 0;
  lfo.forEach((s, j) => {
    const t = trig[8 * j];
    if (t === undefined) return;
    pairs++;
    worst = Math.max(worst, Math.abs(s - t));
  });
  // and every beat pulse against the ideal 0.5 s grid
  let beatWorst = 0;
  beats.forEach((s, n) => (beatWorst = Math.max(beatWorst, Math.abs(s - n * 0.5 * fs))));
  return {
    seconds,
    lfoCycles: lfo.length,
    seqSteps: trig.length,
    beatPulses: beats.length,
    pairs,
    worstLfoVsSeqStep0Samples: worst,
    worstBeatErrSamples: beatWorst,
    fs,
  };
}

/** VCO PW knob and PWM jack: duty cycle of the square output; and SEQ Reset: the next step after a reset edge is step 1 */
export async function deadControls() {
  const out: Record<string, unknown> = {};
  // PW knob
  const duties = [];
  for (const pw of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const r = await renderPatch(build([["v", "vco", { frequency: 220, pw }]], []), 1, [tap("v", "sqr")]);
    const x = r.channels[0]!.slice(4800);
    duties.push({ pw, duty: +(x.filter((v) => v > 0).length / x.length).toFixed(4) });
  }
  out.pwKnob = duties;
  // PWM: a 1 Hz rising saw (+-5 V) into PWM moves the width by +-0.4
  const r = await renderPatch(
    build(
      [
        ["l", "lfo", { rate: 1, level: 1 }],
        ["v", "vco", { frequency: 220, pw: 0.5 }],
      ],
      [["l", "saw", "v", "pwm"]],
    ),
    1,
    [tap("v", "sqr"), tap("l", "saw")],
  );
  const sq = r.channels[0]!,
    sw = r.channels[1]!,
    w = 4800;
  out.pwm = [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => {
    const a = Math.round(t * 48000) - w / 2;
    const seg = sq.slice(a, a + w);
    const meanSaw = sw.slice(a, a + w).reduce((s, v) => s + v, 0) / w;
    return { t, duty: +(seg.filter((v) => v > 0).length / w).toFixed(3), expected: +Math.min(0.95, Math.max(0.05, 0.5 + meanSaw * 0.4)).toFixed(3) };
  });
  // SEQ Reset: LFO square (0.7 Hz) resets a clocked SEQ; the first step after each reset must be step 1 (CV of step 1)
  const rr = await renderPatch(
    build(
      [
        ["c", "clock"],
        ["s", "seq"],
        ["l", "lfo", { rate: 0.7, level: 1 }],
      ],
      [
        ["c", "x2", "s", "clock"],
        ["l", "sqr", "s", "reset"],
      ],
    ),
    10,
    [tap("s", "cv"), tap("s", "trig"), tap("l", "sqr")],
  );
  const cv = rr.channels[0]!,
    trig = gateOnsets(rr.channels[1]!, 1),
    resets = gateOnsets(rr.channels[2]!, 0.01).filter((x) => x > 0);
  const step1 = (5 / 12) * V; // SEQ_SCALE[3] = 5 semitones
  out.seqReset = resets.map((rs) => {
    const next = trig.find((t) => t > rs)!;
    return {
      resetAtS: +(rs / 48000).toFixed(3),
      nextStepAtS: +(next / 48000).toFixed(3),
      cvOfThatStep: +cv[next + 20]!.toFixed(4),
      isStep1: Math.abs(cv[next + 20]! - step1) < 1e-4,
    };
  });
  return out;
}

export async function noiseCal() {
  const rows = [];
  for (const colour of [0, 0.5, 1]) {
    const r = await renderPatch(build([["n", "noise", { level: 1, colour }]], []), 4, [tap("n", "white"), tap("n", "pink")]);
    const rms = (x: Float32Array) => Math.sqrt(x.slice(48000).reduce((s, v) => s + v * v, 0) / (x.length - 48000));
    const pinkSpec = welch(r.channels[1]!, 8192, 48000);
    const band = (f: number) => {
      const b = Math.round((f * 8192) / 48000);
      let a = 0;
      for (let k = b - 30; k <= b + 30; k++) a += pinkSpec[k]!;
      return a;
    };
    const slope = (10 * Math.log10(band(8000) / band(1000))) / 3;
    rows.push({ colour, rmsWhite: +rms(r.channels[0]!).toFixed(3), rmsPink: +rms(r.channels[1]!).toFixed(3), dbPerOctave: +slope.toFixed(2) });
  }
  return rows;
}

/** how much the oversampled VCO costs: offline render time against the length rendered, 1 and 8 VCOs, all four outputs in use or only the sine */
export async function cpu(seconds = 20) {
  const rows = [];
  for (const [label, n, jacks] of [
    ["1 VCO, sine only", 1, ["sin"]],
    ["1 VCO, all four outputs", 1, ["sin", "tri", "saw", "sqr"]],
    ["8 VCOs, sine only", 8, ["sin"]],
    ["8 VCOs, all four outputs", 8, ["sin", "tri", "saw", "sqr"]],
  ] as const) {
    const mods: Mod[] = Array.from({ length: n }, (_, k) => [`v${k}`, "vco", { frequency: 110 * (1 + k / 8) }] as Mod);
    const taps = mods.flatMap(([id]) => jacks.map((j) => tap(id, j)));
    const t0 = performance.now();
    await renderPatch(build(mods, []), seconds, taps);
    const ms = performance.now() - t0;
    rows.push({ label, renderMs: Math.round(ms), timesRealtime: +((seconds * 1000) / ms).toFixed(1) });
  }
  return rows;
}

(window as unknown as { p3: unknown }).p3 = { cpu, pitch, alias, vcf, vcfStable, env, seqTiming, phase, deadControls, noiseCal };
