import { orderedLaneTracks } from "../arrange/arrange-ctx";
import { effect, untracked } from "@audiorective/core";
import type { ProjectTrack, EffectSlot } from "@audiorective/daw/project";
import { selectionFor } from "@audiorective/daw/selection";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { trackColor } from "../../colors";
import { reduced, slideFrom, spawn } from "../../motion";
import { mountControl, mountPeakMeter, dbText } from "../devices/controls";
import { inputName, tapLabel } from "../devices/sidechain";
import { shortSlotName, sidechainSection } from "./sidechain";
import { openMenu } from "../devices/menu";
import { insertMenuItems } from "../devices/insert-menu";
import { MAIN_BUS_ID, moveEffect, openInsert, removeEffect, selectedInsert, slotLabel, toggleBypass } from "../devices/effects";
import { feeders, mainOutput, panText, sendGain, setOutput, trackById, writeSend } from "./routing";
import "../devices/devices.css";
import "./mixer.css";

/** Lookahead the docs declare for a limiter slot, in seconds (Effects: "5 ms look-ahead"). */
const LIMITER_LOOKAHEAD = 0.005;

/** Estimated latency (samples) the effects add, from the documented limiter look-ahead. The API has no per-track reader. */
const effectsLatencySamples = (track: ProjectTrack, sampleRate: number) =>
  track.effects.filter((e) => e.type === "limiter").length * Math.round(LIMITER_LOOKAHEAD * sampleRate);

/** Re-render key: structure only, so a fader drag never rebuilds the strips. */
function structureKey(app: App): string {
  void app.project.cells.revision.value;
  const order = orderedLaneTracks(app.project)
    .map((t) => t.id)
    .join(",");
  return (
    order +
    "#" +
    app.project.tracks
      .map((t) =>
        [t.id, t.name, t.kind, t.routing.outputBusId ?? "", trackColor(app.project, t.id), t.effects.map((e) => `${e.id}:${e.type}`).join(",")].join(
          "|",
        ),
      )
      .join(";")
  );
}

export function mountMixer(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const el = h("div", { class: "mx" });
  root.append(el);
  let stripsDispose: (() => void) | null = null;
  let lastKey = "";
  let lastProject: unknown = null;
  d.add(
    effect(() => {
      const key = structureKey(app);
      if (key === lastKey) return;
      lastKey = key;
      const scrollLeft = el.querySelector<HTMLElement>(".mx-strips")?.scrollLeft ?? 0;
      // remember where each strip sat so a rebuild can show what moved, appeared or went (same project only)
      const was = new Map<string, number>();
      if (!reduced() && lastProject === app.project)
        for (const s of Array.from(el.querySelectorAll<HTMLElement>(".mx-strip[data-track-id]"))) was.set(s.dataset.trackId!, s.offsetLeft);
      lastProject = app.project;
      stripsDispose?.();
      el.replaceChildren();
      // untracked: strips own their effects; a parent effect re-run must not dispose them
      stripsDispose = untracked(() => build(el, app));
      // a rebuild (undo, route change) keeps the strip row where the user scrolled it
      const strips = el.querySelector<HTMLElement>(".mx-strips");
      if (strips && scrollLeft) {
        strips.scrollLeft = scrollLeft;
        requestAnimationFrame(() => (strips.scrollLeft = scrollLeft));
      }
      if (was.size)
        for (const s of Array.from(el.querySelectorAll<HTMLElement>(".mx-strip[data-track-id]"))) {
          const old = was.get(s.dataset.trackId!);
          if (old === undefined) spawn(s);
          else slideFrom(s, old - s.offsetLeft, 0);
        }
    }),
  );
  return () => {
    d.run();
    stripsDispose?.();
    el.remove();
  };
}

