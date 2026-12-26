import {
  AudioEngine,
  cell,
  computed,
  defineModule,
  effect,
  jack,
  readonlyCell,
  untracked,
  type AudioProcessor,
  type Catalog,
  type Cell,
  type GraphEdge,
  type GraphHandle,
  type GraphSink,
  type GraphSource,
  type Keyed,
  type Module,
  type ReadonlyCell,
} from "@audiorective/core";
import { checkCable, checkPatch, descriptionsOf, paramProblem } from "./check";
import { rackEdits, type AppTarget, type RackEdit } from "./edits";
import { splitRef, type AppData, type Cable, type ParamRef, type ParamValue, type Patch, type PatchProblem, type RackVerdict } from "./patch";

/** Options every rack takes. */
export interface RackBaseOptions {
  /**
   * The module types a patch can name. `catalog.load(context)` must have resolved before `createRack`, so every module is built synchronously. The rack builds each module with
   * `catalog.create`, so a type given as `catalogEntry(Type, options)` starts from its options (`MidiToCv`'s `scale`); the rack's own `id`, `params` and `voices` go over them.
   */
  catalog: Catalog;
  /** The channels of every `voices` jack: the `voices` each module is built with (default 1). Which of them are live (`activeVoices`) is the caller's. */
  voices?: number;
  /** Seconds a cable fades in when it is patched and out when it is pulled, and a removed module waits for before it is disposed (default 0.008; 0 patches at once). */
  fade?: number;
  /** The processor whose latency should include the rack's internal paths, when the rack sits inside another processor. */
  owner?: AudioProcessor;
  /** Names a module added without an id (default: the type and the first free number, such as `vco1`). */
  newId?: (type: string, patch: Patch) => string;
  /** The module types whose first output feeds the destination (the speakers, or the host's track): a type name or a list. Default: none, and the caller wires outputs itself. */
  output?: string | readonly string[];
  /** The module types whose first input is fed by the host's `input` (a rack under a host that has an `input` to give): a type name or a list. Default: none. */
  input?: string | readonly string[];
  /** The module types whose first input is fed by the host's `sidechain` (a rack under a host that has a key signal to give, such as a DAW insert keyed by another track): a type name or a list. Default: none. */
  sidechain?: string | readonly string[];
}

/** A rack that owns its patch: edits write the patch cell, and a knob moved on a module is written back into it. */
export interface StandaloneRackOptions extends RackBaseOptions {
  /** The engine that owns the modules; the rack builds on its context and the engine disposes what is left of the rack with itself. */
  engine: AudioEngine;
  /** The patch: the complete saved state. The rack keeps the audio equal to it and writes every edit and every moved knob into it. */
  patch: Cell<Patch>;
  /** Where the `output` modules feed (default: the engine's `context.destination`). */
  destination?: AudioNode;
  host?: undefined;
  apply?: undefined;
}

/** A rack under a host (a DAW track, an app's own store) that owns the patch: there is no write-back, and edits are handed to the host. */
export interface HostedRackOptions extends RackBaseOptions {
  /**
   * Where the rack runs: any context (an `OfflineAudioContext` renders it), the node its `output` modules feed, and optionally the node whose signal feeds the first input of each `input`
   * module (the audio of a DAW track an insert patch processes), and likewise the node whose signal feeds the first input of each `sidechain` module (the key of an insert).
   */
  host: { context: BaseAudioContext; destination: AudioNode; input?: AudioNode; sidechain?: AudioNode };
  /** The host's patch, read only: the rack follows it. The host updates it. */
  patch: ReadonlyCell<Patch> | Cell<Patch>;
  /**
   * Called for every edit a verb of the rack makes (`add`, `connect`, `setParam`...) with a description of it and the patch it would produce. The host applies it to its own patch (through
   * its own commands and undo) and may return a string to refuse, which the verb answers as `refused`. A knob moved on a module is not an edit: the host's patch decides.
   */
  apply: (edit: RackEdit, next: Patch) => string | void;
  engine?: undefined;
  destination?: undefined;
}

/** What `createRack` takes. */
export type RackOptions = StandaloneRackOptions | HostedRackOptions;

/** What `Rack.add` answers. */
export type AddResult = { ok: true; id: string } | Exclude<RackVerdict, { ok: true }>;

