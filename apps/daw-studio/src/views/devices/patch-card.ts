// Device cards of a patch (a MIDI track's patch instrument and a rack insert): the exposed knobs, a live thumbnail of the patch and the control that opens the editor.
// The editor itself (patch-editor.ts) replaces the arrangement while it is open; the dock, with these cards, stays.
import { effect } from "@audiorective/core";
import { PANEL_WIDTH, layoutPatch, panelHeight } from "@audiorective/rack";
import { rackSlot, type EffectSlot, type ProjectTrack } from "@audiorective/daw/project";
import type { ModuleDescription } from "@audiorective/core";
import type { Patch } from "@audiorective/rack";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { starterInsert, starterInstrument } from "../../patch/modules";
import { effectLabel, selectedInsert } from "./effects";
import { keySection } from "./sidechain";
import { mountDial } from "./patch-dial";
import { mountRings } from "./modulation-knob";
import { describeTypes, formatValue, openPatch, patchDataOf, patchDevice, samePatch, signalOf, silentReason, type PatchTarget } from "./patch-state";

const SVG = "http://www.w3.org/2000/svg";
const CARD_KNOBS = 4;

/** The thumbnail of a patch: its panels where the editor puts them, its cables in the signal colours. */
export function thumbnail(
  patch: Patch,
  descriptions: Map<string, ModuleDescription>,
  positions: Record<string, { x: number; y: number }>,
  w = 200,
  hgt = 92,
): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(hgt));
  svg.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("devices.patch.thumbLabel"));
  if (!patch.modules.length) {
    const text = document.createElementNS(SVG, "text");
    text.setAttribute("x", String(w / 2));
    text.setAttribute("y", String(hgt / 2));
    text.setAttribute("fill", "var(--muted)");
    text.setAttribute("font-size", "11");
    text.setAttribute("text-anchor", "middle");
    text.textContent = t("devices.patch.thumbEmpty");
    svg.append(text);
    return svg;
  }
  const height = (id: string) => panelHeight(descriptions.get(patch.modules.find((m) => m.id === id)!.type));
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const m of patch.modules) {
    const p = positions[m.id]!;
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x + PANEL_WIDTH);
    y1 = Math.max(y1, p.y + height(m.id));
  }
  const pad = 8;
  const sc = Math.min((w - pad * 2) / (x1 - x0), (hgt - pad * 2) / (y1 - y0));
  const ox = (w - (x1 - x0) * sc) / 2 - x0 * sc;
  const oy = (hgt - (y1 - y0) * sc) / 2 - y0 * sc;
  const jack = (ref: string): [number, number, Signal] | undefined => {
    const id = ref.slice(0, ref.indexOf("."));
    const name = ref.slice(ref.indexOf(".") + 1);
    const m = patch.modules.find((x) => x.id === id);
    const jacks = m && descriptions.get(m.type)?.jacks;
    const j = jacks?.[name];
    if (!m || !j) return undefined;
    const same = Object.entries(jacks).filter(([, o]) => o.direction === j.direction);
    const i = same.findIndex(([k]) => k === name);
    const p = positions[id]!;
    return [(p.x + (j.direction === "out" ? PANEL_WIDTH : 0)) * sc + ox, (p.y + 32 + i * 18 + 9) * sc + oy, signalOf(j)];
  };
  type Signal = ReturnType<typeof signalOf>;
  for (const c of patch.cables) {
    const a = jack(c.from);
    const b = jack(c.to);
    if (!a || !b) continue;
    const dx = Math.max(14, Math.abs(b[0] - a[0]) / 2);
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", `M${a[0]},${a[1]} C${a[0] + dx},${a[1]} ${b[0] - dx},${b[1]} ${b[0]},${b[1]}`);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", `var(--sig-${a[2]})`);
    path.setAttribute("stroke-width", "1.3");
    path.setAttribute("stroke-linecap", "round");
    svg.append(path);
  }
  for (const m of patch.modules) {
    const p = positions[m.id]!;
    const x = p.x * sc + ox;
    const y = p.y * sc + oy;
    const box = document.createElementNS(SVG, "rect");
    box.setAttribute("x", String(x));
    box.setAttribute("y", String(y));
    box.setAttribute("width", String(PANEL_WIDTH * sc));
    box.setAttribute("height", String(height(m.id) * sc));
    box.setAttribute("rx", "2.5");
    box.setAttribute("fill", "var(--control)");
    box.setAttribute("stroke", "var(--border-2, var(--border))");
    const bar = document.createElementNS(SVG, "rect");
    bar.setAttribute("x", String(x));
    bar.setAttribute("y", String(y));
    bar.setAttribute("width", String(PANEL_WIDTH * sc));
    bar.setAttribute("height", String(Math.max(5, 26 * sc)));
    bar.setAttribute("rx", "2.5");
    bar.setAttribute("fill", "var(--panel-2)");
    const label = document.createElementNS(SVG, "text");
    label.setAttribute("x", String(x + 3));
    label.setAttribute("y", String(y + Math.max(4.5, 26 * sc) - 2.2));
    label.setAttribute("fill", "var(--text)");
    label.setAttribute("font-size", "6.5");
    label.setAttribute("font-weight", "600");
    label.textContent = descriptions.get(m.type)?.title ?? m.type;
    svg.append(box, bar, label);
  }
  return svg;
}

