// The plugin's modules against the app's own synth, both in Chromium, over the same notes. usage: node test/sound.mjs <out.f32> (left, then right, of the plugin's modules)
import fs from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { notes, FRAMES } from "../../vst/test/notes.mjs";
const entry = `
import { wirePlugin } from "@audiorective/plugin";
import plugin from "./plugin";
import { Synth } from "../../apps/draw-synth/src/engine/synth";
import { PRESETS, smoothAll } from "../../apps/draw-synth/src/engine/wave";
export async function plug(notes, frames, velocity) {
  const c = new OfflineAudioContext(2, frames, 48000), w = await wirePlugin(plugin, c);
  for (const [at, n, v] of notes) v ? w.keys.noteOn(n, { velocity: velocity ?? v / 127, when: (at - 0.01) / 48000 }) : w.keys.noteOff(n, (at - 0.01) / 48000);
  await w.settled();
  return c.startRendering();
}
export async function app(notes, frames) {
  const c = new OfflineAudioContext(2, frames, 48000), s = await Synth.create(c);
  s.env.params.release.value = 0.5; // the app holds every key for the whole decay instead
  s.channel.params.gain.value = 0.66;
  void s.setWave(smoothAll(PRESETS[2].make(), 0.25), undefined, 0);
  for (const [at, n, v] of notes) v ? s.keys.noteOn(n, { velocity: 1, when: (at - 0.01) / 48000 }) : s.keys.noteOff(n, (at - 0.01) / 48000);
  await s.vco.settled();
  return c.startRendering();
}`;
const dir = fileURLToPath(new URL("..", import.meta.url));
const js = (await build({ stdin: { contents: entry, resolveDir: dir, loader: "ts" }, bundle: true, format: "esm", write: false, logLevel: "error" }))
  .outputFiles[0].text;
const server = http.createServer(
  (q, s) => (s.setHeader("content-type", q.url === "/p.mjs" ? "text/javascript" : "text/html"), s.end(q.url === "/p.mjs" ? js : "<!doctype html>")),
);
await new Promise((d) => server.listen(0, "127.0.0.1", d));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("PAGE ERROR", e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const out = await page.evaluate(
  async ([notes, frames]) => {
    const { plug, app } = await import("/p.mjs");
    const [a, b, c] = [await plug(notes, frames, 1), await app(notes, frames), await plug(notes, frames)];
    let apart = 0;
    let peak = 0;
    const [x, y] = [a.getChannelData(0), b.getChannelData(0)];
    for (let i = 0; i < frames; i++) {
      peak = Math.max(peak, Math.abs(y[i]));
      apart = Math.max(apart, Math.abs(x[i] - y[i]));
    }
    const text = (d) => {
      const u = new Uint8Array(d.buffer);
      let s = "";
      for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
      return btoa(s);
    };
    return { peak, apart, ch: [text(c.getChannelData(0)), text(c.getChannelData(1))] };
  },
  [notes, FRAMES],
);
await browser.close();
server.close();
console.log(
  `the app peaks at ${out.peak.toFixed(3)}; the plugin's modules differ from it by at most ${out.apart.toExponential(1)} (${(20 * Math.log10(out.apart)).toFixed(1)} dB)`,
);
fs.writeFileSync(process.argv[2], Buffer.concat(out.ch.map((c) => Buffer.from(c, "base64"))));
