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
  // A context of the caller's is only started: when it stops later, that may be their wish.
  let begun = false;
  const wake = () => {
    if (!context || context.state === "running" || context.state === "closed" || (options.context && begun)) return;
    void context.resume().catch(() => {});
  };

  /** The audio's clock runs. */
  let live = false;
  // Keys pressed before that wait here, with the page's clock in ms.
  const waiting = new Map<number, { velocity: number; on: number; off?: number }>();
  // Keys that sound: when they began by the audio's clock (s), when they went down by the page's (ms), and how long they sound at least (s).
  const sounding = new Map<number, { at: number; on: number; least: number }>();
  const press = (note: number, velocity: number, waited?: number) => {
    const at = context!.currentTime + (waited === undefined ? 0 : 0.01);
    sounding.set(note, { at, on: waited ?? performance.now(), least: waited === undefined ? 0 : 0.12 });
    wired!.keys.noteOn(note, { velocity, when: at });
  };
  const release = (note: number, off = performance.now()) => {
    const s = sounding.get(note);
    sounding.delete(note);
    if (!s) return wired!.keys.noteOff(note);
    // The audio's clock stands still while it starts and is behind after it, so a key may go up when its note has hardly begun.
    // A short press then still sounds as long as it was, up to a quarter of a second.
    const end = s.at + Math.min(0.25, Math.max(s.least, (off - s.on) / 1000));
    if (end > context!.currentTime) wired!.keys.noteOff(note, end, s.at);
    else wired!.keys.noteOff(note);
  };
  /** Called when the audio may have begun or stopped. */
  const look = () => {
    live = false;
    if (!wired || gone || context!.state !== "running") return;
    begun = true;
    // The time a page sees is an old one until the audio has taken up what was just made: a note at that time would be over before it is heard.
    const was = context!.currentTime;
    const tick = () => {
      if (gone || live || context!.state !== "running") return;
      if (context!.currentTime === was) return void setTimeout(tick, 4);
      live = true;
      flush();
    };
    tick();
  };
  /** Plays what waited. What was let go more than a second ago is over. */
  const flush = () => {
    const now = performance.now();
    for (const [note, w] of waiting) {
      if (w.off !== undefined && now - w.off > 1000) continue;
      press(note, w.velocity, w.on);
      if (w.off !== undefined) release(note, w.off);
    }
    waiting.clear();
  };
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
      for (const type of ["pointerup", "touchend", "click", "keydown"]) {
        addEventListener(type, wake, true);
        stops.push(() => removeEventListener(type, wake, true));
      }
      context.addEventListener("statechange", look);
      stops.push(() => context!.removeEventListener("statechange", look));
      const resumed = context.state === "running" ? undefined : context.resume();
      resumed?.catch(() => {}); // whoever waits for `start` hears of it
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
      look();
      await resumed;
    })());
  /** Starts without anyone waiting for it: closed meanwhile, there is nothing to say. */
  const begin = () =>
    void start().catch((e: unknown) => {
      if (!gone) throw e;
    });
  return {
    param(i, phase) {
      if (wired && phase !== "begin" && phase !== "end") put(i);
    },
    noteOn(note, velocity) {
      down.set(note, velocity);
      heard.notes([...down.keys()]);
      if (live && context!.state === "running") return press(note, velocity);
      waiting.set(note, { velocity, on: performance.now() });
      begin();
      wake();
    },
    noteOff(note) {
      down.delete(note);
      heard.notes([...down.keys()]);
      const w = waiting.get(note);
      if (w) w.off ??= performance.now();
      else if (wired) release(note);
    },
    data(id, v) {
      data.set(id, v);
      if (wired) putData(id);
    },
    saved: () => {},
    record(seconds) {
      void start().then(
        () => tape?.port.postMessage(Math.round(seconds * context!.sampleRate)),
        (e: unknown) => {
          if (!gone) throw e;
        },
      );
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
