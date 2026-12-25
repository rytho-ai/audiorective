// What the page needs from whoever makes the sound: the plugin, or audiorective in this very page.
import { pack, unpack, type Own } from "./sound";

export interface Knob {
  id: string;
  label: string;
  unit: string;
  log: number;
  choices: string[];
  min: number;
  max: number;
  def: number;
}
export interface Events {
  /** Every knob as 0..1, in table order: sent at the start and whenever the DAW moves one. */
  knobs(values: number[]): void;
  /** Grains that really started: slot number and the packed report of grain.ts. */
  grains(list: [number, number][]): void;
  /** The loudest sample since the last call. */
  level(peak: number): void;
  /** The sound in the fifth snack: its name and 180 peaks. */
  own(name: string, peaks: number[]): void;
  /** A finished recording of the output. */
  take(data: Float32Array, rate: number): void;
  /** Notes sounding now. */
  notes(list: number[]): void;
}
export type Phase = "begin" | "move" | "end" | "set";
export interface Host {
  /** `phase`: a drag begins, moves, ends, so the DAW can write automation; "set" is a change without a drag, alone or with others. */
  set(i: number, value: number, phase: Phase): void;
  note(n: number, velocity: number): void;
  own(sound: Own): void;
  /** Starts or ends a recording; it also ends by itself when full. */
  record(on: boolean): void;
}
export const toValue = (k: Knob, n: number) =>
  k.choices.length ? Math.round(n * (k.choices.length - 1)) : k.log ? k.min * (k.max / k.min) ** n : k.min + (k.max - k.min) * n;
export const toNorm = (k: Knob, v: number) =>
  k.choices.length ? v / (k.choices.length - 1) : k.log ? Math.log(v / k.min) / Math.log(k.max / k.min) : (v - k.min) / (k.max - k.min);

/** The plugin window: short text messages through the web view (plugin/view_linux.c). */
export function pluginHost(e: Events): Host {
  const post = (s: string) => (window as any).webkit.messageHandlers.host.postMessage(s);
  (window as any).fromPlugin = (m: {
    p?: number[];
    g?: [number, number][];
    l?: number;
    n?: number[];
    o?: [string, ...number[]];
    r?: [number, string];
  }) => {
    if (m.o) e.own(decodeURIComponent(m.o[0]), m.o.slice(1) as number[]);
    if (m.r) e.take(unpack(m.r[1]), m.r[0]);
    if (m.p) e.knobs(m.p);
    if (m.n) e.notes(m.n);
    if (m.g) e.grains(m.g);
    if (m.l !== undefined) e.level(m.l);
  };
  post("r");
  return {
    set: (i, v, phase) => post(`${phase === "begin" ? "b" : phase === "end" ? "e" : phase === "set" ? "q" : "p"} ${i} ${v.toFixed(6)}`),
    note: (n, v) => post(`${v > 0 ? "n" : "o"} ${n} ${v.toFixed(3)}`),
    record: (on) => post(`s !${on ? 1 : 0}`),
    own: (o) => post(`s ${encodeURIComponent(o.name).replace(/'/g, "%27")} ${o.data.length} ${pack(o.data)}`),
  };
}
