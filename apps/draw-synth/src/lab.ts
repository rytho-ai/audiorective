// Offline measurement lab (?lab): renders the real engine in an OfflineAudioContext and measures the output.
// Everything it reports is computed from rendered samples. Results are exposed on window.__lab for agent-browser.
import { renderTimeline, type RenderAction } from "@audiorective/clock";
import { DrawEngine, RATIOS, bpmOf } from "./engine/engine";
import { N, PRESETS, harmonics, sineWave } from "./engine/wave";

const SR = 48000;
type Setup = (e: DrawEngine, ctx: OfflineAudioContext) => void | Promise<void>;
type Hook = { at: number; run: (e: DrawEngine) => unknown };

/** One offline render of the real engine; `setup` runs before the first sample, hooks at audio times. Channel 0 returned. */
export async function render(seconds: number, setup: Setup, hooks: Hook[] = [], opts: { clean?: boolean } = {}) {
  let eng!: DrawEngine;
  const actions: RenderAction[] = hooks.map((h) => ({ at: h.at, run: () => h.run(eng) as Promise<void> | void }));
  const buf = await renderTimeline({ seconds, channels: 2, sampleRate: SR, actions, tickInterval: 0.01 }, async (ctx, tick) => {
    eng = await DrawEngine.create(ctx, tick);
    eng.drums = false;
    if (opts.clean) {
      eng.setFader("drive", 0);
      eng.synth.delay.params.wet.value = 0;
    }
    await setup(eng, ctx as OfflineAudioContext);
    await eng.synth.vco.settled();
  });
  return { y: buf.getChannelData(0), e: eng };
}

const chord = (e: DrawEngine, t = 0.05, dur = 1.5) => {
  [1, 3, 4].forEach((s) => e.synth.note(s, t, dur));
  e.synth.flushOffs(Infinity);
};

// ---- click metrics -----------------------------------------------------------------------------------------------
const maxJump = (a: Float32Array, i0: number, i1: number) => {
  let m = 0;
  for (let i = Math.max(1, i0); i < Math.min(a.length, i1); i++) m = Math.max(m, Math.abs(a[i] - a[i - 1]));
  return m;
};
export interface ClickScore {
  briefRatio: number; // the brief's metric: largest jump around the replacement / untouched before and after (blind on steep waves)
  dRel: number; // |A - ((1-m)O + mN)| / max|N-O| : departure from the ideal crossfade (table swaps with a known frame and fade)
  mStep: number; // largest step of the crossfade fraction m = (A-O)/(N-O) between neighbouring well-conditioned samples (0 = none seen)
}
/** O: untouched render, N: new wave from the start, A: swapped at `frame` with `fade` seconds. */
export function score(O: Float32Array, N_: Float32Array, A: Float32Array, frame: number, fade: number, win = Math.round(0.15 * SR)): ClickScore {
  const fadeN = Math.max(1, Math.round(fade * SR));
  const w = Math.round(0.02 * SR);
  const i0 = frame - 2,
    i1 = frame + Math.max(fadeN, win) + 2;
  const before = maxJump(A, frame - 2 * w, frame - 1),
    after = maxJump(A, i1, i1 + 2 * w);
  const briefRatio = maxJump(A, frame - w, frame + fadeN + w) / Math.max(1e-9, Math.max(before, after));
  let fmax = 0;
  for (let i = i0; i < i1; i++) fmax = Math.max(fmax, Math.abs(N_[i] - O[i]));
  let dmax = 0,
    mStep = 0,
    prev = NaN;
  for (let i = i0; i < i1; i++) {
    const m = Math.min(1, Math.max(0, (i - frame) / fadeN));
    dmax = Math.max(dmax, Math.abs(A[i] - ((1 - m) * O[i] + m * N_[i])));
    const F = N_[i] - O[i];
    if (Math.abs(F) > 0.25 * fmax && fmax > 1e-6) {
      const mm = (A[i] - O[i]) / F;
      if (!Number.isNaN(prev)) mStep = Math.max(mStep, Math.abs(mm - prev));
      prev = mm;
    } else prev = NaN;
  }
  return { briefRatio, dRel: fmax > 1e-4 ? dmax / fmax : 0, mStep };
}
/** On the clean chain (no drive, no delay) the output is linear in the table, so dRel is exact; behind the drive only mStep is valid. */
export const flagged = (s: ClickScore, clean: boolean) => (clean && (s.dRel > 0.05 || s.mStep > 0.2)) || (!clean && s.mStep > 0.5);

