import { toNormalized } from "@audiorective/core";
import { SPECS, formatValue, type ModuleType, type ParamDef } from "../modules/specs";

/**
 * Panel markup, copied from the design canvas (Main.dc.html / App.dc.html): same classes, same nesting, same sizes.
 * What the design leaves static gets a data attribute: data-p on a control, data-j on a jack, data-led on a light.
 * Knob positions are not written here; `refreshControl` sets them from the patch.
 */
const screw = (pos: string) => `<i class="screw" style="${pos}"></i>`;
const SCREWS2 = screw("left: 8px; top: 8px;") + screw("right: 8px; bottom: 8px;");
const SCREWS4 = screw("left: 8px; top: 8px;") + screw("right: 8px; top: 8px;") + screw("left: 8px; bottom: 8px;") + screw("right: 8px; bottom: 8px;");
const head = (type: ModuleType) => `<div class="hd"><span class="title">${SPECS[type].title}</span><span class="sub">${SPECS[type].sub}</span></div>`;

const knob = (id: string, size: "k-xl" | "k-l" | "k-m" | "k-s", label: string, cap = "", labelAbove = false) =>
  `<div class="c">${labelAbove ? `<span class="lbl">${label}</span>` : ""}<div class="knob ${size}" data-p="${id}" tabindex="0"><div class="cap${cap ? " " + cap : ""}"></div></div>${labelAbove ? "" : `<span class="lbl">${label}</span>`}</div>`;
const trim = (id: string, label: string) =>
  `<div style="display: flex; gap: 12px; align-items: center;"><div class="trim" data-p="${id}" tabindex="0"></div><span class="lbl">${label}</span></div>`;
const trimCol = (id: string, label: string) =>
  `<div class="c"><div class="trim" data-p="${id}" tabindex="0"></div><span class="lbl">${label}</span></div>`;
const jack = (id: string, label: string, poly = false) =>
  `<div class="c"><span class="lbl">${label}</span><div class="jack${poly ? " poly" : ""}" data-j="${id}"></div></div>`;
const sw = (id: string) => `<div class="sw" data-p="${id}" role="switch" tabindex="0"></div>`;
const readout = (id: string, size: number, text: string, w: number, h = 52) =>
  `<div class="screen" style="width: ${w}px; height: ${h}px; margin-top: 4px; display: flex; align-items: center; justify-content: center; position: relative; overflow: hidden;"><span class="readout" data-screen="${id}" style="font-size: ${size}px;">${text}</span></div>`;
const scopeGrid = () => {
  const v = [32, 64, 96, 128, 160, 192, 224]
    .map((x) => `<line x1="${x}" y1="8" x2="${x}" y2="162" stroke="rgba(255,255,255,.09)" stroke-width="1"/>`)
    .join("");
  const h = [28, 57, 85, 113, 142].map((y) => `<line x1="8" y1="${y}" x2="248" y2="${y}" stroke="rgba(255,255,255,.09)" stroke-width="1"/>`).join("");
  return v + h;
};
const led = (id: string) => `<i class="led off" data-led="${id}"></i>`;
const fader = (id: string, label: string) =>
  `<div class="c"><div class="slot" data-p="${id}" tabindex="0"><div class="knobcap"></div></div><span class="lbl">${label}</span></div>`;
const plate = (width: number, inner: string, extra = "display: flex; justify-content: center;") =>
  `<div class="plate" style="${extra} width: ${width}px;">${inner}</div>`;
const spacer = `<div style="flex: 1;"></div>`;

