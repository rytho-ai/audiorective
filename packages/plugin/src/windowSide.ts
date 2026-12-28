import type { Plugin } from "./definePlugin";
import { toPosition, type Heard, type Side } from "./openPlugin";

/** The line to the plugin whose window this page is. Text both ways: see native/README.md. */
export interface WindowPort {
  post(line: string): void;
  listen(on: (message: FromPlugin) => void): void;
  dispose?(): void;
}
/** One message of the plugin; only what changed is there. */
export interface FromPlugin {
  /** Every knob, 0 to 1. */
  p?: number[];
  /** Notes sounding. */
  n?: number[];
  /** Reports: module, key, value. */
  g?: [string, string, number | boolean][];
  /** Level. */
  l?: number;
  /** Data: id, percent-encoded name, base64 samples, `16` for 16-bit or `32` for float. */
  d?: [string, string, string, 16 | 32];
  /** What the page kept with the project: base64 of its JSON, empty for a project without. */
  m?: string;
  /** A recording: sample rate, base64 of 16-bit samples. */
  r?: [number, string];
}
interface PluginWindow {
  chrome?: {
    webview?: { postMessage(line: string): void; addEventListener(type: "message", receive: (event: MessageEvent<FromPlugin>) => void): void };
  };
  webkit?: { messageHandlers?: { plugin?: { postMessage(line: string): void } } };
  fromPlugin?: (message: FromPlugin) => void;
}
export function windowPort(): WindowPort | undefined {
  const w = globalThis as unknown as PluginWindow;
  if (typeof document !== "undefined" && document.querySelector('meta[name="audiorective-webclap"]') && window.parent !== window) {
    const origin = document.referrer ? new URL(document.referrer).origin : location.origin;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const post = (line: string) => window.parent.postMessage(encoder.encode(line), origin);
    let receive: ((message: FromPlugin) => void) | undefined;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== origin || !(event.data instanceof ArrayBuffer)) return;
      receive?.(JSON.parse(decoder.decode(event.data)));
    };
    window.addEventListener("message", onMessage);
    // Ask for deltas outside process(), at the same cadence as the desktop webviews.
    const timer = window.setInterval(() => post("?"), 33);
    return {
      post,
      listen: (on) => void (receive = on),
      dispose() {
        window.removeEventListener("message", onMessage);
        window.clearInterval(timer);
      },
    };
  }
  const edge = w.chrome?.webview;
  if (edge && globalThis.location?.href === "https://audiorective.invalid/editor") {
    let receive: ((message: FromPlugin) => void) | undefined;
    let initialized = false;
    edge.addEventListener("message", (event) => {
      if (!receive) return;
      receive(event.data);
      if (!initialized) {
        initialized = true;
        edge.postMessage("initialized");
      }
    });
    return { post: (line) => edge.postMessage(line), listen: (on) => void (receive = on) };
  }
  const handler = w.webkit?.messageHandlers?.plugin;
  return handler && { post: (line) => handler.postMessage(line), listen: (on) => void (w.fromPlugin = on) };
}

export function pack(samples: Float32Array, bits: 16 | 32): string {
  const bytes =
    bits === 32
      ? new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
      : new Uint8Array(Int16Array.from(samples, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767)).buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 32766) s += btoa(String.fromCharCode(...bytes.subarray(i, i + 32766)));
  return s;
}
export function unpack(text: string, bits: 16 | 32): Float32Array {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return bits === 32
    ? new Float32Array(bytes.buffer, 0, bytes.length >> 2)
    : Float32Array.from(new Int16Array(bytes.buffer, 0, bytes.length >> 1), (x) => x / 32767);
}
/** Percent-encoded for the plugin, which takes at most 500 characters and no apostrophe; a longer name loses its end, never half a character. */
export function encodeName(name: string): string {
  let out = "";
  for (const c of name) {
    const e = /^[\uD800-\uDFFF]$/.test(c) ? "%EF%BF%BD" : encodeURIComponent(c).replace(/'/g, "%27");
    if (out.length + e.length > 500) break;
    out += e;
  }
  return out || "data";
}

/** The plugin makes the sound; the page sends what a hand does and hears what changes. */
export function windowSide(plugin: Plugin, port: WindowPort, heard: Heard, value: (i: number) => number | string | boolean): Side {
  const letter = { begin: "b", move: "p", end: "e", set: "q" } as const;
  const ids = Object.keys(plugin.data);
  port.listen((m) => {
    if (m.d) heard.data(m.d[0], { name: decodeURIComponent(m.d[1]), samples: unpack(m.d[2], m.d[3]) });
    if (m.m !== undefined) heard.saved(m.m ? new TextDecoder().decode(Uint8Array.from(atob(m.m), (c) => c.charCodeAt(0))) : undefined);
    if (m.p) heard.params(m.p);
    if (m.n) heard.notes(m.n);
    if (m.g) {
      const by = new Map<string, Record<string, unknown>>();
      for (const [module, key, v] of m.g) {
        const values = by.get(module) ?? {};
        by.set(module, values);
        values[key] = v;
      }
      for (const [module, values] of by) heard.report(module, values);
    }
    if (m.l !== undefined) heard.level(m.l);
    if (m.r) heard.take(unpack(m.r[1], 16), m.r[0]);
  });
  port.post("r");
  return {
    param: (i, phase) => port.post(`${letter[phase]} ${i} ${toPosition(plugin.params[i]!, value(i)).toFixed(7)}`),
    noteOn: (n, v) => port.post(`n ${n} ${v.toFixed(3)}`),
    noteOff: (n) => port.post(`o ${n} 0`),
    data(id, v) {
      const bits = plugin.data[id]!.length ? 16 : 32;
      port.post(`d ${ids.indexOf(id)} ${encodeName(v.name)} ${v.samples.length} ${pack(v.samples, bits)}`);
    },
    saved(json) {
      let s = "";
      for (const b of new TextEncoder().encode(json)) s += String.fromCharCode(b);
      port.post(`m ${btoa(s)}`);
    },
    record: (seconds) => port.post(`R ${seconds}`),
    start: async () => {},
    dispose: () => {
      port.listen(() => {});
      port.dispose?.();
    },
  };
}
