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
        `<h2><span class="en" style="font: italic 800 24px Fraunces">Duo 50</span><span class="zh">音箱頭＋2×12 箱體</span> <span class="state on">永遠開著</span></h2><p>鏈的最後一站。上面五顆旋鈕調音箱本身；拖動喇叭上的橘色麥克風改收音位置：對著喇叭中心又亮又近，往邊緣移就變暗、變圓。</p><div class="readout" id="rig-readout"></div>`,
      ),
    );
    renderReadout(ctx);
    return;
  }
  if (!id || !state.chain.some((x) => x.id === id)) {
    ed.append(el("div", "info", "<h2>點一台器材</h2><p>上方訊號鏈的任何一顆踏板或音箱，點一下就會在這裡放大。</p>"));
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
    `<h2><span class="en" style="${d.type_css.replace(/calc\(var\(--w\) \* [.0-9]+\)/, "22px")}">${d.en}</span><span class="zh">${d.zh}</span> <span class="state${state.on[id] ? " on" : ""}">${state.on[id] ? "開" : "關"}</span></h2><p>${d.about}</p><p style="color:var(--ink-3)">鏈上第 ${ix + 1} 格 · 雙擊旋鈕回到預設</p><div class="readout" id="rig-readout"></div>`,
  );
  const acts = el("div", "acts");
  const mv = (dir: number, text: string) => {
    const b = el("button", "", text) as HTMLButtonElement;
    const j = ix + dir;
    b.disabled = j < 0 || j >= state.chain.length;
    b.addEventListener("click", () => movePedal(ctx, id, j));
    return b;
  };
  const rm = el("button", "", "從鏈上移除");
  rm.addEventListener("click", () => removePedal(ctx, id));
  acts.append(mv(-1, "◀ 往前"), mv(1, "往後 ▶"), rm);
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
      AMP.knobs.map((s, i) => `<span>${s.zh} <b>${formatKnob(s, state.amp[i]!)}</b></span>`).join("") +
      `<span>麥克風 <b>${pos < 0.25 ? "正中心" : pos < 0.65 ? "偏邊" : "邊緣"}</b></span><span>位置 <b>${pos.toFixed(2)}</b></span>`;
    return;
  }
  const d = PEDALS[state.sel as PedalType];
  if (!d) return;
  r.innerHTML = d.knobs.map((s, i) => `<span>${s.zh} <b>${formatKnob(s, state.knobs[state.sel]![i]!)}</b></span>`).join("");
}
