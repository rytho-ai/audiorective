/** The value of a param in a patch: a number, a choice or a toggle. */
export type ParamValue = number | string | boolean;

/** `"moduleId.jackName"`, such as `"vco1.saw"`. A module id has no dot and no whitespace. */
export type JackRef = `${string}.${string}`;
/** `"moduleId.paramName"`, such as `"vcf1.cutoff"`. A jack and a param can share a name (`cutoff` is both); the place a reference is used says which it is. */
export type ParamRef = `${string}.${string}`;

/** One cable: from an output jack to an input jack. */
export interface Cable {
  /** The output jack the cable leaves. */
  from: JackRef;
  /** The input jack it ends on. */
  to: JackRef;
  /** A gain on the cable, default 1: 0.5 halves the signal, a negative number inverts it. A cable into a control input moves its param by the jack's own depth times this. */
  depth?: number;
}

/** One module of a patch. */
export interface PatchModule {
  /** Names the module in cables, in verdicts and in saved data; unique in the patch. */
  id: string;
  /** The `type` of a module type in the catalog. */
  type: string;
  /** The params the patch states, by name. A param left out has the module type's default. */
  params?: Record<string, ParamValue>;
}

/** Where a module sits on a canvas, in pixels from the canvas origin: the top-left corner of its panel. */
export interface Position {
  /** Pixels to the right of the origin. */
  x: number;
  /** Pixels below the origin. */
  y: number;
}

/** A patch: the modules, their params and the cables between their jacks, as plain JSON. It is the complete saved state of a rack. */
export interface Patch {
  /** The version of this shape. */
  version: 1;
  /** The modules, in the order they were added. */
  modules: PatchModule[];
  /** The cables. Order does not matter for sound; it decides which of two cables that cannot both exist is the one reported. */
  cables: Cable[];
  /**
   * Where each module sits on an editor's canvas, by module id. Optional and never part of the sound: a patch made in code or by an agent has none, and `layoutPatch` fills the missing
   * positions. Positions of modules the patch does not have are dropped by `validatePatch`.
   */
  layout?: Record<string, Position>;
}

/** The version of the patch shape that `validatePatch` reads. */
export const PATCH_VERSION = 1;

/** An empty patch. */
export const emptyPatch = (): Patch => ({ version: PATCH_VERSION, modules: [], cables: [] });

/** Why a rack or an edit refused something, and what to do about it. The `loop` verdict names the modules by id. */
export type RackVerdict =
  | { ok: true }
  | {
      ok: false;
      /** The cable closes a loop in which no module path delays. */
      reason: "delay-free-loop";
      message: string;
      /** The ids of the modules on the loop, in order, starting at the module the cable leaves. */
      modules: string[];
    }
  | {
      ok: false;
      reason: RefusalReason;
      message: string;
    };

/** The reasons other than a loop. */
export type RefusalReason =
  | "unknown-module"
  | "unknown-type"
  | "unknown-jack"
  | "unknown-param"
  | "unknown-cable"
  | "direction"
  | "voices"
  | "duplicate"
  | "range"
  | "id"
  | "refused";

