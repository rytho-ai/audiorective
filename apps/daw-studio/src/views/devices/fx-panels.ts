// Effect-panel upgrades: effect macros, the filter cutoff dot, the EQ response plot with precise fields, and the post-effects spectrum + meter.
import { effect } from "@audiorective/core";
import { mountEqEditor, mountLevelMeter, mountSpectrum, type EqBand } from "@audiorective/widgets";
import {
  effectDeviceId,
  effectMacroRange,
  type EffectSlot,
  type EffectMacroMapping,
  type EffectMacroParameter,
  type EffectMacroSettings,
} from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { toast } from "../../io/toast";
import { mountControl } from "./controls";
import { effectLabel, paramName } from "./effects";
import { t } from "../../i18n";

const MACRO_PARAMS: EffectMacroParameter[] = [
  "wet",
  "frequency",
  "q",
  "delayTime",
  "feedback",
  "threshold",
  "ratio",
  "knee",
  "attack",
  "release",
  "preDelay",
];
const macroParam = (parameter: EffectMacroParameter) => paramName(parameter) ?? parameter;

const trackOf = (app: App, trackId: string) => app.project.tracks.find((t) => t.id === trackId);
export const macrosOf = (app: App, trackId: string): readonly EffectMacroSettings[] => trackOf(app, trackId)?.effectMacros ?? [];
/** The macro that drives one slot parameter, if any (such a parameter is not edited directly). */
export const macroOwner = (app: App, trackId: string, slotId: string, parameter: string) =>
  macrosOf(app, trackId).find((m) => m.targets.some((t) => t.slotId === slotId && t.parameter === parameter));

/** A numeric port over one built-in parameter: reads the live row (tracked), writes directly (the caller groups a gesture). */
function effectPort(app: App, trackId: string, slotId: string, parameter: string, fallback: () => number) {
  const devId = effectDeviceId(trackId, slotId);
  return {
    get value(): number {
      try {
        return app.ws.deviceParameters(devId).find((r) => r.id === parameter)?.value ?? fallback();
      } catch {
        return fallback();
      }
    },
    set value(v: number) {
      try {
        app.project.setDeviceParameter(devId, parameter, v);
      } catch (err) {
        console.warn("effect parameter rejected", err);
      }
    },
  };
}

type Port = { value: number };

/** Direct writes while a pointer / key / wheel gesture runs on `el`; when it ends, the whole move is one Undo step. */
function groupGesture(el: HTMLElement, app: App, ports: readonly Port[], label: string): () => void {
  let before: number[] | null = null;
  let wheelTimer = 0;
  const begin = () => {
    before ??= ports.map((p) => p.value);
  };
  const finish = () => {
    if (!before) return;
    const from = before;
    before = null;
    const to = ports.map((p) => p.value);
    if (to.every((v, i) => v === from[i])) return;
    ports.forEach((p, i) => (p.value = from[i]!));
    app.project.edit(label, () => ports.forEach((p, i) => (p.value = to[i]!)), { author: app.author });
  };
  const down = () => {
    begin();
    window.addEventListener("pointerup", finish, { once: true });
    window.addEventListener("pointercancel", finish, { once: true });
  };
  const key = (e: KeyboardEvent) => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey) begin();
  };
  const wheel = () => {
    begin();
    clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(finish, 250);
  };
  el.addEventListener("pointerdown", down, true);
  el.addEventListener("keydown", key, true);
  el.addEventListener("keyup", finish, true);
  el.addEventListener("wheel", wheel, { capture: true, passive: true });
  return () => {
    clearTimeout(wheelTimer);
    el.removeEventListener("pointerdown", down, true);
    el.removeEventListener("keydown", key, true);
    el.removeEventListener("keyup", finish, true);
    el.removeEventListener("wheel", wheel, true);
  };
}

