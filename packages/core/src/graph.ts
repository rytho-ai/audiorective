import { effect } from "alien-signals";
import { cell, readonlyCell, untracked, type ReadonlyCell } from "./Cell";
import { AudioProcessor } from "./AudioProcessor";
import { SchedulableParam } from "./SchedulableParam";
import { Jack, MODULE_BRAND, jackForNode, linkJack } from "./jack";
import type { Module } from "./module";

// AudioWorkletNode has unknowable latency, so it can never appear as a graph endpoint —
// only an AudioProcessor that declares its own latency can wrap one. NotWorklet only
// rejects a concrete AudioWorkletNode (or subtype); a naked `AudioNode` passes through
// unchanged, so the exclusion only bites once `defineGraph` infers each edge's concrete
// endpoint types (see `ValidateEdges` below).
export type NotWorklet<T> = T extends { port: MessagePort; parameters: AudioParamMap } ? never : T;

/** What an edge can start at: a native node, a processor (its `output`) or an output `Jack` of a module. A bare `AudioWorkletNode` is excluded by the types and refused at run time. */
export type GraphSource = AudioNode | AudioProcessor | Jack; // AudioWorkletNode excluded via NotWorklet<T>
/** What an edge can end at: a native node or `AudioParam`, a processor (its `input`), a `SchedulableParam` (its backing `AudioParam`) or an input `Jack` of a module. An `AudioParam` end carries no latency and takes no part in compensation or loop detection. */
export type GraphSink = AudioNode | AudioProcessor | AudioParam | SchedulableParam | Jack;

export interface EdgeOptions {
  /** Zero-based source output port; defaults to 0. */
  output?: number;
  /** Zero-based destination input port; defaults to 0. */
  input?: number;
  /** Optional diagnostic text for this connection, used in error messages; does not affect routing. */
  label?: string;
  /**
   * Seconds this edge takes to fade in when it is added and to fade out when it is removed, so connecting and disconnecting does not click.
   * Defaults to the graph's `fade` (0: connect and disconnect at once). A fading edge runs through a gate `GainNode`, also when it is not
   * compensated or ends at an `AudioParam`; a removed edge's gate and wire are released once the fade has run.
   */
  fade?: number;
  /**
   * `false` keeps latency compensation off for this edge: it adds no compensating delay and takes no part in the join-point arrival math
   * (it still counts for loops and `reaches`). Use it for control cables, where a delay would shift the control signal against the
   * audio it moves. Default: follow the graph's `compensate`.
   */
  compensate?: boolean;
}

/** One edge: `[from, to]`, or `[from, to, options]` for ports, a label, a fade or a per-edge `compensate: false`. */
export type GraphEdge = readonly [GraphSource, GraphSink] | readonly [GraphSource, GraphSink, EdgeOptions];
/** What the function given to `defineGraph` returns: edges, where a falsy entry (`false`, `null`, `undefined`) is skipped, so a branch can be written inline as `condition && [from, to]`. */
export type EdgeList = ReadonlyArray<GraphEdge | false | null | undefined>;

// A sink-position AudioProcessor must narrow `input` to a concrete AudioNode — the base
// class types it `AudioNode | undefined`, which fails the structural check below — so an
// output-only processor (or a bare AudioProcessor-typed reference) is rejected here rather
// than only at the `resolveTo` runtime throw.
type ValidateSink<T> = T extends AudioProcessor ? (T extends { input: AudioNode } ? T : never) : NotWorklet<T>;

// Rewrites each edge's inferred endpoint types through the checks above, so passing a
// concrete AudioWorkletNode, or a processor with no usable input, as either endpoint
// resolves that position to `never` and fails to typecheck.
type ValidateEdge<E> = E extends readonly [infer From, infer To, ...infer Rest] ? readonly [NotWorklet<From>, ValidateSink<To>, ...Rest] : E;
export type ValidateEdges<E extends EdgeList> = { [K in keyof E]: E[K] extends GraphEdge ? ValidateEdge<E[K]> : E[K] };

export interface GraphOptions {
  /** Audio context shared by every node in this graph. */
  context: BaseAudioContext;
  /**
   * Enable automatic join-point latency compensation; defaults to true. At a join with two or more incoming edges, the branches that arrive early get a helper-owned `DelayNode` so every branch lands in step with the latest one; `false` keeps the diffing but adds no compensating delay.
   * On a running context a compensation change warms the new delay path before a 30 ms crossfade, so temporary phase blending is expected during the handover; initial wiring is exact. Solved arrival and snapshot values describe the target while the handover settles.
   */
  compensate?: boolean;
  /** Default `fade` in seconds for every edge that gives none; defaults to 0. */
  fade?: number;
  /** Optional processor whose latency includes this graph's internal paths; `AudioProcessor.dispose()` disposes every graph it owns. */
  owner?: AudioProcessor;
  /**
   * Called with the handle after each solve completes. `AudioEngine` uses this to keep
   * `AudioEngine.latency` current; any caller can use it the same way to react to a fresh
   * solve — e.g. re-read `snapshot()`.
   */
  onSolve?: (handle: GraphHandle) => void;
}

/** What `GraphHandle.check` says about an edge that is not in the graph yet. */
export type EdgeVerdict =
  | {
      /** True: the edge can be added. */
      ok: true;
    }
  | {
      /** False: the edge cannot be added. */
      ok: false;
      /** The edge closes a loop in which no hop is known to delay. */
      reason: "delay-free-loop";
      /** What is wrong and how to fix it, in words an agent or a user can act on. */
      message: string;
      /** The modules the loop runs through, in order; a module appears by its `id` where it has one. Empty when the loop has only native nodes. */
      loop: readonly Module[];
    }
  | {
      /** False: the edge cannot be added. */
      ok: false;
      /** The edge starts at an input jack or ends at an output jack. */
      reason: "direction";
      /** What is wrong, in words an agent or a user can act on. */
      message: string;
    }
  | {
      /** False: the edge cannot be added. */
      ok: false;
      /** A `voices` output feeds an input that is not a `voices` jack (a mono jack, a plain node or an `AudioParam`): fold the voices down first. */
      reason: "voices";
      /** What is wrong and how to fix it, in words an agent or a user can act on. */
      message: string;
    }
  | {
      /** False: the edge cannot be added. */
      ok: false;
      /** An identical edge is already in the graph. */
      reason: "duplicate";
      /** What is wrong, in words an agent or a user can act on. */
      message: string;
    };

/** An edge `defineGraph` left out of the graph, with why. */
export interface RefusedEdge {
  /** The edge as the edge list gave it. */
  edge: GraphEdge;
  /** Why it was left out: it closes a delay-free loop, it starts at an input jack or ends at an output jack, or it feeds a `voices` output into an input that is not a `voices` jack. */
  reason: "delay-free-loop" | "direction" | "voices";
  /** What is wrong and how to fix it, in words an agent or a user can act on. */
  message: string;
  /** For a loop: the modules it runs through, in order. */
  loop?: readonly Module[];
}

