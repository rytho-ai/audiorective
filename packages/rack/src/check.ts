import type { Catalog, ModuleDescription, ParamDescription } from "@audiorective/core";
import { splitRef, type Cable, type ParamValue, type Patch, type PatchProblem, type RackVerdict } from "./patch";

/** The descriptions of a catalog's types, read once. */
export interface Descriptions {
  /** The description of the type with this name, or undefined. */
  get(type: string): ModuleDescription | undefined;
}

const cache = new WeakMap<Catalog, Descriptions>();

/** Reads `describe()` once per type of `catalog`, and once per catalog. */
export function descriptionsOf(catalog: Catalog): Descriptions {
  let found = cache.get(catalog);
  if (!found) {
    const byType = new Map<string, ModuleDescription>();
    for (const t of catalog.types) byType.set(t.type, t.describe());
    found = { get: (type) => byType.get(type) };
    cache.set(catalog, found);
  }
  return found;
}

/** Whether `value` is a legal value of a param, or the reason it is not. */
export function paramProblem(module: string, name: string, spec: ParamDescription | undefined, value: ParamValue): string | undefined {
  if (!spec) return undefined;
  const at = `${module}.${name}`;
  if (spec.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return `${at} is a number param; got ${JSON.stringify(value)}.`;
    if (value < spec.min! || value > spec.max!)
      return `${at} must be from ${spec.min} to ${spec.max}${spec.unit ? ` ${spec.unit}` : ""}; got ${value}. Nothing is clamped.`;
    return undefined;
  }
  if (spec.kind === "choice")
    return typeof value === "string" && spec.choices!.includes(value)
      ? undefined
      : `${at} must be one of ${spec.choices!.join(", ")}; got ${JSON.stringify(value)}.`;
  return typeof value === "boolean" ? undefined : `${at} is a toggle: true or false; got ${JSON.stringify(value)}.`;
}

const jackNames = (d: ModuleDescription, direction?: "in" | "out") =>
  Object.entries(d.jacks)
    .filter(([, j]) => !direction || j.direction === direction)
    .map(([k, j]) => `${k} (${j.direction})`)
    .join(", ");

/**
 * Dry run of one cable against the modules of `patch`, at the level of data: the modules and jacks exist, the cable leaves an output and ends on an input, a `voices` output
 * does not feed a single-signal input, the cable is not already there, and it closes no loop in which every module path is declared delay-free. The rule is the one `defineGraph` runs on
 * live nodes; this needs no engine. `without` leaves a cable out of the question (one being moved).
 */
