import { AudioProcessor } from "./AudioProcessor";
import type { BuildHelpers } from "./AudioProcessor";
import { removeConnections } from "./connections";
import { ACTIVE_VOICES_PARAM, DEFAULT_TABLE_FADE, MAX_TABLE_LENGTH, OCTAVES_SOURCE, OCTAVES_WORKLET, dspWorkletSource, probeDspWorklet } from "./dsp";
import type { DspKernel, DspMod, DspParam, DspPort, DspSpec, ReportValue } from "./dsp";
import { cell, readonlyCell, type ReadonlyCell } from "./Cell";
import { Jack, MODULE_BRAND } from "./jack";
import { loadMeters } from "./meter";
import type { JackSpec, ModDepth, ModulePath } from "./jack";
import { Param } from "./Param";
import type { ParamScale } from "./range";
import { registerWorklet } from "./registerWorklet";
import type { SchedulableParam } from "./SchedulableParam";

/** The most voices a module instance can carry (channels of a `voices` jack). */
export const MAX_VOICES = 16;

/** A number param of a module: a `SchedulableParam` on the instance. */
export interface NumberParamSpec {
  /** Marks a number param. */
  readonly kind: "number";
  /** Starting value, and what `reset()` writes back. */
  readonly default: number;
  /** Lower bound for a control, in the param's unit. */
  readonly min: number;
  /** Upper bound for a control, in the param's unit. */
  readonly max: number;
  /** Increment for a control; absent means continuous. */
  readonly step?: number;
  /** Display name; defaults to the param's key. */
  readonly label?: string;
  /** Free-text unit, such as `"Hz"` or `"s"`. */
  readonly unit?: string;
  /** How a control travels from `min` to `max`: `"linear"` (default) or `"log"`. */
  readonly scale?: ParamScale;
  /** Seconds a `.value` write takes to settle; default 0. */
  readonly smoothing?: number;
}
/** A param that is one of a fixed list of strings: a `Param<T>` on the instance. */
export interface ChoiceParamSpec<T extends string = string> {
  /** Marks a choice param. */
  readonly kind: "choice";
  /** Starting value; one of `choices`. */
  readonly default: T;
  /** The only values the param accepts. */
  readonly choices: readonly T[];
  /** Display name; defaults to the param's key. */
  readonly label?: string;
}
/** An on/off param: a `Param<boolean>` on the instance. */
export interface ToggleParamSpec {
  /** Marks a toggle param. */
  readonly kind: "toggle";
  /** Starting value. */
  readonly default: boolean;
  /** Display name; defaults to the param's key. */
  readonly label?: string;
}
/** Any param of a module definition. */
export type ModuleParamSpec = NumberParamSpec | ChoiceParamSpec | ToggleParamSpec;

/** Factories for the params of a module definition. */
export const param = {
  /**
   * A number with a range; an instance holds it as a `SchedulableParam`. In a `worklet` module it is bound to the worklet's AudioParam of the same name (declare it in `parameterDescriptors`); a `dsp` module
   * binds every param itself; in a `build` module it is backed by a constant signal, `signals.<name>`.
   */
  number: (options: Omit<NumberParamSpec, "kind">): NumberParamSpec => ({ ...options, kind: "number" }),
  /** One of a fixed list of strings. Plain state: a worklet does not see it unless the module forwards it. */
  choice: <const T extends string>(options: Omit<ChoiceParamSpec<T>, "kind">): ChoiceParamSpec<T> => ({ ...options, kind: "choice" }),
  /** On or off. Plain state: a worklet does not see it unless the module forwards it. */
  toggle: (options: Omit<ToggleParamSpec, "kind">): ToggleParamSpec => ({ ...options, kind: "toggle" }),
};

type ParamOf<S> = S extends NumberParamSpec
  ? SchedulableParam
  : S extends ChoiceParamSpec<infer T>
    ? Param<T>
    : S extends ToggleParamSpec
      ? Param<boolean>
      : never;
type ValueOf<S> = S extends NumberParamSpec ? number : S extends ChoiceParamSpec<infer T> ? T : S extends ToggleParamSpec ? boolean : never;
/** The typed `params` registry of a module made from the param specs `P`. */
export type ParamsOf<P> = { readonly [K in keyof P]: ParamOf<P[K]> };
/** The plain values of the params `P`, keyed like the specs. */
export type ValuesOf<P> = { [K in keyof P]: ValueOf<P[K]> };

type JackKeys<J, D extends "in" | "out"> = { [K in keyof J]: J[K] extends JackSpec<D> ? K : never }[keyof J] & string;

/** What `describe()` says of one param. */
export interface ParamDescription {
  /** What kind of control the param wants. */
  kind: "number" | "choice" | "toggle";
  /** Display name. */
  label: string;
  /** Starting value. */
  default: number | string | boolean;
  /** Lower bound of a number param. */
  min?: number;
  /** Upper bound of a number param. */
  max?: number;
  /** Increment of a number param. */
  step?: number;
  /** Unit of a number param. */
  unit?: string;
  /** Control travel of a number param. */
  scale?: ParamScale;
  /** The values a choice param accepts. */
  choices?: readonly string[];
}
/** What `describe()` says of one param on an instance: the description plus its current value. */
export interface ParamValueDescription extends ParamDescription {
  /** The param's value now. */
  value: number | string | boolean;
}
/** What `describe()` says of one jack. */
export interface JackDescription {
  /** Display name. */
  label: string;
  /** One sentence on what the jack does. */
  description?: string;
  /** Which way the jack faces. */
  direction: "in" | "out";
  /** What the jack carries. */
  signal: "audio" | "control";
  /** The param a control input moves. */
  moves?: string;
  /** How far a signal of +1 moves the `moves` param (the default is resolved): a number in the param's unit, or `{ octaves }`. */
  depth?: ModDepth;
  /** The worklet port, when the definition fixed one. */
  port?: number;
  /** True when the jack carries one channel per voice of the module instance. Absent for a mono jack. */
  voices?: boolean;
  /** False for a `voices` input whose mono cable ends on voice 1 only (`copy: false`). Absent otherwise. */
  copy?: false;
  /** `"pitch"` or `"gate"` for a control jack declared with that kind; absent for audio and for a modulation signal. */
  kind?: "pitch" | "gate";
}
/** What a module type says of itself, as plain JSON: no instance and no `AudioContext` needed. */
export interface ModuleDescription {
  /** The definition's `type`. */
  type: string;
  /** Display name. */
  title: string;
  /** One sentence on what the module does. */
  description?: string;
  /** Every param by key. */
  params: Record<string, ParamDescription>;
  /** Every jack by key. */
  jacks: Record<string, JackDescription>;
  /** Which input reaches which output, and which of those routes delay. */
  paths: ModulePath[];
}
/** What `describe()` says of an instance: the type's description plus its `id` and the current value of every param. */
export interface ModuleInstanceDescription extends Omit<ModuleDescription, "params"> {
  /** The id given to the constructor, when there is one. */
  id?: string;
  /** The instance's voices count. */
  voices: number;
  /** Every param by key, with its current value. */
  params: Record<string, ParamValueDescription>;
}