type Trial = {
  kind?: "table" | "linear" | "smoothcarrier";
  name: string;
  apply: (e: DrawEngine) => unknown;
  seconds?: number;
  base?: (e: DrawEngine) => void;
  loop?: boolean;
  at?: number;
  win?: number;
};

/** O / N / A renders for one change. `frame` of A comes from the engine's own replacement record (or the change time for knobs). */
export async function trial(t: Trial, atOffset = 0, clean = false) {
  const secs = t.seconds ?? 0.8;
  const at = (t.at ?? 0.3) + atOffset;
  const setup: Setup = (e) => {
    t.base?.(e);
    if (t.loop) {
      e.pending = [1, 0, 3, 0, 4, 0, 1, 3, 0, 4, 0, 1, 0, 3, 0, 4];
      e.heard = [...e.pending];
      e.setFader("tempo", (120 - 70) / 90);
      e.start(0);
    } else chord(e);
  };
  const o = { clean };
  const O = await render(secs, setup, [], o);
  const N_ = await render(
    secs,
    async (e, c) => {
      await setup(e, c);
      t.apply(e);
    },
    [],
    o,
  );
  const A = await render(
    secs,
    setup,
    [
      {
        at,
        run: async (e) => {
          t.apply(e);
          await e.idle();
        },
      },
    ],
    o,
  );
  const rec = A.e.replacements[A.e.replacements.length - 1];
  // frame: where the library says the new wave starts; for knob/FM changes the (quantum-aligned) change time
  const frame = (t.kind === undefined || t.kind === "table") && rec?.frame ? rec.frame : Math.round(at * SR) - 128;
  const fade = rec ? 0.005 : t.win ? 0.005 : 0.005;
  const s = score(O.y, N_.y, A.y, frame, fade, Math.round((t.win ?? 0.15) * SR));
  // first output sample that differs from the untouched render, against the frame the library reported
  let firstDiff = -1;
  for (let i = Math.max(0, frame - 2000); i < A.y.length; i++)
    if (Math.abs(A.y[i] - O.y[i]) > 1e-7) {
      firstDiff = i;
      break;
    }
  return {
    name: t.name,
    clean,
    ...s,
    frame,
    firstDiff,
    flagged: t.kind === "smoothcarrier" ? s.briefRatio > 1.5 : t.kind === "linear" ? s.mStep > 0.2 : flagged(s, clean),
  };
}