type AnyModuleClass = abstract new (...args: any[]) => Module<any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A running rack: a graph of live modules kept equal to a patch. */
export interface Rack {
  /** The catalog the rack builds from. */
  readonly catalog: Catalog;
  /** The patch the rack follows. A standalone rack's edits write it; a hosted rack's host does. */
  readonly patch: ReadonlyCell<Patch> | Cell<Patch>;
  /** True under a host: the host owns the patch and edits go through its `apply`. */
  readonly hosted: boolean;
  /** The module types whose output feeds the destination (the `output` option), as a list. */
  readonly output: readonly string[];
  /** The module types whose input the host's signal feeds (the `input` option), as a list. */
  readonly input: readonly string[];
  /** The module types whose input the host's key signal feeds (the `sidechain` option), as a list. */
  readonly sidechain: readonly string[];
  /** The live modules by patch id. Tracked: it changes when a module is added or removed. */
  readonly modules: ReadonlyCell<ReadonlyMap<string, Module>>;
  /** What in the patch could not be built or wired (an unknown type, a value out of range, a cable that cannot exist), with the reason. Tracked. */
  readonly problems: ReadonlyCell<readonly PatchProblem[]>;
  /** The live module with this id, or undefined. */
  module(id: string): Module | undefined;
  /** The live module with this id when it is an instance of `Type`, typed as the subclass; undefined when there is none or it is another type. */
  module<T extends AnyModuleClass>(id: string, type: T): InstanceType<T> | undefined;
  /** Adds a module and answers its id. Standalone, the module exists when this returns; hosted, once the host has applied the edit. */
  add(type: string, options?: { id?: string; params?: Record<string, ParamValue>; x?: number; y?: number; app?: AppData }): AddResult;
  /** Removes a module and its cables in one edit; the cables fade out before the module is disposed. */
  remove(id: string): RackVerdict;
  /** Dry run of a cable: changes nothing. `without` leaves one cable out of the question (the cable being moved). */
  check(cable: Cable, options?: { without?: Cable }): RackVerdict;
  /** Adds a cable after the checks of `check`. */
  connect(cable: Cable): RackVerdict;
  /** Removes the cable with this `from` and `to`. */
  disconnect(cable: Pick<Cable, "from" | "to">): RackVerdict;
  /** Puts a module at `x`, `y` on an editor's canvas (the patch's `layout`); the sound does not change. */
  move(id: string, x: number, y: number): RackVerdict;
  /** Replaces the app data (`Patch.app`) of a module, a cable (by its `from` and `to`) or the patch (`{ patch: true }`); `undefined` removes it. The sound does not change. */
  setApp(target: AppTarget, app: AppData | undefined): RackVerdict;
  /** Sets a param by `"moduleId.paramName"`; refuses a value outside the param's range (nothing is clamped). */
  setParam(ref: ParamRef, value: ParamValue): RackVerdict;
  /** Builds every module again from the patch, so none keeps its audio state (phases, delay lines, envelopes). Modules otherwise live as long as their id and type are in the patch. */
  rebuild(): void;
  /** Disposes the modules, the cables and what the rack made. A hosted rack leaves the host's context and destination alone. */
  dispose(): void;
}

/** The depth of a cable that carries voices: a gain of as many channels behind jacks, so that the graph knows what goes through it. */
const VoicesDepth = defineModule({
  type: "cable-depth",
  title: "Cable depth",
  params: {},
  jacks: { in: jack.controlIn({ voices: true }), out: jack.controlOut({ voices: true }) },
  paths: [{ from: "in", to: "out" }],
  // the rack puts its gain between them
  build: () => {},
});

const cableKey = (c: Cable) => `${c.from}>${c.to}`;
const sameParam = (a: unknown, b: unknown) => Object.is(a, b);

/**
 * Keeps a graph of live modules equal to a patch: a module for each entry of `patch.modules` (kept while its id and type stay), a cable for each entry of `patch.cables` that can exist (faded in
 * and out, with its `depth` as a gain), and each param at the value the patch states. The patch is the complete saved state: standalone, every edit and every knob moved on a module is
 * written into it; under a host (`host` and `apply` instead of `engine`) the host owns it, and the rack only follows. `problems` lists what could not be wired.
 *
 * The patch keeps what was written: a loaded file's `params: {}` stays empty and `1234.5678` stays `1234.5678` (the 32-bit twin an `AudioParam` reads back is never written), and only
 * `rack.add` fills a new module's defaults. Under a host, `rack.dispose()` leaves the host's context and destination alone.
 */
