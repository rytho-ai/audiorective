import { splitRef, type Cable, type JackRef, type Patch, type RackEdit } from "@audiorective/rack";
import { appId, appType, libraryId, libraryType, SPECS, type ModuleType } from "../modules/specs";
import type { CableData, PatchData, PatchStore } from "./patch";

/**
 * The app's patch is a `PatchData` (rows, slots, cable colours, settings, MIDI map: what the case and the files need). The rack package follows the plain `Patch` of
 * `@audiorective/rack`, which has what makes sound: this derives it. Two things differ: MIDI·CV's jack and knob ids are the library's (`pitch`, `ccA`; the app and its files say
 * `voct`, `cca`), and a knob of the global clock takes its value from the settings.
 */
export function toRackPatch(p: Readonly<Pick<PatchData, "modules" | "cables" | "settings">>): Patch {
  const type = new Map(p.modules.map((m) => [m.id, m.type]));
  const ref = (r: { module: string; jack: string }) => `${r.module}.${libraryId(type.get(r.module)!, r.jack)}` as JackRef;
  return {
    version: 1,
    modules: p.modules.map((m) => ({
      id: m.id,
      type: libraryType(m.type),
      params: Object.fromEntries(
        SPECS[m.type].params.map((d) => [libraryId(m.type, d.id), d.global ? (p.settings[d.global] ?? d.default) : (m.values[d.id] ?? d.default)]),
      ),
    })),
    cables: p.cables
      .filter((c) => type.has(c.from.module) && type.has(c.to.module))
      .map((c) => ({ from: ref(c.from), to: ref(c.to), ...(c.depth !== undefined ? { depth: c.depth } : {}) })),
  };
}

/** a cable between two jacks of the app, as the rack names it */
export function toRackCable(
  p: Readonly<Pick<PatchData, "modules">>,
  from: { module: string; jack: string },
  to: { module: string; jack: string },
): Cable {
  const type = (id: string) => p.modules.find((m) => m.id === id)!.type;
  const ref = (r: { module: string; jack: string }) => `${r.module}.${libraryId(type(r.module), r.jack)}` as JackRef;
  return { from: ref(from), to: ref(to) };
}

/** a cable of the app by the jacks a rack cable names (library ids) */
export function cableByRefs(p: Readonly<Pick<PatchData, "modules" | "cables">>, from: JackRef, to: JackRef): CableData | undefined {
  const fromRef = splitRef(from)!;
  const toRef = splitRef(to)!;
  const type = (id: string) => p.modules.find((m) => m.id === id)?.type;
  const same = (r: { module: string; jack: string }, want: { module: string; name: string }) =>
    r.module === want.module && libraryId(type(r.module)!, r.jack) === want.name;
  return p.cables.find((c) => same(c.from, fromRef) && same(c.to, toRef));
}

/** Applies an edit the rack made (an agent's tool call) to the store, as the same named command the mouse uses; a refusal is the store's own reason. */
export function applyRackEdit(store: PatchStore, edit: RackEdit): string | void {
  const done = (r: { ok: boolean; why?: string }) => (r.ok ? undefined : (r.why ?? "refused"));
  const typeOf = (id: string) => store.module(id)?.type as ModuleType;
  const jack = (r: JackRef) => {
    const { module, name } = splitRef(r)!;
    return { module, jack: appId(typeOf(module), name) };
  };
  switch (edit.op) {
    case "add":
      return done(
        store.dispatch({
          type: "addModule",
          moduleType: appType(edit.type),
          id: edit.id,
          // the library's Voices param starts at every voice (16); this rack has 8
          values: Object.fromEntries(
            Object.entries(edit.params).map(([k, v]) => [appId(appType(edit.type), k), k === "voices" ? Math.min(8, v as number) : (v as number)]),
          ),
        }),
      );
    case "remove":
      return done(store.dispatch({ type: "removeModule", id: edit.id }));
    case "connect":
      return done(
        store.dispatch({
          type: "connect",
          from: jack(edit.cable.from),
          to: jack(edit.cable.to),
          ...(edit.cable.depth !== undefined ? { depth: edit.cable.depth } : {}),
        }),
      );
    case "disconnect": {
      const c = cableByRefs(store.patch, edit.cable.from, edit.cable.to);
      return c ? done(store.dispatch({ type: "disconnect", id: c.id })) : "there is no such cable";
    }
    case "setParam":
      return done(
        store.dispatch({ type: "setValue", module: edit.module, param: appId(typeOf(edit.module), edit.param), value: edit.value as number }),
      );
  }
}