/** The body shared by both cards: knobs, thumbnail, open control, chips. Returns the element and registers its observers on `d`. */
function body(
  app: App,
  target: PatchTarget,
  d: ReturnType<typeof disposer>,
): { kn: HTMLElement; thumb: HTMLButtonElement; open: HTMLButtonElement; chips: HTMLElement } {
  const device = patchDevice(target);
  const kn = h("div", { class: "kcol", "data-role": "patch-params" });
  const thumb = h("button", {
    class: "thumb",
    type: "button",
    "data-role": "patch-thumb",
    "aria-label": t("devices.patch.thumbAria"),
    title: t("devices.patch.thumbTitle"),
  });
  const open = h("button", { class: "btn primary", type: "button", "data-role": "patch-open", "aria-controls": "dv-patch-editor" });
  const chips = h("div", { class: "prow" });
  let knobs: Array<() => void> = [];
  d.add(() => knobs.forEach((stop) => stop()));
  let knobKey = "";
  d.add(
    effect(() => {
      const data = patchDataOf(app, target);
      const descriptions = describeTypes(app);
      const rows = data?.parameters ?? [];
      const shown = rows.slice(0, CARD_KNOBS);
      // thumbnail and chips follow the patch; the knobs are rebuilt only when the list of exposed parameters changes
      thumb.replaceChildren(data ? thumbnail(data.patch, descriptions, layoutPatch(data.patch, app.ws.moduleCatalog)) : "");
      const total = (data?.patch.modules ?? []).reduce(
        (n, m) => n + Object.values(descriptions.get(m.type)?.params ?? {}).filter((p) => p.kind === "number").length,
        0,
      );
      const why = data ? silentReason(data.patch, descriptions) : undefined;
      chips.replaceChildren(
        open,
        h("span", {
          class: "chip",
          text:
            t("devices.patch.exposedChip", { n: rows.length, total }) +
            (rows.length > shown.length ? t("devices.patch.exposedMore", { shown: shown.length }) : ""),
        }),
        ...(why ? [h("span", { class: "chip warn", text: t("devices.patch.silent", { why: t(why) }), title: t(why) })] : []),
      );
      const key = shown.map((r) => r.id).join(",");
      if (key === knobKey) return;
      knobKey = key;
      knobs.forEach((stop) => stop());
      knobs = [];
      kn.replaceChildren();
      if (!shown.length) return void kn.replaceChildren(h("div", { class: "kempty", text: t("devices.patch.noKnobs") }));
      for (const row of shown) {
        // a rack insert's knobs take routes like an effect's own: the wrapper is what the strip's connect mode and handle land on
        const cellEl = h("div", { "data-param": row.id, ...(target.slotId ? { class: "dv-knob", "data-slot": target.slotId } : {}) });
        kn.append(target.slotId ? h("div", { class: "dv-pwrap" }, cellEl) : cellEl);
        const read = () => patchDataOf(app, target)?.parameters.find((r) => r.id === row.id)?.value ?? row.value;
        knobs.push(
          mountDial(cellEl, app, {
            label: row.name,
            description: {
              min: row.min,
              max: row.max,
              default: row.default,
              step: row.step,
              unit: row.unit,
              scale: row.unit === "Hz" && row.min > 0 ? "log" : "linear",
            },
            get: read,
            set: (v) => void app.project.setDeviceParameter(device, row.id, v),
            undoLabel: t("devices.patch.paramUndo", { module: row.id.split(".")[0]!, param: row.name }),
          }),
        );
        const slotId = target.slotId;
        const routes = slotId
          ? (app.project.tracks.find((x) => x.id === target.trackId)?.modulation.routes ?? []).filter((r) => r.to === `${slotId}.${row.id}`)
          : [];
        if (slotId && routes.length) {
          const description = { unit: row.unit, step: row.step };
          knobs.push(
            mountRings(app, cellEl, {
              trackId: target.trackId,
              slotId,
              parameterId: row.id,
              min: row.min,
              max: row.max,
              log: row.unit === "Hz" && row.min > 0,
              label: `${effectLabel("rack")} ${row.name}`,
              format: (v) => formatValue(description, v),
              routes,
              control: cellEl.querySelector<HTMLElement>(".dial"),
              readout: cellEl.querySelector<HTMLElement>(".v"),
            }),
          );
        }
      }
    }),
  );
  d.add(
    effect(() => {
      const on = samePatch(openPatch.value, target);
      open.textContent = on ? t("devices.patch.editing") : t("devices.patch.open");
      open.setAttribute("aria-pressed", String(on));
      open.disabled = on;
    }),
  );
  const openIt = () => (openPatch.value = target);
  open.addEventListener("click", openIt);
  thumb.addEventListener("click", openIt);
  return { kn, thumb, open, chips };
}

