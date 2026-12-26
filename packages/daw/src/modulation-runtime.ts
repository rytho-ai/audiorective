/** The live modulators of a track and their routes to its effect parameters. Reads: core `defineGraph` and cells, rack `createRack`. Owns the rack of modulators, the route gains and the level probes it builds. */
import {
  cell,
  defineGraph,
  effect,
  readonlyCell,
  untracked,
  type Catalog,
  type Cell,
  type GraphEdge,
  type GraphHandle,
  type Jack,
  type ReadonlyCell,
  type SchedulableParam,
} from "@audiorective/core";
import { createRack, splitRef, type Patch, type Rack, type RackEdit } from "@audiorective/rack";
import { noModulation, type ModulationRoute, type TrackModulation } from "./modulation";

/** An effect parameter a route can move: the schedulable parameter, and the range its row lists (a route's depth is a share of half of it). */
export type ModulationTarget = Readonly<{ param: SchedulableParam; min: number; max: number }>;

/** What the owner of an effect chain gives its modulation: where the modulators build from, where their edits go, and how to find the parameter a route names. */
export type ModulationBankOptions = Readonly<{
  /** The module types a modulator can be. */
  catalog: Catalog;
  /** Applies an edit of the modulators' patch to the Project (an Undo step); a string refuses it. */
  apply: (edit: RackEdit, next: Patch) => string | void;
  /** The parameter `"effectId.parameterId"` names on the chain as it is now, or `undefined` when the effect or parameter is not there (an effect that passes dry, a removed insert). Read inside a tracked scope. */
  target: (to: string) => ModulationTarget | undefined;
}>;

/** What `ModulationBank.heard` reports for one effect parameter. */
export type EffectModulationReading = Readonly<{
  /** The parameter's own value: the song's value, a macro or an automation lane. Modulation never writes it. */
  base: number;
  /** What is heard now: the base plus what the routes add, kept inside the parameter's range. */
  heard: number;
  /** The lowest value the routes can reach from the base with modulators that swing between -1 and +1, kept inside the range. */
  low: number;
  /** The highest value the routes can reach from the base, kept inside the range. */
  high: number;
}>;

const SWING = 1;
/** Seconds a route's gain takes to move to a new depth. */
const DEPTH_GLIDE = 0.004;

/**
 * The modulators of one track: a hosted rack of the modulator modules, and a graph that adds each route's signal to its effect parameter's `AudioParam`. A route is a gain (its depth times half the
 * parameter's range) between the modulator's output jack and the parameter, so the parameter's own value, its automation and its macro stay what they are and the route adds to the sum the audio thread
 * hears. A route that is added or removed fades in or out like a rack's cable. A level probe per modulated parameter reads what the routes add, for `heard`.
 */
