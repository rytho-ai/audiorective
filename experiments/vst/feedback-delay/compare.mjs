// node feedback-delay/compare.mjs: the worklet, the kernel in JavaScript and the kernel in C on the same input.
import esbuild from "esbuild";
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { load, here } from "../load.mjs";
import { toC } from "../gen-kernel.mjs";
import { rng } from "../test/signals.mjs";
const { specs, dspWorkletSource } = await load("feedback-delay/kernel.ts", "fbd.mjs");
await esbuild.build({
  entryPoints: [path.join(here, "../../packages/effects/src/worklets/feedback-delay.worklet.ts")],
  bundle: true,
  format: "esm",
  outfile: path.join(here, "build/fbd-old.mjs"),
  logLevel: "error",
});
const { FEEDBACK_DELAY_WORKLET } = await import(path.join(here, "build/fbd-old.mjs"));
const [SR, SEC] = [+(process.argv[2] ?? 48000), 8],
  BL = Math.floor((SR * SEC) / 128),
  FR = BL * 128;
globalThis.sampleRate = SR;
globalThis.currentFrame = 0;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = { postMessage() {} };
  }
};
let C;
globalThis.registerProcessor = (_, c) => (C = c);
const cls = (s) => ((0, eval)(`(function(){${s}})()`), C);
const Old = cls(FEEDBACK_DELAY_WORKLET);
const audio = (seed) => {
  const r = rng(seed),
    o = new Float32Array(FR);
  let p = 0;
  for (let i = 0; i < FR; i++) {
    const beat = i % 24000;
    p = (p + 220 / SR) % 1;
    o[i] = beat < 6000 ? ((2 * p - 1) * 0.5 + (r() - 0.5) * 0.4) * Math.exp(-beat / 2500) : 0;
  }
  return o;
};
const L = audio(1),
  R = audio(2),
  silent = new Float32Array(FR);
const broken = L.slice();
broken[30000] = NaN;
broken[60000] = Infinity;
broken[90000] = 1e30;
const flat = (v) => new Float32Array(FR).fill(v);
// what an AudioParam does when an app writes a value: an exponential glide to each new target
const glide = (list, tau = 0.01 / 5) => {
  const o = new Float32Array(FR);
  let v = list[0];
  const k = 1 - Math.exp(-1 / (tau * SR));
  for (let i = 0; i < FR; i++) {
    v += (list[Math.floor((i / FR) * list.length)] - v) * k;
    o[i] = v;
  }
  return o;
};
const wave = (a, b, hz) => Float32Array.from({ length: FR }, (_, i) => a + (b - a) * (0.5 + 0.5 * Math.sin((2 * Math.PI * hz * i) / SR)));
const cases = [
  ["draw-synth", "st1", flat(0.19), flat(0.3), 5000],
  ["guitar", "st1", flat(0.393), flat(0.34), 6000],
  ["guitar, open tone", "st1", flat(0.28), flat(0.3), 20000],
  ["fx chain", "st1", flat(0.25), flat(0.45), 5000],
  ["ping-pong", "pp1", flat(0.27), flat(0.3), 20000],
  ["dj ping-pong 3 s", "pp3", flat(0.5), flat(0.45), 20000],
  ["no delay", "st1", flat(0), flat(0), 20000],
  ["longest, 0.99", "st1", flat(1), flat(0.99), 20000],
  ["darkest", "st1", flat(0.05), flat(0.9), 20],
  ["beyond the limits", "st1", flat(1.7), flat(1.4), 900],
  ["broken input", "st1", flat(0.2), flat(0.5), 5000, broken],
  ["silence", "st1", flat(0.2), flat(0.5), 5000, silent],
  ["knobs turned", "st1", glide([0.19, 0.4, 0.05, 0.9, 0.3]), glide([0.3, 0.8, 0.1, 0.6]), 5000],
  ["swept every sample", "st1", wave(0.004, 0.012, 1.5), wave(0.2, 0.8, 3), 8000],
  ["ping-pong swept", "pp1", wave(0.1, 0.4, 0.3), wave(0.2, 0.7, 0.7), 20000],
];
const db = (x) => (x === 0 ? "same" : `${(20 * Math.log10(x)).toFixed(0)} dB`);
const rows = [];
const built = {};
let tOld = 0,
  tNew = 0,
  tC = 0,
  worst = 0,
  worstC = 0;
