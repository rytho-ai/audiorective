// Renders the tune with the real audiorective graph in Chromium -> build/browser.f32 (left, then right).
import fs from "fs";
import http from "http";
import path from "path";
import { chromium } from "playwright-core";
import { bundle, here } from "../load.mjs";
import { notes, FRAMES } from "./notes.mjs";
const js = fs.readFileSync(await bundle(`${process.argv[2] ?? "src"}/patch.ts`, `${process.argv[2] ?? "src"}.web.mjs`));
const srv = http.createServer((q, r) => {
  const j = q.url === "/p.mjs";
  r.setHeader("content-type", j ? "text/javascript" : "text/html");
  r.end(j ? js : "<!doctype html>");
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const br = await chromium.launch({ executablePath: process.env.CHROME, args: ["--headless=new"] });
const page = await br.newPage();
page.on("console", (m) => console.log("page:", m.text()));
await page.goto(`http://127.0.0.1:${srv.address().port}/`);
const out = await page.evaluate(
  async ([notes, FRAMES, own]) => {
    const { build, patch } = await import("/p.mjs");
    const c = new OfflineAudioContext(2, FRAMES, 48000);
    const m = await build(patch, c);
    if (own) {
      const d = new Float32Array(Uint8Array.from(atob(own), (c) => c.charCodeAt(0)).buffer);
      const full = new Float32Array(1048576);
      full.set(d);
      m.grains.params.ownLength.value = d.length;
      m.grains.params.sound.value = "yours";
      await m.grains.tables.own.set(full, { fade: 0 });
    }
    for (const [at, n, v] of notes) {
      const when = (at - 0.5) / 48000;
      if (v) m.keys.noteOn(n, { velocity: v / 127, when });
      else m.keys.noteOff(n, when);
    }
    const t = performance.now(),
      b = await c.startRendering(),
      ms = performance.now() - t;
    const enc = (d) => {
      const u = new Uint8Array(d.buffer);
      let s = "";
      for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
      return btoa(s);
    };
    return { ms, ch: [enc(b.getChannelData(0)), enc(b.getChannelData(1))] };
  },
  [notes, FRAMES, process.env.OWN ? fs.readFileSync(process.env.OWN).toString("base64") : ""],
);
fs.writeFileSync(path.join(here, `build/browser-${process.argv[2] ?? "src"}.f32`), Buffer.concat(out.ch.map((c) => Buffer.from(c, "base64"))));
console.log("browser render ms", out.ms.toFixed(0));
await br.close();
srv.close();
