// Modulators of a track's effects, shared by the strip under the device row and by the rings on the effect knobs: what is selected or armed, the route model
// (the Project's `"modulatorId.jack"` to `"effectId.parameterId"` with a depth in half ranges) in the units the panel shows (a share of the whole knob), and the edits.
import { cell } from "@audiorective/core";
import { splitRouteTarget, type ModulationRoute, type ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { toast } from "../../io/toast";
import { t } from "../../i18n";
import { effectLabel, paramName } from "./effects";

/** The modulator waiting for a knob (the 連到… mode), or null. Page state, not saved. */
export const armed = cell<string | null>(null);
/** The route the panel has selected, as `"from>to"`: its depth slider is open and its arc is drawn in the selection colour. */
export const selectedRoute = cell<string | null>(null);
/** True while a handle is dragged onto a knob (the knobs show where it can land). */
export const dragging = cell<string | null>(null);

export const routeKey = (r: Pick<ModulationRoute, "from" | "to">) => `${r.from}>${r.to}`;
/** Share of the whole knob a signal of +1 sweeps, as the panel shows it: the Project's depth counts half ranges. */
export const percent = (depth: number) => Math.round(depth * 50);
export const signed = (depth: number) => `${depth < 0 ? "−" : "+"}${Math.abs(percent(depth))}%`;
/** Whether a modulator output swings above and below its middle (the Lfo's waves) rather than from 0 up (an envelope, a clock). */
export const bipolar = (from: string) => /\.(sin|tri|saw|sqr)$/.test(from);

export const trackOf = (app: App, trackId: string): ProjectTrack | undefined => app.project.tracks.find((x) => x.id === trackId);

/** What the panel calls an effect parameter's knob: the effect's name (numbered when the chain has two of a kind) and the parameter's. */
export function targetLabel(track: ProjectTrack, to: string): string {
  const at = splitRouteTarget(to, track.effects);
  if (!at) return to;
  const slot = track.effects.find((s) => s.id === at.slotId)!;
  const same = track.effects.filter((s) => s.type === slot.type);
  const name = same.length > 1 ? `${effectLabel(slot.type)} ${same.indexOf(slot) + 1}` : effectLabel(slot.type);
  const own = slot.type === "rack" || slot.type === "custom" ? slot.parameters.find((row) => row.id === at.parameterId)?.name : undefined;
  return `${name} · ${own ?? paramName(at.parameterId) ?? at.parameterId}`;
}

/** The jack a modulator's routes leave by now (the wave of an Lfo, the output of a clock): its routes' own, else the type's first choice. */
export function currentJack(track: ProjectTrack, modulatorId: string, type: string): string {
  const own = track.modulation.routes.find((r) => r.from.startsWith(`${modulatorId}.`));
  return own ? own.from.slice(modulatorId.length + 1) : type === "env" ? "env" : type === "song-clock" ? "phase" : "sin";
}

/** One Undo step. A refusal of the Project is shown, not thrown. */
export function edit(app: App, label: string, fn: () => void): boolean {
  try {
    app.project.edit(label, fn, { author: app.author });
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error", 5000);
    return false;
  }
}

/** Routes the modulator `modulatorId` to the knob `slotId.parameterId` (one Undo step) and selects the route; an existing route is only selected. */
export function connectRoute(app: App, trackId: string, modulatorId: string, slotId: string, parameterId: string): void {
  const track = trackOf(app, trackId);
  const module = track?.modulation.patch.modules.find((m) => m.id === modulatorId);
  if (!track || !module) return;
  const from = `${modulatorId}.${currentJack(track, modulatorId, module.type)}`;
  const to = `${slotId}.${parameterId}`;
  const old = track.modulation.routes.find((r) => r.from === from && r.to === to);
  if (old) {
    selectedRoute.value = routeKey(old);
    toast(t("devices.mod.exists", { mod: modulatorId, target: targetLabel(track, to) }), "info");
    return;
  }
  const label = targetLabel(track, to);
  if (
    edit(app, t("devices.mod.undoRoute", { mod: modulatorId, target: label }), () =>
      app.project.addTrackModulationRoute(trackId, { from, to, depth: 1 }),
    )
  ) {
    selectedRoute.value = `${from}>${to}`;
    toast(t("devices.mod.connected", { mod: modulatorId, target: label }), "ok");
  }
}

/** Direct writes while a gesture runs, then one Undo step: the pre-gesture value goes back and the move is recorded as one edit (the studio's gesture rule). */
export function gesture<T>(app: App, label: string, read: () => T, write: (v: T) => void) {
  let before: T | undefined;
  let open = false;
  return {
    move(v: T) {
      if (!open) {
        before = read();
        open = true;
      }
      write(v);
    },
    end() {
      if (!open) return;
      open = false;
      const to = read();
      const from = before as T;
      if (JSON.stringify(to) === JSON.stringify(from)) return;
      write(from);
      edit(app, label, () => write(to));
    },
  };
}

const NS = "http://www.w3.org/2000/svg";
/** An SVG element with attributes. */
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...children: Node[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}
