// node feedback-delay/browser.mjs: in Chromium, through the library: sound with automation, stepped params heard as sidebands, and speed.
import fs from "fs";
import http from "http";
import path from "path";
import esbuild from "esbuild";
import { chromium } from "playwright-core";
import { here, repo } from "../load.mjs";
const r = await esbuild.build({
  entryPoints: [path.join(here, "feedback-delay/page.ts")],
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
const out = await p.evaluate(async () => {
  const { FeedbackDelay, PingPongDelay, variants } = await import("/p.mjs");
  const SR = 48000;
  const input = (c, sec, kind) => {
    const b = c.createBuffer(2, sec * SR, SR);
    let s = 5;
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < d.length; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        d[i] = kind === "sine" ? 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SR) : (s / 4294967296 - 0.5) * Math.exp(-(i % 24000) / 3000);
      }
    }
    const n = new AudioBufferSourceNode(c, { buffer: b });
    n.start();
    return n;
  };
  const move = (param, start, plan) => {
    param.setValueAtTime(start, 0);
    for (const [t, v] of plan) param.linearRampToValueAtTime(v, t);
  };
  const render = async (which, { sec = 6, pp = false, dt = [0.25, []], fb = [0.4, []], tone = 5000, kind = "noise", hold = false }) => {
    const c = new OfflineAudioContext(2, sec * SR, SR),
      src = input(c, sec, kind);
    if (which === "old") {
      const e = new (pp ? PingPongDelay : FeedbackDelay)(c, { delayTime: dt[0], feedback: fb[0], tone, wet: 1 });
      await e.ready;
      move(e.params.delayTime, ...dt);
      move(e.params.feedback, ...fb);
      src.connect(e.input);
      e.output.connect(c.destination);
    } else {
      const T = pp ? variants.pp1 : variants.st1;
      await T.load(c);
      const m = new T(c, { params: { tone } });
      const sp = c.createChannelSplitter(2),
        mg = c.createChannelMerger(2);
      src.connect(sp);
      sp.connect(m.jacks.left.node, 0);
      sp.connect(m.jacks.right.node, 1);
      for (const [k, plan] of [
        ["delayTime", dt],
        ["feedback", fb],
      ]) {
        const s = new ConstantSourceNode(c, { offset: plan[0] });
        if (hold) s.offset.automationRate = "k-rate";
        move(s.offset, ...plan);
        s.start();
        s.connect(m.jacks[k].node);
      }
      m.jacks.outLeft.node.connect(mg, 0, 0);
      m.jacks.outRight.node.connect(mg, 0, 1);
      mg.connect(c.destination);
      await m.settled();
    }
    const t = performance.now(),
      b = await c.startRendering();
    return { b, ms: performance.now() - t };
  };
  const res = [];
  const still = {},
    moving = {
      dt: [
        0.25,
        [
          [1, 0.1],
          [2, 0.6],
          [4, 0.02],
          [5, 0.3],
        ],
      ],
      fb: [
        0.4,
        [
          [2, 0.9],
          [4, 0.2],
        ],
      ],
    };
  for (const [n, o] of [
    ["still", still],
    ["moving", moving],
    ["ping-pong moving", { ...moving, pp: true, tone: 20000 }],
  ]) {
    const a = await render("old", o),
      b = await render("new", o);
    let m = 0,
      pk = 0;
    for (let ch = 0; ch < 2; ch++) {
      const x = a.b.getChannelData(ch),
        y = b.b.getChannelData(ch);
      for (let i = 0; i < x.length; i++) {
        m = Math.max(m, Math.abs(x[i] - y[i]));
        pk = Math.max(pk, Math.abs(x[i]));
      }
    }
    res.push(`${n}: largest difference ${m}, peak ${pk.toFixed(2)}`);
  }
  // a 1 kHz tone while the delay time slides: what stands beside the tone, 48000/128 = 375 Hz away and its multiples
  const side = (b) => {
    const x = b.getChannelData(0),
      N = 65536,
      at = SR * 2;
    const pow = (f) => {
      let re = 0,
        im = 0;
      for (let i = 0; i < N; i++) {
        const w =
            0.35875 -
            0.48829 * Math.cos((2 * Math.PI * i) / N) +
            0.14128 * Math.cos((4 * Math.PI * i) / N) -
            0.01168 * Math.cos((6 * Math.PI * i) / N),
          a = (2 * Math.PI * f * i) / SR;
        re += w * x[at + i] * Math.cos(a);
        im += w * x[at + i] * Math.sin(a);
      }
      return re * re + im * im;
    };
    const near = (f) => {
      let m = 0;
      for (let k = -6; k <= 6; k++) m = Math.max(m, pow(f + k * 0.75));
      return m;
    };
    return near;
  };
  for (const [what, rate] of [
    ["slow slide", 0.01],
    ["fast slide", 0.1],
  ]) {
    const o = { kind: "sine", sec: 4, tone: 20000, fb: [0, []], dt: [0.1, [[4, 0.1 + 4 * rate]]] },
      f0 = 1000 * (1 - rate);
    const line = [what];
    for (const [n, w, h] of [
      ["worklet", "old", false],
      ["once per 128", "new", true],
    ]) {
      const near = side((await render(w, { ...o, hold: h })).b),
        main = near(f0);
      line.push(
        `${n}: strongest sideband ${(10 * Math.log10(Math.max(near(f0 - 375), near(f0 + 375), near(f0 + 750), near(f0 - 750)) / main)).toFixed(0)} dB`,
      );
    }
    res.push(line.join(" | "));
  }
  const ts = { old: [], new: [] };
  for (let k = 0; k < 14; k++)
    for (const w of k % 2 ? ["old", "new"] : ["new", "old"]) {
      const { ms } = await render(w, { sec: 30, ...(k % 4 < 2 ? {} : moving) });
      if (k > 1) ts[w].push(ms);
    }
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  res.push(`speed, 30 s of sound: worklet ${med(ts.old).toFixed(0)} ms, kernel ${med(ts.new).toFixed(0)} ms (whole graph)`);
  return res;
});
console.log(out.join("\n"));
await br.close();
srv.close();
