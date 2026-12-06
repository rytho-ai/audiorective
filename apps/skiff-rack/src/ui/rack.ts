import type { PatchStore, CableData, JackRef } from "../patch/patch";
import { fromNormalized, toNormalized } from "@audiorective/core";
import { SPECS, formatValue, type ParamDef } from "../modules/specs";
import { openKnobMenu } from "./knob-menu";
import { panelHtml, refreshControl } from "./panels";
import type { RackEngine } from "../engine/rack-engine";
import type { Player } from "../play/player";
import { Tooltips } from "./tooltips";
import { SeqModule, EnvModule, ClockModule, LfoModule, MidiCvModule, ScopeModule, type ScopeFrame } from "../engine/modules";
import { cableStyle, onCableStyle } from "./cable-style";
import { closePop, openPop, popOpen } from "./menus";
import { openModuleBrowser } from "./browser";
import { CABLE_COLORS } from "../patch/patch";
import type { ModuleType } from "../modules/specs";

const NS = "http://www.w3.org/2000/svg";

/** the design's cable: sagging bezier, shadow, edge, colour, shine, and a plug at each end */
function sagPath(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const sag = (24 + dist * 0.42) * (1.25 - cableStyle.tension);
  return `M${a.x.toFixed(1)},${a.y.toFixed(1)} C${a.x.toFixed(1)},${(a.y + sag).toFixed(1)} ${b.x.toFixed(1)},${(b.y + sag).toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
}
const plug = (p: { x: number; y: number }, col: string) =>
  `<circle cx="${p.x + 2}" cy="${p.y + 4}" r="12" fill="rgba(0,0,0,.4)"/><circle cx="${p.x}" cy="${p.y}" r="11.5" fill="#18181a" stroke="#000" stroke-width="1"/><circle cx="${p.x}" cy="${p.y}" r="8.5" fill="${col}" stroke="rgba(0,0,0,.55)" stroke-width=".8"/><circle cx="${p.x - 2.5}" cy="${p.y - 3}" r="3.6" fill="rgba(255,255,255,.35)"/>`;
const cableSvg = (d: string, col: string, a: { x: number; y: number }, b: { x: number; y: number } | null, extra = "") =>
  `<path class="cast" d="${d}" transform="translate(4,10)"/><path class="edge" d="${d}"/><path class="vis" d="${d}" stroke="${col}"/><path class="lvl" d="${d}" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity="0"/><path class="shine" d="${d}" transform="translate(-1.3,-1.3)"/>${plug(a, col)}${b ? plug(b, col) : ""}${extra}`;

export class RackView {
  readonly stage: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly status: HTMLElement;
  private selected: string | null = null;
  /** a cable being dragged: `anchor` stays put, the other end follows the pointer */
  private drag: null | {
    pointer: number;
    anchor: JackRef;
    anchorEl: HTMLElement;
    /** direction of the anchor jack; the pointer end looks for the opposite one */
    dir: "in" | "out";
    /** a plugged cable picked up by one end (it keeps its id, colour and the other end) */
    moving?: CableData;
    end: { x: number; y: number };
    /** the jack under the pointer, with the verdict on it */
    over: HTMLElement | null;
  } = null;
  /** a module being dragged by its panel */
  private mdrag: null | {
    pointer: number;
    id: string;
    panel: HTMLElement;
    x0: number;
    y0: number;
    dx: number;
    dy: number;
    active: boolean;
    holder?: HTMLElement;
    target: { row: number; slot: number };
  } = null;
  private locked = (() => {
    try {
      return localStorage.getItem("rack:locked") === "1";
    } catch {
      return false;
    }
  })();
  private hover: string | null = null;
  private clipboard: { type: ModuleType; values: Record<string, number> } | null = null;
  private level = new Map<string, number>();
  private readonly tip: HTMLElement;
  private statusTimer = 0;
  private leds = new Map<string, HTMLElement>();
  private cleanups: Array<() => void> = [];
  /** the rings of knobs whose CV jack has a cable, drawn over the panels (see `ringFrame`) */
  private readonly ringSvg: SVGSVGElement;
  private rings: Array<{ moduleId: string; def: ParamDef; el: HTMLElement; path: SVGPathElement; lo: number; hi: number }> = [];
  private tips!: Tooltips;
  private scopes = new Map<string, { frame: ScopeFrame | null; drawn: ScopeFrame | null; a: SVGPathElement; b: SVGPathElement }>();
  private mixers: string[] = [];
  private player: Player | null = null;

  constructor(
    private readonly area: HTMLElement,
    private readonly store: PatchStore,
    private readonly engine: RackEngine,
  ) {
    this.stage = document.createElement("div");
    this.stage.id = "stage";
    this.stage.style.cssText = "position: relative; min-width: 100%; min-height: 100%;";
    this.svg = document.createElementNS(NS, "svg") as SVGSVGElement;
    this.svg.style.cssText = "position: absolute; left: 0; top: 0; pointer-events: none; overflow: visible;";
    this.ringSvg = document.createElementNS(NS, "svg") as SVGSVGElement;
    this.ringSvg.style.cssText = "position: absolute; left: 0; top: 0; pointer-events: none; overflow: visible;";
    this.status = document.createElement("div");
    this.status.className = "tip";
    this.status.style.cssText = "position: fixed; left: 24px; bottom: 16px; display: none; z-index: 5; max-width: 560px; white-space: normal;";
    this.area.append(this.stage, this.status);
    this.stage.append(this.ringSvg, this.svg);
    this.render();
    store.subscribe((cmd) => {
      if (cmd.type === "setValue") {
        this.refreshValue(cmd.module, cmd.param);
        if (cmd.param === "cca" || cmd.param === "ccb") this.refreshJackTitles(cmd.module);
      } else if (cmd.type === "setMidiBinding") this.refreshValue(cmd.module, cmd.param);
      else if (cmd.type === "setSetting") this.refreshGlobals();
      else if (cmd.type === "setCableColor" || cmd.type === "connect" || cmd.type === "disconnect" || cmd.type === "clearCables") this.drawCables();
      else {
        this.render();
      }
    });
    this.tip = document.createElement("div");
    this.tip.className = "tip";
    this.tip.style.cssText = "position: fixed; display: none; z-index: 25; pointer-events: none; white-space: normal; max-width: 320px;";
    document.body.append(this.tip);
    this.tips = new Tooltips(this.stage, store, engine, {
      cv: (moduleId, def, el) => this.cvText(moduleId, def, el),
      busy: () => !!this.drag || !!this.mdrag || popOpen(),
    });
    this.stage.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    this.stage.addEventListener("pointermove", (e) => this.onPointerMove(e));
    this.stage.addEventListener("pointerup", (e) => this.endDrag(e, false));
    this.stage.addEventListener("pointercancel", (e) => this.endDrag(e, true));
    this.stage.addEventListener("pointerover", (e) => {
      this.hover = (e.target as HTMLElement).closest<HTMLElement>(".panel")?.dataset.m ?? null;
    });
    this.stage.addEventListener("pointerleave", () => (this.hover = null));
    this.area.addEventListener("contextmenu", (e) => this.onContextMenu(e));
    document.addEventListener("keydown", (e) => this.onKey(e));
    document.addEventListener("click", (e) => {
      if (this.selected && !(e.target as HTMLElement).closest(".cable, .pop")) this.select(null);
    });
    window.addEventListener("resize", () => this.drawCables());
    this.area.addEventListener("scroll", () => this.drawCables());
    document.fonts?.ready.then(() => this.drawCables());
    onCableStyle(() => this.applyStyle());
    engine.onVoices(() => this.drawCables());
    this.applyStyle();
    requestAnimationFrame(() => this.frame());
  }

  /** the engine built new modules (a new sample rate): draw the panels against them */
  rebuild() {
    this.render();
  }
  /** the player that MIDI learn and the CC jack menus talk to */
  setPlayer(p: Player) {
    this.player = p;
  }
  /** a knob that follows a MIDI controller carries a small mark and says which in its tooltip */
  private markBinding(el: HTMLElement, moduleId: string, param: string) {
    const b = this.store.binding(moduleId, param);
    el.classList.toggle("midi-bound", !!b);
    if (b) {
      el.dataset.cc = String(b.cc);
    } else delete el.dataset.cc;
  }

  /* ---------- view settings ---------- */
  get isLocked() {
    return this.locked;
  }
  setLocked(on: boolean) {
    this.locked = on;
    try {
      localStorage.setItem("rack:locked", on ? "1" : "0");
    } catch {
      /* storage can be blocked */
    }
    this.say(on ? "Module positions locked: panels cannot be dragged. Adding, deleting and patching still work." : "Module positions unlocked.");
    for (const el of this.stage.querySelectorAll<HTMLElement>(".panel")) el.style.cursor = on ? "" : "grab";
  }
  private applyStyle() {
    this.svg.style.opacity = String(cableStyle.opacity);
    this.drawCables();
  }

  /* ---------- keys and menus ---------- */
  private typing(e: Event) {
    return !!(e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]");
  }
  private onKey(e: KeyboardEvent) {
    if (this.typing(e)) return;
    const t = e.target as HTMLElement;
    if (e.key === "Escape") {
      this.select(null);
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && this.selected && !t.closest?.("[role=slider]")) {
      this.store.dispatch({ type: "disconnect", id: this.selected });
      this.selected = null;
      closePop();
      e.preventDefault();
      return;
    }
    if (e.key === "Delete" && this.hover) {
      this.deleteModule(this.hover);
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === "c" || e.key === "v")) {
      if (e.key === "c") {
        const id = this.hover ?? (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>(".panel")?.dataset.m;
        if (id) {
          this.copyModule(id);
          e.preventDefault();
        }
      } else {
        this.paste();
        e.preventDefault();
      }
      return;
    }
    // Enter has one meaning: it opens the module browser, unless a button, link or field has the focus: then it presses that, as usual.
    // (Clicking a toolbar button with the mouse lets go of its focus again, so Enter after a click opens the browser.)
    if (
      e.key === "Enter" &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !t.closest?.("button, [role=button], [role=switch], a, input, textarea, select, .pop")
    ) {
      this.openBrowser();
      e.preventDefault();
    }
  }
  private onContextMenu(e: MouseEvent) {
    const t = e.target as HTMLElement;
    e.preventDefault();
    const ctl = t.closest<HTMLElement>(".knob, .trim, .slot");
    if (ctl) return this.knobMenu(ctl, e.clientX, e.clientY);
    const jack = t.closest<HTMLElement>(".jack");
    if (jack && (jack.dataset.j === "cca" || jack.dataset.j === "ccb") && jack.dataset.m && this.store.module(jack.dataset.m)?.type === "midicv")
      return this.ccMenu(jack, e.clientX, e.clientY);
    if (t.closest(".btn, .sw, .jack")) return; // nothing to show for a button or another jack
    const panel = t.closest<HTMLElement>(".panel");
    if (panel) this.moduleMenu(panel.dataset.m!, e.clientX, e.clientY);
    else this.openBrowser();
  }
  openBrowser() {
    this.select(null);
    openModuleBrowser((type) => this.addModule(type));
  }
  addModule(type: ModuleType) {
    const r = this.store.dispatch({ type: "addModule", moduleType: type });
    if (!r.ok) return this.say(r.why ?? "That module cannot be added.", 6000);
    const m = this.store.module(r.id!)!;
    this.say(`${SPECS[type].title} added in the first free space: row ${m.row + 1}, position ${m.slot + 1}.`);
    this.reveal(m.id);
  }
  /** scroll the case so a module is on screen */
  private reveal(id: string) {
    this.stage.querySelector(`[data-m="${id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.drawCables();
  }
  deleteModule(id: string) {
    const m = this.store.module(id);
    if (!m) return;
    const cables = this.store.patch.cables.filter((c) => c.from.module === id || c.to.module === id).length;
    this.store.dispatch({ type: "removeModule", id });
    this.hover = null;
    this.say(`${SPECS[m.type].title} deleted${cables ? ` with its ${cables} cable${cables > 1 ? "s" : ""}` : ""}.`);
  }
  copyModule(id: string) {
    const m = this.store.module(id);
    if (!m) return;
    this.clipboard = { type: m.type, values: { ...m.values } };
    this.say(`${SPECS[m.type].title} copied with its settings. Ctrl V pastes it into the first free space.`);
  }
  paste() {
    if (!this.clipboard) return this.say("Nothing to paste: hover a module and press Ctrl C first.");
    const r = this.store.dispatch({ type: "addModule", moduleType: this.clipboard.type, values: this.clipboard.values });
    if (!r.ok) return this.say(r.why ?? "That module cannot be pasted.", 6000);
    const m = this.store.module(r.id!)!;
    this.say(`${SPECS[m.type].title} pasted with its settings: row ${m.row + 1}, position ${m.slot + 1}. Cables are not copied.`);
    this.reveal(m.id);
  }
  /** the title of the CC A and CC B jacks follows the controller number chosen on them */
  private refreshJackTitles(moduleId: string) {
    for (const j of ["cca", "ccb"]) {
      const el = this.jackEl({ module: moduleId, jack: j });
      if (el)
        el.setAttribute(
          "aria-label",
          `MIDI\u00b7CV ${SPECS.midicv.jacks.find((d) => d.id === j)!.label} (output): follows CC ${Math.round(this.store.value(moduleId, j))}. Right-click to choose the number.`,
        );
    }
  }
  /** right-click on CC A or CC B: choose which controller number the jack follows (typed, or learned from a controller) */
  private ccMenu(jack: HTMLElement, x: number, y: number) {
    const id = jack.dataset.m!,
      param = jack.dataset.j!;
    const def = SPECS.midicv.params.find((d) => d.id === param)!;
    const menu = document.createElement("div");
    menu.id = "cc-menu";
    menu.style.width = "236px";
    const label = SPECS.midicv.jacks.find((d) => d.id === param)!.label;
    const HINT = "A controller number from 0 to 127. Enter sets it. The mod wheel (CC 1) has the Mod jack.";
    menu.innerHTML = `
      <div style="padding: 6px 6px 8px; display: flex; flex-direction: column; gap: 7px;">
        <span class="cap2">MIDI&middot;CV &middot; ${label}</span>
        <div class="field focus"><input id="cc-in" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-label="${label} controller number" style="flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; color: inherit;" /><span class="mute">CC</span></div>
        <span id="cc-hint" class="mute" style="font-size: 12px; font-weight: 500; line-height: 1.35;">${HINT}</span>
      </div>
      <div class="rule"></div>
      <div class="mi${this.player ? "" : " mute"}" id="cc-learn" data-act="learn" role="menuitem"><span>MIDI learn</span><span class="kbd" id="cc-learn-k"></span></div>`;
    const close = openPop(menu, { x: x + 10, y: y - 20 }, () => this.player?.cancelLearn());
    const input = menu.querySelector<HTMLInputElement>("#cc-in")!;
    const hint = menu.querySelector<HTMLElement>("#cc-hint")!;
    input.value = String(Math.round(this.store.value(id, param)));
    input.focus();
    input.select();
    const apply = (n: number) => this.store.dispatch({ type: "setValue", module: id, param, value: n });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key !== "Enter") return;
      e.preventDefault();
      const n = Number(input.value.trim());
      if (!Number.isInteger(n) || n < def.min || n > def.max) {
        hint.textContent = "Type a whole number from 0 to 127.";
        hint.style.color = "var(--ui-acc)";
        return;
      }
      apply(n);
      close();
      this.say(`${label} follows CC ${n}.`);
    });
    menu.addEventListener("click", (e) => {
      if (!(e.target as HTMLElement).closest("[data-act=learn]") || !this.player) return;
      menu.querySelector<HTMLElement>("#cc-learn")!.classList.add("on");
      menu.querySelector<HTMLElement>("#cc-learn-k")!.textContent = "move a control";
      void this.player.learn(id, param, false).then((b) => {
        if (!b) return;
        apply(b.cc);
        input.value = String(b.cc);
        menu.querySelector<HTMLElement>("#cc-learn")!.classList.remove("on");
        menu.querySelector<HTMLElement>("#cc-learn-k")!.textContent = `CC ${b.cc}`;
        this.say(`${label} follows CC ${b.cc}.`);
      });
    });
  }
  private moduleMenu(id: string, x: number, y: number) {
    const m = this.store.module(id);
    if (!m) return;
    const menu = document.createElement("div");
    menu.id = "module-menu";
    menu.style.width = "220px";
    menu.innerHTML = `
      <div style="padding: 6px 10px 4px;"><span class="cap2">${SPECS[m.type].title} &middot; row ${m.row + 1}, position ${m.slot + 1}</span></div>
      <div class="rule"></div>
      <div class="mi" data-act="copy"><span>Copy</span><span class="kbd">Ctrl C</span></div>
      <div class="mi${this.clipboard ? "" : " mute"}" data-act="paste"><span>Paste</span><span class="kbd">Ctrl V</span></div>
      <div class="rule"></div>
      <div class="mi" data-act="delete"><span>Delete</span><span class="kbd">Delete</span></div>`;
    menu.addEventListener("click", (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (!act) return;
      closePop();
      if (act === "copy") this.copyModule(id);
      else if (act === "paste") this.paste();
      else this.deleteModule(id);
    });
    openPop(menu, { x, y });
  }
  private cableMenu(c: CableData, x: number, y: number) {
    const label = (r: JackRef) => {
      const mod = this.store.module(r.module);
      const spec = mod && SPECS[mod.type];
      return `${spec?.title} ${spec?.jacks.find((j) => j.id === r.jack)?.label}`;
    };
    const menu = document.createElement("div");
    menu.id = "cable-menu";
    menu.style.width = "214px";
    menu.innerHTML = `
      <div style="padding: 6px 6px 8px; display: flex; flex-direction: column; gap: 8px;"><span class="cap2">Cable &middot; ${label(c.from)} to ${label(c.to)}</span>
        <div style="display: flex; gap: 8px;">${CABLE_COLORS.map((col) => `<i class="sw6${col === c.color ? " on" : ""}" data-color="${col}" style="background: ${col}; cursor: pointer;"></i>`).join("")}</div></div>
      <div class="rule"></div>
      <div class="mi" data-act="unplug"><span>Unplug</span><span class="kbd">Delete</span></div>`;
    menu.addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      const col = t.closest<HTMLElement>("[data-color]")?.dataset.color;
      if (col) {
        this.store.dispatch({ type: "setCableColor", id: c.id, color: col });
        closePop();
      } else if (t.closest("[data-act=unplug]")) {
        closePop();
        this.store.dispatch({ type: "disconnect", id: c.id });
        this.selected = null;
      }
    });
    openPop(menu, { x: x + 8, y: y + 8 }, () => this.select(null));
  }

  say(text: string, ms = 4200) {
    this.status.textContent = text;
    this.status.style.display = "block";
    clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => (this.status.style.display = "none"), ms);
  }

  /* ---------- panels ---------- */
  private render() {
    for (const c of this.cleanups) c();
    this.cleanups = [];
    this.leds.clear();
    this.rings = [];
    this.ringSvg.replaceChildren();
    this.scopes.clear();
    this.mixers = [];
    this.stage.querySelector(".case")?.remove();
    const rows = Array.from({ length: this.store.rowCount }, (_, r) => this.store.row(r));
    const caseEl = document.createElement("div");
    caseEl.className = "case";
    caseEl.style.cssText = "position: absolute; left: 18px; top: 22px;";
    caseEl.innerHTML = rows
      .map(
        (mods, r) =>
          `${r ? '<div style="height: 10px;"></div>' : ""}<div class="rail"></div><div style="display: flex; box-shadow: 0 0 0 1px #000; min-height: 600px; min-width: 120px;" data-row="${r}">${mods.map((m) => panelHtml(m.type, m.id)).join("")}</div><div class="rail lo"></div>`,
      )
      .join("");
    this.stage.prepend(caseEl);
    for (const m of this.store.patch.modules) {
      const panel = caseEl.querySelector(`[data-m="${m.id}"]`) as HTMLElement;
      this.wireModule(panel, m.id, m.type);
      if (!this.locked) panel.style.cursor = "grab";
    }
    this.drawCables();
  }

  private wireModule(panel: HTMLElement, id: string, type: keyof typeof SPECS) {
    const spec = SPECS[type];
    for (const el of panel.querySelectorAll<HTMLElement>("[data-p]")) {
      const def = spec.params.find((d) => d.id === el.dataset.p)!;
      refreshControl(el, def, this.store.value(id, def.id));
      this.markBinding(el, id, def.id);
      this.wireControl(el, id, def);
      if (def.cv) this.addRing(id, def, el);
    }
    this.refreshScreens(panel, id, type);
    for (const j of panel.querySelectorAll<HTMLElement>(".jack")) {
      const def = spec.jacks.find((d) => d.id === j.dataset.j)!;
      j.dataset.dir = def.dir;
      j.dataset.m = id;
      j.setAttribute("aria-label", `${spec.title} ${def.label} (${def.dir === "in" ? "input" : "output"})`); // the words come from the tooltip, see tooltips.ts
    }
    if (type === "midicv") this.refreshJackTitles(id);
    for (const l of panel.querySelectorAll<HTMLElement>("[data-led]")) this.leds.set(`${id}/${l.dataset.led}`, l);
    const proc = this.engine.modules.get(id);
    if (proc instanceof SeqModule) this.cleanups.push(proc.cells.step.subscribe((s) => this.setSeqLed(id, s), { immediate: true }));
    if (proc instanceof EnvModule) this.cleanups.push(proc.cells.active.subscribe((a) => this.led(`${id}/env:active`, a), { immediate: true }));
    if (proc instanceof LfoModule) this.cleanups.push(proc.cells.led.subscribe((a) => this.led(`${id}/lfo:led`, a), { immediate: true }));
    if (proc instanceof ClockModule) {
      let off = 0;
      this.cleanups.push(
        proc.cells.beat.subscribe((b) => {
          // the Beat light blinks on every beat of the clock
          this.led(`${id}/clock:beat`, b >= 0);
          clearTimeout(off);
          off = window.setTimeout(() => this.led(`${id}/clock:beat`, false), 110);
        }),
        () => clearTimeout(off),
      );
    }
    if (proc instanceof MidiCvModule)
      this.cleanups.push(
        proc.cells.held.subscribe((mask) => [1, 2, 3, 4, 5, 6, 7, 8].forEach((v) => this.led(`${id}/midicv:v${v}`, ((mask >> (v - 1)) & 1) === 1)), {
          immediate: true,
        }),
      );
    if (proc instanceof ScopeModule) {
      const entry = {
        frame: null as ScopeFrame | null,
        drawn: null as ScopeFrame | null,
        a: panel.querySelector<SVGPathElement>("[data-trace=a]")!,
        b: panel.querySelector<SVGPathElement>("[data-trace=b]")!,
      };
      this.scopes.set(id, entry);
      this.cleanups.push(proc.cells.frame.subscribe((f) => (entry.frame = f), { immediate: true }));
    }
    if (type === "mixer") this.mixers.push(id);
  }

  /** text on the panel screens that follows a value: the CLOCK tempo, the MIDI·CV voice count, the ECHO time */
  private refreshScreens(panel: HTMLElement, id: string, type: keyof typeof SPECS) {
    const set = (key: string, text: string) => {
      const el = panel.querySelector<HTMLElement>(`[data-screen="${key}"]`);
      if (el) el.textContent = text;
    };
    if (type === "echo") set("echo", `${Math.round(this.store.value(id, "time") * 1000)}ms`);
    if (type === "clock") set("tempo", String(Math.round(this.store.patch.settings.tempo)));
    if (type === "midicv") {
      const n = Math.round(this.store.value(id, "voices"));
      set("voices", n <= 1 ? "MONO" : `POLY ${n}`);
    }
  }

  private setSeqLed(id: string, step: number) {
    for (let i = 0; i < 8; i++) this.led(`${id}/step:${i}`, i === step);
  }
  private led(key: string, on: boolean) {
    const el = this.leds.get(key);
    if (el && el.classList.contains("off") === on) el.classList.toggle("off", !on);
  }

  private refreshValue(moduleId: string, param: string) {
    const m = this.store.module(moduleId);
    const panel = this.stage.querySelector<HTMLElement>(`[data-m="${moduleId}"]`);
    if (!m || !panel) return;
    const def = SPECS[m.type].params.find((d) => d.id === param)!;
    const el = panel.querySelector<HTMLElement>(`[data-p="${param}"]`);
    if (el) {
      refreshControl(el, def, this.store.value(moduleId, param));
      this.markBinding(el, moduleId, param);
    }
    this.refreshScreens(panel, moduleId, m.type);
  }
  /** a setting of the global clock changed: every control and screen that shows it follows */
  private refreshGlobals() {
    for (const m of this.store.patch.modules) {
      const panel = this.stage.querySelector<HTMLElement>(`[data-m="${m.id}"]`);
      if (!panel) continue;
      for (const d of SPECS[m.type].params) {
        if (!d.global) continue;
        const el = panel.querySelector<HTMLElement>(`[data-p="${d.id}"]`);
        if (el) refreshControl(el, d, this.store.value(m.id, d.id));
      }
      this.refreshScreens(panel, m.id, m.type);
    }
  }

  /* ---------- knobs ---------- */
  private wireControl(el: HTMLElement, moduleId: string, def: ParamDef) {
    const set = (v: number) => {
      if (v !== this.store.value(moduleId, def.id)) this.store.dispatch({ type: "setValue", module: moduleId, param: def.id, value: v });
    };
    const cur = () => this.store.value(moduleId, def.id);
    if (el.classList.contains("btn") || el.classList.contains("sw")) {
      const flip = () => set(cur() >= 0.5 ? 0 : 1);
      el.addEventListener("click", (e) => {
        flip();
        if (e.detail > 0) el.blur(); // a mouse click leaves no focus behind, so Enter afterwards still means "open the module browser"
      });
      el.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), flip()));
      return;
    }
    const range = el.classList.contains("slot") ? 134 : 160;
    // one keyboard or wheel notch: a step of a stepped knob, 2 % of the travel otherwise; Ctrl is a tenth of it, Shift five times
    const notch = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      if (def.step) return 1 / Math.max(1, (def.max - def.min) / def.step);
      return 0.02 * (e.ctrlKey || e.metaKey ? 0.1 : e.shiftKey ? 5 : 1);
    };
    let last = 0,
      n = 0;
    // the drag follows the pointer on the document, not through pointer capture alone: capture is a hint here, the gesture works without it
    const move = (e: PointerEvent) => {
      // Ctrl: fine (a tenth of the travel per pixel), Shift: coarse (four times). The change is added up pixel by pixel, so the key can be pressed or released mid-drag.
      const gain = e.ctrlKey || e.metaKey ? 0.1 : e.shiftKey ? 4 : 1;
      n = Math.min(1, Math.max(0, n + ((last - e.clientY) / range) * gain));
      last = e.clientY;
      set(fromNormalized(def, n));
      this.say(`${def.label}: ${el.getAttribute("aria-valuetext")}`, 1400);
    };
    const up = () => {
      this.store.history.hold(false); // the drag was one undo step
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* a synthetic pointer cannot be captured; the document listeners below carry the drag */
      }
      last = e.clientY;
      n = toNormalized(def, cur());
      e.preventDefault();
      e.stopPropagation();
      el.focus();
      up();
      this.store.history.hold(true);
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
      document.addEventListener("pointercancel", up);
    });
    el.addEventListener("dblclick", () => set(def.default));
    el.addEventListener("keydown", (e) => {
      const d = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
      if (d) {
        set(fromNormalized(def, toNormalized(def, cur()) + d * notch(e)));
        e.preventDefault();
      }
    });
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault(); // also stops Ctrl+wheel from zooming the page
        // Shift turns a mouse wheel sideways in some browsers: take whichever axis moved
        const dy = e.deltaY || e.deltaX;
        set(fromNormalized(def, toNormalized(def, cur()) - Math.sign(dy) * notch(e)));
        this.say(`${def.label}: ${el.getAttribute("aria-valuetext")}`, 1400);
      },
      { passive: false },
    );
  }

  /** right-click on a knob: the knob menu with value entry (see ui/knob-menu.ts) */
  private knobMenu(el: HTMLElement, x: number, y: number) {
    const moduleId = el.closest<HTMLElement>(".panel")!.dataset.m!;
    const m = this.store.module(moduleId)!;
    const def = SPECS[m.type].params.find((d) => d.id === el.dataset.p)!;
    this.select(null);
    openKnobMenu({
      at: { x: x + 10, y: y - 20 },
      moduleType: m.type,
      def,
      value: this.store.value(moduleId, def.id),
      set: (v) => this.store.dispatch({ type: "setValue", module: moduleId, param: def.id, value: v }),
      say: (t) => this.say(t),
      midi: this.player
        ? {
            binding: () => {
              const b = this.store.binding(moduleId, def.id);
              return b ? { cc: b.cc, channel: b.channel } : null;
            },
            learn: () => this.player!.learn(moduleId, def.id),
            cancel: () => this.player?.cancelLearn(),
            forget: () => this.store.dispatch({ type: "setMidiBinding", module: moduleId, param: def.id, binding: null }),
          }
        : undefined,
    });
  }

  /* ---------- CV rings ---------- */
  private addRing(moduleId: string, def: ParamDef, el: HTMLElement) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "var(--led)");
    path.setAttribute("stroke-width", "4");
    path.setAttribute("stroke-linecap", "round");
    path.style.filter = "drop-shadow(0 0 4px var(--led))";
    path.style.display = "none";
    this.ringSvg.append(path);
    this.rings.push({ moduleId, def, el, path, lo: 0, hi: 0 });
  }
  /**
   * Once per frame: for each knob whose CV jack has a cable, read what the cable carried over the last ~21 ms (an analyser on the jack),
   * run it through the same arithmetic as the DSP, and draw the arc from the lowest to the highest knob position it reached. The ends hold
   * the extremes and fall back toward the knob over a few frames, so a slow LFO sweep shows its whole span.
   */
  private ringFrame(live: boolean) {
    const sb = this.stage.getBoundingClientRect();
    for (const r of this.rings) {
      const span = live ? this.engine.cvSpan(r.moduleId, r.def) : null;
      if (!span) {
        r.path.style.display = "none";
        continue;
      }
      const base = toNormalized(r.def, span.base);
      const lo = toNormalized(r.def, span.lo),
        hi = toNormalized(r.def, span.hi);
      r.lo = Math.min(lo, r.lo + (base - r.lo) * 0.08, base);
      r.hi = Math.max(hi, r.hi - (r.hi - base) * 0.08, base);
      const b = r.el.getBoundingClientRect();
      const cx = b.left - sb.left + b.width / 2,
        cy = b.top - sb.top + b.height / 2,
        rad = (r.el.classList.contains("trim") ? 17 : b.width / 2) + 8;
      const deg = (n: number) => ((-135 + 270 * n) * Math.PI) / 180;
      const a0 = deg(r.lo),
        a1 = Math.max(deg(r.hi), a0 + 0.035); // a dot at least
      const p = (a: number) => `${(cx + rad * Math.sin(a)).toFixed(1)},${(cy - rad * Math.cos(a)).toFixed(1)}`;
      r.path.setAttribute("d", `M${p(a0)} A${rad},${rad} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`);
      r.path.style.display = "";
    }
  }

  /** how far the CV on a knob's jack moves it right now (the line of the design's tooltip), or null when no cable is on that jack */
  private cvText(moduleId: string, def: ParamDef, el: HTMLElement): string | null {
    const ring = this.rings.find((r) => r.el === el);
    if (!ring || ring.path.style.display === "none") return null;
    const span = this.engine.cvSpan(moduleId, def);
    if (!span) return null;
    const f = (v: number) => formatValue(def, v);
    const up = ring.hi > toNormalized(def, span.base) + 0.004,
      down = ring.lo < toNormalized(def, span.base) - 0.004;
    const hiV = fromNormUnstepped(def, ring.hi),
      loV = fromNormUnstepped(def, ring.lo);
    return up && down
      ? `CV moves it from ${f(loV)} to ${f(hiV)}`
      : up
        ? `CV moves it up to ${f(hiV)}`
        : down
          ? `CV moves it down to ${f(loV)}`
          : "CV is not moving it";
  }

  /* ---------- the scope screens ---------- */
  private scopeFrame() {
    for (const s of this.scopes.values()) {
      if (!s.frame || s.frame === s.drawn) continue;
      s.drawn = s.frame;
      const scaleOf = (key: "scalea" | "scaleb") => {
        for (const [id, sc] of this.scopes) if (sc === s) return this.store.value(id, key);
        return 1;
      };
      s.a.setAttribute("d", tracePath(s.frame.a, 57, scaleOf("scalea")));
      s.b.setAttribute("d", tracePath(s.frame.b, 125, scaleOf("scaleb")));
    }
  }

  /* ---------- cables ---------- */
  private jackEl(ref: JackRef): HTMLElement | null {
    return this.stage.querySelector(`.jack[data-m="${ref.module}"][data-j="${ref.jack}"]`);
  }
  private centre(el: HTMLElement) {
    const a = el.getBoundingClientRect(),
      b = this.stage.getBoundingClientRect();
    return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2 };
  }
  private cableEls = new Map<string, { lvl: SVGPathElement; from: JackRef }>();
  private drawCables() {
    const w = this.stage.scrollWidth,
      h = this.stage.scrollHeight;
    this.svg.setAttribute("width", String(w));
    this.svg.setAttribute("height", String(h));
    let html = "";
    for (const c of this.store.patch.cables) {
      if (this.drag?.moving?.id === c.id) continue; // lifted: it is drawn following the pointer
      const fe = this.jackEl(c.from),
        te = this.jackEl(c.to);
      if (!fe || !te) continue;
      const a = this.centre(fe),
        b = this.centre(te),
        d = sagPath(a, b);
      html += `<g class="cable${this.engine.cableVoices(c) > 1 ? " polyc" : ""}${this.selected === c.id ? " sel" : ""}" data-c="${c.id}">${cableSvg(d, c.color, a, b)}<path class="hit" d="${d}" fill="none" stroke="transparent" stroke-width="16" style="pointer-events: stroke; cursor: pointer;"/></g>`;
    }
    this.svg.innerHTML = html;
    this.cableEls.clear();
    for (const g of this.svg.querySelectorAll<SVGGElement>("g.cable")) {
      const c = this.store.patch.cables.find((x) => x.id === g.dataset.c)!;
      this.cableEls.set(c.id, { lvl: g.querySelector<SVGPathElement>(".lvl")!, from: c.from });
      g.querySelector(".hit")!.addEventListener("click", (e) => {
        e.stopPropagation();
        this.select(c.id);
        this.cableMenu(c, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
      });
    }
    if (this.drag) this.drawTemp();
  }
  private select(id: string | null) {
    if (this.selected === id) return;
    this.selected = id;
    if (!id) closePop();
    this.drawCables();
  }

  private jackAt(e: PointerEvent): HTMLElement | null {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const j = (el as HTMLElement).closest?.(".jack");
      if (j) return j as HTMLElement;
    }
    return null;
  }
  private refOf(el: HTMLElement): JackRef {
    return { module: el.dataset.m!, jack: el.dataset.j! };
  }
  private jackName(r: JackRef) {
    const m = this.store.module(r.module);
    const spec = m && SPECS[m.type];
    return `${spec?.title} ${spec?.jacks.find((j) => j.id === r.jack)?.label}`;
  }

  private onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    closePop();
    const t = e.target as HTMLElement;
    if (t.closest(".knob, .trim, .slot, .btn")) return;
    const j = this.jackAt(e);
    // a press on a cable's body (not on a jack's face) is a click on the cable: its menu opens on click
    if (t.closest(".hit") && j) {
      const r = j.getBoundingClientRect();
      if (Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) > r.width * 0.55) return;
    }
    if (!j) return this.startModuleDrag(e);
    const ref = this.refOf(j),
      dir = j.dataset.dir as "in" | "out";
    // a plugged jack lets go of its newest cable by the pointer; Ctrl starts a further cable instead (several cables can share a jack)
    const here = this.store.patch.cables.filter(
      (c) => (dir === "in" ? c.to : c.from).module === ref.module && (dir === "in" ? c.to : c.from).jack === ref.jack,
    );
    const moving = e.ctrlKey || e.metaKey ? undefined : here[here.length - 1];
    if (moving) {
      const anchor = dir === "in" ? moving.from : moving.to;
      this.drag = {
        pointer: e.pointerId,
        anchor,
        anchorEl: this.jackEl(anchor)!,
        dir: dir === "in" ? "out" : "in",
        moving,
        end: this.centre(j),
        over: null,
      };
    } else {
      this.drag = { pointer: e.pointerId, anchor: ref, anchorEl: j, dir, end: this.centre(j), over: null };
    }
    this.select(null);
    this.stage.setPointerCapture(e.pointerId);
    this.markTargets();
    this.drawCables();
    this.onPointerMove(e);
    e.preventDefault();
  }
  /** the verdict on dropping the dragged cable's free end on this jack */
  private verdict(j: HTMLElement): { ok: boolean; why: string } {
    const d = this.drag!;
    const wantDir = d.dir === "out" ? "in" : "out";
    if (j.dataset.dir !== wantDir)
      return { ok: false, why: d.dir === "out" ? "Drop on an input. Outputs are dimmed." : "Drop on an output. Inputs are dimmed." };
    const ref = this.refOf(j);
    const r = d.dir === "out" ? this.store.checkConnect(d.anchor, ref, d.moving?.id) : this.store.checkConnect(ref, d.anchor, d.moving?.id);
    return { ok: r.ok, why: r.why ?? "" };
  }
  /** grey every jack the cable cannot go to (wrong direction or refused); the reason shows next to the pointer */
  private markTargets() {
    for (const j of this.stage.querySelectorAll<HTMLElement>(".jack")) {
      const bad = !!this.drag && !this.verdict(j).ok;
      j.classList.toggle("dim", bad);
      j.classList.remove("target");
    }
  }
  private showTip(x: number, y: number, text: string) {
    this.tip.textContent = text;
    this.tip.style.display = "block";
    this.tip.style.left = `${Math.min(x + 16, innerWidth - 340)}px`;
    this.tip.style.top = `${y + 18}px`;
  }
  private onPointerMove(e: PointerEvent) {
    if (this.mdrag && e.pointerId === this.mdrag.pointer) return this.moveModuleDrag(e);
    if (!this.drag || e.pointerId !== this.drag.pointer) return;
    const b = this.stage.getBoundingClientRect();
    this.drag.end = { x: e.clientX - b.left, y: e.clientY - b.top };
    for (const j of this.stage.querySelectorAll(".jack.target")) j.classList.remove("target");
    const t = this.jackAt(e);
    this.drag.over = t;
    let text = this.drag.dir === "out" ? "Drop on an input. Outputs are dimmed." : "Drop on an output. Inputs are dimmed.";
    if (t && t !== this.drag.anchorEl) {
      const v = this.verdict(t);
      if (v.ok) {
        t.classList.add("target");
        text =
          this.drag.dir === "out" ? `Release to plug into ${this.jackName(this.refOf(t))}.` : `Release to plug from ${this.jackName(this.refOf(t))}.`;
      } else text = v.why;
    } else if (!t && this.drag.moving) text = "Release on empty space to unplug this cable.";
    this.showTip(e.clientX, e.clientY, text);
    this.drawTemp();
  }
  private drawTemp() {
    this.svg.querySelector(".temp")?.remove();
    if (!this.drag) return;
    const a = this.centre(this.drag.anchorEl);
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "cable temp");
    g.innerHTML = cableSvg(sagPath(a, this.drag.end), this.drag.moving?.color ?? "#e9c21a", a, this.drag.end);
    this.svg.append(g);
  }
  private endDrag(e: PointerEvent, cancelled: boolean) {
    if (this.mdrag && e.pointerId === this.mdrag.pointer) return this.endModuleDrag(cancelled);
    if (!this.drag || e.pointerId !== this.drag.pointer) return;
    const d = this.drag;
    this.drag = null;
    this.tip.style.display = "none";
    for (const j of this.stage.querySelectorAll(".jack")) j.classList.remove("dim", "target");
    const t = cancelled ? null : this.jackAt(e);
    if (!t) {
      // empty space: a plugged cable comes out, a new one is dropped
      if (d.moving && !cancelled) {
        this.store.dispatch({ type: "disconnect", id: d.moving.id });
        this.say("Cable unplugged: it was dropped on empty space.");
      } else this.drawCables();
      return;
    }
    if (t === d.anchorEl) return this.drawCables();
    this.drag = d; // the verdict reads the drag
    const v = this.verdict(t);
    this.drag = null;
    if (!v.ok) {
      this.say(v.why, 7000);
      return this.drawCables(); // a lifted cable goes back where it was
    }
    const here = this.refOf(t);
    const [from, to] = d.dir === "out" ? [d.anchor, here] : [here, d.anchor];
    const r = d.moving ? this.store.dispatch({ type: "moveCable", id: d.moving.id, from, to }) : this.store.dispatch({ type: "connect", from, to });
    if (!r.ok) this.say(r.why ?? "That cable cannot be made.", 7000);
    else if (!d.moving) {
      const stacked = this.store.patch.cables.filter((c) => c.from.module === from.module && c.from.jack === from.jack).length;
      if (stacked > 1) this.say(`${this.jackName(from)} now feeds ${stacked} cables.`);
    }
    this.drawCables();
  }

  /* ---------- dragging a module ---------- */
  private startModuleDrag(e: PointerEvent) {
    const panel = (e.target as HTMLElement).closest<HTMLElement>(".panel");
    if (!panel || (e.target as HTMLElement).closest(".screen")) return;
    const r = panel.getBoundingClientRect();
    this.mdrag = {
      pointer: e.pointerId,
      id: panel.dataset.m!,
      panel,
      x0: e.clientX,
      y0: e.clientY,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
      active: false,
      target: { row: this.store.module(panel.dataset.m!)!.row, slot: this.store.module(panel.dataset.m!)!.slot },
    };
    // no pointer capture yet: a plain click on the panel (or on a cable above it) must still reach its own target
  }
  private moveModuleDrag(e: PointerEvent) {
    const d = this.mdrag!;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
      if (this.locked) {
        this.say("Module positions are locked. Unlock them with the lock button in the toolbar to move panels.");
        this.mdrag = null;
        return;
      }
      d.active = true;
      this.stage.setPointerCapture(e.pointerId);
      const r = d.panel.getBoundingClientRect();
      const holder = document.createElement("div");
      holder.style.cssText = `flex: none; width: ${r.width}px; box-sizing: border-box; background: rgba(0,0,0,.22); box-shadow: inset 0 0 0 2px var(--ui-acc);`;
      d.panel.before(holder);
      d.holder = holder;
      d.panel.style.cssText += `; position: fixed; z-index: 15; width: ${r.width}px; height: ${r.height}px; margin: 0; opacity: .94; pointer-events: none; cursor: grabbing; box-shadow: 0 18px 34px rgba(0,0,0,.5);`;
    }
    d.panel.style.left = `${e.clientX - d.dx}px`;
    d.panel.style.top = `${e.clientY - d.dy}px`;
    // which row is under the pointer, and which place in it: the holder moves there and the neighbours are pushed aside
    const rows = [...this.stage.querySelectorAll<HTMLElement>("[data-row]")];
    let row = 0,
      best = Infinity;
    rows.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const dist = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
      if (dist < best) ((best = dist), (row = i));
    });
    const rowEl = rows[row]!;
    const others = [...rowEl.querySelectorAll<HTMLElement>(":scope > .panel")].filter((x) => x !== d.panel);
    const centre = e.clientX - d.dx + d.panel.getBoundingClientRect().width / 2;
    const slot = others.filter((p) => {
      const r = p.getBoundingClientRect();
      return r.left + r.width / 2 < centre;
    }).length;
    d.target = { row, slot };
    rowEl.insertBefore(d.holder!, others[slot] ?? null);
    this.drawCables();
  }
  private endModuleDrag(cancelled: boolean) {
    const d = this.mdrag!;
    this.mdrag = null;
    if (!d.active) return;
    const m = this.store.module(d.id)!;
    const moved = d.target.row !== m.row || d.target.slot !== m.slot;
    if (cancelled || !moved) {
      this.render();
      return;
    }
    const r = this.store.dispatch({ type: "moveModule", id: d.id, row: d.target.row, slot: d.target.slot });
    if (!r.ok) {
      this.say(r.why ?? "That module cannot go there.", 6000);
      this.render();
    } else this.say(`${SPECS[m.type].title} moved to row ${d.target.row + 1}, position ${this.store.module(d.id)!.slot + 1}.`);
  }

  /* ---------- lights that follow real signals ---------- */
  private frame() {
    const live = this.engine.running;
    const pk = live ? this.engine.outPeak() : 0;
    const outId = this.store.patch.modules.find((m) => m.type === "out")?.id;
    if (outId) [0.9, 0.7, 0.5, 0.35, 0.22, 0.12, 0.06, 0.02].forEach((th, i) => this.led(`${outId}/out:${i + 1}`, pk > th));
    // cable level: a bright core on every cable that carries signal (peak at its output jack, with a short fall-off)
    for (const [id, c] of this.cableEls) {
      const mod = this.engine.modules.get(c.from.module);
      const raw = live && cableStyle.level && mod ? mod.level(c.from.jack) : 0;
      const prev = this.level.get(id) ?? 0;
      const v = Math.max(Math.min(1, raw * 0.8), prev * 0.88);
      this.level.set(id, v);
      c.lvl.setAttribute("opacity", (v < 0.02 ? 0 : Math.sqrt(v) * 0.95).toFixed(2));
    }
    for (const id of this.mixers) {
      const m = live ? this.engine.modules.get(id)?.meters() : null;
      for (const ch of ["ch1", "ch2", "ch3", "ch4"]) this.led(`${id}/mixer:${ch}`, !!m && (m[ch] ?? 0) > 0.01);
    }
    this.ringFrame(live);
    this.tips.frame();
    this.scopeFrame();
    requestAnimationFrame(() => this.frame());
  }
}

