import { curveProgress, curveThrough, expandCurves, type AutomationPoint } from "@audiorective/core/automation";
import { mixerDeviceId, effectDeviceId, type Project, type ProjectTrack } from "@audiorective/daw/project";
import { h, disposer } from "../../dom";
import { trackColor, withAlpha } from "../../colors";
import { snapBeat } from "../../layout";
import type { ArrangeView } from "./arrange-ctx";
import { showMenu, type MenuItem } from "./menu";
import { t, type MsgId } from "../../i18n";

export const AUTO_H = 46;
const PAD = 6;
const SVG = "http://www.w3.org/2000/svg";

const SLOT_NAMES: Record<string, MsgId> = {
  filter: "arrange.slot.filter",
  delay: "arrange.slot.delay",
  equalizer: "arrange.slot.equalizer",
  eq: "arrange.slot.equalizer",
  compressor: "arrange.slot.compressor",
  limiter: "arrange.slot.limiter",
  reverb: "arrange.slot.reverb",
};
const slotLabel = (type: string): string => (SLOT_NAMES[type] ? t(SLOT_NAMES[type]!) : type);

/** One automatable value of a track: where its points live, its range, how to read and write it. */
interface LaneSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  def: number;
  log: boolean;
  fmt(v: number): string;
  points(track: ProjectTrack): readonly AutomationPoint[];
  write(project: Project, trackId: string, pts: AutomationPoint[]): void;
}

const PARAM_NAMES: Record<string, MsgId> = {
  wet: "arrange.param.wet",
  frequency: "arrange.param.frequency",
  q: "arrange.param.q",
  delayTime: "arrange.param.delayTime",
  feedback: "arrange.param.feedback",
  threshold: "arrange.param.threshold",
  ratio: "arrange.param.ratio",
  knee: "arrange.param.knee",
  attack: "arrange.param.attack",
  release: "arrange.param.release",
  preDelay: "arrange.param.preDelay",
  decay: "arrange.param.decay",
};
const BAND_PARAMS: Record<string, MsgId> = { frequency: "arrange.param.bandFrequency", gain: "arrange.param.bandGain", q: "arrange.param.bandQ" };
const paramName = (id: string, fallback: string): string => {
  const known = PARAM_NAMES[id];
  if (known) return t(known);
  const band = /^band(\d+)\.(frequency|gain|q)$/.exec(id);
  return band ? t(BAND_PARAMS[band[2]!]!, { n: band[1]! }) : fallback;
};

const fmtUnit = (unit: string | undefined) => (v: number) => {
  if (unit === "hertz") return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
  if (unit === "seconds") return `${v.toFixed(2)} s`;
  if (unit === "decibel") return `${v.toFixed(1)} dB`;
  return v.toFixed(2);
};

function volumeSpec(): LaneSpec {
  return {
    key: "volume",
    label: t("arrange.lane.volume"),
    min: 0,
    max: 2,
    def: 1,
    log: false,
    fmt: (v) => `×${v.toFixed(2)}`,
    points: (t) => t.volumeAutomation,
    write: (p, id, pts) => p.setVolumeAutomation(id, pts),
  };
}

function panSpec(trackId: string): LaneSpec {
  const dev = mixerDeviceId(trackId);
  return {
    key: "pan",
    label: t("arrange.lane.pan"),
    min: -1,
    max: 1,
    def: 0,
    log: false,
    fmt: (v) =>
      Math.abs(v) < 0.005
        ? t("arrange.lane.panCenter")
        : v < 0
          ? t("arrange.lane.panLeft", { n: Math.round(-v * 100) })
          : t("arrange.lane.panRight", { n: Math.round(v * 100) }),
    points: (t) => t.parameterAutomation.find((l) => l.deviceId === dev && l.parameterId === "pan")?.points ?? [],
    write: (p, _id, pts) => p.setParameterAutomation(dev, "pan", pts),
  };
}

const laneKey = (deviceId: string, parameterId: string) => `${deviceId}|${parameterId}`;

