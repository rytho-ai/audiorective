import type { Ctx } from "./ctx";
import { el } from "./dom";
import { formatKnob, type KnobSpec } from "./defs";

interface KnobOpts {
  spec: KnobSpec;
  style: string;
  get: () => number;
  set: (norm: number) => void;
  persistent?: boolean;
}

/** A vertical-drag knob: 160 px = full range, double-click resets to the default, arrow keys nudge. */
export function makeKnob(ctx: Ctx, { spec, style, get, set, persistent }: KnobOpts): HTMLElement {
  const w = el("div", `knob ${style}`);
  const kw = el("div", "kw");
  const cap = el("div", "cap2");
  const kl = el("div", "kl", spec.legend);
  const kv = el("div", "kv");
  cap.tabIndex = 0;
  cap.setAttribute("role", "slider");
  cap.setAttribute("aria-label", spec.legend);
  cap.setAttribute("aria-valuemin", "0");
  cap.setAttribute("aria-valuemax", "1");
  kw.append(el("i", "ticks"), cap);
  w.append(kw, kl, kv);

  const paint = () => {
    const v = get();
    cap.style.setProperty("--rot", `${-135 + v * 270}deg`);
    cap.setAttribute("aria-valuenow", v.toFixed(3));
    kv.textContent = formatKnob(spec, v);
  };
  paint();
  ctx.registerKnob(paint, !!persistent);

  const apply = (v: number) => {
    v = Math.max(0, Math.min(1, v));
    if (v === get()) return;
    set(v);
    ctx.repaintKnobs();
  };
  let y0 = 0;
  let v0 = 0;
  cap.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    cap.setPointerCapture(e.pointerId);
    y0 = e.clientY;
    v0 = get();
  });
  cap.addEventListener("pointermove", (e) => {
    if (cap.hasPointerCapture(e.pointerId)) apply(v0 + (y0 - e.clientY) / 160);
  });
  cap.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    apply(spec.def);
  });
  cap.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? 0.01 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -0.01 : 0;
    if (!d) return;
    e.preventDefault();
    apply(get() + (e.shiftKey ? d * 10 : d));
  });
  return w;
}
