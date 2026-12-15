import type { Ctx } from "./ctx";
import { el } from "./dom";
import { AMP, PEDALS, micPosition, type PedalType } from "./defs";
import { makeKnob } from "./knob";

export const isLit = (ctx: Ctx, id: string): boolean => ctx.state.leds[id] ?? ctx.state.on[id] ?? false;

export function pedalEl(ctx: Ctx, id: string, big: boolean): HTMLElement {
  const { state } = ctx;
  const d = PEDALS[id as PedalType];
  const p = el("div", `pedal ${state.on[id] ? "on" : "off"}${isLit(ctx, id) ? " lit" : ""}${!big && state.sel === id ? " sel" : ""}`);
  p.dataset.k = id;
  p.style.setProperty("--c", d.color);
  p.style.setProperty("--ink", d.ink);
  (
    [
      [".08", ".05", 20],
      [".08", "auto", -40],
      ["auto", ".05", 70],
      ["auto", "auto", 10],
    ] as const
  ).forEach(([t, l, r]) => {
    const s = el("i", "screw");
    s.style.setProperty("--r", r + "deg");
    if (t !== "auto") s.style.top = `calc(var(--w) * ${t} * .9)`;
    else s.style.bottom = "calc(var(--w) * .07)";
    if (l !== "auto") s.style.left = "calc(var(--w) * .07)";
    else s.style.right = "calc(var(--w) * .07)";
    p.append(s);
  });

  const ks = el("div", "knobs");
  d.knobs.forEach((spec, i) => {
    ks.append(
      makeKnob(ctx, {
        spec,
        style: d.knobStyle,
        get: () => state.knobs[id]![i]!,
        set: (v) => {
          state.knobs[id]![i] = v;
          ctx.emitKnob(id, spec, v);
          ctx.renderReadout();
        },
      }),
    );
  });

  const stomp = el("button", "stomp") as HTMLButtonElement;
  stomp.setAttribute("aria-label", `${d.name} bypass switch`);
  stomp.addEventListener("pointerdown", (e) => e.stopPropagation());
  stomp.addEventListener("click", (e) => {
    e.stopPropagation();
    const prev = state.on[id]!;
    state.on[id] = !prev;
    ctx.render();
    ctx.toast(`${d.name} ${state.on[id] ? "on" : "off"}`);
    ctx.emit("bypass", { id, type: d.type, on: !prev, bypassed: prev }, () => {
      state.on[id] = prev;
      ctx.render();
    });
  });
  p.append(
    ks,
    el("i", "led"),
    el("div", "label", `<span class="nm" style="${d.type_css}">${d.en}</span>`),
    stomp,
    el("i", "jack in"),
    el("i", "jack out"),
  );
  return p;
}

export function ampEl(ctx: Ctx, big: boolean): HTMLElement {
  const { state } = ctx;
  const s = el("div", `ampstack${!big && state.sel === "amp" ? " sel" : ""}`);
  s.dataset.k = "amp";
  const head = el("div", "head");
  const face = el("div", "face");
  head.append(el("i", "handle"), face, el("i", "ampin"));
  face.append(el("div", "brand", "Duo<small>50</small>"), el("i", `pilot${state.leds["amp"] === false ? " dim" : ""}`));
  AMP.knobs.forEach((spec, i) =>
    face.append(
      makeKnob(ctx, {
        spec,
        style: "dark",
        get: () => state.amp[i]!,
        set: (v) => {
          state.amp[i] = v;
          ctx.emitKnob("amp", spec, v);
          ctx.renderReadout();
        },
      }),
    ),
  );
  for (const c of ["tl", "tr", "bl", "br"]) head.append(el("i", "corner " + c));

  const cab = el("div", "cab");
  const grille = el("div", "grille", `<span class="badge">2 × 12</span><i class="cone" style="left:6%"></i><i class="cone" style="left:52%"></i>`);
  cab.append(grille);
  for (const c of ["tl", "tr", "bl", "br"]) cab.append(el("i", "corner " + c));
  s.append(head, cab);

  if (big) {
    const mic = el("i", "mic");
    mic.setAttribute("aria-label", "Microphone position");
    const place = () => {
      mic.style.left = state.mic.x * 100 + "%";
      mic.style.top = state.mic.y * 100 + "%";
    };
    place();
    grille.append(mic);
    mic.addEventListener("pointerdown", (e) => mic.setPointerCapture(e.pointerId));
    mic.addEventListener("pointermove", (e) => {
      if (!mic.hasPointerCapture(e.pointerId)) return;
      const r = grille.getBoundingClientRect();
      state.mic = {
        x: Math.max(0.04, Math.min(0.96, (e.clientX - r.left) / r.width)),
        y: Math.max(0.06, Math.min(0.94, (e.clientY - r.top) / r.height)),
      };
      place();
      ctx.renderReadout();
      ctx.emit("mic", { position: micPosition(state.mic.x, state.mic.y), x: state.mic.x, y: state.mic.y });
    });
  }
  return s;
}
