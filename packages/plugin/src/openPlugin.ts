import { Param, batch, cell, readonlyCell, type Cell, type ReadonlyCell } from "@audiorective/core";
import type { Plugin, PluginParamInfo } from "./definePlugin";
import { browserSide } from "./browserSide";
import { tableLength } from "./wirePlugin";
import { windowSide, windowPort } from "./windowSide";

/** Samples a plugin keeps with the project. */
export interface PluginSamples {
  /** What to call them on screen. */
  readonly name: string;
  readonly samples: Float32Array;
}
/** One `data` entry of the plugin. */
export interface PluginData {
  /** What it holds now, or null while it holds nothing. In a DAW a reopened project fills it. */
  readonly value: PluginSamples | null;
  /** Calls the listener with each new content. Returns the way to stop. */
  subscribe(listener: (value: PluginSamples | null) => void, options?: { immediate?: boolean }): () => void;
  /** The most samples it can take. */
  readonly max: number;
  /** Gives it new samples; what is playing crosses over in 5 ms. Throws `RangeError` for too many, too few (a table without a length param must be filled) or a value that is not finite. */
  set(samples: ArrayLike<number>, options?: { name?: string }): void;
}
/** A recording of the plugin's own output. */
export interface PluginRecording {
  /** Ends it; it also ends by itself after `maxSeconds`. */
  stop(): void;
  /** The take, in mono. */
  readonly done: Promise<{ samples: Float32Array; sampleRate: number }>;
}
/** What the page keeps with the project beside knobs and data. */
export interface PluginSaved<T> {
  /** What it last kept, or the definition's `saved`. In a DAW a reopened project changes it. */
  readonly value: T;
  subscribe(listener: (value: T) => void, options?: { immediate?: boolean }): () => void;
  /** Keeps a new value, as JSON of at most 1 MiB. In a browser it lasts as long as the page. */
  set(value: T): void;
}
/** Knobs held by a hand, until `release()`. */
export interface PluginHold {
  release(): void;
}

/** A plugin that is open: the same in a browser, where the page makes the sound, and in a DAW, where the plugin does. */
export interface PluginHandle<Params, Reports, Data extends string, Saved = undefined> {
  /** `"browser"`: this page plays it. `"daw"`: the page is the window of the plugin. */
  readonly where: "browser" | "daw";
  /** The knobs, as ordinary `Param`s: bind them to widgets or React as any other. The DAW's automation moves them too. */
  readonly params: Params;
  /** Sets several knobs together, as a preset does. */
  set(values: Partial<{ [K in keyof Params]: Params[K] extends Param<infer T> ? T : never }>): void;
  /** Call when a drag on these knobs begins, and `release()` when it ends: the DAW then writes it as one gesture and does not pull the knob away meanwhile. */
  hold(...knobs: (keyof Params & string)[]): PluginHold;
  /** Plays a note from the page. In a browser the first one starts the audio, so call it from a click or a key. */
  noteOn(note: number, velocity?: number): void;
  noteOff(note: number): void;
  /** The notes sounding, the DAW's included. */
  readonly notes: ReadonlyCell<readonly number[]>;
  /** The loudest sample of the last thirtieth of a second. */
  readonly level: ReadonlyCell<number>;
  /** What each module's kernel has `report`ed, merged. */
  readonly reports: { readonly [K in keyof Reports]: ReadonlyCell<Readonly<Record<string, unknown>>> };
  readonly data: { readonly [K in Data]: PluginData };
  readonly saved: PluginSaved<Saved>;
  /** Records what the plugin puts out. */
  record(options?: { maxSeconds?: number }): PluginRecording;
  /** Starts the audio in a browser, from a click or a key; does nothing in a DAW. */
  start(): Promise<void>;
  dispose(): void;
}