/** Frequency-response plot of a Filter or EQ slot, with draggable dots (drag = frequency / gain; Page Up/Down or wheel = Q). */
export function responsePlot(app: App, trackId: string, slot: EffectSlot, d: ReturnType<typeof disposer>): HTMLElement {
  const wrap = h("div", { class: "dv-plot", "data-role": slot.type === "eq" ? "eq-plot" : "filter-plot" });
  const ports: Port[] = [];
  let bands: EqBand[] = [];
  if (slot.type === "filter") {
    if (!macroOwner(app, trackId, slot.id, "frequency")) {
      const frequency = effectPort(app, trackId, slot.id, "frequency", () => slot.frequency);
      const q = macroOwner(app, trackId, slot.id, "q") ? undefined : effectPort(app, trackId, slot.id, "q", () => slot.q);
      ports.push(frequency, ...(q ? [q] : []));
      bands = [{ id: slot.id, label: t("devices.eq.cutoff"), frequency, q }];
    }
  } else if (slot.type === "eq") {
    bands = slot.bands.flatMap((band, i) => {
      const name =
        slot.bands.length === 3 ? [t("devices.eq.low"), t("devices.eq.mid"), t("devices.eq.high")][i]! : t("devices.eq.band", { n: i + 1 });
      const port = (key: "frequency" | "gain" | "q"): Port => effectPort(app, trackId, slot.id, `band${i}.${key}`, () => band[key]);
      const frequency = port("frequency");
      const gain = port("gain");
      const q = port("q");
      ports.push(frequency, gain, q);
      return [{ id: `${slot.id}-${i}`, label: name, frequency, gain, q }];
    });
  }
  const phases = { v: new Float32Array(0) };
  const editor = mountEqEditor(wrap, {
    label: slot.type === "eq" ? t("devices.eq.plotEq") : t("devices.eq.plotFilter"),
    maxHz: Math.min(20_000, app.ctx.sampleRate / 2),
    minDb: slot.type === "eq" ? -24 : -36,
    maxDb: 24,
    bands,
    readResponse(frequencies, magnitudes) {
      void app.project.cells.revision.value;
      if (phases.v.length !== frequencies.length) phases.v = new Float32Array(frequencies.length);
      return app.ws.trackFilterResponse(trackId, slot.id, frequencies, magnitudes, phases.v);
    },
  });
  d.add(() => editor.dispose());
  d.add(groupGesture(wrap, app, ports, slot.type === "eq" ? t("devices.eq.undoBands") : t("devices.eq.undoCutoff")));
  return wrap;
}

/** Precise number fields for every EQ band (Hz, dB, Q): typing a value is one Undo step. */
export function eqFields(app: App, trackId: string, slot: Extract<EffectSlot, { type: "eq" }>, d: ReturnType<typeof disposer>): HTMLElement {
  const grid = h("div", { class: "dv-eqfields", "data-role": "eq-fields" });
  slot.bands.forEach((band, i) => {
    const name = slot.bands.length === 3 ? [t("devices.eq.lowShort"), t("devices.eq.midShort"), t("devices.eq.highShort")][i]! : String(i + 1);
    grid.append(h("span", { class: "dv-eqname", text: name }));
    for (const [key, unit, min, max, step] of [
      ["frequency", "Hz", 20, 20000, 1],
      ["gain", "dB", -24, 24, 0.1],
      ["q", "Q", 0.1, 20, 0.1],
    ] as const) {
      const port = effectPort(app, trackId, slot.id, `band${i}.${key}`, () => band[key]);
      const input = h("input", {
        class: "dv-num dv-eqnum",
        type: "number",
        min: String(min),
        max: String(max),
        step: String(step),
        title: t("devices.eq.fieldTitle", {
          name,
          what: key === "frequency" ? t("devices.param.frequency") : key === "gain" ? t("devices.param.gain") : "Q",
          unit,
        }),
        "aria-label": t("devices.eq.fieldAria", { name, key }),
        "data-band": String(i),
        "data-field": key,
      }) as HTMLInputElement;
      const show = () => {
        if (document.activeElement !== input) input.value = String(Math.round(port.value * 100) / 100);
      };
      input.addEventListener("change", () => {
        const v = Number(input.value);
        if (!Number.isFinite(v)) return show();
        const clamped = Math.max(min, Math.min(max, v));
        app.project.edit(t("devices.eq.undoBand", { name }), () => (port.value = clamped), { author: app.author });
        input.value = String(Math.round(port.value * 100) / 100);
      });
      // the browser's own text undo would rewrite the field; Undo here means the project's history
      input.addEventListener("keydown", (e) => {
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
        e.preventDefault();
        void (e.shiftKey ? app.project.redo() : app.project.undo());
      });
      d.add(effect(show));
      grid.append(input);
    }
  });
  return grid;
}

