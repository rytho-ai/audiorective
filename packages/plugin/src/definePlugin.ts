import type { ModuleType, ModuleParamSpec, ParamDescription, ParamsOf, ValuesOf } from "@audiorective/core";
import { dspSpecOf } from "@audiorective/core/internal";
import { MidiToCv } from "@audiorective/midi/web";
import { loopIn } from "./loops";

declare const jackBrand: unique symbol;
/** One end of a cable: a jack of a module of the plugin. Take it from the argument of `cables`. */
export interface JackRef {
  /** The module's name in the plugin. */
  readonly module: string;
  /** The jack's name. */
  readonly jack: string;
  readonly [jackBrand]?: true;
}
const PAIR = Symbol("audiorective.plugin.stereo");
/** A whole module as one end of a stereo cable: its `left` and `right` (or `inLeft`, `inRight`, `outLeft`, `outRight`) together. */
export interface StereoRef {
  /** The module's name in the plugin. */
  readonly [PAIR]: string;
}
/** What a cable joins: a jack to a jack, or a module to a module in stereo. */
export type PluginCable = readonly [JackRef, JackRef] | readonly [StereoRef, StereoRef];
type AnyModuleType = ModuleType<any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Jacks<T> = T extends { new (...args: never[]): { readonly jacks: infer J } } ? { readonly [K in keyof J]: JackRef } & StereoRef : never;
type ParamSpecs<T> = T extends ModuleType<infer P, any> ? P : never; // eslint-disable-line @typescript-eslint/no-explicit-any
/** What the player sends. One signal per voice: `pitch`, `gate`, `velocity`, `trig`. One for all voices: `bend`, `mod`. */
export interface KeyJacks {
  /** 1 per octave, 0 at C4, with the glide in it. The pitch wheel is not: cable `bend` to the same jack. */
  readonly pitch: JackRef;
  /** 1 while the key is down, else 0. */
  readonly gate: JackRef;
  /** How hard it was struck, 0 to 1. */
  readonly velocity: JackRef;
  /** 1 for 5 ms at every new note. */
  readonly trig: JackRef;
  /** The pitch wheel in octaves. Cable it to every jack `pitch` goes to; the two add up. */
  readonly bend: JackRef;
  /** The mod wheel, 0 to 1. */
  readonly mod: JackRef;
}
/** What `keys` can be set to, in `settings` and as knobs in `params` (`"keys.glide"`). */
export type KeyParamSpecs = {
  /** Seconds from one note to the next while the key before is still down or kept by the pedal. Default 0. Heard best with one voice. */
  glide: ModuleParamSpecOf<number>;
  /** Semitones the pitch wheel reaches, 0 to 12. Default 2. */
  bend: ModuleParamSpecOf<number>;
  /** How many of the plugin's voices play. Default all; 1 plays one note at a time and goes back to a key still held. */
  voices: ModuleParamSpecOf<number>;
};
type ModuleParamSpecOf<T extends number> = Extract<ModuleParamSpec, { default: T }>;
type WithKeys<M> = M & { readonly keys: ModuleType<KeyParamSpecs, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
/** The two ends of the plugin's stereo output. */
export interface OutJacks extends StereoRef {
  readonly left: JackRef;
  readonly right: JackRef;
}
/** `"module.param"` for every param of the modules. */
export type ParamPath<M> = { [K in keyof M & string]: `${K}.${keyof ParamSpecs<M[K]> & string}` }[keyof M & string] | `keys.${keyof KeyParamSpecs}`;
type AtPath<M, S> = S extends `${infer K}.${infer P}`
  ? K extends keyof M
    ? P extends keyof ParamSpecs<M[K]>
      ? ParamSpecs<M[K]>[P]
      : never
    : never
  : never;

/** A knob the DAW shows, when its name differs from the module's. */
export interface PluginParamOptions<Path extends string = string> {
  /** The param it turns, `"module.param"`. */
  param: Path;
  /** What the DAW shows. Default: the module param's label. */
  label?: string;
}
/** A block of samples that is saved with the DAW's project: a sound the musician gave, a wave they drew. */
export interface PluginDataSpec {
  /** The kernel table it fills, `"module.table"`. */
  table: string;
  /** The number param told how many samples are in use, `"module.param"`. Without it the data must fill the table exactly. */
  length?: string;
  /** What it holds until the musician gives something else; at most 65536 samples. */
  start?: ArrayLike<number>;
}
/** A value that JSON can hold. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
/** The plugin's window: a web page. */
export interface PluginWindowSpec {
  /** The HTML file, relative to the definition's file. */
  page: string;
  /** Size in pixels at 100 %. */
  width: number;
  /** Size in pixels at 100 %. */
  height: number;
}

/** What `definePlugin` takes. */
export interface PluginDefinition<
  M extends Record<string, AnyModuleType>,
  P extends Record<string, ParamPath<M> | PluginParamOptions<ParamPath<M>>>,
> {
  /** An instrument takes notes. An effect receives stereo audio from the track. */
  kind: "instrument" | "effect";
  /** A name of your own in reverse-domain form, `"com.example.mochi"`. DAW projects point at it: never change it after a release. */
  id: string;
  /** What the DAW lists. */
  name: string;
  /** Who made it. */
  vendor?: string;
  /** One line about it. */
  description?: string;
  /** `"1.2.3"`. Default `"0.0.1"`. */
  version?: string;
  /** Notes that can sound at once, 1 to 16. */
  voices: number;
  /** The module types, by the name each has in the plugin. */
  modules: M;
  /** Starting values that differ from a module's own. */
  settings?: { [K in keyof M]?: Partial<ValuesOf<ParamSpecs<M[K]>>> } & { keys?: Partial<Record<keyof KeyParamSpecs, number>> };
  /** Effects receive stereo audio at input.left and input.right. input.tempo and input.beat carry host BPM and quarter notes modulo four.
   * The wiring. Each cable goes from an output jack to an input jack; cables into one jack add up, and one signal can go to a jack that takes one per voice; or in stereo from a whole module to the next, `[drive, echo]`; `keys` is where notes arrive and `out` is what is heard. */
  cables: (
    jacks: { readonly [K in keyof M]: Jacks<M[K]> } & {
      readonly keys: KeyJacks;
      readonly input: OutJacks & { tempo: JackRef; beat: JackRef };
      readonly out: OutJacks;
    },
  ) => readonly PluginCable[];
  /** The knobs the DAW sees, by the name projects remember. Add new ones at the end; never rename or reorder after a release. */
  params: P;
  /** Samples saved with the project. */
  data?: Record<string, PluginDataSpec>;
  /** What the window keeps with the project beside knobs and data, such as a drawing before it is smoothed: any JSON value, given here as it is at the start. The sound does not see it. */
  saved?: Json;
  /** The window. Without it the DAW shows its own sliders. */
  window?: PluginWindowSpec;
  /** The two four-letter codes of an Audio Unit, each with a capital letter. Needed only for an AU; never change them after a release. */
  au?: { manufacturer: string; subtype: string };
}

/** One knob, resolved. */
export interface PluginParamInfo {
  /** The name projects remember. */
  readonly id: string;
  readonly module: string;
  readonly param: string;
  /** What the DAW shows. */
  readonly label: string;
  /** The module param's own description. */
  readonly spec: ParamDescription;
  /** Where it starts. */
  readonly start: number | string | boolean;
}
/** A checked plugin: what `openPlugin` plays and the build tool turns into a file. */
export interface Plugin<Params = unknown, Reports = unknown, Data extends string = string, Saved = unknown> {
  readonly kind: "instrument" | "effect";
  readonly id: string;
  readonly name: string;
  readonly vendor: string;
  readonly description: string;
  readonly version: string;
  readonly voices: number;
  readonly modules: Readonly<Record<string, AnyModuleType>>;
  readonly settings: Readonly<Record<string, Readonly<Record<string, number | string | boolean>>>>;
  readonly cables: readonly (readonly [JackRef, JackRef])[];
  readonly params: readonly PluginParamInfo[];
  readonly data: Readonly<
    Record<string, { readonly module: string; readonly table: string; readonly length?: string; readonly start?: Float32Array }>
  >;
  /** What the window keeps with the project, before it has kept anything. */
  readonly saved?: Json;
  readonly window?: PluginWindowSpec;
  readonly au?: { readonly manufacturer: string; readonly subtype: string };
  /** Types only. */
  readonly "~types"?: { params: Params; reports: Reports; data: Data; saved: Saved };
}

/** The live `Param` of each knob. */
export type PluginParams<M, P> = {
  readonly [K in keyof P]: ParamsOf<{
    at: Extract<AtPath<WithKeys<M>, P[K] extends PluginParamOptions<infer Path> ? Path : P[K]>, ModuleParamSpec>;
  }>["at"];
};

/** The jacks of `keys`, `out`. */
export const KEY_JACKS = ["pitch", "gate", "velocity", "trig", "bend", "mod"] as const;
/** Those that carry one signal for all voices. */
export const KEY_MONO: readonly string[] = ["bend", "mod"];
const KEY_PARAMS = ["glide", "bend", "voices"] as const;
export const OUT_JACKS = ["left", "right"] as const;

/** Thrown by `definePlugin`: every problem found, one per line. */
export class PluginDefinitionError extends Error {
  constructor(
    name: string,
    /** One sentence per problem: where, what, and what to do. */
    readonly problems: readonly string[],
  ) {
    super(`definePlugin "${name}":\n${problems.map((p) => `  ${p}`).join("\n")}`);
    this.name = "PluginDefinitionError";
  }
}

/**
 * Describes an instrument once: its modules, how they are wired, the knobs a DAW sees and its window. `openPlugin` plays it in a page, and
 * `@audiorective/plugin/build` makes a VST3, an AU and a WebCLAP of it. Checks everything at once and throws `PluginDefinitionError` with all it found.
 */
export function definePlugin<
  const M extends Record<string, AnyModuleType>,
  const P extends Record<string, ParamPath<M> | PluginParamOptions<ParamPath<M>>>,
  const D extends Record<string, PluginDataSpec> = {}, // eslint-disable-line @typescript-eslint/no-empty-object-type
  S extends Json | undefined = undefined,
>(
  definition: PluginDefinition<M, P> & { data?: D; saved?: S },
): Plugin<PluginParams<M, P>, { [K in keyof M]: Record<string, unknown> }, keyof D & string, S> {
  const d = definition;
  const problems: string[] = [];
  const bad = (text: string) => void problems.push(text);
  const modules = d.modules as Record<string, AnyModuleType>;
  const about = Object.fromEntries(Object.entries(modules).map(([k, T]) => [k, T.describe()]));
  const described = MidiToCv.describe().params;
  const keyParams = Object.fromEntries(KEY_PARAMS.map((k) => [k, described[k]!]));
  if (Number.isInteger(d.voices)) keyParams.voices = { ...keyParams.voices!, default: d.voices, max: d.voices };
  /** What can be set and turned: the params of every module, and of the keys. */
  const turnable: Record<string, { params: Readonly<Record<string, ParamDescription>> }> = { ...about, keys: { params: keyParams } };

  if (!/^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,}$/i.test(d.id ?? ""))
    bad(`id: "${d.id}" is not in reverse-domain form; write something like "com.example.mochi"`);
  if (!d.name) bad("name: it needs one; the DAW lists it");
  if (!Number.isInteger(d.voices) || d.voices < 1 || d.voices > 16) bad(`voices: ${d.voices} is not a whole number from 1 to 16`);
  if (d.version !== undefined && !/^\d+\.\d+\.\d+$/.test(d.version)) bad(`version: "${d.version}" is not like "1.2.3"`);
  for (const k of Object.keys(modules)) {
    if (k === "input" && d.kind === "effect") bad("modules: input is the track signal");
    if (k === "keys" || k === "out")
      bad(`modules: "${k}" is taken; it is ${k === "keys" ? "where notes arrive" : "the plugin's output"}. Use another name`);
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(k)) bad(`modules: "${k}" must be letters and digits, starting with a letter`);
  }
  for (const code of d.au ? (["manufacturer", "subtype"] as const) : [])
    if (!/^(?=.*[A-Z])[A-Za-z0-9]{4}$/.test(d.au![code]))
      bad(`au.${code}: "${d.au![code]}" must be four letters or digits with at least one capital`);

  const settings: Record<string, Record<string, number | string | boolean>> = {};
  for (const [k, values] of Object.entries((d.settings ?? {}) as Record<string, Record<string, number | string | boolean>>)) {
    if (!turnable[k]) {
      bad(`settings.${k}: there is no such module; there is ${Object.keys(modules).join(", ")}`);
      continue;
    }
    settings[k] = {};
    for (const [p, v] of Object.entries(values)) {
      const spec = turnable[k].params[p];
      if (!spec) bad(`settings.${k}.${p}: ${k} has no such param; it has ${Object.keys(turnable[k].params).join(", ") || "none"}`);
      else if (typeof v === "number" && ((spec.min !== undefined && v < spec.min) || (spec.max !== undefined && v > spec.max)))
        bad(`settings.${k}.${p}: ${v} is outside ${spec.min} to ${spec.max}`);
      else if (spec.choices && !spec.choices.includes(v as string)) bad(`settings.${k}.${p}: "${v}" is not one of ${spec.choices.join(", ")}`);
      else settings[k][p] = v;
    }
  }

  // cables: `cables` gets refs, not jacks, so the definition needs no AudioContext
  const refs = (module: string, jacks: readonly string[]) =>
    new Proxy({} as Record<string, JackRef>, {
      get(_, jack) {
        if (jack === PAIR) return module;
        if (typeof jack !== "string") return undefined;
        if (!jacks.includes(jack)) bad(`cables: ${module} has no jack "${jack}"; it has ${jacks.join(", ") || "none"}`);
        return { module, jack };
      },
    });
  const known: Record<string, Record<string, JackRef>> = Object.fromEntries([
    ["keys", refs("keys", KEY_JACKS)],
    ...(d.kind === "effect" ? [["input", refs("input", ["left", "right", "tempo", "beat"])]] : []),
    ["out", refs("out", OUT_JACKS)],
    ...Object.entries(about).map(([k, a]) => [k, refs(k, Object.keys(a.jacks))]),
  ]);
  const all = new Proxy(known, {
    get(modules, k) {
      if (typeof k !== "string" || k in modules) return modules[k as string];
      bad(`cables: there is no module "${k}"; there is ${Object.keys(modules).join(", ")}`);
      return new Proxy({}, { get: (_, jack) => (jack === PAIR ? k : { module: k, jack }) });
    },
  }) as Parameters<typeof d.cables>[0];
  const before = problems.length;
  // a stereo cable is two cables from here on
  const sides = (module: string, direction: "in" | "out"): readonly [string, string] | undefined => {
    if (module === "input" && d.kind === "effect") return direction === "out" ? OUT_JACKS : undefined;
    if (module === "out") return direction === "in" ? OUT_JACKS : undefined;
    const names: readonly (readonly [string, string])[] = [["left", "right"], direction === "in" ? ["inLeft", "inRight"] : ["outLeft", "outRight"]];
    return names.find((pair) => pair.every((j) => about[module]?.jacks[j]?.direction === direction));
  };
  const cables = d.cables(all).flatMap(([a, b]): (readonly [JackRef, JackRef])[] => {
    const [from, to] = [(a as StereoRef)[PAIR], (b as StereoRef)[PAIR]] as (string | undefined)[];
    if (from === undefined && to === undefined) {
      const [x, y] = [a as JackRef, b as JackRef];
      return [
        [
          { module: x.module, jack: x.jack },
          { module: y.module, jack: y.jack },
        ],
      ];
    }
    if (from === undefined || to === undefined) {
      bad(
        `cables: ${from ?? `${(a as JackRef).module}.${(a as JackRef).jack}`} -> ${to ?? `${(b as JackRef).module}.${(b as JackRef).jack}`}: one end is a whole module and the other one jack; name a jack on both ends, or on neither for stereo`,
      );
      return [];
    }
    if (!(from in known) || !(to in known)) return []; // said already
    const [out, into] = [sides(from, "out"), sides(to, "in")];
    if (!out) bad(`cables: ${from} -> ${to}: ${from} has no stereo output (left and right, or outLeft and outRight); name its jacks one by one`);
    if (!into) bad(`cables: ${from} -> ${to}: ${to} has no stereo input (left and right, or inLeft and inRight); name its jacks one by one`);
    return out && into
      ? [0, 1].map(
          (i) =>
            [
              { module: from, jack: out[i]! },
              { module: to, jack: into[i]! },
            ] as const,
        )
      : [];
  });
  if (problems.length === before) {
    const name = (r: JackRef) => `${r.module}.${r.jack}`;
    const voiced = (r: JackRef) =>
      r.module === "keys"
        ? !KEY_MONO.includes(r.jack)
        : r.module === "out" || (d.kind === "effect" && r.module === "input")
          ? false
          : about[r.module]!.jacks[r.jack]!.voices === true;
    const into = new Set<string>();
    const seen = new Set<string>();
    for (const [a, b] of cables) {
      const line = `cables: ${name(a)} -> ${name(b)}`;
      if (d.kind === "effect" && (a.module === "keys" || b.module === "input")) bad(line + ": effects receive track input instead of notes");
      if (
        a.module === "out" ||
        (!(d.kind === "effect" && a.module === "input") && a.module !== "keys" && about[a.module]!.jacks[a.jack]!.direction !== "out")
      )
        bad(`${line}: a cable starts at an output, and ${name(a)} is an input`);
      if (
        b.module === "keys" ||
        (b.module !== "out" && !(d.kind === "effect" && b.module === "input") && about[b.module]!.jacks[b.jack]!.direction !== "in")
      )
        bad(`${line}: a cable ends at an input, and ${name(b)} is an output`);
      if (voiced(a) && !voiced(b))
        bad(`${line}: ${name(a)} carries ${d.voices} voices and ${name(b)} takes one signal; mix them with a VoiceMix first`);
      if (seen.has(line)) bad(`${line}: this cable is there twice`);
      seen.add(line);
      into.add(name(b));
    }
    for (const j of OUT_JACKS) if (!into.has(`out.${j}`)) bad(`cables: nothing goes to out.${j}, so that side is silent`);
    const loop = loopIn(cables.map(([a, b]) => [a.module, b.module]));
    if (loop) bad(`cables: ${loop.join(" -> ")} is a loop; a plugin cannot have one yet`);
  }

  const at = (path: string, what: string) => {
    const [module, param, ...rest] = path.split(".") as [string, string];
    const spec = rest.length ? undefined : turnable[module]?.params[param];
    if (!spec)
      bad(
        `${what}: there is no param "${path}"${turnable[module] ? `; ${module} has ${Object.keys(turnable[module].params).join(", ") || "none"}` : ""}`,
      );
    return { module, param, spec };
  };
  const params: PluginParamInfo[] = [];
  const turned = new Map<string, string>();
  for (const [id, given] of Object.entries(d.params) as [string, string | PluginParamOptions][]) {
    const o = typeof given === "string" ? { param: given } : given;
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id)) bad(`params.${id}: the name must be letters, digits, - and _, starting with a letter`);
    const { module, param, spec } = at(o.param, `params.${id}`);
    if (turned.has(o.param)) bad(`params.${id}: "${o.param}" is already turned by "${turned.get(o.param)}"`);
    turned.set(o.param, id);
    if (spec && !spec.choices && typeof spec.default === "number" && !(Number.isFinite(spec.min ?? 0) && Number.isFinite(spec.max ?? 1)))
      bad(`params.${id}: a knob goes from one number to another, and ${o.param} goes from ${spec.min} to ${spec.max}; give the param finite bounds`);
    if (spec)
      params.push({
        id,
        module,
        param,
        label: o.label ?? spec.label ?? id,
        spec,
        start: settings[module]?.[param] ?? (spec.default as number | string | boolean),
      });
  }

  const data: Record<string, { module: string; table: string; length?: string; start?: Float32Array }> = {};
  if (Object.keys(d.data ?? {}).length > 16) bad("data: at most 16 entries");
  for (const [id, spec] of Object.entries((d.data ?? {}) as Record<string, PluginDataSpec>)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(id)) bad(`data.${id}: the name must be letters and digits, starting with a letter`);
    const [module, table] = spec.table.split(".") as [string, string];
    if (!about[module]) {
      bad(`data.${id}: there is no module "${module}"; there is ${Object.keys(about).join(", ")}`);
      continue;
    }
    if (spec.length) {
      const l = at(spec.length, `data.${id}.length`);
      if (l.spec && l.module !== module) bad(`data.${id}.length: "${spec.length}" is not a param of ${module}, whose table this is`);
      if (turned.has(spec.length)) bad(`data.${id}.length: "${spec.length}" is set by the data, so it cannot be a knob too`);
    }
    const start = spec.start && Float32Array.from(spec.start);
    if (start) {
      const size = dspSpecOf(modules[module]!)?.kernel.tables?.[table]?.length;
      if (start.length > 65536) bad(`data.${id}.start: at most 65536 samples; this has ${start.length}`);
      else if (size !== undefined && (spec.length ? start.length < 2 || start.length > size : start.length !== size))
        bad(`data.${id}.start: ${spec.table} takes ${spec.length ? `2 to ${size}` : `exactly ${size}`} samples; this has ${start.length}`);
      if (!start.every(Number.isFinite)) bad(`data.${id}.start: every sample must be finite`);
    }
    data[id] = { module, table, ...(spec.length ? { length: spec.length.split(".")[1]! } : {}), ...(start ? { start } : {}) };
  }
  if (d.window && !(d.window.width > 0 && d.window.height > 0)) bad("window: width and height must be above 0");
  if (problems.length) throw new PluginDefinitionError(d.name, problems);
  return Object.freeze({
    kind: d.kind,
    id: d.id,
    name: d.name,
    vendor: d.vendor ?? "",
    description: d.description ?? "",
    version: d.version ?? "0.0.1",
    voices: d.voices,
    modules,
    settings,
    cables,
    params,
    data,
    ...(d.saved !== undefined ? { saved: d.saved } : {}),
    ...(d.window ? { window: d.window } : {}),
    ...(d.au ? { au: d.au } : {}),
  });
}