const BODY: Record<ModuleType, () => string> = {
  clock: () => `
    ${SCREWS2}${head("clock")}
    ${readout("tempo", 30, "120", 120)}
    ${knob("tempo", "k-l", "Tempo", "a")}
    <div style="display: flex; gap: 22px; align-items: flex-end;">
      <div class="c"><div class="btn" data-p="run" role="button" tabindex="0"></div><span class="lbl">Run</span></div>
      <div class="c"><i class="led off" data-led="clock:beat" style="margin: 9px 0 10px;"></i><span class="lbl">Beat</span></div>
    </div>
    ${spacer}
    <div style="display: flex; gap: 22px;">${jack("run", "Run")}${jack("reset", "Reset")}</div>
    <div class="plate" style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; width: 124px; justify-items: center;">${jack("x1", "&times;1")}${jack("x2", "&times;2")}${jack("d2", "&divide;2")}${jack("d4", "&divide;4")}</div>`,
  midicv: () => `
    ${SCREWS2}${head("midicv")}
    ${readout("voices", 26, "MONO", 176)}
    <div style="display: flex; gap: 26px; align-items: flex-end;">${knob("voices", "k-m", "Voices", "b")}${knob("glide", "k-m", "Glide")}</div>
    ${trim("bend", "Bend")}
    <div class="c"><div style="display: flex; gap: 10px;">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => led(`midicv:v${n}`)).join("")}</div><span class="lbl">Voices</span></div>
    ${spacer}
    <div class="plate" style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px 8px; width: 196px; justify-items: center;">${jack("voct", "V/Oct", true)}${jack("gate", "Gate", true)}${jack("vel", "Vel", true)}${jack("trig", "Trig", true)}${jack("bend", "Bend")}${jack("mod", "Mod")}${jack("cca", "CC A")}${jack("ccb", "CC B")}</div>`,
  lfo: () => `
    ${SCREWS2}${head("lfo")}
    <div style="margin-top: 8px;">${knob("rate", "k-l", "Rate", "b")}</div>
    <div style="display: flex; gap: 22px; align-items: flex-end;">${knob("level", "k-m", "Level")}${knob("phase", "k-m", "Phase")}</div>
    <div style="display: flex; gap: 10px; align-items: center;"><span class="lbl">Free</span>${sw("sync")}<span class="lbl">Sync</span>${led("lfo:led").replace('class="led off"', 'class="led off" style="margin-left: 10px;"')}</div>
    ${spacer}
    <div style="display: flex; gap: 14px;">${jack("rate", "Rate")}${jack("reset", "Reset")}${jack("clock", "Clock")}</div>
    <div class="plate" style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; width: 144px; justify-items: center;">${jack("sin", "Sin")}${jack("tri", "Tri")}${jack("saw", "Saw")}${jack("sqr", "Sqr")}</div>`,
  noise: () => `
    ${SCREWS2}${head("noise")}
    <div style="margin-top: 10px;">${knob("level", "k-l", "Level")}</div>
    ${knob("colour", "k-s", "Colour", "k")}
    ${spacer}
    <div class="plate" style="display: flex; flex-direction: column; gap: 10px; align-items: center; width: 84px;">${jack("white", "White")}${jack("pink", "Pink")}</div>`,
  mixer: () => `
    ${SCREWS2}${head("mixer")}
    <div style="display: flex; gap: 18px; margin-top: 10px;">${[1, 2, 3, 4].map((n) => `<div class="c">${knob(`ch${n}`, "k-s", String(n), n === 3 ? "a" : "")}${led(`mixer:ch${n}`)}</div>`).join("")}</div>
    ${knob("master", "k-l", "Master", "b")}
    ${spacer}
    <div style="display: flex; gap: 20px;">${jack("in1", "In 1")}${jack("in2", "In 2")}${jack("in3", "In 3")}${jack("in4", "In 4")}</div>
    ${plate(224, jack("mix", "Mix") + jack("inv", "Inv"), "display: flex; gap: 22px; justify-content: center;")}`,
  scope: () => `
    ${SCREWS4}${head("scope")}
    <div class="screen" style="width: 256px; height: 170px; margin-top: 4px; display: flex; align-items: center; justify-content: center; position: relative; overflow: hidden;"><svg viewBox="0 0 256 170" width="256" height="170" style="position:absolute;inset:0">${scopeGrid()}<path data-trace="a" d="M8,57 L248,57" fill="none" stroke="var(--screen-ink)" stroke-width="2" style="filter:drop-shadow(0 0 4px var(--screen-ink))"/><path data-trace="b" d="M8,125 L248,125" fill="none" stroke="var(--led)" stroke-width="2" style="filter:drop-shadow(0 0 4px var(--led))"/></svg></div>
    <div style="display: flex; gap: 20px; align-items: flex-end;">${knob("time", "k-m", "Time")}${knob("scalea", "k-m", "Scale A", "a")}${knob("scaleb", "k-m", "Scale B")}<div class="c"><div class="trim" data-p="trig" tabindex="0" style="margin-bottom: 9px;"></div><span class="lbl">Trig</span></div></div>
    ${spacer}
    <div style="display: flex; gap: 26px;">${jack("ina", "In A")}${jack("inb", "In B")}${jack("trig", "Trig")}</div>
    ${plate(264, jack("thrua", "Thru A") + jack("thrub", "Thru B"), "display: flex; gap: 26px; justify-content: center;")}`,
  seq: () => `
    ${SCREWS4}${head("seq")}
    <div style="display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px 18px; justify-items: center; margin-top: 6px;">
      ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => knob(`s${n}`, "k-s", String(n), n === 5 ? "a" : "")).join("")}
    </div>
    <div style="display: flex; gap: 25px; align-items: center;">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => led(`step:${n - 1}`)).join("")}</div>
    <div style="display: flex; gap: 34px; align-items: flex-end; margin-top: 8px;">
      ${knob("tempo", "k-l", "Clock")}
      <div class="c"><div class="btn" data-p="run" role="button" tabindex="0"></div><span class="lbl">Run</span></div>
      ${trimCol("length", "Length")}
    </div>
    ${spacer}
    <div style="display: flex; gap: 22px;">${jack("clock", "Clock")}${jack("reset", "Reset")}</div>
    ${plate(280, jack("cv", "CV") + jack("gate", "Gate") + jack("trig", "Trig") + jack("eoc", "EOC"), "display: flex; gap: 22px; justify-content: center;")}`,
  vco: () => `
    ${SCREWS2}${head("vco")}
    <div class="c" style="margin-top: 8px;">${knob("frequency", "k-xl", "Frequency").replace(/^<div class="c">|<\/div>$/g, "")}</div>
    <div style="display: flex; gap: 22px; align-items: flex-end;">${knob("fine", "k-m", "Fine")}${knob("fm", "k-m", "FM", "b")}</div>
    ${trim("pw", "PW")}
    ${spacer}
    <div style="display: flex; gap: 20px;">${jack("voct", "V/Oct")}${jack("fm", "FM")}${jack("pwm", "PWM")}</div>
    <div class="plate" style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; width: 164px; justify-items: center;">${jack("sin", "Sin")}${jack("tri", "Tri")}${jack("saw", "Saw")}${jack("sqr", "Sqr")}</div>`,
  vcf: () => `
    ${SCREWS2}${head("vcf")}
    <div class="c" style="margin-top: 8px;">${knob("cutoff", "k-xl", "Cutoff", "a").replace(/^<div class="c">|<\/div>$/g, "")}</div>
    <div style="display: flex; gap: 26px; align-items: flex-end;">${knob("reso", "k-m", "Reso")}${knob("drive", "k-m", "Drive")}</div>
    ${trim("cvamt", "CV Amt")}
    ${spacer}
    <div style="display: flex; gap: 22px;">${jack("in", "In")}${jack("cutoff", "Cutoff")}${jack("reso", "Reso")}</div>
    ${plate(184, jack("lp", "LP") + jack("bp", "BP") + jack("hp", "HP"), "display: flex; gap: 16px; justify-content: center;")}`,
  env: () => `
    ${SCREWS2}${head("env")}
    <div style="display: flex; gap: 14px; margin-top: 10px;">${fader("attack", "A")}${fader("decay", "D")}${fader("sustain", "S")}${fader("release", "R")}</div>
    <div style="display: flex; gap: 8px; align-items: center;">${led("env:active")}<span class="lbl">Active</span></div>
    ${spacer}
    <div style="display: flex; gap: 22px;">${jack("gate", "Gate")}${jack("retrig", "Retrig")}</div>
    ${plate(144, jack("env", "Env") + jack("inv", "Inv"), "display: flex; gap: 18px; justify-content: center;")}`,
  vca: () => `
    ${SCREWS2}${head("vca")}
    <div class="c" style="margin-top: 10px;">${knob("level", "k-l", "Level", "b").replace(/^<div class="c">|<\/div>$/g, "")}</div>
    ${knob("cv", "k-s", "CV", "k")}
    ${spacer}
    ${jack("cv", "CV")}${jack("in", "In")}
    ${plate(84, jack("out", "Out"))}`,
  echo: () => `
    ${SCREWS2}${head("echo")}
    <div class="screen" style="width: 156px; height: 62px; margin-top: 4px; display: flex; align-items: center; justify-content: center;"><span data-screen="echo" style="font-family: 'Barlow Semi Condensed', sans-serif; font-weight: 700; font-size: 30px; letter-spacing: .08em; color: var(--screen-ink); text-shadow: 0 0 8px var(--screen-ink);">270ms</span></div>
    ${knob("time", "k-l", "Time")}
    <div style="display: flex; gap: 22px; align-items: flex-end;">${knob("feedback", "k-m", "Feedback", "a")}${knob("mix", "k-m", "Mix")}</div>
    ${spacer}
    <div style="display: flex; gap: 22px;">${jack("in", "In")}${jack("time", "Time")}</div>
    ${plate(164, jack("outl", "Out L") + jack("outr", "Out R"), "display: flex; gap: 18px; justify-content: center;")}`,
  out: () => `
    ${SCREWS2}${head("out")}
    <div class="c" style="margin-top: 10px;">${knob("volume", "k-l", "Volume").replace(/^<div class="c">|<\/div>$/g, "")}</div>
    <div class="c"><div style="display: flex; flex-direction: column; gap: 7px; align-items: center;">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => led(`out:${n}`)).join("")}</div><span class="lbl">Level</span></div>
    ${spacer}
    ${jack("l", "L")}${jack("r", "R")}
    ${plate(84, jack("phones", "Phones"))}`,
};

