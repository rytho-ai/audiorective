// The patch editor: it replaces the arrangement while a patch is open (the dock stays). A header with the breadcrumb and the signal colours, a module palette, an inspector on the
// left and a canvas of freely placed modules joined by cables. Every edit is made through the live rack (one Undo step each) or, for a knob, with the studio's gesture rule.
import { effect, untracked } from "@audiorective/core";
import type { Cable, Rack } from "@audiorective/rack";
import { PANEL_WIDTH, layoutPatch, panelHeight } from "@audiorective/rack";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { hasMessage, t, type MsgId } from "../../i18n";
import { mountDial, gesture } from "./patch-dial";
import {
  CATEGORIES,
  SIGNALS,
  categoryOf,
  describeTypes,
  formatValue,
  fromNorm,
  paramValue,
  patchDataOf,
  signalName,
  signalOf,
  tileReason,
  toNorm,
  withModuleParam,
  type JackDescription,
  type ParamDescription,
  type PatchData,
  type PatchTarget,
} from "./patch-state";

/** The short description of a module type in the studio's language; the library's own text only for a type the studio has no words for. */
const moduleText = (m: { type: string; title: string; description?: string }): string => {
  const id = `devices.patch.mod.${m.type}` as MsgId;
  return hasMessage(id) ? t(id) : (m.description ?? m.title);
};

const SVGNS = "http://www.w3.org/2000/svg";
const KNOBS_MAX = 4;
const panByTarget = new Map<string, { x: number; y: number }>();
const catByTarget = new Map<string, string>();

type Sel = { k: "node"; id: string } | { k: "cable"; id: string } | null;
const cableId = (c: Cable) => `${c.from}>${c.to}`;
const bez = (a: [number, number], b: [number, number]) => {
  const dx = Math.max(48, Math.abs(b[0] - a[0]) / 2);
  return `M${a[0]},${a[1]} C${a[0] + dx},${a[1]} ${b[0] - dx},${b[1]} ${b[0]},${b[1]}`;
};

