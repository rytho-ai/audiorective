import { AudioProcessor } from "./AudioProcessor";
import type { BuildHelpers } from "./AudioProcessor";
import { removeConnections } from "./connections";
import { Jack, MODULE_BRAND } from "./jack";
import type { JackSpec, ModulePath } from "./jack";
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
  /** A number with a range; bound to the worklet's AudioParam of the same name, or backed by a constant signal in a `build` module. */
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
  /** How far a signal of +1 moves the `moves` param, in its unit (the default is resolved). */
  depth?: number;
  /** The worklet port, when the definition fixed one. */
  port?: number;
  /** True when the jack carries one channel per voice of the module instance. Absent for a mono jack. */
  voices?: boolean;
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
  /** Each number param as a signal: a `ConstantSourceNode` whose output is the knob value plus what the param's control inputs add. Connect it to a native `AudioParam` whose own value is 0. */
  signals: { readonly [K in keyof P as P[K] extends NumberParamSpec ? K : never]: ConstantSourceNode };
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
  /** True when the route delays by at least one render quantum; default false. */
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
  /** One `AudioWorkletNode`. Number params bind to its AudioParams of the same name; jacks map to its inputs and outputs by `port`. Exactly one of `worklet` and `build`. */
  worklet?: ModuleWorklet;
  /** Native nodes: wire the jacks and params inside. Exactly one of `worklet` and `build`. */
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
  /** Loads what the type needs (its worklet) once per context. After it resolves, `new` is synchronous. A worklet module throws if constructed before it. */
  load(context: BaseAudioContext): Promise<void>;
}
/** The instance type of a module class (a subclass keeps its own type). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ModuleOf<T extends abstract new (...args: any[]) => Module<any, any>> = InstanceType<T>;

/** What `defineModule` hands the base class: the normalized definition. Not for application code. */
export interface ModuleInternals {
  readonly definition: ModuleDefinition<Record<string, ModuleParamSpec>, Record<string, JackSpec>>;
  readonly description: ModuleDescription;
  readonly paths: readonly ModulePath[];
  readonly needsLoad: boolean;
  readonly loaded: WeakSet<BaseAudioContext>;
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
  if ((def.worklet === undefined) === (def.build === undefined)) fail(type, "give exactly one of worklet or build");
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

