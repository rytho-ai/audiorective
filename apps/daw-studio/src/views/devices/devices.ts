// Device panel (dock tab 裝置): the selected track's instrument (saved sampler zones) and its effect chain.
import { cell, effect, untracked } from "@audiorective/core";
import { effectDeviceId, type ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { trackColor } from "../../colors";
import { toast } from "../../io/toast";
import { auditionNote } from "../editors/audition";
import { t } from "../../i18n";
import { mountControl } from "./controls";
import { openMenu } from "./menu";
import { macroCard, macroOwner, outputMonitor, responsePlot, eqFields } from "./fx-panels";
import { pickerOpen, pluginCard, pluginPicker } from "./webclap-card";
import { moveEffect, paramName, removeEffect, selectedInsert, slotLabel, toggleBypass } from "./effects";
import { insertMenuItems } from "./insert-menu";
import { keySection, reductionMeter, slotJacks } from "./sidechain";
import { addPatchInstrument, patchInstrumentCard, rackInsertCard } from "./patch-card";
import { mountRings } from "./modulation-knob";
import { modulationStrip } from "./modulation-strip";
import "./devices.css";
import "./patch.css";
import "./modulation.css";

const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteLabel = (n: number) => `${NOTE[n % 12]}${Math.floor(n / 12) - 1}`;

function paramLabel(id: string, name: string): string {
  return paramName(id) ?? name;
}

function formatValue(id: string, unit: string | undefined, v: number): string {
  if (unit === "hertz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
  if (unit === "seconds") return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (unit === "decibel") return `${v.toFixed(1)} dB`;
  if (id === "wet") return `${Math.round(v * 100)}%`;
  if (id === "ratio") return `${v.toFixed(1)}:1`;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** Mini keyboard (MIDI 0-127) with the zone's range tinted and its root marked. */
function keyboardMap(low: number, high: number, root: number, color: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const white = [0, 2, 4, 5, 7, 9, 11];
  const totalWhite = 75;
  svg.setAttribute("viewBox", `0 0 ${totalWhite} 10`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.classList.add("dv-keys");
  let wi = 0;
  const blacks: Array<{ x: number; n: number }> = [];
  for (let n = 0; n < 128; n++) {
    if (white.includes(n % 12)) {
      const r = document.createElementNS(ns, "rect");
      r.setAttribute("x", String(wi));
      r.setAttribute("y", "0");
      r.setAttribute("width", "0.92");
      r.setAttribute("height", "10");
      r.setAttribute("fill", n >= low && n <= high ? color : "var(--border)");
      if (n === root) (r.setAttribute("stroke", "var(--text)"), r.setAttribute("stroke-width", "0.3"));
      svg.append(r);
      wi++;
    } else blacks.push({ x: wi - 0.35, n });
  }
  for (const b of blacks) {
    const r = document.createElementNS(ns, "rect");
    r.setAttribute("x", String(b.x));
    r.setAttribute("y", "0");
    r.setAttribute("width", "0.7");
    r.setAttribute("height", "6");
    r.setAttribute("fill", b.n >= low && b.n <= high ? "var(--well)" : "var(--panel)");
    r.setAttribute("opacity", b.n >= low && b.n <= high ? "0.55" : "1");
    svg.append(r);
  }
  return svg;
}

export function mountDevices(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const el = h("div", { class: "dv" });
  root.append(el);

  const current = (): string | null => {
    const sel = app.ui.selectedTrackId.value;
    const tracks = app.project.tracks;
    return sel && tracks.some((t) => t.id === sel) ? sel : (tracks.find((t) => t.kind !== "bus")?.id ?? null);
  };

  let bodyDispose: (() => void) | null = null;
  let lastKey = "";
  /** Bumped when a slot's parameters were not ready yet (the Workspace applies an effects edit a moment later). */
  const retry = cell(0);
  d.add(
    effect(() => {
      void retry.value;
      void app.project.cells.revision.value;
      const id = current();
      const track = id ? app.project.tracks.find((t) => t.id === id) : undefined;
      const key = track
        ? [
            track.id,
            track.name,
            track.kind,
            track.effects.map((e) => `${e.id}:${e.type}${e.type === "rack" ? `[${e.parameters.map((row) => row.id).join(",")}]` : ""}`).join(","),
            track.patch
              ? `patch:${track.patch.voices}:${track.patch.patch.modules.length}:${track.patch.parameters.map((row) => row.id).join(",")}`
              : "-",
            track.sampler?.zones.map((z) => z.id).join(",") ?? "-",
            track.devices.map((x) => x.id).join(","),
            JSON.stringify(track.effectMacros.map((m) => [m.id, m.label, m.targets.map((t) => `${t.slotId}.${t.parameter}`)])),
            // the structure of the modulation (depths and params move in place): modulators, cables and which knob each route moves
            JSON.stringify([
              track.modulation.patch.modules.map((m) => `${m.id}:${m.type}`),
              track.modulation.patch.cables.map((c) => `${c.from}>${c.to}`),
              track.modulation.routes.map((r) => `${r.from}>${r.to}`),
            ]),
            track.clips.length,
          ].join("|") +
          "#" +
          app.project.tracks.map((t) => t.id + t.name).join(",")
        : "none";
      if (key === lastKey) return;
      lastKey = key;
      bodyDispose?.();
      el.replaceChildren();
      untracked(() => {
        bodyDispose = track
          ? buildPanel(el, app, track.id, () => ((lastKey = ""), void app.ws.flush().then(() => (retry.value += 1))))
          : (el.append(h("div", { class: "stub" }, t("devices.panel.noTracks"))), null);
      });
    }),
  );
  return () => {
    d.run();
    bodyDispose?.();
    el.remove();
  };
}

function buildPanel(host: HTMLElement, app: App, trackId: string, notReady: () => void): () => void {
  const d = disposer();
  const project = app.project;
  const track = project.tracks.find((t) => t.id === trackId)!;
  const color = trackColor(project, trackId);

  // header: track selector
  const sel = h("select", { class: "dv-track", "aria-label": t("devices.panel.selectTrack"), "data-role": "track-select" });
  for (const tr of project.tracks)
    sel.append(h("option", { value: tr.id, text: tr.kind === "bus" ? t("devices.panel.busName", { name: tr.name }) : tr.name }));
  sel.value = trackId;
  sel.addEventListener("change", () => (app.ui.selectedTrackId.value = sel.value));
  const addBtn = h("button", {
    class: "pill sm",
    text: t("devices.panel.addEffect"),
    onclick: (e: Event) => openMenu(e.currentTarget as HTMLElement, insertMenuItems(app, trackId)),
  });
  const pluginBtn = h("button", {
    class: "pill sm",
    text: t("devices.panel.addPlugin"),
    title: t("devices.panel.addPluginTitle"),
    "aria-label": t("devices.panel.addPluginAria"),
    "data-role": "plugin-open-picker",
    onclick: () => {
      pickerOpen.value = !pickerOpen.value;
    },
  });
  host.append(
    h(
      "div",
      { class: "dv-head", style: `--tc:${color}` },
      h("span", { class: "dv-dot" }),
      h("strong", { text: t("devices.panel.title") }),
      sel,
      h("span", { class: "spacer" }),
      pluginBtn,
      addBtn,
    ),
  );

  const body = h("div", { class: "dv-body", "data-role": "dv-body" });
  host.append(body);
  // a mouse wheel scrolls the cards sideways when the row is wider than the panel (a vertical wheel over a scrollable list still scrolls the list)
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || body.scrollWidth <= body.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    for (let el = e.target as HTMLElement | null; el && el !== body; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
    }
    e.preventDefault();
    body.scrollLeft += e.deltaY;
  };
  body.addEventListener("wheel", onWheel, { passive: false });
  d.add(() => body.removeEventListener("wheel", onWheel));

  // ---- instrument
  const inst = h("section", { class: "dv-card dv-inst", style: `--tc:${color}` });
  // the plug-in picker opens in front of everything else
  let picker: HTMLElement | null = null;
  d.add(
    effect(() => {
      const open = pickerOpen.value;
      pluginBtn.setAttribute("aria-pressed", String(open));
      picker?.remove();
      picker = null;
      if (open) {
        picker = pluginPicker(app, trackId, () => (pickerOpen.value = false));
        body.prepend(picker);
      }
    }),
  );
  const hasPlugins = track.devices.length > 0;
  if (!(hasPlugins && track.kind === "midi" && !track.sampler)) body.append(inst);
  if (track.kind === "midi" && track.patch) {
    // the track plays its patch (a WebCLAP device in front of it takes the notes instead, as for a sampler)
    inst.remove();
    const card = patchInstrumentCard(app, track, color, d);
    body.prepend(card);
    if (hasPlugins) {
      card.classList.add("replaced");
      card.append(
        h("div", { class: "dv-replaced", "data-role": "patch-replaced", text: t("devices.inst.replaced", { name: track.devices[0]!.name }) }),
      );
    }
  } else if (track.kind === "midi" && track.sampler) {
    inst.append(
      h(
        "header",
        {},
        h("strong", { text: t("devices.inst.sampler") }),
        h("span", { class: "dv-sub", text: t("devices.inst.zones", { n: track.sampler.zones.length }) }),
      ),
    );
    // the track plays its first WebCLAP device in place of the sampler (docs/mcp.md, setTrackSampler)
    if (hasPlugins) {
      inst.classList.add("replaced");
      inst.append(
        h("div", { class: "dv-replaced", "data-role": "sampler-replaced", text: t("devices.inst.replaced", { name: track.devices[0]!.name }) }),
      );
    }
    const list = h("div", { class: "dv-zones" });
    inst.append(
      h(
        "div",
        { class: "dv-zrow dv-zhead" },
        h("span", { text: t("devices.zone.name") }),
        h("span", { text: t("devices.zone.keyRange") }),
        h("span", { text: t("devices.zone.low") }),
        h("span", { text: t("devices.zone.root") }),
        h("span", { text: t("devices.zone.high") }),
        h("span", { text: t("devices.zone.volume") }),
        h("span", { text: t("devices.zone.release") }),
        h("span", {}),
      ),
      list,
    );
    for (const z of track.sampler.zones) d.add(zoneRow(app, list, trackId, z.id, color));
    if (track.sampler.zones.length === 0) list.append(h("div", { class: "dv-empty", text: t("devices.inst.noZones") }));
  } else if (track.kind === "midi") {
    inst.append(
      h("header", {}, h("strong", { text: t("devices.inst.title") })),
      h("div", { class: "dv-empty", text: t("devices.inst.noSampler") }),
      h("button", {
        class: "pill sm",
        type: "button",
        "data-role": "patch-add-instrument",
        text: t("devices.patch.addInstrument"),
        title: t("devices.patch.addInstrumentTitle"),
        onclick: () => addPatchInstrument(app, trackId),
      }),
    );
  } else if (track.kind === "audio") {
    inst.append(
      h("header", {}, h("strong", { text: t("devices.audio.title") }), h("span", { class: "dv-sub", text: t("devices.audio.noInstrument") })),
      h("div", { class: "dv-big", text: `${track.clips.length}` }),
      h("div", { class: "dv-empty", text: t("devices.audio.clips", { n: track.clips.length }) }),
    );
  } else {
    inst.append(h("header", {}, h("strong", { text: t("devices.bus.title") })), h("div", { class: "dv-empty", text: t("devices.bus.empty") }));
  }

  for (const dev of track.devices) {
    const pc = pluginCard(app, trackId, dev.id, color, notReady);
    body.append(pc.el);
    d.add(pc.dispose);
  }

  // ---- effect chain
  const chain = h("div", { class: "dv-chain" });
  body.append(h("div", { class: "dv-arrow", text: "→" }), chain);
  if (track.effects.length > 0 || track.effectMacros.length > 0) chain.append(macroCard(app, trackId, color, d));
  if (track.effects.length === 0)
    chain.append(
      h(
        "div",
        { class: "dv-card dv-none" },
        h("div", { class: "dv-empty", text: t("devices.chain.empty") }),
        h("button", {
          class: "pill sm",
          "data-role": "dv-add-first",
          text: t("devices.chain.addFirst"),
          onclick: (e: Event) => openMenu(e.currentTarget as HTMLElement, insertMenuItems(app, trackId)),
        }),
      ),
    );
  /** Keeps a chain card's bypass look and its selection in step with the song. */
  const observe = (card: HTMLElement, byp: HTMLElement, slotId: string) => {
    d.add(
      effect(() => {
        const tk = project.tracks.find((x) => x.id === trackId);
        const s = tk?.effects.find((e) => e.id === slotId);
        card.classList.toggle("off", s ? !s.enabled : false);
        byp.classList.toggle("on", s ? s.enabled : false);
        byp.title = s?.enabled ? t("devices.fx.bypassOn") : t("devices.fx.bypassOff");
      }),
    );
    d.add(
      effect(() => {
        const s = selectedInsert.value;
        const on = s?.trackId === trackId && s.slotId === slotId;
        card.classList.toggle("sel", on);
        if (on) card.scrollIntoView({ block: "nearest", inline: "nearest" });
      }),
    );
  };
  track.effects.forEach((slot, i) => {
    const card = h("section", { class: "dv-card dv-fx", "data-slot": slot.id, "data-type": slot.type, style: `--tc:${color}` });
    const byp = h("button", {
      class: "mx-byp on dv-byp",
      title: t("devices.fx.bypass"),
      "aria-pressed": "false",
      onclick: () => toggleBypass(app, trackId, slot.id),
    });
    card.append(
      h(
        "header",
        {},
        byp,
        h("strong", { text: slotLabel(slot) }),
        h("span", { class: "spacer" }),
        h("button", {
          class: "mx-mini",
          text: "←",
          title: t("devices.fx.moveEarlier"),
          disabled: i === 0 ? "" : null,
          onclick: () => moveEffect(app, trackId, slot.id, i - 1),
        }),
        h("button", {
          class: "mx-mini",
          text: "→",
          title: t("devices.fx.moveLater"),
          disabled: i === track.effects.length - 1 ? "" : null,
          onclick: () => moveEffect(app, trackId, slot.id, i + 1),
        }),
        h("button", { class: "mx-mini del", text: "×", title: t("devices.fx.remove"), onclick: () => removeEffect(app, trackId, slot.id) }),
      ),
    );
    if (slot.type === "rack") {
      // a rack patch: the exposed parameters and the open control (the editor replaces the arrangement)
      const parts = Array.from(card.querySelectorAll<HTMLElement>("header > button"));
      const rackCard = rackInsertCard(app, track, slot, color, parts, d);
      chain.append(rackCard);
      observe(rackCard, byp, slot.id);
      return;
    }
    const grid = h("div", { class: "dv-params" });
    // an insert with an extra input shows who triggers it (set on the source's mixer strip) and, for a dynamics effect, its real gain reduction
    if (slotJacks(app, trackId, slot).length) {
      card.classList.add("kx-card");
      const key = keySection(app, trackId, slot.id, d);
      card.querySelector("header .spacer")?.after(key.stat);
      card.append(key.el);
      if (slot.type === "compressor" || slot.type === "custom")
        card.append(
          reductionMeter(
            app,
            trackId,
            slot.id,
            d,
            () =>
              slot.type === "custom" &&
              !app.project.tracks.find((x) => x.id === trackId)?.effects.find((x) => x.id === slot.id)?.sidechain?.sidechain,
          ),
        );
    }
    card.append(grid);
    const devId = effectDeviceId(trackId, slot.id);
    let rows: ReturnType<App["ws"]["deviceParameters"]> = [];
    try {
      rows = app.ws.deviceParameters(devId);
    } catch {
      notReady(); // the Workspace has not applied this effects edit yet; rebuild after it has
    }
    const shown = rows.filter((r) => r.id !== "enabled");
    grid.style.gridTemplateColumns = `repeat(${shown.length <= 6 ? 3 : 5}, 56px)`;
    // the plot, then the EQ's precise fields, sit above the knobs
    if (slot.type === "filter" || slot.type === "eq") {
      card.insertBefore(responsePlot(app, trackId, slot, d), grid);
      if (slot.type === "eq") card.insertBefore(eqFields(app, trackId, slot, d), grid);
    }
    for (const row of shown) {
      const owner = macroOwner(app, trackId, slot.id, row.id);
      if (owner) {
        grid.append(
          h(
            "div",
            { class: "dv-pwrap dv-owned", "data-param": row.id, title: t("devices.fx.macroOwned", { name: owner.label ?? owner.id }) },
            h("span", { class: "dv-chip", text: owner.label ?? owner.id }),
            h("span", { class: "dv-plabel", text: paramLabel(row.id, row.name) }),
          ),
        );
        continue;
      }
      if (row.id === "mode") {
        // a two-way switch (lowpass / highpass), not a knob
        const modeBtn = h("button", { class: "pill sm dv-mode", "data-param": "mode" });
        const readMode = () => app.ws.deviceParameters(devId).find((r) => r.id === "mode")?.value ?? row.value;
        modeBtn.addEventListener("click", () =>
          project.edit(t("devices.fx.modeUndo"), () => void project.setDeviceParameter(devId, "mode", readMode() >= 0.5 ? 0 : 1), {
            author: app.author,
          }),
        );
        grid.append(h("div", { class: "dv-pwrap dv-modewrap" }, modeBtn, h("span", { class: "dv-plabel", text: t("devices.param.mode") })));
        d.add(
          effect(() => {
            modeBtn.textContent = readMode() >= 0.5 ? t("devices.fx.highpass") : t("devices.fx.lowpass");
          }),
        );
        continue;
      }
      const cellHost = h("div", { class: "dv-knob", "data-param": row.id, "data-slot": slot.id });
      grid.append(h("div", { class: "dv-pwrap" }, cellHost, h("span", { class: "dv-plabel", text: paramLabel(row.id, row.name) })));
      const saved = () => app.ws.deviceParameters(devId).find((r) => r.id === row.id)?.value ?? row.value;
      // while playing, an automated parameter moves in the processor but not in the saved value: show the live one
      const read = () => {
        if (app.ws.transport.state.value !== "playing") return saved();
        try {
          // Workspace.mixer is private (friction row): reached by a cast, read-only
          const mixer = (app.ws as unknown as { mixer: { tracks: Map<string, { effects: { nodes: Map<string, unknown> } }> } }).mixer;
          const node = mixer.tracks.get(trackId)?.effects.nodes.get(slot.id) as
            | { processor?: { params?: Record<string, { value: number }> } }
            | undefined;
          const live = node?.processor?.params?.[row.id]?.value;
          return typeof live === "number" && Number.isFinite(live) ? live : saved();
        } catch {
          return saved();
        }
      };
      const log = row.unit === "hertz" && row.min > 0;
      d.add(
        mountControl(cellHost, app, {
          label: paramLabel(row.id, row.name),
          orientation: "rotary",
          min: row.min,
          max: row.max,
          step: row.step ?? (row.max - row.min) / 200,
          scale: log ? "log" : "linear",
          get: read,
          set: (v) => void project.setDeviceParameter(devId, row.id, v),
          format: (v) => formatValue(row.id, row.unit, v),
          undoLabel: t("devices.fx.paramUndo", { effect: slotLabel(slot), param: paramLabel(row.id, row.name) }),
          reset: row.default,
          midi: { key: `device:${devId}:${row.id}`, label: `${slotLabel(slot)} ${paramLabel(row.id, row.name)}` },
        }),
      );
      // the rings of the routes that move this knob: depth arcs, the heard value and its readout
      d.add(
        mountRings(app, cellHost, {
          trackId,
          slotId: slot.id,
          parameterId: row.id,
          min: row.min,
          max: row.max,
          log,
          label: `${slotLabel(slot)} ${paramLabel(row.id, row.name)}`,
          format: (v) => formatValue(row.id, row.unit, v),
          routes: track.modulation.routes.filter((r) => r.to === `${slot.id}.${row.id}`),
        }),
      );
    }
    chain.append(card);
    observe(card, byp, slot.id);
  });
  const monitor = outputMonitor(app, trackId, color);
  if (monitor) {
    chain.append(monitor.el);
    d.add(monitor.dispose);
  }
  // the modulators run beside the chain, under the device row
  host.append(modulationStrip(app, trackId, d, host));
  return () => {
    d.run();
    host.replaceChildren();
  };
}

function zoneRow(app: App, list: HTMLElement, trackId: string, zoneId: string, color: string): () => void {
  const d = disposer();
  const project = app.project;
  const zone = () => {
    void project.cells.revision.value;
    return project.tracks.find((t) => t.id === trackId)?.sampler?.zones.find((z) => z.id === zoneId);
  };
  const z0 = zone()!;

  /** Write one zone field; setTrackSampler keeps every zone id (and its sample) when audio is omitted. */
  const write = (patch: { rootNote?: number; lowNote?: number; highNote?: number; release?: number; volume?: number }) => {
    const t = project.tracks.find((x) => x.id === trackId);
    if (!t?.sampler) return;
    project.setTrackSampler(trackId, {
      zones: t.sampler.zones.map((z) => ({
        id: z.id,
        name: z.name,
        rootNote: z.rootNote,
        lowNote: z.lowNote,
        highNote: z.highNote,
        release: z.release,
        volume: z.volume,
        ...(z.chokeGroup ? { chokeGroup: z.chokeGroup } : {}),
        ...(z.id === zoneId ? patch : {}),
      })),
    });
  };

  const keys = h("div", { class: "dv-kmap", "data-role": "keymap" });
  const noteInput = (field: "lowNote" | "rootNote" | "highNote", title: string) => {
    const input = h("input", { class: "dv-num", type: "number", min: "0", max: "127", step: "1", title, "data-field": field }) as HTMLInputElement;
    input.addEventListener("change", () => {
      const v = Math.round(Number(input.value));
      const cur = zone();
      if (!cur || !Number.isFinite(v)) return;
      try {
        project.edit(
          t("devices.zone.undoField", { zone: z0.name ?? zoneId, field: title }),
          () => write({ [field]: Math.max(0, Math.min(127, v)) }),
          { author: app.author },
        );
      } catch (err) {
        console.warn("zone edit rejected", err);
        toast(t("devices.zone.invalid"), "error");
      }
      input.value = String(zone()?.[field] ?? cur[field]);
    });
    return input;
  };
  const low = noteInput("lowNote", t("devices.zone.lowest"));
  const rootIn = noteInput("rootNote", t("devices.zone.root"));
  const high = noteInput("highNote", t("devices.zone.highest"));
  const rootName = h("span", { class: "dv-nn" });
  const vol = h("div", { class: "dv-slider", "data-field": "volume" });
  const rel = h("div", { class: "dv-slider", "data-field": "release" });
  const play = h("button", {
    class: "mx-mini dv-play",
    title: t("devices.zone.audition"),
    text: "▶",
    onclick: () => {
      const z = zone();
      if (z) auditionNote(app, trackId, z.rootNote, 0.8, 1.5); // the zone at its root key, as a live note of the track
    },
  });
  const row = h(
    "div",
    { class: "dv-zrow", "data-zone": zoneId },
    h("span", { class: "dv-zname", text: z0.name ?? zoneId, title: z0.name ?? zoneId }),
    keys,
    low,
    h("span", { class: "dv-rootcell" }, rootIn, rootName),
    high,
    vol,
    rel,
    play,
  );
  list.append(row);

  d.add(
    effect(() => {
      const z = zone();
      if (!z) return;
      keys.replaceChildren(keyboardMap(z.lowNote, z.highNote, z.rootNote, color));
      keys.title = t("devices.zone.keysTitle", { low: noteLabel(z.lowNote), high: noteLabel(z.highNote), root: noteLabel(z.rootNote) });
      if (document.activeElement !== low) low.value = String(z.lowNote);
      if (document.activeElement !== rootIn) rootIn.value = String(z.rootNote);
      if (document.activeElement !== high) high.value = String(z.highNote);
      rootName.textContent = noteLabel(z.rootNote);
    }),
  );
  d.add(
    mountControl(vol, app, {
      label: t("devices.zone.volume"),
      orientation: "horizontal",
      min: 0,
      max: 1,
      step: 0.01,
      get: () => zone()?.volume ?? 0,
      set: (v) => write({ volume: v }),
      format: (v) => `${Math.round(v * 100)}%`,
      undoLabel: t("devices.zone.volumeUndo", { zone: z0.name ?? zoneId }),
      reset: 1,
    }),
  );
  d.add(
    mountControl(rel, app, {
      label: t("devices.zone.release"),
      orientation: "horizontal",
      min: 0.005,
      max: 5,
      step: 0.005,
      scale: "log",
      get: () => zone()?.release ?? 0.005,
      set: (v) => write({ release: v }),
      format: (v) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`),
      undoLabel: t("devices.zone.releaseUndo", { zone: z0.name ?? zoneId }),
    }),
  );
  return () => {
    d.run();
    row.remove();
  };
}

export type { ProjectTrack };
