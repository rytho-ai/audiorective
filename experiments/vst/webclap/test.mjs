// node webclap/test.mjs: Mochi as a WebCLAP, loaded by @audiorective/host in Chromium: the test tune against the plugin's C, parameters, state, speed.
import fs from "fs";
import http from "http";
import path from "path";
import esbuild from "esbuild";
import { chromium } from "playwright-core";
import { here, repo } from "../load.mjs";
import { notes, FRAMES } from "../test/notes.mjs";
const H = path.join(here, "../../packages/host/src");
fs.writeFileSync(path.join(here, "build/wclap-page.ts"), `export { WebClapHost } from ${JSON.stringify(H + "/webclap.ts")};`);
const js = (
  await esbuild.build({
    entryPoints: [path.join(here, "build/wclap-page.ts")],
    bundle: true,
    format: "esm",
    write: false,
    plugins: [repo()],
    logLevel: "error",
  })
).outputFiles[0].text;
const files = {
  "/p.mjs": ["text/javascript", js],
  "/w.js": ["text/javascript", fs.readFileSync(H + "/webclap-worklet.js")],
  "/mochi.wclap/module.wasm": ["application/wasm", fs.readFileSync(path.join(here, "build/mochi.wclap/module.wasm"))],
};
const srv = http.createServer((q, s) => {
  const f = files[q.url];
  s.setHeader("content-type", f?.[0] ?? "text/html");
  s.end(f?.[1] ?? "<!doctype html>");
});
await new Promise((d) => srv.listen(0, "127.0.0.1", d));
const br = await chromium.launch({ executablePath: process.env.CHROME, args: ["--headless=new"] });
const p = await br.newPage();
p.on("console", (m) => console.log("page:", m.text()));
p.on("pageerror", (e) => console.log("ERR", e.message));
await p.goto(`http://127.0.0.1:${srv.address().port}/`);
const out = await p.evaluate(
  async ([notes, FRAMES]) => {
    const { WebClapHost } = await import("/p.mjs");
    const lines = [];
    const make = async () => {
      const c = new OfflineAudioContext(2, FRAMES, 48000);
      const h = await WebClapHost.load(c, { url: "/mochi.wclap", workletUrl: "/w.js" });
      h.output.connect(c.destination);
      return { c, h };
    };
    const play = async ({ c, h }) => {
      for (const [at, n, v] of notes) h.scheduleMidi([v ? 0x90 : 0x80, n, v], (at + 0.25) / 48000);
      await new Promise((r) => setTimeout(r, 300));
      const t = performance.now(),
        b = await c.startRendering();
      return { b, ms: performance.now() - t };
    };
    const a = await make();
    lines.push(`loaded: ${a.h.descriptor.name} by ${a.h.descriptor.vendor}, ${a.h.descriptor.features.join(" ")}, window: ${a.h.hasEditor}`);
    lines.push("parameters: " + a.h.parameterInfo.map((i) => `${i.name} ${i.text}`).join(", "));
    const r = await play(a);
    lines.push(`10 s of sound in ${r.ms.toFixed(0)} ms`);
    const enc = (d) => {
      const u = new Uint8Array(d.buffer);
      let s = "";
      for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
      return btoa(s);
    };
    const b = await make();
    const bells = 1 / 4;
    b.h.params["0"].value = bells;
    await new Promise((r) => setTimeout(r, 100));
    const st = await b.h.saveState();
    const cc = await make();
    await cc.h.loadState(st);
    lines.push(`state: ${st.length} bytes; after loading it elsewhere the snack is ${cc.h.parameterInfo[0].text}, value ${cc.h.params["0"].value}`);
    const [x, y] = [await play(b), await play(cc)];
    let m = 0,
      o = 0;
    for (let i = 0; i < FRAMES; i++) {
      m = Math.max(m, Math.abs(x.b.getChannelData(0)[i] - y.b.getChannelData(0)[i]));
      o = Math.max(o, Math.abs(x.b.getChannelData(0)[i] - r.b.getChannelData(0)[i]));
    }
    lines.push(`the two play with a difference of ${m}; bells differ from the choir by ${o.toFixed(2)}`);
    return { lines, L: enc(r.b.getChannelData(0)) };
  },
  [notes, FRAMES],
);
await br.close();
srv.close();
console.log(out.lines.join("\n"));
const buf = Buffer.from(out.L, "base64"),
  web = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)),
  c = fs.readFileSync(path.join(here, "build/linux-mochi.f32")),
  ref = new Float32Array(c.buffer.slice(c.byteOffset, c.byteOffset + FRAMES * 4));
for (const off of [-128, -1, 0, 1, 128]) {
  let m = 0;
  for (let i = 200; i < FRAMES - 200; i++) m = Math.max(m, Math.abs(web[i] - ref[i + off]));
  if (off === 0 || m < 1e-3) console.log(`against the native plugin's code, shifted ${off}: largest difference ${m.toExponential(1)}`);
}