/** Options of `GraphHandle.check`. */
export interface GraphCheckOptions {
  /** Edges to treat as removed for this question, such as the cable being moved. */
  without?: readonly GraphEdge[];
}

export interface GraphHandle {
  /** Disconnects owned graph routes and compensation nodes; safe to call twice. */
  dispose(): void;
  /**
   * Dry run: what would happen if `edge` were added to the graph as it is now. Changes nothing and makes no sound. A loop is delay-free only
   * when every hop of it is known to pass signal at once: wires between native nodes other than a `DelayNode`, and module paths not declared
   * with `delays: true`. A loop through a `DelayNode`, a delaying module path or a plain `AudioProcessor` (whose inside is unknown) is allowed.
   * `without` lists edges to treat as removed for this question, such as the cable being moved.
   */
  check(edge: GraphEdge, options?: GraphCheckOptions): EdgeVerdict;
  /**
   * The edges the graph left out of its last solve (an edge that would close a delay-free loop, or that ends or starts at the wrong jack), with the reason. Tracked.
   * The graph also prints one `console.warn` with the reason when a solve refuses an edge that the solve before it did not refuse.
   */
  readonly refused: ReadonlyCell<readonly RefusedEdge[]>;
  /** Target arrival in samples at `node`'s output in the last solve; live compensation may still be crossfading. */
  arrivalOf(node: GraphSource): number;
  /** A point-in-time logical solve of the last solve (nodes, edges and target compensation), excluding private handover routes. Filter edges by `kind` to draw only what you need. */
  snapshot(): GraphSnapshot;
  /**
   * The id `snapshot()` uses for `endpoint`, stable across solves as long as the
   * underlying object doesn't change, so a consumer can follow a node from one snapshot to the next. For an `AudioProcessor` this is the id of its
   * OUTPUT node — the node it appears as when it's a `from` in `snapshot()`'s edges; the
   * input side, when it differs, is reachable from there via a `"virtual"` edge.
   */
  idOf(endpoint: GraphSource | AudioParam): number;
  /**
   * Whether `from`'s output forward-connects to `to` in the last solve (following real
   * non-back-edge wires and virtual processor-internal wires). `false` when either side
   * didn't participate in the last solve; `AudioEngine.getPathLatency` uses it to reject a processor in a disconnected component of the same graph.
   */
  reaches(from: GraphSource, to: GraphSource): boolean;
}

// Module-internal: `arrivalOf` throws this — never a bare `Error` — when the queried
// node didn't participate in the graph's last solve, so a caller distinguishing this
// specific condition (AudioEngine, translating it to `LatencyUnknownError`) doesn't
// have to catch-all and risk masking an unrelated bug. Not exported from index.ts.
export class NodeNotInSolveError extends Error {
  constructor() {
    super("defineGraph: node not present in the last solve");
    this.name = "NodeNotInSolveError";
  }
}

type Endpoint = AudioNode | AudioParam;

// One physical connection, keyed for diffing by identity + channel indices.
interface Wire {
  fromNode: AudioNode;
  to: Endpoint;
  output: number;
  input: number;
  label?: string;
  /** The processor (or the module of a jack) at either end, when there is one. */
  fromOwner?: AudioProcessor;
  toOwner?: AudioProcessor;
  /** Seconds the wire fades in and out; 0 connects at once. */
  fade?: number;
  /** Where the cable physically ends when that is not `to`: a mono cable into a `voices` jack ends on the jack's `spread` entry, which copies it to every voice. */
  via?: AudioNode;
  /** Left out of the join-point arrival math (the edge or the graph turned compensation off). */
  noComp?: boolean;
  /** A virtual wire: the declared route through a processor or module, which the solver follows but no node carries. */
  virtual?: boolean;
  /** A virtual wire that delays, or hides a plain processor's unknown inside: a loop through it is allowed. */
  delays?: boolean;
  /** A real wire at a plain processor or a `DelayNode`: a loop through it is allowed. */
  breaks?: boolean;
}

export interface GraphSnapshot {
  /** Monotonically increasing diagnostic solve counter. */
  solveId: number;
  /** Snapshot of participating nodes; identifiers are local to the diagnostic graph. */
  nodes: {
    /** Numeric node identifier referenced by snapshot edges. */
    id: number;
    /** Node category: `"native"` Web Audio node or `"processor"`. */
    kind: "native" | "processor";
    /** Human-readable diagnostic text; does not affect routing. */
    label: string;
    /** Declared or derived processing delay in sample frames. */
    latency: number;
    /** Accumulated arrival delay in sample frames, as solved. */
    arrival: number;
  }[];
  /** Snapshot of connections, including virtual and feedback edges. */
  edges: {
    /** Numeric identifier of the source node in this snapshot. */
    from: number;
    /** Numeric identifier of the destination node in this snapshot. */
    to: number;
    /** Optional diagnostic text inherited from the connection. */
    label?: string;
    /** Connection category: `"audio"`, `"param"` for an `AudioParam` sink, `"virtual"` for a processor's own internal input-to-output path, or `"back"` for an excluded feedback edge (excluded from forward delay solving). */
    kind: "audio" | "param" | "virtual" | "back";
    /** Additional alignment delay in sample frames; 0 when none is needed, for any edge that is not `"audio"`, and for every edge when `compensate` is `false`. */
    compensationSamples: number;
  }[];
}

interface GraphRegistration {
  owner?: AudioProcessor;
  sink: GraphSource;
}

// Engine-internal: maps every AudioProcessor that has appeared as a graph endpoint to
// every live graph handle it currently belongs to, so a caller can walk a processor to
// its solve state (e.g. for a devtools inspector) without the caller threading handles
// through, and so a
// processor wired into more than one graph keeps a resolvable entry for each — one
// graph disposing or dropping the processor only clears that graph's own registration.
// `sink` is a graph's own join point for path-latency queries — the owner's output for
// a processor-owned graph, or the context's destination for an engine-owned (ownerless)
// one.
export const _graphRegistry = new WeakMap<AudioProcessor, Map<GraphHandle, GraphRegistration>>();

// Engine-internal: what `AudioEngine` asks a graph without widening `GraphHandle`: how long until the graph has faded out every
// edge touching an owner (absolute context time, 0 for none), and how many edges it holds.
export const _graphInternals = new WeakMap<GraphHandle, { busyUntil(owner: object): number; wireCount(): number }>();

// Errors identify an endpoint by its edge `label` when the caller gave one, else by the
// endpoint's constructor name.
const nameOf = (v: object, label?: string): string => label ?? v.constructor.name;

