// node feedback-delay/speed.mjs: each worklet alone in Chromium, hand-written against generated, in the same small graph.
import http from "http";
import path from "path";
import esbuild from "esbuild";
import { chromium } from "playwright-core";
import { here, load } from "../load.mjs";
const a = await load("feedback-delay/kernel.ts", "sp1.mjs");
const fbd = a.dspWorkletSource(
  "new-fbd",
  [...a.specs.values()].find((s) => s.type === "feedback-delay-st-1"),
);
const b = await load("src/patch.ts", "sp2.mjs");
const vcoSpec = b.specs.get("dsp-vco");
const vco = b.dspWorkletSource("new-vco", vcoSpec);
const old = async (f, n) => {
  const r = await esbuild.build({ entryPoints: [path.join(here, "../../packages", f)], bundle: true, format: "esm", write: false });
  return (await import("data:text/javascript;base64," + Buffer.from(r.outputFiles[0].text).toString("base64")))[n];
};
const src = {
  oldFbd: await old("effects/src/worklets/feedback-delay.worklet.ts", "FEEDBACK_DELAY_WORKLET"),
  newFbd: fbd,
  oldVco: `const SYNTH_OCT=1,SYNTH_NAME="old-vco";` + (await old("synth/src/vco-worklet.ts", "VCO_WORKLET")),
  newVco: vco,
};
const srv = http.createServer((q, s) => {
  s.setHeader("content-type", "text/html");
  s.end("<!doctype html>");
});
await new Promise((d) => srv.listen(0, "127.0.0.1", d));
const br = await chromium.launch({ executablePath: process.env.CHROME, args: ["--headless=new"] });
const p = await br.newPage();
await p.goto(`http://127.0.0.1:${srv.address().port}/`);
console.log(
  (
    await p.evaluate(async (src) => {
      const SR = 48000,
        V = 8;
      const run = async (which, sec) => {
        const c = new OfflineAudioContext(2, sec * SR, SR);
        await c.audioWorklet.addModule(URL.createObjectURL(new Blob([src[which]], { type: "text/javascript" })));
        const osc = new OscillatorNode(c, { type: "sawtooth", frequency: 220 });
        osc.start();
        const k = (v) => {
          const s = new ConstantSourceNode(c, { offset: v });
          s.start();
          return s;
        };
        if (which === "oldFbd") {
          const n = new AudioWorkletNode(c, "audiorective-feedback-delay", {
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: "explicit",
            processorOptions: { maxDelay: 1, pingPong: false },
          });
          osc.connect(n);
          for (const [q, v] of [
            ["delayTime", 0.25],
            ["feedback", 0.4],
          ]) {
            n.parameters.get(q).value = 0;
            k(v).connect(n.parameters.get(q));
          }
          n.parameters.get("tone").value = 5000;
          n.connect(c.destination);
        }
        if (which === "newFbd") {
          const n = new AudioWorkletNode(c, "new-fbd", {
            numberOfInputs: 4,
            numberOfOutputs: 2,
            outputChannelCount: [1, 1],
            processorOptions: { voices: 1 },
          });
          osc.connect(n, 0, 0);
          osc.connect(n, 0, 1);
          k(0.25).connect(n, 0, 2);
          k(0.4).connect(n, 0, 3);
          n.parameters.get("tone").value = 5000;
          n.connect(c.destination, 0);
          n.connect(c.destination, 1);
        }
        if (which.endsWith("Vco")) {
          const n = new AudioWorkletNode(c, which === "oldVco" ? "old-vco" : "new-vco", {
            numberOfInputs: 3,
            numberOfOutputs: 4,
            outputChannelCount: [V, V, V, V],
            channelInterpretation: "discrete",
            processorOptions: { voices: V },
          });
          const m = c.createChannelMerger(V);
          for (let v = 0; v < V; v++) k(v / 12).connect(m, 0, v);
          m.connect(n, 0, 0);
          n.connect(c.destination, 2);
        }
        const t = performance.now();
        const b = await c.startRendering();
        const ms = performance.now() - t;
        let pk = 0;
        for (const x of b.getChannelData(0)) pk = Math.max(pk, Math.abs(x));
        return [ms, pk];
      };
      const out = [];
      for (const [n, sec] of [
        ["Fbd", 60],
        ["Vco", 8],
      ]) {
        const t = { old: [], new: [] };
        let peaks = {};
        for (let i = 0; i < 13; i++)
          for (const w of i % 2 ? ["old", "new"] : ["new", "old"]) {
            const [ms, pk] = await run(w + n, sec);
            peaks[w] = pk;
            if (i > 1) t[w].push(ms);
          }
        const s = (a) => a.sort((x, y) => x - y),
          o = s(t.old),
          e = s(t.new);
        out.push(
          `${n}, ${sec} s of sound: hand-written ${o[5].toFixed(0)} ms (${o[0].toFixed(0)}-${o[10].toFixed(0)}), dsp() ${e[5].toFixed(0)} ms (${e[0].toFixed(0)}-${e[10].toFixed(0)}): ${((e[5] / o[5] - 1) * 100).toFixed(0)} %, by the fastest runs ${((e[0] / o[0] - 1) * 100).toFixed(0)} % | peaks ${peaks.old.toFixed(3)} ${peaks.new.toFixed(3)}`,
        );
      }
      return out;
    }, src)
  ).join("\n"),
);
await br.close();
srv.close();
