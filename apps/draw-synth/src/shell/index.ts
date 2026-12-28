// The draw-synth shell: draws, and emits. No audio, no AudioContext, no wave maths, no brushes, no DFT, no FM, no scheduler.
// API reference: ../../SHELL.md
import "./styles.css";
import { NH, NOTE_LABELS, NP, NSTEPS } from "./types";
import type {
  EventName,
  FaderName,
  KnobName,
  Mode,
  NoticeKind,
  Shell,
  ShellEvents,
  ShellOptions,
  ShellState,
  StepState,
  StrokePhase,
  Tool,
} from "./types";

export type * from "./types";
export { NH, NOTE_LABELS, NP, NSTEPS } from "./types";

// ---- geometry of the 640 x 834 chassis (the mockup's, unchanged) ----
const TAU = Math.PI * 2;
const CX = 320;
const CY = 406;
const R0 = 118; // dish: radius of value 0
const AMP = 52; // dish: radius change for value +-1
const H_IN = 64; // harmonics: inner radius of a spoke
const H_LEN = 106; // harmonics: spoke length at amplitude 1 (radius is squared-mapped)
const DISH = 368;
const STRIP = { left: 196, top: 684, w: 248, h: 36 };
const FADER_TRAVEL = 116;
const FM_TRAVEL = 70;
const SVGNS = "http://www.w3.org/2000/svg";

const TOOLS: [Tool, string, string][] = [
  ["pencil", "Pencil", "M 4 14 C 16 4, 28 4, 52 10"],
  ["fuzz", "Rough", "M 4 12 L 8 6 L 11 15 L 15 5 L 18 16 L 22 6 L 25 15 L 29 5 L 32 16 L 36 6 L 39 14 L 44 8 L 52 11"],
  ["smooth", "Smooth", "M 4 15 C 18 15, 22 5, 28 5 S 40 15, 52 15"],
  ["eraser", "Sine eraser", "M 4 10 L 52 10 M 20 4 L 36 4 L 36 16 L 20 16 Z"],
];
const ACTIONS: [string, string, string][] = [
  ["undo", "Undo", "M 20 4 L 8 10 L 20 16 M 8 10 L 40 10 C 50 10, 50 18, 44 18"],
  ["redo", "Redo", "M 36 4 L 48 10 L 36 16 M 48 10 L 16 10 C 6 10, 6 18, 12 18"],
];
const KNOBS: { k: KnobName; name: string; a0: number; a1: number; side: "l" | "r"; fmt: (v: number) => string }[] = [
  { k: "fuzz", name: "Rough", a0: 292, a1: 342, side: "l", fmt: (v) => String(Math.round(v * 100)) },
  { k: "smooth", name: "Smooth", a0: 18, a1: 68, side: "r", fmt: (v) => String(Math.round(v * 100)) },
  { k: "morph", name: "Morph", a0: 198, a1: 248, side: "l", fmt: (v) => String(Math.round(v * 100)) },
  { k: "release", name: "Release", a0: 112, a1: 162, side: "r", fmt: (v) => Math.round((0.06 + v * 1.1) * 1000) + "ms" },
];
// Default labels reproduce the mockup's texts; the engine can override them with setKnob/setFader labels.
const FADERS: { k: FaderName; fmt: (v: number) => string }[] = [
  { k: "drive", fmt: () => "Warp" },
  { k: "volume", fmt: () => "Volume" },
  { k: "tempo", fmt: (v) => "Speed " + Math.round(70 + v * 90) },
];
const PLUGIN_FADERS: typeof FADERS = [...FADERS.slice(0, 2), { k: "echo", fmt: () => "Echo" }];
const IDLE_STATUS = "Press ▶ to play · Draw on the disc or the strip below";
const PLUGIN_DROP = 10; // styles.css: the rows under the ring stand lower, clear of the knobs at the ends of their arcs
const PLUGIN_STATUS = "Draw on the disc or the strip below · ▶ repeats a note while you draw";
const KEYS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

