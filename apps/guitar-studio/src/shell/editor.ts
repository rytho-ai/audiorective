import { movePedal, removePedal } from "./chain";
import { AMP, PEDALS, formatKnob, micPosition, type PedalType } from "./defs";
import type { Ctx } from "./ctx";
import { $, el } from "./dom";
import { ampEl, pedalEl } from "./gear";

export function renderEditor(ctx: Ctx): void {
  const { state } = ctx;
  const ed = $("#rig-editor", ctx.root);
  ed.innerHTML = "";
  const id = state.sel;
  if (id === "amp") {
    const big = el("div", "big");
    big.append(ampEl(ctx, true));
    ed.append(big);
    ed.append(
      el(
        "div",
        "info",
        `<h2><span class="en" style="font: italic 800 24px Fraunces">Duo 50</span><span class="zh">Amp head + 2×12 Cab</span> <span class="state on">Always on</span></h2><p>The last stop in the chain. Five knobs shape the amp. Move the orange mic toward the center for brightness or the edge for a warmer sound.</p><div class="readout" id="rig-readout"></div>`,
      ),
    );
    renderReadout(ctx);
    return;
  }
  if (!id || !state.chain.some((x) => x.id === id)) {
    ed.append(el("div", "info", "<h2>Select gear</h2><p>Click a pedal or amp above to edit it here.</p>"));
    return;
  }
  const d = PEDALS[id as PedalType];
  const big = el("div", "big");
  big.append(pedalEl(ctx, id, true));
  ed.append(big);
  const ix = state.chain.findIndex((x) => x.id === id);
  const info = el(
    "div",
    "info",
    `<h2><span class="en" style="${d.type_css.replace(/calc\(var\(--w\) \* [.0-9]+\)/, "22px")}">${d.en}</span> <span class="state${state.on[id] ? " on" : ""}">${state.on[id] ? "On" : "Off"}</span></h2><p>${d.about}</p><p style="color:var(--ink-3)">Slot ${ix + 1} · Double-click a knob to reset</p><div class="readout" id="rig-readout"></div>`,
  );
  const acts = el("div", "acts");
  const mv = (dir: number, text: string) => {
    const b = el("button", "", text) as HTMLButtonElement;
    const j = ix + dir;
    b.disabled = j < 0 || j >= state.chain.length;
    b.addEventListener("click", () => movePedal(ctx, id, j));
    return b;
  };
  const rm = el("button", "", "Remove");
  rm.addEventListener("click", () => removePedal(ctx, id));
  acts.append(mv(-1, "◀ Earlier"), mv(1, "Later ▶"), rm);
  info.append(acts);
  ed.append(info);
  renderReadout(ctx);
}

export function renderReadout(ctx: Ctx): void {
  const r = $("#rig-readout", ctx.root);
  if (!r) return;
  const { state } = ctx;
  if (state.sel === "amp") {
    const pos = micPosition(state.mic.x, state.mic.y);
    r.innerHTML =
      AMP.knobs.map((s, i) => `<span>${s.label} <b>${formatKnob(s, state.amp[i]!)}</b></span>`).join("") +
      `<span>Mic <b>${pos < 0.25 ? "Center" : pos < 0.65 ? "Off axis" : "Edge"}</b></span><span>Position <b>${pos.toFixed(2)}</b></span>`;
    return;
  }
  const d = PEDALS[state.sel as PedalType];
  if (!d) return;
  r.innerHTML = d.knobs.map((s, i) => `<span>${s.label} <b>${formatKnob(s, state.knobs[state.sel]![i]!)}</b></span>`).join("");
}
