import type { Catalog } from "@audiorective/core";
import { checkCable, descriptionsOf, paramProblem } from "./check";
import { appCopy, isModuleId, splitRef, type AppData, type Cable, type ParamRef, type ParamValue, type Patch, type RackVerdict } from "./patch";

/** What `setApp` changes the app data of: a module by id, a cable by its ends, or the patch itself. */
export type AppTarget =
  | {
      /** The id of the module. */
      module: string;
    }
  | {
      /** The cable, by its two ends. */
      cable: Pick<Cable, "from" | "to">;
    }
  | {
      /** The patch itself. */
      patch: true;
    };

/** One edit of a patch, described: what a host receives when a rack's verb is called. */
export type RackEdit =
  | {
      /** A module was added. */
      op: "add";
      /** The new module's id. */
      id: string;
      /** The module's type. */
      type: string;
      /** Its params, in full. */
      params: Record<string, ParamValue>;
      /** Its app data, when `add` was given some. */
      app?: AppData;
    }
  | {
      /** A module was removed. */
      op: "remove";
      /** The removed module's id. */
      id: string;
      /** The cables that went with it. */
      cables: Cable[];
    }
  | {
      /** A cable was patched. */
      op: "connect";
      /** The new cable. */
      cable: Cable;
    }
  | {
      /** A cable was pulled. */
      op: "disconnect";
      /** The removed cable. */
      cable: Cable;
    }
  | {
      /** A param was set. */
      op: "setParam";
      /** The module's id. */
      module: string;
      /** The param's name. */
      param: string;
      /** The new value. */
      value: ParamValue;
    }
  | {
      /** App data was set on the patch, a module or a cable. */
      op: "setApp";
      /** What it was set on. */
      target: AppTarget;
      /** The new app data; undefined when it was removed. */
      app: AppData | undefined;
    }
  | {
      /** A module was moved on the canvas. */
      op: "move";
      /** The module's id. */
      id: string;
      /** Its new x, in pixels. */
      x: number;
      /** Its new y, in pixels. */
      y: number;
    };

/** The result of a pure edit: the patch after it and what happened, or the reason for the refusal. */
export type EditResult<T = unknown> = ({ ok: true; patch: Patch; edit: RackEdit } & T) | Exclude<RackVerdict, { ok: true }>;

/** Options of `rackEdits`. */
export interface RackEditsOptions {
  /** Names a module added without an id (default: the type and the first free number, such as `vco1`). The name it returns must be free. */
  newId?: (type: string, patch: Patch) => string;
}

/** The edits of a catalog, as functions of patch data: each takes a patch and returns the next one (or the refusal) and changes nothing. */
export interface RackEdits {
  /** Dry run of a cable, as `Rack.check` answers it. */
  check(patch: Patch, cable: Cable): RackVerdict;
  /** Adds a module of `type`. Its id is `options.id` or the first free `type` + number; `params` are checked against the type. The new module's params are stated in full (the type's defaults under the ones given). */
  add(
    patch: Patch,
    type: string,
    options?: { id?: string; params?: Record<string, ParamValue>; x?: number; y?: number; app?: AppData },
  ): EditResult<{ id: string }>;
  /** Removes a module and every cable that touches it (and its place on the canvas). */
  remove(patch: Patch, id: string): EditResult;
  /** Adds a cable after the same checks as `check`; the cable's `depth` and `app` come with it. */
  connect(patch: Patch, cable: Cable): EditResult;
  /** Removes the cable with this `from` and `to`. */
  disconnect(patch: Patch, cable: Pick<Cable, "from" | "to">): EditResult;
  /** Sets one param; refuses a value outside the param's range (nothing is clamped). */
  setParam(patch: Patch, ref: ParamRef, value: ParamValue): EditResult;
  /** Puts a module at `x`, `y` on the canvas (finite pixels); the sound does not change. */
  move(patch: Patch, id: string, x: number, y: number): EditResult;
  /** Replaces the app data of a module, a cable or the patch with `app` (a JSON object; undefined removes it); the sound does not change. */
  setApp(patch: Patch, target: AppTarget, app: AppData | undefined): EditResult;
}

const refusal = (reason: Exclude<RackVerdict, { ok: true }>["reason"], message: string) =>
  ({ ok: false, reason, message }) as Exclude<RackVerdict, { ok: true }>;

