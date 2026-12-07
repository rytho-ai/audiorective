/** One routed connection for the solver: from a node's output to another node's input, or to the master when `to` is `null`. */
export type LatencyEdge = Readonly<{ id: string; from: string; to: string | null }>;

/**
 * A key (sidechain) connection: a node's output feeds an insert of another node, which only steers that insert. `offset` is the samples the audio of `to` has gone through between its arrival and that insert (its
 * plug-ins and the inserts before it), so the key must reach the insert as late as the audio does. A key edge is not a route to the master and never raises the master's total by itself.
 */
export type KeyEdge = Readonly<{ id: string; from: string; to: string; offset: number }>;

/** What the solver reads: each node's own processing latency in samples (a missing node counts 0), the routing between them and the keys. The routing and the keys together must be acyclic. */
export type LatencyGraph = Readonly<{ own: ReadonlyMap<string, number>; edges: readonly LatencyEdge[]; keys?: readonly KeyEdge[] }>;

/**
 * The solve: `delays` holds the samples to add on each edge and each key (by `id`), `total` how many samples the master output lags the timeline, and `leads` the samples a node's audio is held back
 * before its inserts so a key that would arrive late lines up (only nodes that need one are listed).
 */
export type LatencySolution = Readonly<{ delays: ReadonlyMap<string, number>; total: number; leads: ReadonlyMap<string, number> }>;

/**
 * Align every path to the slowest one. A node's arrival is the latest output of the edges feeding it (0 with none), its output is arrival plus its lead plus its own latency, and each feeding edge delays by
 * `arrival - output(source)`. The master (`to: null`) is the sink; `total` is its arrival.
 *
 * A key lines up with the audio it steers, and is never late: the key reaches the insert at `arrival(to) + lead(to) + offset`, and each key edge delays by that minus the output of its source (`>= 0`). A key from a
 * slower source than the audio would arrive late, so the receiving node gets a `lead`, a delay on its audio ahead of the inserts, just large enough (and its output, and so the master, lags by it); a key from a faster
 * source is delayed to match. Pure: the same graph always gives the same solution.
 */
export function solveLatency({ own, edges, keys = [] }: LatencyGraph): LatencySolution {
  const incoming = new Map<string | null, LatencyEdge[]>();
  for (const edge of edges) {
    const list = incoming.get(edge.to);
    if (list) list.push(edge);
    else incoming.set(edge.to, [edge]);
  }
  const keyed = new Map<string, KeyEdge[]>();
  for (const key of keys) {
    const list = keyed.get(key.to);
    if (list) list.push(key);
    else keyed.set(key.to, [key]);
  }
  const arrivals = new Map<string | null, number>();
  const leads = new Map<string, number>();
  // A loop is refused where it is written; if one gets here the walk stops instead of recursing for ever.
  const walking = new Set<string | null>();
  const output = (node: string): number => arrival(node) + lead(node) + (own.get(node) ?? 0);
  const arrival = (node: string | null): number => {
    const known = arrivals.get(node);
    if (known !== undefined) return known;
    if (walking.has(node)) return 0;
    walking.add(node);
    let latest = 0;
    for (const edge of incoming.get(node) ?? []) latest = Math.max(latest, output(edge.from));
    walking.delete(node);
    arrivals.set(node, latest);
    return latest;
  };
  const lead = (node: string): number => {
    const known = leads.get(node);
    if (known !== undefined) return known;
    if (walking.has(`lead:${node}`)) return 0;
    walking.add(`lead:${node}`);
    let needed = 0;
    for (const key of keyed.get(node) ?? []) needed = Math.max(needed, output(key.from) - (arrival(node) + key.offset));
    walking.delete(`lead:${node}`);
    leads.set(node, needed);
    return needed;
  };
  const delays = new Map<string, number>();
  for (const edge of edges) delays.set(edge.id, arrival(edge.to) - output(edge.from));
  for (const key of keys) delays.set(key.id, arrival(key.to) + lead(key.to) + key.offset - output(key.from));
  const total = arrival(null);
  for (const node of keyed.keys()) lead(node);
  return { delays, total, leads: new Map([...leads].filter(([, samples]) => samples > 0)) };
}