function paramSpec(view: ArrangeView, track: ProjectTrack, deviceId: string, parameterId: string): LaneSpec {
  const ws = view.app.ws;
  let row: { name: string; min: number; max: number; default: number; unit?: string } | undefined;
  try {
    row = ws.deviceParameters(deviceId).find((r) => r.id === parameterId);
  } catch {
    row = undefined;
  }
  const slotId = deviceId.startsWith(`${track.id}:`) ? deviceId.slice(track.id.length + 1) : null;
  const slot = slotId ? track.effects.find((e) => e.id === slotId) : undefined;
  const slotName = slot ? slotLabel(slot.type) : t(parameterId.startsWith("send:") ? "arrange.slot.send" : "arrange.slot.device");
  let min = row?.min ?? 0;
  let max = row?.max ?? 1.5;
  if (!(max > min)) max = min + 1;
  const sendBus = parameterId.startsWith("send:") ? view.app.project.tracks.find((t) => t.id === parameterId.slice(5)) : undefined;
  return {
    key: laneKey(deviceId, parameterId),
    label: sendBus
      ? t("arrange.lane.send", { name: sendBus.name })
      : t("arrange.lane.slotParam", { slot: slotName, param: paramName(parameterId, row?.name ?? parameterId) }),
    min,
    max,
    def: row?.default ?? min,
    log: min > 0 && max / min >= 100,
    fmt: fmtUnit(row?.unit),
    points: (t) => t.parameterAutomation.find((l) => l.deviceId === deviceId && l.parameterId === parameterId)?.points ?? [],
    write: (p, _id, pts) => p.setParameterAutomation(deviceId, parameterId, pts),
  };
}

/** Lanes visible under a track: volume, pan, lanes that already have data and lanes added with the picker. */
export function visibleLanes(view: ArrangeView, track: ProjectTrack): LaneSpec[] {
  const out: LaneSpec[] = [volumeSpec(), panSpec(track.id)];
  const seen = new Set(out.map((l) => l.key));
  const mixer = mixerDeviceId(track.id);
  const add = (deviceId: string, parameterId: string) => {
    if (deviceId === mixer && parameterId === "pan") return;
    const key = laneKey(deviceId, parameterId);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(paramSpec(view, track, deviceId, parameterId));
  };
  for (const l of track.parameterAutomation) add(l.deviceId, l.parameterId);
  for (const key of view.shared.extraLanes.get(track.id) ?? []) {
    const [dev, par] = key.split("|");
    if (dev && par) add(dev, par);
  }
  return out;
}

/** Effect parameters of a track that can take a lane (the library refuses switches and a reverb's decay). */
function effectChoices(view: ArrangeView, track: ProjectTrack): Array<{ slotName: string; deviceId: string; id: string; name: string }> {
  const { app } = view;
  const out: Array<{ slotName: string; deviceId: string; id: string; name: string }> = [];
  for (const slot of track.effects) {
    const deviceId = effectDeviceId(track.id, slot.id);
    let rows: ReturnType<typeof app.ws.deviceParameters> = [];
    try {
      rows = app.ws.deviceParameters(deviceId);
    } catch {
      continue;
    }
    for (const r of rows) {
      try {
        app.project.parameterAutomationTarget(deviceId, r.id);
      } catch {
        continue; // not automatable (enabled, mode, a reverb decay, a macro-driven value)
      }
      out.push({ slotName: slotLabel(slot.type), deviceId, id: r.id, name: r.name });
    }
  }
  return out;
}

/** The "+ 參數" picker menu for a track. */
export function openLanePicker(view: ArrangeView, track: ProjectTrack, x: number, y: number): void {
  const shown = new Set(visibleLanes(view, track).map((l) => l.key));
  const toggle = (key: string) => {
    const set = view.shared.extraLanes.get(track.id) ?? new Set<string>();
    if (set.has(key)) set.delete(key);
    else set.add(key);
    view.shared.extraLanes.set(track.id, set);
    view.shared.rebuild();
  };
  const items: MenuItem[] = [
    { label: t("arrange.lane.volume"), checked: true, disabled: true, run: () => {} },
    { label: t("arrange.lane.pan"), checked: true, disabled: true, run: () => {} },
  ];
  const choices = effectChoices(view, track);
  let lastSlot = "";
  for (const c of choices) {
    if (c.slotName !== lastSlot) {
      items.push("sep");
      items.push({ node: h("div", { class: "hd" }, t("arrange.lane.insertHeading", { slot: c.slotName })) });
      lastSlot = c.slotName;
    }
    const key = laneKey(c.deviceId, c.id);
    items.push({ label: paramName(c.id, c.name), checked: shown.has(key), run: () => toggle(key) });
  }
  if (!choices.length) items.push("sep", { node: h("div", { class: "hd" }, t("arrange.lane.noInserts")) });
  showMenu(x, y, items);
}