/**
 * The edits of a rack as pure functions over patch data, for a host that owns the patch (a DAW track, an app's own store): apply the returned `patch` and the rack that follows it
 * does the rest. `createRack` uses these same functions, so a hosted rack and a standalone one refuse alike.
 */
export function rackEdits(catalog: Catalog, settings: RackEditsOptions = {}): RackEdits {
  const d = descriptionsOf(catalog);
  const withModule = (patch: Patch, id: string, change: (params: Record<string, ParamValue>) => Record<string, ParamValue>): Patch => ({
    ...patch,
    modules: patch.modules.map((m) => (m.id === id ? { ...m, params: change({ ...m.params }) } : m)),
  });
  return {
    check: (patch, cable) => checkCable(patch, catalog, cable),
    add(patch, type, options = {}) {
      const desc = d.get(type);
      if (!desc) return refusal("unknown-type", `There is no module type "${type}"; the types are: ${catalog.types.map((t) => t.type).join(", ")}.`);
      let id = options.id ?? settings.newId?.(type, patch);
      if (id === undefined) {
        let n = 1;
        while (patch.modules.some((m) => m.id === `${type}${n}`)) n++;
        id = `${type}${n}`;
      } else if (!isModuleId(id)) return refusal("id", `A module id is a non-empty string with no dot and no whitespace; got ${JSON.stringify(id)}.`);
      else if (patch.modules.some((m) => m.id === id)) return refusal("duplicate", `There is already a module "${id}".`);
      const params: Record<string, ParamValue> = Object.fromEntries(Object.entries(desc.params).map(([k, p]) => [k, p.default]));
      for (const [k, v] of Object.entries(options.params ?? {})) {
        if (!Object.prototype.hasOwnProperty.call(desc.params, k))
          return refusal("unknown-param", `${desc.title} has no param "${k}"; its params are: ${Object.keys(desc.params).join(", ") || "none"}.`);
        const problem = paramProblem(id, k, desc.params[k], v);
        if (problem) return refusal("range", problem);
        params[k] = v;
      }
      let app: AppData | undefined;
      if (options.app !== undefined) {
        const copy = appCopy(options.app, "app");
        if (!copy.ok) return refusal("range", `A module's app data is a JSON object; ${copy.message}`);
        app = copy.value;
      }
      const at = options.x !== undefined || options.y !== undefined ? { x: options.x ?? 0, y: options.y ?? 0 } : undefined;
      if (at && (!Number.isFinite(at.x) || !Number.isFinite(at.y)))
        return refusal("range", `A module's place is two finite numbers; got ${at.x}, ${at.y}.`);
      return {
        ok: true,
        id,
        patch: {
          ...patch,
          modules: [...patch.modules, { id, type, params, ...(app ? { app } : {}) }],
          ...(at ? { layout: { ...patch.layout, [id]: at } } : {}),
        },
        edit: { op: "add", id, type, params, ...(app ? { app } : {}) },
      };
    },
    remove(patch, id) {
      if (!patch.modules.some((m) => m.id === id))
        return refusal(
          "unknown-module",
          `There is no module "${id}"; the modules are: ${patch.modules.map((m) => `${m.id} (${m.type})`).join(", ") || "none"}.`,
        );
      const touches = (c: Cable) => splitRef(c.from)?.module === id || splitRef(c.to)?.module === id;
      const { [id]: _gone, ...layout } = patch.layout ?? {};
      return {
        ok: true,
        patch: {
          ...patch,
          modules: patch.modules.filter((m) => m.id !== id),
          cables: patch.cables.filter((c) => !touches(c)),
          ...(patch.layout ? { layout } : {}),
        },
        edit: { op: "remove", id, cables: patch.cables.filter(touches) },
      };
    },
    connect(patch, cable) {
      const verdict = checkCable(patch, catalog, cable);
      if (!verdict.ok) return verdict;
      const clean: Cable = { from: cable.from, to: cable.to, ...(cable.depth !== undefined ? { depth: cable.depth } : {}) };
      if (clean.depth !== undefined && !Number.isFinite(clean.depth))
        return refusal("range", `A cable's depth is a finite number; got ${clean.depth}.`);
      if (cable.app !== undefined) {
        const copy = appCopy(cable.app, "app");
        if (!copy.ok) return refusal("range", `A cable's app data is a JSON object; ${copy.message}`);
        clean.app = copy.value;
      }
      return { ok: true, patch: { ...patch, cables: [...patch.cables, clean] }, edit: { op: "connect", cable: clean } };
    },
    disconnect(patch, cable) {
      const found = patch.cables.find((c) => c.from === cable.from && c.to === cable.to);
      if (!found)
        return refusal(
          "unknown-cable",
          `There is no cable from ${cable.from} to ${cable.to}; the cables are: ${patch.cables.map((c) => `${c.from} -> ${c.to}`).join(", ") || "none"}.`,
        );
      return { ok: true, patch: { ...patch, cables: patch.cables.filter((c) => c !== found) }, edit: { op: "disconnect", cable: found } };
    },
    setParam(patch, ref, value) {
      const at = splitRef(ref);
      if (!at) return refusal("unknown-param", `"${ref}" is not a param reference; write "moduleId.paramName", such as "vcf1.cutoff".`);
      const m = patch.modules.find((x) => x.id === at.module);
      if (!m)
        return refusal(
          "unknown-module",
          `There is no module "${at.module}"; the modules are: ${patch.modules.map((x) => `${x.id} (${x.type})`).join(", ") || "none"}.`,
        );
      const desc = d.get(m.type);
      if (!desc) return refusal("unknown-type", `Module "${m.id}" has type "${m.type}", which the catalog does not have.`);
      if (!Object.prototype.hasOwnProperty.call(desc.params, at.name))
        return refusal(
          "unknown-param",
          `${desc.title} "${m.id}" has no param "${at.name}"; its params are: ${Object.keys(desc.params).join(", ") || "none"}.`,
        );
      const problem = paramProblem(m.id, at.name, desc.params[at.name], value);
      if (problem) return refusal("range", problem);
      return {
        ok: true,
        patch: withModule(patch, m.id, (params) => ({ ...params, [at.name]: value })),
        edit: { op: "setParam", module: m.id, param: at.name, value },
      };
    },
    setApp(patch, target, app) {
      let copy: AppData | undefined;
      if (app !== undefined) {
        const checked = appCopy(app, "app");
        if (!checked.ok) return refusal("range", `App data is a JSON object; ${checked.message}`);
        copy = checked.value;
      }
      const put = <T extends { app?: AppData }>(item: T): T => {
        const { app: _old, ...rest } = item;
        return (copy ? { ...rest, app: copy } : rest) as T;
      };
      if ("module" in target) {
        if (!patch.modules.some((m) => m.id === target.module))
          return refusal(
            "unknown-module",
            `There is no module "${target.module}"; the modules are: ${patch.modules.map((m) => m.id).join(", ") || "none"}.`,
          );
        return {
          ok: true,
          patch: { ...patch, modules: patch.modules.map((m) => (m.id === target.module ? put(m) : m)) },
          edit: { op: "setApp", target, app: copy },
        };
      }
      if ("cable" in target) {
        const found = patch.cables.find((c) => c.from === target.cable.from && c.to === target.cable.to);
        if (!found)
          return refusal(
            "unknown-cable",
            `There is no cable from ${target.cable.from} to ${target.cable.to}; the cables are: ${patch.cables.map((c) => `${c.from} -> ${c.to}`).join(", ") || "none"}.`,
          );
        return {
          ok: true,
          patch: { ...patch, cables: patch.cables.map((c) => (c === found ? put(c) : c)) },
          edit: { op: "setApp", target, app: copy },
        };
      }
      return { ok: true, patch: put(patch), edit: { op: "setApp", target, app: copy } };
    },
    move(patch, id, x, y) {
      if (!patch.modules.some((m) => m.id === id))
        return refusal("unknown-module", `There is no module "${id}"; the modules are: ${patch.modules.map((m) => m.id).join(", ") || "none"}.`);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return refusal("range", `A module's place is two finite numbers; got ${x}, ${y}.`);
      return { ok: true, patch: { ...patch, layout: { ...patch.layout, [id]: { x, y } } }, edit: { op: "move", id, x, y } };
    },
  };
}