const badge = (target: PatchTarget, d: ReturnType<typeof disposer>) => {
  const el = h("span", { class: "editing", text: t("devices.patch.editingBadge") });
  d.add(
    effect(() => {
      el.hidden = !samePatch(openPatch.value, target);
    }),
  );
  return el;
};

/** The instrument card of a MIDI track that plays a patch. */
export function patchInstrumentCard(app: App, track: ProjectTrack, color: string, d: ReturnType<typeof disposer>): HTMLElement {
  const target: PatchTarget = { trackId: track.id };
  const { kn, thumb, chips } = body(app, target, d);
  const sub = h("span", { class: "k" });
  d.add(
    effect(() => {
      const data = patchDataOf(app, target);
      const voices = app.project.tracks.find((x) => x.id === track.id)?.patch?.voices ?? 0;
      sub.textContent = t("devices.patch.summaryInstrument", { voices, modules: data?.patch.modules.length ?? 0, n: voices });
    }),
  );
  const remove = h("button", {
    class: "mx-mini del",
    text: "×",
    title: t("devices.patch.removeInstrument"),
    "aria-label": t("devices.patch.removeInstrument"),
    "data-role": "patch-remove",
    onclick: () => removePatchInstrument(app, track.id),
  });
  return h(
    "section",
    { class: "dv-card dv-inst dv-patch-card card", "data-role": "patch-instrument", style: `--tc:${color}` },
    h("header", {}, h("strong", { text: t("devices.patch.instrument") }), sub, badge(target, d), h("span", { class: "spacer" }), remove),
    h("div", { class: "pbody" }, kn, thumb),
    chips,
  );
}

/** A rack insert's card in the chain; `header` holds the chain's own bypass, move and remove buttons (the first is the bypass). */
export function rackInsertCard(
  app: App,
  track: ProjectTrack,
  slot: Extract<EffectSlot, { type: "rack" }>,
  color: string,
  header: HTMLElement[],
  d: ReturnType<typeof disposer>,
): HTMLElement {
  const target: PatchTarget = { trackId: track.id, slotId: slot.id };
  const { kn, thumb, chips } = body(app, target, d);
  const sub = h("span", { class: "k" });
  d.add(
    effect(() => {
      sub.textContent = t("devices.patch.summaryInsert", { modules: patchDataOf(app, target)?.patch.modules.length ?? 0 });
    }),
  );
  const key = keySection(app, track.id, slot.id, d);
  return h(
    "section",
    { class: "dv-card dv-fx dv-patch-card card", "data-slot": slot.id, "data-type": "rack", "data-role": "rack-insert", style: `--tc:${color}` },
    h(
      "header",
      {},
      ...header.slice(0, 1),
      h("strong", { text: effectLabel("rack") }),
      sub,
      badge(target, d),
      h("span", { class: "spacer" }),
      key.stat,
      ...header.slice(1),
    ),
    h("div", { class: "pbody" }, kn, thumb),
    key.el,
    chips,
  );
}

// ---- adding and removing

export function addRackInsert(app: App, trackId: string): void {
  const track = app.project.tracks.find((item) => item.id === trackId);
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
}

export function removePatchInstrument(app: App, trackId: string): void {
  if (samePatch(openPatch.value, { trackId })) openPatch.value = null;
  app.project.edit(t("devices.patch.undo.removeInstrument"), () => app.project.setTrackPatch(trackId, null), { author: app.author });
}
