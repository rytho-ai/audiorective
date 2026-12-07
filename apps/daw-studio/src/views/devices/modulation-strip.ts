// The modulator strip under the device row: one card per modulator of the track (a live waveform drawn from its real params, its name and params, its routes as chips
// with a depth slider), the `+ modulator` menu, and the two ways to make a route: drag the handle onto a knob, or the connect mode that lights the knobs that can take one.
import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { h } from "../../dom";
import { toast } from "../../io/toast";
import { hasMessage, t, type MsgId } from "../../i18n";
import { settings } from "../../settings";
import { openMenu } from "./menu";
import { armed, connectRoute, currentJack, dragging, edit, percent, routeKey, selectedRoute, signed, svg, targetLabel, trackOf } from "./modulation";

type Mod = { id: string; type: string; params?: Record<string, number | string | boolean> };

const SHAPES = ["sin", "tri", "saw", "sqr"] as const;
const CLOCK_OUTPUTS = ["beat", "bar", "phase"] as const;
/** Cycles per beat of an Lfo that follows the song, by the note value the panel names (a quarter note is a beat). */
const DIVISIONS: Readonly<Record<string, number>> = { "1/1": 0.25, "1/2": 0.5, "1/4": 1, "1/8": 2, "1/16": 4 };
const num = (m: Mod, key: string, fallback: number): number => (typeof m.params?.[key] === "number" ? (m.params[key] as number) : fallback);

/** The rate an Lfo needs to run `cyclesPerBeat` cycles to the beat at the song's tempo (its rate param picks a power-of-two ratio to the clock, once). */
const rateFor = (app: App, cyclesPerBeat: number) => Math.min(40, Math.max(0.05, (cyclesPerBeat * app.project.bpm) / 60));
const divisionOf = (app: App, m: Mod): string => {
  const cycles = num(m, "rate", 2) / (app.project.bpm / 60);
  return Object.entries(DIVISIONS).reduce(
    (best, [k, v]) => (Math.abs(Math.log2(v / cycles)) < Math.abs(Math.log2(DIVISIONS[best]! / cycles)) ? k : best),
    "1/4",
  );
};

const typeLabel = (type: string, title: string) => (hasMessage(`devices.mod.type.${type}`) ? t(`devices.mod.type.${type}` as MsgId) : title);

/** What a modulator draws as its picture: samples of one cycle in 0..1 (bipolar waves are mapped from -1..1), and where the live position sits. */
function shapeOf(app: App, m: Mod, jack: string): { at(p: number): number; cycleBeats: number; bip: boolean } {
  const f = (x: number) => x - Math.floor(x);
  if (m.type === "lfo") {
    const level = num(m, "level", 0.8);
    const sync = num(m, "sync", 0) >= 0.5;
    const phase = num(m, "phase", 0) / 360;
    const wave = (p: number) => {
      const q = f(p + phase);
      return jack === "tri"
        ? q < 0.5
          ? 4 * q - 1
          : 3 - 4 * q
        : jack === "saw"
          ? 2 * q - 1
          : jack === "sqr"
            ? q < 0.5
              ? 1
              : -1
            : Math.sin(2 * Math.PI * q);
    };
    const cycleBeats = sync ? 1 / DIVISIONS[divisionOf(app, m)]! : ((app.project.bpm / 60) * 1) / num(m, "rate", 2);
    return { at: (p) => (wave(p) * level + 1) / 2, cycleBeats, bip: true };
  }
  if (m.type === "env") {
    const a = num(m, "attack", 0.03);
    const d = num(m, "decay", 0.45);
    const s = num(m, "sustain", 0.75);
    const r = num(m, "release", 0.35);
    const hold = 0.35;
    const total = a + d + hold + r;
    // attack is linear; decay and release are exponential and reach 1 % of their distance after their time
    return {
      at: (p) => {
        const x = p * total;
        if (x < a) return x / a;
        if (x < a + d) return s + (1 - s) * Math.pow(0.01, (x - a) / d);
        if (x < a + d + hold) return s;
        return s * Math.pow(0.01, (x - a - d - hold) / r);
      },
      cycleBeats: (total * app.project.bpm) / 60,
      bip: false,
    };
  }
  if (m.type === "song-clock") {
    const gate = num(m, "gate", 0.25);
    return jack === "phase"
      ? { at: (p) => f(p), cycleBeats: 4, bip: false }
      : jack === "bar"
        ? { at: (p) => (p < gate / 4 ? 1 : 0), cycleBeats: 4, bip: false }
        : { at: (p) => (f(p * 4) < gate ? 1 : 0), cycleBeats: 4, bip: false };
  }
  return { at: () => 0.5, cycleBeats: 4, bip: false };
}

