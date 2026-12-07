import type { Catalog, ModuleDescription } from "@audiorective/core";
import { splitRef, type Patch, type Position } from "./patch";

/** The width of a module panel, in pixels, that `layoutPatch` spaces columns by. */
export const PANEL_WIDTH = 212;
/** The height of a panel's title bar. */
const TITLE = 26;
/** The height of one row of jacks. */
const ROW = 18;
/** The most number params a panel shows as knobs. */
const KNOBS = 4;
const GAP_X = 22;
const GAP_Y = 24;

/** The height `layoutPatch` assumes for a panel: the title, a row per jack pair, a row of up to four knobs per four and a select for a choice param. */
export function panelHeight(description: ModuleDescription | undefined): number {
  if (!description) return TITLE + 40;
  const ins = Object.values(description.jacks).filter((j) => j.direction === "in").length;
  const outs = Object.values(description.jacks).filter((j) => j.direction === "out").length;
  const params = Object.values(description.params);
  const knobs = Math.min(KNOBS, params.filter((p) => p.kind === "number").length);
  return TITLE + 12 + Math.max(ins, outs, 1) * ROW + (knobs ? Math.ceil(knobs / 4) * 68 + 9 : 0) + (params.some((p) => p.kind === "choice") ? 32 : 0);
}

/**
 * Where every module of `patch` sits: the positions the patch states, and for each module without one a place in a column by signal flow (a module nothing is patched into is in the first
 * column, any other one column right of the deepest module that feeds it), stacked down the column. A pure function of the patch and the catalog, so the same patch is laid out the same way
 * every time; it never writes the patch.
 */
export function layoutPatch(patch: Patch, catalog: Catalog): Record<string, Position> {
  const ids = new Set(patch.modules.map((m) => m.id));
  const column = new Map(patch.modules.map((m) => [m.id, 0]));
  const edges = patch.cables.flatMap((c) => {
    const from = splitRef(c.from)?.module;
    const to = splitRef(c.to)?.module;
    return from && to && from !== to && ids.has(from) && ids.has(to) ? [[from, to] as const] : [];
  });
  for (let pass = 0; pass < patch.modules.length; pass++) {
    let moved = false;
    for (const [from, to] of edges) {
      if (column.get(to)! < column.get(from)! + 1 && column.get(from)! < patch.modules.length) {
        column.set(to, column.get(from)! + 1);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const result: Record<string, Position> = {};
  const bottom = new Map<number, number>();
  for (const m of patch.modules) {
    const stated = patch.layout?.[m.id];
    if (stated) result[m.id] = stated;
  }
  for (const m of patch.modules) {
    if (result[m.id]) continue;
    const col = column.get(m.id)!;
    const x = 12 + col * (PANEL_WIDTH + 2 * GAP_X);
    const y = bottom.get(col) ?? 12;
    result[m.id] = { x, y };
    bottom.set(col, y + panelHeight(catalog.get(m.type)?.describe()) + GAP_Y);
  }
  return result;
}
