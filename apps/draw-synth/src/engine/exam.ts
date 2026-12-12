// window.__exam: measurement helpers for the interface exam. Everything here is analysis of rendered or captured audio;
// none of it runs unless called from the console / agent-browser.
import type { DrawSynth } from "./app";
import { Chain, VoiceBank, isClick, loadVoiceWorklets, type BankStats, type ClickResult, type MeterResult } from "./bank";
import {
  NOTES,
  NP,
  RATIOS,
  TL,
  applyBrush,
  brushHarmonics,
  fmIndex,
  presetPoints,
  sinePoints,
  spectrumOf,
  tablesFromSpectrum,
  type Brush,
} from "./wave";

const SR = 48000;
const XFW = 96 + 16; // the replacement window the meter and this analysis both use

const maxJump = (x: Float32Array, a: number, b: number) => {
  let m = 0;
  for (let i = Math.max(1, a); i < Math.min(x.length, b); i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};
export const quantile = (v: number[], q: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : NaN;
};

/** ratio of the largest jump around frame F to the larger of the untouched spans before and after (independent of the in-app meter). */
function ratioAt(x: Float32Array, F: number, prevEnd: number, nextStart: number, span = 2400) {
  const around = maxJump(x, F, F + XFW);
  const before = maxJump(x, Math.max(prevEnd, F - span), F);
  const after = maxJump(x, F + XFW, Math.min(nextStart, F + XFW + span));
  const base = Math.max(before, after);
  return { around, before, after, ratio: base > 1e-7 ? around / base : -1 };
}

/** Render a list of notes and replacements offline through the real classes; tap = the voices bus alone, or the master after drive, delay and volume. */
export async function render(opts: {
  seconds: number;
  tap: "voices" | "master";
  notes: { at: number; pc: number; dec: number; step?: number }[];
  repl: { at: number; tab: Float32Array; gain?: number }[];
  stops?: number[];
  wet?: number;
  chain?: { drive?: number; volume?: number };
  drums?: { kind: "k" | "h"; at: number }[];
  fm?: { at: number; idx: number; ratio: number; snap?: boolean }[];
  xfade?: number; // crossfade length in frames (1 = hard switch, the click metric's positive control)
  gain?: number; // level guard sent with every replacement
  morph?: number; // the 變形 knob (0..1)
}) {
  const ctx = new OfflineAudioContext(2, Math.ceil(opts.seconds * SR), SR);
  await loadVoiceWorklets(ctx);
  let bank: VoiceBank;
  let chain: Chain | null = null;
  if (opts.tap === "master") {
    chain = new Chain(ctx, { drive: opts.chain?.drive ?? 0.5, volume: opts.chain?.volume ?? 0.6, wet: opts.wet });
    await chain.ready;
    bank = chain.voices;
  } else {
    bank = new VoiceBank(ctx);
    bank.connect(ctx.destination);
  }
  const meterResults: MeterResult[] = [];
  bank.onResult = (r) => meterResults.push(r);
  const clicks: ClickResult[] = [];
  const stats: BankStats[] = [];
  bank.onStats = (st) => stats.push(st);
  if (opts.morph) bank.setMorph(opts.morph);
  bank.onClick = (r) => clicks.push(r);
  if (opts.xfade) bank.setCrossfade(opts.xfade);
  let id = 0;
  for (const n of opts.notes) bank.note(++id, n.at, n.pc, NOTES[n.pc]!, 0.9, n.dec, n.step ?? 0);
  for (const d of opts.drums ?? []) bank.drum(d.kind, ++id, d.at);
  for (const s of opts.stops ?? []) bank.stopVoices(s);
  for (const f of opts.fm ?? []) bank.fm(f.idx, f.ratio, f.at, f.snap);
  for (const r of opts.repl) bank.replace(++id, Float32Array.from(r.tab), r.at, r.gain ?? opts.gain ?? 1);
  await bank.ping(); // an offline render does not wait for port messages: be sure every event is queued before it starts
  const buf = await ctx.startRendering();
  await new Promise((r) => setTimeout(r, 50)); // let the meter's last messages arrive
  return { pcm: buf.getChannelData(0), meterResults, clicks, stats };
}

/** Amplitude (of a sine of that amplitude) at exactly f of x[a .. a+len) through a Hann window. */
export function hann(x: Float32Array, a: number, len: number, f: number) {
  let re = 0;
  let im = 0;
  for (let n = 0; n < len; n++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / len);
    const ph = (2 * Math.PI * f * n) / SR;
    re += x[a + n]! * w * Math.cos(ph);
    im -= x[a + n]! * w * Math.sin(ph);
  }
  return (4 * Math.hypot(re, im)) / len;
}
/** Bessel function of the first kind, integer order (the integral formula; spectrally accurate for these arguments). */
export function besselJ(n: number, x: number) {
  const M = 4096;
  let s = 0;
  for (let i = 0; i < M; i++) {
    const t = (Math.PI * (i + 0.5)) / M;
    s += Math.cos(n * t - x * Math.sin(t));
  }
  return s / M;
}

