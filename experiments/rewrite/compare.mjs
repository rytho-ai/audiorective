#!/usr/bin/env node
// Plays an original and its rewrite as a dsp() module, and says how far apart they are. usage: node compare.mjs <rewrite.ts> <cases.ts> [--json]
// The rewrite is the default export. cases.ts exports `original(context, settings)`, which returns { input, output, control }, and `cases`.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import { kernelToC } from "KERNEL_TO_C";
import { dspSpecOf } from "@audiorective/core/internal";

const [rewrite, casesFile] = process.argv.slice(2, 4).map((f) => f && path.resolve(f));
if (!rewrite || !casesFile) {
  console.error("usage: node compare.mjs <rewrite.ts> <cases.ts> [--json]");
  process.exit(2);
}
const native = process.env.PLUGIN_NATIVE ?? path.join(path.dirname(rewrite), "node_modules/@audiorective/plugin/native");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "compare-"));
const page = `import Module from ${JSON.stringify(rewrite)}; import { original, cases } from ${JSON.stringify(casesFile)}; import { defineGraph } from "@audiorective/core";
const FRAMES = 24000;
function signal(kind, rate, side) {
  const x = new Float32Array(FRAMES); let s = 7 + side * 1000;
  for (let i = 0; i < FRAMES; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const noise = s / 2 ** 31 - 1, t = i / rate, hit = t % 0.11;
    x[i] = kind === "noise" ? 0.5 * noise : kind === "click" ? (i === 100 ? 1 : 0) : kind === "burst" ? (i < 6000 ? 0.8 * noise : 0)
      : kind === "steps" ? [0.02, 0.9, 0.1, 0.5, 0.005, 1.6][Math.floor((i / FRAMES) * 6)] * Math.sin(2 * Math.PI * (220 + side * 110) * t)
      : kind === "drums" ? Math.exp(-hit * 40) * (0.9 * Math.sin(2 * Math.PI * 60 * hit * (1 + Math.exp(-hit * 60))) + 0.3 * noise * (side ? 0.3 : 1))
      : kind === "silence" ? 0 : 0.6 * (((i * 110) / rate) % 1) * 2 - 0.6;
  }
  return x;
}
const source = (c, x) => { const b = new AudioBuffer({ numberOfChannels: x.length, length: FRAMES, sampleRate: c.sampleRate }); x.forEach((d, i) => b.copyToChannel(d, i)); const n = new AudioBufferSourceNode(c, { buffer: b }); n.start(); return n; };
export async function run() {
  const out = [];
  for (const k of cases) {
    const rate = k.rate ?? 48000, stereo = "left" in Module.describe().jacks, sides = stereo ? 2 : 1, x = Array.from({ length: sides }, (_, i) => signal(k.signal, rate, i)), move = new Float32Array(FRAMES), one = { name: k.name, rate, settings: k.settings, jack: k.move?.jack, limit: k.limit ?? (k.move ? -80 : -100) };
    if (k.move) for (let i = 0; i < FRAMES; i++) move[i] = k.move.depth * Math.sin((2 * Math.PI * k.move.hz * i) / rate);
    try {
      const a = new OfflineAudioContext(sides, FRAMES, rate), o = original(a, k.settings); source(a, x).connect(o.input); if (k.move) source(a, [move]).connect(o.control[k.move.jack]); o.output.connect(a.destination);
      const all = (r) => x.flatMap((_, i) => Array.from(r.getChannelData(i))); one.was = all(await a.startRendering()); one.sides = sides;
      const b = new OfflineAudioContext(sides, FRAMES, rate); await Module.load(b); const m = new Module(b, { params: k.settings });
      const split = new ChannelSplitterNode(b, { numberOfOutputs: 2 }), merge = new ChannelMergerNode(b, { numberOfInputs: 2 }); const s = source(b, x); s.connect(split); if (stereo) merge.connect(b.destination); const v = k.move && source(b, [move]);
      const g = defineGraph(() => [...(stereo ? [[split, m.jacks.left, { output: 0 }], [split, m.jacks.right, { output: 1 }], [m.jacks.outLeft, merge, { input: 0 }], [m.jacks.outRight, merge, { input: 1 }]] : [[s, m.jacks.in], [m.jacks.out, b.destination]]), ...(v ? [[v, m.jacks[k.move.jack]]] : [])], { context: b }); if (g.refused.value.length) throw new Error(g.refused.value[0].message); await m.settled();
      one.now = all(await b.startRendering()); one.x = x.flatMap((d) => Array.from(d)); one.move = Array.from(move);
    } catch (e) { one.error = String(e.message ?? e); }
    out.push(one);
  }
  return out;
}`;
const bundle = (contents, platform, extra = {}) =>
  build({
    stdin: { contents, resolveDir: path.dirname(rewrite), loader: "ts" },
    bundle: true,
    format: "esm",
    platform,
    write: false,
    logLevel: "error",
    ...extra,
  });