/** What `build` gets to wire a native module. */
export interface ModuleBuildEnv<P, J> {
  /** The context the module is built on. */
  context: BaseAudioContext;
  /** The `id` given to the constructor, or undefined (a noise source can seed itself from it, for example). */
  id: string | undefined;
  /** The instance's voices count: the channels of every `voices` jack, 1 by default. */
  voices: number;
  /** The module's params. */
  params: ParamsOf<P>;
  /** The unity `GainNode` behind every jack: connect an input jack into your nodes and your nodes into an output jack. A `voices` jack has `voices` channels (explicit, discrete). */
  jacks: { readonly [K in keyof J]: GainNode };
  /**
   * Each number param as a signal: a node whose output is the knob value plus what the param's control inputs add, times `2 ** (octaves * signal)` for a control input with
   * an octave depth. Connect it to a native `AudioParam` whose own value is 0.
   */
  signals: { readonly [K in keyof P as P[K] extends NumberParamSpec ? K : never]: AudioNode };
  /**
   * A mono node that carries the sum of every voice of a `voices` input jack, exact for any voice count (a native down-mix only sums 2, 4 and 6 channels).
   * The module owns it and releases it on dispose.
   */
  sum(jack: GainNode): GainNode;
  /** Creates an `AudioWorkletNode` the module owns and closes on dispose. The worklet must have been registered by `load`. */
  worklet(name: string, options?: AudioWorkletNodeOptions): AudioWorkletNode;
}
/** What `build` may return. */
export interface ModuleBuilt {
  /** Processing delay in samples that delay compensation adds up. Default 0. */
  latency?: number;
  /** Called by `module.reset()`: clear delay lines, envelopes and phases. */
  reset?(): void;
  /** Called once by `module.dispose()`, before the jacks and params are released. */
  dispose?(): void;
}

/** The worklet a module is built around. */
export interface ModuleWorklet {
  /** The name the processor registers itself under. */
  name: string;
  /** The worklet module's JavaScript source, loaded by `load`. */
  source: string;
  /** Processing delay in samples that delay compensation adds up. Default 0. */
  latency?: number;
  /** Extra `AudioWorkletNode` options (`processorOptions`, `outputChannelCount`, `channelInterpretation`, ...). The port counts come from the jacks unless given here. */
  options?: AudioWorkletNodeOptions;
}

/** One route in a definition's `paths`. */
export interface ModulePathSpec<J> {
  /** The input jack's key. */
  from: JackKeys<J, "in">;
  /** The output jack's key. */
  to: JackKeys<J, "out">;
  /**
   * True when the route delays by at least one render quantum; default false. Declare it only for a route that really holds the signal, such as one through a `DelayNode`: it makes a feedback loop
   * through the module legal. The graph uses paths for the latency solve (a module with two independent routes does not make one wait for the other) and the loop check.
   */
  delays?: boolean;
}

/** The definition `defineModule` takes. */
export interface ModuleDefinition<P extends Record<string, ModuleParamSpec>, J extends Record<string, JackSpec>> {
  /** Stable id used in saved data, for example `"vcf"`. */
  type: string;
  /** Display name. */
  title: string;
  /** One sentence on what the module does. */
  description?: string;
  /** The module's params. */
  params: P;
  /** The module's jacks. */
  jacks: J;
  /** Which input reaches which output and whether the route delays. Default: every input reaches every output, delay-free. */
  paths?: readonly ModulePathSpec<J>[];
  /** One `AudioWorkletNode`. Number params bind to its AudioParams of the same name; jacks map to its inputs and outputs by `port`. Exactly one of `worklet`, `build` and `dsp`. */
  worklet?: ModuleWorklet;
  /**
   * Mono DSP written once (see `dsp`): the library generates the worklet, runs it for every voice and applies each control input to the param it moves, per voice.
   * Exactly one of `worklet`, `build` and `dsp`. Jacks are wired by order (no `port`); a choice or toggle reaches the kernel as a number.
   */
  dsp?: DspKernel<any, string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Native nodes: wire the jacks and params inside. Exactly one of `worklet`, `build` and `dsp`. */
  build?: (env: ModuleBuildEnv<P, J>) => ModuleBuilt | void;
  /** Extra asynchronous preparation (for example registering a worklet the `build` function creates); `load` runs it once per context. */
  load?: (context: BaseAudioContext) => Promise<void>;
}

/** The options of a module constructor. */
export interface ModuleOptions<P> {
  /** Names this instance in loop reports and saved data. */
  id?: string;
  /** Starting values; each is checked like a write and a bad one throws. */
  params?: Partial<ValuesOf<P>>;
  /** How many voices the instance carries: the channels of each of its `voices` jacks, a whole number from 1 to 16. Fixed for the life of the instance. Default 1. */
  voices?: number;
}

/** What `defineModule` returns: a class with a static description. */
export interface ModuleType<
  P extends Record<string, ModuleParamSpec> = Record<string, ModuleParamSpec>,
  J extends Record<string, JackSpec> = Record<string, JackSpec>,
> {
  new (context: BaseAudioContext, options?: ModuleOptions<P>): Module<P, J>;
  /** The definition's `type`. */
  readonly type: string;
  /** The definition's `title`. */
  readonly title: string;
  /** Plain JSON. Needs no instance and no AudioContext. */
  describe(): ModuleDescription;
  /**
   * Loads what the type needs (its worklet) once per context; safe to call again. After it resolves, `new` is synchronous. A worklet module throws if constructed before it; a `build` module needs
   * no `load` unless its definition gives one. `ModuleDefinition.load` adds preparation of your own.
   */
  load(context: BaseAudioContext): Promise<void>;
}
/** The instance type of a module class (a subclass keeps its own type). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ModuleOf<T extends abstract new (...args: any[]) => Module<any, any>> = InstanceType<T>;

/** What `module.tables.<name>.set` takes. */
export interface TableSetOptions {
  /** The context time in seconds at which the new content starts to fade in; the worklet places it on that exact sample frame. Default: the next render quantum. A time already past applies at the next quantum and reports `late`. */
  at?: number;
  /** How long the crossfade from the old content to the new takes, in seconds: 0 swaps on the frame, the default is 0.005. A replace that lands while a fade runs bakes the mix so far first, then fades from that. */
  fade?: number;
  /** Hand over the array's buffer instead of copying it (a `Float32Array` that spans its whole buffer; any other input is copied). The caller must not use the array afterwards. */
  transfer?: boolean;
}