export const decFor = (T: number) => Math.exp(-6.9 / (T * SR));
export const tabOf = (w: ArrayLike<number>, smooth = 0) => tablesFromSpectrum(spectrumOf(w), smooth, SR);

/**
 * Offline: one sustained note per trial, a replacement tabA -> tabB at each of `phases` phase offsets per note (the notes in `pcs`, default
 * all 6), all in one render. Measures every trial's replacement with the bank's own click metric (worklets.ts). `hard` = a 1-frame crossfade
 * (the positive control: it must be flagged); tabA == tabB is the negative control. `fm` is applied (snapped) before the notes start.
 */
export async function swapTrials(
  tabA: Float32Array,
  tabB: Float32Array,
  o: { phases?: number; hard?: boolean; fm?: { idx: number; ratio: number }; pcs?: number[]; gains?: [number, number] } = {},
) {
  const phases = o.phases ?? 64;
  const pcs = o.pcs ?? [0, 1, 2, 3, 4, 5];
  const slot = Math.round(0.5 * SR);
  const notes: { at: number; pc: number; dec: number }[] = [];
  const repl: { at: number; tab: Float32Array; gain?: number }[] = [];
  const stops: number[] = [];
  const trials: { pc: number; k: number; F: number }[] = [];
  let s = 0;
  for (const pc of pcs)
    for (let k = 0; k < phases; k++) {
      const base = s * slot + 2000;
      stops.push(base - 3000);
      notes.push({ at: base, pc, dec: 1 });
      repl.push({ at: base + 10, tab: tabA, gain: o.gains?.[0] });
      const inc = NOTES[pc]! / SR;
      // the voice's phase at frame base + d is (0.125 + (d + 1) * inc) mod 1 (see the bank): pick d so that it is k / phases; 6000 frames = A fully faded in
      const d = Math.ceil(((((k / phases - 0.125) % 1) + 1) % 1) / inc) + 6000;
      repl.push({ at: base + d, tab: tabB, gain: o.gains?.[1] });
      trials.push({ pc, k, F: base + d });
      s++;
    }
  const fm = o.fm ? [{ at: 1, idx: o.fm.idx, ratio: o.fm.ratio, snap: true }] : undefined;
  const { clicks } = await render({ seconds: (s * slot + 4000) / SR, tap: "voices", notes, repl, stops, fm, xfade: o.hard ? 1 : undefined });
  const byFrame = new Map(clicks.map((c) => [c.frame, c]));
  const rs = trials.map((t) => byFrame.get(t.F)).filter((c): c is ClickResult => !!c);
  const worstEx = rs.reduce((m, c) => Math.max(m, c.excess), 0);
  return {
    trials: trials.length,
    measured: rs.length,
    flagged: rs.filter(isClick).length,
    worstExcess: worstEx,
    worstExcessDb: worstEx > 0 ? 20 * Math.log10(worstEx) : -Infinity,
    worstRatio: rs.reduce((m, c) => Math.max(m, c.ratio), 0),
    medianRatio: quantile(
      rs.map((c) => c.ratio),
      0.5,
    ),
    meanChange: rs.reduce((m, c) => m + c.change, 0) / Math.max(1, rs.length),
  };
}