/** One macro knob per row with its targets as removable chips; the whole set is edited as a effect preset (one Undo step per change). */
export function macroCard(app: App, trackId: string, color: string, d: ReturnType<typeof disposer>): HTMLElement {
  const card = h("section", { class: "dv-card dv-macros", style: `--tc:${color}`, "data-role": "macros" });
  const effects = () => trackOf(app, trackId)?.effects ?? [];
  const commit = async (label: string, next: readonly EffectMacroSettings[]) => {
    try {
      app.project.edit(label, () => app.project.setTrackEffectPreset(trackId, { effects: effects(), macros: next }), { author: app.author });
      await app.ws.flush();
    } catch (err) {
      toast(t("devices.macro.failed", { error: err instanceof Error ? err.message : String(err) }), "error", 5000);
    }
  };
  const add = h("button", {
    class: "pill sm",
    text: t("devices.macro.add"),
    "data-role": "macro-add",
    onclick: () => {
      const list = macrosOf(app, trackId);
      let n = list.length + 1;
      while (list.some((m) => m.label === t("devices.macro.name", { n }))) n++;
      void commit(t("devices.macro.undoAdd"), [...list, { id: crypto.randomUUID(), label: t("devices.macro.name", { n }), value: 0.5, targets: [] }]);
    },
  });
  card.append(
    h(
      "header",
      {},
      h("strong", { text: t("devices.macro.title") }),
      h("span", { class: "dv-sub", text: t("devices.macro.sub") }),
      h("span", { class: "spacer" }),
      add,
    ),
  );
  const chain = effects();
  const targetLabel = ({ slotId, parameter }: Pick<EffectMacroMapping, "slotId" | "parameter">) => {
    const i = chain.findIndex((s) => s.id === slotId);
    return i < 0 ? macroParam(parameter) : `${i + 1}. ${effectLabel(chain[i]!.type)} ${macroParam(parameter)}`;
  };
  const macros = macrosOf(app, trackId);
  if (!macros.length) card.append(h("div", { class: "dv-empty", text: t("devices.macro.empty") }));
  for (const macro of macros) {
    const label = macro.label ?? macro.id;
    const knob = h("div", { class: "dv-knob", "data-macro": macro.id });
    const chips = h("div", { class: "dv-chips" });
    const row = h(
      "div",
      { class: "dv-macro", "data-macro-row": macro.id },
      knob,
      h("div", { class: "dv-macro-body" }, h("strong", { text: label }), chips),
    );
    d.add(
      mountControl(knob, app, {
        label,
        orientation: "rotary",
        min: 0,
        max: 1,
        step: 0.01,
        get: () => app.ws.trackMacroValue(trackId, macro.id)?.value ?? macro.value,
        set: (v) => void app.project.setTrackMacroValue(trackId, macro.id, v),
        format: (v) => `${Math.round(v * 100)}%`,
        undoLabel: t("devices.macro.undoAdjust", { name: label }),
        reset: 0.5,
        midi: { key: `macro:${trackId}:${macro.id}`, label: t("devices.macro.midi", { name: label }) },
      }),
    );
    const retarget = (targets: readonly EffectMacroMapping[]) =>
      commit(
        t("devices.macro.undoTargets"),
        macrosOf(app, trackId).map((m) => (m.id === macro.id ? { ...m, targets } : m)),
      );
    for (const target of macro.targets)
      chips.append(
        h("button", {
          class: "dv-chip",
          text: `${targetLabel(target)} ×`,
          title: t("devices.macro.untarget"),
          onclick: () =>
            void retarget(
              (macrosOf(app, trackId).find((m) => m.id === macro.id)?.targets ?? []).filter(
                (t) => t !== target && !(t.slotId === target.slotId && t.parameter === target.parameter),
              ),
            ),
        }),
      );
    const candidates = chain.flatMap((slot) =>
      MACRO_PARAMS.flatMap((parameter) => {
        const range = effectMacroRange(slot, parameter);
        if (!range || macroOwner(app, trackId, slot.id, parameter)) return [];
        return [
          {
            slotId: slot.id,
            parameter,
            min: range[0],
            max: range[1],
            scale: parameter === "frequency" ? ("exponential" as const) : ("linear" as const),
          },
        ];
      }),
    );
    const choose = h("select", {
      class: "dv-select",
      "aria-label": t("devices.macro.targetsOf", { name: label }),
      "data-role": "macro-target",
    }) as HTMLSelectElement;
    choose.add(new Option(candidates.length ? t("devices.macro.assign") : t("devices.macro.noParams"), ""));
    candidates.forEach((c, i) => choose.add(new Option(targetLabel(c), String(i))));
    choose.disabled = !candidates.length;
    choose.addEventListener("change", () => {
      const c = choose.value === "" ? undefined : candidates[Number(choose.value)];
      if (c) void retarget([...(macrosOf(app, trackId).find((m) => m.id === macro.id)?.targets ?? []), c]);
    });
    const del = h("button", {
      class: "mx-mini del",
      text: "×",
      title: t("devices.macro.remove"),
      "aria-label": t("devices.macro.removeAria", { name: label }),
      onclick: () =>
        void commit(
          t("devices.macro.undoRemove"),
          macrosOf(app, trackId).filter((m) => m.id !== macro.id),
        ),
    });
    row.append(h("div", { class: "dv-macro-side" }, choose, del));
    card.append(row);
  }
  return card;
}