// ---- trial families ---------------------------------------------------------------------------------------------
let seed = 99;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const strokeGesture = (tool: "pencil" | "fuzz" | "smooth" | "eraser") => {
  const id = Math.floor(rnd() * 1e6);
  const i0 = Math.floor(rnd() * N),
    len = 20 + Math.floor(rnd() * 80),
    v0 = rnd() * 2 - 1,
    v1 = rnd() * 2 - 1;
  return (e: DrawEngine) => {
    e.tool = tool;
    e.stroke({ id, phase: "begin", surface: "dish", index: i0, value: v0 });
    for (let k = 1; k <= 6; k++)
      e.stroke({ id, phase: "move", surface: "dish", index: (i0 + Math.round((len * k) / 6)) % N, value: v0 + ((v1 - v0) * k) / 6 });
    e.stroke({ id, phase: "end", surface: "dish", index: (i0 + len) % N, value: v1 });
  };
};
export const families: Record<string, (k: number) => Trial> = {
  pencil: (k) => ({ name: `pencil#${k}`, apply: strokeGesture("pencil") }),
  fuzz: (k) => ({ name: `fuzz#${k}`, apply: strokeGesture("fuzz") }),
  smoothbrush: (k) => ({ name: `smoothbrush#${k}`, apply: strokeGesture("smooth") }),
  eraser: (k) => ({ name: `eraser#${k}`, apply: strokeGesture("eraser") }),
  undo: (k) => {
    const g = strokeGesture("pencil");
    return {
      name: `undo#${k}`,
      base: (e) => {
        g(e);
        e.undoStack.length = 1;
      },
      apply: (e) => e.undo(),
    };
  },
  preset: (k) => ({ name: `preset#${k}`, apply: (e) => e.stepPreset(k % 2 ? 1 : -1) }),
  smooth: (k) => ({
    name: `smoothknob#${k}`,
    apply: (e) => {
      e.setKnob("smooth", 0.25 + 0.7 * ((k % 5) / 5 + 0.1));
    },
  }),
  morph: (k) => ({
    kind: "linear",
    name: `morph#${k}`,
    loop: true,
    seconds: 1.4,
    win: 0.6,
    base: (e) => e.setKnob("morph", 0.2),
    apply: (e) => e.setKnob("morph", 0.9),
    at: 0.5 + 0.013 * k,
  }),
  fmdepth: (k) => ({
    kind: "smoothcarrier",
    name: `fmdepth#${k}`,
    base: (e) => {
      e.drawn = sineWave();
      e.setKnob("smooth", 0);
      e.synth.env.params.sustain.value = 1;
      e.setDepth(0.1);
    },
    apply: (e) => e.setDepth(0.3 + 0.06 * (k % 7)),
  }),
  fmratio: (k) => ({
    kind: "smoothcarrier",
    name: `fmratio#${k}`,
    base: (e) => {
      e.drawn = sineWave();
      e.setKnob("smooth", 0);
      e.synth.env.params.sustain.value = 1;
      e.setDepth(0.5);
    },
    apply: (e) => e.stepRatio(k % 2 ? 1 : -1),
  }),
};

/** Positive and negative controls, on the worst case: sine -> square, swap instant swept over one cycle of the note. */
export async function sineToSquare(nPhase = 32, clean = false) {
  const sq = PRESETS[1].make(),
    sine = sineWave();
  const T = 1 / 164.81; // E3 alone
  const note = (e: DrawEngine) => {
    e.drawn = new Float32Array(sine);
    e.setKnob("smooth", 0);
    e.synth.env.params.sustain.value = 1;
    e.synth.note(3, 0.05, 1.5);
    e.synth.flushOffs(Infinity);
  };
  const noteN = (e: DrawEngine) => {
    e.drawn = new Float32Array(sq);
    e.setKnob("smooth", 0);
    e.synth.env.params.sustain.value = 1;
    e.synth.note(3, 0.05, 1.5);
    e.synth.flushOffs(Infinity);
  };
  const O = await render(0.8, note, [], { clean });
  const Nn = await render(0.8, noteN, [], { clean });
  const t0 = 0.3;
  const out: Record<string, { worstBrief: number; worstD: number; worstM: number; flaggedCount: number }> = {};
  const modes: [string, number, boolean][] = [
    ["positive: hard switch (fade 0)", 0, true],
    ["negative: 5 ms crossfade (library default)", 0.005, true],
    ["negative: no change (same wave)", 0.005, false],
  ];
  for (const [label, fade, change] of modes) {
    let wb = 0,
      wd = 0,
      wm = 0,
      fc = 0;
    for (let j = 0; j < nPhase; j++) {
      const at = t0 + (T * j) / nPhase;
      const tgt = change ? sq : sine;
      let fr = 0;
      const A = await render(
        0.8,
        note,
        [
          {
            at: t0 - 0.01,
            run: async (e) => {
              const r = await e.synth.setWave(tgt, at, fade);
              fr = r.frame;
            },
          },
        ],
        { clean },
      );
      // the ideal is a 5 ms crossfade: judge the hard switch against that expectation
      const s = score(O.y, change ? Nn.y : O.y, A.y, fr, 0.005);
      wb = Math.max(wb, s.briefRatio);
      wd = Math.max(wd, s.dRel);
      wm = Math.max(wm, s.mStep);
      if (flagged(s, clean)) fc++;
    }
    out[label] = { worstBrief: wb, worstD: wd, worstM: wm, flaggedCount: fc };
  }
  return out;
}