function build(host: HTMLElement, app: App): () => void {
  const d = disposer();
  const project = app.project;
  const tracks = project.tracks;
  const lanes = orderedLaneTracks(project); // same display order as the arrangement (project.tracks order)
  const returns = tracks.filter((t) => t.kind === "bus" && t.busRole === "effect");
  const groups = tracks.filter((t) => t.kind === "bus" && t.busRole !== "effect" && t.id !== MAIN_BUS_ID);
  const main = tracks.find((t) => t.id === MAIN_BUS_ID);

  const scroller = h("div", { class: "mx-strips" });
  // A vertical wheel scrolls the strips sideways, so the buses past the right edge are reachable without a trackpad.
  scroller.addEventListener(
    "wheel",
    (e) => {
      if (e.shiftKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if ((e.target as HTMLElement).closest(".ar-parameter, .mx-inserts")) return;
      scroller.scrollLeft += e.deltaY;
      e.preventDefault();
    },
    { passive: false },
  );
  const add = (parent: HTMLElement, t: ProjectTrack, index: number | null) => {
    const s = strip(app, t.id, index, returns, groups, false);
    parent.append(s.el);
    d.add(s.dispose);
  };
  lanes.forEach((t, i) => add(scroller, t, i + 1));
  if (groups.length) {
    scroller.append(h("div", { class: "mx-sep", title: t("mixer.busesTitle") }, h("span", {}, t("mixer.buses"))));
    groups.forEach((t) => add(scroller, t, null));
  }
  if (returns.length) {
    scroller.append(h("div", { class: "mx-sep" }, h("span", {}, t("mixer.returns"))));
    returns.forEach((t) => add(scroller, t, null));
  }
  host.append(scroller);
  const addBusEl = addBusControl(app); // pinned beside the master so it is reachable however far the strips are scrolled
  host.append(addBusEl);
  d.add(() => addBusEl.remove());
  const master = masterStrip(app, main?.id ?? null);
  host.append(master.el);
  d.add(master.dispose);
  return () => d.run();
}

/** 「新增 bus」: a group bus (submix) or an FX return, routed to the main output like every other strip. One Undo step. */
export function addBus(app: App, role: "submix" | "effect"): string | null {
  const project = app.project;
  const base = role === "effect" ? t("mixer.bus.returnBase") : t("mixer.bus.groupBase");
  const taken = new Set(project.tracks.map((t) => t.name));
  let n = 1;
  while (taken.has(`${base} ${n}`)) n++;
  let id: string | null = null;
  project.edit(
    role === "effect" ? t("mixer.bus.addReturn") : t("mixer.bus.addGroup"),
    () => {
      const bus = project.addTrack(`${base} ${n}`, "bus", role === "effect" ? { busRole: "effect" } : undefined);
      id = bus.id;
      if (trackById(project, MAIN_BUS_ID)) project.setTrackRouting(bus.id, { outputBusId: MAIN_BUS_ID, sends: [] });
    },
    { author: app.author },
  );
  return id;
}

function addBusControl(app: App): HTMLElement {
  const btn = h(
    "button",
    {
      class: "pill sm mx-addbus-btn",
      "data-role": "add-bus",
      title: t("mixer.bus.addTitle"),
      "aria-haspopup": "menu",
      "aria-label": t("mixer.bus.addAria"),
      onclick: (e: Event) =>
        openMenu(e.currentTarget as HTMLElement, [
          { label: t("mixer.bus.group"), hint: t("mixer.bus.groupHint"), run: () => addBus(app, "submix") },
          { label: t("mixer.bus.return"), hint: t("mixer.bus.returnHint"), run: () => addBus(app, "effect") },
        ]),
    },
    h("span", {}, t("mixer.bus.plus")),
    h("span", {}, t("mixer.bus.addWord")),
    h("span", {}, t("mixer.bus.busWord")),
  );
  return h("div", { class: "mx-addbus" }, btn);
}

interface Built {
  el: HTMLElement;
  dispose: () => void;
}

function strip(app: App, trackId: string, index: number | null, returns: ProjectTrack[], groups: ProjectTrack[], _master: boolean): Built {
  const d = disposer();
  const project = app.project;
  const t0 = trackById(project, trackId)!;
  const isBus = t0.kind === "bus";
  const isReturn = isBus && t0.busRole === "effect";
  const color = trackColor(project, trackId);

  const root = h("div", { class: `mx-strip${isBus ? " bus" : ""}`, "data-track-id": trackId, style: `--tc:${color}` });
  const select = () => {
    app.ui.selectedTrackId.value = trackId;
    selectionFor(project).selectTrack(trackId);
  };
  root.addEventListener("pointerdown", select);

  // header
  const nameBtn = h("button", { class: "mx-name", title: t0.name, text: t0.name, onclick: () => openInsert(app, trackId, null) });
  const feedLine = h("div", { class: "mx-feed" });
  root.append(h("div", { class: "mx-head" }, index != null ? h("span", { class: "mx-num", text: String(index) }) : null, nameBtn), feedLine);
  d.add(
    effect(() => {
      if (isReturn) {
        void project.cells.revision.value;
        const n = project.tracks.filter((t) => t.routing.sends.some((s) => s.busId === trackId && s.gain > 0)).length;
        feedLine.textContent = t("mixer.feed.tracksIn", { n });
      } else if (isBus) {
        const names = feeders(project, trackId).map((t) => t.name);
        feedLine.textContent = names.length ? `← ${names.join(t("mixer.feed.join"))}` : t("mixer.feed.none");
        feedLine.title = names.join(t("mixer.feed.titleJoin"));
      } else {
        const rl = effectsLatencySamples(trackById(project, trackId)!, app.ctx.sampleRate);
        feedLine.textContent = rl ? t("mixer.feed.chainLatency", { n: rl }) : t0.kind === "midi" ? "MIDI" : t("mixer.feed.audio");
        feedLine.title = rl ? t("mixer.feed.limiterNote") : "";
      }
    }),
  );

  // inserts
  const inserts = h("div", { class: "mx-inserts" });
  const plus = h("button", {
    class: "mx-add",
    title: t("mixer.insert.addTitle"),
    text: t("mixer.insert.add"),
    onclick: (e: Event) => openMenu(e.currentTarget as HTMLElement, insertMenuItems(app, trackId)),
  });
  root.append(inserts, plus);
  // 側鏈 → 目標: the inserts this track's signal triggers, like sends (the master strip has none)
  root.append(sidechainSection(app, trackId, d));
  d.add(
    effect(() => {
      const track = trackById(project, trackId);
      const sel = selectedInsert.value;
      if (!track) return;
      inserts.replaceChildren(
        ...track.effects.map((slot, i) => insertRow(app, trackId, slot, i, track.effects.length, sel?.trackId === trackId && sel.slotId === slot.id)),
      );
    }),
  );

  // output routing
  const out = h("select", { class: "mx-out", title: t("mixer.output"), "aria-label": t("mixer.output") });
  const mainId = mainOutput(project);
  const choices: Array<{ value: string; label: string; bus: string | null }> = [{ value: "main", label: t("mixer.output.main"), bus: mainId }];
  for (const g of groups) if (g.id !== trackId) choices.push({ value: g.id, label: g.name, bus: g.id });
  for (const c of choices) out.append(h("option", { value: c.value, text: c.label }));
  out.addEventListener("change", () => {
    const c = choices.find((x) => x.value === out.value)!;
    setOutput(app, trackId, c.bus, t("mixer.output.undo", { name: c.label }));
  });
  d.add(
    effect(() => {
      const cur = trackById(project, trackId)?.routing.outputBusId ?? null;
      const hit = choices.find((c) => c.bus === cur && c.value !== "main") ?? choices[0]!;
      out.value = hit.value;
    }),
  );
  root.append(out);

  // sends (not on the returns themselves) and pan share one row of knobs
  const sends = h("div", { class: "mx-sends" });
  if (!isReturn) {
    for (const r of returns) {
      const cellHost = h("div", { class: "mx-knob", "data-send": r.id });
      sends.append(h("div", { class: "mx-knobwrap" }, cellHost, h("span", { class: "mx-klabel", text: r.name })));
      d.add(
        mountControl(cellHost, app, {
          label: t("mixer.send.label", { name: r.name }),
          orientation: "rotary",
          min: 0,
          max: 1,
          step: 0.01,
          get: () => sendGain(project, trackId, r.id),
          set: (v) => writeSend(project, trackId, r.id, v),
          format: (v) => `${Math.round(v * 100)}%`,
          undoLabel: t("mixer.send.undo", { name: r.name }),
          reset: 0,
          midi: { key: `track:${trackId}:send:${r.id}`, label: t("mixer.send.midi", { track: t0.name, name: r.name }) },
        }),
      );
    }
  }
  const panHost = h("div", { class: "mx-knob", "data-role": "pan" });
  sends.append(h("div", { class: "mx-knobwrap" }, panHost, h("span", { class: "mx-klabel", text: t("mixer.pan") })));
  root.append(sends);
  d.add(
    mountControl(panHost, app, {
      label: t("mixer.pan"),
      orientation: "rotary",
      min: -1,
      max: 1,
      step: 0.01,
      get: () => trackById(project, trackId)?.pan ?? 0,
      set: (v) => project.setTrackPan(trackId, v),
      format: panText,
      undoLabel: t("mixer.pan.undo"),
      reset: 0,
      midi: { key: `track:${trackId}:pan`, label: t("mixer.pan.midi", { track: t0.name }) },
    }),
  );

  // M / S
  const mute = h("button", { class: "mx-ms", "data-role": "mute", title: t("mixer.mute"), text: "M", onclick: () => toggleMute(app, trackId) });
  const solo = h("button", { class: "mx-ms", "data-role": "solo", title: t("mixer.solo"), text: "S", onclick: () => toggleSolo(app, trackId) });
  root.append(h("div", { class: "mx-msrow" }, mute, solo));
  d.add(
    effect(() => {
      const t = trackById(project, trackId);
      mute.classList.toggle("on", !!t?.muted);
      solo.classList.toggle("on", !!t?.solo);
      root.classList.toggle("muted", !!t?.muted);
    }),
  );
  d.add(
    effect(() => {
      root.classList.toggle("selected", app.ui.selectedTrackId.value === trackId);
    }),
  );

  // fader + meter
  const dbRead = h("div", { class: "mx-db", "data-role": "db" });
  const faderHost = volumeFader();
  const meterHost = h("div", { class: "mx-meter" });
  const peak = h("div", { class: "mx-peak", title: t("mixer.peak") });
  root.append(dbRead, h("div", { class: "mx-faderrow" }, faderHost, meterHost), peak);
  d.add(
    effect(() => {
      const gain = trackById(project, trackId)?.volume ?? 0;
      dbRead.textContent = `${dbText(gain)} dB`;
      faderHost.style.setProperty("--gain", String(Math.min(1, gain / MAX_VOLUME)));
    }),
  );
  d.add(
    mountControl(faderHost, app, {
      label: t("mixer.volume"),
      orientation: "vertical",
      min: 0,
      max: MAX_VOLUME,
      step: 0.005,
      get: () => trackById(project, trackId)?.volume ?? 0,
      set: (v) => project.setTrackVolume(trackId, v),
      format: (v) => `${dbText(v)} dB`,
      undoLabel: t("mixer.volume.undo"),
      reset: 1,
      midi: { key: `track:${trackId}:volume`, label: t("mixer.volume.midi", { track: t0.name }) },
    }),
  );
  d.add(mountPeakMeter(meterHost, peak, () => app.ws.cells.levels.value.tracks[trackId] ?? -Infinity));
  return { el: root, dispose: () => (d.run(), root.remove()) };
}

/** One insert row: bypass dot, name (opens the device panel), reorder arrows, remove. */
function insertRow(app: App, trackId: string, slot: EffectSlot, index: number, count: number, selected: boolean): HTMLElement {
  return h(
    "div",
    { class: `mx-insert${slot.enabled ? "" : " off"}${selected ? " sel" : ""}`, "data-slot": slot.id },
    h("button", {
      class: `mx-byp${slot.enabled ? " on" : ""}`,
      title: slot.enabled ? t("mixer.insert.bypass") : t("mixer.insert.enable"),
      "aria-pressed": String(!slot.enabled),
      onclick: () => toggleBypass(app, trackId, slot.id),
    }),
    h("button", {
      class: "mx-iname",
      title: t("mixer.insert.open", { name: slotLabel(slot) }),
      text: shortSlotName(slot), // "Comp": the strip is narrow
      onclick: () => openInsert(app, trackId, slot.id),
    }),
    keyDot(app, slot),
    h(
      "span",
      { class: "mx-arrows" },
      h("button", {
        class: "mx-arr",
        title: t("mixer.insert.up"),
        text: "▲",
        disabled: index === 0 ? "" : null,
        onclick: () => moveEffect(app, trackId, slot.id, index - 1),
      }),
      h("button", {
        class: "mx-arr",
        title: t("mixer.insert.down"),
        text: "▼",
        disabled: index === count - 1 ? "" : null,
        onclick: () => moveEffect(app, trackId, slot.id, index + 1),
      }),
    ),
    h("button", { class: "mx-mini del", title: t("mixer.insert.remove"), text: "×", onclick: () => removeEffect(app, trackId, slot.id) }),
  );
}

/** The dot beside an insert that has a key: teal while its source plays, amber when the source track is gone. */
function keyDot(app: App, slot: EffectSlot): HTMLElement | null {
  const entries = Object.entries(slot.sidechain ?? {});
  if (!entries.length) return null;
  const gone = entries.find(([, source]) => !app.project.tracks.some((x) => x.id === source.trackId));
  if (gone)
    return h("i", {
      class: "kd warn",
      "data-role": "key-dot",
      "data-state": "gone",
      title: gone[1].label ? t("mixer.sc.dot.goneNamed", { name: gone[1].label }) : t("mixer.sc.dot.gone"),
    });
  const [jack, source] = entries[0]!;
  const name = app.project.tracks.find((x) => x.id === source.trackId)!.name;
  return h("i", {
    class: "kd",
    "data-role": "key-dot",
    "data-state": "ok",
    title: t("mixer.sc.dot.ok", { input: inputName(slot, jack), name, tap: tapLabel(source.tap) }),
  });
}

function toggleMute(app: App, id: string) {
  const tr = trackById(app.project, id);
  if (tr)
    app.project.edit(tr.muted ? t("mixer.unmute.undo") : t("mixer.mute.undo"), () => app.project.setTrackMuted(id, !tr.muted), {
      author: app.author,
    });
}
function toggleSolo(app: App, id: string) {
  const tr = trackById(app.project, id);
  if (tr)
    app.project.edit(tr.solo ? t("mixer.unsolo.undo") : t("mixer.solo.undo"), () => app.project.setTrackSolo(id, !tr.solo), { author: app.author });
}

const MAX_VOLUME = 1.5;

// The input travels linearly in gain. Position dB marks on the same scale as the thumb centre.
function volumeFader() {
  const scale = h("div", { class: "mx-scale", "aria-hidden": "true" });
  for (const db of [3, 0, -3, -6, -12, -24]) {
    const position = 10 ** (db / 20) / MAX_VOLUME;
    scale.append(h("span", { text: db > 0 ? "+" + db : String(db), style: { bottom: position * 100 + "%" } }));
  }
  return h("div", { class: "mx-fader", "data-role": "volume" }, scale);
}

/** Master strip: the main bus's limiter, the master volume, the master meter and the latency read-outs. */
function masterStrip(app: App, mainBusId: string | null): Built {
  const d = disposer();
  const project = app.project;
  const root = h("div", { class: "mx-strip master", "data-role": "master" });
  root.append(h("div", { class: "mx-head" }, h("span", { class: "mx-name static", text: t("mixer.master") })));

  const lat = h("div", { class: "mx-lat", "data-role": "latency" });
  root.append(lat);
  d.add(
    effect(() => {
      const samples = app.ws.cells.latency.value;
      const ms = (samples / app.ctx.sampleRate) * 1000;
      lat.replaceChildren(
        h("span", { text: t("mixer.latency") }),
        h("b", { "data-role": "latency-value", text: `${samples} smp · ${ms.toFixed(1)} ms` }),
      );
    }),
  );

  const inserts = h("div", { class: "mx-inserts" });
  const plus = h("button", {
    class: "mx-add",
    text: t("mixer.insert.add"),
    title: mainBusId ? t("mixer.master.addTitle") : t("mixer.master.noBus"),
    disabled: mainBusId ? null : "",
    onclick: (e: Event) => openMenu(e.currentTarget as HTMLElement, insertMenuItems(app, mainBusId!)),
  });
  root.append(inserts, plus);
  d.add(
    effect(() => {
      const track = mainBusId ? trackById(project, mainBusId) : undefined;
      const sel = selectedInsert.value;
      const effects = track?.effects ?? [];
      inserts.replaceChildren(
        ...effects.map((slot, i) => insertRow(app, mainBusId!, slot, i, effects.length, sel?.slotId === slot.id && sel.trackId === mainBusId)),
      );
    }),
  );
  root.append(h("div", { class: "mx-feed" }, t("mixer.output.main")));

  const dbRead = h("div", { class: "mx-db", "data-role": "db" });
  const faderHost = volumeFader();
  const meterHost = h("div", { class: "mx-meter" });
  const peak = h("div", { class: "mx-peak", title: t("mixer.peak") });
  root.append(dbRead, h("div", { class: "mx-faderrow" }, faderHost, meterHost), peak);
  d.add(
    effect(() => {
      const gain = project.masterVolume;
      dbRead.textContent = `${dbText(gain)} dB`;
      faderHost.style.setProperty("--gain", String(Math.min(1, gain / MAX_VOLUME)));
    }),
  );
  d.add(
    mountControl(faderHost, app, {
      label: t("mixer.masterVolume"),
      orientation: "vertical",
      min: 0,
      max: MAX_VOLUME,
      step: 0.005,
      get: () => project.masterVolume,
      set: (v) => project.setMasterVolume(v),
      format: (v) => `${dbText(v)} dB`,
      undoLabel: t("mixer.masterVolume.undo"),
      reset: 1,
      midi: { key: "master:volume", label: t("mixer.masterVolume") },
    }),
  );
  d.add(mountPeakMeter(meterHost, peak, () => app.ws.cells.levels.value.master));
  return { el: root, dispose: () => (d.run(), root.remove()) };
}