function assertNotWorklet(node: AudioNode, label?: string): void {
  if (typeof AudioWorkletNode !== "undefined" && node instanceof AudioWorkletNode) {
    throw new Error(
      `defineGraph: ${nameOf(node, label)} is a bare AudioWorkletNode — it has unknowable latency; wrap it in an AudioProcessor that declares latency`,
    );
  }
}

const isModule = (v: unknown): v is Module => v instanceof AudioProcessor && (v as unknown as Record<symbol, unknown>)[MODULE_BRAND] === true;
const isDelayNode = (n: AudioNode): boolean => typeof DelayNode !== "undefined" && n instanceof DelayNode;
const ownerName = (m: Module): string => m.id ?? m.title;

/** Text for an endpoint in a message: `vco1.saw` for a jack, the module's name, else the constructor name. */
function describeEndpoint(v: object): string {
  if (v instanceof Jack) return `${ownerName(v.owner)}.${v.name}`;
  if (isModule(v)) return ownerName(v);
  return v.constructor.name;
}
/** Text for an edge in a message: its label, else its two ends. */
const describeEdge = (from: object, to: object, label?: string): string => label || `${describeEndpoint(from)} -> ${describeEndpoint(to)}`;

interface Resolved<N> {
  node: N;
  owner?: AudioProcessor;
}

const resolveFrom = (v: GraphSource, label?: string): Resolved<AudioNode> => {
  if (v instanceof Jack) return { node: v.node, owner: v.owner };
  if (v instanceof AudioProcessor) {
    const out = v.output;
    if (!out) throw new Error(`defineGraph: ${nameOf(v, label)} used as source has no output`);
    return { node: out, owner: v };
  }
  assertNotWorklet(v, label);
  return { node: v };
};

const resolveTo = (v: GraphSink, label?: string): Resolved<Endpoint> => {
  if (v instanceof Jack) return { node: v.node, owner: v.owner };
  if (v instanceof AudioProcessor) {
    const inp = v.input;
    if (!inp) throw new Error(`defineGraph: ${nameOf(v, label)} used as sink has no input`);
    return { node: inp, owner: v };
  }
  if (v instanceof SchedulableParam) return { node: v.audioParam };
  if (v instanceof AudioParam) return { node: v };
  assertNotWorklet(v, label);
  return { node: v };
};

/** The reason an edge cannot join the graph because of which jacks it joins, or undefined. */
function directionProblem(from: GraphSource, to: GraphSink, label?: string): string | undefined {
  const edge = describeEdge(from, to, label);
  if (from instanceof Jack && from.direction !== "out")
    return `defineGraph: ${edge}: ${describeEndpoint(from)} is an input jack, and an edge starts at an output jack`;
  if (to instanceof Jack && to.direction !== "in")
    return `defineGraph: ${edge}: ${describeEndpoint(to)} is an output jack, and an edge ends at an input jack`;
  return undefined;
}

/** The jack an endpoint stands for: itself, or a module's first jack facing `direction`. */
function endpointJack(v: object, direction: "in" | "out"): Jack | undefined {
  if (v instanceof Jack) return v;
  return isModule(v) ? Object.values(v.jacks).find((j) => j.direction === direction) : undefined;
}

/** The reason an edge cannot join the graph because a `voices` output feeds something that is not a `voices` input, or undefined. */
function voicesProblem(from: GraphSource, to: GraphSink, label?: string): string | undefined {
  const src = endpointJack(from, "out");
  if (!src || src.direction !== "out" || !src.voices) return undefined;
  const dst = endpointJack(to, "in");
  if (dst?.voices) return undefined;
  return `defineGraph: ${describeEdge(from, to, label)}: ${describeEndpoint(src)} carries one signal per voice and ${describeEndpoint(dst ?? to)} takes a single signal; fold the voices down first (a VoiceMix module sums them), or give the receiving jack voices: true`;
}

/** The node a cable from `from` to the `to` endpoint ends on: a mono cable into a `voices` jack ends on its `spread` entry, anything else on the endpoint itself. */
function spreadFor(from: GraphSource, to: GraphSink): AudioNode | undefined {
  const dst = endpointJack(to, "in");
  if (!dst?.spread) return undefined;
  const src = endpointJack(from, "out");
  return src?.voices && src.owner.voices > 1 ? undefined : dst.spread;
}

/** The nodes where a processor takes signal in: a module's input jacks, a plain processor's `input`. */
function inputNodesOf(proc: AudioProcessor): AudioNode[] {
  if (isModule(proc))
    return Object.values(proc.jacks)
      .filter((j) => j.direction === "in")
      .map((j) => j.node);
  return proc.input ? [proc.input] : [];
}

/**
 * The routes a processor adds to the solve. A module declares them (one virtual wire per input-to-output path); a plain processor gets
 * one `input -> output` wire when the two nodes differ, and a loop through it is allowed because its inside is unknown.
 */
function virtualWiresFor(procs: Iterable<AudioProcessor>): Wire[] {
  const out: Wire[] = [];
  for (const proc of procs) {
    if (isModule(proc)) {
      for (const path of proc.paths) {
        const a = proc.jack(path.from);
        const b = proc.jack(path.to);
        if (a && b) out.push({ fromNode: a.node, to: b.node, output: 0, input: 0, virtual: true, delays: path.delays });
      }
      continue;
    }
    const input = proc.input;
    const output = proc.output;
    if (input && output && input !== output) out.push({ fromNode: input, to: output, output: 0, input: 0, virtual: true, delays: true });
  }
  return out;
}

function wireKey(w: Wire, idOf: (o: object) => number): string {
  return `${idOf(w.fromNode)}>${idOf(w.to)}@${w.output},${w.input}`;
}

/** A path from `start` to `target` through `adj`, or undefined. `start === target` is a path of one node. */
function findPath(adj: Map<AudioNode, AudioNode[]>, start: AudioNode, target: AudioNode): AudioNode[] | undefined {
  const parent = new Map<AudioNode, AudioNode | null>([[start, null]]);
  const stack: AudioNode[] = [start];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n === target) {
      const path: AudioNode[] = [];
      for (let at: AudioNode | null | undefined = n; at; at = parent.get(at)) path.unshift(at);
      return path;
    }
    for (const next of adj.get(n) ?? []) {
      if (!parent.has(next)) {
        parent.set(next, n);
        stack.push(next);
      }
    }
  }
  return undefined;
}

function addHop(adj: Map<AudioNode, AudioNode[]>, from: AudioNode, to: AudioNode): void {
  const list = adj.get(from);
  if (list) list.push(to);
  else adj.set(from, [to]);
}

/** Whether a real wire passes signal at once: not into a param, not at a `DelayNode`, not at a plain processor. */
const isHop = (w: Wire): w is Wire & { to: AudioNode } => !(w.to instanceof AudioParam) && !w.breaks;

function connectWire(w: Wire): void {
  if (w.to instanceof AudioParam) w.fromNode.connect(w.to, w.output);
  else w.fromNode.connect(w.via ?? w.to, w.output, w.via ? 0 : w.input);
}

