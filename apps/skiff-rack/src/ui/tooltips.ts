import type { RackEngine } from "../engine/rack-engine";
import type { PatchStore } from "../patch/patch";
import { formatValue, SPECS, type ParamDef } from "../modules/specs";
import { V } from "../engine/signal";
import { viewPrefs } from "./view-prefs";
import { LIMIT_DB } from "../engine/modules";

/**
 * The tooltips of the rack, in the one style of App.dc.html (`.tip`): a dark label next to what is under the pointer, with the live value in bold.
 *  - a knob: its name, value and unit, its range, how far a CV cable moves it, the MIDI controller that drives it;
 *  - a jack: its name and direction, what is connected, how many voices the cable carries, the signal peak now;
 *  - a light: what it shows and its state (the OUT lights say the level each one stands for, and what the limiter is doing);
 *  - a module title: how much of the render thread the module uses.
 * They are rebuilt every frame, so a value shows while it is dragged. `viewPrefs.tooltips` switches them all off.
 */
type Target =
  | { kind: "knob"; el: HTMLElement; module: string; def: ParamDef }
  | { kind: "jack"; el: HTMLElement; module: string; jack: string }
  | { kind: "led"; el: HTMLElement; module: string; key: string }
  | { kind: "title"; el: HTMLElement; module: string };

const DBFS = (x: number) => (x > 1e-5 ? `${(20 * Math.log10(x)).toFixed(1)} dBFS` : "silent");
const OUT_STEPS = [0.9, 0.7, 0.5, 0.35, 0.22, 0.12, 0.06, 0.02];

export class Tooltips {
  private readonly el: HTMLElement;
  private target: Target | null = null;
  private sticky: Target | null = null;
  private last = "";

  constructor(
    stage: HTMLElement,
    private readonly store: PatchStore,
    private readonly engine: RackEngine,
    private readonly hooks: {
      /** text about the CV on a knob (null when its jack has no cable) */
      cv(moduleId: string, def: ParamDef, el: HTMLElement): string | null;
      /** a drag or a popup is busy: show nothing */
      busy(): boolean;
    },
  ) {
    this.el = document.createElement("div");
    this.el.className = "tip";
    this.el.style.cssText = "position: fixed; display: none; z-index: 24; pointer-events: none; white-space: normal; max-width: 340px;";
    document.body.append(this.el);
    // the cable layer lies over the jacks (a plugged cable ends right on its jack), so look through everything under the pointer
    stage.addEventListener("pointermove", (e) => (this.target = this.under(e)));
    stage.addEventListener("pointerleave", () => (this.target = null));
    // a knob being dragged keeps its tooltip (the pointer leaves the knob but the value is what you are watching)
    stage.addEventListener("pointerdown", (e) => {
      const t = this.under(e);
      this.sticky = t?.kind === "knob" ? t : null;
    });
    document.addEventListener("pointerup", () => (this.sticky = null));
  }

