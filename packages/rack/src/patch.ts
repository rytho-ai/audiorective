/** The value of a param in a patch: a number, a choice or a toggle. */
export type ParamValue = number | string | boolean;

/** JSON data: what an app may keep in a patch's `app` fields. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
/** An app's own data on a patch, a module or a cable: a JSON object (an app names its keys, such as `{ color: "#e8a33d" }`). The engine never reads it. */
export type AppData = { [key: string]: JsonValue };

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
  /** The app's own data on this cable (its colour, a label): JSON, kept with the cable by every edit and never read by the rack. See `Patch.app`. */
  app?: AppData;
}

/** One module of a patch. */
export interface PatchModule {
  /** Names the module in cables, in verdicts and in saved data; unique in the patch. */
  id: string;
  /** The `type` of a module type in the catalog. */
  type: string;
  /** The params the patch states, by name. A param left out has the module type's default. */
  params?: Record<string, ParamValue>;
  /** The app's own data on this module (a nickname, a panel colour): JSON, kept by every edit and never read by the rack. See `Patch.app`. */
  app?: AppData;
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
  /**
   * The app's own data, which the patch carries and the engine never reads: cable colours, a title, the settings of an editor. It is a JSON object (`validatePatch` refuses anything that is not
   * plain JSON, and copies it), kept by `validatePatch`, `createRack` (also under a host), `rackEdits`, a DAW's rack insert and patch instrument (saved, undone and redone with the song) and passed through by
   * `rackTools`' `read_patch`. A module and a cable have an `app` of their own; `rack.setApp` changes one. Keep it small and put one key per concern, so two apps that share a patch do not collide.
   */
  app?: AppData;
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

/** The deepest `app` value `validatePatch` accepts: more nesting is refused, which also stops a cycle. */
const MAX_APP_DEPTH = 32;

/**
 * A copy of `value` when it is plain JSON (objects, arrays, strings, finite numbers, booleans, null; no `undefined`, functions, symbols, dates, class instances or cycles), else the reason it is not,
 * naming where. Keys are copied as own properties, so a key such as `__proto__` stays data.
 */
export function jsonCopy(value: unknown, at = "app", depth = 0): { ok: true; value: JsonValue } | { ok: false; message: string } {
  if (value === null || typeof value === "string" || typeof value === "boolean") return { ok: true, value };
  if (typeof value === "number")
    return Number.isFinite(value) ? { ok: true, value } : { ok: false, message: `${at} is ${value}, which JSON cannot hold.` };
  if (depth >= MAX_APP_DEPTH) return { ok: false, message: `${at} is nested more than ${MAX_APP_DEPTH} levels deep (or loops back on itself).` };
  if (Array.isArray(value)) {
    const out: JsonValue[] = [];
    for (let i = 0; i < value.length; i++) {
      const item = jsonCopy(value[i], `${at}[${i}]`, depth + 1);
      if (!item.ok) return item;
      out.push(item.value);
    }
    return { ok: true, value: out };
  }
  if (typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const entries: Array<[string, JsonValue]> = [];
    for (const [k, v] of Object.entries(value)) {
      const item = jsonCopy(v, `${at}.${k}`, depth + 1);
      if (!item.ok) return item;
      entries.push([k, item.value]);
    }
    return { ok: true, value: Object.fromEntries(entries) };
  }
  return {
    ok: false,
    message: `${at} is ${value === undefined ? "undefined" : typeof value === "object" ? "not a plain object" : `a ${typeof value}`}; app data is plain JSON.`,
  };
}

/** `app` as a clean copy, or the problem: it must be a JSON object. */
export function appCopy(value: unknown, at: string): { ok: true; value: AppData } | { ok: false; message: string } {
  if (!isObject(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null))
    return {
      ok: false,
      message: `${at} must be a plain JSON object such as { color: "#e8a33d" }; found ${Array.isArray(value) ? "an array" : typeof value}.`,
    };
  const copy = jsonCopy(value, at);
  return copy.ok ? { ok: true, value: copy.value as AppData } : copy;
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
      if (m.app !== undefined) {
        const app = appCopy(m.app, `modules[${i}].app`);
        if (!app.ok) return bad(`Module "${m.id}": ${app.message}`, { module: m.id });
        out.app = app.value;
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
      let app: AppData | undefined;
      if (c.app !== undefined) {
        const copy = appCopy(c.app, `cables[${i}].app`);
        if (!copy.ok) return bad(copy.message);
        app = copy.value;
      }
      cables.push({
        from: c.from as JackRef,
        to: c.to as JackRef,
        ...(c.depth !== undefined ? { depth: c.depth as number } : {}),
        ...(app ? { app } : {}),
      });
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
  let app: AppData | undefined;
  if (raw.app !== undefined) {
    const copy = appCopy(raw.app, "app");
    if (!copy.ok) bad(copy.message);
    else app = copy.value;
  }
  return problems.length
    ? { ok: false, problems }
    : { ok: true, patch: { version: PATCH_VERSION, modules, cables, ...(layout ? { layout } : {}), ...(app ? { app } : {}) } };
}
