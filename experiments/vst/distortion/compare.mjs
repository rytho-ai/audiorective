// node distortion/compare.mjs [rate]: the oversampling worklet against its kernels, in JavaScript and in C.
import esbuild from "esbuild";
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { load, here } from "../load.mjs";
import { toC } from "../gen-kernel.mjs";
import { rng } from "../test/signals.mjs";
const SR = +(process.argv[2] ?? 48000),
  SEC = 6,
  BL = Math.floor((SR * SEC) / 128),
  FR = BL * 128;
globalThis.sampleRate = SR;
const { mod, specs, dspWorkletSource } = await load("distortion/kernel.ts", `dist-${SR}.mjs`);
const bundle = async (f, n) => {
  const r = await esbuild.build({
    entryPoints: [path.join(here, "../../packages/effects/src", f)],
    bundle: true,
    format: "esm",
    write: false,
    logLevel: "error",
  });
  return (await import("data:text/javascript;base64," + Buffer.from(r.outputFiles[0].text).toString("base64")))[n];
};
const SRC = await bundle("worklets/oversampled-shaper.worklet.ts", "OVERSAMPLED_SHAPER_WORKLET"),
  stages = await bundle("internal/oversampling.ts", "oversampleStages");
globalThis.currentFrame = 0;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.port = { postMessage() {} };
  }
};
let C;
globalThis.registerProcessor = (_, c) => (C = c);
const cls = (s) => ((0, eval)(`(function(){${s}})()`), C);
const Old = cls(SRC);
const table = Float32Array.from({ length: 4097 }, (_, i) => mod.ownCurve((i * 2) / 4096 - 1));
const r = rng(3),
  L = new Float32Array(FR),
  R = new Float32Array(FR);
for (let i = 0, p = 0, q = 0; i < FR; i++) {
  p = (p + 110 / SR) % 1;
  q = (q + 3301 / SR) % 1;
  const e = Math.exp(-(i % 24000) / 9000);
  L[i] = (2 * p - 1) * 0.9 * e + (r() - 0.5) * 0.1;
  R[i] = Math.sin(2 * Math.PI * q) * 1.4 * e;
}
const bad = L.slice();
bad[20000] = NaN;
const inf = L.slice();
inf[20000] = Infinity;
const still = (v) => new Float32Array(BL).fill(v),
  moved = Float32Array.from({ length: BL }, (_, b) => [0.27, 0.9, 0, 1, 0.4, 0.05][Math.floor((b / BL) * 6)]);
const cases = [
  ["draw-synth's 0.27", still(0.27)],
  ["guitar's 0.5", still(0.5)],
  ["clean", still(0)],
  ["full", still(1)],
  ["knob moved", moved],
  ["silence", still(0.5), new Float32Array(FR)],
  ["a NaN sample", still(0.5), bad],
  ["an infinite sample", still(0.5), inf],
];
const db = (x) => (x === 0 ? "same" : Number.isNaN(x) ? "NaN" : `${(20 * Math.log10(x)).toFixed(0)} dB`),
  rows = [];
const T = {};
let wj = 0,
  wc = 0;
for (const v of ["x2", "x4", "x2own", "x4own"]) {
  const f = v.slice(1, 2) + "x",
    own = v.endsWith("own"),
    spec = specs.get(`distortion-${f}${own ? "-own" : ""}`),
    New = cls(dspWorkletSource("n" + v, spec)),
    exe = path.join(here, `build/dist-${v}-${SR}`);
  fs.writeFileSync(exe + ".c", toC(spec, "d", { states: 2, live: false, sampleRate: SR }).single);
  const cc = spawnSync(
    "clang",
    [
      "-O3",
      "-ffp-contract=off",
      "-w",
      "-I" + path.join(here, "plugin"),
      "-o",
      exe,
      path.join(here, "distortion/run.c"),
      `-DKERNEL="${exe}.c"`,
      "-lm",
    ],
    { encoding: "utf8" },
  );
  if (cc.status) throw new Error(cc.stderr.slice(0, 900));
  const row = { arm: `${f}${own ? ", own curve" : ""}` };
  T[v] = [0, 0, 0];
  for (const [name, drive, inL = L] of cases) {
    const run = (n, voices) => {
      const o = [new Float32Array(FR), new Float32Array(FR)],
        q = [new Float32Array(128), new Float32Array(128)];
      let ms = 0;
      for (let b = 0; b < BL; b++) {
        const i = [[inL.subarray(b * 128, b * 128 + 128), R.subarray(b * 128, b * 128 + 128)]],
          p = { drive: [drive[b]], ...(voices ? { __voices: [2] } : {}) };
        const t = performance.now();
        n.process(i, [q], p);
        ms += performance.now() - t;
        o[0].set(q[0], b * 128);
        o[1].set(q[1], b * 128);
      }
      return { o, ms };
    };
    const a = run(new Old({ processorOptions: { stages: stages(f), table: own ? table : null } })),
      b = run(new New({ processorOptions: { voices: 2 } }), true);
    const c = spawnSync(exe, [String(SR), String(BL)], {
        input: Buffer.concat([inL, R, drive].map((x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength))),
        maxBuffer: 1 << 28,
      }),
      co = new Float32Array(c.stdout.buffer.slice(c.stdout.byteOffset, c.stdout.byteOffset + FR * 8));
    const diff = (x, y) => {
      let m = 0;
      for (let k = 0; k < 2; k++)
        for (let i = 0; i < FR; i++) {
          if (Object.is(x[k][i], y[k][i])) continue;
          const e = Math.abs(x[k][i] - y[k][i]);
          if (!(e <= m)) m = e;
        }
      return m;
    };
    const dj = diff(a.o, b.o),
      dc = diff(a.o, [co.subarray(0, FR), co.subarray(FR)]);
    T[v][0] += a.ms;
    T[v][1] += b.ms;
    T[v][2] += +c.stderr.toString();
    if (!name.startsWith("a")) {
      wj = Math.max(wj, dj);
      wc = Math.max(wc, dc);
    }
    row[name] = `${db(dj)} / ${db(dc)}`;
  }
  rows.push(row);
}
console.log(`${SR} Hz: JavaScript / C against the worklet`);
console.table(rows);
console.log(
  `largest JS ${wj}, C ${wc} | ms worklet, kernel, C: ` +
    Object.entries(T)
      .map(([k, t]) => `${k} ${t.map((x) => x.toFixed(0)).join(", ")}`)
      .join(" | "),
);
