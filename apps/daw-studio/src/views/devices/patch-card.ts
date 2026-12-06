// Device cards of a patch: the track's patch instrument and a rack insert. Each shows the parameters it exposes as knobs and an open control;
// opening unfolds the wiring view under the devices row (option B "expand in place"): the chain and the output card stay above it.
import { cell, effect } from "@audiorective/core";
import { rackSlot, type EffectSlot, type ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { settings } from "../../settings";
import { starterInsert, starterInstrument } from "../../patch/modules";
import { mountControl } from "./controls";
import { effectLabel, selectedInsert } from "./effects";
import { openModuleMenu, mountPatchView, patchDevice, patchStateOf, type PatchTarget } from "./patch-view";

/** The patch whose wiring view is open under the devices row (page state, not saved). */
export const openPatch = cell<PatchTarget | null>(null);
export const samePatch = (a: PatchTarget | null, b: PatchTarget | null) => !!a && !!b && a.trackId === b.trackId && a.slotId === b.slotId;

const trackOf = (app: App, trackId: string): ProjectTrack | undefined => app.project.tracks.find((item) => item.id === trackId);

function unit(unitName: string | undefined, v: number): string {
  if (unitName === "Hz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${v < 10 ? v.toFixed(2) : Math.round(v)} Hz`;
  if (unitName === "s") return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (unitName === "dB") return `${v.toFixed(1)} dB`;
  if (unitName === "cent") return `${Math.round(v)} ct`;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** The knobs of a patch's exposed parameters (the rows `setDeviceParameter` takes), plus the effect's own `wet` for an insert. */
function exposedKnobs(app: App, target: PatchTarget, d: ReturnType<typeof disposer>): HTMLElement {
  const grid = h("div", { class: "dv-params", "data-role": "patch-params" });
  const device = patchDevice(target);
  const project = app.project;
  const state = patchStateOf(app, target);
  const rows = [
    ...(target.slotId === undefined ? [] : [{ id: "wet", name: t("devices.param.wet"), min: 0, max: 1, default: 1, value: 1, unit: "normalized" }]),
    ...(state?.parameters ?? []),
  ];
  grid.style.gridTemplateColumns = `repeat(${Math.min(3, Math.max(1, rows.length))}, 56px)`;
  if (!rows.length) {
    grid.style.display = "block";
    grid.append(h("div", { class: "dv-empty", text: t("devices.patch.noneExposed") }));
  }
  for (const row of rows) {
    const host = h("div", { class: "dv-knob", "data-param": row.id });
    grid.append(h("div", { class: "dv-pwrap" }, host, h("span", { class: "dv-plabel", text: row.id === "wet" ? t("devices.param.wet") : row.name })));
    const read = () => {
      const current =
        target.slotId === undefined
          ? patchStateOf(app, target)?.parameters.find((r) => r.id === row.id)
          : app.ws.deviceParameters(device).find((r) => r.id === row.id);
      return current?.value ?? row.value;
    };
    const log = row.unit === "Hz" && row.min > 0;
    d.add(
      mountControl(host, app, {
        label: row.name,
        orientation: "rotary",
        min: row.min,
        max: row.max,
        step: row.step ?? (row.max - row.min) / 200,
        scale: log ? "log" : "linear",
        get: read,
        set: (v) => void project.setDeviceParameter(device, row.id, v),
        format: (v) => (row.id === "wet" ? `${Math.round(v * 100)}%` : unit(row.unit, v)),
        undoLabel: t("devices.patch.paramUndo", { module: row.id.split(".")[0]!, param: row.name }),
        reset: row.default,
        midi: { key: `device:${device}:${row.id}`, label: `${row.name}` },
      }),
    );
  }
  return grid;
}

/** The open control and the "N of M exposed" chip every patch card has. */
function openRow(app: App, target: PatchTarget, d: ReturnType<typeof disposer>): HTMLElement {
  const open = h("button", { class: "pill sm dv-patch-open", type: "button", "data-role": "patch-open", "aria-controls": "dv-patch-view" });
  const state = patchStateOf(app, target);
  const total = (state?.patch.modules ?? []).reduce(
    (n, m) =>
      n +
      (app.ws.moduleCatalog.get(m.type)
        ? Object.values(app.ws.moduleCatalog.get(m.type)!.describe().params).filter((p) => p.kind === "number").length
        : 0),
    0,
  );
  const chip = h("button", {
    class: "dv-patch-chip",
    type: "button",
    "data-role": "patch-chip",
    text: t("devices.patch.exposed", { n: state?.parameters.length ?? 0, total }),
    title: t("devices.patch.exposedTitle"),
    onclick: () => {
      openPatch.value = target;
      growDock();
    },
  });
  open.addEventListener("click", () => {
    const closing = samePatch(openPatch.value, target);
    openPatch.value = closing ? null : target;
    if (!closing) growDock();
  });
  d.add(
    effect(() => {
      const on = samePatch(openPatch.value, target);
      open.textContent = on ? t("devices.patch.close") : t("devices.patch.open");
      open.setAttribute("aria-expanded", String(on));
    }),
  );
  return h("div", { class: "dv-patch-row" }, open, chip);
}

/** The instrument card of a MIDI track that plays a patch. */
export function patchInstrumentCard(app: App, track: ProjectTrack, color: string, d: ReturnType<typeof disposer>): HTMLElement {
  const target: PatchTarget = { trackId: track.id };
  const patch = track.patch!;
  const remove = h("button", {
    class: "mx-mini del",
    text: "×",
    title: t("devices.patch.removeInstrument"),
    "aria-label": t("devices.patch.removeInstrument"),
    "data-role": "patch-remove",
    onclick: () => removePatchInstrument(app, track.id),
  });
  const card = h(
    "section",
    { class: "dv-card dv-inst dv-patch-card", "data-role": "patch-instrument", style: `--tc:${color}` },
    h(
      "header",
      {},
      h("strong", { text: t("devices.patch.instrument") }),
      h("span", {
        class: "dv-sub",
        text: t("devices.patch.summary", { voices: patch.voices, modules: patch.patch.modules.length, n: patch.voices }),
      }),
      h("span", { class: "spacer" }),
      remove,
    ),
    exposedKnobs(app, target, d),
    openRow(app, target, d),
  );
  d.add(
    effect(() => {
      card.classList.toggle("sel", samePatch(openPatch.value, target));
    }),
  );
  return card;
}

/** A rack insert's card in the chain; `bypass` and the move and remove buttons are the chain's own, passed in the header. */
export function rackInsertCard(
  app: App,
  track: ProjectTrack,
  slot: Extract<EffectSlot, { type: "rack" }>,
  color: string,
  header: HTMLElement[],
  d: ReturnType<typeof disposer>,
): HTMLElement {
  const target: PatchTarget = { trackId: track.id, slotId: slot.id };
  const card = h(
    "section",
    { class: "dv-card dv-fx dv-patch-card", "data-slot": slot.id, "data-type": "rack", "data-role": "rack-insert", style: `--tc:${color}` },
    h(
      "header",
      {},
      ...header.slice(0, 1),
      h("strong", { text: effectLabel("rack") }),
      h("span", { class: "dv-sub", text: t("devices.fx.rackHint") }),
      h("span", { class: "spacer" }),
      ...header.slice(1),
    ),
    exposedKnobs(app, target, d),
    openRow(app, target, d),
  );
  d.add(
    effect(() => {
      card.classList.toggle("sel", samePatch(openPatch.value, target));
    }),
  );
  return card;
}

/** The expand-in-place area: a bar (what it is, the note, + Module) over the wiring view. */
export function patchEditor(app: App, target: PatchTarget): { el: HTMLElement; dispose: () => void } {
  const d = disposer();
  const track = trackOf(app, target.trackId);
  const name = track?.name ?? "";
  const holder = h("div", { class: "dv-patch-body", id: "dv-patch-view" });
  const add = h("button", {
    class: "pill sm",
    type: "button",
    "data-role": "patch-add-module",
    text: t("devices.patch.addModule"),
    onclick: (e: Event) => openModuleMenu(e.currentTarget as HTMLElement, app, target),
  });
  const el = h(
    "section",
    { class: "dv-patch", "data-role": "patch-editor", style: `--tc:${track ? "var(--accent)" : "var(--muted)"}` },
    h(
      "div",
      { class: "dv-patch-bar" },
      h("strong", {
        text: target.slotId === undefined ? t("devices.patch.editor.instrument", { track: name }) : t("devices.patch.editor.insert", { track: name }),
      }),
      h("span", {
        class: "dv-sub",
        text: target.slotId === undefined ? t("devices.patch.editor.instrumentNote") : t("devices.patch.editor.insertNote"),
      }),
      h("span", { class: "spacer" }),
      add,
      h("span", { class: "dv-sub", text: t("devices.patch.editor.undoNote") }),
    ),
    holder,
  );
  d.add(mountPatchView(holder, app, target));
  return { el, dispose: d.run };
}

// ---- adding and removing

export function addRackInsert(app: App, trackId: string): void {
  const track = trackOf(app, trackId);
  if (!track) return;
  const taken = new Set(track.effects.map((e) => e.id));
  let n = 1;
  while (taken.has(`rack${n}`)) n++;
  const id = `rack${n}`;
  app.project.edit(
    t("devices.patch.undo.addRack"),
    () => {
      app.project.setTrackEffects(trackId, [...track.effects, rackSlot({ id, patch: starterInsert.patch })]);
      for (const ref of starterInsert.exposed) app.ws.exposePatchParameter({ trackId, slotId: id }, ref);
    },
    { author: app.author },
  );
  selectedInsert.value = { trackId, slotId: id };
  openPatch.value = { trackId, slotId: id };
  growDock();
}

export function addPatchInstrument(app: App, trackId: string): void {
  app.project.edit(
    t("devices.patch.undo.addInstrument"),
    () => {
      app.project.setTrackPatch(trackId, { patch: starterInstrument.patch, voices: 8 });
      for (const ref of starterInstrument.exposed) app.ws.exposePatchParameter({ trackId }, ref);
    },
    { author: app.author },
  );
  openPatch.value = { trackId };
  growDock();
}

export function removePatchInstrument(app: App, trackId: string): void {
  if (samePatch(openPatch.value, { trackId })) openPatch.value = null;
  app.project.edit(t("devices.patch.undo.removeInstrument"), () => app.project.setTrackPatch(trackId, null), { author: app.author });
}

/** Opening the wiring view wants room under the devices row: raise the dock to a height it fits in, unless the person already made it taller. */
export const PATCH_DOCK_HEIGHT = 560;
export function growDock(): void {
  if (settings.dockHeight.value < PATCH_DOCK_HEIGHT) settings.dockHeight.value = PATCH_DOCK_HEIGHT;
}
