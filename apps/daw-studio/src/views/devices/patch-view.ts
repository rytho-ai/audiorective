// The wiring view of a patch (a rack insert or a track's patch instrument): module panels placed left to right by signal flow, jacks, cables, knobs.
// It reads the song's patch (a tracked read, so undo and redo redraw it) and makes every edit through the live rack, which hands each one to the Project as one Undo step.
// Knobs follow the studio's gesture rule: direct writes while dragging, one Undo step on release.
import { effect, untracked } from "@audiorective/core";
import { effectDeviceId, patchDeviceId, type DeviceParameterRecord } from "@audiorective/daw/project";
import type { ModuleDescription } from "@audiorective/core";
import type { Cable, Patch, Rack } from "@audiorective/rack";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { mountControl } from "./controls";
import { openMenu } from "./menu";

/** What a patch is on: a rack insert (`slotId`) or the track's instrument (no slot). */
export type PatchTarget = Readonly<{ trackId: string; slotId?: string }>;

const NS = "http://www.w3.org/2000/svg";
type State = Readonly<{ patch: Patch; parameters: readonly DeviceParameterRecord[] }>;
type ParamDescription = ModuleDescription["params"][string];

export const patchStateOf = (app: App, target: PatchTarget): State | undefined => {
  const track = app.project.tracks.find((item) => item.id === target.trackId);
  if (!track) return undefined;
  if (target.slotId === undefined) return track.patch ?? undefined;
  const slot = track.effects.find((item) => item.id === target.slotId);
  return slot?.type === "rack" ? slot : undefined;
};

/** The device ID the exposed parameters of a patch are addressed by. */
export const patchDevice = (target: PatchTarget): string =>
  target.slotId === undefined ? patchDeviceId(target.trackId) : effectDeviceId(target.trackId, target.slotId);

/** The patch with one module param set. */
export function withModuleParam(patch: Patch, moduleId: string, name: string, value: number | string | boolean): Patch {
  return { ...patch, modules: patch.modules.map((m) => (m.id === moduleId ? { ...m, params: { ...m.params, [name]: value } } : m)) };
}

const valueOf = (patch: Patch, moduleId: string, name: string, description: ParamDescription) =>
  patch.modules.find((m) => m.id === moduleId)?.params?.[name] ?? description.default;