/** The selected automation point, kept outside the lane: an edit rebuilds the lane, the selection must survive it. */
let selected: { lane: string; time: number } | null = null;

/** Render one lane (an SVG over the beat axis) into `host`. Returns dispose. */
export function renderAutomationLane(host: HTMLElement, track: ProjectTrack, spec: LaneSpec, view: ArrangeView): () => void {
  const { app, pxPerBeat, totalPx } = view;
  const project = app.project;
  const d = disposer();
  const color = trackColor(project, track.id);
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "auto-svg");
  svg.setAttribute("width", String(totalPx));
  svg.setAttribute("height", String(AUTO_H));
  host.append(svg);
  const readout = h("div", { class: "auto-readout" });
  host.append(readout);

  const secToX = (s: number) => project.tempoMap.secondsToBeat(s) * pxPerBeat;
  const norm = (v: number) => (spec.log ? Math.log(v / spec.min) / Math.log(spec.max / spec.min) : (v - spec.min) / (spec.max - spec.min));
  const yOf = (v: number) => PAD + (1 - Math.min(1, Math.max(0, norm(v)))) * (AUTO_H - 2 * PAD);
  const valueAt = (y: number) => {
    const n = Math.min(1, Math.max(0, 1 - (y - PAD) / (AUTO_H - 2 * PAD)));
    const v = spec.log ? spec.min * Math.pow(spec.max / spec.min, n) : spec.min + n * (spec.max - spec.min);
    return Number(v.toPrecision(4));
  };

  /** The middle of every linear segment between points that differ (`pts` in time order): where its bend handle sits. `index` is the point the segment leaves. */
  const bendHandles = (pts: AutomationPoint[]) =>
    pts.flatMap((from, index) => {
      const next = pts[index + 1];
      if (!next || from.shape !== "linear" || from.value === next.value) return [];
      return [{ from, index, time: (from.time + next.time) / 2, value: from.value + (next.value - from.value) * curveProgress(0.5, from.curve) }];
    });
  let working: AutomationPoint[] = spec.points(track).map((p) => ({ ...p }));
  const latestTrack = () => project.tracks.find((t) => t.id === track.id) ?? track;

  /** Delete / Backspace removes the selected point (the last one pressed in this lane). */
  const laneId = `${track.id}|${spec.key}`;
  const getSel = (): number | null => (selected?.lane === laneId ? selected.time : null);
  const setSel = (time: number | null) => void (selected = time === null ? (selected?.lane === laneId ? null : selected) : { lane: laneId, time });
  const draw = (activeIdx = -1) => {
    svg.replaceChildren();
    const el = (tag: string, attrs: Record<string, string>) => {
      const n = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      return n;
    };
    const defY = yOf(spec.def);
    svg.append(el("line", { x1: "0", x2: String(totalPx), y1: String(defY), y2: String(defY), class: "def-line" }));
    const bg = el("rect", { x: "0", y: "0", width: String(totalPx), height: String(AUTO_H), fill: "transparent", "data-role": "auto-bg" });
    svg.append(bg);
    if (!working.length) return;
    const pts = [...working].sort((a, b) => a.time - b.time);
    const sel = getSel();
    if (activeIdx < 0 && sel !== null) activeIdx = pts.findIndex((p) => Math.abs(p.time - sel) < 1e-6);
    // A bent segment is drawn as the straight pieces that follow it (the library's own approximation, within 0.5% of the segment's range).
    const dense = expandCurves(pts);
    let path = `M0 ${yOf(dense[0]!.value)} L${secToX(dense[0]!.time)} ${yOf(dense[0]!.value)}`;
    for (let i = 1; i < dense.length; i++) {
      const prev = dense[i - 1]!;
      const x = secToX(dense[i]!.time);
      if (prev.shape === "hold") path += ` L${x} ${yOf(prev.value)}`;
      path += ` L${x} ${yOf(dense[i]!.value)}`;
    }
    path += ` L${totalPx} ${yOf(dense[dense.length - 1]!.value)}`;
    svg.append(el("path", { d: `${path} L${totalPx} ${AUTO_H} L0 ${AUTO_H} Z`, fill: withAlpha(color, 0.16), "pointer-events": "none" }));
    svg.append(el("path", { d: path, fill: "none", stroke: color, "stroke-width": "1.6", "stroke-linejoin": "round", "pointer-events": "none" }));
    pts.forEach((p, i) => {
      const c = el("circle", {
        cx: String(secToX(p.time)),
        cy: String(yOf(p.value)),
        r: i === activeIdx ? "5.5" : "4",
        fill: i === activeIdx ? "var(--text)" : "var(--well)",
        stroke: color,
        "stroke-width": "2",
        class: "pt",
        "data-i": String(i),
        "data-role": "auto-point",
      });
      svg.append(c);
    });
    // The bend handle: a small diamond in the middle of every linear segment between points that differ.
    bendHandles(pts).forEach((h) => {
      const x = secToX(h.time);
      const y = yOf(h.value);
      svg.append(
        el("polygon", {
          points: `${x},${y - 4.5} ${x + 4.5},${y} ${x},${y + 4.5} ${x - 4.5},${y}`,
          fill: h.from.curve ? color : "var(--well)",
          stroke: color,
          "stroke-width": "1.5",
          class: "bend",
          "data-i": String(h.index),
          "data-role": "auto-bend",
        }),
      );
    });
  };
  draw();

  const commit = (label: string, pts: AutomationPoint[]) => {
    try {
      project.edit(label, () => spec.write(project, track.id, pts), { author: app.author });
    } catch (err) {
      console.warn("automation edit refused", err);
    }
    working = spec.points(latestTrack()).map((p) => ({ ...p }));
    draw();
  };
  const sorted = (pts: AutomationPoint[]) => [...pts].sort((a, b) => a.time - b.time);
  const key = (pts: AutomationPoint[]) => JSON.stringify(sorted(pts).map((p) => [p.time, p.value, p.shape, p.curve ?? 0]));
  const local = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const showReadout = (idx: number, p: AutomationPoint) => {
    const x = secToX(p.time);
    readout.style.display = "block";
    readout.style.left = `${Math.min(x + 8, totalPx - 80)}px`;
    readout.style.top = `${Math.max(1, yOf(p.value) - 20)}px`;
    const { bar, beatInBar } = project.meterMap.beatToBar(project.tempoMap.secondsToBeat(p.time));
    readout.textContent = `${spec.fmt(p.value)} · ${bar}.${Math.floor(beatInBar + 1e-9) + 1}`;
    void idx;
  };

  /** Drag `idx` of the sorted working list. */
  const drag = (e: PointerEvent, idx: number, label: string, original = key(working)) => {
    svg.setPointerCapture(e.pointerId);
    let cur = idx;
    const move = (ev: PointerEvent) => {
      const pts = sorted(working);
      const { x, y } = local(ev);
      const beat = Math.max(0, snapBeat(x / pxPerBeat, ev.altKey ? 0 : app.ui.snap.value));
      let time = project.tempoMap.beatToSeconds(beat);
      const lo = (pts[cur - 1]?.time ?? -Infinity) + 0.001;
      const hi = (pts[cur + 1]?.time ?? Infinity) - 0.001;
      time = Math.max(0, Math.min(hi, Math.max(lo, time)));
      const value = Math.min(spec.max, Math.max(spec.min, valueAt(y)));
      pts[cur] = { ...pts[cur]!, time, value };
      working = pts;
      draw(cur);
      showReadout(cur, pts[cur]!);
    };
    const up = () => {
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
      readout.style.display = "none";
      setSel(sorted(working)[cur]?.time ?? null);
      if (key(working) === original) return draw();
      commit(label, sorted(working));
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
  };

  /** Index (in time order) of the point under a pointer position, or -1. Pointer capture retargets click events to the svg, so hit-test by distance. */
  const pointNear = (clientX: number, clientY: number): number => {
    const r = svg.getBoundingClientRect();
    const pts = sorted(working);
    let best = -1;
    let bd = 10;
    pts.forEach((p, i) => {
      const dd = Math.hypot(secToX(p.time) - (clientX - r.left), yOf(p.value) - (clientY - r.top));
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    return best;
  };

  /** Index (in time order) of the point whose segment's bend handle is under a pointer position, or -1. */
  const bendNear = (clientX: number, clientY: number): number => {
    const r = svg.getBoundingClientRect();
    let best = -1;
    let bd = 9;
    for (const h of bendHandles(sorted(working))) {
      const dd = Math.hypot(secToX(h.time) - (clientX - r.left), yOf(h.value) - (clientY - r.top));
      if (dd < bd) {
        bd = dd;
        best = h.index;
      }
    }
    return best;
  };

  /** Bend the segment leaving `idx` of the sorted working list: the pointer's height sets where its middle is, the curve follows; one gesture, one undo step. */
  const dragBend = (e: PointerEvent, idx: number) => {
    svg.setPointerCapture(e.pointerId);
    const original = key(working);
    const move = (ev: PointerEvent) => {
      const pts = sorted(working);
      const a = pts[idx]!;
      const b = pts[idx + 1];
      if (!b) return;
      const mid = valueAt(local(ev).y);
      const curve = Math.round(curveThrough((mid - a.value) / (b.value - a.value)) * 100) / 100;
      // Near straight is straight: a hand cannot find an exact 0.
      const { curve: _old, ...plain } = a;
      pts[idx] = Math.abs(curve) < 0.03 ? plain : { ...plain, curve };
      working = pts;
      draw();
      readout.style.display = "block";
      readout.style.left = `${Math.min(secToX((a.time + b.time) / 2) + 8, totalPx - 80)}px`;
      readout.style.top = `${Math.max(1, yOf(mid) - 20)}px`;
      readout.textContent = t("arrange.auto.bendReadout", { n: (pts[idx]!.curve ?? 0).toFixed(2) });
    };
    const up = () => {
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
      readout.style.display = "none";
      if (key(working) === original) return draw();
      commit(t("arrange.auto.bend"), sorted(working));
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
  };

  const straighten = (idx: number) => {
    const pts = sorted(working);
    const { curve: _old, ...plain } = pts[idx]!;
    pts[idx] = plain;
    commit(t("arrange.auto.straighten"), pts);
  };

  let lastDown: { t: number; i: number; bend?: boolean } | null = null;
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = pointNear(e.clientX, e.clientY);
    if (hit < 0) {
      const bend = bendNear(e.clientX, e.clientY);
      if (bend >= 0) {
        // double-click on a bend handle straightens the segment (detected here, as for a point: pointer capture retargets dblclick)
        const now = performance.now();
        if (lastDown?.bend && lastDown.i === bend && now - lastDown.t < 450) {
          lastDown = null;
          return straighten(bend);
        }
        lastDown = { t: now, i: bend, bend: true };
        return dragBend(e, bend);
      }
    }
    if (hit >= 0) {
      // double-click on a point deletes it (detected here: pointer capture retargets the browser's dblclick)
      const now = performance.now();
      if (lastDown && lastDown.i === hit && now - lastDown.t < 450) {
        lastDown = null;
        const pts = sorted(working);
        pts.splice(hit, 1);
        return commit(t("arrange.auto.deletePoint"), pts);
      }
      lastDown = { t: now, i: hit };
      setSel(sorted(working)[hit]!.time);
      return drag(e, hit, t("arrange.auto.movePoint"));
    }
    lastDown = null;
    // click on empty lane: add a point (linear) and keep dragging it
    const { x, y } = local(e);
    const beat = Math.max(0, snapBeat(x / pxPerBeat, e.altKey ? 0 : app.ui.snap.value));
    const time = project.tempoMap.beatToSeconds(beat);
    const value = Math.min(spec.max, Math.max(spec.min, valueAt(y)));
    const before = key(working);
    const pts = sorted(working).filter((p) => Math.abs(p.time - time) > 1e-6);
    // the library stores the last point as "hold" (end marker); a point appended after it must turn that one back into a ramp
    const last = pts[pts.length - 1];
    if (last && time > last.time) pts[pts.length - 1] = { ...last, shape: "linear" };
    pts.push({ time, value, shape: "linear" });
    working = sorted(pts);
    const idx = working.findIndex((p) => Math.abs(p.time - time) <= 1e-6);
    setSel(time);
    draw(idx);
    app.ui.selectedTrackId.value = track.id;
    drag(e, idx, t("arrange.auto.addPoint"), before);
  };

  const onDbl = (e: MouseEvent) => {
    const i = pointNear(e.clientX, e.clientY);
    if (i < 0) {
      const bend = bendNear(e.clientX, e.clientY);
      if (bend >= 0 && sorted(working)[bend]?.curve) {
        e.stopPropagation();
        straighten(bend);
      }
      return;
    }
    e.stopPropagation();
    const pts = sorted(working);
    pts.splice(i, 1);
    commit(t("arrange.auto.deletePoint"), pts);
  };

  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const pts = sorted(working);
    const i = pointNear(e.clientX, e.clientY);
    if (i >= 0) {
      const set = (shape: "linear" | "hold") =>
        commit(
          t("arrange.auto.shape"),
          // A step has no bend: a point that turns to hold drops its curve.
          pts.map((p, k) => (k === i ? { time: p.time, value: p.value, shape, ...(shape === "linear" && p.curve ? { curve: p.curve } : {}) } : p)),
        );
      showMenu(e.clientX, e.clientY, [
        { label: t("arrange.auto.linear"), checked: pts[i]!.shape === "linear", run: () => set("linear") },
        { label: t("arrange.auto.hold"), checked: pts[i]!.shape === "hold", run: () => set("hold") },
        { label: t("arrange.auto.straightenMenu"), disabled: !pts[i]!.curve, run: () => straighten(i) },
        "sep",
        {
          label: t("arrange.auto.deleteMenu"),
          danger: true,
          run: () =>
            commit(
              t("arrange.auto.deletePoint"),
              pts.filter((_, k) => k !== i),
            ),
        },
      ]);
    } else {
      showMenu(e.clientX, e.clientY, [
        {
          label: t("arrange.auto.clearMenu", { name: spec.label }),
          danger: true,
          disabled: !pts.length,
          run: () => commit(t("arrange.auto.clear"), []),
        },
      ]);
    }
  };

  // Delete / Backspace removes the selected point; a press anywhere else drops the selection
  const onKeyDelete = (e: KeyboardEvent) => {
    const selTime = getSel();
    if ((e.key !== "Delete" && e.key !== "Backspace") || selTime === null || !svg.isConnected) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.tagName === "SELECT" || tgt.isContentEditable)) return;
    const pts = sorted(working);
    const i = pts.findIndex((p) => Math.abs(p.time - selTime) < 1e-6);
    setSel(null);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    pts.splice(i, 1);
    commit(t("arrange.auto.deletePoint"), pts);
  };
  const onOutside = (e: PointerEvent) => {
    if (getSel() === null || svg.contains(e.target as Node)) return;
    setSel(null);
    draw();
  };
  window.addEventListener("keydown", onKeyDelete, true);
  window.addEventListener("pointerdown", onOutside, true);
  svg.setAttribute("aria-label", t("arrange.auto.laneAria", { name: spec.label }));
  host.title = t("arrange.auto.hostTip");
  svg.addEventListener("pointerdown", onDown);
  svg.addEventListener("dblclick", onDbl);
  svg.addEventListener("contextmenu", onContext);
  d.add(() => {
    window.removeEventListener("keydown", onKeyDelete, true);
    window.removeEventListener("pointerdown", onOutside, true);
    svg.removeEventListener("pointerdown", onDown);
    svg.removeEventListener("dblclick", onDbl);
    svg.removeEventListener("contextmenu", onContext);
    svg.remove();
    readout.remove();
  });
  return () => d.run();
}

