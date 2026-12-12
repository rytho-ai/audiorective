// window.__exam: measurement helpers for the interface exam. Everything here is analysis of rendered or captured audio;
// none of it runs unless called from the console / agent-browser.
import type { DrawSynth } from "./app";
import { Chain, VoiceBank, loadVoiceWorklets, type MeterResult } from "./bank";
import { NOTES, NP, TL, applyBrush, presetPoints, sinePoints, spectrumOf, tablesFromSpectrum, type Brush } from "./wave";

const SR = 48000;
const XFW = 96 + 16; // the replacement window the meter and this analysis both use

const maxJump = (x: Float32Array, a: number, b: number) => {
  let m = 0;
  for (let i = Math.max(1, a); i < Math.min(x.length, b); i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
};
const quantile = (v: number[], q: number) => {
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
async function render(opts: {
  seconds: number;
  tap: "voices" | "master";
  notes: { at: number; pc: number; dec: number; step?: number }[];
  repl: { at: number; tab: Float32Array }[];
  stops?: number[];
  wet?: number;
}) {
  const ctx = new OfflineAudioContext(2, Math.ceil(opts.seconds * SR), SR);
  await loadVoiceWorklets(ctx);
  let bank: VoiceBank;
  let chain: Chain | null = null;
  if (opts.tap === "master") {
    chain = new Chain(ctx, { drive: 0.5, volume: 0.6, wet: opts.wet });
    await chain.ready;
    bank = chain.voices;
  } else {
    bank = new VoiceBank(ctx);
    bank.connect(ctx.destination);
  }
  const meterResults: MeterResult[] = [];
  bank.onResult = (r) => meterResults.push(r);
  let id = 0;
  for (const n of opts.notes) bank.note(++id, n.at, n.pc, NOTES[n.pc]!, 0.9, n.dec, n.step ?? 0);
  for (const s of opts.stops ?? []) bank.stopVoices(s);
  for (const r of opts.repl) bank.replace(++id, Float32Array.from(r.tab), r.at);
  await bank.ping(); // an offline render does not wait for port messages: be sure every event is queued before it starts
  const buf = await ctx.startRendering();
  await new Promise((r) => setTimeout(r, 50)); // let the meter's last messages arrive
  return { pcm: buf.getChannelData(0), meterResults };
}

const decFor = (T: number) => Math.exp(-6.9 / (T * SR));
const tabOf = (w: ArrayLike<number>, smooth = 0) => tablesFromSpectrum(spectrumOf(w), smooth, SR);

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
      const { pcm, meterResults } = await render({ seconds, tap, notes, repl, wet });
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
          ctl.set(wi, (await render({ seconds, tap, notes, wet, repl: [{ at: 1, tab: tabOf(presetPoints(wi), 0.25) }] })).pcm);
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
    async worstCase(o: { from?: Float32Array; to?: Float32Array; tap?: "voices" | "master"; phases?: number; label?: string; span?: number } = {}) {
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
      const { pcm } = await render({ seconds: (s * slot + 4000) / SR, tap: o.tap ?? "voices", notes, repl, stops });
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
    TL,
    _render: render,
    _tabOf: tabOf,
  };
  (window as unknown as { __exam: typeof exam }).__exam = exam;
}
