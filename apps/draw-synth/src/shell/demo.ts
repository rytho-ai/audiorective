// Fake-data driver for the shell (?demo). NOT an engine: no audio, no real brushes, no real undo. It only
// shows the shell alive: a preset wave, a rotating playhead, a pending step, echoes of what you click.
import { NH, NP } from "./types";
import type { Shell, StepState } from "./types";

const TAU = Math.PI * 2;
const sine = (p: number) => Math.sin(p * TAU);
const PRESETS: [string, (p: number) => number][] = [
  ["Sine", sine],
  ["Saw", (p) => 1 - 2 * ((p + 0.5) % 1)],
  ["Square", (p) => (p < 0.5 ? 0.8 : -0.8)],
  [
    "Drawn No.12",
    (p) =>
      0.72 * sine(p) +
      0.24 * Math.sin(2 * TAU * p + 0.6) +
      (p > 0.18 && p < 0.48 ? 0.09 * Math.sin(TAU * 29 * p) + 0.05 * Math.sin(TAU * 47 * p + 1) : 0),
  ],
  ["Bell", (p) => 0.6 * sine(p) + 0.3 * Math.sin(5 * TAU * p) + 0.15 * Math.sin(9 * TAU * p + 1)],
];
const RATIOS = [0.5, 1, 1.5, 2, 3, 3.5, 4, 7];

// A throwaway amplitude reader, only so the fake harmonics view follows the fake wave.
function amps(w: Float32Array): Float32Array {
  const a = new Float32Array(NH);
  for (let k = 1; k <= NH; k++) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < NP; n++) {
      re += w[n]! * Math.cos((TAU * k * n) / NP);
      im += w[n]! * Math.sin((TAU * k * n) / NP);
    }
    a[k - 1] = (2 * Math.hypot(re, im)) / NP;
  }
  return a;
}

export function startDemo(shell: Shell): () => void {
  let preset = 3;
  const wave = new Float32Array(NP);
  let ratio = 4;
  let depth = 0;
  let tempo = 0.44;
  let playing = true;
  const heard = [1, 0, 3, 0, 4, 5, 0, 4, 0, 3, 0, 2, 0, 0, 1, 0];
  const pending = heard.slice();
  pending[6] = 2; // a step waiting for the next bar line
  pending[10] = 0;
  const undo: Float32Array[] = [];
  const redo: Float32Array[] = [];
  const syncUndo = () => shell.setUndoRedo(undo.length > 0, redo.length > 0);
  const refresh = () => {
    shell.setWave(wave);
    shell.setHarmonics(amps(wave));
    // Fake FM: a phase-modulated copy stands in for the played wave and its sidebands.
    if (depth > 0.01) {
      const r = RATIOS[ratio]!;
      const idx = 8 * depth * depth;
      const played = new Float32Array(NP);
      for (let n = 0; n < NP; n++) {
        const x = n / NP + (idx * Math.sin(TAU * r * (n / NP))) / TAU;
        const y = (x - Math.floor(x)) * NP;
        const i0 = Math.floor(y);
        played[n] = wave[i0]! * (1 - (y - i0)) + wave[(i0 + 1) % NP]! * (y - i0);
      }
      shell.setPlayedWave(played);
      shell.setSidebands(amps(played));
    } else {
      shell.setPlayedWave(null);
      shell.setSidebands(null);
    }
  };
  const load = (i: number) => {
    preset = (i + PRESETS.length) % PRESETS.length;
    for (let k = 0; k < NP; k++) wave[k] = PRESETS[preset]![1](k / NP);
    shell.setPreset(PRESETS[preset]![0]);
    refresh();
  };
  const snap = () => {
    undo.push(Float32Array.from(wave));
    redo.length = 0;
    syncUndo();
  };
  let last = -1;
  const offs = [
    shell.on("toggle", () => {
      playing = !playing;
      shell.setPlaying(playing);
    }),
    shell.on("preset", (d) => {
      snap();
      load(preset + d);
    }),
    shell.on("undo", () => {
      const s = undo.pop();
      if (!s) return;
      redo.push(Float32Array.from(wave));
      wave.set(s);
      syncUndo();
      refresh();
    }),
    shell.on("redo", () => {
      const s = redo.pop();
      if (!s) return;
      undo.push(Float32Array.from(wave));
      wave.set(s);
      syncUndo();
      refresh();
    }),
    shell.on("stroke", (s) => {
      // The fake brush: a bare pencil that sets the touched points. The real brushes belong to the engine.
      if (s.phase === "begin") {
        snap();
        last = -1;
      }
      if (s.phase === "end") return;
      const from = last < 0 ? s.index : last;
      let d = s.index - from;
      if (d > NP / 2) d -= NP;
      if (d < -NP / 2) d += NP;
      const n = Math.max(1, Math.abs(d));
      const v0 = last < 0 ? s.value : wave[from]!;
      for (let k = 1; k <= n; k++) wave[(((from + Math.sign(d) * k) % NP) + NP) % NP] = v0 + ((s.value - v0) * k) / n;
      last = s.index;
      refresh();
    }),
    shell.on("step", (e) => {
      pending[e.step] = e.secondary ? 0 : (pending[e.step]! + 1) % 7;
    }),
    shell.on("fader", (e) => {
      if (e.name !== "tempo") return;
      tempo = e.value;
      shell.setStatus(`${Math.round(70 + tempo * 90)} BPM · Preview only · No audio`);
    }),
    shell.on("fmRatio", (d) => {
      ratio = (ratio + d + RATIOS.length) % RATIOS.length;
      shell.setFmRatio("×" + RATIOS[ratio]);
      refresh();
    }),
    shell.on("fmDepth", (v) => {
      depth = v;
      refresh();
    }),
  ];

  load(preset);
  shell.setFmRatio("×" + RATIOS[ratio]);
  shell.setPlaying(true);
  shell.setStatus(`${Math.round(70 + tempo * 90)} BPM · Preview only · No audio`);
  syncUndo();

  // Playhead and the bar line: pending edits are "heard" when the head wraps to step 0.
  const ring = (): StepState[] => heard.map((h, i) => ({ heard: h, pending: pending[i]! }));
  let step = 0;
  let acc = 0;
  let prev = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    acc += playing ? (now - prev) / 1000 : 0;
    prev = now;
    const dur = 60 / (70 + tempo * 90) / 4;
    while (acc >= dur) {
      acc -= dur;
      step = (step + 1) % 16;
      if (step === 0) for (let i = 0; i < 16; i++) heard[i] = pending[i]!;
    }
    shell.setRing(ring(), playing ? step : -1);
  };
  raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    offs.forEach((o) => o());
  };
}