/** App action (command palette / console): a lowpass filter on the selected track (default FX) opening over four bars, as one Undo step. */
export function registerAutomationCommands(app: import("../../app").App, shared: import("./arrange-ctx").ArrangeShared): void {
  app.commands.register(
    "automation.demoFilterSweep",
    () => t("arrange.cmd.filterSweep"),
    () => {
      const project = app.project;
      const track =
        project.tracks.find((t) => t.id === (app.ui.selectedTrackId.value ?? "fx") && t.kind !== "bus") ?? project.tracks.find((t) => t.id === "fx");
      if (!track) return;
      const slot = track.effects.find((e) => e.type === "filter");
      const slotId = slot?.id ?? "lp";
      const t0 = app.ws.position;
      const beats = project.tempoMap.secondsToBeat(t0);
      const t1 = project.tempoMap.beatToSeconds(beats + 16);
      project.edit(
        t("arrange.auto.filterSweep"),
        () => {
          if (!slot)
            project.setTrackEffects(track.id, [
              ...track.effects,
              { id: slotId, type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 400, q: 0.9 },
            ]);
          project.setParameterAutomation(effectDeviceId(track.id, slotId), "frequency", [
            { time: t0, value: 300, shape: "linear" },
            { time: t1, value: 9000, shape: "hold" },
          ]);
        },
        { author: app.author },
      );
      app.ui.automationOpen.value = { ...app.ui.automationOpen.value, [track.id]: true };
      void shared;
    },
  );
}