function disconnectWire(w: Wire): void {
  try {
    if (w.to instanceof AudioParam) w.fromNode.disconnect(w.to, w.output);
    else w.fromNode.disconnect(w.via ?? w.to, w.output, w.via ? 0 : w.input);
  } catch {
    // Already gone (node disposed elsewhere); the goal is the absence of the connection.
  }
}

function pushWire(map: Map<AudioNode, Wire[]>, key: AudioNode, wire: Wire): void {
  const arr = map.get(key);
  if (arr) arr.push(wire);
  else map.set(key, [wire]);
}

/** Time constant for compensation-route handovers; settle exactly after ten constants. */
const COMPENSATION_GATE = 0.003;
/** A fade-out is a decay of this many time constants over the fade: 8 constants leave 0.03% of the level. */
const FADE_OUT_CONSTANTS = 8;

interface SolveResult {
  arrival: Map<AudioNode, number>;
  diffs: Map<Wire, number>;
  backEdges: Set<Wire>;
  forwardAdj: Map<AudioNode, AudioNode[]>;
}

// Longest-path latency solve over the resolved wire graph.
//
//  1. Back-edge detection: iterative DFS with white/gray/black coloring — an edge into a
//     gray (still-on-stack) node closes a cycle and is excluded from the rest of the solve.
//     A virtual edge (see below) is a processor's own internal path, never a feedback
//     loop, so it must never be the one excluded. Detection therefore runs on a graph
//     with each virtual edge's endpoints union-find–contracted into one node: any cycle
//     that only exists by way of a virtual edge collapses away, leaving a real edge (the
//     external feedback wire) to close the cycle and get excluded instead.
//  2. Topological order over the remaining (forward) edges — Kahn's algorithm.
//  3. arrival(n) = max over forward incoming wires of arrival(from) + nodeLatency(from);
//     a node with no forward incoming wire is an entry point, arrival 0.
//  4. Per-wire diff = arrival(n) − (arrival(from) + nodeLatency(from)): how many samples
//     that wire's branch lags the join it feeds.
//
// AudioParam sinks don't participate — they're not AudioNode join points. `virtualWires`
// stand in for a processor's invisible input→output path (see `apply`) and are always
// forward — they're excluded from back-edge detection's input graph entirely. A module with
// several declared paths contributes one virtual wire per path; contraction merges the jacks
// those paths join, which only ever errs towards calling a loop a loop. A `noComp` wire keeps its
// place in the topology (so reachability and back edges see it) but adds nothing to arrival and
// gets no diff.
function solve(wires: Wire[], virtualWires: Wire[], nodeLatency: (n: AudioNode) => number, ownerInput: AudioNode | undefined): SolveResult {
  const nodes = new Set<AudioNode>();
  for (const w of wires) {
    if (w.to instanceof AudioParam) continue;
    nodes.add(w.fromNode);
    nodes.add(w.to);
  }
  for (const w of virtualWires) {
    nodes.add(w.fromNode);
    nodes.add(w.to as AudioNode);
  }

  const parent = new Map<AudioNode, AudioNode>();
  const find = (n: AudioNode): AudioNode => {
    let root = parent.get(n) ?? n;
    while (parent.get(root) && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(n, root);
    return root;
  };
  const union = (a: AudioNode, b: AudioNode): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const v of virtualWires) union(v.fromNode, v.to as AudioNode);

  const contractedOutgoing = new Map<AudioNode, Wire[]>();
  const contractedNodes = new Set<AudioNode>();
  for (const w of wires) {
    if (w.to instanceof AudioParam) continue;
    const fromRoot = find(w.fromNode);
    contractedNodes.add(fromRoot);
    contractedNodes.add(find(w.to));
    pushWire(contractedOutgoing, fromRoot, w);
  }

  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<AudioNode, number>();
  const backEdges = new Set<Wire>();
  for (const start of contractedNodes) {
    if (color.has(start)) continue;
    const stack: { node: AudioNode; edges: Wire[]; idx: number }[] = [{ node: start, edges: contractedOutgoing.get(start) ?? [], idx: 0 }];
    color.set(start, GRAY);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1]!;
      if (frame.idx < frame.edges.length) {
        const w = frame.edges[frame.idx++]!;
        const to = find(w.to as AudioNode);
        const c = color.get(to) ?? WHITE;
        if (c === WHITE) {
          color.set(to, GRAY);
          stack.push({ node: to, edges: contractedOutgoing.get(to) ?? [], idx: 0 });
        } else if (c === GRAY) {
          backEdges.add(w);
        }
      } else {
        color.set(frame.node, BLACK);
        stack.pop();
      }
    }
  }

  const fwdOutgoing = new Map<AudioNode, Wire[]>();
  const fwdIncoming = new Map<AudioNode, Wire[]>();
  for (const w of wires) {
    if (w.to instanceof AudioParam || backEdges.has(w)) continue;
    pushWire(fwdOutgoing, w.fromNode, w);
    pushWire(fwdIncoming, w.to, w);
  }
  for (const w of virtualWires) {
    pushWire(fwdOutgoing, w.fromNode, w);
    pushWire(fwdIncoming, w.to as AudioNode, w);
  }

  const inDegree = new Map<AudioNode, number>();
  for (const n of nodes) inDegree.set(n, (fwdIncoming.get(n) ?? []).length);
  const queue: AudioNode[] = [];
  for (const n of nodes) if (inDegree.get(n) === 0) queue.push(n);
  const order: AudioNode[] = [];
  while (queue.length > 0) {
    const n = queue.shift()!;
    order.push(n);
    for (const w of fwdOutgoing.get(n) ?? []) {
      const to = w.to as AudioNode;
      const d = (inDegree.get(to) ?? 0) - 1;
      inDegree.set(to, d);
      if (d === 0) queue.push(to);
    }
  }

  const arrival = new Map<AudioNode, number>();
  for (const n of order) {
    if (n === ownerInput) {
      arrival.set(n, 0);
      continue;
    }
    const ins = fwdIncoming.get(n) ?? [];
    let max = 0;
    for (const w of ins) {
      if (w.noComp) continue;
      const a = (arrival.get(w.fromNode) ?? 0) + nodeLatency(w.fromNode);
      if (a > max) max = a;
    }
    arrival.set(n, max);
  }

  const diffs = new Map<Wire, number>();
  for (const n of order) {
    const ins = fwdIncoming.get(n) ?? [];
    if (ins.length === 0) continue;
    const target = arrival.get(n) ?? 0;
    for (const w of ins) {
      if (w.noComp) continue;
      const a = (arrival.get(w.fromNode) ?? 0) + nodeLatency(w.fromNode);
      diffs.set(w, target - a);
    }
  }

  const forwardAdj = new Map<AudioNode, AudioNode[]>();
  for (const [n, ws] of fwdOutgoing) {
    forwardAdj.set(
      n,
      ws.map((w) => w.to as AudioNode),
    );
  }

  return { arrival, diffs, backEdges, forwardAdj };
}

