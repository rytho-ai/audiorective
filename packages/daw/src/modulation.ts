/** Pure modulation data of a track: the modulators that run beside its effect chain and the routes that move effect parameters. Loads in Node without Web Audio. */
import { emptyPatch, splitRef, validatePatch, type Patch } from "@audiorective/rack";
import { effectSlotParameters, isEffectLaneParameter } from "./device-parameters";
import type { EffectSlot } from "./effect-preset";
import { freezeJson } from "./extensions";

/** The biggest magnitude of a route's depth: four times the half range of its parameter, so a signal of 1 sweeps the parameter four times over. */
export const MAX_ROUTE_DEPTH = 4;

/**
 * One route of a track's modulation: the output jack `from` (`"moduleId.jackName"` of a modulator) moves the effect parameter `to` (`"effectId.parameterId"`; the parameter ID is the one
 * `effectSlotParameters` lists, so a rack insert's exposed parameter is `"fx1.vcf1.cutoff"` and an EQ band `"eq1.band0.gain"`). `depth` says how far a signal of +1 moves it, as a share of half the
 * parameter's range: 1 sweeps the whole range from its middle, 0.25 a quarter of it, a negative depth inverts the signal. The route never writes the parameter's value: the parameter keeps its
 * base (the song's value, the knob, an automation lane) and the route adds to what is heard.
 */
export type ModulationRoute = Readonly<{
  /** The modulator's output jack, `"moduleId.jackName"`. */
  from: string;
  /** The effect parameter it moves, `"effectId.parameterId"`. */
  to: string;
  /** Share of half the parameter's range a signal of +1 adds, `-4` to `4`. */
  depth: number;
}>;

/**
 * What a track saves of its modulation: `patch` holds the modulators (modules of the app's catalog, such as a synth `Lfo` or `Env`, or the Workspace's `song-clock`) with their params and the
 * cables between them (a `song-clock` clock into an `Lfo`'s `clock` jack), and `routes` the cables from their output jacks to effect parameters. Frozen.
 */
export type TrackModulation = Readonly<{
  /** The modulators and the cables between them. */
  patch: Patch;
  /** The routes to effect parameters, in the order they were added. */
  routes: readonly ModulationRoute[];
}>;

/** A track with no modulators. */
export const noModulation: TrackModulation = Object.freeze({ patch: Object.freeze(emptyPatch()) as Patch, routes: Object.freeze([]) });

/** The effect slot and parameter a route's `to` names, or `undefined` when no slot of `effects` has an ID that starts it (slot IDs may hold dots; the longest match wins). */
export function splitRouteTarget(
  to: string,
  effects: readonly Pick<EffectSlot, "id">[],
): Readonly<{ slotId: string; parameterId: string }> | undefined {
  let found: string | undefined;
  for (const { id } of effects)
    if (to.startsWith(`${id}.`) && to.length > id.length + 1 && (found === undefined || id.length > found.length)) found = id;
  return found === undefined ? undefined : { slotId: found, parameterId: to.slice(found.length + 1) };
}

/** Whether `to` names a parameter of `effects` that a route can move: a number the effect lists (not a switch, not a reverb's `decay`). */
export function routeTargetProblem(to: string, effects: readonly EffectSlot[]): string | undefined {
  const at = splitRouteTarget(to, effects);
  if (!at)
    return `"${to}" does not name an effect parameter; write "effectId.parameterId" for an effect of the track (${effects.map(({ id }) => id).join(", ") || "it has none"}).`;
  const slot = effects.find(({ id }) => id === at.slotId)!;
  const rows = effectSlotParameters(slot);
  const row = rows.find(({ id }) => id === at.parameterId);
  if (!row)
    return `Effect "${slot.id}" has no parameter "${at.parameterId}"; it has ${rows
      .filter(({ id }) => isEffectLaneParameter(slot, id))
      .map(({ id }) => `"${id}"`)
      .join(", ")}.`;
  if (!isEffectLaneParameter(slot, row.id) || row.choices)
    return `Effect "${slot.id}" parameter "${row.id}" is a switch or regenerates the effect when it changes; a modulator cannot move it.`;
  return undefined;
}

