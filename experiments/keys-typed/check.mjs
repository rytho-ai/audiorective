// The typed rules: as JavaScript and as C, against ../keys/rules.mjs. usage: node check.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { make, play, tune } from "../keys/rules.mjs";
const here = import.meta.dirname,
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "typed-")),
  P = path.join(here, "../../packages/plugin");
const V = 4,
  outs = ["pitch", "gate", "velocity", "trig"].flatMap((k) => Array.from({ length: V }, (_, v) => k + v));
fs.writeFileSync(
  dir + "/kernel.ts",
  `import { defineModule, dsp, jack, param } from "@audiorective/core"; import { RULES, newKeys, settle, advance, noteOn, noteOff, setPedal, allNotesOff } from ${JSON.stringify(here + "/rules.ts")};
export { dspSpecOf } from "@audiorective/core/internal"; export { kernelToC } from ${JSON.stringify(P + "/src/build/kernelToC.ts")}; export * as rules from ${JSON.stringify(here + "/rules.ts")};
export const Mod = defineModule({ type: "keys", title: "Keys", params: { voices: param.number({ default: 4, min: 1, max: 4 }), glide: param.number({ default: 0, min: 0, max: 1 }) },
  jacks: { kind: jack.controlIn(), a: jack.controlIn(), b: jack.controlIn(), ...Object.fromEntries(${JSON.stringify([...outs, "bend"])}.map((k) => [k, jack.controlOut()])) } as never,
  dsp: dsp({ prelude: RULES, state: (() => { const f = new Function("return { ...(" + String(newKeys) + ")(), t: 0 }"); return f; })() as never,
    sample: (({ inputs, outputs, params, state: s, sampleRate }: any) => {
      if (s.t === 0) { s.voices = params.voices; s.sampleRate = sampleRate; s.glide = params.glide; }
      for (let v = 0; v < 4; v++) settle(s, v, s.t);
      if (inputs.kind === 1) noteOn(s, inputs.a, inputs.b, s.t); else if (inputs.kind === 2) noteOff(s, inputs.a, -1); else if (inputs.kind === 3) setPedal(s, inputs.a); else if (inputs.kind === 4) allNotesOff(s); else if (inputs.kind === 5) s.bend = (inputs.a * inputs.b) / 12;
      ${Array.from({ length: V }, (_, v) => `outputs.pitch${v} = s.pitch[${v}]; outputs.gate${v} = s.gate[${v}]; outputs.velocity${v} = s.velocity[${v}]; outputs.trig${v} = s.triggerEnd[${v}] >= 0 ? 1 : 0; advance(s, ${v});`).join("\n")}
      outputs.bend = s.bend; s.t += 1; }) as never }) });`,
);
// a helper of the rules takes the state itself, which the build does not know yet: these three lines are all it lacks
const stateAsArgument = {
  name: "state",
  setup(b) {
    b.onLoad({ filter: /kernelToC\.ts$/ }, ({ path: p }) => {
      let s = fs.readFileSync(p, "utf8");
      for (const [a, z] of [
        ["const tag = args.map((a) => (", 'const tag = args.map((a) => (a.sym === "state" ? "s" : '],
        [
          '      if (a.t === "arr") {\n        m.scope[0]',
          '      if (a.sym === "state") {\n        m.scope[0].set(p.name.text, a);\n        return `${P}_state *s`;\n      }\n      if (a.t === "arr") {\n        m.scope[0]',
        ],
        ["...vs.map((v) => (", '...vs.map((v) => (v.sym === "state" ? "s" : '],
      ]) {
        if (s.split(a).length !== 2) throw new Error("the build changed: " + a);
        s = s.replace(a, () => z);
      }
      return { contents: s, loader: "ts" };
    });
  },
};
const bundle = async (minify, out) =>
  build({
    entryPoints: [dir + "/kernel.ts"],
    bundle: true,
    minify,
    format: "esm",
    platform: "node",
    outfile: out,
    logLevel: "error",
    external: ["typescript"],
    nodePaths: [P + "/node_modules"],
    plugins: [stateAsArgument],
  });
fs.symlinkSync(P + "/node_modules", dir + "/node_modules");
const c = async (minify) => {
  const f = `${dir}/k${minify ? 1 : 0}.mjs`;
  await bundle(minify, f);
  const m = await import(f);
  return [m, m.kernelToC(m.dspSpecOf(m.Mod), undefined, { states: 1, live: false, reportBase: 0 }).c];
};
const [m, text] = await c(false);
const small = await c(true).then(
  ([, t]) => `works, ${t.length} characters of C`,
  (e) => "fails: " + e.message,
);
console.log("after a minifier:", small);
fs.writeFileSync(dir + "/k.h", text);
const main = fs
  .readFileSync(path.join(here, "../keys/c.mjs"), "utf8")
  .match(/dir \+ "\/m\.c",\s*`([^]*?)`/)[1]
  .replaceAll("\\\\n", "\\n");
fs.writeFileSync(dir + "/m.c", main);
const R = make(),
  frames = 47872,
  bytes = [],
  jobs = [];
for (let seed = 1; seed <= 240; seed++) {
  const voices = 1 + (seed % 4),
    glide = seed % 3 ? 0 : Math.fround(0.05 * (1 + (seed % 5)));
  let last = -1;
  const ev = tune(seed, frames, seed % 2 ? 1 : 240, seed % 2 ? 290 : 3000)
    .filter((e) => e[0] !== last && ((last = e[0]), true))
    .map((e) => e.map(Math.fround));
  jobs.push({ voices, glide, ev });
  const h = Buffer.alloc(20);
  h.writeInt32LE(voices, 0);
  h.writeInt32LE(frames, 4);
  h.writeDoubleLE(glide, 8);
  h.writeInt32LE(ev.length, 16);
  bytes.push(h, Buffer.from(new Float32Array(ev.flat()).buffer));
}
fs.writeFileSync(dir + "/in", Buffer.concat(bytes));
execFileSync("cc", ["-std=gnu11", "-O3", "-ffp-contract=off", "-w", "-I" + P + "/native", "-I" + dir, "-o", dir + "/m", dir + "/m.c", "-lm"]);
execFileSync(dir + "/m", [dir + "/in", dir + "/out"], { stdio: "inherit" });
const raw = fs.readFileSync(dir + "/out"),
  all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
let at = 0,
  worst = 0;
for (const { voices, glide, ev } of jobs) {
  const js = play(R, ev, frames, voices, 48000, glide),
    names = ["pitch", "gate", "velocity", "trig"];
  for (let b = 0; b < frames; b += 128)
    for (let j = 0; j < 17; j++, at += 128) {
      const want = j === 16 ? js.bend[0] : js[names[j >> 2]][j & 3];
      if (want)
        for (let i = 0; i < 128; i++) {
          const d = Math.abs(want[b + i] - all[at + i]);
          if (!(d <= worst)) worst = d;
        }
    }
}
console.log(`typed rules as C against the text version's JavaScript, 240 tunes: at most ${worst} apart`);
fs.rmSync(dir, { recursive: true });