export function installExam(app: DrawSynth) {
  const exam = {
    app,
    sr: SR,

    /** n replacements into continuously sounding notes: strokes of random brushes, preset flips, smooth sweeps. */
    async replacements(
      o: {
        n?: number;
        spacingMs?: number;
        tap?: "voices" | "master";
        scenario?: "draw" | "preset" | "smooth" | "flip";
        sustain?: boolean;
        wet?: number;
        fm?: { idx: number; ratio: number };
      } = {},
    ) {
      const n = o.n ?? 240;
      const gap = Math.round(((o.spacingMs ?? 20) / 1000) * SR);
      const tap = o.tap ?? "voices";
      const sc = o.scenario ?? "draw";
      const t0 = Math.round(0.4 * SR);
      const seconds = 0.4 + (n * gap) / SR + 0.5;
      const notes = [] as { at: number; pc: number; dec: number; step: number }[];
      for (let t = 0.05; t < seconds - 0.4; t += 0.19)
        notes.push({ at: Math.round(t * SR), pc: Math.floor(Math.random() * 6), dec: decFor(1.0), step: Math.floor(Math.random() * 16) });
      if (o.sustain) {
        notes.length = 0; // six sustained voices (constant level): the untouched baseline does not decay
        for (let pc = 0; pc < 6; pc++) notes.push({ at: 2400 + pc * 97, pc, dec: 1, step: 0 });
      }
      let wave = presetPoints(0);
      const repl: { at: number; tab: Float32Array }[] = [];
      let idx = Math.floor(Math.random() * NP);
      for (let k = 0; k < n; k++) {
        if (sc === "preset") wave = presetPoints(k);
        else if (sc === "flip") wave = presetPoints(k % 2 ? 0 : 2);
        else if (sc === "draw") {
          const brushes: Brush[] = ["pencil", "pencil", "fuzz", "smooth", "eraser"];
          const b = brushes[Math.floor(Math.random() * brushes.length)]!;
          const next = (idx + 1 + Math.floor(Math.random() * 6)) % NP;
          applyBrush(
            wave,
            b,
            { fuzz: 0.7 },
            { index: idx, value: Math.sin(k / 3) },
            { index: next, value: Math.sin((k + 1) / 3) * (0.5 + Math.random() * 0.5) },
          );
          idx = next;
        }
        const smooth = sc === "smooth" ? (k % 40) / 40 : 0.25;
        repl.push({ at: t0 + k * gap, tab: tabOf(wave, smooth) });
      }
      const wet = o.wet;
      const fm = o.fm ? [{ at: 1, idx: o.fm.idx, ratio: o.fm.ratio, snap: true }] : undefined;
      const { pcm, meterResults } = await render({ seconds, tap, notes, repl, wet, fm });
      const rs = repl.map((r, k) =>
        ratioAt(pcm, r.at, k ? repl[k - 1]!.at + XFW : 0, k + 1 < repl.length ? repl[k + 1]!.at : r.at + 4000, Math.min(gap, 24000)),
      );
      const ok = rs.filter((r) => r.ratio >= 0).map((r) => r.ratio);
      const mr = meterResults.filter((r) => r.ratio >= 0).map((r) => r.ratio);
      // Controls (flip / preset only, where the waves repeat): the same notes with each wave in place from the start. A replacement's
      // output is a mix of the old and new wave's output, so its jump around the swap is compared with the larger of the two controls'
      // jumps over the same frames: shared coincidences of several voices' edges cancel out of the comparison.
      let ctrl: number[] = [];
      if (sc === "flip" || sc === "preset") {
        const ids = repl.map((_, k) => (sc === "flip" ? (k % 2 ? 0 : 2) : k % 6));
        const wavesUsed = [...new Set(ids)];
        const ctl = new Map<number, Float32Array>();
        for (const wi of wavesUsed)
          ctl.set(wi, (await render({ seconds, tap, notes, wet, fm, repl: [{ at: 1, tab: tabOf(presetPoints(wi), 0.25) }] })).pcm);
        ctrl = repl
          .map((r, k) => {
            const around = maxJump(pcm, r.at, r.at + XFW);
            const prev = k ? ids[k - 1]! : 0; // before the first replacement the default sine is in place
            const c = Math.max(maxJump(ctl.get(ids[k]!)!, r.at, r.at + XFW), k ? maxJump(ctl.get(prev)!, r.at, r.at + XFW) : 0);
            return c > 1e-7 ? around / c : -1;
          })
          .filter((v) => v >= 0);
      }
      return {
        scenario: sc,
        tap,
        n,
        spacingMs: (gap / SR) * 1000,
        usable: ok.length,
        worst: Math.max(...ok),
        p99: quantile(ok, 0.99),
        median: quantile(ok, 0.5),
        over1: ok.filter((v) => v > 1).length,
        over1_05: ok.filter((v) => v > 1.05).length,
        control: ctrl.length
          ? { n: ctrl.length, worst: Math.max(...ctrl), median: quantile(ctrl, 0.5), over1: ctrl.filter((v) => v > 1).length }
          : null,
        meter: { n: mr.length, worst: mr.length ? Math.max(...mr) : null, median: quantile(mr, 0.5) },
      };
    },

    /** One note, one replacement A -> B at every phase offset (64 per note x 6 notes = 384 trials), in one render each of 0.5 s slots. */
    async worstCase(
      o: {
        from?: Float32Array;
        to?: Float32Array;
        tap?: "voices" | "master";
        phases?: number;
        label?: string;
        span?: number;
        fm?: { idx: number; ratio: number };
      } = {},
    ) {
      const from = o.from ?? sinePoints();
      const to = o.to ?? presetPoints(2); // square
      const phases = o.phases ?? 64;
      const slot = Math.round(0.5 * SR);
      const notes: { at: number; pc: number; dec: number }[] = [];
      const repl: { at: number; tab: Float32Array }[] = [];
      const stops: number[] = [];
      const trials: { pc: number; k: number; F: number }[] = [];
      const tabA = tabOf(from);
      const tabB = tabOf(to);
      let s = 0;
      for (let pc = 0; pc < NOTES.length; pc++)
        for (let k = 0; k < phases; k++) {
          const base = s * slot + 2000;
          stops.push(base - 3000);
          notes.push({ at: base, pc, dec: 1 }); // sustained: the untouched baseline must not decay between the edges it is compared with
          repl.push({ at: base + 10, tab: tabA }); // A (not measured; settled long before B)
          const inc = NOTES[pc]! / SR;
          // phase of the voice at frame base + d is (0.125 + (d + 1) * inc) mod 1 (see the bank); pick d so that it equals target
          const target = k / phases;
          let d = Math.ceil(((((target - 0.125) % 1) + 1) % 1) / inc);
          d += 6000; // the replacement lands 125 ms after the note start, A fully faded in
          const F = base + d;
          repl.push({ at: F, tab: tabB });
          trials.push({ pc, k, F });
          s++;
        }
      const fm = o.fm ? [{ at: 1, idx: o.fm.idx, ratio: o.fm.ratio, snap: true }] : undefined;
      const { pcm } = await render({ seconds: (s * slot + 4000) / SR, tap: o.tap ?? "voices", notes, repl, stops, fm });
      const span = o.span ?? 2400;
      const rs = trials.map((t) => ratioAt(pcm, t.F, t.F - 5000, t.F + XFW + span + 10, span));
      const ok = rs.map((r, i) => ({ ...r, ...trials[i]! })).filter((r) => r.ratio >= 0);
      ok.sort((a, b) => b.ratio - a.ratio);
      return {
        label: o.label ?? "sine->square",
        span,
        tap: o.tap ?? "voices",
        trials: trials.length,
        usable: ok.length,
        worst: ok[0]?.ratio,
        worstAt: ok[0] && { pc: ok[0].pc, k: ok[0].k, around: ok[0].around, before: ok[0].before, after: ok[0].after },
        median: quantile(
          ok.map((r) => r.ratio),
          0.5,
        ),
        over1: ok.filter((r) => r.ratio > 1).length,
      };
    },

    /**
     * The click metric (in the bank, see worklets.ts) with its controls, offline: one sustained note, one replacement A -> B at each of
     * `phases` phase offsets per note (6 notes), one render for all. `hard` sets a 1-frame crossfade (the positive control: it must be
     * flagged); `from == to` is the negative control (nothing changes: nothing may be flagged). Returns the worst excess (absolute, full
     * scale 1; dBFS too), the worst ratio (<= 1 for a 96-frame crossfade, ~64 for a hard switch), and how many of the trials are flagged.
     */
    async clickTest(
      o: {
        from?: ArrayLike<number>;
        to?: ArrayLike<number>;
        phases?: number;
        hard?: boolean;
        label?: string;
        fm?: { idx: number; ratio: number };
      } = {},
    ) {
      const r = await swapTrials(tabOf(o.from ?? sinePoints()), tabOf(o.to ?? presetPoints(2)), o);
      return { label: o.label ?? (o.hard ? "hard switch" : "crossfade"), ...r };
    },

    /** Live: summarise what the in-app meter and the bank measured since page load. */
    live() {
      const rs = app.results.filter((r) => r.ratio >= 0);
      const lat = app.latencies.map((l) => l.ms);
      return {
        results: rs.length,
        worst: rs.length ? Math.max(...rs.map((r) => r.ratio)) : null,
        median: rs.length
          ? quantile(
              rs.map((r) => r.ratio),
              0.5,
            )
          : null,
        over1_1: rs.filter((r) => r.ratio > 1.1).length,
        latencyMs: { n: lat.length, median: quantile(lat, 0.5), p95: quantile(lat, 0.95), worst: lat.length ? Math.max(...lat) : null },
        stats: app.stats,
        outputLatencyMs: (app.ctx.outputLatency ?? 0) * 1000,
        baseLatencyMs: app.ctx.baseLatency * 1000,
      };
    },
    resetLive() {
      app.results.length = 0;
      app.latencies.length = 0;
    },

    /** Dump the captured voices bus and find where notes start, from the audio (first non-zero sample after silence) and from the markers. */
    async onsets() {
      const d = await app.dump();
      const a = d.a;
      const audio: number[] = [];
      let silent = 0;
      for (let i = 0; i < a.length; i++) {
        if (Math.abs(a[i]!) > 1e-9) {
          if (silent >= 2400) audio.push(d.firstFrame + i);
          silent = 0;
        } else silent++;
      }
      const marks: number[] = [];
      for (let i = 0; i < d.m.length; i++) if (d.m[i]! & 2) marks.push(d.firstFrame + i);
      return {
        firstFrame: d.firstFrame,
        frames: a.length,
        audioOnsets: audio.slice(0, 40),
        noteMarkers: marks.slice(0, 60),
        startWhen: app.clockStartWhen,
        sr: SR,
      };
    },
    /** Harmonic amplitudes (dB re the fundamental) of each note in the capture, from a 4096-frame window after its attack (single notes only). */
    async noteSpectra(o: { from?: number; len?: number; harmonics?: number } = {}) {
      const d = await app.dump();
      const len = o.len ?? 4096;
      const H = o.harmonics ?? 8;
      const marks: number[] = [];
      for (let i = 0; i < d.m.length; i++) if (d.m[i]! & 2) marks.push(i);
      const out: { frame: number; f0: number; db: number[]; peak: number }[] = [];
      for (const i of marks) {
        const a = i + (o.from ?? 1200);
        if (a + len > d.a.length) continue;
        const amp = (f: number) => {
          let re = 0;
          let im = 0;
          for (let n = 0; n < len; n++) {
            const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / len);
            const ph = (2 * Math.PI * f * n) / SR;
            re += d.a[a + n]! * w * Math.cos(ph);
            im -= d.a[a + n]! * w * Math.sin(ph);
          }
          return Math.hypot(re, im);
        };
        let best = NOTES[0]!;
        let bestA = 0;
        for (const f of NOTES) {
          const v = amp(f);
          if (v > bestA) {
            bestA = v;
            best = f;
          }
        }
        let pk = 0;
        for (let n = 0; n < len; n++) pk = Math.max(pk, Math.abs(d.a[a + n]!));
        out.push({
          frame: d.firstFrame + i,
          f0: best,
          db: Array.from({ length: H }, (_, k) => 20 * Math.log10((amp(best * (k + 1)) + 1e-12) / bestA)),
          peak: pk,
        });
      }
      return out;
    },
    /** The drive, volume and delay stages, measured from rendered master output (offline, the same Chain the app builds). */
    async fx() {
      const dec = 1;
      const toneNotes = [{ at: 4800, pc: 0, dec }];
      const rep = [{ at: 1, tab: tabOf(sinePoints(), 0) }];
      const h = (x: Float32Array, a: number, len: number, f: number) => {
        let re = 0;
        let im = 0;
        for (let n = 0; n < len; n++) {
          const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / len);
          re += x[a + n]! * w * Math.cos((2 * Math.PI * f * n) / SR);
          im -= x[a + n]! * w * Math.sin((2 * Math.PI * f * n) / SR);
        }
        return Math.hypot(re, im);
      };
      const f0 = NOTES[0]!;
      const out: Record<string, unknown> = {};
      // drive: third harmonic of a sine through the chain (wet 0 so the echo does not colour it)
      for (const d of [0, 0.27, 0.6, 1]) {
        const { pcm } = await render({ seconds: 1.2, tap: "master", notes: toneNotes, repl: rep, wet: 0, chain: { drive: d, volume: 0.6 } });
        const a = 20000;
        out[`drive ${d}`] = {
          H3_dB: +(20 * Math.log10(h(pcm, a, 16384, 3 * f0) / h(pcm, a, 16384, f0))).toFixed(1),
          peak: +Math.max(...pcm.slice(a, a + 16384)).toFixed(3),
        };
      }
      // volume: RMS at the master against the gain it was given
      const rms: number[] = [];
      for (const v of [0.2, 0.4, 0.8]) {
        const { pcm } = await render({ seconds: 1.2, tap: "master", notes: toneNotes, repl: rep, wet: 0, chain: { drive: 0, volume: v } });
        let e = 0;
        for (let i = 20000; i < 36000; i++) e += pcm[i]! * pcm[i]!;
        rms.push(Math.sqrt(e / 16000));
      }
      out["volume rms (gain .2,.4,.8)"] = rms.map((v) => +v.toFixed(4));
      out["volume ratios (expect 2, 2)"] = [+(rms[1]! / rms[0]!).toFixed(3), +(rms[2]! / rms[1]!).toFixed(3)];
      // delay: a 40 ms note burst, then the energy where the echo should land (190 ms later) against the gap before it
      const burst = [{ at: 4800, pc: 2, dec: Math.exp(-6.9 / (0.04 * SR)) }];
      const { pcm } = await render({ seconds: 1.0, tap: "master", notes: burst, repl: rep, chain: { drive: 0, volume: 0.6 } });
      const seg = (a: number, b: number) => {
        let e = 0;
        for (let i = a; i < b; i++) e += pcm[i]! * pcm[i]!;
        return Math.sqrt(e / (b - a));
      };
      const start = 4800;
      const d1 = Math.round(0.19 * SR);
      out["delay"] = {
        direct_rms: +seg(start + 100, start + 1700).toFixed(4),
        gap_rms: +seg(start + 4000, start + d1 - 100).toFixed(6),
        echo1_rms: +seg(start + d1 + 100, start + d1 + 1700).toFixed(4),
        echo2_rms: +seg(start + 2 * d1 + 100, start + 2 * d1 + 1700).toFixed(4),
      };
      return out;
    },
    /** Kick and hat through the real chain: band energies of each hit against the others. */
    async drums() {
      const { pcm } = await render({
        seconds: 1.0,
        tap: "master",
        notes: [],
        repl: [],
        wet: 0,
        chain: { drive: 0, volume: 0.44 },
        drums: [
          { kind: "k", at: 4800 },
          { kind: "h", at: 4800 + 24000 },
        ],
      });
      const band = (a: number, len: number, lo: number, hi: number) => {
        let e = 0;
        for (let f = lo; f < hi; f += 50) {
          let re = 0;
          let im = 0;
          for (let n = 0; n < len; n++) {
            re += pcm[a + n]! * Math.cos((2 * Math.PI * f * n) / SR);
            im -= pcm[a + n]! * Math.sin((2 * Math.PI * f * n) / SR);
          }
          e += re * re + im * im;
        }
        return e;
      };
      const win = (a: number) => ({
        peak: +Math.max(...pcm.slice(a, a + 6000).map(Math.abs)).toFixed(3),
        low_below300: +(band(a, 4096, 20, 300) / (band(a, 4096, 20, 300) + band(a, 4096, 300, 20000))).toFixed(3),
        high_above5k: +(band(a, 2048, 5000, 20000) / (band(a, 2048, 20, 300) + band(a, 2048, 300, 5000) + band(a, 2048, 5000, 20000))).toFixed(3),
      });
      return { kick: win(4800), hat: win(4800 + 24000) };
    },
    // ------------------------------------------------------------------ P2: harmonics view and FM

    /**
     * Two views agree. Renders one sustained note (C3 by default) of the drawn cycle offline through the real bank, measures the amplitude of
     * harmonics 1..32 in the rendered audio (Hann-windowed DFT at exactly k x f0), and compares with the spokes the shell was given
     * (app.spokes) and with the cycle's own spectrum. Then changes ONE spoke with the harmonic pencil (the app's own brush code) and renders again:
     * every other harmonic must stay put. 抹平 and 變形 are off in the render (smooth 0, step 0); the voice scale is 0.5 x velocity 0.9 = 0.45.
     */
    async twoViews(o: { h?: number; amp?: number; pc?: number; floorDb?: number } = {}) {
      const pc = o.pc ?? 0;
      const f0 = NOTES[pc]!;
      const h = o.h ?? 5;
      const wave = app.drawn;
      const shown = Float32Array.from(app.spokes);
      const sp = spectrumOf(wave);
      const measure = async (w: Float32Array) => {
        const { pcm } = await render({
          seconds: 1.0,
          tap: "voices",
          notes: [{ at: 2000, pc, dec: 1 }],
          repl: [{ at: 1, tab: tabOf(w, 0) }],
        });
        return Array.from({ length: 32 }, (_, k) => hann(pcm, 24000, 16384, (k + 1) * f0));
      };
      const SCALE = 0.45;
      const m1 = await measure(wave);
      const rows = m1.map((m, k) => {
        const drawn = Math.hypot(sp.re[k + 1]!, sp.im[k + 1]!);
        return {
          h: k + 1,
          shown: +shown[k]!.toFixed(4),
          drawn: +drawn.toFixed(4),
          measured: +(m / SCALE).toFixed(4),
          dB: drawn > 2e-3 ? +(20 * Math.log10(m / SCALE / drawn)).toFixed(3) : null,
        };
      });
      const used = rows.filter((r) => r.dB !== null);
      const w2 = Float32Array.from(wave);
      const sp2 = spectrumOf(w2);
      const newAmp = o.amp ?? (Math.hypot(sp.re[h]!, sp.im[h]!) > 0.1 ? 0.0 : 0.6);
      brushHarmonics(w2, sp2, "pencil", { fuzz: 0 }, null, { h, a: newAmp });
      const m2 = await measure(w2);
      const others = m1
        .map((m, k) => ({ h: k + 1, db: 20 * Math.log10((m2[k]! + 1e-12) / (m + 1e-12)), a: m / SCALE }))
        .filter((r) => r.h !== h && r.a > (o.floorDb !== undefined ? 10 ** (o.floorDb / 20) : 2e-3));
      return {
        note: NOTES[pc],
        peak: Math.max(...Array.from(wave, Math.abs)),
        harmonics1to16: {
          n: used.filter((r) => r.h <= 16).length,
          maxAbsDb: Math.max(0, ...used.filter((r) => r.h <= 16).map((r) => Math.abs(r.dB!))),
        },
        harmonics1to32: { n: used.length, maxAbsDb: Math.max(0, ...used.map((r) => Math.abs(r.dB!))) },
        shownVsDrawnMaxAbs: Math.max(...rows.map((r) => Math.abs(r.shown - Math.min(1, r.drawn)))),
        rows: rows.slice(0, 16),
        edit: {
          h,
          to: newAmp,
          measuredBefore: +(m1[h - 1]! / SCALE).toFixed(4),
          measuredAfter: +(m2[h - 1]! / SCALE).toFixed(4),
          othersChecked: others.length,
          othersMaxAbsDb: +Math.max(0, ...others.map((r) => Math.abs(r.db))).toFixed(4),
        },
      };
    },

    /** Drive the app's own harmonic-stroke handler (tool: pencil) with spoke amplitudes, as a drag from spoke 1 to 32 would. */
    drawSpokes(amps: number[], tool: "pencil" | "fuzz" | "smooth" | "eraser" = "pencil") {
      (app as unknown as { tool: string }).tool = tool;
      amps.forEach((a, i) => app.harmStroke({ id: 9000, phase: i === 0 ? "begin" : "move", harmonic: i + 1, amplitude: a }));
      app.harmStroke({ id: 9000, phase: "end", harmonic: amps.length, amplitude: amps[amps.length - 1]! });
    },

    /**
     * FM is right. Pure sine drawn (0.85), FM at ratio r and three depths (index I = fmIndex(depth)), one sustained note, no 抹平 / 變形.
     * y = 0.85 sin(2 pi (p + I/(2 pi) sin(2 pi r p))) = 0.85 sum_n J_n(I) sin(2 pi (1 + r n) p). Components with the same |1 + r n| (folding at
     * ratio 1, 2, ...) add with their signs; the table groups them. Measured from the rendered audio at exactly |1 + r n| x f0 and compared in dB
     * with 0.45 x 0.85 x |sum J_n|.
     */
    async fmBessel(o: { ratio?: number; depths?: number[]; pc?: number; orders?: number } = {}) {
      const ratio = o.ratio ?? 3.5;
      const pc = o.pc ?? 0;
      const f0 = NOTES[pc]!;
      const N = o.orders ?? 14;
      const out: Record<string, unknown>[] = [];
      for (const depth of o.depths ?? [0.125, 0.25, 0.5]) {
        const I = fmIndex(depth);
        const { pcm } = await render({
          seconds: 1.0,
          tap: "voices",
          notes: [{ at: 2000, pc, dec: 1 }],
          repl: [{ at: 1, tab: tabOf(sinePoints(), 0) }],
          fm: [{ at: 1, idx: I, ratio, snap: true }],
        });
        // group the orders by the frequency they land on
        const groups = new Map<number, { f: number; sum: number; orders: number[] }>();
        for (let n = -N; n <= N; n++) {
          const f = 1 + ratio * n;
          if (Math.abs(f) < 1e-9) continue;
          const key = Math.round(Math.abs(f) * 1000);
          const g = groups.get(key) ?? { f: Math.abs(f), sum: 0, orders: [] };
          g.sum += Math.sign(f) * besselJ(n, I);
          g.orders.push(n);
          groups.set(key, g);
        }
        const rows = [...groups.values()]
          .map((g) => {
            const expected = 0.45 * 0.85 * Math.abs(g.sum);
            const measured = hann(pcm, 24000, 16384, g.f * f0);
            return {
              orders: g.orders.join("&"),
              f: g.f,
              expected: +expected.toFixed(5),
              measured: +measured.toFixed(5),
              dB: expected > 0.45 * 0.85 * 0.01 ? +(20 * Math.log10(measured / expected)).toFixed(3) : null,
            };
          })
          .sort((a, b) => a.f - b.f);
        const used = rows.filter((r) => r.dB !== null);
        out.push({
          depth,
          index: I,
          ratio,
          sidebandsCompared: used.length,
          maxAbsDb: Math.max(...used.map((r) => Math.abs(r.dB!))),
          folded: rows.filter((r) => r.orders.includes("&")).length,
          rows,
        });
      }
      return out;
    },

    /**
     * Do FM depth and ratio changes click? Six sustained voices of one wave, an FM change every `spacingMs`: the app's smoothed change (snap false) or a hard
     * step (snap true, the negative control). Measure: the largest sample-to-sample jump over the 3000 frames from the change, divided by the larger of
     * the untouched spans before and after it (the same measure P1 uses for replacements).
     */
    async fmClicks(
      o: {
        kind?: "depth" | "ratio" | "mixed";
        n?: number;
        spacingMs?: number;
        snap?: boolean;
        preset?: number;
        fixedDepth?: number;
        fixedRatio?: number;
        voices?: number;
        control?: boolean;
      } = {},
    ) {
      const kind = o.kind ?? "mixed";
      const n = o.n ?? 120;
      const gap = Math.round(((o.spacingMs ?? 200) / 1000) * SR);
      const W = 3000;
      const t0 = Math.round(0.5 * SR);
      const notes = Array.from({ length: o.voices ?? 6 }, (_, pc) => ({ at: 2400 + pc * 97, pc, dec: 1 }));
      const fm: { at: number; idx: number; ratio: number; snap: boolean }[] = [];
      let depth = o.fixedDepth ?? 0.5;
      let ri = 3;
      for (let k = 0; k < n; k++) {
        if (kind !== "ratio") depth = Math.random();
        if (kind !== "depth") {
          let nr = Math.floor(Math.random() * RATIOS.length);
          if (nr === ri) nr = (nr + 1) % RATIOS.length;
          ri = nr;
        }
        // control: the same events carrying the setting that is already in place (nothing changes): what the measure reads on a silent change
        if (o.control) fm.push({ at: t0 + k * gap, idx: fmIndex(o.fixedDepth ?? 0.5), ratio: o.fixedRatio ?? 2, snap: false });
        else fm.push({ at: t0 + k * gap, idx: fmIndex(depth), ratio: o.fixedRatio ?? RATIOS[ri]!, snap: !!o.snap });
      }
      const first = { at: 1, idx: fmIndex(o.fixedDepth ?? 0.5), ratio: o.fixedRatio ?? 2, snap: true };
      const { pcm } = await render({
        seconds: (t0 + n * gap) / SR + 0.3,
        tap: "voices",
        notes,
        repl: [{ at: 1, tab: tabOf(presetPoints(o.preset ?? 5), 0) }],
        fm: [first, ...fm],
      });
      const span = gap - W;
      const rs = fm.map((f) => {
        const around = maxJump(pcm, f.at, f.at + W);
        const before = maxJump(pcm, f.at - span, f.at);
        const after = maxJump(pcm, f.at + W, f.at + W + span);
        return around / Math.max(before, after, 1e-9);
      });
      // what the glide itself does: the product index x ratio (the waveform's steepest slope is ~ proportional to 1 + index x ratio) along the
      // two smoothing paths, against its two end values. Above 1 = the sweep passes through a steeper sound than either end (a sweep, not a step).
      const prod = fm.map((f, k) => {
        const p0 = k ? fm[k - 1]! : first;
        let mx = 0;
        for (let t = 0; t <= 1; t += 0.01) {
          const i = p0.idx + (f.idx - p0.idx) * (1 - Math.exp(-t * 6));
          const r = p0.ratio + (f.ratio - p0.ratio) * (1 - Math.exp(-t * 6 * (0.002 / 0.0015)));
          mx = Math.max(mx, 1 + i * r);
        }
        return mx / Math.max(1 + p0.idx * p0.ratio, 1 + f.idx * f.ratio);
      });
      const glideExcess = (v: number) =>
        rs
          .map((r, k) => ({ r, k }))
          .filter((x) => x.r > v)
          .map((x) => +prod[x.k]!.toFixed(2));
      return {
        kind,
        snap: !!o.snap,
        control: !!o.control,
        voices: o.voices ?? 6,
        n,
        spacingMs: (gap / SR) * 1000,
        worst: Math.max(...rs),
        p99: quantile(rs, 0.99),
        median: quantile(rs, 0.5),
        over1: rs.filter((v) => v > 1).length,
        over1_25: rs.filter((v) => v > 1.25).length,
        glideProductAtEventsOver1_25: glideExcess(1.25),
        glideProductMedianAllEvents: quantile(prod, 0.5),
      };
    },
    /** Live: the jump measure around every FM change (marker bit 4) in the captured voices bus (what the speakers were given), spans up to 6000 frames. */
    async fmLive() {
      const d = await app.dump();
      const marks: number[] = [];
      for (let i = 0; i < d.m.length; i++) if (d.m[i]! & 4) marks.push(i);
      const W = 3000;
      const rows = marks.map((F, k) => {
        const prevEnd = k ? Math.max(marks[k - 1]! + W, F - 6000) : Math.max(0, F - 6000);
        const nextStart = k + 1 < marks.length ? marks[k + 1]! : F + W + 6000;
        const around = maxJump(d.a, F, F + W);
        const before = maxJump(d.a, prevEnd, F);
        const after = maxJump(d.a, F + W, Math.min(nextStart, F + W + 6000));
        const base = Math.max(before, after);
        let noteStart = false; // a note starting inside the measured frames would add its own attack to the jump: leave those events out
        for (let i = prevEnd; i < Math.min(nextStart, F + W + 6000) && !noteStart; i++) noteStart = (d.m[i]! & 2) !== 0;
        return {
          F,
          around,
          ratio: base > 1e-6 && !noteStart ? around / base : -1,
          spanB: F - prevEnd,
          spanA: Math.min(nextStart, F + W + 6000) - F - W,
        };
      });
      const ok = rows.filter((r) => r.ratio >= 0 && r.spanB > 1500 && r.spanA > 1500);
      return {
        events: marks.length,
        usable: ok.length,
        worst: ok.length ? Math.max(...ok.map((r) => r.ratio)) : null,
        median: quantile(
          ok.map((r) => r.ratio),
          0.5,
        ),
        over1_25: ok.filter((r) => r.ratio > 1.25).length,
      };
    },
    TL,
    _render: render,
    _tabOf: tabOf,
  };
  (window as unknown as { __exam: typeof exam }).__exam = exam;
}