/** The node a source or sink stands for when asked about arrival and reachability: a jack's node, a processor's output. */
function outNodeOf(v: GraphSource | AudioParam): AudioNode | AudioParam | undefined {
  if (v instanceof Jack) return v.node;
  if (v instanceof AudioProcessor) return v.output;
  return v;
}

/**
 * Wires an audio graph declaratively from a reactive edge list, instead of hand-written `.connect()`/`.disconnect()` calls. Edges name nodes, processors and jacks directly, with no string keys, so a node that does not exist cannot be named.
 * `fn` runs inside an `effect()`; every re-run diffs the new list against the current one (keyed by endpoint identity) so only added or removed connections touch the audio graph, then re-solves compensation. Use `options.fade` to set a default fade in seconds for every edge.
 * An edge is `[from, to]` or `[from, to, { output?, input?, label?, fade?, compensate? }]`, and a falsy entry is skipped. `from` is an `AudioNode`, a processor (its `output`) or an output `Jack`; `to` also accepts an `AudioParam`, a `SchedulableParam` and an input `Jack`.
 * An edge that would close a loop with no delay in it (every hop a wire between native nodes other than a `DelayNode`, or a module path not declared `delays: true`) is left out and listed in `handle.refused`; a loop through a `DelayNode`, a delaying module path or a plain `AudioProcessor` is allowed. `handle.check(edge)` asks first.
 * Each left-out edge, for this or for a wrong jack direction or a `voices` output into a mono input, also prints one `console.warn` with its reason; it warns again only after a solve that did not refuse it.
 * A bare `AudioWorkletNode` is rejected, at the type level (any value with `port` and `parameters` narrows to `never` at that edge position) and at run time (`instanceof AudioWorkletNode` throws), because its latency cannot be known from outside; wrap it in an `AudioProcessor` that declares `latency`.
 * Inside a processor, call the protected `this.defineGraph` after `super()`; this standalone form is for a graph owned by no processor, as the engine's root graph is. Returns a `GraphHandle`; `dispose()` it when the graph is no longer needed.
 */