/** What the side that makes the sound tells the page. */
export interface Heard {
  params(positions: readonly number[]): void;
  notes(list: readonly number[]): void;
  level(peak: number): void;
  report(module: string, values: Readonly<Record<string, unknown>>): void;
  data(id: string, value: PluginSamples): void;
  saved(json: string | undefined): void;
  take(samples: Float32Array, sampleRate: number): void;
}
/** What the page asks of it. */
export interface Side {
  param(index: number, phase: "begin" | "move" | "end" | "set"): void;
  noteOn(note: number, velocity: number): void;
  noteOff(note: number): void;
  data(id: string, value: PluginSamples): void;
  saved(json: string): void;
  /** Seconds to record at most, or 0 to stop. */
  record(seconds: number): void;
  start(): Promise<void>;
  dispose(): void;
}
/** Where a page without a DAW plays. */
export interface OpenPluginOptions {
  /** A context of your own. Default: a new one, made when the first note plays. */
  context?: AudioContext;
  /** Where the sound goes. Default: the context's destination. */
  destination?: AudioNode;
}

/** 0 to 1 along the knob, the way a DAW counts. */
export function toPosition(p: PluginParamInfo, value: unknown): number {
  const { spec } = p;
  if (spec.choices) return spec.choices.length < 2 ? 0 : spec.choices.indexOf(value as string) / (spec.choices.length - 1);
  if (typeof value === "boolean") return value ? 1 : 0;
  const { min = 0, max = 1 } = spec;
  const v = Math.min(max, Math.max(min, value as number));
  return max <= min ? 0 : spec.scale === "log" ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
}
export function fromPosition(p: PluginParamInfo, t: number): number | string | boolean {
  const { spec } = p;
  if (spec.choices) return spec.choices[Math.round(t * (spec.choices.length - 1))]!;
  if (typeof spec.default === "boolean") return t >= 0.5;
  const { min = 0, max = 1, step } = spec;
  const v = spec.scale === "log" ? min * (max / min) ** t : min + (max - min) * t;
  return step ? Math.min(max, min + Math.round((v - min) / step) * step) : v;
}

/**
 * Opens a plugin for its page. In a browser it plays the plugin's own modules; in a DAW it talks to the running plugin. The page does not need to know which.
 */