/** Where a `set` landed. */
export interface TableSetResult {
  /** The context frame the replace starts on (it fades in from there). */
  frame: number;
  /** `at` had already passed when the worklet received the set, so it starts at the next render quantum instead. */
  late: boolean;
}

/** One table of a `dsp` module, as the page sees it. */
export interface ModuleTable {
  /** The table's length in samples, as the kernel declared it. */
  readonly length: number;
  /**
   * Replaces the content with `data`, crossfaded. Resolves once the worklet has taken the replace: applied, or queued for `at` (a render that starts after `await module.settled()` hears it).
   * Throws `RangeError` when `data` is not exactly `length` samples or has a value that is not finite.
   */
  set(data: ArrayLike<number>, options?: TableSetOptions): Promise<TableSetResult>;
}

/** What `defineModule` hands the base class: the normalized definition. Not for application code. */
export interface ModuleInternals {
  readonly definition: ModuleDefinition<Record<string, ModuleParamSpec>, Record<string, JackSpec>>;
  readonly description: ModuleDescription;
  readonly paths: readonly ModulePath[];
  readonly needsLoad: boolean;
  readonly loaded: WeakSet<BaseAudioContext>;
  /** The worklet the module is built around: the definition's own, or the one generated from a `dsp` kernel. */
  readonly worklet?: ModuleWorklet;
  /** Set for a `dsp` module: what the generated worklet was made from. */
  readonly dspSpec?: DspSpec;
  /** A control input has an octave depth, so a `build` module needs the octave converter loaded. */
  readonly needsOctaves: boolean;
}

const names = (record: object) => Object.keys(record).join(", ");

function fail(type: string, message: string): never {
  throw new Error(`defineModule "${type}": ${message}`);
}

/** Half the range: what a signal of +1 moves a param when the jack gives no depth. */
const defaultDepth = (spec: NumberParamSpec) => (spec.max - spec.min) / 2;

function normalize(def: ModuleDefinition<Record<string, ModuleParamSpec>, Record<string, JackSpec>>): ModuleInternals {
  const type = def.type;
  if (typeof type !== "string" || type === "") throw new Error('defineModule: needs a type, a non-empty string such as "vcf"');
  if (typeof def.title !== "string" || def.title === "") fail(type, "needs a title");
  if ([def.worklet, def.build, def.dsp].filter((x) => x !== undefined).length !== 1) fail(type, "give exactly one of worklet, build and dsp");
  if (def.dsp) {
    if (typeof def.dsp !== "object" || typeof def.dsp.sample !== "function") fail(type, "dsp needs a kernel with a sample function (see dsp())");
    for (const key of ["shared", "body"] as const) {
      const fn = def.dsp[key];
      if (fn !== undefined && typeof fn !== "function") fail(type, `dsp ${key} must be a function; got ${typeof fn}`);
    }
    for (const key of Object.keys(def.params))
      if (key.startsWith("__")) fail(type, `param "${key}" starts with "__", which dsp modules reserve for the library`);
    const rate = def.dsp.reportRate;
    if (rate !== undefined && (!Number.isFinite(rate) || rate < 1 || rate > 120))
      fail(type, `dsp reportRate must be from 1 to 120 per second; got ${rate}`);
    for (const [key, t] of Object.entries(def.dsp.tables ?? {}) as Array<[string, { length: unknown; init?: unknown }]>) {
      if (typeof t !== "object" || t === null || !Number.isInteger(t.length) || (t.length as number) < 2 || (t.length as number) > MAX_TABLE_LENGTH)
        fail(
          type,
          `dsp table "${key}" needs a length that is a whole number from 2 to ${MAX_TABLE_LENGTH}; got ${t === null || typeof t !== "object" ? String(t) : String(t.length)}`,
        );
      if (t.init !== undefined && typeof t.init !== "function") fail(type, `dsp table "${key}" init must be a function; got ${typeof t.init}`);
    }
  }
  const numberParams = Object.entries(def.params).filter(([, s]) => s.kind === "number");
  const jackEntries = Object.entries(def.jacks);
  const description: ModuleDescription = { type, title: def.title, params: {}, jacks: {}, paths: [] };
  if (def.description !== undefined) description.description = def.description;

  for (const [key, spec] of Object.entries(def.params)) {
    const entry: ParamDescription = { kind: spec.kind, label: spec.label ?? key, default: spec.default };
    if (spec.kind === "number") {
      entry.min = spec.min;
      entry.max = spec.max;
      if (spec.step !== undefined) entry.step = spec.step;
      if (spec.unit !== undefined) entry.unit = spec.unit;
      entry.scale = spec.scale ?? "linear";
    } else if (spec.kind === "choice") entry.choices = [...spec.choices];
    description.params[key] = entry;
  }

  let needsOctaves = false;
  const usedPorts = { in: new Map<number, string>(), out: new Map<number, string>() };
  const counters = { in: 0, out: 0 };
  for (const [key, spec] of jackEntries) {
    const entry: JackDescription = { label: spec.label ?? key, direction: spec.direction, signal: spec.signal };
    if (spec.description !== undefined) entry.description = spec.description;
    if (spec.voices === true) entry.voices = true;
    if (spec.copy !== undefined && !(spec.voices === true && spec.direction === "in")) fail(type, `jack "${key}" has copy but is not a voices input`);
    if (spec.copy === false) entry.copy = false;
    if (spec.kind !== undefined) {
      if (spec.signal !== "control" || (spec.kind !== "pitch" && spec.kind !== "gate"))
        fail(type, `jack "${key}" has kind ${JSON.stringify(spec.kind)}; only a control jack takes kind "pitch" or "gate"`);
      entry.kind = spec.kind;
    }
    if (spec.moves !== undefined) {
      if (spec.direction !== "in") fail(type, `jack "${key}" is an output and cannot move a param`);
      if (spec.port !== undefined) fail(type, `jack "${key}" has both port and moves; a moves jack feeds a param, not a worklet port`);
      const target = def.params[spec.moves];
      if (!target || target.kind !== "number")
        fail(
          type,
          `jack "${key}" moves "${spec.moves}", which is not a number param; number params: ${numberParams.map(([k]) => k).join(", ") || "(none)"}`,
        );
      if (spec.voices === true && !def.dsp)
        fail(
          type,
          `jack "${key}" moves "${spec.moves}" and carries voices; a voices control input that moves a param needs a dsp module (per-voice params)`,
        );
      const raw = spec.depth as unknown;
      const finite = (x: unknown) => typeof x === "number" && Number.isFinite(x);
      if (raw !== undefined && !finite(raw) && !(typeof raw === "object" && raw !== null && finite((raw as { octaves?: unknown }).octaves)))
        fail(type, `jack "${key}" depth must be a finite number in the param's unit, or { octaves: number }`);
      if (typeof raw === "object" && raw !== null) {
        if (def.worklet)
          fail(type, `jack "${key}" has an octave depth { octaves }, which a custom worklet module cannot apply; use a dsp or build module`);
        needsOctaves = true;
      }
      entry.moves = spec.moves;
      entry.depth = (raw as ModDepth | undefined) ?? defaultDepth(target);
    } else if (spec.depth !== undefined) fail(type, `jack "${key}" has a depth but moves no param`);
    if (def.dsp && spec.port !== undefined) fail(type, `a dsp module wires its jacks by order, so jack "${key}" cannot have a port`);
    if (def.dsp || (def.worklet && spec.moves === undefined)) {
      const dir = spec.direction;
      const port = spec.port ?? counters[dir];
      if (!Number.isInteger(port) || port < 0) fail(type, `jack "${key}" needs a port that is a whole number from 0; got ${port}`);
      const taken = usedPorts[dir].get(port);
      if (taken !== undefined) fail(type, `jacks "${taken}" and "${key}" both use ${dir === "in" ? "input" : "output"} port ${port}`);
      usedPorts[dir].set(port, key);
      if (spec.port !== undefined) entry.port = spec.port;
      counters[dir]++;
    } else if (spec.port !== undefined && !def.worklet && !def.dsp) entry.port = spec.port;
    description.jacks[key] = entry;
  }

  const inputs = jackEntries.filter(([, s]) => s.direction === "in").map(([k]) => k);
  const outputs = jackEntries.filter(([, s]) => s.direction === "out").map(([k]) => k);
  const paths: ModulePath[] = [];
  if (def.paths) {
    for (const p of def.paths) {
      const label = `path ${p.from} -> ${p.to}`;
      if (!inputs.includes(p.from)) fail(type, `${label}: "${p.from}" is not an input jack; inputs: ${inputs.join(", ") || "(none)"}`);
      if (!outputs.includes(p.to)) fail(type, `${label}: "${p.to}" is not an output jack; outputs: ${outputs.join(", ") || "(none)"}`);
      paths.push({ from: p.from, to: p.to, delays: p.delays === true });
    }
  } else {
    for (const from of inputs) for (const to of outputs) paths.push({ from, to, delays: false });
  }
  description.paths = paths.map((p) => ({ ...p }));

  let worklet = def.worklet;
  let dspSpec: DspSpec | undefined;
  if (def.dsp) {
    const kernel = def.dsp;
    const ports = (dir: "in" | "out"): DspPort[] =>
      jackEntries.filter(([, s]) => s.direction === dir).map(([key, s]) => ({ key, voices: s.voices === true }));
    const params: DspParam[] = Object.entries(def.params).map(([key, spec]) =>
      spec.kind === "number"
        ? { key, kind: "number", default: spec.default, min: spec.min, max: spec.max }
        : spec.kind === "choice"
          ? { key, kind: "choice", default: spec.choices.indexOf(spec.default), min: 0, max: Math.max(0, spec.choices.length - 1) }
          : { key, kind: "toggle", default: spec.default ? 1 : 0, min: 0, max: 1 },
    );
    const inputKeys = ports("in").map((p) => p.key);
    const mods: DspMod[] = [];
    for (const [key, spec] of jackEntries)
      if (spec.moves !== undefined) mods.push({ port: inputKeys.indexOf(key), param: spec.moves, depth: description.jacks[key]!.depth! });
    dspSpec = { type, kernel, inputs: ports("in"), outputs: ports("out"), params, mods };
    const name = `ar-dsp-${type}-${fingerprint(dspWorkletSource("x", dspSpec))}`;
    probeDspWorklet(name, dspSpec);
    worklet = { name, source: dspWorkletSource(name, dspSpec), latency: kernel.latency, options: kernel.options };
  }
  return {
    definition: def,
    description,
    paths,
    needsLoad: worklet !== undefined || def.load !== undefined || needsOctaves,
    loaded: new WeakSet(),
    worklet,
    dspSpec,
    needsOctaves,
  };
}

