import { registerWorklet } from "@audiorective/core";
import type { Plugin } from "./definePlugin";
import type { Heard, OpenPluginOptions, PluginSamples, Side } from "./openPlugin";
import { fillData, wirePlugin, type WiredPlugin } from "./wirePlugin";

const TAPE = "audiorective-plugin-tape";
const TAPE_SOURCE = `registerProcessor(${JSON.stringify(TAPE)}, class extends AudioWorkletProcessor {
  constructor() { super(); this.left = 0; this.port.onmessage = (e) => { if (e.data > 0) this.left = e.data; else if (this.left > 0) { this.left = 0; this.port.postMessage(null); } }; }
  process([i]) {
    if (this.left > 0) {
      const l = i[0], n = 128, o = new Float32Array(n);
      if (l) { const r = i[1] || l; for (let k = 0; k < n; k++) o[k] = 0.5 * (l[k] + r[k]); }
      this.port.postMessage(o, [o.buffer]);
      if ((this.left -= n) <= 0) { this.left = 0; this.port.postMessage(null); }
    }
    return true;
  }
});`;

/** The page plays the plugin's modules itself. Everything asked before the audio starts is kept and applied then. */
export function browserSide(plugin: Plugin, options: OpenPluginOptions, heard: Heard, value: (i: number) => number | string | boolean): Side {
  const down = new Map<number, number>();
  const data = new Map<string, PluginSamples>();
  let wired: WiredPlugin | undefined;
  let context = options.context;
  let meter: AnalyserNode | undefined;
  let tape: AudioWorkletNode | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let starting: Promise<void> | undefined;
  let gone = false;
  const stops: (() => void)[] = [];
  // A finger that goes down does not allow audio yet, one that comes up does. A phone also stops the audio of a page that was away.
  const wake = () => void (context && context.state !== "running" && context.state !== "closed" && context.resume().catch(() => {}));
  const put = (i: number) => {
    const p = plugin.params[i]!;
    ((p.module === "keys" ? wired!.keys : wired!.modules[p.module]!).params as Record<string, { value: unknown }>)[p.param]!.value = value(i);
  };
  // a drawing hand gives new samples faster than they cross over: the latest waits its turn, those between are left out
  const busy = new Map<string, boolean>();
  const putData = (id: string): void => {
    if (busy.has(id)) return void busy.set(id, true);
    busy.set(id, false);
    void fillData(plugin, wired!.modules, id, data.get(id)!.samples)
      .catch(() => {}) // the module is gone
      .then(() => {
        const again = busy.get(id);
        busy.delete(id);
        if (again && !gone) putData(id);
      });
  };
  const start = () =>
    (starting ??= (async () => {
      context ??= new AudioContext({ latencyHint: "interactive" });
      if (!options.context)
        for (const type of ["pointerup", "touchend", "click", "keydown"]) {
          addEventListener(type, wake, true);
          stops.push(() => removeEventListener(type, wake, true));
        }
      const resumed = context.state === "running" ? undefined : context.resume();
      meter = new AnalyserNode(context, { fftSize: 2048 });
      meter.connect(options.destination ?? context.destination);
      await registerWorklet(context, TAPE, TAPE_SOURCE);
      const w = await wirePlugin(plugin, context, meter);
      if (gone) return w.dispose();
      wired = w;
      tape = new AudioWorkletNode(context, TAPE, { numberOfOutputs: 0 });
      w.output.connect(tape);
      let chunks: Float32Array[] = [];
      tape.port.onmessage = ({ data: x }: MessageEvent<Float32Array | null>) => {
        if (x) return void chunks.push(x);
        const all = new Float32Array(chunks.length * 128);
        chunks.forEach((c, i) => all.set(c, i * 128));
        chunks = [];
        heard.take(all, context!.sampleRate);
      };
      plugin.params.forEach((_, i) => put(i));
      for (const id of data.keys()) putData(id);
      for (const [k, m] of Object.entries(w.modules)) stops.push(m.state.subscribe((s) => heard.report(k, s as Record<string, unknown>)));
      const wave = new Float32Array(meter.fftSize);
      timer = setInterval(() => {
        meter!.getFloatTimeDomainData(wave);
        let peak = 0;
        for (const x of wave) peak = Math.max(peak, Math.abs(x));
        heard.level(peak);
      }, 33);
      await resumed;
    })());
  return {
    param(i, phase) {
      if (wired && phase !== "begin" && phase !== "end") put(i);
    },
    noteOn(note, velocity) {
      down.set(note, velocity);
      heard.notes([...down.keys()]);
      if (wired) wired.keys.noteOn(note, { velocity });
      else
        void start().then(() => {
          if (!wired) return;
          wired.keys.noteOn(note, { velocity });
          // a tap that ended before the audio began: it sounds all the same, for as long as a tap
          if (down.get(note) !== velocity) wired.keys.noteOff(note, context!.currentTime + 0.2);
        });
    },
    noteOff(note) {
      down.delete(note);
      heard.notes([...down.keys()]);
      wired?.keys.noteOff(note);
    },
    data(id, v) {
      data.set(id, v);
      if (wired) putData(id);
    },
    saved: () => {},
    record(seconds) {
      void start().then(() => tape?.port.postMessage(Math.round(seconds * context!.sampleRate)));
    },
    start,
    dispose() {
      gone = true;
      clearInterval(timer);
      for (const s of stops) s();
      tape?.disconnect();
      meter?.disconnect();
      wired?.dispose();
      if (!options.context) void context?.close();
    },
  };
}