/** The depth of every module: 0 for one nothing is patched into, else one more than the deepest module patched into it (a loop is walked once). */
export function moduleColumns(patch: Patch): Map<string, number> {
  const column = new Map(patch.modules.map((m) => [m.id, 0]));
  const sources = patch.cables.flatMap((c) => {
    const from = c.from.slice(0, c.from.indexOf("."));
    const to = c.to.slice(0, c.to.indexOf("."));
    return column.has(from) && column.has(to) && from !== to ? [[from, to] as const] : [];
  });
  for (let pass = 0; pass < patch.modules.length; pass++) {
    let moved = false;
    for (const [from, to] of sources) {
      if (column.get(to)! < column.get(from)! + 1 && column.get(from)! < patch.modules.length) {
        column.set(to, column.get(from)! + 1);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return column;
}

/** A cable always droops, as a patch cable hangs: the sag grows with the distance and never falls under a minimum, so it leaves a jack downward and never runs along a label row. */
const sag = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const drop = 28 + Math.hypot(b.x - a.x, b.y - a.y) * 0.3;
  return `M${a.x.toFixed(1)},${a.y.toFixed(1)} C${a.x.toFixed(1)},${(a.y + drop).toFixed(1)} ${b.x.toFixed(1)},${(b.y + drop).toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
};

/** Mounts the wiring view of `target` into `host`; returns dispose. */
export function mountPatchView(host: HTMLElement, app: App, target: PatchTarget): () => void {
  const d = disposer();
  const project = app.project;
  const lanesEl = h("div", { class: "rv-lanes" });
  const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
  svg.classList.add("rv-cables");
  const stage = h("div", { class: "rv-stage" }, lanesEl, svg);
  const status = h("div", { class: "rv-status", role: "status", "aria-live": "polite" });
  const scroll = h("div", { class: "rv", "data-role": "patch-view", tabindex: "0" }, stage);
  host.append(scroll, status);

  const rack = (): Rack | undefined => app.ws.patchRack(target);
  const say = (text: string, bad = false) => {
    status.textContent = text;
    status.classList.toggle("bad", bad);
  };

  /** What a refused rack verb says, in the studio's words. */
  const verdict = (result: { ok: boolean; message?: string }) => {
    if (!result.ok) {
      say(result.message ?? "", true);
      toast(result.message ?? "", "error");
    }
    return result.ok;
  };
  const withRack = (run: (live: Rack) => { ok: boolean; message?: string }) => {
    const live = rack();
    if (!live) return void say(t("devices.patch.notReady"), true);
    verdict(run(live));
  };

  // ---- cable gestures: press an output and release on an input, or click an output and then an input
  let armed: string | null = null;
  let drag: { from: string; el: HTMLElement; pointer: number; x: number; y: number } | null = null;
  const jackEl = (ref: string) => stage.querySelector<HTMLElement>(`[data-jack="${CSS.escape(ref)}"]`);
  /** The plug of a jack: cables start and end at its centre, not at the label's row. */
  const plugOf = (ref: string) => jackEl(ref)?.querySelector<HTMLElement>(".rv-plug") ?? null;
  const arm = (ref: string | null) => {
    armed = ref;
    for (const el of Array.from(stage.querySelectorAll<HTMLElement>(".rv-jack"))) el.classList.toggle("armed", el.dataset.jack === ref);
    if (ref) say(t("devices.patch.armed", { jack: ref }));
    else if (!status.classList.contains("bad")) say("");
  };
  const tryConnect = (from: string, to: string) => {
    withRack((live) => live.connect({ from: from as Cable["from"], to: to as Cable["to"] }));
    arm(null);
  };
  const dirOf = (el: HTMLElement) => el.dataset.dir as "in" | "out";
  stage.addEventListener("click", (e) => {
    const jack = (e.target as HTMLElement).closest<HTMLElement>(".rv-jack");
    if (!jack || drag) return;
    const ref = jack.dataset.jack!;
    if (!armed) return dirOf(jack) === "out" ? arm(ref) : undefined;
    if (armed === ref) return arm(null);
    if (dirOf(jack) === "in") return tryConnect(armed, ref);
    arm(ref);
  });
  stage.addEventListener("pointerdown", (e) => {
    const jack = (e.target as HTMLElement).closest<HTMLElement>(".rv-jack");
    if (!jack || dirOf(jack) !== "out" || e.button !== 0) return;
    drag = { from: jack.dataset.jack!, el: jack, pointer: e.pointerId, x: e.clientX, y: e.clientY };
    jack.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  stage.addEventListener("pointermove", (e) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".rv-jack");
    for (const el of Array.from(stage.querySelectorAll<HTMLElement>(".rv-jack"))) el.classList.remove("ok", "no");
    if (over && dirOf(over) === "in") {
      const live = rack();
      const result = live?.check({ from: drag.from as Cable["from"], to: over.dataset.jack as Cable["to"] });
      over.classList.add(result?.ok ? "ok" : "no");
      say(
        result?.ok ? t("devices.patch.connectTo", { from: drag.from, to: over.dataset.jack! }) : (result?.message ?? ""),
        result ? !result.ok : false,
      );
    }
    drawCables();
  });
  const release = (e: PointerEvent) => {
    if (!drag || drag.pointer !== e.pointerId) return;
    const { from, el } = drag;
    drag = null;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    for (const j of Array.from(stage.querySelectorAll<HTMLElement>(".rv-jack"))) j.classList.remove("ok", "no");
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".rv-jack");
    if (over && over !== el && dirOf(over) === "in") tryConnect(from, over.dataset.jack!);
    drawCables();
  };
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);

  // ---- cables
  let selected: string | null = null;
  const key = (c: Cable) => `${c.from}>${c.to}`;
  const drawCables = () => {
    const state = untracked(() => patchStateOf(app, target));
    svg.replaceChildren();
    if (!state) return;
    const box = stage.getBoundingClientRect();
    svg.setAttribute("width", String(Math.ceil(lanesEl.scrollWidth)));
    svg.setAttribute("height", String(Math.ceil(lanesEl.scrollHeight)));
    const at = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
    };
    const problems = new Set(untracked(() => rack()?.problems.value ?? []).flatMap((p) => (p.cable ? [key(p.cable)] : [])));
    for (const cable of state.patch.cables) {
      const from = plugOf(cable.from);
      const to = plugOf(cable.to);
      if (!from || !to) continue;
      const a = at(from);
      const b = at(to);
      const control = jackEl(cable.from)?.dataset.signal === "control";
      const id = key(cable);
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", `rv-cable${control ? " control" : ""}${selected === id ? " sel" : ""}${problems.has(id) ? " bad" : ""}`);
      g.dataset.cable = id;
      const d1 = sag(a, b);
      for (const [cls, w] of [["hit", 14] as const, ["wire", 3] as const]) {
        const p = document.createElementNS(NS, "path");
        p.setAttribute("d", d1);
        p.setAttribute("class", cls);
        p.setAttribute("stroke-width", String(w));
        g.append(p);
      }
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        selected = selected === id ? null : id;
        say(selected ? t("devices.patch.cableSelected", { from: cable.from, to: cable.to }) : "");
        drawCables();
      });
      g.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        withRack((live) => live.disconnect(cable));
      });
      svg.append(g);
      if (selected === id) {
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const btn = document.createElementNS(NS, "g");
        btn.setAttribute("class", "rv-cut");
        btn.setAttribute("role", "button");
        btn.setAttribute("aria-label", t("devices.patch.removeCable"));
        btn.dataset.role = "cable-remove";
        btn.setAttribute("transform", `translate(${mid.x.toFixed(1)},${mid.y.toFixed(1)})`);
        const dot = document.createElementNS(NS, "circle");
        dot.setAttribute("r", "9");
        const x = document.createElementNS(NS, "text");
        x.setAttribute("text-anchor", "middle");
        x.setAttribute("dy", "4");
        x.textContent = "×";
        btn.append(dot, x);
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          selected = null;
          withRack((live) => live.disconnect(cable));
        });
        svg.append(btn);
      }
    }
    if (drag) {
      const from = plugOf(drag.from);
      if (from) {
        const a = at(from);
        const p = document.createElementNS(NS, "path");
        p.setAttribute("d", sag(a, { x: drag.x - box.left, y: drag.y - box.top }));
        p.setAttribute("class", "rv-pending");
        svg.append(p);
      }
    }
  };
  scroll.addEventListener("keydown", (e) => {
    if ((e.key === "Delete" || e.key === "Backspace") && selected) {
      const cable = untracked(() => patchStateOf(app, target))?.patch.cables.find((c) => key(c) === selected);
      selected = null;
      if (cable) withRack((live) => live.disconnect(cable));
      e.preventDefault();
    } else if (e.key === "Escape") {
      selected = null;
      arm(null);
      drawCables();
    }
  });
  stage.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest(".rv-jack, .rv-panel")) {
      selected = null;
      arm(null);
      drawCables();
    }
  });

  // ---- modules
  let panels: Array<() => void> = [];
  const build = (state: State) => {
    for (const stop of panels.splice(0)) stop();
    lanesEl.replaceChildren();
    const catalog = app.ws.moduleCatalog;
    const described = new Map(catalog.describe().map((m) => [m.type, m]));
    const columns = moduleColumns(state.patch);
    const lanes = new Map<number, HTMLElement>();
    for (const module of state.patch.modules) {
      const column = columns.get(module.id) ?? 0;
      let lane = lanes.get(column);
      if (!lane) {
        lane = h("div", { class: "rv-col" });
        lanes.set(column, lane);
      }
      const info = described.get(module.type);
      const panel = h("section", { class: `rv-panel${info ? "" : " missing"}`, "data-module": module.id, "data-type": module.type });
      const remove = h("button", {
        class: "mx-mini del",
        text: "×",
        title: t("devices.patch.removeModule", { id: module.id }),
        "aria-label": t("devices.patch.removeModule", { id: module.id }),
        "data-role": "module-remove",
        onclick: () => withRack((live) => live.remove(module.id)),
      });
      panel.append(
        h(
          "header",
          {},
          h("strong", { text: info?.title ?? module.type }),
          h("span", { class: "dv-sub", text: module.id }),
          h("span", { class: "spacer" }),
          remove,
        ),
      );
      if (!info) {
        panel.append(h("div", { class: "dv-empty", text: t("devices.patch.unknownType", { type: module.type }) }));
        lane.append(panel);
        continue;
      }
      const inputs = Object.entries(info.jacks).filter(([, j]) => j.direction === "in");
      const outputs = Object.entries(info.jacks).filter(([, j]) => j.direction === "out");
      const jack = ([name, j]: [string, ModuleDescription["jacks"][string]]) =>
        h(
          "button",
          {
            class: "rv-jack",
            type: "button",
            "data-jack": `${module.id}.${name}`,
            "data-dir": j.direction,
            "data-signal": j.signal,
            title: j.description ?? j.label,
            "aria-label": `${module.id} ${j.label} ${j.direction === "in" ? t("devices.patch.input") : t("devices.patch.output")}`,
          },
          h("span", { class: "rv-plug" }),
          h("span", { class: "rv-jl", text: j.label }),
        );
      const params = Object.entries(info.params);
      const knobs = h("div", { class: "rv-params" });
      for (const [name, p] of params) {
        const ref = `${module.id}.${name}`;
        const exposed = state.parameters.some((row) => row.id === ref);
        const wrap = h("div", { class: "rv-param", "data-param": ref });
        const label = h("span", { class: "dv-plabel", text: p.label });
        const toggle =
          p.kind === "number"
            ? h("button", {
                class: `rv-exp${exposed ? " on" : ""}`,
                type: "button",
                "aria-pressed": String(exposed),
                title: exposed ? t("devices.patch.hide", { param: p.label }) : t("devices.patch.expose", { param: p.label }),
                "aria-label": exposed ? t("devices.patch.hide", { param: p.label }) : t("devices.patch.expose", { param: p.label }),
                "data-role": "param-expose",
                onclick: () => {
                  try {
                    app.ws.exposePatchParameter(target, ref, !exposed);
                  } catch (error) {
                    toast(error instanceof Error ? error.message : String(error), "error");
                  }
                },
              })
            : null;
        const read = () => valueOf(patchStateOf(app, target)?.patch ?? state.patch, module.id, name, p);
        if (p.kind === "number") {
          const knob = h("div", { class: "dv-knob" });
          wrap.append(knob, h("div", { class: "rv-pl" }, label, toggle));
          const log = p.scale === "log" && (p.min ?? 0) > 0;
          const write = (v: number) => {
            const state = patchStateOf(app, target);
            if (state) project.editPatch(target, withModuleParam(state.patch, module.id, name, v));
          };
          panels.push(
            mountControl(knob, app, {
              label: p.label,
              orientation: "rotary",
              min: p.min!,
              max: p.max!,
              step: p.step ?? (p.max! - p.min!) / 200,
              scale: log ? "log" : "linear",
              get: () => read() as number,
              set: write,
              format: (v) => formatParam(p, v),
              undoLabel: t("devices.patch.paramUndo", { module: module.id, param: p.label }),
              reset: p.default as number,
            }),
          );
        } else if (p.kind === "choice") {
          const select = h("select", { class: "dv-select rv-choice", "aria-label": p.label }) as HTMLSelectElement;
          for (const choice of p.choices ?? []) select.append(h("option", { value: choice, text: choice }));
          select.value = String(read());
          select.addEventListener("change", () => withRack((live) => live.setParam(ref as Cable["from"], select.value)));
          wrap.append(select, h("div", { class: "rv-pl" }, label));
        } else {
          const box = h("input", { type: "checkbox", "aria-label": p.label }) as HTMLInputElement;
          box.checked = read() === true;
          box.addEventListener("change", () => withRack((live) => live.setParam(ref as Cable["from"], box.checked)));
          wrap.append(box, h("div", { class: "rv-pl" }, label));
        }
        knobs.append(wrap);
      }
      panel.append(
        h("div", { class: "rv-io" }, h("div", { class: "rv-ins" }, ...inputs.map(jack)), h("div", { class: "rv-outs" }, ...outputs.map(jack))),
      );
      if (params.length) panel.append(knobs);
      lane.append(panel);
    }
    const ordered = [...lanes.entries()].sort((a, b) => a[0] - b[0]);
    for (const [, lane] of ordered) lanesEl.append(lane);
    if (!state.patch.modules.length) lanesEl.append(h("div", { class: "dv-empty", text: t("devices.patch.empty") }));
  };

  // The structure (modules, their types, cables, which params are exposed) rebuilds the panels; a value does not (the knobs follow it).
  let lastKey = "";
  d.add(
    effect(() => {
      void project.cells.revision.value;
      const state = patchStateOf(app, target);
      const structure = state
        ? JSON.stringify([
            state.patch.modules.map((m) => `${m.id}:${m.type}`),
            state.patch.cables,
            state.parameters.map((row) => row.id),
            state.patch.modules.map((m) => Object.entries(m.params ?? {}).filter(([, v]) => typeof v !== "number")),
          ])
        : "";
      if (structure === lastKey) return;
      lastKey = structure;
      untracked(() => {
        if (!state) return lanesEl.replaceChildren(h("div", { class: "dv-empty", text: t("devices.patch.gone") }));
        build(state);
        requestAnimationFrame(drawCables);
      });
    }),
  );
  d.add(
    effect(() => {
      // the knobs move panels' heights never, but a window resize or the rack finishing its build moves the jacks
      void project.cells.revision.value;
      untracked(() => requestAnimationFrame(drawCables));
    }),
  );
  const resize = new ResizeObserver(() => drawCables());
  resize.observe(lanesEl);
  d.add(() => resize.disconnect());
  d.add(() => {
    for (const stop of panels.splice(0)) stop();
    scroll.remove();
    status.remove();
  });
  return d.run;
}

function formatParam(p: ParamDescription, v: number): string {
  const unit = p.unit;
  if (unit === "Hz") return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${v < 10 ? v.toFixed(2) : Math.round(v)} Hz`;
  if (unit === "s") return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (unit === "dB") return `${v.toFixed(1)} dB`;
  if (unit === "cent") return `${Math.round(v)} ct`;
  if (unit === "st") return `${Math.round(v)} st`;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** The "+ Module" menu of an open patch: every module type of the Workspace's catalog. */
export function openModuleMenu(button: HTMLElement, app: App, target: PatchTarget): void {
  const live = app.ws.patchRack(target);
  if (!live) return void toast(t("devices.patch.notReady"), "error");
  openMenu(
    button,
    app.ws.moduleCatalog.describe().map((m) => ({
      label: m.title,
      hint: m.type,
      run: () => {
        const result = live.add(m.type);
        if (!result.ok) toast(result.message, "error");
      },
    })),
  );
}