/** Controls for the smooth-carrier metric: sine -> sine+2nd harmonic, hard switch (positive) vs library crossfade / no change (negative). */
export async function smoothControls(nPhase = 24) {
  const w2 = Float32Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N) + 0.4 * Math.sin((4 * Math.PI * i) / N));
  const sine = sineWave(),
    T = 1 / 164.81;
  const base = (e: DrawEngine) => {
    e.drawn = new Float32Array(sine);
    e.setKnob("smooth", 0);
    e.synth.env.params.sustain.value = 1;
    e.synth.note(3, 0.05, 1.5);
    e.synth.flushOffs(Infinity);
  };
  const O = await render(0.8, base, [], { clean: true });
  const res: Record<string, { worstBrief: number; flagged: number }> = {};
  for (const [label, fade, change] of [
    ["positive: hard switch", 0, true],
    ["negative: 5 ms crossfade", 0.005, true],
    ["negative: no change", 0.005, false],
  ] as const) {
    let wb = 0,
      fc = 0;
    for (let j = 0; j < nPhase; j++) {
      let fr = 0;
      const at = 0.3 + (T * j) / nPhase;
      const A = await render(
        0.8,
        base,
        [
          {
            at: 0.29,
            run: async (e) => {
              fr = (await e.synth.setWave(change ? w2 : sine, at, fade)).frame;
            },
          },
        ],
        { clean: true },
      );
      const sc = score(O.y, O.y, A.y, fr, 0.005);
      wb = Math.max(wb, sc.briefRatio);
      if (sc.briefRatio > 1.5) fc++;
    }
    res[label] = { worstBrief: wb, flagged: fc };
  }
  return res;
}

export async function runFamilies(per: number, clean = true, only?: string[]) {
  const rows: any[] = [];
  for (const [fam, mk] of Object.entries(families)) {
    if (only && !only.includes(fam)) continue;
    for (let k = 0; k < per; k++) {
      try {
        rows.push({ fam, ...(await trial(mk(k), (k % 17) * 0.00137, clean)) });
      } catch (err) {
        rows.push({ fam, name: `${fam}#${k}`, error: String(err) });
      }
    }
  }
  return rows;
}

// ---- spectrum measurements --------------------------------------------------------------------------------------
/** Amplitude of the component at `f` Hz (Hann-windowed projection over y[i0..i1)). */
export function toneAmp(y: Float32Array, f: number, i0: number, i1: number): number {
  let re = 0,
    im = 0,
    ws = 0;
  for (let i = i0; i < i1; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - i0)) / (i1 - i0));
    const ph = (2 * Math.PI * f * i) / SR;
    re += w * y[i] * Math.cos(ph);
    im += w * y[i] * Math.sin(ph);
    ws += w;
  }
  return (2 * Math.hypot(re, im)) / ws;
}
const F0 = 440 * 2 ** ((48 - 69) / 12); // C3
const sustain = (e: DrawEngine) => {
  e.synth.env.params.sustain.value = 1;
  e.setKnob("smooth", 0);
  e.synth.note(1, 0.05, 2.5);
  e.synth.flushOffs(Infinity);
};
const spectrum = (y: Float32Array, kmax: number) =>
  Array.from({ length: kmax }, (_, k) => toneAmp(y, F0 * (k + 1), Math.round(0.8 * SR), Math.round(2.4 * SR)));
const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));