const TEMPLATE = `
<div class="stage" data-r="stage">
  <div class="chassis"></div>
  <div class="title">DRAWN · <b>Draw your own synth</b></div>
  <div class="notice" data-r="notice" role="alert" hidden><span data-r="noticeText"></span><button data-r="noticeX" aria-label="Close">×</button></div>
  <div class="tools">
    ${TOOLS.map(([t, l, d]) => `<button class="tool" data-tool="${t}" aria-label="${l}" title="${l}"><svg viewBox="0 0 56 20"><path d="${d}" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`).join("")}
    ${ACTIONS.map(([a, l, d]) => `<button class="tool" data-act="${a}" aria-label="${l}" title="${l}" disabled><svg viewBox="0 0 56 20"><path d="${d}" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`).join("")}
    <div class="preset"><button data-act="pprev" aria-label="Previous sound">◀</button><span class="pname" data-r="pname">Drawn No.12</span><button data-act="pnext" aria-label="Next sound">▶</button></div>
  </div>
  <svg class="hw" width="640" height="834" viewBox="0 0 640 834">
    <defs>
      <radialGradient id="ds-glass" cx=".42" cy=".38" r=".75"><stop offset="0" stop-color="#22252c"/><stop offset=".7" stop-color="#0b0c0f"/><stop offset="1" stop-color="#030304"/></radialGradient>
      <radialGradient id="ds-knob" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ffe2b0"/><stop offset=".35" stop-color="#ffa53a"/><stop offset="1" stop-color="#a85508"/></radialGradient>
      <linearGradient id="ds-ring" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dcdad5"/></linearGradient>
      <filter id="ds-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      <filter id="ds-soft" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity=".35"/></filter>
    </defs>
    <g data-r="arcs"></g>
    <circle cx="320" cy="406" r="252" fill="#9fa2a7" filter="url(#ds-soft)"/>
    <g data-r="segs"></g>
    <circle cx="320" cy="406" r="190" fill="#55585e"/>
    <circle cx="320" cy="406" r="184" fill="url(#ds-glass)"/>
    <g data-r="knobs"></g>
  </svg>
  <canvas class="dish" data-r="dish"></canvas>
  <button class="play" data-r="play" aria-label="Start">▶</button>
  <canvas class="strip" data-r="strip"></canvas>
  <div class="modes" role="group" aria-label="Disc"><button class="sel" data-mode="wave">Wave</button><button data-mode="harm">Harmonics</button></div>
  <div class="fm"><span class="fl">FM</span><button class="fmr" data-r="fmr" title="Modulation ratio (right-click to reverse)">×1</button><div class="fmtrack" data-r="fmtrack" title="Modulation depth"><span class="fmval" data-r="fmval">0</span><div class="fmthumb" data-r="fmthumb"></div></div></div>
  <div data-r="klabels"></div>
  <div class="faders" data-r="faders"></div>
  <div class="status" data-r="status">${IDLE_STATUS}</div>
</div>
<div class="help">One turn equals one waveform cycle. Draw farther from the center for more volume. Click a step to cycle notes (Off → C D E G A Ċ → Off). Right-click to clear. Edits start next bar. Drag the knobs along their arcs. In Harmonics mode, drag a ray outward to raise that harmonic. FM: ×N sets the modulation ratio. More depth adds white sidebands.</div>
`;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const f1 = (n: number) => n.toFixed(1);
const pt = (r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
};
const arcD = (r: number, a0: number, a1: number) => {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M ${f1(x0)} ${f1(y0)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f1(x1)} ${f1(y1)}`;
};
const segD = (i: number, turn: number) => {
  const a0 = i * turn + 1.2;
  const a1 = (i + 1) * turn - 1.2;
  const r0 = 198;
  const r1 = 244;
  const [ax, ay] = pt(r1, a0);
  const [bx, by] = pt(r1, a1);
  const [cx, cy] = pt(r0, a1);
  const [dx, dy] = pt(r0, a0);
  return `M ${f1(ax)} ${f1(ay)} A ${r1} ${r1} 0 0 1 ${f1(bx)} ${f1(by)} L ${f1(cx)} ${f1(cy)} A ${r0} ${r0} 0 0 0 ${f1(dx)} ${f1(dy)} Z`;
};
const svgEl = (tag: string, attrs: Record<string, string | number>, parent?: Element) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.append(e);
  return e;
};

export function createShell(root: HTMLElement, { variant = "app" }: ShellOptions = {}): Shell {
  const plugin = variant === "plugin";
  const idle = plugin ? PLUGIN_STATUS : IDLE_STATUS;
  const faders = plugin ? PLUGIN_FADERS : FADERS;
  root.innerHTML = TEMPLATE;
  root.classList.toggle("in-plugin", plugin);
  const R_ = (key: string) => root.querySelector<HTMLElement>(`[data-r="${key}"]`)!;
  const help = root.querySelector<HTMLElement>(".help")!;
  R_("status").textContent = idle;

  // ---- state ----
  const S = {
    tool: "fuzz" as Tool,
    mode: "wave" as Mode,
    playing: false,
    knobs: { fuzz: 0.7, smooth: 0.25, morph: 0.62, release: 0.4 } as Record<KnobName, number>,
    faders: { drive: 0.27, volume: 0.66, tempo: 0.44, echo: 0.2 } as Record<FaderName, number>,
    knobLabel: {} as Partial<Record<KnobName, string>>,
    faderLabel: {} as Partial<Record<FaderName, string>>,
    fmDepth: 0,
    canUndo: false,
    canRedo: false,
  };
  const wave = new Float32Array(NP);
  for (let i = 0; i < NP; i++) wave[i] = Math.sin((i / NP) * TAU);
  let played: Float32Array | null = null;
  const harm = new Float32Array(NH);
  harm[0] = 1;
  let sidebands: Float32Array | null = null;
  let ring: StepState[] = Array.from({ length: NSTEPS }, () => ({ heard: 0, pending: 0 }));
  let current = -1;
  let sounding: ReadonlySet<number> = new Set();
  let scale = 1;
  let strokeId = 0;
  let drawing: { kind: "dish" | "strip" | "harm"; id: number; last: number; pointer: number } | null = null;
  let destroyed = false;
  let raf = 0;
  const disposers: (() => void)[] = [];
  const listen = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K | string, fn: (e: any) => void, opts?: AddEventListenerOptions) => {
    t.addEventListener(type, fn, opts);
    disposers.push(() => t.removeEventListener(type, fn, opts));
  };

  // ---- events ----
  const handlers = new Map<EventName, Set<(p: never) => void>>();
  const emit = <E extends EventName>(event: E, payload: ShellEvents[E]) => {
    for (const h of handlers.get(event) ?? []) {
      try {
        (h as (p: ShellEvents[E]) => void)(payload);
      } catch (err) {
        console.error(`draw-synth shell: handler for "${event}" threw`, err);
      }
    }
  };

  // ---- coordinates: pointer -> chassis space ----
  const stageEl = R_("stage");
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = stageEl.getBoundingClientRect();
    return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale];
  };
  const resize = () => {
    if (plugin) {
      scale = Math.min(document.documentElement.clientWidth / 640, document.documentElement.clientHeight / 834);
      stageEl.style.transform = `translate(-50%, -50%) scale(${scale})`;
      help.style.display = "none";
      return;
    }
    scale = Math.min(document.documentElement.clientWidth / 680, (document.documentElement.clientHeight - 40) / 874, 1.25);
    stageEl.style.transform = `translate(-50%, -50%) translateY(-14px) scale(${scale})`;
    help.style.display = document.documentElement.clientHeight < 640 || document.documentElement.clientWidth < 680 ? "none" : "";
  };
  listen(window, "resize", resize);
  resize();

  // ---- tools, undo/redo, preset, mode ----
  const toolBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-tool]")];
  const modeBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-mode]")];
  const undoBtn = root.querySelector<HTMLButtonElement>('[data-act="undo"]')!;
  const redoBtn = root.querySelector<HTMLButtonElement>('[data-act="redo"]')!;
  const paintTool = () => toolBtns.forEach((b) => b.classList.toggle("sel", b.dataset.tool === S.tool));
  const paintMode = () => modeBtns.forEach((b) => b.classList.toggle("sel", b.dataset.mode === S.mode));
  const paintUndo = () => {
    undoBtn.disabled = !S.canUndo;
    redoBtn.disabled = !S.canRedo;
  };
  paintTool();
  for (const b of toolBtns)
    listen(b, "click", () => {
      S.tool = b.dataset.tool as Tool;
      paintTool();
      emit("tool", S.tool);
    });
  for (const b of modeBtns)
    listen(b, "click", () => {
      S.mode = b.dataset.mode as Mode;
      paintMode();
      emit("mode", S.mode);
    });
  listen(undoBtn, "click", () => emit("undo", undefined));
  listen(redoBtn, "click", () => emit("redo", undefined));
  listen(root.querySelector('[data-act="pprev"]')!, "click", () => emit("preset", -1));
  listen(root.querySelector('[data-act="pnext"]')!, "click", () => emit("preset", 1));
  const playBtn = R_("play");
  listen(playBtn, "click", () => emit("toggle", undefined));
  const paintPlay = () => {
    playBtn.classList.toggle("on", S.playing);
    playBtn.textContent = S.playing ? "■" : "▶";
    playBtn.setAttribute("aria-label", S.playing ? "Stop" : "Start");
  };

  // ---- step ring ----
  const segs: { g: Element; p: Element; t: Element; st: string }[] = [];
  const turn = 360 / (plugin ? KEYS.length : NSTEPS);
  for (let i = 0; i < 360 / turn; i++) {
    const g = svgEl("g", { class: "seg", role: "button", "aria-label": plugin ? KEYS[i]! : "Beat " + (i + 1) }, R_("segs"));
    const p = svgEl("path", { d: segD(i, turn) }, g);
    const [lx, ly] = pt(221, (i + 0.5) * turn);
    const t = svgEl(
      "text",
      { x: f1(lx), y: f1(ly + 5), "text-anchor": "middle", "font-family": "'Saira Condensed', sans-serif", "font-weight": 700, "font-size": 15 },
      g,
    );
    listen(g, "pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      if (!plugin) return emit("step", { step: i, secondary: e.button === 2 });
      if (e.button !== 0) return;
      g.setPointerCapture(e.pointerId);
      emit("key", { key: i, on: true });
      const up = () => emit("key", { key: i, on: false });
      g.addEventListener("lostpointercapture", up, { once: true });
    });
    listen(g, "contextmenu", (e: Event) => e.preventDefault());
    segs.push({ g, p, t, st: "" });
  }
  const paintKeys = () => {
    segs.forEach((s, i) => {
      const on = sounding.has(i);
      const sharp = KEYS[i]!.length > 1;
      const st = `${on}`;
      if (s.st === st) return;
      s.st = st;
      s.p.setAttribute("fill", on ? "#ff8a1e" : sharp ? "#8b8e95" : "url(#ds-ring)");
      s.p.setAttribute("stroke", on ? "#b25a0a" : sharp ? "#75787f" : "#bdbbb5");
      s.p.setAttribute("filter", on ? "url(#ds-glow)" : "");
      s.t.textContent = KEYS[i]!;
      s.t.setAttribute("fill", on || sharp ? "#fff" : "#6a6d74");
    });
  };
  const paintRing = () => {
    if (plugin) return paintKeys();
    segs.forEach((s, i) => {
      const h = ring[i]?.heard ?? 0;
      const pnd = ring[i]?.pending ?? 0;
      const pend = h !== pnd;
      const cur = i === current && h > 0;
      const st = `${h}|${pnd}|${cur}`;
      if (s.st === st) return;
      s.st = st;
      s.p.setAttribute("fill", pend ? "url(#ds-ring)" : cur ? "#ff8a1e" : h ? "#ffb347" : "url(#ds-ring)");
      s.p.setAttribute("stroke", pend ? "#ff8a1e" : cur ? "#b25a0a" : h ? "#c46a14" : "#bdbbb5");
      s.p.setAttribute("stroke-width", pend ? "2.5" : "1");
      s.p.setAttribute("stroke-dasharray", pend ? "5 4" : "");
      s.p.setAttribute("filter", cur && !pend ? "url(#ds-glow)" : "");
      s.t.textContent = pend ? NOTE_LABELS[pnd] || "×" : NOTE_LABELS[h] || "·";
      s.t.setAttribute("fill", pend ? "#d26a0c" : cur ? "#fff" : h ? "#5b2d05" : "#a9a7a1");
    });
  };

  // ---- arc knobs ----
  const knobUi = KNOBS.map((c) => {
    svgEl("path", { d: arcD(282, c.a0, c.a1), fill: "none", stroke: "#3b3d43", "stroke-width": 7, "stroke-linecap": "round" }, R_("arcs"));
    const lit = svgEl("path", { fill: "none", stroke: "#ff9a2e", "stroke-width": 7, "stroke-linecap": "round", filter: "url(#ds-glow)" }, R_("arcs"));
    const hit = svgEl(
      "path",
      {
        d: arcD(282, c.a0 - 4, c.a1 + 4),
        fill: "none",
        stroke: "transparent",
        "stroke-width": 40,
        class: "hit",
        "pointer-events": "stroke",
        "data-knob": c.k,
      },
      R_("knobs"),
    );
    const dot = svgEl(
      "circle",
      { r: 15, fill: "url(#ds-knob)", stroke: "#5b2d05", "stroke-width": 1.5, filter: "url(#ds-soft)", class: "hit", "data-knob": c.k },
      R_("knobs"),
    );
    const [lx, ly] = pt(316, (c.a0 + c.a1) / 2);
    const lab = document.createElement("div");
    lab.className = "klabel";
    lab.style.top = f1(ly - 12) + "px";
    if (c.side === "l") lab.style.right = f1(640 - lx + 6) + "px";
    else lab.style.left = f1(lx + 4) + "px";
    lab.innerHTML = c.name + '<span class="kval"></span>';
    const val = lab.querySelector<HTMLElement>(".kval")!;
    R_("klabels").append(lab);
    const ui = { c, lit, dot, val };
    const drag = (e: PointerEvent) => {
      const [x, y] = local(e);
      let a = (Math.atan2(x - CX, -(y - CY)) * 180) / Math.PI;
      if (a < 0) a += 360;
      const mid = (c.a0 + c.a1) / 2;
      const d = ((a - mid + 540) % 360) - 180;
      const v = clamp((d + (c.a1 - c.a0) / 2) / (c.a1 - c.a0), 0, 1);
      if (v === S.knobs[c.k]) return;
      S.knobs[c.k] = v;
      delete S.knobLabel[c.k];
      paintKnob(ui);
      emit("knob", { name: c.k, value: v });
    };
    for (const h of [hit, dot]) {
      let active = false;
      listen(h, "pointerdown", (e: PointerEvent) => {
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        active = true;
        emit("grab", c.k);
        drag(e);
      });
      listen(h, "pointermove", (e: PointerEvent) => active && drag(e));
      const up = () => (active = false);
      listen(h, "pointerup", up);
      listen(h, "pointercancel", up);
      listen(h, "lostpointercapture", () => emit("drop", c.k));
    }
    return ui;
  });
  function paintKnob(ui: (typeof knobUi)[number]) {
    const { c } = ui;
    const v = S.knobs[c.k];
    const av = c.a0 + (c.a1 - c.a0) * v;
    const [x, y] = pt(282, av);
    ui.lit.setAttribute("d", v > 0.005 ? arcD(282, c.a0, av) : "");
    ui.dot.setAttribute("cx", f1(x));
    ui.dot.setAttribute("cy", f1(y));
    ui.val.textContent = S.knobLabel[c.k] ?? c.fmt(v);
  }
  knobUi.forEach(paintKnob);

  // ---- faders ----
  const faderUi = faders.map((f) => {
    const w = document.createElement("div");
    w.className = "fader";
    w.innerHTML = '<div class="ftrack"><div class="thumb"></div></div><span class="fname"></span>';
    R_("faders").append(w);
    const ui = {
      f,
      thumb: w.querySelector<HTMLElement>(".thumb")!,
      lab: w.querySelector<HTMLElement>(".fname")!,
      tr: w.querySelector<HTMLElement>(".ftrack")!,
    };
    let active = false;
    const set = (e: PointerEvent) => {
      const r = ui.tr.getBoundingClientRect();
      const v = clamp(((e.clientX - r.left) / scale - 17) / FADER_TRAVEL, 0, 1);
      if (v === S.faders[f.k]) return;
      S.faders[f.k] = v;
      delete S.faderLabel[f.k];
      paintFader(ui);
      emit("fader", { name: f.k, value: v });
    };
    listen(ui.tr, "pointerdown", (e: PointerEvent) => {
      ui.tr.setPointerCapture(e.pointerId);
      active = true;
      emit("grab", f.k);
      set(e);
    });
    listen(ui.tr, "pointermove", (e: PointerEvent) => active && set(e));
    const up = () => (active = false);
    listen(ui.tr, "pointerup", up);
    listen(ui.tr, "pointercancel", up);
    listen(ui.tr, "lostpointercapture", () => emit("drop", f.k));
    return ui;
  });
  function paintFader(ui: (typeof faderUi)[number]) {
    const v = S.faders[ui.f.k];
    ui.thumb.style.left = v * FADER_TRAVEL + "px";
    ui.lab.textContent = S.faderLabel[ui.f.k] ?? ui.f.fmt(v);
  }
  faderUi.forEach(paintFader);

  // ---- FM ----
  const paintFm = () => {
    R_("fmthumb").style.left = S.fmDepth * FM_TRAVEL + "px";
    R_("fmval").textContent = String(Math.round(S.fmDepth * 100));
  };
  listen(R_("fmr"), "click", () => emit("fmRatio", 1));
  listen(R_("fmr"), "contextmenu", (e: Event) => {
    e.preventDefault();
    emit("fmRatio", -1);
  });
  {
    const tr = R_("fmtrack");
    let active = false;
    const set = (e: PointerEvent) => {
      const r = tr.getBoundingClientRect();
      const v = clamp(((e.clientX - r.left) / scale - 10) / FM_TRAVEL, 0, 1);
      if (v === S.fmDepth) return;
      S.fmDepth = v;
      paintFm();
      emit("fmDepth", v);
    };
    listen(tr, "pointerdown", (e: PointerEvent) => {
      tr.setPointerCapture(e.pointerId);
      active = true;
      emit("grab", "fmDepth");
      set(e);
    });
    listen(tr, "pointermove", (e: PointerEvent) => active && set(e));
    const up = () => (active = false);
    listen(tr, "pointerup", up);
    listen(tr, "pointercancel", up);
    listen(tr, "lostpointercapture", () => emit("drop", "fmDepth"));
  }
  paintFm();

  // ---- drawing surfaces (raw pointer -> values; the engine owns every brush) ----
  const fit = (cv: HTMLCanvasElement, w: number, h: number) => {
    const d = devicePixelRatio || 1;
    cv.width = w * d;
    cv.height = h * d;
    const g = cv.getContext("2d")!;
    g.setTransform(d, 0, 0, d, 0, 0);
    return g;
  };
  const dish = R_("dish") as HTMLCanvasElement;
  const strip = R_("strip") as HTMLCanvasElement;
  const dg = fit(dish, DISH, DISH);
  const sg = fit(strip, STRIP.w, STRIP.h);

  const dishWave = (e: PointerEvent): [number, number] => {
    const [x, y] = local(e);
    let a = Math.atan2(x - CX, -(y - CY));
    if (a < 0) a += TAU;
    return [Math.min(NP - 1, Math.floor((a / TAU) * NP)), clamp((Math.hypot(x - CX, y - CY) - R0) / AMP, -1, 1)];
  };
  const dishHarm = (e: PointerEvent): [number, number] => {
    const [x, y] = local(e);
    let a = Math.atan2(x - CX, -(y - CY));
    if (a < 0) a += TAU;
    const r = Math.hypot(x - CX, y - CY);
    return [Math.min(NH, 1 + Math.floor((a / TAU) * NH)), clamp((r - H_IN) / H_LEN, 0, 1) ** 2];
  };
  const stripWave = (e: PointerEvent): [number, number] => {
    const [x, y] = local(e);
    const sx = x - STRIP.left;
    const sy = y - STRIP.top - (plugin ? PLUGIN_DROP : 0);
    return [clamp(Math.floor(((sx - 8) / 232) * NP), 0, NP - 1), clamp(1 - (2 * (sy - 4)) / 28, -1, 1)];
  };
  const send = (kind: "dish" | "strip" | "harm", id: number, phase: StrokePhase, a: number, b: number) => {
    if (kind === "harm") emit("harmStroke", { id, phase, harmonic: a, amplitude: b });
    else emit("stroke", { id, phase, surface: kind, index: a, value: b });
  };
  const surface = (
    cv: HTMLCanvasElement,
    kindOf: () => "dish" | "strip" | "harm",
    conv: (kind: "dish" | "strip" | "harm", e: PointerEvent) => [number, number],
  ) => {
    let lastPos: [number, number] = [0, 0];
    listen(cv, "pointerdown", (e: PointerEvent) => {
      if (drawing) return;
      cv.setPointerCapture(e.pointerId);
      const kind = kindOf();
      drawing = { kind, id: ++strokeId, last: -1, pointer: e.pointerId };
      lastPos = conv(kind, e);
      drawing.last = lastPos[0];
      send(kind, drawing.id, "begin", lastPos[0], lastPos[1]);
    });
    listen(cv, "pointermove", (e: PointerEvent) => {
      if (!drawing || drawing.pointer !== e.pointerId || drawingCanvas() !== cv) return;
      lastPos = conv(drawing.kind, e);
      drawing.last = lastPos[0];
      send(drawing.kind, drawing.id, "move", lastPos[0], lastPos[1]);
    });
    const end = (e: PointerEvent) => {
      if (!drawing || drawing.pointer !== e.pointerId || drawingCanvas() !== cv) return;
      send(drawing.kind, drawing.id, "end", lastPos[0], lastPos[1]);
      drawing = null;
    };
    listen(cv, "pointerup", end);
    listen(cv, "pointercancel", end);
  };
  const drawingCanvas = () => (drawing ? (drawing.kind === "strip" ? strip : dish) : null);
  surface(
    dish,
    () => (S.mode === "harm" ? "harm" : "dish"),
    (k, e) => (k === "harm" ? dishHarm(e) : dishWave(e)),
  );
  surface(
    strip,
    () => "strip",
    (_k, e) => stripWave(e),
  );

  // ---- rendering (every frame, from the data it was given) ----
  const drawDish = () => {
    const g = dg;
    const o = DISH / 2;
    g.clearRect(0, 0, DISH, DISH);
    if (S.mode === "harm") return drawHarm(g, o);
    const P = (fn: (i: number) => number, lw: number, col: string, alpha: number, blur: number) => {
      g.beginPath();
      for (let i = 0; i <= NP; i++) {
        const t = (i % NP) / NP;
        const r = R0 + AMP * fn(i % NP);
        const a = t * TAU - Math.PI / 2;
        if (i) g.lineTo(o + r * Math.cos(a), o + r * Math.sin(a));
        else g.moveTo(o + r * Math.cos(a), o + r * Math.sin(a));
      }
      g.closePath();
      g.lineJoin = "round";
      g.globalAlpha = alpha;
      g.lineWidth = lw;
      g.strokeStyle = col;
      g.shadowColor = "#ff9a2e";
      g.shadowBlur = blur;
      g.stroke();
      g.globalAlpha = 1;
      g.shadowBlur = 0;
    };
    g.setLineDash([2, 5]);
    g.strokeStyle = "rgba(255,179,71,.18)";
    g.lineWidth = 1;
    g.beginPath();
    g.arc(o, o, R0, 0, TAU);
    g.stroke();
    g.setLineDash([]);
    P((i) => 0.85 * Math.sin((i / NP) * TAU), 1.2, "#ffb347", 0.22, 0); // faint sine reference
    P((i) => wave[i]!, 2.4, "#ffc46b", 1, 16);
    if (drawing && drawing.kind !== "harm" && drawing.last >= 0) {
      const i = drawing.last;
      const r = R0 + AMP * wave[i]!;
      const a = (i / NP) * TAU - Math.PI / 2;
      g.fillStyle = "#fff4dc";
      g.shadowColor = "#ff9a2e";
      g.shadowBlur = 12;
      g.beginPath();
      g.arc(o + r * Math.cos(a), o + r * Math.sin(a), 6, 0, TAU);
      g.fill();
      g.shadowBlur = 0;
    }
    gloss(g);
  };
  const gloss = (g: CanvasRenderingContext2D) => {
    g.save();
    g.translate(124, 130);
    g.rotate((-28 * Math.PI) / 180);
    g.fillStyle = "rgba(255,255,255,.06)";
    g.beginPath();
    g.ellipse(0, 0, 110, 58, 0, 0, TAU);
    g.fill();
    g.restore();
  };
  const drawHarm = (g: CanvasRenderingContext2D, o: number) => {
    const seg = TAU / NH;
    g.strokeStyle = "rgba(255,179,71,.16)";
    g.setLineDash([2, 5]);
    g.lineWidth = 1;
    for (const r of [H_IN, H_IN + H_LEN * 0.5, H_IN + H_LEN]) {
      g.beginPath();
      g.arc(o, o, r, 0, TAU);
      g.stroke();
    }
    g.setLineDash([]);
    const spoke = (k: number, amp: number, w: number, col: string, blur: number) => {
      const a = (k - 0.5) * seg - Math.PI / 2;
      const r1 = H_IN + H_LEN * Math.sqrt(Math.min(1.2, amp));
      g.beginPath();
      g.moveTo(o + H_IN * Math.cos(a), o + H_IN * Math.sin(a));
      g.lineTo(o + r1 * Math.cos(a), o + r1 * Math.sin(a));
      g.lineWidth = w;
      g.lineCap = "round";
      g.strokeStyle = col;
      g.shadowColor = "#ff9a2e";
      g.shadowBlur = blur;
      g.stroke();
      g.shadowBlur = 0;
    };
    for (let k = 1; k <= NH; k++) {
      const own = harm[k - 1]!;
      if (own < 0.01) spoke(k, 0, 4, "rgba(255,179,71,.25)", 0);
      else spoke(k, own, 9, k === 1 ? "#ffd79a" : "#ffb347", 12);
      if (sidebands) spoke(k, sidebands[k - 1]!, 2.5, "rgba(255,248,235,.85)", 0);
    }
    g.font = "700 12px 'Saira Condensed', sans-serif";
    g.fillStyle = "rgba(255,196,107,.6)";
    g.textAlign = "center";
    for (const k of [1, 2, 4, 8, 16, 32]) {
      const a = (k - 0.5) * seg - Math.PI / 2;
      g.fillText(String(k), o + 50 * Math.cos(a), o + 50 * Math.sin(a) + 4);
    }
    gloss(g);
  };
  const drawStrip = () => {
    const g = sg;
    g.clearRect(0, 0, STRIP.w, STRIP.h);
    g.strokeStyle = "rgba(255,179,71,.18)";
    g.setLineDash([2, 4]);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(8, 18);
    g.lineTo(240, 18);
    g.stroke();
    g.setLineDash([]);
    const line = (pts: Float32Array) => {
      g.beginPath();
      for (let i = 0; i <= NP; i++) {
        const x = 8 + (i / NP) * 232;
        const y = 18 - 14 * pts[i % NP]!;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
    };
    line(wave);
    g.strokeStyle = "#ffc46b";
    g.lineWidth = 1.6;
    g.lineJoin = "round";
    g.shadowColor = "#ff9a2e";
    g.shadowBlur = 8;
    g.stroke();
    g.shadowBlur = 0;
    if (played) {
      line(played);
      g.strokeStyle = "rgba(255,248,235,.7)";
      g.lineWidth = 1;
      g.stroke();
    }
  };
  const frame = () => {
    if (destroyed) return;
    raf = requestAnimationFrame(frame);
    drawDish();
    drawStrip();
    paintRing();
  };
  frame();

  // ---- notice ----
  listen(R_("noticeX"), "click", () => (R_("notice").hidden = true));

  const copyInto = (dst: Float32Array, src: ArrayLike<number>) => {
    const n = Math.min(dst.length, src.length);
    for (let i = 0; i < n; i++) dst[i] = src[i]!;
  };

  return {
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(handler as (p: never) => void);
      return () => void set.delete(handler as (p: never) => void);
    },
    getState(): ShellState {
      return {
        tool: S.tool,
        mode: S.mode,
        playing: S.playing,
        knobs: { ...S.knobs },
        faders: { ...S.faders },
        fmDepth: S.fmDepth,
        canUndo: S.canUndo,
        canRedo: S.canRedo,
      };
    },
    setWave(points) {
      copyInto(wave, points);
    },
    setPlayedWave(points) {
      if (!points) played = null;
      else copyInto((played ??= new Float32Array(NP)), points);
    },
    setHarmonics(amps) {
      copyInto(harm, amps);
    },
    setSidebands(amps) {
      if (!amps) sidebands = null;
      else copyInto((sidebands ??= new Float32Array(NH)), amps);
    },
    setRing(steps, cur) {
      ring = Array.from({ length: NSTEPS }, (_, i) => ({ heard: steps[i]?.heard ?? 0, pending: steps[i]?.pending ?? 0 }));
      current = cur;
    },
    setKeys(keys) {
      sounding = keys;
    },
    setPlaying(b) {
      S.playing = b;
      paintPlay();
    },
    setKnob(name, value, label) {
      S.knobs[name] = clamp(value, 0, 1);
      if (label === undefined) delete S.knobLabel[name];
      else S.knobLabel[name] = label;
      paintKnob(knobUi.find((u) => u.c.k === name)!);
    },
    setFader(name, value, label) {
      S.faders[name] = clamp(value, 0, 1);
      if (label === undefined) delete S.faderLabel[name];
      else S.faderLabel[name] = label;
      const ui = faderUi.find((u) => u.f.k === name);
      if (ui) paintFader(ui);
    },
    setFmRatio(label) {
      R_("fmr").textContent = label;
    },
    setFmDepth(v) {
      S.fmDepth = clamp(v, 0, 1);
      paintFm();
    },
    setPreset(name) {
      R_("pname").textContent = name;
    },
    setUndoRedo(canUndo, canRedo) {
      S.canUndo = canUndo;
      S.canRedo = canRedo;
      paintUndo();
    },
    setTool(t) {
      S.tool = t;
      paintTool();
    },
    setMode(m) {
      S.mode = m;
      paintMode();
    },
    setStatus(text) {
      R_("status").textContent = text ?? idle;
    },
    showNotice(kind: NoticeKind, text: string) {
      R_("notice").hidden = !text;
      R_("notice").dataset.kind = kind;
      R_("noticeText").textContent = text;
    },
    clearNotice() {
      R_("notice").hidden = true;
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      disposers.forEach((d) => d());
      root.innerHTML = "";
    },
  };
}
