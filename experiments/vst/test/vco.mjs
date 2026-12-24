// The dsp oscillator against the hand-written worklet it copies: both JavaScript classes, same inputs, then the C version of the new one.
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import esbuild from "esbuild";
import { load, here } from "../load.mjs";
import { toC } from "../gen-kernel.mjs";
import { signal, paramTrack } from "./signals.mjs";
const { specs, dspWorkletSource } = await load();
const spec = specs.get("dsp-vco");
await esbuild.build({
  entryPoints: [path.join(here, "../../packages/synth/src/vco-worklet.ts")],
  format: "esm",
  outfile: path.join(here, "build/vco-old.mjs"),
});
const { VCO_WORKLET } = await import(path.join(here, "build/vco-old.mjs"));
const SR = +(process.argv[2] ?? 48000),
  V = 8,
  BL = ((SR * 5) / 128) | 0,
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
const Old = cls(`const SYNTH_OCT=1,SYNTH_NAME="o";` + VCO_WORKLET),
  New = cls(dspWorkletSource("n", spec));
fs.writeFileSync(path.join(here, "build/vco1.c"), toC(spec).single);
execFileSync(
  "clang",
  [
    "-O3",
    "-ffp-contract=off",
    "-Wno-parentheses-equality",
    "-Wno-unused",
    "-fPIC",
    "-shared",
    "-I" + path.join(here, "plugin"),
    "-o",
    path.join(here, "build/vco1.so"),
    path.join(here, "build/vco1.c"),
    "-lm",
  ],
  { stdio: "inherit" },
);
const o = new Old(),
  n = new New({ processorOptions: { voices: V } });
const ins = ["pitch", "fm", "pwm"].map((k) => Array.from({ length: V }, (_, v) => signal(k, v, FR, 1)));
const pars = spec.params.map((p) => (p.kind === "number" ? paramTrack(p, BL, 1) : new Float32Array(BL).fill(1)));
const mk = () => Array.from({ length: 4 }, () => Array.from({ length: V }, () => new Float32Array(128))),
  a = mk(),
  b = mk();
const max = [0, 0, 0, 0],
  pk = [0, 0, 0, 0];
let tO = 0,
  tN = 0;
const inF = fs.openSync(path.join(here, "build/vco.in"), "w"),
  ref = fs.openSync(path.join(here, "build/vco.ref"), "w");
for (let k = 0; k < BL; k++) {
  const i = ins.map((p) => p.map((d) => d.subarray(k * 128, k * 128 + 128)));
  const P = { __voices: [V] };
  spec.params.forEach((p, j) => (P[p.key] = [pars[j][k]]));
  let t = performance.now();
  o.process(i, a, P);
  tO += performance.now() - t;
  t = performance.now();
  n.process(i, b, P);
  tN += performance.now() - t;
  for (let w = 0; w < 4; w++)
    for (let v = 0; v < V; v++)
      for (let s = 0; s < 128; s++) {
        const e = Math.abs(a[w][v][s] - b[w][v][s]);
        if (!(e <= max[w])) max[w] = e;
        pk[w] = Math.max(pk[w], Math.abs(a[w][v][s]));
      }
  fs.writeSync(inF, new Int32Array([V, 0]));
  const buf = new Float32Array(3 * 2048);
  i.forEach((p, q) => p.forEach((d, v) => buf.set(d, (q * 16 + v) * 128)));
  fs.writeSync(inF, buf);
  fs.writeSync(inF, new Int32Array(3));
  fs.writeSync(
    inF,
    Float32Array.from(pars, (p) => p[k]),
  );
  for (const w of a) for (const d of w) fs.writeSync(ref, d);
}
const nat = JSON.parse(
  execFileSync(
    path.join(here, "build/native"),
    ["build/vco1.so", "build/vco.in", "build/vco.ref", "3", "4", String(spec.params.length), "8,8,8,8", "8", String(SR)].map((x, i) =>
      i < 3 ? path.join(here, x) : x,
    ),
    { encoding: "utf8" },
  ),
);
console.log(
  JSON.stringify({
    rate: SR,
    waves: "sin tri saw sqr",
    peak: pk.map((x) => +x.toFixed(2)),
    newVsOld: max,
    cVsOld: nat.max,
    msFor5s: { old: +tO.toFixed(0), dspJs: +tN.toFixed(0), c: nat.ms },
    cWorstBlockUs: nat.worst,
  }),
);