/** the panel of one module, as the design draws it */
export function panelHtml(type: ModuleType, id: string): string {
  const s = SPECS[type];
  return `<section class="panel" data-m="${id}" data-type="${type}" style="width: ${s.width}px; background: var(--m${s.tint}, var(--panel));">${BODY[type]()}</section>`;
}

/** put one control at the position of its value (rotation for knobs and trims, slider top for faders) */
export function refreshControl(el: HTMLElement, def: ParamDef, value: number) {
  const n = Math.min(1, Math.max(0, toNormalized(def, value)));
  const text = formatValue(def, value);
  if (el.classList.contains("slot")) {
    (el.querySelector(".knobcap") as HTMLElement).style.top = `${Math.round((1 - n) * 134)}px`;
    el.setAttribute("aria-orientation", "vertical");
  } else if (el.classList.contains("sw")) {
    el.classList.toggle("dn", value >= 0.5);
    el.setAttribute("aria-checked", String(value >= 0.5));
  } else if (el.classList.contains("btn")) {
    el.style.filter = value >= 0.5 ? "" : "grayscale(1) brightness(.55)";
    el.setAttribute("aria-pressed", String(value >= 0.5));
  } else {
    const deg = -135 + 270 * n;
    const target = el.classList.contains("trim") ? el : (el.querySelector(".cap") as HTMLElement);
    target.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  }
  el.setAttribute("role", el.classList.contains("btn") ? "button" : el.classList.contains("sw") ? "switch" : "slider");
  el.setAttribute("aria-label", def.label);
  if (!el.classList.contains("btn") && !el.classList.contains("sw")) {
    el.setAttribute("aria-valuemin", "0");
    el.setAttribute("aria-valuemax", "100");
    el.setAttribute("aria-valuenow", String(Math.round(n * 100)));
  }
  el.setAttribute("aria-valuetext", text);
}