let js;
let Module;
try {
  js = (await bundle(page, "browser")).outputFiles[0].text;
  const file = path.join(dir, "m.mjs");
  fs.writeFileSync(file, (await bundle(`export { default } from ${JSON.stringify(rewrite)};`, "node")).outputFiles[0].text);
  Module = (await import(file)).default;
} catch (e) {
  console.error("The rewrite does not load:", e.message);
  process.exit(1);
}
const server = http.createServer(
  (q, s) => (s.setHeader("content-type", q.url === "/p.mjs" ? "text/javascript" : "text/html"), s.end(q.url === "/p.mjs" ? js : "<!doctype html>")),
);
await new Promise((d) => server.listen(0, "127.0.0.1", d));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const tab = await browser.newPage();
tab.on("console", (m) => console.error("page:", m.text()));
tab.on("pageerror", (e) => console.error("page:", e.message));
await tab.goto(`http://127.0.0.1:${server.address().port}/`);
const heard = await tab.evaluate(`import("/p.mjs").then((m) => m.run())`);
await browser.close();
server.close();

const spec = dspSpecOf(Module);
let exe;
let refused = spec ? "" : "it is not a dsp() module";
if (spec)
  try {
    const c = kernelToC(spec, "part", { states: 1, live: false, reportBase: 0 }).c;
    fs.writeFileSync(dir + "/part.h", c);
    const at = (list, names) => names.map((k) => list.findIndex((p) => p.key === k));
    const stereo = spec.inputs.some((p) => p.key === "left");
    const [ins, outs] = [at(spec.inputs, stereo ? ["left", "right"] : ["in"]), at(spec.outputs, stereo ? ["outLeft", "outRight"] : ["out"])];
    fs.writeFileSync(
      dir + "/m.c",
      `#include "rt.h"\n#include <stdio.h>\n#include <stdlib.h>\nvoid host_report(int a,int b,int c,double d){}\n#include "part.h"\nstatic part_t p;\nint main(int c,char**a){enum{S=${ins.length}};static const int in[]={${ins}},out[]={${outs}};double sr=atof(a[1]);int n=atoi(a[2]),mv=atoi(a[3]);float*x=malloc(n*4*(S+1)),*y=calloc(n*S,4);if(fread(x,4,n*(S+1),stdin)!=(size_t)n*(S+1))return 1;part_tables();char*mem=malloc(part_room(&p,1,sr)+1);part_init(&p,1,sr,mem);for(int i=4;i<c;i++)p.par[i-4]=(float)atof(a[i]);for(int b=0;b<n;b+=128){int k=n-b<128?n-b:128;for(int s=0;s<S;s++)memcpy(p.in[in[s]][0],x+n*s+b,k*4);if(mv>=0)memcpy(p.in[mv][0],x+n*S+b,k*4);part_process(&p,1,b,k);for(int s=0;s<S;s++)memcpy(y+n*s+b,p.out[out[s]][0],k*4);}fwrite(y,4,n*S,stdout);return 0;}`,
    );
    execFileSync("cc", ["-std=gnu11", "-O2", "-ffp-contract=off", "-w", "-I" + native, "-I" + dir, "-o", dir + "/m", dir + "/m.c", "-lm"], {
      stdio: "pipe",
    });
    exe = dir + "/m";
  } catch (e) {
    refused = e.message.split("\n").slice(0, 3).join(" ");
  }
const dB = (x) => (x === 0 ? -Infinity : 20 * Math.log10(x));
const apart = (a, b, peak) => {
  let most = 0;
  let first = -1;
  let where = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (!Number.isFinite(b[i])) return { dB: Infinity, first: i, where: i };
    if (d > most) ((most = d), (where = i));
    if (first < 0 && d > peak * 1e-5) first = i;
  }
  return { dB: dB(most / peak), first, where };
};
const results = heard.map((h) => {
  if (h.error) return { name: h.name, ok: false, says: h.error };
  const peak = Math.max(1e-9, ...h.was.map(Math.abs));
  const js = apart(h.was, h.now, peak);
  const r = { name: h.name, limit: h.limit, js: js.dB, first: js.first, was: h.was[js.where], now: h.now[js.where], where: js.where };
  if (exe) {
    const par = spec.params.map((p) => {
      const v = h.settings[p.key] ?? Module.describe().params[p.key].default;
      const ch = Module.describe().params[p.key].choices;
      return String(ch ? ch.indexOf(v) : Number(v));
    });
    const raw = execFileSync(exe, [h.rate, h.x.length / h.sides, h.jack ? spec.inputs.findIndex((p) => p.key === h.jack) : -1, ...par].map(String), {
      input: Buffer.from(new Float32Array([...h.x, ...h.move]).buffer),
      maxBuffer: 1e9,
    });
    r.c = apart(h.now, new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), peak).dB;
  }
  return { ...r, ok: r.js <= h.limit && (r.c ?? Infinity) <= -100 };
});
fs.rmSync(dir, { recursive: true });
if (process.argv.includes("--json")) console.log(JSON.stringify({ refused, results }));
else {
  const n = (x) => (x === undefined ? "none" : x === Infinity ? "not finite" : x === -Infinity ? "same" : x.toFixed(0) + " dB");
  for (const r of results)
    console.log(
      `${r.ok ? "ok    " : "FAILED"} ${r.name}: ${r.says ?? `${n(r.js)} from the original (at most ${r.limit})${r.js > r.limit ? `, apart from sample ${r.first}; widest at ${r.where}: original ${r.was?.toFixed(6)}, rewrite ${r.now?.toFixed(6)}` : ""}; its C ${n(r.c)} from its JavaScript`}`,
    );
  if (refused) console.log("The plugin build refuses it:", refused);
  console.log(`${results.filter((r) => r.ok).length} of ${results.length} cases pass`);
}
process.exitCode = refused || results.some((r) => !r.ok) ? 1 : 0;