/** What a patch is wrong about, from `validatePatch` and `checkPatch`. */
export interface PatchProblem {
  /** The module the problem is about, when it is about one. */
  module?: string;
  /** The param, when it is about one. */
  param?: string;
  /** The cable, when it is about one. */
  cable?: Cable;
  reason: RefusalReason | "delay-free-loop" | "shape";
  /** What is wrong and how to fix it. */
  message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const REF = /^[^.\s]+\.[^.\s]+$/;
const ID = /^[^.\s]+$/;

/** True for a string that can be a module id (not empty, no dot, no whitespace). */
export const isModuleId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

/** Splits `"module.thing"` at its dot, or returns undefined when it is not one. */
export function splitRef(ref: unknown): { module: string; name: string } | undefined {
  if (typeof ref !== "string" || !REF.test(ref)) return undefined;
  const at = ref.indexOf(".");
  return { module: ref.slice(0, at), name: ref.slice(at + 1) };
}

/**
 * Checks that a value read from outside (a file, a message, an agent) has the shape of a patch, and returns a clean copy or every thing that is wrong, each naming
 * where. It knows nothing of the catalog: types, params, jacks and loops are `checkPatch`'s.
 */
export function validatePatch(raw: unknown): { ok: true; patch: Patch } | { ok: false; problems: PatchProblem[] } {
  const problems: PatchProblem[] = [];
  const bad = (message: string, extra: Partial<PatchProblem> = {}) => problems.push({ reason: "shape", message, ...extra });
  if (!isObject(raw)) return { ok: false, problems: [{ reason: "shape", message: "A patch is an object with `version`, `modules` and `cables`." }] };
  if (raw.version !== PATCH_VERSION)
    bad(
      typeof raw.version === "number" && raw.version > PATCH_VERSION
        ? `The patch has version ${raw.version}, newer than this library reads (${PATCH_VERSION}).`
        : `The patch needs \`version: ${PATCH_VERSION}\`; found ${JSON.stringify(raw.version ?? null)}.`,
    );
  const modules: PatchModule[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(raw.modules)) bad("`modules` must be an array.");
  else
    raw.modules.forEach((m: unknown, i) => {
      if (!isObject(m)) return bad(`modules[${i}] must be an object with an \`id\` and a \`type\`.`);
      if (!isModuleId(m.id))
        return bad(`modules[${i}].id must be a non-empty string with no dot and no whitespace; found ${JSON.stringify(m.id ?? null)}.`);
      if (seen.has(m.id)) return bad(`Two modules have the id "${m.id}"; ids must be unique.`, { module: m.id });
      seen.add(m.id);
      if (typeof m.type !== "string" || m.type === "") return bad(`Module "${m.id}" needs a \`type\` string.`, { module: m.id });
      const out: PatchModule = { id: m.id, type: m.type };
      if (m.params !== undefined) {
        if (!isObject(m.params)) return bad(`Module "${m.id}": \`params\` must be an object of param values.`, { module: m.id });
        const params: Record<string, ParamValue> = {};
        for (const [k, v] of Object.entries(m.params)) {
          if (typeof v === "number" ? !Number.isFinite(v) : typeof v !== "string" && typeof v !== "boolean")
            bad(`Module "${m.id}": param "${k}" must be a finite number, a string or a boolean; found ${JSON.stringify(v)}.`, {
              module: m.id,
              param: k,
            });
          else params[k] = v as ParamValue;
        }
        out.params = params;
      }
      modules.push(out);
    });
  const cables: Cable[] = [];
  if (!Array.isArray(raw.cables)) bad("`cables` must be an array.");
  else
    raw.cables.forEach((c: unknown, i) => {
      if (!isObject(c)) return bad(`cables[${i}] must be an object with \`from\` and \`to\`.`);
      for (const end of ["from", "to"] as const)
        if (!splitRef(c[end]))
          return bad(`cables[${i}].${end} must be "moduleId.jackName", such as "vco1.saw"; found ${JSON.stringify(c[end] ?? null)}.`);
      if (c.depth !== undefined && (typeof c.depth !== "number" || !Number.isFinite(c.depth)))
        return bad(`cables[${i}].depth must be a finite number; found ${JSON.stringify(c.depth)}.`);
      cables.push({ from: c.from as JackRef, to: c.to as JackRef, ...(c.depth !== undefined ? { depth: c.depth as number } : {}) });
    });
  let layout: Record<string, Position> | undefined;
  if (raw.layout !== undefined) {
    if (!isObject(raw.layout)) bad("`layout` must be an object of module id to { x, y }.");
    else {
      layout = {};
      for (const [id, at] of Object.entries(raw.layout)) {
        if (!isObject(at) || typeof at.x !== "number" || typeof at.y !== "number" || !Number.isFinite(at.x) || !Number.isFinite(at.y))
          bad(`layout["${id}"] must be { x, y } with finite numbers; found ${JSON.stringify(at ?? null)}.`, { module: id });
        else if (seen.has(id)) layout[id] = { x: at.x, y: at.y };
      }
    }
  }
  return problems.length ? { ok: false, problems } : { ok: true, patch: { version: PATCH_VERSION, modules, cables, ...(layout ? { layout } : {}) } };
}