/**
 * Whether a module type can run beside an effect chain as a modulator, read from its description: it has a control output, takes no audio in, and is not a note source
 * (an output jack of kind `pitch` means it plays MIDI notes, which a chain has none of).
 */
export function canModulate(type: { jacks: Record<string, { direction: string; signal: string; kind?: string }> }): boolean {
  const jacks = Object.values(type.jacks);
  return (
    jacks.some((j) => j.direction === "out" && j.signal === "control") &&
    !jacks.some((j) => j.direction === "in" && j.signal === "audio") &&
    !jacks.some((j) => j.direction === "out" && j.kind === "pitch")
  );
}

/** The strip, mounted under the device row of `trackId`. Returns it; `d` collects what must stop with it. */
export function modulationStrip(app: App, trackId: string, d: { add(fn: () => void): void }, scope: HTMLElement): HTMLElement {
  const strip = h("section", { class: "dv-strip", "data-role": "mod-strip", "aria-label": t("devices.mod.strip") });
  const track0 = trackOf(app, trackId)!;
  const mods = track0.modulation.patch.modules as readonly Mod[];
  const open = settings.modStripOpen.value;

  const addBtn = h("button", {
    class: "pill sm",
    type: "button",
    "data-role": "mod-add",
    text: t("devices.mod.add"),
    "aria-haspopup": "menu",
    onclick: (e: Event) => {
      const types = app.ws.moduleCatalog.types.map((x) => x.describe()).filter(canModulate);
      openMenu(
        e.currentTarget as HTMLElement,
        types.map((x) => ({
          label: typeLabel(x.type, x.title),
          hint: hasMessage(`devices.mod.desc.${x.type}`) ? t(`devices.mod.desc.${x.type}` as MsgId) : (x.description ?? ""),
          run: () => addModulator(app, trackId, x.type),
        })),
      );
    },
  });
  const toggle = h(
    "button",
    {
      class: "tgl",
      type: "button",
      "data-role": "mod-toggle",
      "aria-expanded": String(open),
      onclick: () => {
        settings.modStripOpen.value = !settings.modStripOpen.value;
        (strip as HTMLElement & { rerender?: () => void }).rerender?.();
      },
    },
    h("i", { text: "▾" }),
    t("devices.mod.title", { track: track0.name }),
  );
  const summary = h("span", { class: "sum" });
  summary.textContent = open
    ? t("devices.mod.hint")
    : mods.length
      ? mods.map((m) => `${m.id} → ${track0.modulation.routes.filter((r) => r.from.startsWith(`${m.id}.`)).length}`).join("　·　")
      : t("devices.mod.none");
  strip.append(h("header", {}, toggle, summary, addBtn));
  (strip as HTMLElement & { rerender?: () => void }).rerender = () => {
    toggle.setAttribute("aria-expanded", String(settings.modStripOpen.value));
    summary.textContent = settings.modStripOpen.value
      ? t("devices.mod.hint")
      : mods.length
        ? mods
            .map((m) => `${m.id} → ${(trackOf(app, trackId)?.modulation.routes ?? []).filter((r) => r.from.startsWith(`${m.id}.`)).length}`)
            .join("　·　")
        : t("devices.mod.none");
    body.hidden = !settings.modStripOpen.value;
  };
  const body = h("div", { class: "sbody", hidden: open ? null : "" });
  strip.append(body);
  if (!mods.length) body.append(h("span", { class: "mnone pad", text: t("devices.mod.empty") }));
  const cards = mods.map((m) => modulatorCard(app, trackId, m, d));
  for (const c of cards) body.append(c.el);

  // one frame loop for every picture and every value that follows the song: the cards, the depth sliders, the chips
  let raf = 0;
  const loop = () => {
    for (const c of cards) c.frame();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  d.add(() => cancelAnimationFrame(raf));
  armMode(app, trackId, scope, d);
  return strip;
}

/** Adds a modulator as one Undo step. An Lfo follows the song by default and a song clock is added for it to follow; an ADSR is triggered by the clock's bar pulse. */
function addModulator(app: App, trackId: string, type: string): void {
  const track = trackOf(app, trackId);
  if (!track) return;
  const taken = new Set(track.modulation.patch.modules.map((m) => m.id));
  const unique = (base: string) => {
    let n = 1;
    while (taken.has(`${base}-${n}`)) n++;
    taken.add(`${base}-${n}`);
    return `${base}-${n}`;
  };
  const clockId = track.modulation.patch.modules.find((m) => m.type === "song-clock")?.id;
  const name = type === "lfo" ? "LFO" : type === "env" ? "ADSR" : type === "song-clock" ? "Clock" : type;
  edit(app, t("devices.mod.undoAdd", { name }), () => {
    const id = unique(name);
    let clock = clockId;
    const needsClock = type === "lfo" || type === "env";
    if (needsClock && !clock) {
      clock = unique("Clock");
      app.project.addTrackModulator(trackId, { type: "song-clock", id: clock, params: { division: "1 bar" } });
    }
    if (type === "lfo") app.project.addTrackModulator(trackId, { type, id, params: { sync: 1, rate: rateFor(app, 1), level: 0.8 } });
    else if (type === "song-clock") app.project.addTrackModulator(trackId, { type, id, params: { division: "1 bar" } });
    else app.project.addTrackModulator(trackId, { type, id });
    if (needsClock) {
      const patch = trackOf(app, trackId)!.modulation.patch;
      const cable = (
        type === "lfo" ? { from: `${clock}.x1`, to: `${id}.clock` } : { from: `${clock}.bar`, to: `${id}.gate` }
      ) as (typeof patch.cables)[number];
      app.project.editModulation(trackId, { ...patch, cables: [...patch.cables, cable] });
    }
  });
  toast(t("devices.mod.added", { name }), "ok");
}

function renameModulator(app: App, trackId: string, from: string, to: string): boolean {
  const track = trackOf(app, trackId);
  if (!track || from === to) return false;
  if (!/^[^.\s]+$/.test(to)) return (toast(t("devices.mod.badName"), "error", 4500), false);
  if (track.modulation.patch.modules.some((m) => m.id === to)) return (toast(t("devices.mod.nameTaken", { name: to }), "error", 4000), false);
  const swap = (ref: string) => (ref.startsWith(`${from}.`) ? `${to}${ref.slice(from.length)}` : ref);
  const { patch, routes } = track.modulation;
  const layout =
    patch.layout && from in patch.layout ? Object.fromEntries(Object.entries(patch.layout).map(([k, v]) => [k === from ? to : k, v])) : patch.layout;
  return edit(app, t("devices.mod.undoRename", { name: from }), () =>
    app.project.setTrackModulation(trackId, {
      patch: {
        ...patch,
        modules: patch.modules.map((m) => (m.id === from ? { ...m, id: to } : m)),
        cables: patch.cables.map((c) => ({ ...c, from: swap(c.from) as typeof c.from, to: swap(c.to) as typeof c.to })),
        ...(layout ? { layout } : {}),
      },
      routes: routes.map((r) => ({ ...r, from: swap(r.from) })),
    }),
  );
}

function modulatorCard(app: App, trackId: string, m: Mod, d: { add(fn: () => void): void }) {
  const title = app.ws.moduleCatalog.get(m.type)?.title ?? m.type;
  const card = h("article", { class: "mc wide", "data-mod": m.id });
  const name = h("input", {
    class: "nm",
    value: m.id,
    "aria-label": t("devices.mod.nameAria"),
    spellcheck: "false",
    "data-role": "mod-name",
  }) as HTMLInputElement;
  name.addEventListener("change", () => {
    if (!renameModulator(app, trackId, m.id, name.value.trim())) name.value = m.id;
  });
  name.addEventListener("keydown", (e) => {
    if (e.key === "Enter") name.blur();
    if (e.key === "Escape") {
      name.value = m.id;
      name.blur();
    }
  });
  const rm = h("button", {
    class: "x",
    type: "button",
    text: "×",
    "data-role": "mod-remove",
    title: t("devices.mod.removeTitle"),
    "aria-label": t("devices.mod.removeAria", { name: m.id }),
    onclick: () => {
      const n = (trackOf(app, trackId)?.modulation.routes ?? []).filter((r) => r.from.startsWith(`${m.id}.`)).length;
      if (edit(app, t("devices.mod.undoRemove", { name: m.id }), () => app.project.removeTrackModulator(trackId, m.id)))
        toast(t(n ? "devices.mod.removedRoutes" : "devices.mod.removed", { name: m.id, n }), "info");
    },
  });
  card.append(h("header", {}, name, h("span", { class: "mt", text: typeLabel(m.type, title) }), rm));

  // picture
  const W = 170;
  const H = 52;
  const zero = svg("line", { class: "zero", x1: 0, x2: W, y1: H / 2, y2: H / 2 });
  const wv = svg("path", { class: "wv" });
  const cur = svg("line", { class: "cur", y1: 0, y2: H, x1: 0, x2: 0 });
  const cd = svg("circle", { class: "cd", r: 3.4, cx: 0, cy: 0 });
  const pic = svg(
    "svg",
    {
      viewBox: `0 0 ${W} ${H}`,
      preserveAspectRatio: "none",
      role: "img",
      "aria-label": t("devices.mod.previewAria", { name: m.id }),
      "data-prev": m.id,
    },
    zero,
    wv,
    cur,
    cd,
  );
  const readout = h("span", { class: "mo" });
  card.append(h("div", { class: "mp" }, pic, readout));

  // params
  const params = h("div", { class: "mpar" });
  const description = app.ws.moduleCatalog.get(m.type)?.describe();
  const writeParam = (key: string, v: number) => {
    try {
      app.project.setTrackModulatorParam(trackId, m.id, key, v);
    } catch {
      /* the modulator went with an edit made meanwhile */
    }
  };
  const slider = (key: string, label: string, min: number, max: number, step: number, unit: string, scale?: "log") => {
    const out = h("output", { "data-po": `${m.id}.${key}` });
    const input = h("input", {
      type: "range",
      "aria-label": label,
      min: scale ? "0" : String(min),
      max: scale ? "1" : String(max),
      step: scale ? "any" : String(step),
      "data-p": key,
    }) as HTMLInputElement;
    const fromSlider = (x: number) => (scale ? min * Math.pow(max / min, x) : x);
    const toSlider = (v: number) => (scale ? Math.log(v / min) / Math.log(max / min) : v);
    let before: number | null = null;
    input.addEventListener("input", () => {
      const live = trackOf(app, trackId)?.modulation.patch.modules.find((x) => x.id === m.id);
      if (before === null) before = Number(live?.params?.[key] ?? description?.params[key]?.default ?? min);
      writeParam(key, Number(Math.max(min, Math.min(max, fromSlider(input.valueAsNumber))).toPrecision(5)));
    });
    input.addEventListener("change", () => {
      if (before === null) return;
      const from = before;
      before = null;
      const live = trackOf(app, trackId)?.modulation.patch.modules.find((x) => x.id === m.id);
      const to = Number(live?.params?.[key] ?? from);
      if (to === from) return;
      writeParam(key, from);
      edit(app, t("devices.mod.undoParam", { name: m.id, param: label }), () => writeParam(key, to));
    });
    const show = (v: number) => {
      if (document.activeElement !== input) input.value = String(toSlider(v));
      out.textContent = `${v >= 100 ? v.toFixed(0) : v.toFixed(2)}${unit}`;
    };
    return { el: h("label", {}, label, input, out), show, key, fallback: Number(description?.params[key]?.default ?? min) };
  };
  const sliders: Array<ReturnType<typeof slider>> = [];
  const select = (
    label: string,
    options: ReadonlyArray<readonly [string, string]>,
    value: () => string,
    change: (v: string) => void,
    role: string,
  ) => {
    const el = h("select", { "aria-label": label, "data-role": role }) as HTMLSelectElement;
    for (const [v, text] of options) el.add(new Option(text, v));
    el.addEventListener("change", () => change(el.value));
    return {
      el: h("label", {}, label, el),
      sync: () => {
        if (document.activeElement !== el) el.value = value();
      },
    };
  };
  const selects: Array<ReturnType<typeof select>> = [];
  let syncToggle: HTMLButtonElement | null = null;
  let divisionSel: ReturnType<typeof select> | null = null;
  let rateSlider: ReturnType<typeof slider> | null = null;
  const jackNow = () => currentJack(trackOf(app, trackId)!, m.id, m.type);
  const rewire = (jack: string) =>
    edit(app, t("devices.mod.undoOutput", { name: m.id }), () => {
      const track = trackOf(app, trackId)!;
      app.project.setTrackModulation(trackId, {
        patch: track.modulation.patch,
        routes: track.modulation.routes.map((r) => (r.from.startsWith(`${m.id}.`) ? { ...r, from: `${m.id}.${jack}` } : r)),
      });
    });
  if (m.type === "lfo") {
    const shape = select(
      t("devices.mod.shape"),
      SHAPES.map((s) => [s, t(`devices.mod.shape.${s}` as MsgId)] as const),
      jackNow,
      rewire,
      "mod-shape",
    );
    selects.push(shape);
    params.append(shape.el);
    syncToggle = h("button", {
      class: "tg",
      type: "button",
      role: "switch",
      "data-role": "mod-sync",
      text: t("devices.mod.sync"),
      title: t("devices.mod.syncTitle"),
      onclick: () => {
        const on = num(live(), "sync", 0) >= 0.5;
        edit(app, t("devices.mod.undoSync", { name: m.id }), () => {
          app.project.setTrackModulatorParam(trackId, m.id, "sync", on ? 0 : 1);
          app.project.setTrackModulatorParam(trackId, m.id, "rate", on ? 1 : rateFor(app, DIVISIONS["1/4"]!));
          const patch = trackOf(app, trackId)!.modulation.patch;
          if (!on && !patch.cables.some((c) => c.to === `${m.id}.clock`)) {
            const clock = patch.modules.find((x) => x.type === "song-clock");
            if (clock) app.project.editModulation(trackId, { ...patch, cables: [...patch.cables, { from: `${clock.id}.x1`, to: `${m.id}.clock` }] });
            else {
              app.project.addTrackModulator(trackId, { type: "song-clock", id: "Clock-1", params: { division: "1 bar" } });
              const next = trackOf(app, trackId)!.modulation.patch;
              app.project.editModulation(trackId, { ...next, cables: [...next.cables, { from: "Clock-1.x1", to: `${m.id}.clock` }] });
            }
          }
        });
      },
    });
    params.append(syncToggle);
    divisionSel = select(
      t("devices.mod.every"),
      Object.keys(DIVISIONS).map((k) => [k, k] as const),
      () => divisionOf(app, live()),
      (v) =>
        edit(app, t("devices.mod.undoDivision", { name: m.id }), () =>
          app.project.setTrackModulatorParam(trackId, m.id, "rate", rateFor(app, DIVISIONS[v]!)),
        ),
      "mod-division",
    );
    params.append(divisionSel.el);
    rateSlider = slider("rate", t("devices.mod.rate"), 0.05, 40, 0.01, " Hz", "log");
    sliders.push(rateSlider);
    params.append(rateSlider.el);
  } else if (m.type === "env") {
    for (const [key, label, min, max, unit] of [
      ["attack", "A", 0.002, 1, " s"],
      ["decay", "D", 0.02, 1.5, " s"],
      ["sustain", "S", 0, 1, ""],
      ["release", "R", 0.02, 2, " s"],
    ] as const) {
      const s = slider(key, label, min, max, 0.01, unit);
      sliders.push(s);
      params.append(s.el);
    }
    params.append(h("span", { class: "mnone", text: t("devices.mod.trigger") }));
  } else if (m.type === "song-clock") {
    const out = select(
      t("devices.mod.output"),
      CLOCK_OUTPUTS.map((s) => [s, t(`devices.mod.clock.${s}` as MsgId)] as const),
      () => ((CLOCK_OUTPUTS as readonly string[]).includes(jackNow()) ? jackNow() : "beat"),
      rewire,
      "mod-output",
    );
    selects.push(out);
    params.append(out.el);
  } else {
    for (const [key, spec] of Object.entries(description?.params ?? {})) {
      if (spec.kind !== "number" || spec.min === undefined || spec.max === undefined) continue;
      const s = slider(key, spec.label ?? key, spec.min, spec.max, spec.step ?? (spec.max - spec.min) / 100, spec.unit ? ` ${spec.unit}` : "");
      sliders.push(s);
      params.append(s.el);
    }
  }
  card.append(params);

  // routes
  const routes = h("div", { class: "mr" });
  card.append(routes);
  const chipOf = new Map<string, { chip: HTMLElement; pct: HTMLElement; row: HTMLElement; range: HTMLInputElement; out: HTMLElement }>();
  const track0 = trackOf(app, trackId)!;
  const mine = track0.modulation.routes.filter((r) => r.from.startsWith(`${m.id}.`));
  if (!mine.length) routes.append(h("span", { class: "mnone", text: t("devices.mod.noRoutes") }));
  for (const r of mine) {
    const key = routeKey(r);
    const pctEl = h("b", { "data-dv": key });
    const rx = h("button", {
      class: "rx",
      type: "button",
      text: "×",
      "data-role": "route-remove",
      "aria-label": t("devices.mod.removeRouteAria", { target: targetLabel(track0, r.to) }),
      onclick: (e: Event) => {
        e.stopPropagation();
        if (selectedRoute.value === key) selectedRoute.value = null;
        if (edit(app, t("devices.mod.undoRemoveRoute"), () => app.project.removeTrackModulationRoute(trackId, r.from, r.to)))
          toast(t("devices.mod.removedRoute", { mod: m.id, target: targetLabel(track0, r.to) }), "info");
      },
    });
    const chip = h(
      "span",
      { class: "rchip", "data-rsel": key, "data-role": "route-chip", title: t("devices.mod.chipTitle"), onclick: () => (selectedRoute.value = key) },
      h("span", { text: `→ ${targetLabel(track0, r.to)}` }),
      pctEl,
      rx,
    );
    const out = h("output", { "data-dv": key });
    const range = h("input", {
      type: "range",
      min: "-100",
      max: "100",
      step: "1",
      "aria-label": t("devices.mod.depthLabel"),
      "data-depth": key,
    }) as HTMLInputElement;
    let before: number | null = null;
    const write = (v: number) => {
      try {
        app.project.setTrackModulationDepth(trackId, r.from, r.to, v);
      } catch {
        /* the route went with an edit made meanwhile */
      }
    };
    range.addEventListener("input", () => {
      before ??= trackOf(app, trackId)?.modulation.routes.find((x) => routeKey(x) === key)?.depth ?? r.depth;
      write(range.valueAsNumber / 50);
    });
    range.addEventListener("change", () => {
      if (before === null) return;
      const from = before;
      before = null;
      const to = trackOf(app, trackId)?.modulation.routes.find((x) => routeKey(x) === key)?.depth ?? from;
      if (to === from) return;
      write(from);
      edit(app, t("devices.mod.undoDepth", { mod: m.id, target: targetLabel(track0, r.to) }), () => write(to));
    });
    const row = h("div", { class: "rsl", hidden: "" }, h("span", { text: t("devices.mod.depth") }), range, out);
    routes.append(h("div", { class: "ri" }, chip, row));
    chipOf.set(key, { chip, pct: pctEl, row, range, out });
  }
  d.add(
    effect(() => {
      const sel = selectedRoute.value;
      for (const [key, c] of chipOf) {
        c.chip.classList.toggle("sel", key === sel);
        c.row.hidden = key !== sel;
      }
    }),
  );

  // actions
  const port = h("button", {
    class: "port",
    type: "button",
    "data-role": "mod-port",
    text: t("devices.mod.port"),
    title: t("devices.mod.portTitle"),
    "aria-label": t("devices.mod.portAria", { name: m.id }),
  });
  port.addEventListener("pointerdown", (e) => startCableDrag(app, trackId, m.id, port, e));
  const arm = h("button", {
    class: "pill sm",
    type: "button",
    "data-role": "mod-arm",
    text: t("devices.mod.connect"),
    onclick: () => (armed.value = armed.value === m.id ? null : m.id),
  });
  d.add(effect(() => arm.classList.toggle("on", armed.value === m.id)));
  card.append(h("div", { class: "mact" }, port, arm));

  function live(): Mod {
    return (trackOf(app, trackId)?.modulation.patch.modules.find((x) => x.id === m.id) as Mod | undefined) ?? m;
  }
  const picture = () => {
    const mod = live();
    const jack = jackNow();
    const shape = shapeOf(app, mod, jack);
    const N = 72;
    let path = "";
    for (let i = 0; i <= N; i++) {
      const y = 2 + (1 - shape.at(i / N)) * (H - 4);
      path += `${i ? "L" : "M"}${((W * i) / N).toFixed(1)} ${y.toFixed(1)}`;
    }
    wv.setAttribute("d", path);
    zero.setAttribute("opacity", shape.bip ? "1" : "0");
    return shape;
  };
  const frame = () => {
    const mod = live();
    const shape = picture();
    const beat = app.ws.transport.state.value === "playing" ? app.ws.transport.beat : 0;
    const p = (((beat / shape.cycleBeats) % 1) + 1) % 1;
    const x = p * W;
    const v = shape.at(p);
    cur.setAttribute("x1", x.toFixed(1));
    cur.setAttribute("x2", x.toFixed(1));
    cd.setAttribute("cx", x.toFixed(1));
    cd.setAttribute("cy", (2 + (1 - v) * (H - 4)).toFixed(1));
    const out = shape.bip ? v * 2 - 1 : v;
    readout.textContent = `${shape.bip && out >= 0 ? "+" : ""}${out.toFixed(2)}`;
    for (const s of sliders) s.show(num(mod, s.key, s.fallback));
    for (const s of selects) s.sync();
    if (syncToggle) {
      const on = num(mod, "sync", 0) >= 0.5;
      syncToggle.setAttribute("aria-checked", String(on));
      if (divisionSel) {
        divisionSel.el.hidden = !on;
        divisionSel.sync();
      }
      if (rateSlider) rateSlider.el.hidden = on;
    }
    const track = trackOf(app, trackId);
    for (const [key, c] of chipOf) {
      const r = track?.modulation.routes.find((x) => routeKey(x) === key);
      if (!r) continue;
      const text = signed(r.depth);
      if (c.pct.textContent !== text) c.pct.textContent = text;
      c.out.textContent = text;
      if (document.activeElement !== c.range) c.range.value = String(percent(r.depth) * 2);
    }
  };
  return { el: card, frame };
}

/** Drag the card's handle onto a knob: a dashed cable follows the pointer, the knobs light up, and letting go on one makes the route. */
function startCableDrag(app: App, trackId: string, modulatorId: string, port: HTMLElement, e: PointerEvent): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const r = port.getBoundingClientRect();
  const x0 = r.left + 10;
  const y0 = r.top + r.height / 2;
  let moved = false;
  let over: Element | null = null;
  dragging.value = modulatorId;
  document.body.classList.add("dv-mod-dragging");
  const cable = svg("svg", { class: "dv-mod-cable" }, svg("path"), svg("circle", { r: 4 }));
  document.body.append(cable);
  const draw = (x: number, y: number) => {
    cable.querySelector("path")!.setAttribute("d", `M${x0} ${y0}C${x0 + 60} ${y0},${x - 60} ${y},${x} ${y}`);
    cable.querySelector("circle")!.setAttribute("cx", String(x));
    cable.querySelector("circle")!.setAttribute("cy", String(y));
  };
  draw(e.clientX, e.clientY);
  const knobAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>(".dv-pwrap") ?? null;
  const move = (ev: PointerEvent) => {
    moved = true;
    draw(ev.clientX, ev.clientY);
    const k = knobAt(ev.clientX, ev.clientY);
    if (over && over !== k) over.classList.remove("over");
    over = k;
    k?.classList.add("over");
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    cable.remove();
    over?.classList.remove("over");
    dragging.value = null;
    document.body.classList.remove("dv-mod-dragging");
    if (!moved || Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return toast(t("devices.mod.dragHint"), "info");
    const k = knobAt(ev.clientX, ev.clientY);
    if (k) landOn(app, trackId, modulatorId, k);
    else toast(t("devices.mod.dropMiss"), "info");
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** A route to the knob in `wrap`, or the reason the knob cannot take one. */
function landOn(app: App, trackId: string, modulatorId: string, wrap: HTMLElement): void {
  const knob = wrap.querySelector<HTMLElement>(".dv-knob[data-slot]");
  if (!knob) {
    toast(wrap.classList.contains("dv-owned") ? t("devices.mod.refuseMacro") : t("devices.mod.refuseChoice"), "error", 4500);
    return;
  }
  connectRoute(app, trackId, modulatorId, knob.dataset.slot!, knob.dataset.param!);
}

/** The connect mode: while a modulator is armed the knobs that can take a route are lit, a click on one makes the route, a click on a choice says why not, Escape leaves. */
function armMode(app: App, trackId: string, scope: HTMLElement, d: { add(fn: () => void): void }): void {
  d.add(
    effect(() => {
      const on = armed.value !== null || dragging.value !== null;
      scope.classList.toggle("dv-arming", on);
    }),
  );
  // the click that follows a pointerdown taken for the mode must not also move the knob or flip the switch under it
  let swallow = false;
  const click = (e: MouseEvent) => {
    if (!swallow) return;
    swallow = false;
    e.preventDefault();
    e.stopPropagation();
  };
  const down = (e: PointerEvent) => {
    const id = armed.value;
    if (!id || e.button !== 0) return;
    const wrap = (e.target as Element).closest<HTMLElement>(".dv-pwrap");
    if (!wrap) return;
    e.preventDefault();
    e.stopPropagation();
    swallow = true;
    // a choice or a macro-driven knob says why not and the mode stays on; a knob takes the route and leaves it
    if (wrap.querySelector(".dv-knob[data-slot]")) armed.value = null;
    landOn(app, trackId, id, wrap);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape" && armed.value) armed.value = null;
  };
  const over = (e: PointerEvent) => {
    if (!armed.value) return;
    for (const el of Array.from(scope.querySelectorAll(".dv-pwrap.over"))) el.classList.remove("over");
    (e.target as Element).closest(".dv-pwrap")?.classList.add("over");
  };
  scope.addEventListener("pointerdown", down, true);
  scope.addEventListener("click", click, true);
  scope.addEventListener("pointermove", over);
  document.addEventListener("keydown", key);
  d.add(() => {
    scope.removeEventListener("pointerdown", down, true);
    scope.removeEventListener("click", click, true);
    scope.removeEventListener("pointermove", over);
    document.removeEventListener("keydown", key);
    armed.value = null;
    scope.classList.remove("dv-arming");
  });
}