export function createRack(options: RackOptions): Rack {
  const hosted = options.host !== undefined;
  if (hosted === (options.engine !== undefined))
    throw new TypeError(
      "createRack: give `engine` (a rack that owns its patch) or `host` with `apply` (a rack under a host), not both and not neither.",
    );
  if (hosted && typeof options.apply !== "function")
    throw new TypeError("createRack: a rack under a host needs `apply`, the function that applies each edit to the host's patch.");
  const engine = options.engine ?? new AudioEngine(options.host!.context as AudioContext);
  const context: BaseAudioContext = engine.context;
  const destination = options.host?.destination ?? options.destination ?? context.destination;
  const catalog = options.catalog;
  const voices = options.voices ?? 1;
  const fade = options.fade ?? 0.008;
  const outputs = new Set(typeof options.output === "string" ? [options.output] : (options.output ?? []));
  const inputs = new Set(typeof options.input === "string" ? [options.input] : (options.input ?? []));
  const hostInput = options.host?.input;
  const sidechains = new Set(typeof options.sidechain === "string" ? [options.sidechain] : (options.sidechain ?? []));
  const hostSidechain = options.host?.sidechain;
  const descriptions = descriptionsOf(catalog);
  const edits = rackEdits(catalog, { newId: options.newId });
  const patch = options.patch;
  const writable = options.patch as Cell<Patch>; // written only when standalone, where `StandaloneRackOptions` makes it a Cell
  const generation = cell(0);
  const stops: Array<() => void> = [];
  let disposed = false;

  // the modules: one per patch entry whose type the catalog has, kept while id and type stay (a change of params only writes the params)
  const shape = computed(() =>
    patch.value.modules
      .filter((m) => descriptions.get(m.type))
      .map((m) => `${m.id}\u0000${m.type}`)
      .join("\u0001"),
  );
  const live: Keyed<Module> = engine.keyed(
    () => {
      shape();
      const gen = generation.value;
      return untracked(() =>
        patch.value.modules.filter((m) => descriptions.get(m.type)).map((m) => ({ key: `${gen}:${m.id}:${m.type}`, id: m.id, type: m.type })),
      );
    },
    {
      key: (item) => item.key,
      create: (item) => {
        const given = patch.value.modules.find((m) => m.id === item.id)?.params ?? {};
        const desc = descriptions.get(item.type)!;
        // a saved value the type refuses is left out (it is a problem, not a crash): the module starts at its default
        const params = Object.fromEntries(Object.entries(given).filter(([k, v]) => desc.params[k] && !paramProblem(item.id, k, desc.params[k], v)));
        return catalog.create(item.type, context, { id: item.id, params, voices });
      },
    },
  );
  const byId = (): Map<string, Module> => new Map(live.values().map((m) => [m.id!, m]));
  const modules = readonlyCell<ReadonlyMap<string, Module>>(byId);

  // params: the patch states a value, the module follows it
  const paramOf = (m: Module, name: string) =>
    (m.params as unknown as Record<string, { value: unknown; check(v: unknown): { ok: boolean } } | undefined>)[name];
  stops.push(
    effect(() => {
      const state = patch.value;
      const mods = byId();
      untracked(() => {
        for (const m of state.modules) {
          const mod = mods.get(m.id);
          if (!mod || mod.type !== m.type) continue;
          for (const [name, value] of Object.entries(m.params ?? {})) {
            const p = paramOf(mod, name);
            if (p && !sameParam(p.value, value) && p.check(value).ok) p.value = value;
          }
        }
      });
    }),
  );

  // write-back (standalone only): a knob moved on a module is written into the patch
  if (!hosted) {
    const watching = new Map<Module, () => void>();
    stops.push(
      effect(() => {
        const mods = live.values();
        untracked(() => {
          for (const m of mods) {
            if (watching.has(m)) continue;
            const unsubs = Object.entries(m.params as unknown as Record<string, { subscribe(fn: (v: ParamValue) => void): () => void }>).map(
              ([name, p]) =>
                p.subscribe((value) => {
                  const state = patch.value;
                  const entry = state.modules.find((x) => x.id === m.id);
                  if (!entry || entry.type !== m.type || sameParam(entry.params?.[name], value)) return;
                  writable.value = {
                    ...state,
                    modules: state.modules.map((x) => (x === entry ? { ...x, params: { ...x.params, [name]: value } } : x)),
                  };
                }),
            );
            watching.set(m, () => unsubs.forEach((u) => u()));
          }
          for (const [m, stop] of watching)
            if (!mods.includes(m)) {
              stop();
              watching.delete(m);
            }
        });
      }),
    );
    stops.push(() => watching.forEach((stop) => stop()));
  }

  // cables: the patch's cable list is the edge list; a cable with a depth runs through a gain
  const gains = new Map<string, { gain: GainNode; in: GraphSink; out: GraphSource; dispose: () => void }>();
  const refreshGain = (key: string, voiced: boolean, depth: number) => {
    let g = gains.get(key);
    if (!g) {
      if (voiced) {
        const gain = new GainNode(context, { gain: depth, channelCount: voices, channelCountMode: "explicit", channelInterpretation: "discrete" });
        const cable = new VoicesDepth(context, { id: key, voices });
        cable.jacks.in.node.connect(gain).connect(cable.jacks.out.node);
        g = { gain, in: cable.jacks.in, out: cable.jacks.out, dispose: () => (gain.disconnect(), cable.dispose()) };
      } else {
        const gain = new GainNode(context, { gain: depth });
        g = { gain, in: gain, out: gain, dispose: () => gain.disconnect() };
      }
      gains.set(key, g);
    } else if (g.gain.gain.value !== depth) g.gain.gain.setTargetAtTime(depth, context.currentTime, 0.004);
    return g;
  };
  // the graph follows the cable list alone: a host that changes a param and keeps the same `cables` array does not make it solve again
  const cableList = computed(() => patch.value.cables);
  const graph: GraphHandle = engine.defineGraph(
    () => {
      const mods = byId();
      const edges: GraphEdge[] = [];
      const used = new Set<string>();
      for (const c of cableList()) {
        const a = splitRef(c.from);
        const b = splitRef(c.to);
        const from = a && mods.get(a.module)?.jack(a.name);
        const to = b && mods.get(b.module)?.jack(b.name);
        if (!from || !to) continue;
        const key = cableKey(c);
        // a cable carries its signal at the time it leaves: no compensating delay, since a delay would shift control against the audio it moves
        const edge = { label: key, compensate: false };
        // a cable that cannot be is refused as it is, not as the two halves around its gain
        const possible = from.direction === "out" && to.direction === "in" && (!from.voices || to.voices);
        if (c.depth === undefined || c.depth === 1 || !possible) edges.push([from, to, edge]);
        else {
          used.add(key);
          const g = refreshGain(key, from.voices, c.depth);
          edges.push([from, g.in, edge] as GraphEdge, [g.out, to, edge] as GraphEdge);
        }
      }
      for (const [key, g] of gains)
        if (!used.has(key)) {
          gains.delete(key);
          setTimeout(g.dispose, (fade + 0.1) * 1000);
        }
      for (const m of mods.values()) if (outputs.has(m.type) && m.output) edges.push([m, destination]);
      if (hostInput) for (const m of mods.values()) if (inputs.has(m.type) && m.input) edges.push([hostInput, m]);
      if (hostSidechain) for (const m of mods.values()) if (sidechains.has(m.type) && m.input) edges.push([hostSidechain, m]);
      return edges;
    },
    { fade, owner: options.owner },
  );

  const problems = readonlyCell<readonly PatchProblem[]>(() => {
    const state = patch.value;
    const found = checkPatch(state, catalog);
    const flagged = new Set(found.filter((p) => p.cable).map((p) => cableKey(p.cable!)));
    for (const r of graph.refused.value) {
      const label = r.edge[2]?.label;
      const cable = label ? state.cables.find((c) => cableKey(c) === label) : undefined;
      if (cable && !flagged.has(label!)) {
        flagged.add(label!);
        found.push({ cable, reason: r.reason, message: r.message });
      }
    }
    return found;
  });

  // edits: pure functions over the patch; standalone they write the cell, hosted they ask the host
  const commit = (edit: RackEdit, next: Patch): RackVerdict => {
    if (!hosted) {
      writable.value = next;
      return { ok: true };
    }
    const why = (options as HostedRackOptions).apply(edit, next);
    return typeof why === "string" ? { ok: false, reason: "refused", message: why } : { ok: true };
  };
  const current = () => untracked(() => patch.value);
  const finish = (r: ReturnType<typeof edits.connect>) => (r.ok ? commit(r.edit, r.patch) : r);

  const rack: Rack = {
    catalog,
    patch,
    hosted,
    output: [...outputs],
    input: [...inputs],
    sidechain: [...sidechains],
    modules,
    problems,
    module: ((id: string, type?: AnyModuleClass) => {
      const m = modules.value.get(id);
      return m && (type === undefined || m instanceof type) ? m : undefined;
    }) as Rack["module"],
    add(type, addOptions) {
      const r = edits.add(current(), type, addOptions);
      if (!r.ok) return r;
      const done = commit(r.edit, r.patch);
      return done.ok ? { ok: true, id: r.id } : done;
    },
    remove: (id) => finish(edits.remove(current(), id)),
    check: (cable, o) => checkCable(current(), catalog, cable, o?.without),
    connect: (cable) => finish(edits.connect(current(), cable)),
    disconnect: (cable) => finish(edits.disconnect(current(), cable)),
    setParam: (ref, value) => finish(edits.setParam(current(), ref, value)),
    move: (id, x, y) => finish(edits.move(current(), id, x, y)),
    setApp: (target, app) => finish(edits.setApp(current(), target, app)),
    rebuild() {
      generation.value++;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const stop of stops.splice(0)) stop();
      graph.dispose();
      live.dispose();
      for (const g of gains.values()) g.dispose();
      gains.clear();
      if (hosted) engine.dispose();
    },
  };
  return rack;
}