  const usedPorts = { in: new Map<number, string>(), out: new Map<number, string>() };
  const counters = { in: 0, out: 0 };
  for (const [key, spec] of jackEntries) {
    const entry: JackDescription = { label: spec.label ?? key, direction: spec.direction, signal: spec.signal };
    if (spec.description !== undefined) entry.description = spec.description;
    if (spec.voices === true) entry.voices = true;
    if (spec.moves !== undefined) {
      if (spec.direction !== "in") fail(type, `jack "${key}" is an output and cannot move a param`);
      if (spec.port !== undefined) fail(type, `jack "${key}" has both port and moves; a moves jack feeds a param, not a worklet port`);
      const target = def.params[spec.moves];
      if (!target || target.kind !== "number")
        fail(
          type,
          `jack "${key}" moves "${spec.moves}", which is not a number param; number params: ${numberParams.map(([k]) => k).join(", ") || "(none)"}`,
        );
      if (spec.voices === true)
        fail(
          type,
          `jack "${key}" moves "${spec.moves}" and carries voices; a voices control input that moves a param needs a dsp module (per-voice params)`,
        );
      const raw = spec.depth as unknown;
      if (raw !== undefined && (typeof raw !== "number" || !Number.isFinite(raw)))
        fail(type, `jack "${key}" depth must be a finite number in the param's unit; { octaves } is not supported`);
      entry.moves = spec.moves;
      entry.depth = (raw as number | undefined) ?? defaultDepth(target);
    } else if (spec.depth !== undefined) fail(type, `jack "${key}" has a depth but moves no param`);
    if (def.worklet && spec.moves === undefined) {
      const dir = spec.direction;
      const port = spec.port ?? counters[dir];
      if (!Number.isInteger(port) || port < 0) fail(type, `jack "${key}" needs a port that is a whole number from 0; got ${port}`);
      const taken = usedPorts[dir].get(port);
      if (taken !== undefined) fail(type, `jacks "${taken}" and "${key}" both use ${dir === "in" ? "input" : "output"} port ${port}`);
      usedPorts[dir].set(port, key);
      if (spec.port !== undefined) entry.port = spec.port;
      counters[dir]++;
    } else if (spec.port !== undefined && !def.worklet) entry.port = spec.port;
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
  return { definition: def, description, paths, needsLoad: def.worklet !== undefined || def.load !== undefined, loaded: new WeakSet() };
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

  private readonly _make: (name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode;
  private readonly _internals: ModuleInternals;
  private readonly _jackList: readonly Jack[];
  private readonly _extraNodes: AudioNode[];
  private readonly _signals: ConstantSourceNode[];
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
      if (spec.voices === true && spec.direction === "in" && voices > 1) {
        // a mono cable ends on `spread`, whose one channel a merger puts on every voice; a voices cable ends on the jack itself
        const entry = new GainNode(context, { channelCount: 1, channelCountMode: "explicit", channelInterpretation: "discrete" });
        const merger = new ChannelMergerNode(context, { numberOfInputs: voices });
        for (let v = 0; v < voices; v++) entry.connect(merger, 0, v);
        merger.connect(node);
        spreads[key] = entry;
        extraNodes.push(entry, merger);
      }
    }
    const signals: Record<string, ConstantSourceNode> = {};
    const signalList: ConstantSourceNode[] = [];
    let workletNode: AudioWorkletNode | undefined;
    let make!: (name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode;
    let built: ModuleBuilt | undefined;
    let latency: number | undefined;

    super(context, (helpers: BuildHelpers) => {
      make = helpers.worklet;
      const bound = new Map<string, AudioParam>();
      if (def.worklet) {
        const w = def.worklet;
        const inPorts = jackEntries.filter(([, s]) => s.direction === "in" && s.moves === undefined);
        const outPorts = jackEntries.filter(([, s]) => s.direction === "out");
        const portOf = (list: typeof inPorts, key: string) => {
          const i = list.findIndex(([k]) => k === key);
          return def.jacks[key]!.port ?? i;
        };
        const maxPort = (list: typeof inPorts) => list.reduce((m, [k]) => Math.max(m, portOf(list, k) + 1), 0);
        const nodeOptions: AudioWorkletNodeOptions = {
          numberOfInputs: maxPort(inPorts),
          numberOfOutputs: outPorts.length === 0 ? 0 : maxPort(outPorts),
          ...w.options,
        };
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
        for (const key of Object.keys(def.params)) {
          if (def.params[key]!.kind !== "number") continue;
          const ap = (node.parameters as unknown as ReadonlyMap<string, AudioParam>).get(key);
          if (!ap)
            throw new Error(
              `Module "${type}": worklet "${w.name}" has no AudioParam "${key}"; its AudioParams: ${[...(node.parameters as unknown as ReadonlyMap<string, AudioParam>).keys()].join(", ") || "(none)"}`,
            );
          bound.set(key, ap);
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
      }

      const made: Record<string, Param<unknown>> = {};
      for (const [key, spec] of Object.entries(def.params)) {
        if (spec.kind === "number") {
          made[key] = helpers.param({
            default: spec.default,
            min: spec.min,
            max: spec.max,
            step: spec.step,
            label: spec.label,
            unit: spec.unit,
            scale: spec.scale,
            smoothing: spec.smoothing,
            bind: bound.get(key)!,
          }) as Param<unknown>;
        } else if (spec.kind === "choice") {
          made[key] = helpers.param<string>({ default: spec.default, choices: spec.choices, label: spec.label }) as Param<unknown>;
        } else {
          made[key] = helpers.param<boolean>({ default: spec.default, label: spec.label }) as Param<unknown>;
        }
      }

      // A control input that moves a param feeds its scaled signal into that param's AudioParam, where it adds to the knob value.
      for (const [key, spec] of jackEntries) {
        if (spec.moves === undefined) continue;
        const depth = internals.description.jacks[key]!.depth!;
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
        const sum = (jack: GainNode): GainNode => {
          // one splitter output per voice, all ended on one mono node: Web Audio adds them, whatever their number
          const out = new GainNode(context, { channelCount: 1, channelCountMode: "explicit" });
          extraNodes.push(out);
          if (jack.channelCount === 1) jack.connect(out);
          else {
            const split = new ChannelSplitterNode(context, { numberOfOutputs: jack.channelCount });
            jack.connect(split);
            for (let v = 0; v < jack.channelCount; v++) split.connect(out, v, 0);
            extraNodes.push(split);
          }
          return out;
        };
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
      } else latency = def.worklet!.latency;
      return { params: made, latency } as never;
    });

    this.type = type;
    this.voices = voices;
    this.title = def.title;
    this.id = options?.id;
    this.paths = internals.paths;
    this.worklet = workletNode;
    this._internals = internals;
    this._make = make;
    this._extraNodes = extraNodes;
    this._signals = signalList;
    this._built = built;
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
        spread: spreads[key],
        node: gains[key]!,
        owner: this as unknown as Module,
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
   * `dispose()` clears its `port.onmessage`, closes the port and disconnects it. The worklet must have been registered by `load`.
   */
  protected createWorklet(name: string, options?: AudioWorkletNodeOptions): AudioWorkletNode {
    return this._make(name, options);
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

  /** Clears audio state: delay lines, envelopes, phases. A worklet module's processor gets the message `{ reset: true }`; a `build` module runs the `reset` its function returned. Params keep their values. */
  reset(): void {
    this.worklet?.port.postMessage({ reset: true });
    this._built?.reset?.();
  }

  /** Releases the jacks, params, signals and the worklet, removes the module's `connect` edges and leaves every engine it was registered with. Safe to call twice. */
  override dispose(): void {
    if (this._moduleDisposed) return;
    this._moduleDisposed = true;
    const mine = new Set<unknown>(this._jackList);
    removeConnections(this.context, (from, to) => mine.has(from) || mine.has(to));
    this._built?.dispose?.();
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
      if (def.worklet) await registerWorklet(context, def.worklet.name, def.worklet.source);
      if (def.load) await def.load(context);
      internals.loaded.add(context);
    }
  }
  return Defined as unknown as ModuleType<P, J>;
}

/** What `createCatalog` returns: a set of module types looked up by name. */
export interface Catalog {
  /** The types, in the order given. */
  readonly types: readonly ModuleType[];
  /** The type with this `type` name, or undefined. */
  get(type: string): ModuleType | undefined;
  /** Loads every type for the context; after it resolves every type constructs synchronously. */
  load(context: BaseAudioContext): Promise<void>;
  /** The description of every type, as plain JSON. */
  describe(): ModuleDescription[];
}

/** Groups module types so data (a saved patch, an agent's request) can name them: `catalog.get("vcf")`. Throws when two types share a name. */
export function createCatalog(types: readonly ModuleType[]): Catalog {
  const byName = new Map<string, ModuleType>();
  for (const t of types) {
    if (byName.has(t.type)) throw new Error(`createCatalog: two module types are named "${t.type}"`);
    byName.set(t.type, t);
  }
  const list = Object.freeze([...types]);
  return {
    types: list,
    get: (type) => byName.get(type),
    load: async (context) => {
      await Promise.all(list.map((t) => t.load(context)));
    },
    describe: () => list.map((t) => t.describe()),
  };
}