export class ModulationBank {
  /** The live rack of the modulators: its verbs check an edit against the catalog (a delay-free loop between modulators is refused) and hand it to the Project. */
  readonly rack: Rack;
  /** What the bank could not wire (a route from a jack the modulator does not have, to a parameter that is not there), one sentence each. Tracked. */
  readonly problems: ReadonlyCell<readonly string[]>;
  private readonly patch: Cell<Patch>;
  private readonly routes: Cell<readonly ModulationRoute[]>;
  private readonly version = cell(0);
  private readonly gains = new Map<string, GainNode>();
  private readonly probes = new Map<string, AnalyserNode>();
  /** The sum of the voices of each voices jack a route starts at, such as an `Env`'s: a parameter takes one signal. The jack's module owns the node. */
  private readonly sums = new WeakMap<Jack, GainNode>();
  private readonly graph: GraphHandle;
  private readonly sink: GainNode;
  private readonly stops: Array<() => void> = [];
  private readonly buffer = new Float32Array(32);
  private readonly found = cell<readonly string[]>([]);
  private disposed = false;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly options: ModulationBankOptions,
    modulation: TrackModulation = noModulation,
  ) {
    this.patch = cell<Patch>(modulation.patch);
    this.routes = cell(modulation.routes);
    this.problems = readonlyCell(this.found);
    const offline = context instanceof OfflineAudioContext;
    // the modulators have no sound of their own: nothing feeds a destination, so the rack's `destination` is a node that goes nowhere
    this.sink = new GainNode(context, { gain: 0 });
    this.rack = createRack({
      host: { context, destination: this.sink },
      catalog: options.catalog,
      patch: this.patch,
      apply: options.apply,
      ...(offline ? { fade: 0 } : {}),
    });
    const fade = offline ? 0 : 0.008;
    this.graph = defineGraph(() => this.edges(fade) as never, { context, fade });
    // a problem is read from the same inputs as the edges; recomputing it separately keeps the graph function free of writes
    this.stops.push(
      effect(() => {
        const problems = this.collect();
        untracked(() => {
          if (problems.length !== this.found.value.length || problems.some((message, index) => message !== this.found.value[index]))
            this.found.value = problems;
        });
      }),
    );
  }

  /** Makes the bank follow `modulation`: the patch drives the rack, and the routes the graph. */
  drive(modulation: TrackModulation): void {
    if (this.disposed) return;
    if (JSON.stringify(this.patch.value) !== JSON.stringify(modulation.patch)) this.patch.value = modulation.patch;
    if (this.routes.value !== modulation.routes) this.routes.value = modulation.routes;
  }

  /** Tells the bank the chain's effects were rebuilt: the routes find their parameters again. */
  retarget(): void {
    if (!this.disposed) this.version.value++;
  }

  private resolve(route: ModulationRoute): { jack: Jack; target: ModulationTarget } | string {
    const from = splitRef(route.from);
    const module = from && this.rack.modules.value.get(from.module);
    if (!from || !module)
      return `Route ${route.from} -> ${route.to}: the track has no modulator "${from?.module ?? route.from}" running (its type is not in the module catalog, or it is not built yet).`;
    const jack = module.jack(from.name);
    if (!jack || jack.direction !== "out") return `Route ${route.from} -> ${route.to}: modulator "${module.id}" has no output jack "${from.name}".`;
    const target = this.options.target(route.to);
    if (!target)
      return `Route ${route.from} -> ${route.to}: the effect parameter is not there (the insert passes dry, or has no schedulable parameter of that name).`;
    return { jack, target };
  }

  private collect(): readonly string[] {
    void this.version.value;
    return this.routes.value.flatMap((route) => {
      const found = this.resolve(route);
      return typeof found === "string" ? [found] : [];
    });
  }

  private signalOf(jack: Jack): Jack | GainNode {
    if (!jack.voices) return jack;
    let sum = this.sums.get(jack);
    if (!sum) this.sums.set(jack, (sum = jack.owner.sumVoices(jack)));
    return sum;
  }

  private gainFor(key: string, depth: number): GainNode {
    let gain = this.gains.get(key);
    if (!gain) {
      gain = new GainNode(this.context, { gain: depth });
      this.gains.set(key, gain);
    } else if (gain.gain.value !== depth) gain.gain.setTargetAtTime(depth, this.context.currentTime, DEPTH_GLIDE);
    return gain;
  }

  private probeFor(target: string): AnalyserNode {
    let probe = this.probes.get(target);
    if (!probe) {
      probe = new AnalyserNode(this.context, { fftSize: 32, smoothingTimeConstant: 0 });
      this.probes.set(target, probe);
    }
    return probe;
  }

  private edges(fade: number): GraphEdge[] {
    void this.version.value;
    const edges: GraphEdge[] = [];
    const used = new Set<string>();
    const probed = new Set<string>();
    for (const route of this.routes.value) {
      const found = this.resolve(route);
      if (typeof found === "string") continue;
      const key = `${route.from}>${route.to}`;
      used.add(key);
      probed.add(route.to);
      const gain = this.gainFor(key, route.depth * ((found.target.max - found.target.min) / 2));
      // a route carries its signal at the time it leaves: a delay would shift the modulation against the audio it moves
      const edge = { label: key, compensate: false };
      edges.push([this.signalOf(found.jack), gain, edge], [gain, found.target.param, edge], [gain, this.probeFor(route.to), edge]);
    }
    untracked(() => {
      for (const [key, gain] of this.gains)
        if (!used.has(key)) {
          this.gains.delete(key);
          setTimeout(() => gain.disconnect(), (fade + 0.1) * 1000);
        }
      for (const [target, probe] of this.probes)
        if (!probed.has(target)) {
          this.probes.delete(target);
          setTimeout(() => probe.disconnect(), (fade + 0.1) * 1000);
        }
    });
    return edges;
  }

  /**
   * The base, heard value and reachable range of the effect parameter `"effectId.parameterId"`, or `undefined` when the parameter is not there. Not tracked: read it once per frame, as a meter does. A parameter
   * with no route reports `heard` equal to `base`.
   */
  heard(to: string): EffectModulationReading | undefined {
    const target = untracked(() => this.options.target(to));
    if (!target) return undefined;
    const base = target.param.read();
    const routes = untracked(() => this.routes.value).filter((route) => route.to === to);
    let reach = 0;
    for (const route of routes) reach += Math.abs(route.depth) * ((target.max - target.min) / 2) * SWING;
    const probe = this.probes.get(to);
    let added = 0;
    if (probe && routes.length) {
      probe.getFloatTimeDomainData(this.buffer);
      added = this.buffer[this.buffer.length - 1]!;
    }
    const clamp = (value: number) => Math.min(target.max, Math.max(target.min, value));
    return { base, heard: clamp(base + added), low: clamp(base - reach), high: clamp(base + reach) };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const stop of this.stops.splice(0)) stop();
    this.graph.dispose();
    this.rack.dispose();
    for (const gain of this.gains.values()) gain.disconnect();
    for (const probe of this.probes.values()) probe.disconnect();
    this.gains.clear();
    this.probes.clear();
    this.sink.disconnect();
  }
}