/** Spectrum and peak / RMS meter of what leaves the effects (after the last insert). Returns null when the track has no tap. */
export function outputMonitor(app: App, trackId: string, color: string): { el: HTMLElement; dispose: () => void } | null {
  const tap = app.ws.trackEffectOutput(trackId);
  if (!tap) return null;
  const analyser = app.ctx.createAnalyser();
  analyser.fftSize = 2048;
  tap.connect(analyser);
  const box = h("div", { class: "dv-spectrum" });
  const meterBox = h("div", { class: "dv-meter" });
  const el = h(
    "section",
    { class: "dv-card dv-monitor", style: `--tc:${color}`, "data-role": "effects-output" },
    h("header", {}, h("strong", { text: t("devices.monitor.title") }), h("span", { class: "dv-sub", text: t("devices.monitor.sub") })),
    box,
    meterBox,
  );
  const spectrum = mountSpectrum(box, {
    label: t("devices.monitor.spectrum"),
    sampleRate: app.ctx.sampleRate,
    fftSize: analyser.fftSize,
    read: (bins) => analyser.getFloatFrequencyData(bins),
  });
  const meter = mountLevelMeter(meterBox, {
    label: t("devices.monitor.peak"),
    source: { sampleCount: analyser.fftSize, read: (samples) => analyser.getFloatTimeDomainData(samples) },
  });
  return {
    el,
    dispose() {
      spectrum.dispose();
      meter.dispose();
      try {
        tap.disconnect(analyser);
      } catch {
        /* the track may already be gone */
      }
    },
  };
}