/** Two views agree: draw spokes in the harmonics view (real harmStroke events), render, compare harmonics 1-16 with the spokes. */
export async function twoViews() {
  const ref = await render(
    2.7,
    (e) => {
      e.drawn = sineWave();
      sustain(e);
    },
    [],
    { clean: true },
  );
  const G = spectrum(ref.y, 1)[0]; // output amplitude of a unit sine = the chain gain
  const amps = Array.from({ length: 16 }, (_, k) => (0.12 / (1 + 0.3 * k)) * (k % 3 === 2 ? 0.5 : 1));
  const draw = (e: DrawEngine, edit?: [number, number]) => {
    e.drawn = sineWave();
    sustain(e);
    amps.forEach((a, k) => {
      const id = 10 + k;
      e.harmStroke({ id, phase: "begin", harmonic: k + 1, amplitude: a });
      e.harmStroke({ id, phase: "end", harmonic: k + 1, amplitude: a });
    });
    if (edit) {
      e.harmStroke({ id: 99, phase: "begin", harmonic: edit[0], amplitude: edit[1] });
      e.harmStroke({ id: 99, phase: "end", harmonic: edit[0], amplitude: edit[1] });
    }
  };
  let spokes: Float32Array, spokes2: Float32Array;
  const r1 = await render(
    2.7,
    (e) => {
      draw(e);
      spokes = e.harmView();
    },
    [],
    { clean: true },
  );
  const r2 = await render(
    2.7,
    (e) => {
      draw(e, [5, 0.11]);
      spokes2 = e.harmView();
    },
    [],
    { clean: true },
  );
  const m1 = spectrum(r1.y, 16).map((a) => a / G),
    m2 = spectrum(r2.y, 16).map((a) => a / G);
  const diff = m1.map((a, k) => db(a) - db(spokes![k]));
  const diff2 = m2.map((a, k) => db(a) - db(spokes2![k]));
  const others = m1.map((a, k) => (k === 4 ? 0 : Math.abs(db(m2[k]) - db(a))));
  return {
    chainGain: G,
    drawnSpokes: Array.from(spokes!).slice(0, 16),
    measured: m1,
    dbDiff: diff,
    maxAbsDbDiff: Math.max(...diff.map(Math.abs)),
    afterEdit_dbDiff: diff2,
    maxAbsDbDiffAfterEdit: Math.max(...diff2.map(Math.abs)),
    othersChangeDb: others,
    maxOthersChangeDb: Math.max(...others),
    editedSpokeMeasuredDb: [db(m1[4]), db(m2[4])],
  };
}

/** Bessel J_n(beta) by the integral definition (independent of the app's maths). */
const J = (n: number, beta: number) => {
  let s = 0;
  const M = 4000;
  for (let i = 0; i < M; i++) {
    const t = (Math.PI * (i + 0.5)) / M;
    s += Math.cos(n * t - beta * Math.sin(t));
  }
  return s / M;
};
/** FM: pure sine carrier, ratio 1: harmonic h of sin(x + b sin x) has amplitude |J(h-1) - (-1)^(h+1) J(h+1)|. */
export async function fmBessel() {
  const rows: any[] = [];
  const ref = await render(
    2.7,
    (e) => {
      e.drawn = sineWave();
      sustain(e);
    },
    [],
    { clean: true },
  );
  const G = spectrum(ref.y, 1)[0];
  for (const depth of [0.125, 0.3125, 0.625]) {
    const beta = 8 * depth;
    const r = await render(
      2.7,
      (e) => {
        e.drawn = sineWave();
        sustain(e);
        e.setDepth(depth);
        e.stepRatio(1);
        e.stepRatio(-1);
      },
      [],
      { clean: true },
    );
    const meas = spectrum(r.y, 14).map((a) => a / G);
    const exp = Array.from({ length: 14 }, (_, k) => {
      const h = k + 1;
      return Math.abs(J(h - 1, beta) - (h % 2 ? 1 : -1) * J(h + 1, beta));
    });
    const per = meas.map((m, k) => ({ h: k + 1, expected_dB: db(exp[k]), measured_dB: db(m), diff_dB: db(m) - db(exp[k]), expected: exp[k] }));
    const sig = per.filter((p) => p.expected > 0.01); // sidebands above -40 dB
    rows.push({ depth, beta, maxAbsDiff_dB_over_sidebands_above_minus40: Math.max(...sig.map((p) => Math.abs(p.diff_dB))), count: sig.length, per });
  }
  return rows;
}

