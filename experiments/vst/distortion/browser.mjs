// node distortion/browser.mjs: the real Distortion class in Chromium against the kernels, the C of the plain one against the class, clicks when the knob jumps, and speed.
import fs from "fs";
import http from "http";
import path from "path";
import esbuild from "esbuild";
import { spawnSync } from "child_process";
import { chromium } from "playwright-core";
import { here, repo, load } from "../load.mjs";
import { toC } from "../gen-kernel.mjs";
fs.writeFileSync(
  path.join(here, "build/dist-page.ts"),
  `export { Distortion } from "@audiorective/effects"; export { variants, ownCurve } from "../distortion/kernel";`,
);
const r = await esbuild.build({
  entryPoints: [path.join(here, "build/dist-page.ts")],
  bundle: true,
  format: "esm",
  write: false,
  plugins: [repo()],
  logLevel: "error",
});
const js = r.outputFiles[0].text;
const srv = http.createServer((q, s) => {
  s.setHeader("content-type", q.url === "/p.mjs" ? "text/javascript" : "text/html");
  s.end(q.url === "/p.mjs" ? js : "<!doctype html>");
});
await new Promise((d) => srv.listen(0, "127.0.0.1", d));
const br = await chromium.launch({ executablePath: process.env.CHROME, args: ["--headless=new"] });
const p = await br.newPage();
p.on("console", (m) => console.log("page:", m.text()));
await p.goto(`http://127.0.0.1:${srv.address().port}/`);
const { lines, inputs, outputs } = await p.evaluate(async () => {
  const { Distortion, variants, ownCurve } = await import("/p.mjs");
  const SR = 48000,
    lines = [],
    outputs = {};
  let inputs;
  const enc = (d) => {
    const u = new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    let s = "";
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
    return btoa(s);
  };
  const noise = (sec) => {
    const o = [0, 1].map(() => new Float32Array(sec * SR));
    let s = 9;
    for (let ch = 0; ch < 2; ch++)
      for (let i = 0; i < o[ch].length; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        o[ch][i] = (Math.sin((2 * Math.PI * (ch ? 3301 : 110) * i) / SR) * 1.2 + (s / 4294967296 - 0.5) * 0.4) * Math.exp(-(i % 24000) / 9000);
      }
    return o;
  };
  const render = async (which, v, { sec = 4, drive = 0.27, data, jumps = [] }) => {
    const c = new OfflineAudioContext(2, sec * SR, SR),
      b = c.createBuffer(2, sec * SR, SR);
    data.forEach((d, i) => b.copyToChannel(d, i));
    const src = new AudioBufferSourceNode(c, { buffer: b });
    src.start();
    let set;
    const f = v.slice(1, 2),
      own = v.endsWith("own");
    if (which === "class") {
      const e = new Distortion(c, { distortion: drive, oversample: f === "1" ? "none" : f + "x", ...(own ? { curve: ownCurve } : {}) });
      await e.ready;
      src.connect(e.input);
      e.output.connect(c.destination);
      set = (x) => (e.params.distortion.value = x);
    } else {
      const T = variants[v];
      await T.load(c);
      const m = new T(c, { voices: 2, params: { drive } });
      src.connect(m.jacks.in.node);
      m.jacks.out.node.connect(c.destination);
      await m.settled();
      set = (x) => (m.params.drive.value = x);
    }
    for (const [t, x] of jumps)
      c.suspend(t).then(() => {
        set(x);
        c.resume();
      });
    const t = performance.now(),
      o = await c.startRendering();
    return { o, ms: performance.now() - t };
  };
  const diff = (a, b) => {
    let m = 0;
    for (let ch = 0; ch < 2; ch++) {
      const x = a.o.getChannelData(ch),
        y = b.o.getChannelData(ch);
      for (let i = 0; i < x.length; i++) {
        const e = Math.abs(x[i] - y[i]);
        if (!(e <= m)) m = e;
      }
    }
    return m;
  };
  const data = noise(4);
  inputs = data.map(enc);
  for (const v of ["x1", "x1own", "x2", "x4", "x4own"]) {
    const o = [];
    for (const drive of [0, 0.27, 0.5, 1]) {
      const a = await render("class", v, { drive, data }),
        b = await render("kernel", v, { drive, data });
      o.push(`${drive}: ${diff(a, b).toExponential(1)}`);
      if (v.startsWith("x1")) outputs[`${v} ${drive}`] = [0, 1].map((k) => enc(a.o.getChannelData(k)));
    }
    lines.push(`${v.padEnd(6)} still knob, largest difference  ${o.join("   ")}`);
  }
  // a click is a kink: the sharpest bend of the wave in the 40 ms after a jump, against the sharpest while the knob stands still
  const sine = [0, 1].map(() => Float32Array.from({ length: 4 * SR }, (_, i) => 0.6 * Math.sin((2 * Math.PI * 150 * i) / SR)));
  const bend = (d, a, b) => {
    let m = 0;
    for (let i = a; i < b; i++) m = Math.max(m, Math.abs(d[i + 1] - 2 * d[i] + d[i - 1]));
    return m;
  };
  for (const v of ["x1", "x1own"])
    for (const w of ["class", "kernel"]) {
      const jumps = [
        [0.5, 0.9],
        [1.003, 0.1],
        [1.501, 1],
        [2.002, 0],
        [2.507, 0.5],
      ];
      const { o } = await render(w, v, { drive: 0.27, data: sine, jumps });
      const d = o.getChannelData(0);
      let worst = 0;
      const at = [0, ...jumps.map((j) => j[0]), 4];
      for (let k = 1; k < at.length - 1; k++) {
        const j = Math.round(at[k] * SR);
        const calm = Math.max(bend(d, j - 9600, j - 200), bend(d, j + 9600, j + 19200));
        worst = Math.max(worst, bend(d, j, j + 1920) / calm);
      }
      lines.push(`${v.padEnd(6)} knob jumping, ${w}: sharpest bend ${worst.toFixed(2)} x the steady sound's`);
    }
  for (const [v, sec] of [
    ["x1", 60],
    ["x1own", 60],
    ["x2", 30],
    ["x4", 20],
  ]) {
    const long = [0, 1].map((ch) => {
      const o = new Float32Array(sec * SR);
      for (let i = 0; i < o.length; i++) o[i] = data[ch][i % data[ch].length];
      return o;
    });
    const t = { class: [], kernel: [] };
    for (let i = 0; i < 9; i++)
      for (const w of i % 2 ? ["class", "kernel"] : ["kernel", "class"]) {
        const { ms } = await render(w, v, { sec, data: long });
        if (i > 1) t[w].push(ms / sec);
      }
    const m = (a) => a.sort((x, y) => x - y)[3];
    lines.push(`${v.padEnd(6)} time per second of sound: class ${m(t.class).toFixed(2)} ms, kernel ${m(t.kernel).toFixed(2)} ms`);
  }
  return { lines, inputs, outputs };
});
await br.close();
srv.close();
console.log(lines.join("\n"));
globalThis.sampleRate = 48000;
const { specs } = await load("distortion/kernel.ts", "dist-b.mjs");
const f32 = (s) => {
  const b = Buffer.from(s, "base64");
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const [L, R] = inputs.map(f32),
  BL = Math.floor(L.length / 128),
  FR = BL * 128;
for (const v of ["x1", "x1own"]) {
  const exe = path.join(here, `build/dist-c-${v}`);
  fs.writeFileSync(
    exe + ".c",
    toC(specs.get(v === "x1" ? "distortion-1x" : "distortion-1x-own"), "d", { states: 2, live: false, sampleRate: 48000 }).single,
  );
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
  if (cc.status) throw new Error(cc.stderr.slice(0, 600));
  const o = [];
  for (const d of [0, 0.27, 0.5, 1]) {
    const c = spawnSync(exe, ["48000", String(BL)], {
      input: Buffer.concat(
        [L.subarray(0, FR), R.subarray(0, FR), new Float32Array(BL).fill(d)].map((x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength)),
      ),
      maxBuffer: 1 << 28,
    });
    const y = new Float32Array(c.stdout.buffer.slice(c.stdout.byteOffset, c.stdout.byteOffset + FR * 8));
    let m = 0;
    outputs[`${v} ${d}`].map(f32).forEach((x, k) => {
      for (let i = 0; i < FR; i++) m = Math.max(m, Math.abs(x[i] - y[k * FR + i]));
    });
    o.push(`${d}: ${m.toExponential(1)}`);
  }
  console.log(`${v.padEnd(6)} C against the class, largest difference  ${o.join("   ")}`);
}
