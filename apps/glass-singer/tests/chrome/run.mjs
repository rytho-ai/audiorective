// node tests/chrome/run.mjs  (serve this app on 5427 first: pnpm dev)
import { createRequire } from "node:module";
import { planSong, phrasePlan } from "../../src/voice/plan.js";
import { Singer } from "../../src/voice/singer.js";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto("http://127.0.0.1:5427/tests/chrome/index.html");
await page.waitForFunction(() => window.proof);

function pitch(x, expected) {
  const sr = 48000;
  const lo = Math.floor(sr / (expected * 1.2)),
    hi = Math.ceil(sr / (expected * 0.8));
  const n = Math.min(x.length - hi - 1, 24000);
  const r = (lag) => {
    let s = 0;
    for (let i = x.length - n - hi - 1; i < x.length - hi - 1; i++) s += x[i] * x[i + lag];
    return s;
  };
  let best = lo,
    top = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    const v = r(lag);
    if (v > top) [top, best] = [v, lag];
  }
  const a = r(best - 1),
    c = r(best + 1);
  return sr / (best + (0.5 * (a - c)) / (a - 2 * top + c));
}
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const cents = (x, m) => (1200 * Math.log2(pitch(x, hz(m)) / hz(m))).toFixed(1);

for (const body of ["man", "woman"]) {
  const { plan, phrases } = await page.evaluate((b) => window.proof.offline(b), body);
  phrases.forEach((p, i) => {
    // the same phrase computed in Node, sample against sample
    const q = phrasePlan(plan, i);
    const singer = new Singer(48000, body);
    singer.setScore(q);
    const node = new Float32Array(p.samples.length);
    for (let k = 0; k < node.length; k += 128) singer.process(node, k, Math.min(node.length, k + 128));
    let d = 0,
      s = 0;
    for (let k = 0; k < node.length; k++) {
      d += (node[k] - p.samples[k]) ** 2;
      s += node[k] ** 2;
    }
    console.log(
      `offline ${body} phrase ${i}: at ${p.at.toFixed(3)} s, ${p.seconds.toFixed(2)} s in ${p.ms.toFixed(0)} ms, rms ${p.rms.toFixed(3)}, peak ${p.peak.toFixed(3)}, difference from Node ${(10 * Math.log10(d / s + 1e-20)).toFixed(0)} dB`,
    );
  });
}
const live = await page.evaluate(() => window.proof.live());
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
console.log(
  `live woman: before ${live.before.toFixed(5)}, G4 rms ${rms(live.first).toFixed(3)} at ${cents(live.first, 67)} ct, legato C5 on /i/ rms ${rms(live.second).toFixed(3)} at ${cents(live.second, 72)} ct, after release ${live.after.toFixed(6)}, audio clock / wall ${live.ratio.toFixed(3)}, state.sounding ${live.sounding}`,
);
console.log("page errors:", errors.length ? errors : "none");
await browser.close();
