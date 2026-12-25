// Every answer against the node over random settings, in one page. usage: node compressor/random.mjs <first seed> <count> [names]; prints one JSON line per seed that is above -60 dB, then the tally
import http from "node:http";
import { build } from "esbuild";
import { chromium } from "playwright";
const [first, count, only] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]?.split(",")];
const names = ["package", "byHand", "tool-1", "tool-2", "tool-3", "bare-1", "bare-2", "bare-3"].filter((n) => !only || only.includes(n));
const here = import.meta.dirname;
const entry = `import { defineGraph } from "@audiorective/core";
${names
  .map((n, i) =>
    n === "package"
      ? `import { DynamicsCompressorModule as M${i} } from "@audiorective/effects/modules";`
      : `import M${i} from ${JSON.stringify(n === "byHand" ? here + "/byHand.ts" : `${here}/answers/${n}.ts`)};`,
  )
  .join("\n")}
const MODULES = [${names.map((_, i) => "M" + i)}], FRAMES = 24000;
const rng = (seed) => { let s = seed * 7919 + 13; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; };
function sound(r, rate) {
  const kind = Math.floor(r() * 5), level = 10 ** (-2.2 * r() + 0.4), f = 40 * 40 ** r(), gap = 0.04 + 0.25 * r();
  return [0, 1].map((side) => Float32Array.from({ length: FRAMES }, (_, i) => {
    const t = i / rate, hit = t % gap, n = 2 * r() - 1, tone = Math.sin(2 * Math.PI * f * (1 + side * 0.5) * t);
    return level * (side ? 0.8 : 1) * (kind === 0 ? n : kind === 1 ? tone : kind === 2 ? Math.exp(-hit * 40) * (tone + 0.3 * n) : kind === 3 ? tone * [0.03, 1, 0.2, 0.6][Math.floor(t * 9) % 4] : i < 5000 ? n : 0);
  }));
}
export async function run(seed) {
  const r = rng(seed), rate = [44100, 48000, 96000][seed % 3], wide = seed % 2, pick = (a, b) => a + (b - a) * r();
  // half anywhere in the node's ranges, half where a musician would be
  const settings = wide ? { threshold: pick(-100, 0), knee: pick(0, 40), ratio: pick(1, 20), attack: r() ** 3, release: r() ** 3 } : { threshold: pick(-40, -6), knee: pick(0, 30), ratio: pick(1.5, 12), attack: pick(0.001, 0.05), release: pick(0.05, 0.5) };
  const x = sound(r, rate), src = (c) => { const b = new AudioBuffer({ numberOfChannels: 2, length: FRAMES, sampleRate: rate }); x.forEach((d, i) => b.copyToChannel(d, i)); const n = new AudioBufferSourceNode(c, { buffer: b }); n.start(); return n; };
  const c = new OfflineAudioContext(2, FRAMES, rate); src(c).connect(new DynamicsCompressorNode(c, settings)).connect(c.destination); const was = await c.startRendering(), a = [was.getChannelData(0), was.getChannelData(1)];
  let peak = 1e-9; for (const d of a) for (const v of d) peak = Math.max(peak, Math.abs(v));
  const out = [];
  for (const M of MODULES) {
    const c = new OfflineAudioContext(2, FRAMES, rate); await M.load(c); const m = new M(c, { params: settings }), split = new ChannelSplitterNode(c, { numberOfOutputs: 2 }), merge = new ChannelMergerNode(c, { numberOfInputs: 2 }); src(c).connect(split); merge.connect(c.destination);
    defineGraph(() => [[split, m.jacks.left, { output: 0 }], [split, m.jacks.right, { output: 1 }], [m.jacks.outLeft, merge, { input: 0 }], [m.jacks.outRight, merge, { input: 1 }]], { context: c }); await m.settled();
    const b = await c.startRendering(); let most = 0; for (let s = 0; s < 2; s++) { const d = b.getChannelData(s); for (let i = 0; i < FRAMES; i++) { const e = Math.abs(a[s][i] - d[i]); if (!(e <= most)) most = e; } }
    out.push(20 * Math.log10(Math.max(most, 1e-12) / peak));
  }
  return { seed, wide, rate, settings, out };
}`;
const js = (await build({ stdin: { contents: entry, resolveDir: here, loader: "ts" }, bundle: true, format: "esm", write: false, logLevel: "error" }))
  .outputFiles[0].text;
const server = http.createServer(
  (q, s) => (s.setHeader("content-type", q.url === "/p.mjs" ? "text/javascript" : "text/html"), s.end(q.url === "/p.mjs" ? js : "<!doctype html>")),
);
await new Promise((d) => server.listen(0, "127.0.0.1", d));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const all = [];
for (let seed = first; seed < first + count; seed += 10)
  all.push(
    ...(await page.evaluate(
      `(async () => { const { run } = await import("/p.mjs"); const o = []; for (let s = ${seed}; s < ${Math.min(seed + 10, first + count)}; s++) o.push(await run(s)); return o; })()`,
    )),
  );
await browser.close();
server.close();
console.log(JSON.stringify({ names, all }));
