import "./styles.css";
import { createBus, knobSpecs, reading, type Ctx, type InternalState } from "./ctx";
import { AMP, INPUT_KNOBS, PEDALS, PEDAL_TYPES, knobNorm, micPosition, type PedalType } from "./defs";
import { $ } from "./dom";
import { renderEditor, renderReadout } from "./editor";
import { SKELETON, buildInputStrip, inputOut, paintMeter, renderInput, renderLatency, renderLib, renderTuner } from "./panels";
import { installRowDrag, renderRow } from "./row";
import type { LatencyParts, RigHandle, RigOptions, RigState } from "./types";

export type * from "./types";
export { AMP, INPUT_KNOBS, PEDALS, PEDAL_TYPES } from "./defs";

const DEFAULT_CHAIN: PedalType[] = ["compressor", "chorus", "echo", "reverb"];

export function createRig(container: HTMLElement, options: RigOptions = {}): RigHandle {
  const chainTypes = options.chain ?? DEFAULT_CHAIN;
  const bypassed = new Set(options.bypassed ?? ["echo"]);
  const state: InternalState = {
    chain: chainTypes.map((type) => ({ id: type, type })),
    on: Object.fromEntries(PEDAL_TYPES.map((t) => [t, chainTypes.includes(t) && !bypassed.has(t)])),
    knobs: Object.fromEntries(PEDAL_TYPES.map((t) => [t, PEDALS[t].knobs.map((k) => k.def)])),
    amp: AMP.knobs.map((k) => k.def),
    mic: { x: 0.27, y: 0.5 },
    input: { source: "test", deviceId: null, gain: INPUT_KNOBS[0]!.def, gate: INPUT_KNOBS[1]!.def },
    sel: chainTypes[1] ?? chainTypes[0] ?? "amp",
    riff: false,
    leds: {},
    devices: [],
    status: { text: "", kind: "info" },
    latency: { input: null, processing: null, output: null, total: null },
    tuner: null,
  };

  container.classList.add("rig");
  container.innerHTML = SKELETON;

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const toast = (text: string) => {
    const e = $("#rig-toast", container);
    e.textContent = text;
    e.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => e.classList.remove("show"), 1500);
  };
  const bus = createBus(toast);

  const dyn = new Set<() => void>(); // knobs rebuilt on every render
  const fixed = new Set<() => void>(); // the input strip's knobs
  const fitLabels = () => {
    // every printed name shrinks to fit inside its pedal's frame (82 % of the body width), whatever the typeface
    for (const nm of container.querySelectorAll<HTMLElement>(".pedal .label .nm")) {
      nm.style.transform = "";
      const room = nm.closest<HTMLElement>(".pedal")!.clientWidth * 0.82;
      const w = nm.offsetWidth;
      if (w > room) nm.style.transform = `scale(${room / w})`;
    }
  };

  const ctx: Ctx = {
    root: container,
    state,
    render() {
      dyn.clear();
      renderRow(ctx);
      renderEditor(ctx);
      renderLib(ctx);
      fitLabels();
    },
    renderChrome() {
      renderInput(ctx);
      renderLatency(ctx);
      renderTuner(ctx);
    },
    repaintKnobs() {
      for (const p of dyn) p();
      for (const p of fixed) p();
    },
    registerKnob: (paint, persistent) => (persistent ? fixed : dyn).add(paint),
    toast,
    emit: bus.emit,
    emitKnob(target, spec, norm) {
      const r = reading(spec, norm);
      bus.emit("knob", { target, name: spec.name, ...r });
    },
    renderReadout: () => renderReadout(ctx),
    select(id) {
      if (state.sel === id) return;
      state.sel = id;
      ctx.render();
      bus.emit("select", { id });
    },
  };

  buildInputStrip(ctx);
  ctx.renderChrome();
  ctx.render();
  const stopDrag = installRowDrag(ctx);
  const onResize = () => renderRow(ctx);
  addEventListener("resize", onResize);
  void document.fonts?.ready.then(() => ctx.render());

  // ---- test input: pluck and loop riff
  const pluckBtn = $<HTMLButtonElement>("#rig-pluck", container);
  const riffBtn = $<HTMLButtonElement>("#rig-riff", container);
  const paintRiff = () => {
    riffBtn.classList.toggle("on", state.riff);
    riffBtn.textContent = state.riff ? "Stop riff" : "Loop riff";
  };
  pluckBtn.addEventListener("click", () => bus.emit("pluck", { note: null }));
  riffBtn.addEventListener("click", () => {
    state.riff = !state.riff;
    paintRiff();
    bus.emit("riff", { on: state.riff }, () => {
      state.riff = !state.riff;
      paintRiff();
    });
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== "Space" || e.repeat || e.ctrlKey || e.metaKey || e.altKey || pluckBtn.disabled) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName))) return;
    e.preventDefault();
    pluckBtn.click();
  };
  addEventListener("keydown", onKey);
  // a mouse click must not leave a button focused, or Space would press it instead of plucking
  container.addEventListener("click", (e) => {
    if (e.detail > 0) (e.target as Element).closest("button")?.blur();
  });

  // ---- the handle
  const target = (id: string) => (id === "amp" || id === "input" || PEDALS[id as PedalType] ? id : null);
  const findKnob = (id: string, name: string) => {
    const t = target(id);
    if (!t) throw new Error(`unknown knob target "${id}"`);
    const i = knobSpecs(t).findIndex((k) => k.name === name);
    if (i < 0) throw new Error(`"${id}" has no knob "${name}"`);
    return { t, i, spec: knobSpecs(t)[i]! };
  };
  const knobArr = (t: string) => (t === "amp" ? state.amp : state.knobs[t]!);

  const handle: RigHandle = {
    getState(): RigState {
      const read = (t: string, norms: number[]) => Object.fromEntries(knobSpecs(t).map((s, i) => [s.name, reading(s, norms[i]!)]));
      const i = inputOut(ctx);
      return {
        chain: state.chain.map((x) => ({ ...x })),
        pedals: Object.fromEntries(state.chain.map((x) => [x.id, { type: x.type, on: state.on[x.id]!, knobs: read(x.id, state.knobs[x.id]!) }])),
        amp: read("amp", state.amp),
        mic: { position: micPosition(state.mic.x, state.mic.y), ...state.mic },
        input: i,
        selected: state.sel,
        riff: state.riff,
      };
    },
    on: bus.on,
    setMeter(which, level, opts) {
      const db = opts?.unit === "linear" ? (level > 1e-5 ? 20 * Math.log10(level) : -Infinity) : level;
      paintMeter(ctx, which, db);
    },
    setLatency(p: LatencyParts) {
      const n = (v: number | null | undefined) => (typeof v === "number" && isFinite(v) ? v : null);
      const l = { input: n(p.input), processing: n(p.processing), output: n(p.output), total: n(p.total) };
      if (l.total == null && l.input != null && l.processing != null && l.output != null) l.total = l.input + l.processing + l.output;
      state.latency = l;
      renderLatency(ctx);
    },
    setInputDevices(list) {
      state.devices = list.map((d) => ({ ...d }));
      renderInput(ctx);
    },
    setInputStatus(text, kind = "info") {
      state.status = { text, kind };
      renderInput(ctx);
    },
    setLed(id, on) {
      if (on == null) delete state.leds[id];
      else state.leds[id] = on;
      ctx.render();
    },
    setTuner(r) {
      state.tuner = r;
      renderTuner(ctx);
    },
    toast,
    setChain(types) {
      state.chain = types.map((type) => ({ id: type, type }));
      if (state.sel !== "amp" && !state.chain.some((x) => x.id === state.sel)) state.sel = "amp";
      ctx.render();
    },
    setBypass(id, on) {
      if (!PEDALS[id as PedalType]) throw new Error(`unknown pedal "${id}"`);
      state.on[id] = on;
      ctx.render();
    },
    setKnob(id, name, v) {
      const { t, i, spec } = findKnob(id, name);
      const norm = v.norm ?? (v.value != null ? knobNorm(spec, v.value) : undefined);
      if (norm == null) throw new Error("setKnob needs value or norm");
      const c = Math.max(0, Math.min(1, norm));
      if (t === "input") state.input[name as "gain" | "gate"] = c;
      else knobArr(t)[i] = c;
      ctx.repaintKnobs();
      renderReadout(ctx);
    },
    setMic(p) {
      if ("position" in p) {
        const pos = Math.max(0, Math.min(1, p.position));
        state.mic = { x: 0.27 + (pos * 0.45) / 1.6, y: 0.5 };
      } else state.mic = { x: Math.max(0.04, Math.min(0.96, p.x)), y: Math.max(0.06, Math.min(0.94, p.y)) };
      ctx.render();
    },
    setInput(p) {
      if (p.source) state.input.source = p.source;
      if (p.deviceId !== undefined) state.input.deviceId = p.deviceId;
      if (p.gain != null) state.input.gain = knobNorm(INPUT_KNOBS[0]!, p.gain);
      if (p.gate != null) state.input.gate = knobNorm(INPUT_KNOBS[1]!, p.gate);
      renderInput(ctx);
      ctx.repaintKnobs();
    },
    select(id) {
      state.sel = id;
      ctx.render();
    },
    setRiff(on) {
      state.riff = on;
      paintRiff();
    },
    destroy() {
      stopDrag();
      removeEventListener("resize", onResize);
      removeEventListener("keydown", onKey);
      clearTimeout(toastTimer);
      container.innerHTML = "";
      container.classList.remove("rig");
    },
  };
  return handle;
}