export function checkCable(patch: Patch, catalog: Catalog, cable: Cable, without?: Cable): RackVerdict {
  const d = descriptionsOf(catalog);
  const refuse = (reason: Exclude<RackVerdict, { ok: true }>["reason"], message: string): RackVerdict =>
    ({ ok: false, reason, message }) as RackVerdict;
  const from = splitRef(cable.from);
  const to = splitRef(cable.to);
  if (!from) return refuse("unknown-jack", `"${cable.from}" is not a jack reference; write "moduleId.jackName", such as "vco1.saw".`);
  if (!to) return refuse("unknown-jack", `"${cable.to}" is not a jack reference; write "moduleId.jackName", such as "vca1.in".`);
  const ends = [from, to].map((r) => {
    const m = patch.modules.find((x) => x.id === r.module);
    return { r, m, desc: m && d.get(m.type) };
  });
  for (const e of ends) {
    if (!e.m)
      return refuse(
        "unknown-module",
        `There is no module "${e.r.module}"; the modules are: ${patch.modules.map((m) => `${m.id} (${m.type})`).join(", ") || "none"}.`,
      );
    if (!e.desc) return refuse("unknown-type", `Module "${e.m.id}" has type "${e.m.type}", which the catalog does not have.`);
    if (!Object.prototype.hasOwnProperty.call(e.desc.jacks, e.r.name))
      return refuse("unknown-jack", `${e.desc.title} "${e.m.id}" has no jack "${e.r.name}"; its jacks are: ${jackNames(e.desc)}.`);
  }
  const [a, b] = ends;
  const ja = a!.desc!.jacks[from.name]!;
  const jb = b!.desc!.jacks[to.name]!;
  if (ja.direction !== "out")
    return refuse(
      "direction",
      `${cable.from} is an input jack; a cable starts at an output jack. Outputs of ${a!.m!.id}: ${jackNames(a!.desc!, "out") || "none"}.`,
    );
  if (jb.direction !== "in")
    return refuse(
      "direction",
      `${cable.to} is an output jack; a cable ends at an input jack. Inputs of ${b!.m!.id}: ${jackNames(b!.desc!, "in") || "none"}.`,
    );
  const others = patch.cables.filter((c) => !(without && c.from === without.from && c.to === without.to));
  if (others.some((c) => c.from === cable.from && c.to === cable.to))
    return refuse("duplicate", `${cable.from} is already connected to ${cable.to}.`);
  if (ja.voices && !jb.voices)
    return refuse(
      "voices",
      `${cable.from} carries one signal per voice and ${cable.to} takes a single signal; fold the voices down first (a VoiceMix module sums them), or use an input that carries voices.`,
    );
  // loop: every hop is a cable or a module path that does not delay; a loop exists when the end of the new cable reaches its start
  const hops = new Map<string, string[]>();
  const hop = (x: string, y: string) => hops.set(x, [...(hops.get(x) ?? []), y]);
  for (const c of others) hop(c.from, c.to);
  for (const m of patch.modules) for (const p of d.get(m.type)?.paths ?? []) if (!p.delays) hop(`${m.id}.${p.from}`, `${m.id}.${p.to}`);
  const seen = new Set<string>();
  const walk = (at: string, path: string[]): string[] | null => {
    if (at === cable.from) return path;
    if (seen.has(at)) return null;
    seen.add(at);
    for (const next of hops.get(at) ?? []) {
      const found = walk(next, [...path, next]);
      if (found) return found;
    }
    return null;
  };
  const way = walk(cable.to, [cable.to]);
  if (!way) return { ok: true };
  const ids = way.map((n) => n.slice(0, n.indexOf("."))).filter((id, i, all) => id !== all[i - 1]);
  const at = Math.max(0, ids.indexOf(from.module));
  const ring = [...ids.slice(at), ...ids.slice(0, at)];
  return {
    ok: false,
    reason: "delay-free-loop",
    modules: ring,
    message: `${cable.from} -> ${cable.to} would close a loop with no delay in it (${[...ring, ring[0]].join(" > ")}). Web Audio cannot run such a loop. A feedback loop needs a module path declared with delays: true, such as an echo.`,
  };
}

/**
 * Everything wrong with a patch, at the level of data and without an engine: unknown types, unknown or out-of-range params, and each cable that cannot exist, in order (a cable
 * is judged against the cables before it, so the one that closes a loop is the one reported). An empty list means every module and cable can be built. This is the check
 * for a saved patch that no engine holds yet.
 */
export function checkPatch(patch: Patch, catalog: Catalog): PatchProblem[] {
  const d = descriptionsOf(catalog);
  const problems: PatchProblem[] = [];
  for (const m of patch.modules) {
    const desc = d.get(m.type);
    if (!desc) {
      problems.push({
        module: m.id,
        reason: "unknown-type",
        message: `Module "${m.id}" has type "${m.type}", which the catalog does not have; its types are: ${catalog.types.map((t) => t.type).join(", ")}.`,
      });
      continue;
    }
    for (const [name, value] of Object.entries(m.params ?? {})) {
      if (!Object.prototype.hasOwnProperty.call(desc.params, name)) {
        problems.push({
          module: m.id,
          param: name,
          reason: "unknown-param",
          message: `${desc.title} "${m.id}" has no param "${name}"; its params are: ${Object.keys(desc.params).join(", ") || "none"}.`,
        });
        continue;
      }
      const message = paramProblem(m.id, name, desc.params[name], value);
      if (message) problems.push({ module: m.id, param: name, reason: "range", message });
    }
  }
  const accepted: Cable[] = [];
  for (const cable of patch.cables) {
    const verdict = checkCable({ ...patch, cables: accepted }, catalog, cable);
    if (verdict.ok) accepted.push(cable);
    else problems.push({ cable, reason: verdict.reason, message: verdict.message });
  }
  return problems;
}