/** A mono node with the exact sum of every channel of `jack`: one splitter output per voice, all ended on one node, which Web Audio adds whatever their number. */
function foldVoices(context: BaseAudioContext, jack: GainNode, owned: AudioNode[]): GainNode {
  const out = new GainNode(context, { channelCount: 1, channelCountMode: "explicit" });
  owned.push(out);
  if (jack.channelCount === 1) jack.connect(out);
  else {
    const split = new ChannelSplitterNode(context, { numberOfOutputs: jack.channelCount });
    jack.connect(split);
    for (let v = 0; v < jack.channelCount; v++) split.connect(out, v, 0);
    owned.push(split);
  }
  return out;
}

/** A short text of 32 bits that changes when `text` does: names a generated worklet after its source. */
function fingerprint(text: string): string {
  let h = 2166136261;
  for (let k = 0; k < text.length; k++) h = Math.imul(h ^ text.charCodeAt(k), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * A processor declared as data: params, jacks and the paths between them. `defineModule` returns a subclass of this; every jack is a `GainNode`
 * the module owns, so a module's cables are plain wires the graph can solve, diff, fade and check for loops.
 */
export class Module<
  P extends Record<string, ModuleParamSpec> = Record<string, ModuleParamSpec>,
  J extends Record<string, JackSpec> = Record<string, JackSpec>,
> extends AudioProcessor<
  // The registry type is computed from `P`; the base only needs "an object of params".
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any
> {
  /** The definition's `type`. */
  readonly type: string;
  /** The definition's `title`. */
  readonly title: string;
  /** The id given to the constructor, or undefined. */
  readonly id?: string;
  /** The voices count given to the constructor (1 by default): the channels of every `voices` jack. */
  readonly voices: number;
  /** The module's params, typed from the definition. */
  declare readonly params: ParamsOf<P>;
  /** The module's jacks by key. */
  readonly jacks: { readonly [K in keyof J]: Jack };
  /** The declared routes from input jacks to output jacks; the graph's latency and loop checks follow them. */
  readonly paths: readonly ModulePath[];
  /** The module's `AudioWorkletNode`, for a worklet module (to listen to its port); undefined for a `build` module. */
  readonly worklet: AudioWorkletNode | undefined;
  /** Marks a module for the graph without importing this class. Not for application code. */
  readonly [MODULE_BRAND] = true;
  /**
   * What the module's `dsp` kernel has reported with `io.report(...)`, merged: a plain object of numbers, strings, booleans and null, `{}` until the kernel reports. Updates at most
   * `reportRate` times a second (default 30) and only when a reported value changed. Always `{}` for a module that is not a `dsp` module. Tracked. A browser runs a worklet only when its output
   * reaches the destination, so `state` moves once the module's output reaches the speakers or a node that does.
   */
  readonly state: ReadonlyCell<Readonly<Record<string, ReportValue>>>;
  private readonly _state = cell<Readonly<Record<string, ReportValue>>>(Object.freeze({}));
  /**
   * The tables the module's `dsp` kernel declared, by name: `module.tables.wave.set(data, { at, fade })` replaces one while the module plays. Naming a table the kernel did not declare throws
   * and lists the declared ones. Empty for a module without `tables`.
   */
  readonly tables: Readonly<Record<string, ModuleTable>>;
  private _tableSent = 0;
  private _tableAcked = 0;
  private readonly _tableWaiters = new Map<number, (r: TableSetResult) => void>();
  private readonly _links: Record<string, boolean> = {};
  private _sent = 0;
  private _acked = 0;
  private _answers = false;
  private _settledWaiters: Array<() => void> = [];

  private readonly _make: (name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode;
  private readonly _internals: ModuleInternals;
  private readonly _jackList: readonly Jack[];
  private readonly _extraNodes: AudioNode[];
  private readonly _signals: ConstantSourceNode[];
  private readonly _cleanups: Array<() => void>;
  private readonly _activeParam: AudioParam | undefined;
  private _active: number;
  private readonly _activeListeners = new Set<(n: number) => void>();
  private readonly _built: ModuleBuilt | undefined;
  private _moduleDisposed = false;

  /** Built by the class `defineModule` returns; not for application code. */
  protected constructor(context: BaseAudioContext, internals: ModuleInternals, options: ModuleOptions<P> | undefined) {
    const { definition: def } = internals;
    const type = def.type;
    if (internals.needsLoad && !internals.loaded.has(context))
      throw new Error(
        `Module "${type}" is not loaded for this context: await the module class's load(context) once before constructing it (a catalog's load(context) loads every type).`,
      );
    const voices = options?.voices ?? 1;
    if (!Number.isInteger(voices) || voices < 1 || voices > MAX_VOICES)
      throw new Error(`Module "${type}": voices must be a whole number from 1 to ${MAX_VOICES}; got ${voices}`);
    const gains: Record<string, GainNode> = {};
    const spreads: Record<string, GainNode> = {};
    const jackEntries = Object.entries(def.jacks);
    const extraNodes: AudioNode[] = [];
    for (const [key, spec] of jackEntries) {
      // a voices jack has exactly one channel per voice and never mixes them by a speaker layout (only 2, 4 and 6 channels have one)
      const node = new GainNode(
        context,
        spec.voices === true ? { channelCount: voices, channelCountMode: "explicit", channelInterpretation: "discrete" } : undefined,
      );
      gains[key] = node;
      if (spec.voices === true && spec.direction === "in" && spec.copy !== false && voices > 1) {
        // a mono cable ends on `spread`, whose one channel a merger puts on every voice; a voices cable ends on the jack itself
        const entry = new GainNode(context, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "discrete" });
        const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
        for (let v = 0; v < voices; v++) entry.connect(merger, 0, v);
        merger.connect(node);
        spreads[key] = entry;
        extraNodes.push(entry, merger);
      }
    }
    const signals: Record<string, AudioNode> = {};
    const statePorts = new Map<string, AudioParam>();
    const cleanups: Array<() => void> = [];
    let activeParam: AudioParam | undefined;
    const signalList: ConstantSourceNode[] = [];
    let workletNode: AudioWorkletNode | undefined;
    let make!: (name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode;
    let built: ModuleBuilt | undefined;
    let latency: number | undefined;

    super(context, (helpers: BuildHelpers) => {
      make = helpers.worklet;
      const bound = new Map<string, AudioParam>();
      if (internals.worklet) {
        const w = internals.worklet;
        const isDsp = internals.dspSpec !== undefined;
        // a dsp worklet reads every input jack, a `moves` jack included (it applies the move itself, per voice)
        const inPorts = jackEntries.filter(([, s]) => s.direction === "in" && (isDsp || s.moves === undefined));
        const outPorts = jackEntries.filter(([, s]) => s.direction === "out");
        const portOf = (list: typeof inPorts, key: string) => {
          const i = list.findIndex(([k]) => k === key);
          return def.jacks[key]!.port ?? i;
        };
        const maxPort = (list: typeof inPorts) => list.reduce((m, [k]) => Math.max(m, portOf(list, k) + 1), 0);
        const nodeOptions: AudioWorkletNodeOptions = {
          numberOfInputs: maxPort(inPorts),
          numberOfOutputs: outPorts.length === 0 ? 0 : maxPort(outPorts),
          ...(isDsp ? { channelInterpretation: "discrete" as const } : {}),
          ...w.options,
        };
        if (isDsp) nodeOptions.processorOptions = { ...(w.options?.processorOptions as object | undefined), voices };
        if (nodeOptions.outputChannelCount === undefined && nodeOptions.numberOfOutputs! > 0) {
          // a worklet's output width is fixed when it is made: a voices output has one channel per voice of this instance
          const widths: number[] = Array(nodeOptions.numberOfOutputs).fill(1);
          for (const [key, spec] of outPorts) if (spec.voices === true) widths[portOf(outPorts, key)] = voices;
          nodeOptions.outputChannelCount = widths;
        }
        const node = helpers.worklet(w.name, nodeOptions);
        workletNode = node;
        for (const [key] of inPorts) gains[key]!.connect(node, 0, portOf(inPorts, key));
        for (const [key] of outPorts) node.connect(gains[key]!, portOf(outPorts, key), 0);
        const apOf = (key: string) => (node.parameters as unknown as ReadonlyMap<string, AudioParam>).get(key);
        for (const key of Object.keys(def.params)) {
          if (!isDsp && def.params[key]!.kind !== "number") continue;
          const ap = apOf(key);
          if (!ap)
            throw new Error(
              `Module "${type}": worklet "${w.name}" has no AudioParam "${key}"; its AudioParams: ${[...(node.parameters as unknown as ReadonlyMap<string, AudioParam>).keys()].join(", ") || "(none)"}`,
            );
          if (def.params[key]!.kind === "number") bound.set(key, ap);
          else statePorts.set(key, ap);
        }
        if (isDsp) {
          activeParam = apOf(ACTIVE_VOICES_PARAM);
          if (activeParam) activeParam.value = voices;
        }
      } else {
        for (const [key, spec] of Object.entries(def.params)) {
          if (spec.kind !== "number") continue;
          const cs = new ConstantSourceNode(context, { offset: 0 });
          cs.start();
          signals[key] = cs;
          signalList.push(cs);
          bound.set(key, cs.offset);
        }
        // a control input with an octave depth multiplies the param's signal by 2^(octaves * signal): a native param can only add, so a worklet does it
        for (const key of Object.keys(signals)) {
          for (const [jackKey, spec] of jackEntries) {
            if (spec.moves !== key || typeof spec.depth !== "object") continue;
            const conv = helpers.worklet(OCTAVES_WORKLET, {
              numberOfInputs: 2,
              numberOfOutputs: 1,
              outputChannelCount: [1],
              channelCount: 1,
              channelCountMode: "explicit",
              processorOptions: { octaves: spec.depth.octaves },
            });
            signals[key]!.connect(conv, 0, 0);
            gains[jackKey]!.connect(conv, 0, 1);
            signals[key] = conv;
            extraNodes.push(conv);
          }
        }
      }

      const made: Record<string, Param<unknown>> = {};
      for (const [key, spec] of Object.entries(def.params)) {
        if (spec.kind === "number") {
          made[key] = helpers.param({
            default: spec.default,
            min: spec.min,
            max: spec.max,
            step: spec.step,
            label: spec.label ?? key,
            unit: spec.unit,
            scale: spec.scale,
            smoothing: spec.smoothing,
            bind: bound.get(key)!,
          }) as Param<unknown>;
        } else if (spec.kind === "choice") {
          made[key] = helpers.param<string>({ default: spec.default, choices: spec.choices, label: spec.label ?? key }) as Param<unknown>;
        } else {
          made[key] = helpers.param<boolean>({ default: spec.default, label: spec.label ?? key }) as Param<unknown>;
        }
      }

      // A dsp worklet reads a choice as its index and a toggle as 0 or 1, through an AudioParam of the same name.
      for (const [key, ap] of statePorts) {
        const spec = def.params[key]!;
        const toNumber = spec.kind === "choice" ? (v: unknown) => spec.choices.indexOf(v as string) : (v: unknown) => (v ? 1 : 0);
        cleanups.push(made[key]!.subscribe((v) => void (ap.value = toNumber(v)), { immediate: true }));
      }

      // A control input that moves a param feeds its scaled signal into that param's AudioParam, where it adds to the knob value.
      for (const [key, spec] of jackEntries) {
        if (spec.moves === undefined || internals.dspSpec) continue;
        const depth = internals.description.jacks[key]!.depth!;
        if (typeof depth !== "number") continue; // an octave depth went through the converter above
        let from: AudioNode = gains[key]!;
        if (depth !== 1) {
          const scale = new GainNode(context, { gain: depth });
          from.connect(scale);
          extraNodes.push(scale);
          from = scale;
        }
        from.connect(bound.get(spec.moves)!);
      }

      if (options?.params) {
        for (const [key, value] of Object.entries(options.params)) {
          const p = made[key];
          if (!p) throw new Error(`Module "${type}" has no param "${key}"; it has: ${names(made)}`);
          const verdict = (p as Param<unknown>).check(value);
          if (!verdict.ok) throw new Error(`Module "${type}": param "${key}": ${verdict.message}`);
          p.value = value;
        }
      }

      if (def.build) {
        const sum = (jack: GainNode): GainNode => foldVoices(context, jack, extraNodes);
        const env = {
          context,
          id: options?.id,
          voices,
          params: made,
          jacks: gains,
          signals,
          sum,
          worklet: helpers.worklet,
        } as unknown as ModuleBuildEnv<Record<string, ModuleParamSpec>, Record<string, JackSpec>>;
        built = def.build(env) || undefined;
        latency = built?.latency;
      } else latency = internals.worklet!.latency;
      return { params: made, latency } as never;
    });

    this.type = type;
    this.voices = voices;
    this.title = def.title;
    this.id = options?.id;
    this.paths = internals.paths;
    this.worklet = workletNode;
    this.state = readonlyCell(this._state);
    this.tables = this.makeTables(internals);
    if (workletNode) {
      // a listener, not `onmessage`: an app that sets its own `port.onmessage` on a worklet module still gets the protocol
      workletNode.port.addEventListener(
        "message",
        (
          e: MessageEvent<{
            state?: Record<string, ReportValue>;
            ready?: boolean;
            linkAck?: number;
            tableAck?: number;
            frame?: number;
            late?: boolean;
          }>,
        ) => {
          const m = e.data;
          if (!m) return;
          if (m.state) this._state.value = Object.freeze({ ...m.state });
          if (m.ready) {
            this.sendLinks(); // a processor that has just been made takes the cables patched before it existed
          }
          if (m.tableAck !== undefined) {
            this._tableAcked = Math.max(this._tableAcked, m.tableAck);
            this._tableWaiters.get(m.tableAck)?.({ frame: m.frame ?? 0, late: m.late === true });
            this._tableWaiters.delete(m.tableAck);
            this.releaseSettled();
          }
          if (m.linkAck !== undefined) {
            this._answers = true;
            this._acked = Math.max(this._acked, m.linkAck);
            this.releaseSettled();
          }
        },
      );
      workletNode.port.start();
    }
    this._internals = internals;
    this._make = make;
    this._extraNodes = extraNodes;
    this._signals = signalList;
    this._built = built;
    this._cleanups = cleanups;
    this._activeParam = activeParam;
    this._active = voices;
    const jacks: Record<string, Jack> = {};
    for (const [key, spec] of jackEntries) {
      const d = internals.description.jacks[key]!;
      jacks[key] = new Jack({
        name: key,
        label: d.label,
        description: d.description,
        direction: spec.direction,
        signal: spec.signal,
        moves: d.moves,
        depth: d.depth,
        port: d.port,
        voices: spec.voices === true,
        copy: spec.copy,
        kind: spec.kind,
        spread: spreads[key],
        node: gains[key]!,
        owner: this as unknown as Module,
        // a worklet reads which input jacks have a cable (`io.connected` in a dsp kernel)
        onLink:
          this.worklet && spec.direction === "in"
            ? (connected) => {
                this._links[key] = connected;
                this.sendLinks();
              }
            : undefined,
      });
    }
    this.jacks = Object.freeze(jacks) as { readonly [K in keyof J]: Jack };
    this._jackList = Object.values(jacks);
  }

  /** The unity gain behind the first input jack, so a module is an endpoint like any processor; undefined when it has no input. */
  override get input(): AudioNode | undefined {
    return this._jackList.find((j) => j.direction === "in")?.node;
  }

  /** The gain behind the first output jack; undefined when it has no output. */
  get output(): AudioNode | undefined {
    return this._jackList.find((j) => j.direction === "out")?.node;
  }

  /**
   * For a subclass that adds nodes after construction: creates an `AudioWorkletNode` the module owns, like `env.worklet` in `build`.
   * `dispose()` posts `{ dispose: true }` to its processor, clears its `port.onmessage`, closes the port and disconnects it. The worklet must have been registered by `load`.
   */
  protected createWorklet(name: string, options?: AudioWorkletNodeOptions): AudioWorkletNode {
    return this._make(name, options);
  }

  /** Tells the worklet which input jacks have a cable: the whole map, numbered, so an `{ ack }` answers the latest. */
  private sendLinks(): void {
    if (!this.worklet || this._moduleDisposed) return;
    this.worklet.port.postMessage({ connected: { ...this._links }, linkSeq: ++this._sent });
  }

  /** The page side of the kernel's tables: a table object per declared name, and an error that lists them for any other name. */
  private makeTables(internals: ModuleInternals): Readonly<Record<string, ModuleTable>> {
    const declared = internals.dspSpec?.kernel.tables ?? {};
    const byName: Record<string, ModuleTable> = {};
    for (const [name, spec] of Object.entries(declared)) {
      byName[name] = Object.freeze({
        length: spec.length,
        set: (data: ArrayLike<number>, options?: TableSetOptions) => this.setTable(name, spec.length, data, options),
      });
    }
    const type = this.type;
    return new Proxy(Object.freeze(byName), {
      get(target, key) {
        if (typeof key === "symbol" || key in target) return Reflect.get(target, key);
        throw new Error(`Module "${type}" has no table "${key}"; its tables: ${Object.keys(target).join(", ") || "none"}`);
      },
    });
  }

  private setTable(name: string, length: number, data: ArrayLike<number>, options: TableSetOptions | undefined): Promise<TableSetResult> {
    const type = this.type;
    if (data.length !== length) throw new RangeError(`Module "${type}": table "${name}" takes exactly ${length} samples; got ${data.length}`);
    const fade = options?.fade ?? DEFAULT_TABLE_FADE;
    if (!Number.isFinite(fade) || fade < 0)
      throw new RangeError(`Module "${type}": table "${name}" fade must be a finite number of seconds, 0 or more; got ${fade}`);
    const at = options?.at;
    if (at !== undefined && !Number.isFinite(at))
      throw new RangeError(`Module "${type}": table "${name}" at must be a finite context time in seconds; got ${at}`);
    const owned = options?.transfer === true && data instanceof Float32Array && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength;
    const copy = owned ? (data as Float32Array) : Float32Array.from(data);
    for (let i = 0; i < copy.length; i++)
      if (!Number.isFinite(copy[i]))
        throw new RangeError(`Module "${type}": table "${name}" has a value that is not finite at index ${i}; got ${copy[i]}`);
    if (!this.worklet || this._moduleDisposed) return Promise.resolve({ frame: 0, late: false });
    const rate = this.context.sampleRate;
    const seq = ++this._tableSent;
    return new Promise((resolve) => {
      this._tableWaiters.set(seq, resolve);
      this.worklet!.port.postMessage(
        { table: name, data: copy, at: at === undefined ? undefined : Math.round(at * rate), fade: Math.round(fade * rate), seq },
        owned ? [copy.buffer] : [],
      );
    });
  }

  private releaseSettled(): void {
    if (this._acked >= this._sent && this._tableAcked >= this._tableSent) for (const w of this._settledWaiters.splice(0)) w();
  }

  /**
   * Resolves when a worklet module's processor exists and has taken the latest state of its input jacks (`io.connected`). A port message reaches a processor at no fixed time, so an offline
   * render that starts before it could run its first quanta with the old state; await this before `startRendering()`. A `dsp` module speaks the protocol; a custom `worklet` is waited for once it has
   * answered a `{ connected, linkSeq }` message with `{ linkAck: linkSeq }` (post `{ ready: true }` when made, so the first message is not missed). A `tables.<name>.set` that the worklet has not yet taken is waited for too,
   * so a render that follows hears it. Resolves at once for any other module, and after 2 s whatever happens.
   */
  settled(): Promise<void> {
    const waits = this.worklet && (this._internals.dspSpec !== undefined || this._answers);
    if (!waits || (this._answers && this._acked >= this._sent && this._tableAcked >= this._tableSent)) return Promise.resolve();
    return new Promise((resolve) => {
      this._settledWaiters.push(resolve);
      setTimeout(resolve, 2000);
    });
  }

  /**
   * How many of the module's voices are live: 1 to `voices`, `voices` at first. A `dsp` module computes only the first `activeVoices` voices (the rest are silent and
   * start clean when switched on), which is the cheap way to follow a Voices knob; other module types keep the number for their own use (`MidiToCv` allocates within it).
   */
  get activeVoices(): number {
    return this._active;
  }
  set activeVoices(n: number) {
    if (!Number.isInteger(n) || n < 1 || n > this.voices)
      throw new Error(`Module "${this.type}": activeVoices must be a whole number from 1 to ${this.voices}; got ${n}`);
    this._active = n;
    if (this._activeParam) this._activeParam.value = n;
    for (const listener of [...this._activeListeners]) listener(n);
  }

  /** Calls `listener(n)` each time `activeVoices` is set; returns a function that stops it. A meter of a `voices` jack follows the count this way. */
  onActiveVoices(listener: (n: number) => void): () => void {
    this._activeListeners.add(listener);
    return () => void this._activeListeners.delete(listener);
  }

  /**
   * A mono node that carries the exact sum of every voice of one of this module's `voices` jacks (an output to tap its level, say), for any voice count.
   * The module owns the node and releases it on dispose. The jack must be one of this module's with `voices: true`.
   */
  sumVoices(jack: Jack): GainNode {
    if (jack.owner !== (this as unknown) || !jack.voices)
      throw new Error(`Module "${this.type}": sumVoices: jack "${jack.name}" does not carry voices`);
    return foldVoices(this.context, jack.node, this._extraNodes);
  }

  /** A jack by name, for data-driven code; undefined when the module has no such jack. */
  jack(name: string): Jack | undefined {
    return Object.prototype.hasOwnProperty.call(this.jacks, name) ? (this.jacks as Record<string, Jack>)[name] : undefined;
  }

  /** The type's description with this instance's `id` and the current value of every param. */
  describe(): ModuleInstanceDescription {
    const base = this._internals.description;
    const params: ModuleInstanceDescription["params"] = {};
    for (const [key, entry] of Object.entries(base.params))
      params[key] = { ...entry, value: (this.params as unknown as Record<string, Param<number | string | boolean>>)[key]!.value };
    const out: ModuleInstanceDescription = {
      ...structuredClone({ ...base, params: {} }),
      params,
      voices: this.voices,
    };
    if (this.id !== undefined) out.id = this.id;
    return out;
  }

  /** Clears audio state: delay lines, envelopes, phases. A worklet module's processor gets the message `{ reset: true }`; a `build` module runs the `reset` its function returned. Params keep their values, and so do a `dsp` module's `tables`. */
  reset(): void {
    this.worklet?.port.postMessage({ reset: true });
    this._built?.reset?.();
  }

  /**
   * Releases the jacks, params, signals and the worklet, removes the module's `connect` edges and leaves every engine it was registered with. Safe to call twice. The worklet's processor
   * gets the message `{ dispose: true }` and stops by returning `false` from `process()`; a custom `worklet` module must do the same, or its node stays alive.
   */
  override dispose(): void {
    if (this._moduleDisposed) return;
    this._moduleDisposed = true;
    for (const [, resolve] of this._tableWaiters) resolve({ frame: 0, late: false });
    this._tableWaiters.clear();
    const mine = new Set<unknown>(this._jackList);
    removeConnections(this.context, (from, to) => mine.has(from) || mine.has(to));
    this._built?.dispose?.();
    for (const stop of this._cleanups) stop();
    for (const j of this._jackList) j.node.disconnect();
    for (const n of this._extraNodes) n.disconnect();
    for (const cs of this._signals) {
      try {
        cs.stop();
      } catch {
        /* already stopped */
      }
      cs.disconnect();
    }
    super.dispose();
  }
}

/**
 * Declares a module: its params, jacks and the paths between them, around either one `AudioWorkletNode` (`worklet`) or native nodes
 * (`build`). Returns a class with a static `type`, `title`, `describe()` and `load(context)`; `new Type(context, { id, params })`
 * is synchronous once `load` has resolved.
 */
export function defineModule<const P extends Record<string, ModuleParamSpec>, const J extends Record<string, JackSpec>>(
  definition: ModuleDefinition<P, J>,
): ModuleType<P, J> {
  const internals = normalize(definition as unknown as ModuleDefinition<Record<string, ModuleParamSpec>, Record<string, JackSpec>>);
  const def = internals.definition;
  class Defined extends (Module as unknown as new (
    context: BaseAudioContext,
    internals: ModuleInternals,
    options: ModuleOptions<P> | undefined,
  ) => Module<P, J>) {
    static readonly type = def.type;
    static readonly title = def.title;
    constructor(context: BaseAudioContext, options?: ModuleOptions<P>) {
      super(context, internals, options);
    }
    static describe(): ModuleDescription {
      return structuredClone(internals.description);
    }
    static async load(context: BaseAudioContext): Promise<void> {
      if (internals.loaded.has(context)) return;
      if (internals.worklet) await registerWorklet(context, internals.worklet.name, internals.worklet.source);
      if (internals.needsOctaves && def.build) await registerWorklet(context, OCTAVES_WORKLET, OCTAVES_SOURCE);
      if (def.load) await def.load(context);
      internals.loaded.add(context);
    }
  }
  // on the class under a registered symbol, not in a map of this file: a build tool and the module it reads may each have their own copy of core
  if (internals.dspSpec) Object.defineProperty(Defined, DSP_SPEC, { value: internals.dspSpec });
  return Defined as unknown as ModuleType<P, J>;
}

const DSP_SPEC = Symbol.for("audiorective.dspSpec");

/** What a `dsp` module's worklet is generated from: its kernel, ports and params. Undefined for a `build` or `worklet` module. */
export function dspSpecOf(type: object): DspSpec | undefined {
  return (type as { [DSP_SPEC]?: DspSpec })[DSP_SPEC];
}

/** The options a module class's constructor takes after the context: `ModuleOptions` for a defined module, its own extension (`MidiToCvOptions`) for a subclass. */
export type ConstructionOptions<T> = T extends new (context: BaseAudioContext, options?: infer O) => unknown ? NonNullable<O> : never;

/** A module type with construction options of its own, made by `catalogEntry`. */
export interface CatalogEntry<T extends ModuleType = ModuleType> {
  /** The module type. */
  readonly type: T;
  /** The options every instance the catalog builds starts from. */
  readonly options: Omit<ConstructionOptions<T>, "id">;
}

/**
 * A module type that carries fixed construction options for `createCatalog`: whoever builds from the catalog (`createRack`, a DAW's patch) calls `catalog.create(type, context, ...)`,
 * which starts from these options. Use it for what the module's constructor takes and a patch cannot state, such as `MidiToCv`'s `scale`; `params` given here are defaults the
 * instance's own `params` override, and `voices`, when the builder passes one, wins.
 */
export function catalogEntry<T extends ModuleType>(type: T, options: Omit<ConstructionOptions<T>, "id">): CatalogEntry<T> {
  return { type, options };
}

/** What `createCatalog` returns: a set of module types looked up by name. */
export interface Catalog {
  /** The types, in the order given. */
  readonly types: readonly ModuleType[];
  /** The type with this `type` name, or undefined. */
  get(type: string): ModuleType | undefined;
  /**
   * Builds an instance of the type named `type`, starting from the options its catalog entry carries (`catalogEntry`): `options` override them one by one, and `options.params` are laid over
   * the entry's `params`. Throws when the catalog has no such type. Synchronous once `load(context)` has resolved.
   */
  create(type: string, context: BaseAudioContext, options?: ModuleOptions<any>): Module; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Loads every type for the context (and the worklet of `engine.meter`); after it resolves every type constructs synchronously. */
  load(context: BaseAudioContext): Promise<void>;
  /** The description of every type, as plain JSON. */
  describe(): ModuleDescription[];
}

/**
 * Groups module types so data (a saved patch, an agent's request) can name them: `catalog.get("vcf")`. An item is a module type, or a `catalogEntry(Type, options)` that gives the type
 * construction options of its own. Throws when two types share a name.
 */
export function createCatalog(items: ReadonlyArray<ModuleType | CatalogEntry>): Catalog {
  const byName = new Map<string, ModuleType>();
  const options = new Map<string, Record<string, unknown>>();
  for (const item of items) {
    const t = typeof item === "function" ? item : item.type;
    if (byName.has(t.type)) throw new Error(`createCatalog: two module types are named "${t.type}"`);
    byName.set(t.type, t);
    if (typeof item !== "function") options.set(t.type, item.options as Record<string, unknown>);
  }
  const list = Object.freeze([...byName.values()]);
  return {
    types: list,
    get: (type) => byName.get(type),
    create: (type, context, given) => {
      const Type = byName.get(type);
      if (!Type) throw new Error(`Catalog.create: there is no module type "${type}"; the types are: ${list.map((t) => t.type).join(", ")}`);
      const fixed = options.get(type);
      if (!fixed) return new Type(context, given);
      const params = { ...(fixed.params as object | undefined), ...given?.params };
      return new Type(context, { ...fixed, ...given, ...(Object.keys(params).length ? { params } : {}) } as never);
    },
    load: async (context) => {
      // meters start at once on a context that has loaded them; a context without audioWorklet simply goes without
      await Promise.all([...list.map((t) => t.load(context)), loadMeters(context).catch(() => {})]);
    },
    describe: () => list.map((t) => t.describe()),
  };
}