export function openPlugin<Params, Reports, Data extends string, Saved = undefined>(
  plugin: Plugin<Params, Reports, Data, Saved>,
  options: OpenPluginOptions = {},
): PluginHandle<Params, Reports, Data, Saved> {
  const held = new Map<string, number>();
  let incoming = false; // a value that came from the DAW is not sent back
  let ready = false;
  let side!: Side;
  const params = Object.fromEntries(
    plugin.params.map((p, i) => [
      p.id,
      new Param<number | string | boolean>({
        default: p.start,
        label: p.label,
        min: p.spec.min,
        max: p.spec.max,
        step: p.spec.step,
        unit: p.spec.unit,
        scale: p.spec.scale,
        ...(p.spec.choices ? { choices: p.spec.choices } : {}),
        bind: { set: () => void (ready && !incoming && side.param(i, held.has(p.id) ? "move" : "set")) },
      }),
    ]),
  );
  const notes = cell<readonly number[]>([]);
  const level = cell(0);
  const reports: Record<string, Cell<Readonly<Record<string, unknown>>>> = Object.fromEntries(Object.keys(plugin.modules).map((k) => [k, cell({})]));
  const stores = Object.fromEntries(
    Object.entries(plugin.data).map(([k, { start }]) => [k, cell<PluginSamples | null>(start ? { name: k, samples: start } : null)]),
  );
  const saved = cell(plugin.saved as Saved);
  let take: { resolve(v: { samples: Float32Array; sampleRate: number }): void; reject(e: Error): void } | undefined;
  const value = (i: number) => params[plugin.params[i]!.id]!.value;
  const heard: Heard = {
    params(positions) {
      incoming = true;
      batch(() =>
        plugin.params.forEach((p, i) => {
          const t = positions[i];
          if (t !== undefined && !held.has(p.id) && Math.abs(t - toPosition(p, value(i))) > 1e-6) params[p.id]!.value = fromPosition(p, t);
        }),
      );
      incoming = false;
    },
    notes: (list) => void (notes.value = list),
    level: (peak) => void (level.value = peak),
    report: (module, values) => void (reports[module]!.value = { ...reports[module]!.value, ...values }),
    data: (id, v) => void (stores[id]!.value = v),
    saved(json) {
      try {
        saved.value = (json === undefined ? plugin.saved : JSON.parse(json)) as Saved;
      } catch {
        /* a damaged project: the page stays as it is */
      }
    },
    take(samples, sampleRate) {
      take?.resolve({ samples, sampleRate });
      take = undefined;
    },
  };
  const port = windowPort();
  side = port ? windowSide(plugin, port, heard, value) : browserSide(plugin, options, heard, value);
  ready = true;
  const indexOf = (id: string) => plugin.params.findIndex((p) => p.id === id);
  return {
    where: port ? "daw" : "browser",
    params: params as Params,
    set: (values) => batch(() => Object.entries(values).forEach(([k, v]) => void (params[k]!.value = v as number))),
    hold(...knobs) {
      for (const k of knobs) {
        if (indexOf(k) < 0)
          throw new RangeError(`openPlugin: hold("${k}"): there is no such knob; there is ${plugin.params.map((p) => p.id).join(", ")}`);
        held.set(k, (held.get(k) ?? 0) + 1);
        if (held.get(k) === 1) side.param(indexOf(k), "begin");
      }
      let gone = false;
      return {
        release() {
          if (gone) return;
          gone = true;
          for (const k of knobs) {
            const n = held.get(k)! - 1;
            if (n) held.set(k, n);
            else {
              held.delete(k);
              side.param(indexOf(k), "end");
            }
          }
        },
      };
    },
    noteOn: (note, velocity = 0.8) => side.noteOn(note, velocity),
    noteOff: (note) => side.noteOff(note),
    notes: readonlyCell(notes),
    level: readonlyCell(level),
    reports: Object.fromEntries(Object.entries(reports).map(([k, c]) => [k, readonlyCell(c)])) as never,
    data: Object.fromEntries(
      Object.entries(plugin.data).map(([id, d]): [string, PluginData] => {
        const store = stores[id]!;
        const max = tableLength(plugin, id);
        return [
          id,
          {
            get value() {
              return store.value;
            },
            subscribe: store.subscribe,
            max,
            set(samples, o) {
              const n = samples.length;
              if (n > max) throw new RangeError(`openPlugin: data.${id} takes at most ${max} samples; got ${n}`);
              if (n < (d.length ? 2 : max))
                throw new RangeError(`openPlugin: data.${id} needs ${d.length ? "at least 2" : `exactly ${max}`} samples; got ${n}`);
              const copy = Float32Array.from(samples);
              const wrong = copy.findIndex((x) => !Number.isFinite(x));
              if (wrong >= 0) throw new RangeError(`openPlugin: data.${id} has a value that is not finite at ${wrong}: ${copy[wrong]}`);
              const v = { name: o?.name ?? id, samples: copy };
              side.data(id, v);
              store.value = v;
            },
          },
        ];
      }),
    ) as never,
    saved: {
      get value() {
        return saved.value;
      },
      subscribe: saved.subscribe,
      set(value) {
        const json = JSON.stringify(value);
        if (json === undefined) throw new TypeError("openPlugin: saved.set takes a value JSON can hold");
        if (new TextEncoder().encode(json).length > 1 << 20) throw new RangeError("openPlugin: saved.set takes at most 1 MiB of JSON");
        side.saved(json);
        saved.value = value;
      },
    },
    record({ maxSeconds = 30 } = {}) {
      if (take) throw new Error("openPlugin: a recording is already running; stop it first");
      if (!(maxSeconds > 0 && maxSeconds <= 120)) throw new RangeError(`openPlugin: maxSeconds must be above 0 and at most 120; got ${maxSeconds}`);
      const done = new Promise<{ samples: Float32Array; sampleRate: number }>((resolve, reject) => (take = { resolve, reject }));
      side.record(maxSeconds);
      return { done, stop: () => side.record(0) };
    },
    start: () => side.start(),
    dispose() {
      take?.reject(new DOMException("The plugin was closed.", "AbortError"));
      take = undefined;
      side.dispose();
      for (const p of Object.values(params)) p.dispose();
    },
  };
}