/** Mounts the editor of `target` into `host`; `close` is called by the × button and Esc. Returns dispose. */
export function mountPatchEditor(host: HTMLElement, app: App, target: PatchTarget, close: () => void): () => void {
  const d = disposer();
  const project = app.project;
  const instrument = target.slotId === undefined;
  const key = `${target.trackId}/${target.slotId ?? ""}`;
  const track = () => project.tracks.find((x) => x.id === target.trackId);
  const descriptions = describeTypes(app);
  let sel: Sel = null;
  let cat = catByTarget.get(key) ?? "";
  const pan = panByTarget.get(key) ?? { x: 0, y: 0 };
  panByTarget.set(key, pan);
  const live = new Map<string, { x: number; y: number }>(); // positions while a node is being dragged
  let drag: { move?: (e: PointerEvent) => void; up?: (e: PointerEvent) => void } | null = null;

  // ---- skeleton
  const crumb = h("span", { class: "crumb" });
  const toast = h("div", { class: "toast", role: "status", "aria-live": "polite" });
  let toastTimer = 0;
  const say = (text: string, bad = false) => {
    toast.textContent = text;
    toast.className = `toast show${bad ? " bad" : ""}`;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.className = "toast"), bad ? 3200 : 1800);
  };
  d.add(() => clearTimeout(toastTimer));
  const closeBtn = h("button", {
    class: "xbtn",
    type: "button",
    "aria-label": t("devices.patch.editor.close"),
    "data-role": "patch-close",
    text: "×",
    onclick: () => close(),
  });
  const legend = h(
    "div",
    { class: "legend", "aria-label": t("devices.patch.legend.aria") },
    ...SIGNALS.map((s) => h("span", {}, h("i", { style: `background:var(--sig-${s})` }), signalName(s))),
    h("span", { title: t("devices.patch.legend.shapesTitle"), text: t("devices.patch.legend.shapes") }),
  );
  const head = h(
    "div",
    { class: "eh" },
    crumb,
    h("span", { class: "sp" }),
    legend,
    h("span", { class: "sim", text: t("devices.patch.editor.closeKey") }),
    closeBtn,
  );
  const cats = h("div", { class: "cats", role: "tablist" });
  const tiles = h("div", { class: "tiles" });
  const palette = h(
    "div",
    { class: "pal" },
    h("div", { class: "catrow" }, cats, h("span", { class: "sim hintline", text: t("devices.patch.hint") })),
    tiles,
  );
  const insp = h("aside", { class: "insp", "aria-label": t("devices.patch.insp.aria") });
  const nodesEl = h("div", {});
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("class", "cables");
  const world = h("div", { class: "world" }, svg, nodesEl);
  const recenter = h("button", {
    class: "btn sm recenter",
    type: "button",
    text: t("devices.patch.canvas.recenter"),
    onclick: () => fit(),
  });
  const canvas = h("div", { class: "canvas", "data-role": "patch-canvas" }, world, recenter);
  const root = h(
    "section",
    { class: "editor", id: "dv-patch-editor", tabindex: "-1", "aria-label": t("devices.patch.editor.aria"), "data-role": "patch-editor" },
    head,
    palette,
    h("div", { class: "ebody" }, insp, canvas),
    toast,
  );
  host.append(root);
  d.add(() => root.remove());
  const applyPan = () => {
    world.style.transform = `translate(${pan.x}px,${pan.y}px)`;
    canvas.style.backgroundPosition = `${pan.x}px ${pan.y}px`;
  };
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      pan.x -= e.deltaX;
      pan.y -= e.deltaY;
      applyPan();
    },
    { passive: false },
  );

  // ---- helpers
  const data = (): PatchData | undefined => patchDataOf(app, target);
  const rack = (): Rack | undefined => app.ws.patchRack(target);
  const withRack = (run: (r: Rack) => { ok: boolean; message?: string }): boolean => {
    const r = rack();
    if (!r) return (say(t("devices.patch.notReady"), true), false);
    const verdict = run(r);
    if (!verdict.ok) say(verdict.message ?? "", true);
    return verdict.ok;
  };
  /** Where auto-placed panels really sit once their heights are measured (the saved layout is untouched). */
  const settled = new Map<string, { x: number; y: number }>();
  const positions = () => ({ ...layoutPatch(data()!.patch, app.ws.moduleCatalog), ...Object.fromEntries(settled), ...Object.fromEntries(live) });
  const jackOf = (ref: string): { m: PatchData["patch"]["modules"][number]; name: string; j: JackDescription } | undefined => {
    const id = ref.slice(0, ref.indexOf("."));
    const name = ref.slice(ref.indexOf(".") + 1);
    const m = data()?.patch.modules.find((x) => x.id === id);
    const j = m && descriptions.get(m.type)?.jacks[name];
    return m && j ? { m, name, j } : undefined;
  };
  const jackEl = (ref: string) => nodesEl.querySelector<HTMLElement>(`.jack[data-ref="${CSS.escape(ref)}"]`);
  const centre = (el: Element, wr: DOMRect): [number, number] => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2 - wr.left, r.top + r.height / 2 - wr.top];
  };
  const toggleExpose = (ref: string, force?: boolean) => {
    const on = !!data()?.parameters.some((r) => r.id === ref);
    try {
      app.ws.exposePatchParameter(target, ref, force ?? !on);
    } catch (error) {
      say(error instanceof Error ? error.message : String(error), true);
    }
  };

  // ---- cables
  const drawCables = () => {
    const state = data();
    svg.replaceChildren();
    if (!state) return;
    const wr = world.getBoundingClientRect();
    const problems = new Set((untracked(() => rack()?.problems.value) ?? []).flatMap((p) => (p.cable ? [cableId(p.cable as Cable)] : [])));
    for (const c of state.patch.cables) {
      const a = jackEl(c.from);
      const b = jackEl(c.to);
      const info = jackOf(c.from);
      if (!a || !b || !info) continue;
      const s = signalOf(info.j);
      const id = cableId(c);
      const path = bez(centre(a, wr), centre(b, wr));
      const isSel = sel?.k === "cable" && sel.id === id;
      if (isSel) svg.append(svgPath("halo", path));
      const wire = svgPath(`cab${isSel ? " sel" : ""}${problems.has(id) ? " bad" : ""}`, path);
      wire.style.stroke = `var(--sig-${s})`;
      const hit = svgPath("hit", path);
      hit.dataset.c = id;
      const title = document.createElementNS(SVGNS, "title");
      title.textContent = t("devices.patch.canvas.cableTitle", { from: c.from, to: c.to, signal: signalName(s) });
      hit.append(title);
      svg.append(wire, hit);
    }
  };
  const svgPath = (cls: string, dAttr: string) => {
    const p = document.createElementNS(SVGNS, "path");
    p.setAttribute("class", cls);
    p.setAttribute("d", dAttr);
    return p;
  };

  // ---- nodes
  let nodeKnobs: Array<() => void> = [];
  d.add(() => nodeKnobs.forEach((stop) => stop()));
  const knobParams = (type: string) =>
    Object.entries(descriptions.get(type)?.params ?? {})
      .filter(([, p]) => p.kind === "number")
      .slice(0, KNOBS_MAX);
  const buildNodes = (state: PatchData) => {
    nodeKnobs.forEach((stop) => stop());
    nodeKnobs = [];
    nodesEl.replaceChildren();
    const at = positions();
    const connected = new Set(state.patch.cables.flatMap((c) => [c.from, c.to]));
    for (const m of state.patch.modules) {
      const desc = descriptions.get(m.type);
      const pos = at[m.id]!;
      const node = h("div", {
        class: `node${sel?.k === "node" && sel.id === m.id ? " sel" : ""}`,
        "data-id": m.id,
        style: `left:${pos.x}px;top:${pos.y}px;width:${PANEL_WIDTH}px`,
      });
      node.append(h("div", { class: "nt", "data-drag": m.id }, h("b", { text: desc?.title ?? m.type }), h("span", { text: m.id })));
      if (!desc) {
        node.append(h("div", { class: "empty", text: t("devices.patch.unknownType", { type: m.type }) }));
        nodesEl.append(node);
        continue;
      }
      const ins = Object.entries(desc.jacks).filter(([, j]) => j.direction === "in");
      const outs = Object.entries(desc.jacks).filter(([, j]) => j.direction === "out");
      const ports = h("div", { class: "ports" });
      const jackBtn = ([name, j]: [string, JackDescription]) => {
        const s = signalOf(j);
        return h("i", {
          class: `jack ${j.signal === "audio" ? "ci" : "sq"}${connected.has(`${m.id}.${name}`) ? " cnx" : ""}`,
          style: `--j:var(--sig-${s})`,
          "data-ref": `${m.id}.${name}`,
          "data-dir": j.direction,
          "data-m": m.id,
          role: "button",
          "aria-label": t("devices.patch.canvas.jackLabel", {
            dir: j.direction === "in" ? t("devices.patch.canvas.input") : t("devices.patch.canvas.output"),
            label: j.label,
            signal: signalName(s),
          }),
          title: `${j.label} · ${signalName(s)}${j.voices ? ` · ${t("devices.patch.canvas.perVoice")}` : ""}`,
        });
      };
      const hostIn = m.type === "audio-in";
      for (let i = 0; i < Math.max(ins.length, outs.length, 1); i++) {
        const a = ins[i];
        const b = outs[i];
        ports.append(
          h(
            "div",
            { class: "pr" },
            h(
              "div",
              { class: `p i${!a && i === 0 && hostIn ? " host" : ""}` },
              ...(a
                ? [jackBtn(a), h("span", { text: a[1].label })]
                : !a && i === 0 && hostIn
                  ? [h("span", { text: t("devices.patch.canvas.hostIn") })]
                  : []),
            ),
            h("div", { class: "p o" }, ...(b ? [h("span", { text: b[1].label }), jackBtn(b)] : [])),
          ),
        );
      }
      node.append(ports);
      const ks = knobParams(m.type);
      if (ks.length) {
        const row = h("div", { class: "nk" });
        for (const [name, p] of ks) {
          const ref = `${m.id}.${name}`;
          const exposed = state.parameters.some((r) => r.id === ref);
          const dot = h("button", {
            class: `xdot${exposed ? " on" : ""}`,
            type: "button",
            "aria-label": t(exposed ? "devices.patch.canvas.hideDot" : "devices.patch.canvas.exposeDot", { param: p.label }),
            title: t(exposed ? "devices.patch.canvas.hideTitle" : "devices.patch.canvas.exposeTitle"),
            "data-expose": ref,
          });
          const cellEl = h("div", { "data-k": ref });
          row.append(cellEl);
          nodeKnobs.push(knob(cellEl, m.id, name, p, dot));
        }
        node.append(row);
      }
      const choice = Object.entries(desc.params).find(([, p]) => p.kind === "choice");
      if (choice) node.append(choiceSelect(m.id, choice[0], choice[1], "sel-box nsel"));
      nodesEl.append(node);
    }
  };
  const knob = (cellEl: HTMLElement, moduleId: string, name: string, p: ParamDescription, corner?: HTMLElement) =>
    mountDial(cellEl, app, {
      label: p.label,
      description: p,
      corner,
      get: () => paramValue(data()?.patch ?? { version: 1, modules: [], cables: [] }, moduleId, name, p) as number,
      set: (v) => {
        const state = untracked(data);
        if (state) project.editPatch(target, withModuleParam(state.patch, moduleId, name, v));
      },
      undoLabel: t("devices.patch.paramUndo", { module: moduleId, param: p.label }),
    });
  const choiceSelect = (moduleId: string, name: string, p: ParamDescription, cls: string) => {
    const select = h("select", { class: cls, "aria-label": p.label, "data-choice": `${moduleId}.${name}` }) as HTMLSelectElement;
    for (const c of p.choices ?? []) select.append(h("option", { value: c, text: c }));
    select.value = String(paramValue(data()!.patch, moduleId, name, p));
    select.addEventListener("change", () => withRack((r) => r.setParam(`${moduleId}.${name}` as Cable["from"], select.value)));
    return select;
  };

  /** Stacks the panels that have no saved place by their measured heights, so none overlaps another whatever its real size. */
  const settleAuto = (state: PatchData) => {
    settled.clear();
    const stated = state.patch.layout ?? {};
    const base = layoutPatch(state.patch, app.ws.moduleCatalog);
    const columns = new Map<number, string[]>();
    for (const m of state.patch.modules) if (!stated[m.id]) columns.set(base[m.id]!.x, [...(columns.get(base[m.id]!.x) ?? []), m.id]);
    for (const ids of columns.values()) {
      let bottom = 8;
      for (const id of ids) {
        const el = nodesEl.querySelector<HTMLElement>(`.node[data-id="${CSS.escape(id)}"]`);
        if (!el) continue;
        const y = bottom;
        settled.set(id, { x: base[id]!.x, y });
        el.style.top = `${y}px`;
        bottom = y + el.offsetHeight + 24;
      }
    }
  };
  /** Pans so the whole patch starts at the canvas corner (the patch fits when it is no wider or taller than the canvas). */
  const fit = () => {
    const state = data();
    if (!state?.patch.modules.length) return;
    const at = positions();
    pan.x = 12 - Math.min(...state.patch.modules.map((m) => at[m.id]!.x));
    pan.y = 12 - Math.min(...state.patch.modules.map((m) => at[m.id]!.y));
    applyPan();
  };

  // ---- palette
  const buildPalette = (state: PatchData) => {
    const all = [...descriptions.values()];
    const present = CATEGORIES.filter((c) => all.some((m) => categoryOf(m.type) === c));
    const addable = (c: string) => all.some((m) => categoryOf(m.type) === c && !tileReason(m.type, state.patch, instrument));
    if (!cat || !present.includes(cat as (typeof CATEGORIES)[number])) cat = present.find(addable) ?? present[0] ?? "";
    cats.replaceChildren(
      ...present.map((c) =>
        h("button", {
          class: `cat${c === cat ? " on" : ""}`,
          type: "button",
          role: "tab",
          "aria-selected": String(c === cat),
          "data-cat": c,
          text: t(`devices.patch.cat.${c}` as MsgId),
          onclick: () => {
            cat = c;
            catByTarget.set(key, c);
            buildPalette(state);
          },
        }),
      ),
    );
    tiles.replaceChildren(
      ...all
        .filter((m) => categoryOf(m.type) === cat)
        .map((m) => {
          const why = tileReason(m.type, state.patch, instrument);
          return h(
            "button",
            {
              class: "tile",
              type: "button",
              "data-tile": m.type,
              disabled: why ? "" : null,
              title: why || t("devices.patch.tile.title", { desc: moduleText(m) }),
            },
            h("b", { text: m.title }),
            h("small", { text: why || moduleText(m) }),
          );
        }),
    );
  };
  const addModule = (type: string, x: number, y: number) => {
    const state = data()!;
    const before = new Set(state.patch.modules.map((m) => m.id));
    if (!withRack((r) => r.add(type, { x: Math.round(x), y: Math.round(y) }))) return;
    const added = untracked(() => data()?.patch.modules.find((m) => !before.has(m.id)));
    if (added) {
      sel = { k: "node", id: added.id };
      say(t("devices.patch.toast.added", { title: descriptions.get(type)?.title ?? type, id: added.id }));
      render();
    }
  };
  /** The nearest free spot in the visible part of the canvas, so a new module never lands on another. */
  const freeSpot = (type: string): { x: number; y: number } => {
    const at = positions();
    const state = data()!;
    const h0 = panelHeight(descriptions.get(type));
    const taken = (x: number, y: number) =>
      state.patch.modules.some((m) => {
        const p = at[m.id]!;
        const hh = panelHeight(descriptions.get(m.type));
        return x < p.x + PANEL_WIDTH + 14 && x + PANEL_WIDTH + 14 > p.x && y < p.y + hh + 14 && y + h0 + 14 > p.y;
      });
    for (let y = 12; y < canvas.clientHeight - h0 + 400; y += 24)
      for (let x = 12; x < canvas.clientWidth - PANEL_WIDTH; x += 20) if (!taken(x - pan.x, y - pan.y)) return { x: x - pan.x, y: y - pan.y };
    return { x: 12 - pan.x, y: 12 - pan.y };
  };

  // ---- inspector
  const buildInspector = (state: PatchData) => {
    const sections: HTMLElement[] = [];
    if (instrument) {
      const voices = track()?.patch?.voices ?? 0;
      const setVoices = (n: number) => {
        const tp = track()?.patch;
        if (!tp) return;
        project.edit(
          t("devices.patch.undo.voices"),
          () => project.setTrackPatch(target.trackId, { patch: tp.patch, parameters: tp.parameters, voices: n }),
          { author: app.author },
        );
      };
      sections.push(
        h(
          "div",
          {},
          h("h5", { text: t("devices.patch.insp.voices") }),
          h(
            "div",
            { class: "field" },
            h("label", { text: t("devices.patch.insp.voiceCount") }),
            h(
              "div",
              { class: "stepper" },
              h("button", {
                type: "button",
                "aria-label": t("devices.patch.insp.fewer"),
                text: "−",
                disabled: voices <= 1 ? "" : null,
                onclick: () => setVoices(voices - 1),
              }),
              h("output", { "data-role": "voices", text: String(voices) }),
              h("button", {
                type: "button",
                "aria-label": t("devices.patch.insp.more"),
                text: "＋",
                disabled: voices >= 16 ? "" : null,
                onclick: () => setVoices(voices + 1),
              }),
            ),
          ),
          // MidiToCv steals the oldest voice and has no option for another mode, so the mode is shown, not offered
          h("div", { class: "field" }, h("label", { text: t("devices.patch.insp.steal") })),
          h("div", { class: "empty", text: t("devices.patch.insp.stealFixed") }),
        ),
      );
    } else
      sections.push(
        h("div", {}, h("h5", { text: t("devices.patch.insp.effect") }), h("div", { class: "empty", text: t("devices.patch.insp.insertNote") })),
      );
    const rows = state.parameters.map((row) => {
      const mid = row.id.slice(0, row.id.indexOf("."));
      const m = state.patch.modules.find((x) => x.id === mid);
      return h(
        "div",
        { class: "exp", "data-sel": mid, "data-expose-row": row.id },
        h("span", { class: "nm" }, row.name, h("small", { text: `${descriptions.get(m?.type ?? "")?.title ?? ""} · ${mid}` })),
        h("span", { class: "vv", text: formatValue({ unit: row.unit, step: row.step }, row.value) }),
        h("button", {
          class: "rm",
          type: "button",
          text: "×",
          "aria-label": t("devices.patch.insp.unexpose", { param: row.name }),
          title: t("devices.patch.insp.unexpose", { param: row.name }),
          "data-unexpose": row.id,
        }),
      );
    });
    sections.push(
      h(
        "div",
        {},
        h("h5", {}, t("devices.patch.insp.exposed"), h("em", { text: t("devices.patch.insp.exposedCount", { n: state.parameters.length }) })),
        ...(rows.length ? rows : [h("div", { class: "empty", text: t("devices.patch.insp.exposedNone") })]),
      ),
    );
    if (sel?.k === "node") {
      const m = state.patch.modules.find((x) => x.id === sel!.id);
      const desc = m && descriptions.get(m.type);
      if (m && desc) {
        const rowsEl = Object.entries(desc.params).map(([name, p]) => {
          const ref = `${m.id}.${name}`;
          if (p.kind === "choice")
            return h(
              "div",
              { class: "pr2" },
              h("span", { class: "pl", text: p.label }),
              h("span", { class: "pv" }),
              choiceSelect(m.id, name, p, "sel-box full"),
              h("button", {
                class: "tg",
                type: "button",
                disabled: "",
                text: t("devices.patch.insp.cannotExpose"),
                title: t("devices.patch.insp.cannotExposeTitle"),
              }),
            );
          if (p.kind === "toggle") return h("div", { class: "pr2" }, h("span", { class: "pl", text: p.label }));
          const on = state.parameters.some((r) => r.id === ref);
          const value = paramValue(state.patch, m.id, name, p) as number;
          const out = h("span", { class: "pv", text: formatValue(p, value) });
          const range = h("input", {
            type: "range",
            min: "0",
            max: "1000",
            step: "1",
            "aria-label": p.label,
            "data-slider": ref,
          }) as HTMLInputElement;
          range.value = String(Math.round(toNorm(p, value) * 1000));
          let from: number | null = null;
          range.addEventListener("input", () => {
            const st = untracked(data);
            if (!st) return;
            if (from === null) from = paramValue(st.patch, m.id, name, p) as number;
            const v = fromNorm(p, Number(range.value) / 1000);
            gesture.active = true;
            project.editPatch(target, withModuleParam(st.patch, m.id, name, v));
            out.textContent = formatValue(p, v);
          });
          range.addEventListener("change", () => {
            gesture.active = false;
            const st = untracked(data);
            if (!st || from === null) return;
            const to = paramValue(st.patch, m.id, name, p) as number;
            const was = from;
            from = null;
            if (to !== was) {
              project.editPatch(target, withModuleParam(st.patch, m.id, name, was));
              project.edit(
                t("devices.patch.paramUndo", { module: m.id, param: p.label }),
                () => project.editPatch(target, withModuleParam(untracked(data)!.patch, m.id, name, to)),
                { author: app.author },
              );
            }
          });
          const tg = h("button", {
            class: "tg",
            type: "button",
            role: "switch",
            "aria-checked": String(on),
            "data-toggle-expose": ref,
            text: t(on ? "devices.patch.insp.isExposed" : "devices.patch.insp.expose"),
            onclick: () => toggleExpose(ref),
          });
          return h("div", { class: "pr2" }, h("span", { class: "pl", text: p.label }), out, range, tg);
        });
        sections.push(
          h(
            "div",
            {},
            h("h5", {}, t("devices.patch.insp.selected"), h("em", { text: `${desc.title} · ${m.id}` })),
            ...rowsEl,
            h("button", {
              class: "btn sm danger",
              type: "button",
              "data-role": "delete-module",
              title: t("devices.patch.insp.deleteModuleTitle"),
              text: t("devices.patch.insp.deleteModule"),
              onclick: () => removeNode(m.id),
            }),
          ),
        );
      }
    } else if (sel?.k === "cable") {
      const [from, to] = sel.id.split(">");
      const info = jackOf(from!);
      const s = info ? signalOf(info.j) : "mod";
      sections.push(
        h(
          "div",
          {},
          h("h5", { text: t("devices.patch.insp.cable") }),
          h("div", { class: "empty" }, h("b", { style: `color:var(--sig-${s})`, text: signalName(s) }), `：${from} → ${to}`),
          h("button", {
            class: "btn sm danger",
            type: "button",
            "data-role": "delete-cable",
            style: "margin-top:8px",
            text: t("devices.patch.insp.deleteCable"),
            onclick: () => removeCable(sel as { k: "cable"; id: string }),
          }),
        ),
      );
    } else
      sections.push(
        h("div", {}, h("h5", { text: t("devices.patch.insp.selected") }), h("div", { class: "empty", text: t("devices.patch.insp.selectedHint") })),
      );
    insp.replaceChildren(...sections);
  };
  const removeNode = (id: string) => {
    sel = null;
    withRack((r) => r.remove(id));
  };
  const removeCable = (s: { id: string }) => {
    const c = data()?.patch.cables.find((x) => cableId(x) === s.id);
    sel = null;
    if (c) withRack((r) => r.disconnect(c));
  };
  const select = (next: Sel) => {
    sel = next;
    for (const n of Array.from(nodesEl.querySelectorAll<HTMLElement>(".node")))
      n.classList.toggle("sel", next?.k === "node" && next.id === n.dataset.id);
    const state = data();
    if (state) buildInspector(state);
    drawCables();
  };

  // ---- render
  let lastShape = "";
  const shapeOf = (state: PatchData) =>
    JSON.stringify([
      state.patch.modules.map((m) => `${m.id}:${m.type}`),
      state.patch.cables,
      state.patch.layout ?? null,
      state.parameters.map((r) => r.id),
      state.patch.modules.map((m) => Object.entries(m.params ?? {}).filter(([, v]) => typeof v !== "number")),
      track()?.patch?.voices ?? 0,
      track()?.name,
    ]);
  const render = () => {
    const state = data();
    if (!state) {
      nodesEl.replaceChildren(h("div", { class: "empty", text: t("devices.patch.gone") }));
      return;
    }
    const name = track()?.name ?? "";
    crumb.replaceChildren(
      `${name} › `,
      h("b", { text: t(instrument ? "devices.patch.editor.instrument" : "devices.patch.editor.insert", { track: name }) }),
    );
    buildPalette(state);
    buildNodes(state);
    settleAuto(state);
    buildInspector(state);
    if (!state.patch.modules.length) nodesEl.append(h("div", { class: "empty canvas-empty", text: t("devices.patch.empty") }));
    applyPan();
    drawCables();
    lastShape = shapeOf(state);
  };
  d.add(
    effect(() => {
      const state = data();
      if (!state) return;
      const shape = shapeOf(state);
      untracked(() => {
        if (shape === lastShape) return;
        if (gesture.active || drag) {
          // under the pointer: values are followed by the knobs, the panels are not rebuilt
          drawCables();
          return;
        }
        // a change that removed the selection ends it
        if (sel?.k === "node" && !state.patch.modules.some((m) => m.id === sel!.id)) sel = null;
        if (sel?.k === "cable" && !state.patch.cables.some((c) => cableId(c) === sel!.id)) sel = null;
        render();
      });
    }),
  );
  // keep the inspector's values fresh while a knob moves (cheap: only text)
  render();
  if (!panByTarget.has(key + "#fit")) {
    panByTarget.set(key + "#fit", pan);
    fit();
  }
  void document.fonts?.ready.then(() => drawCables());
  const ro = new ResizeObserver(() => drawCables());
  ro.observe(canvas);
  d.add(() => ro.disconnect());

  // ---- pointer interactions
  const onMove = (e: PointerEvent) => drag?.move?.(e);
  const onUp = (e: PointerEvent) => {
    const cur = drag;
    drag = null;
    gesture.active = false;
    cur?.up?.(e);
    const state = data();
    if (state && shapeOf(state) !== lastShape) render();
  };
  document.addEventListener("pointermove", onMove);
  document.addEventListener("pointerup", onUp);
  document.addEventListener("pointercancel", onUp);
  d.add(() => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("pointerup", onUp);
    document.removeEventListener("pointercancel", onUp);
  });

  const startLink = (e: PointerEvent, jack: HTMLElement) => {
    const a = { ref: jack.dataset.ref!, dir: jack.dataset.dir as "in" | "out", m: jack.dataset.m! };
    const info = jackOf(a.ref)!;
    const sig = signalOf(info.j);
    select(null);
    const temp = svgPath("temp", "");
    temp.style.stroke = `var(--sig-${sig})`;
    svg.append(temp);
    const all = Array.from(nodesEl.querySelectorAll<HTMLElement>(".jack"));
    for (const j of all) {
      if (j === jack) continue;
      const compatible = j.dataset.dir !== a.dir && j.dataset.m !== a.m;
      j.classList.toggle("ok", compatible);
      j.classList.toggle("dim", !compatible);
    }
    const update = (ev: PointerEvent) => {
      const wr = world.getBoundingClientRect();
      const p: [number, number] = [ev.clientX - wr.left, ev.clientY - wr.top];
      const c = centre(jack, wr);
      temp.setAttribute("d", a.dir === "out" ? bez(c, p) : bez(p, c));
    };
    update(e);
    drag = {
      move: update,
      up: (ev) => {
        temp.remove();
        for (const j of all) j.classList.remove("ok", "dim");
        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>(".jack");
        if (!el || el === jack) return;
        const b = { ref: el.dataset.ref!, dir: el.dataset.dir as "in" | "out", m: el.dataset.m! };
        const refuse = (message: string) => {
          say(message, true);
          el.classList.add("bad");
          setTimeout(() => el.classList.remove("bad"), 900);
        };
        if (a.m === b.m) return refuse(t("devices.patch.toast.sameModule"));
        if (a.dir === b.dir) return refuse(t(a.dir === "in" ? "devices.patch.toast.inToIn" : "devices.patch.toast.outToOut"));
        const [from, to] = a.dir === "out" ? [a.ref, b.ref] : [b.ref, a.ref];
        const cable = { from, to } as Cable;
        const r = rack();
        if (!r) return say(t("devices.patch.notReady"), true);
        const verdict = r.check(cable);
        if (!verdict.ok) return refuse(verdict.message);
        if (withRack((live) => live.connect(cable))) sel = { k: "cable", id: cableId(cable) };
      },
    };
  };
  const startNode = (e: PointerEvent, title: HTMLElement) => {
    const id = title.dataset.drag!;
    const node = title.closest<HTMLElement>(".node")!;
    const p0 = positions()[id]!;
    const x0 = e.clientX;
    const y0 = e.clientY;
    select({ k: "node", id });
    gesture.active = true;
    let moved = false;
    drag = {
      move: (ev) => {
        const dx = ev.clientX - x0;
        const dy = ev.clientY - y0;
        if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
        const p = { x: Math.round(p0.x + dx), y: Math.round(p0.y + dy) };
        live.set(id, p);
        node.style.left = `${p.x}px`;
        node.style.top = `${p.y}px`;
        drawCables();
      },
      up: () => {
        const p = live.get(id);
        live.clear();
        gesture.active = false;
        if (moved && p && (p.x !== p0.x || p.y !== p0.y)) withRack((r) => r.move(id, p.x, p.y));
      },
    };
  };
  const startTile = (e: PointerEvent, tile: HTMLElement) => {
    const type = tile.dataset.tile!;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let ghost: HTMLElement | null = null;
    const over = (ev: PointerEvent) => {
      const c = canvas.getBoundingClientRect();
      return ev.clientX > c.left && ev.clientX < c.right && ev.clientY > c.top && ev.clientY < c.bottom;
    };
    drag = {
      move: (ev) => {
        if (!ghost && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 6) {
          ghost = h("div", { class: "patch-drag-ghost", text: descriptions.get(type)?.title ?? type });
          document.body.append(ghost);
        }
        if (ghost) {
          ghost.style.left = `${ev.clientX + 10}px`;
          ghost.style.top = `${ev.clientY + 10}px`;
          ghost.style.borderColor = over(ev) ? "var(--accent)" : "var(--border)";
        }
      },
      up: (ev) => {
        if (ghost) {
          ghost.remove();
          if (over(ev)) {
            const wr = world.getBoundingClientRect();
            addModule(type, ev.clientX - wr.left - PANEL_WIDTH / 2, ev.clientY - wr.top - 13);
          }
          return;
        }
        const spot = freeSpot(type);
        addModule(type, spot.x, spot.y);
      },
    };
  };
  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement;
    const jack = el.closest<HTMLElement>(".jack");
    if (jack) {
      e.preventDefault();
      return startLink(e, jack);
    }
    if (el.closest(".dial, .xdot, select, input, .stepper, .insp button")) return;
    const tile = el.closest<HTMLElement>(".tile");
    if (tile && !(tile as HTMLButtonElement).disabled) return startTile(e, tile);
    const title = el.closest<HTMLElement>(".nt");
    if (title) {
      e.preventDefault();
      return startNode(e, title);
    }
    const hit = el.closest<SVGElement>(".hit");
    if (hit) {
      e.preventDefault();
      return select({ k: "cable", id: hit.dataset.c! });
    }
    const node = el.closest<HTMLElement>(".node");
    if (node) return select({ k: "node", id: node.dataset.id! });
    if (el.closest(".canvas") && !el.closest("button")) {
      const x0 = e.clientX;
      const y0 = e.clientY;
      const ox = pan.x;
      const oy = pan.y;
      let moved = false;
      canvas.classList.add("panning");
      drag = {
        move: (ev) => {
          const dx = ev.clientX - x0;
          const dy = ev.clientY - y0;
          if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
          pan.x = ox + dx;
          pan.y = oy + dy;
          applyPan();
        },
        up: () => {
          canvas.classList.remove("panning");
          if (!moved && sel) select(null);
        },
      };
    }
  });
  root.addEventListener("click", (e) => {
    const el = e.target as HTMLElement;
    const dot = el.closest<HTMLElement>("[data-expose]");
    if (dot) return toggleExpose(dot.dataset.expose!);
    const un = el.closest<HTMLElement>("[data-unexpose]");
    if (un) {
      e.stopPropagation();
      return toggleExpose(un.dataset.unexpose!, false);
    }
    const row = el.closest<HTMLElement>(".exp");
    if (row) return select({ k: "node", id: row.dataset.sel! });
  });
  root.addEventListener("dblclick", (e) => {
    const hit = (e.target as HTMLElement).closest<SVGElement>(".hit");
    if (hit) removeCable({ id: hit.dataset.c! });
  });
  // on the document, in the capture phase: a click on a cable or a rebuilt panel can leave the focus on the page body, and the arrangement under the editor must never hear these keys
  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target !== document.body && !root.contains(target)) return;
    const tag = target.tagName.toLowerCase();
    if (e.key === "Escape") {
      if (drag) return;
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && sel && tag !== "input" && tag !== "select") {
      // the arrangement under the editor must not also delete its clips
      e.preventDefault();
      e.stopPropagation();
      if (sel.k === "node") removeNode(sel.id);
      else removeCable(sel);
    }
  };
  document.addEventListener("keydown", onKey, true);
  d.add(() => document.removeEventListener("keydown", onKey, true));
  queueMicrotask(() => root.focus());
  return d.run;
}