export function defineGraph<const E extends EdgeList>(fn: () => readonly [...ValidateEdges<E>], options: GraphOptions): GraphHandle;
export function defineGraph(fn: () => EdgeList, options: GraphOptions): GraphHandle {
  const ctx = options.context;
  const defaultFade = options.fade ?? 0;
  if (!Number.isFinite(defaultFade) || defaultFade < 0)
    throw new Error(`defineGraph: fade must be a finite number of seconds, 0 or more; got ${defaultFade}`);
  let current = new Map<string, Wire>();
  const ids = new WeakMap<object, number>();
  let nextId = 1;
  const idOf = (o: object) => ids.get(o) ?? (ids.set(o, nextId), nextId++);
  const quantum = 128 / ctx.sampleRate;

  // Every audio wire has a stable gain route. Compensation changes add a fresh
  // delay route, warm its history, then crossfade; an audible delay is never retimed.
  // A wire with a `fade` (or an AudioParam sink with one) gets the same route with no delay: the gate ramps in on connect and out on disconnect.
  interface RouteBranch {
    gate: GainNode;
    delay?: DelayNode;
    seconds: number;
    retire?: ReturnType<typeof setTimeout>;
  }
  interface CompRoute {
    wire: Wire;
    branches: Set<RouteBranch>;
    target: RouteBranch;
    fresh: boolean;
    fade: number;
    /** Context time at which a removed route has faded out. */
    until?: number;
  }
  const compRoutes = new Map<string, CompRoute>();
  // Routes of removed edges that are still fading out.
  const fading = new Set<CompRoute>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let disposed = false;
  let arrival = new Map<AudioNode, number>();
  let nodeOwner = new Map<AudioNode, AudioProcessor>();
  // Input node → owning processor, kept alongside `nodeOwner` (output node → processor)
  // so `snapshot()` can classify a processor's input node as "processor" too.
  let inputNodeOwner = new Map<AudioNode, AudioProcessor>();
  let lastVirtualWires: Wire[] = [];
  let lastBackEdges = new Set<Wire>();
  let lastDiffs = new Map<Wire, number>();
  let lastForwardAdj = new Map<AudioNode, AudioNode[]>();
  let lastSeen = new Set<AudioProcessor>();
  let solveId = 0;
  const refusedCell = cell<readonly RefusedEdge[]>([]);
  let lastRefused: readonly RefusedEdge[] = [];
  // The edges the last solve refused, by endpoints and ports: an edge list may build new edge arrays on every run.
  let warned = new Set<string>();
  // Processors this graph currently owns an entry for in `_graphRegistry` — diffed each
  // render so a processor that leaves the edge list (or the graph itself disposes) has
  // its entry removed instead of going stale.
  let registeredProcessors = new Set<AudioProcessor>();

  function cancelRetirement(branch: RouteBranch): void {
    if (branch.retire === undefined) return;
    clearTimeout(branch.retire);
    timers.delete(branch.retire);
    branch.retire = undefined;
  }

  function removeBranch(route: CompRoute, branch: RouteBranch): void {
    cancelRetirement(branch);
    try {
      route.wire.fromNode.disconnect(branch.delay ?? branch.gate, route.wire.output);
    } catch {
      /* source already disposed */
    }
    branch.delay?.disconnect();
    branch.gate.disconnect();
    route.branches.delete(branch);
    if (route.branches.size === 0) fading.delete(route);
  }

  function branchFor(route: CompRoute, seconds: number, gain: number): RouteBranch {
    const gate = new GainNode(ctx, { gain });
    gate.gain.setValueAtTime(gain, ctx.currentTime);
    const delay = seconds > 0 ? new DelayNode(ctx, { delayTime: seconds, maxDelayTime: seconds }) : undefined;
    const branch: RouteBranch = { gate, delay, seconds };
    route.wire.fromNode.connect(delay ?? gate, route.wire.output);
    if (delay) delay.connect(gate);
    if (route.wire.to instanceof AudioParam) gate.connect(route.wire.to);
    else gate.connect(route.wire.via ?? route.wire.to, 0, route.wire.via ? 0 : route.wire.input);
    route.branches.add(branch);
    return branch;
  }

  function rampIn(branch: RouteBranch, fade: number): void {
    const now = ctx.currentTime;
    branch.gate.gain.setValueAtTime(0, now);
    branch.gate.gain.linearRampToValueAtTime(1, now + fade);
  }

  // Cleanup is not an audio event: native gain automation has already faded the
  // route to zero. Check the context clock so a suspended context cannot retire
  // an audible route early. This also avoids colliding OfflineAudioContext suspend
  // points with a processor's own edit scheduler. `force` retires a branch of a removed edge, which is never the target.
  function retireAfter(route: CompRoute, branch: RouteBranch, when: number, force = false): void {
    cancelRetirement(branch);
    const check = () => {
      if (branch.retire !== undefined) timers.delete(branch.retire);
      branch.retire = undefined;
      if (disposed || !route.branches.has(branch)) return;
      if (ctx.state !== "closed" && ctx.currentTime < when) {
        arm();
      } else if (force || route.target !== branch) removeBranch(route, branch);
    };
    const arm = () => {
      branch.retire = setTimeout(check, Math.min(50, Math.max(1, (when - ctx.currentTime) * 1000 + 5)));
      timers.add(branch.retire);
    };
    arm();
  }

  /** Tells the jacks a wire touches that a cable now ends or starts on them (`Jack.connected`). */
  function linkJacks(wire: Wire, delta: 1 | -1): void {
    const a = jackForNode(wire.fromNode);
    if (a) linkJack(a, delta);
    const b = jackForNode(wire.to);
    if (b) linkJack(b, delta);
  }

  function connectPhysical(key: string, wire: Wire): void {
    linkJacks(wire, 1);
    const fade = wire.fade ?? 0;
    // A route (gate, and delay when compensating) is made for an audio wire, and for any wire that fades.
    if (fade <= 0 && (wire.to instanceof AudioParam || wire.noComp)) return connectWire(wire);
    const route: CompRoute = { wire, branches: new Set(), target: undefined!, fresh: true, fade };
    route.target = branchFor(route, 0, fade > 0 ? 0 : 1);
    if (fade > 0) rampIn(route.target, fade);
    compRoutes.set(key, route);
  }

  function disconnectPhysical(key: string, wire: Wire): void {
    linkJacks(wire, -1);
    const route = compRoutes.get(key);
    if (!route) return disconnectWire(wire);
    compRoutes.delete(key);
    if (route.fade > 0 && !disposed && ctx.state !== "closed") {
      const now = ctx.currentTime;
      const end = now + route.fade;
      route.until = end + 2 * quantum;
      fading.add(route);
      for (const branch of route.branches) {
        // A target curve starts from wherever the gain is now (a ramp would start from the end of the previous event); it is within 0.03%
        // of silence at `end`, where the gate is set to 0.
        branch.gate.gain.cancelAndHoldAtTime(now);
        branch.gate.gain.setTargetAtTime(0, now, route.fade / FADE_OUT_CONSTANTS);
        branch.gate.gain.setValueAtTime(0, end);
        retireAfter(route, branch, route.until, true);
      }
      return;
    }
    for (const branch of [...route.branches]) removeBranch(route, branch);
  }

  function spliceCompensation(wires: Map<string, Wire>, diffs: Map<Wire, number>): void {
    for (const [key, wire] of wires) {
      const route = compRoutes.get(key);
      if (!route) continue; // AudioParam edges keep their native connection.
      const seconds = Math.max(0, diffs.get(wire) ?? 0) / ctx.sampleRate;
      if (route.target.seconds !== seconds) {
        if (route.fresh || ctx.currentTime === 0) {
          // A new wire has no audible history to preserve. Initial compensation
          // is exact, including a graph assembled before offline rendering starts.
          for (const branch of [...route.branches]) removeBranch(route, branch);
          route.target = branchFor(route, seconds, route.fade > 0 ? 0 : 1);
          if (route.fade > 0) rampIn(route.target, route.fade);
        } else {
          const start = ctx.currentTime + seconds + (2 * 128) / ctx.sampleRate;
          const end = start + 10 * COMPENSATION_GATE;
          const next = branchFor(route, seconds, 0);
          route.target = next;
          for (const branch of route.branches) {
            if (branch === next) continue;
            branch.gate.gain.cancelAndHoldAtTime(start);
            branch.gate.gain.setTargetAtTime(0, start, COMPENSATION_GATE);
            branch.gate.gain.setValueAtTime(0, end);
            // A rapid subsequent retime can extend a partially faded route.
            // Replace its cleanup rather than cutting it at the old fade end.
            retireAfter(route, branch, end);
          }
          next.gate.gain.setValueAtTime(0, start);
          next.gate.gain.setTargetAtTime(1, start, COMPENSATION_GATE);
          next.gate.gain.setValueAtTime(1, end);
        }
      }
      route.fresh = false;
    }
  }

  /** Turns an edge into a wire; throws for an endpoint the graph cannot use (a bare worklet, a processor with no input or output) or a bad `fade`. */
  const makeWire = (edge: GraphEdge): Wire => {
    const [from, to, opts] = edge;
    const f = resolveFrom(from, opts?.label);
    const t = resolveTo(to, opts?.label);
    const fade = opts?.fade ?? defaultFade;
    if (!Number.isFinite(fade) || fade < 0) throw new Error(`defineGraph: fade must be a finite number of seconds, 0 or more; got ${fade}`);
    const plain = (o?: AudioProcessor) => o !== undefined && !isModule(o);
    return {
      fromNode: f.node,
      to: t.node,
      output: opts?.output ?? 0,
      input: opts?.input ?? 0,
      label: opts?.label,
      fromOwner: f.owner,
      toOwner: t.owner,
      via: spreadFor(from, to),
      fade,
      noComp: options.compensate === false || opts?.compensate === false,
      breaks: isDelayNode(f.node) || (!(t.node instanceof AudioParam) && isDelayNode(t.node)) || plain(f.owner) || plain(t.owner),
    };
  };

  /** The loop an added `wire` would close, as the path from its end back to its start, or undefined. */
  const loopThrough = (wire: Wire, adj: Map<AudioNode, AudioNode[]>): AudioNode[] | undefined =>
    isHop(wire) ? findPath(adj, wire.to, wire.fromNode) : undefined;

  const loopVerdict = (edge: GraphEdge, path: AudioNode[], jackOf: Map<AudioNode, Jack>): Extract<EdgeVerdict, { reason: "delay-free-loop" }> => {
    const loop: Module[] = [];
    const names: string[] = [];
    for (const node of path) {
      const j = jackOf.get(node);
      const name = j ? ownerName(j.owner) : node.constructor.name;
      if (j && loop[loop.length - 1] !== j.owner) loop.push(j.owner);
      if (names[names.length - 1] !== name) names.push(name);
    }
    return {
      ok: false,
      reason: "delay-free-loop",
      message: `defineGraph: ${describeEdge(edge[0], edge[1], edge[2]?.label)} would close a delay-free loop (${names.join(" -> ")} -> ${names[0]}). A feedback loop needs a DelayNode, a module path declared with delays: true, or an AudioProcessor in it.`,
      loop,
    };
  };

  const jackNodes = (procs: Iterable<AudioProcessor>): Map<AudioNode, Jack> => {
    const map = new Map<AudioNode, Jack>();
    for (const p of procs) if (isModule(p)) for (const j of Object.values(p.jacks)) map.set(j.node, j);
    return map;
  };

  /** The hops every wire in `wires` and every non-delaying module path adds, as an adjacency list. */
  const hopGraph = (wires: Iterable<Wire>, virtuals: Wire[]): Map<AudioNode, AudioNode[]> => {
    const adj = new Map<AudioNode, AudioNode[]>();
    for (const v of virtuals) if (!v.delays) addHop(adj, v.fromNode, v.to as AudioNode);
    for (const w of wires) if (isHop(w)) addHop(adj, w.fromNode, w.to);
    return adj;
  };

  const handle: GraphHandle = {
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      for (const [key, w] of current) disconnectPhysical(key, w);
      for (const route of [...fading]) for (const branch of [...route.branches]) removeBranch(route, branch);
      fading.clear();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      current = new Map();
      arrival = new Map();
      nodeOwner = new Map();
      inputNodeOwner = new Map();
      lastVirtualWires = [];
      lastBackEdges = new Set();
      lastDiffs = new Map();
      lastForwardAdj = new Map();
      lastSeen = new Set();
      for (const proc of registeredProcessors) {
        _graphRegistry.get(proc)?.delete(handle);
      }
      registeredProcessors = new Set();
    },
    refused: readonlyCell(refusedCell),
    check(edge: GraphEdge, checkOptions?: GraphCheckOptions): EdgeVerdict {
      const direction = directionProblem(edge[0], edge[1], edge[2]?.label);
      if (direction) return { ok: false, reason: "direction", message: direction };
      const voicesMessage = voicesProblem(edge[0], edge[1], edge[2]?.label);
      if (voicesMessage) return { ok: false, reason: "voices", message: voicesMessage };
      const wire = makeWire(edge);
      const skipped = new Set(
        (checkOptions?.without ?? [])
          .filter((e) => !directionProblem(e[0], e[1], e[2]?.label) && !voicesProblem(e[0], e[1], e[2]?.label))
          .map((e) => wireKey(makeWire(e), idOf)),
      );
      if (current.has(wireKey(wire, idOf)) && !skipped.has(wireKey(wire, idOf))) {
        return { ok: false, reason: "duplicate", message: `defineGraph: ${describeEdge(edge[0], edge[1], edge[2]?.label)} is already in the graph` };
      }
      const seen = new Set(lastSeen);
      if (wire.fromOwner) seen.add(wire.fromOwner);
      if (wire.toOwner) seen.add(wire.toOwner);
      const kept = [...current].filter(([key]) => !skipped.has(key)).map(([, w]) => w);
      const path = loopThrough(wire, hopGraph(kept, virtualWiresFor(seen)));
      return path ? loopVerdict(edge, path, jackNodes(seen)) : { ok: true };
    },
    arrivalOf(node: GraphSource): number {
      const resolved = outNodeOf(node) as AudioNode | undefined;
      if (!resolved || !arrival.has(resolved)) {
        throw new NodeNotInSolveError();
      }
      return (arrival.get(resolved) ?? 0) + (nodeOwner.get(resolved)?.latency.value ?? 0);
    },
    snapshot(): GraphSnapshot {
      const nodes = new Map<number, GraphSnapshot["nodes"][number]>();
      const edges: GraphSnapshot["edges"] = [];
      const nodeLatency = (n: AudioNode) => nodeOwner.get(n)?.latency.value ?? 0;

      const registerNode = (n: AudioNode): number => {
        const id = idOf(n);
        if (nodes.has(id)) return id;
        const proc = nodeOwner.get(n) ?? inputNodeOwner.get(n);
        nodes.set(id, {
          id,
          kind: proc ? "processor" : "native",
          label: (proc ?? n).constructor.name,
          latency: nodeLatency(n),
          arrival: arrival.get(n) ?? 0,
        });
        return id;
      };

      for (const w of current.values()) {
        const fromId = registerNode(w.fromNode);
        if (w.to instanceof AudioParam) {
          const toId = idOf(w.to);
          if (!nodes.has(toId)) {
            nodes.set(toId, { id: toId, kind: "native", label: "AudioParam", latency: 0, arrival: 0 });
          }
          edges.push({ from: fromId, to: toId, label: w.label, kind: "param", compensationSamples: 0 });
          continue;
        }
        const toId = registerNode(w.to);
        const kind = lastBackEdges.has(w) ? "back" : "audio";
        const compensationSamples = kind === "audio" && options.compensate !== false && !w.noComp ? (lastDiffs.get(w) ?? 0) : 0;
        edges.push({ from: fromId, to: toId, label: w.label, kind, compensationSamples });
      }

      for (const w of lastVirtualWires) {
        const fromId = registerNode(w.fromNode);
        const toId = registerNode(w.to as AudioNode);
        edges.push({ from: fromId, to: toId, kind: "virtual", compensationSamples: 0 });
      }

      return { solveId, nodes: [...nodes.values()], edges };
    },
    idOf(endpoint: GraphSource | AudioParam): number {
      if (endpoint instanceof Jack) return idOf(endpoint.node);
      if (endpoint instanceof AudioProcessor) {
        const out = endpoint.output;
        if (!out) throw new Error(`defineGraph: ${endpoint.constructor.name} has no output`);
        return idOf(out);
      }
      return idOf(endpoint);
    },
    reaches(from: GraphSource, to: GraphSource): boolean {
      const fromNode = outNodeOf(from) as AudioNode | undefined;
      const toNode = outNodeOf(to) as AudioNode | undefined;
      if (!fromNode || !toNode) return false;
      if (fromNode === toNode) return true;
      const visited = new Set<AudioNode>([fromNode]);
      const stack: AudioNode[] = [fromNode];
      while (stack.length > 0) {
        const n = stack.pop()!;
        for (const next of lastForwardAdj.get(n) ?? []) {
          if (next === toNode) return true;
          if (!visited.has(next)) {
            visited.add(next);
            stack.push(next);
          }
        }
      }
      return false;
    },
  };

  _graphInternals.set(handle, {
    wireCount: () => current.size,
    busyUntil: (owner) => {
      let until = 0;
      const now = ctx.currentTime;
      for (const w of current.values()) {
        if ((w.fromOwner === owner || w.toOwner === owner) && (w.fade ?? 0) > 0) until = Math.max(until, now + w.fade! + 2 * quantum);
      }
      for (const route of fading) {
        if ((route.wire.fromOwner === owner || route.wire.toOwner === owner) && route.until !== undefined) until = Math.max(until, route.until);
      }
      return until;
    },
  });

  /** Prints each edge that the last solve did not refuse. */
  const warnRefused = (refused: readonly RefusedEdge[]) => {
    const now = new Set<string>();
    for (const { edge, message } of refused) {
      const key = `${idOf(edge[0])}>${idOf(edge[1])}@${edge[2]?.output ?? 0},${edge[2]?.input ?? 0}`;
      if (!warned.has(key) && !now.has(key)) {
        try {
          // untracked: a console the app has replaced may read a cell, which must not become an input of the graph
          untracked(() =>
            console.warn(`${message.replace(/\.$/, "")}. The edge is left out of the graph, and listed in \`refused\` on the graph's handle.`),
          );
        } catch {
          // a console that throws must not stop the solve
        }
      }
      now.add(key);
    }
    warned = now;
  };

  const apply = (edges: EdgeList) => {
    interface Candidate {
      edge: GraphEdge;
      wire: Wire;
    }
    const refusedNow: RefusedEdge[] = [];
    const candidates: Candidate[] = [];
    const keys = new Set<string>();
    const seen = new Set<AudioProcessor>();
    for (const e of edges) {
      if (!e) continue;
      const direction = directionProblem(e[0], e[1], e[2]?.label);
      if (direction) {
        refusedNow.push({ edge: e, reason: "direction", message: direction });
        continue;
      }
      const voicesMessage = voicesProblem(e[0], e[1], e[2]?.label);
      if (voicesMessage) {
        refusedNow.push({ edge: e, reason: "voices", message: voicesMessage });
        continue;
      }
      const wire = makeWire(e);
      const key = wireKey(wire, idOf);
      if (keys.has(key)) continue;
      keys.add(key);
      candidates.push({ edge: e, wire });
      if (wire.fromOwner) seen.add(wire.fromOwner);
      if (wire.toOwner) seen.add(wire.toOwner);
    }

    // Accept edges in list order; one that would close a loop with no delay in it is left out and reported.
    const adj = hopGraph([], virtualWiresFor(seen));
    const jackOf = jackNodes(seen);
    const accepted: Candidate[] = [];
    for (const c of candidates) {
      const path = loopThrough(c.wire, adj);
      if (path) {
        const { reason, message, loop } = loopVerdict(c.edge, path, jackOf);
        refusedNow.push({ edge: c.edge, reason, message, loop });
        continue;
      }
      if (isHop(c.wire)) addHop(adj, c.wire.fromNode, c.wire.to);
      accepted.push(c);
    }

    const next = new Map<string, Wire>();
    // Latency is attributed only at the node that is a processor's OUTPUT — the node
    // that is read as some wire's `from`. A sink-side registration would wrongly charge
    // the processor's latency to its input node (and race with whichever processor last
    // claims a shared node), so `to instanceof AudioProcessor` never writes here.
    const owners = new Map<AudioNode, AudioProcessor>();
    // Every processor seen as an edge endpoint — used below to add its virtual wires
    // so arrival chains across it even though the real connection lives inside the
    // processor's own (separate) defineGraph or nodes.
    const seenProcessors = new Set<AudioProcessor>();
    // Processors that actually join the node solve (as opposed to a `from` whose only
    // edge feeds an AudioParam, which never becomes an arrival node) — the registry
    // should only ever answer for a processor whose path latency the solve can compute.
    const memberProcessors = new Set<AudioProcessor>();
    const sink: GraphSource = options.owner ?? options.context.destination;
    for (const { wire } of accepted) {
      const isParamSink = wire.to instanceof AudioParam;
      if (wire.fromOwner) {
        owners.set(wire.fromNode, wire.fromOwner);
        seenProcessors.add(wire.fromOwner);
        if (!isParamSink) memberProcessors.add(wire.fromOwner);
      }
      if (wire.toOwner) {
        seenProcessors.add(wire.toOwner);
        memberProcessors.add(wire.toOwner);
      }
      next.set(wireKey(wire, idOf), wire);
    }

    for (const proc of memberProcessors) {
      let regs = _graphRegistry.get(proc);
      if (!regs) {
        regs = new Map();
        _graphRegistry.set(proc, regs);
      }
      regs.set(handle, { owner: options.owner, sink });
    }
    for (const proc of registeredProcessors) {
      if (memberProcessors.has(proc)) continue;
      // Only this graph's own registration is removed — another graph the processor
      // still belongs to keeps its own entry.
      _graphRegistry.get(proc)?.delete(handle);
    }
    registeredProcessors = memberProcessors;

    for (const [k, w] of current) if (!next.has(k)) disconnectPhysical(k, w);
    for (const [k, w] of next) if (!current.has(k)) connectPhysical(k, w);
    current = next;
    nodeOwner = owners;
    lastSeen = seenProcessors;

    // A processor whose input and output are different nodes has no wire in *this*
    // graph connecting them — that path lives inside its own defineGraph. Without a
    // stand-in edge, its output node would look like an entry point (arrival 0) and
    // discard whatever arrival built up before its input. The virtual edge carries zero
    // latency itself (nodeLatency(input) is 0 — inputs are never registered as owners
    // above), so it only forwards arrival; the processor's own latency is still charged
    // once, at its output, by whichever wire reads from it next. A module adds one such
    // edge per declared path.
    const virtualWires = virtualWiresFor(seenProcessors);
    const inputOwners = new Map<AudioNode, AudioProcessor>();
    for (const proc of seenProcessors) for (const input of inputNodesOf(proc)) inputOwners.set(input, proc);

    // Reading `.latency.value` here (via nodeLatency, inside solve) is what makes this
    // effect re-run when any member processor's latency changes.
    const nodeLatency = (n: AudioNode) => owners.get(n)?.latency.value ?? 0;
    const solved = solve([...current.values()], virtualWires, nodeLatency, options.owner?.input);
    arrival = solved.arrival;
    inputNodeOwner = inputOwners;
    lastVirtualWires = virtualWires;
    lastBackEdges = solved.backEdges;
    lastDiffs = solved.diffs;
    lastForwardAdj = solved.forwardAdj;
    solveId++;

    if (options.compensate !== false) {
      spliceCompensation(current, solved.diffs);
    }

    // A processor with no declared latency gets it derived from its own graph's solve.
    // The comparison below reads owner.latency.value, which subscribes this same effect
    // to it — an unconditional write would retrigger it forever. The no-op guard breaks
    // that loop, and lets an outer graph (which reads this processor's latency as a
    // `from`-node) converge after one extra re-run instead of looping too.
    if (options.owner && !options.owner.declaredLatency) {
      const outNode = options.owner.output;
      if (outNode) {
        const derived = (arrival.get(outNode) ?? 0) + nodeLatency(outNode);
        if (options.owner.latency.value !== derived) {
          options.owner.latency.value = derived;
        }
      }
    }

    warnRefused(refusedNow);
    const same =
      refusedNow.length === lastRefused.length && refusedNow.every((r, i) => r.edge === lastRefused[i]!.edge && r.reason === lastRefused[i]!.reason);
    if (!same) {
      lastRefused = refusedNow;
      refusedCell.value = refusedNow;
    }

    options.onSolve?.(handle);
  };

  const stop = untracked(() => effect(() => apply(fn())));

  return handle;
}