for (const [name, v, dt, fb, tone, inL = L] of cases) {
  const spec = [...specs.values()].find((s) => s.type === { st1: "feedback-delay-st-1", pp1: "feedback-delay-pp-1", pp3: "feedback-delay-pp-3" }[v]);
  const pp = v.startsWith("pp"),
    max = v === "pp3" ? 3 : 1;
  if (!built[v]) {
    const f = path.join(here, `build/fbd-${v}-${SR}`);
    fs.writeFileSync(f + ".c", toC(spec, "fbd", { states: 1, sampleRate: SR }).single);
    const r = spawnSync(
      "clang",
      [
        "-O3",
        "-ffp-contract=off",
        "-w",
        "-I" + path.join(here, "plugin"),
        "-o",
        f,
        path.join(here, "feedback-delay/run.c"),
        `-DKERNEL="${f}.c"`,
        "-lm",
      ],
      { encoding: "utf8" },
    );
    if (r.status) throw new Error(r.stderr.slice(0, 800));
    built[v] = { New: cls(dspWorkletSource("n" + v, spec)), exe: f };
  }
  const run = (P, cut) => {
    const o = [new Float32Array(FR), new Float32Array(FR)],
      q = [new Float32Array(128), new Float32Array(128)];
    let ms = 0;
    for (let b = 0; b < BL; b++) {
      const s = (x) => x.subarray(b * 128, b * 128 + 128);
      ms += P(s(inL), s(R), s(dt), s(fb), q, b, cut);
      o[0].set(q[0], b * 128);
      o[1].set(q[1], b * 128);
    }
    return { o, ms };
  };
  const old = new Old({ processorOptions: { maxDelay: max, pingPong: pp } });
  const one = (x) => (x[0] === x[127] && x[0] === x[64] ? x.subarray(0, 1) : x);
  const a = run((l, r, d, f, q) => {
    const p = { delayTime: one(d), feedback: one(f), tone: [tone] };
    const t = performance.now();
    old.process([[l, r]], [q], p);
    return performance.now() - t;
  });
  const kernel = (block) => {
    const n = new built[v].New({ processorOptions: { voices: 1 } });
    return run((l, r, d, f, q) => {
      const p = { __voices: [1], tone: [tone] };
      if (block) ((d = new Float32Array(128).fill(d[0])), (f = new Float32Array(128).fill(f[0])));
      const t = performance.now();
      n.process([[l], [r], [d], [f]], [[q[0]], [q[1]]], p);
      return performance.now() - t;
    });
  };
  const b = kernel(false),
    k = kernel(true);
  const buf = Buffer.concat([inL, R, dt, fb].map((x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength)));
  const r = spawnSync(built[v].exe, [String(SR), String(tone), String(BL)], { input: buf, maxBuffer: 1 << 28 });
  const cOut = new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + FR * 8));
  const cms = +r.stderr.toString();
  const diff = (x, y) => {
    let m = 0;
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < FR; i++) {
        if (Object.is(x[c][i], y[c][i])) continue;
        const e = Math.abs(x[c][i] - y[c][i]);
        if (!(e <= m)) m = e;
      }
    return m;
  };
  const dj = diff(a.o, b.o),
    dc = diff(a.o, [cOut.subarray(0, FR), cOut.subarray(FR)]);
  tOld += a.ms;
  tNew += b.ms;
  tC += cms;
  worst = Math.max(worst, dj);
  worstC = Math.max(worstC, dc);
  rows.push({
    case: name,
    "kernel (JS)": db(dj),
    "kernel (C)": db(dc),
    "params once per 128": db(diff(a.o, k.o)),
    peak: +Math.max(...a.o[0].filter((_, i) => i % 7 === 0).map(Math.abs)).toFixed(2),
  });
}
console.log(`${SR} Hz`);
console.table(rows);
console.log(
  `largest: JS ${worst}, C ${worstC} | time for ${cases.length} x ${SEC} s: worklet ${tOld.toFixed(0)} ms, kernel ${tNew.toFixed(0)} ms (${((tNew / tOld - 1) * 100).toFixed(0)} %), C ${tC.toFixed(0)} ms`,
);
