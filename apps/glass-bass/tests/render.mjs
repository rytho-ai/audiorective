// Offline render of both pieces in real Chrome: levels, the pitch of every note, and the cost of the graph.
// Start the dev server first (pnpm dev), then: node tests/render.mjs [outDir]
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");

const out = process.argv[2];
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-gpu", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://127.0.0.1:5426/favicon.png");
let failed = false;
for (const id of ["saints", "lantern"]) {
  const r = await page.evaluate(async (id) => (await import("/tests/harness.ts")).render(id), id);
  const x = r.data,
    rate = r.rate;
  const rms = (a, b) => {
    let s = 0;
    for (let i = Math.floor(a * rate); i < Math.floor(b * rate); i++) s += x[i] * x[i];
    return Math.sqrt(s / Math.max(1, Math.floor(b * rate) - Math.floor(a * rate)));
  };
  const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  let checked = 0,
    worst = 0,
    silent = 0;
  for (const n of r.notes) {
    if (n.velocity < 0.2) continue;
    const from = n.at + 0.03,
      to = Math.min(n.end, n.at + 0.3);
    if (rms(n.at, to) < 0.005) silent++;
    if (to - from < 0.12) continue;
    // autocorrelation peak within 6 percent of the written pitch
    const f = 440 * 2 ** ((n.midi - 69) / 12);
    const size = Math.floor((to - from) * rate),
      base = Math.floor(from * rate);
    let best = -Infinity,
      lag = 0;
    for (let L = Math.floor(rate / f / 1.06); L <= Math.ceil((rate / f) * 1.06); L++) {
      let s = 0,
        e = 0;
      for (let i = 0; i + L < size; i++) {
        s += x[base + i] * x[base + i + L];
        e += x[base + i + L] ** 2;
      }
      const v = s / Math.sqrt(e || 1);
      if (v > best) ((best = v), (lag = L));
    }
    const cents = Math.abs(1200 * Math.log2(rate / lag / f));
    worst = Math.max(worst, cents);
    checked++;
  }
  console.log(
    `${id}: peak ${peak.toFixed(3)}, rms ${rms(0, x.length / rate).toFixed(4)}, ${r.notes.length} notes, ${silent} silent, pitch checked on ${checked}, worst ${worst.toFixed(1)} cents, render ${(100 * r.cost).toFixed(1)}% of real time, finite ${x.every(Number.isFinite)}`,
  );
  if (silent || peak > 1 || peak < 0.05 || worst > 35) failed = true;
  if (out) {
    const wav = Buffer.alloc(44 + x.length * 2);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + x.length * 2, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(x.length * 2, 40);
    x.forEach((v, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
    writeFileSync(`${out}/${id}.wav`, wav);
  }
}
if (errors.length) console.log("page errors:", errors);
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