/** the knob value at a normalised position, without snapping to the step (the ring's ends are ranges, not settings) */
function fromNormUnstepped(def: ParamDef, n: number): number {
  return fromNormalized({ min: def.min, max: def.max, scale: def.scale }, n);
}

/**
 * A SCOPE trace: the captured samples drawn across the 240 px of the screen (x 8..248) around a baseline (y), 28 px for 5 V times the scale.
 * Up to 480 samples every sample is a point; beyond that each pixel column draws the lowest and highest sample it covers, so nothing is skipped.
 */
function tracePath(samples: Float32Array, base: number, scale: number): string {
  const n = samples.length;
  const y = (v: number) => (base - Math.max(-1.05, Math.min(1.05, v * scale)) * 28).toFixed(1);
  if (n <= 480) {
    let d = "";
    for (let i = 0; i < n; i++) d += `${i ? "L" : "M"}${(8 + (240 * i) / Math.max(1, n - 1)).toFixed(1)},${y(samples[i]!)}`;
    return d;
  }
  let d = "";
  for (let c = 0; c < 240; c++) {
    const i0 = Math.floor((c * n) / 240),
      i1 = Math.max(i0 + 1, Math.floor(((c + 1) * n) / 240));
    let lo = Infinity,
      hi = -Infinity;
    for (let i = i0; i < i1; i++) {
      const v = samples[i]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    d += `${c ? "L" : "M"}${8 + c},${y(hi)}L${8 + c},${y(lo)}`;
  }
  return d;
}