/** Bar line: an edit made at t_e is first heard on the next bar line. Onset of the edited note against the computed bar frame. */
export async function barLine() {
  const bpm = 120,
    barSec = 16 * (60 / bpm / 4);
  const rows: any[] = [];
  for (const te of [0.01, 0.3, 0.9, 1.5, 1.88, 1.95, 1.97, 1.985, 1.995]) {
    const r = await render(
      barSec * 2 + 1,
      (e) => {
        e.synth.keys.params.voices.value = 12;
        e.setFader("tempo", (bpm - 70) / 90);
        e.pending = Array(16).fill(0);
        e.heard = Array(16).fill(0);
        e.start(0);
      },
      [{ at: te, run: (e) => e.pressStep(0, false) }],
      { clean: true },
    );
    const lo = Math.round(barSec * SR) - Math.round(0.5 * SR);
    let on = -1;
    for (let i = lo; i < r.y.length; i++)
      if (Math.abs(r.y[i]) > 1e-5) {
        on = i;
        break;
      }
    const expectBar = Math.round(barSec * SR),
      expectBar3 = Math.round(2 * barSec * SR);
    const firstHeard = on;
    rows.push({
      editAt_s: te,
      bar2Frame: expectBar,
      firstOnsetFrame: firstHeard,
      offsetSamples: firstHeard - expectBar,
      note: firstHeard === -1 ? "no sound" : firstHeard > expectBar + 1000 ? "later (bar 3?)" : "bar 2",
      bar3: expectBar3,
    });
  }
  return rows;
}

Object.assign(window, {
  __lab: {
    render,
    trial,
    families,
    runFamilies,
    sineToSquare,
    smoothControls,
    twoViews,
    fmBessel,
    barLine,
    score,
    harmonics,
    RATIOS,
    bpmOf,
    ready: true,
  },
});

/** 抹平 and 變形 measured on the output: harmonic 3 against harmonic 1 of a saw, smoothing 0 vs 0.9, and per step across a bar with 變形 = 1. */
export async function shaping() {
  const out: Record<string, unknown> = {};
  const h31 = (y: Float32Array, f0: number, i0: number, i1: number) => toneAmp(y, 3 * f0, i0, i1) / toneAmp(y, f0, i0, i1);
  for (const sm of [0, 0.5, 0.9]) {
    const r = await render(
      2.7,
      (e) => {
        e.drawn = PRESETS[2].make();
        sustain(e);
        e.setKnob("smooth", sm);
      },
      [],
      { clean: true },
    );
    out[`smooth ${sm}: h3/h1 (saw = 0.333)`] = h31(r.y, F0, Math.round(0.8 * SR), Math.round(2.4 * SR));
  }
  const bar = 16 * (60 / 120 / 4);
  const r = await render(
    bar + 0.2,
    (e) => {
      e.drawn = PRESETS[2].make();
      e.setKnob("smooth", 0);
      e.setKnob("morph", 1);
      e.setFader("tempo", (120 - 70) / 90);
      e.synth.env.params.sustain.value = 1;
      e.pending = Array(16).fill(1);
      e.heard = [...e.pending];
      e.start(0);
    },
    [],
    { clean: true },
  );
  const step = 60 / 120 / 4;
  const prof: number[] = [];
  for (let k = 0; k < 16; k++) prof.push(+h31(r.y, F0, Math.round((k * step + 0.03) * SR), Math.round((k * step + step - 0.005) * SR)).toFixed(3));
  out["morph 1: h3/h1 per step of the bar (0 = sine)"] = prof;
  return out;
}
(window as any).__lab.shaping = shaping;