  private under(e: PointerEvent): Target | null {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const t = this.pick(el as HTMLElement);
      if (t) return t;
    }
    return null;
  }

  private pick(from: HTMLElement | null): Target | null {
    const panel = from?.closest<HTMLElement>(".panel");
    const module = panel?.dataset.m;
    if (!from || !panel || !module) return null;
    const m = this.store.module(module);
    if (!m) return null;
    const knob = from.closest<HTMLElement>("[data-p]");
    if (knob) {
      const def = SPECS[m.type].params.find((d) => d.id === knob.dataset.p);
      return def ? { kind: "knob", el: knob, module, def } : null;
    }
    const jack = from.closest<HTMLElement>(".jack");
    if (jack?.dataset.j) return { kind: "jack", el: jack, module, jack: jack.dataset.j };
    const led = from.closest<HTMLElement>("[data-led]");
    if (led?.dataset.led) return { kind: "led", el: led, module, key: led.dataset.led };
    const title = from.closest<HTMLElement>(".hd");
    if (title) return { kind: "title", el: title, module };
    return null;
  }

  /** call once per animation frame */
  frame() {
    const t = this.sticky ?? this.target;
    if (!viewPrefs.tooltips || !t || !t.el.isConnected || this.hooks.busy()) return this.hide();
    const html = this.text(t);
    if (!html) return this.hide();
    if (html !== this.last) {
      this.el.innerHTML = html;
      this.last = html;
    }
    this.el.style.display = "block";
    const b = t.el.getBoundingClientRect();
    const w = this.el.offsetWidth;
    const right = b.right + 14 + w <= innerWidth - 8;
    this.el.style.left = `${right ? b.right + 14 : Math.max(8, b.left - 14 - w)}px`;
    this.el.style.top = `${Math.max(8, Math.min(innerHeight - this.el.offsetHeight - 8, b.top + b.height / 2 - 14))}px`;
  }
  private hide() {
    if (this.el.style.display !== "none") this.el.style.display = "none";
    this.last = "";
  }
  /** the text of the tooltip a target would show now (also what the checks read) */
  text(t: Target): string {
    switch (t.kind) {
      case "knob":
        return this.knob(t);
      case "jack":
        return this.jack(t);
      case "led":
        return this.led(t);
      case "title":
        return this.title(t);
    }
  }
  /** the text for whatever is at `el`, ignoring the setting (for checks) */
  textFor(el: HTMLElement): string {
    const t = this.pick(el);
    return t ? this.text(t) : "";
  }

  private knob(t: Extract<Target, { kind: "knob" }>): string {
    const { def, module } = t;
    const spec = SPECS[this.store.module(module)!.type];
    const v = this.store.value(module, def.id);
    const parts = [`${def.label} <b>${formatValue(def, v)}</b>`];
    if (def.unit !== "bool") parts.push(`${formatValue(def, def.min)} to ${formatValue(def, def.max)}${def.curve === "log" ? ", log" : ""}`);
    if (def.cv) {
      const jack = spec.jacks.find((j) => j.id === def.cv!.jack);
      parts.push(this.hooks.cv(module, def, t.el) ?? `CV: ${jack?.label ?? def.cv.jack} jack, no cable`);
    }
    const b = this.store.binding(module, def.id);
    if (b) parts.push(`MIDI CC ${b.cc}`);
    if (def.unit !== "bool" && Math.abs(v - def.default) > 1e-9) parts.push(`default ${formatValue(def, def.default)}`);
    return parts.join(" &middot; ");
  }

  private jack(t: Extract<Target, { kind: "jack" }>): string {
    const spec = SPECS[this.store.module(t.module)!.type];
    const def = spec.jacks.find((j) => j.id === t.jack)!;
    const name = (ref: { module: string; jack: string }) => {
      const s = SPECS[this.store.module(ref.module)!.type];
      return `${s.title} ${s.jacks.find((j) => j.id === ref.jack)?.label ?? ref.jack}`;
    };
    const parts = [`<b>${spec.title} ${def.label}</b> ${def.dir === "in" ? "input" : "output"}`];
    const cables = this.store.patch.cables.filter(
      (c) => (def.dir === "in" ? c.to : c.from).module === t.module && (def.dir === "in" ? c.to : c.from).jack === t.jack,
    );
    if (!cables.length) parts.push("nothing patched");
    else {
      const others = cables.map((c) => name(def.dir === "in" ? c.from : c.to));
      parts.push(`${def.dir === "in" ? "from" : "to"} ${others.join(", ")}`);
    }
    const voices = cables.length
      ? Math.max(...cables.map((c) => this.engine.cableVoices(c)))
      : def.dir === "out" && def.voices
        ? this.engine.voicesOf(t.module)
        : 1;
    parts.push(def.voices || voices > 1 ? `${voices} voice${voices > 1 ? "s" : ""}${def.poly ? " (polyphonic)" : ""}` : "mono");
    if (def.dir === "out" && this.engine.running) {
      const mod = this.engine.modules.get(t.module);
      const pk = mod ? mod.level(t.jack) / V : 0;
      parts.push(pk > 0.005 ? `peak ${pk.toFixed(1)} V${voices > 1 ? " (voices summed)" : ""}` : "no signal");
    }
    return parts.join(" &middot; ");
  }

  private led(t: Extract<Target, { kind: "led" }>): string {
    const on = !t.el.classList.contains("off");
    const state = on ? "<b>lit</b>" : "dark";
    const [group, rest = ""] = t.key.split(":");
    const type = this.store.module(t.module)!.type;
    const title = SPECS[type].title;
    if (group === "step") return `${title} step ${Number(rest) + 1} light &middot; ${state} while step ${Number(rest) + 1} is playing`;
    if (t.key === "env:active") return `${title} Active light &middot; ${state} while the envelope is running (gate high, or still releasing)`;
    if (t.key === "lfo:led") return `${title} rate light &middot; ${state}, follows the wave: lit while it is above zero`;
    if (t.key === "clock:beat")
      return `${title} Beat light &middot; ${state}, blinks on every beat of the global clock (${Math.round(this.store.patch.settings.tempo)} BPM)`;
    if (group === "midicv") {
      const v = Number(rest.slice(1));
      const n = this.engine.voicesOf(t.module);
      return `${title} voice ${v} light &middot; ${state} while a note holds voice ${v}${v > n ? ` (the Voices knob is ${n}, so this voice is unused)` : ""}`;
    }
    if (group === "mixer") return `${title} channel ${rest.slice(2)} light &middot; ${state} while signal reaches that channel (above 0.05 V)`;
    if (group === "out") {
      const k = Number(rest);
      const mod = [...this.engine.modules.values()].find((m) => "limiter" in m) as undefined | { peak(): number; reduction(): number };
      const peak = mod && this.engine.running ? mod.peak() : 0;
      const red = mod ? mod.reduction() : 0;
      return (
        `${title} level light ${k} of 8 &middot; ${state}, lights when the output peak passes ${DBFS(OUT_STEPS[k - 1]!)}` +
        ` &middot; peak now <b>${DBFS(peak)}</b> (after the limiter, ceiling ${LIMIT_DB} dBFS) &middot; limiter ${red < -0.05 ? `<b>${red.toFixed(1)} dB</b>` : "not reducing"}`
      );
    }
    return `${title} light ${t.key} &middot; ${state}`;
  }

  private title(t: Extract<Target, { kind: "title" }>): string {
    const m = this.store.module(t.module)!;
    const spec = SPECS[m.type];
    const mod = this.engine.modules.get(t.module);
    if (!mod) return "";
    const voices = this.engine.voicesOf(t.module);
    const c = mod.cpu();
    const cpu =
      c.ms > 0
        ? `CPU <b>${(c.load * 100).toFixed(1)}%</b> of the render budget (${(c.ms * 1000).toFixed(0)} &micro;s per 128-sample block)`
        : "CPU: no worklet to time (built-in nodes only)";
    return `<b>${spec.title}</b> &middot; ${spec.blurb} &middot; ${voices > 1 ? `${voices} voices` : "1 voice"} &middot; ${cpu}`;
  }
}