/**
 * Checks what a caller or a file hands over as a track's modulation against the track's `effects` and returns a frozen copy, or throws a RangeError naming `what` and the first problem: a patch of the
 * rack's shape; routes that are `{ from, to, depth }` with a `from` whose module the patch has, a `to` naming a movable parameter of one of `effects`, a depth from -4 to 4, and no pair twice.
 * It knows nothing of the module catalog: a modulator of a type the Workspace does not have is reported by the Workspace, not here.
 */
export function normalizeModulation(input: unknown, effects: readonly EffectSlot[], what: string): TrackModulation {
  const raw = input as { patch?: unknown; routes?: unknown } | null;
  if (!raw || typeof raw !== "object") throw new RangeError(`${what} needs { patch, routes }.`);
  const checked = validatePatch(raw.patch ?? emptyPatch());
  if (!checked.ok) throw new RangeError(`${what} has an invalid patch: ${checked.problems[0].message}`);
  if (checked.patch.layout && !Object.keys(checked.patch.layout).length) delete (checked.patch as { layout?: unknown }).layout;
  const routes = raw.routes === undefined ? [] : raw.routes;
  if (!Array.isArray(routes)) throw new RangeError(`${what} needs routes as a list of { from, to, depth }.`);
  const seen = new Set<string>();
  const rows = routes.map((route: unknown, index) => {
    const row = route as { from?: unknown; to?: unknown; depth?: unknown } | null;
    const from = splitRef(row?.from);
    if (!row || !from) throw new RangeError(`${what} route ${index} needs from: "modulatorId.jackName"; found ${JSON.stringify(row?.from ?? null)}.`);
    if (!checked.patch.modules.some((module) => module.id === from.module))
      throw new RangeError(`${what} route ${index} starts at "${row.from}", but the patch has no modulator "${from.module}".`);
    if (typeof row.to !== "string") throw new RangeError(`${what} route ${index} needs to: "effectId.parameterId".`);
    const problem = routeTargetProblem(row.to, effects);
    if (problem) throw new RangeError(`${what} route ${index}: ${problem}`);
    if (typeof row.depth !== "number" || !Number.isFinite(row.depth) || Math.abs(row.depth) > MAX_ROUTE_DEPTH)
      throw new RangeError(
        `${what} route ${index} depth must be a number from -${MAX_ROUTE_DEPTH} to ${MAX_ROUTE_DEPTH}; found ${JSON.stringify(row.depth ?? null)}.`,
      );
    const key = `${row.from}\u0000${row.to}`;
    if (seen.has(key)) throw new RangeError(`${what} has the route ${row.from} -> ${row.to} twice.`);
    seen.add(key);
    return Object.freeze({ from: row.from as string, to: row.to, depth: row.depth });
  });
  return Object.freeze({
    patch: freezeJson(checked.patch, `${what} patch`) as unknown as Patch,
    routes: Object.freeze(rows),
  });
}

/**
 * `modulation` as it stands once the track's effects are `effects`: a route whose effect or parameter is gone is dropped (a parameter that stopped being movable, such as a rack insert's exposed
 * parameter that was removed, goes with it). Returns `modulation` itself when nothing changes.
 */
export function modulationAfterEffects(modulation: TrackModulation, effects: readonly EffectSlot[]): TrackModulation {
  const routes = modulation.routes.filter(({ to }) => routeTargetProblem(to, effects) === undefined);
  return routes.length === modulation.routes.length ? modulation : Object.freeze({ patch: modulation.patch, routes: Object.freeze(routes) });
}

/**
 * `modulation` with the patch replaced by `patch` (what a hosted rack's edit gives): a route that starts at a modulator the new patch no longer has is dropped with it.
 * Throws like `normalizeModulation` for an invalid patch.
 */
export function modulationWithPatch(modulation: TrackModulation, patch: unknown, what: string): TrackModulation {
  const checked = validatePatch(patch);
  if (!checked.ok) throw new RangeError(`${what} has an invalid patch: ${checked.problems[0].message}`);
  const ids = new Set(checked.patch.modules.map((module) => module.id));
  const routes = modulation.routes.filter(({ from }) => ids.has(splitRef(from)?.module ?? ""));
  if (checked.patch.layout && !Object.keys(checked.patch.layout).length) delete (checked.patch as { layout?: unknown }).layout;
  return Object.freeze({
    patch: freezeJson(checked.patch, `${what} patch`) as unknown as Patch,
    routes: routes.length === modulation.routes.length ? modulation.routes : Object.freeze(routes),
  });
}
