import { addPedal } from "./chain";
import type { Ctx } from "./ctx";
import { $, el, esc } from "./dom";
import { INPUT_KNOBS, PEDALS, PEDAL_TYPES, knobValue } from "./defs";
import { makeKnob } from "./knob";
import type { InputSource } from "./types";

/** The static page skeleton. Everything dynamic is filled by the render functions. */
export const SKELETON = `
<div class="bar">
  <h1>吉他效果器</h1>
  <div class="preset inert" title="預設功能在 v1 才開放"><button disabled aria-label="上一個預設">‹</button><div class="name">預設<small>v1 才開放</small></div><button disabled aria-label="下一個預設">›</button><button disabled>存</button></div>
  <div class="scenes inert" title="場景功能在 v1 才開放"><button disabled>S1</button><button disabled class="empty">S2</button><button disabled class="empty">S3</button><button disabled class="empty">S4</button></div>
  <div class="meters"><div class="mlab">輸入 <div class="meter" id="rig-min"><i></i></div></div><div class="mlab">輸出 <div class="meter" id="rig-mout"><i></i></div><span id="rig-outdb">—</span></div></div>
</div>

<section class="inputstrip" id="rig-input"></section>

<section class="stage">
  <div class="cap"><span>訊號鏈：吉他 → 效果器 → 音箱。拖動器材改順序（拖出地板放開會取消），踩開關切換，上下拖旋鈕調整，點一台在下方放大。</span><span id="rig-chaintext"></span></div>
  <div class="floor"><div class="row" id="rig-row"></div></div>
</section>

<section class="lower">
  <div class="editor" id="rig-editor"></div>
  <div class="side">
    <div class="card"><h3>器材庫</h3><div class="lib" id="rig-lib"></div></div>
    <div class="card latency"><h3>延遲</h3><div class="grid" id="rig-latency"></div></div>
    <div class="card tuner inert"><h3>調音器<span class="v1">v1</span></h3><div class="note" id="rig-tnote">—</div><div class="cents" id="rig-tcents">v1 才開放</div><div class="needle"><i id="rig-tneedle"></i></div></div>
  </div>
</section>

<div class="dock">
  <button class="primary" id="rig-pluck">撥一下（空白鍵）</button>
  <button id="rig-riff">循環樂句</button>
  <div class="note" id="rig-docknote">這兩顆只在輸入來源為「測試」時可用。</div>
</div>
<div class="toast" id="rig-toast"></div>`;

// ---------------------------------------------------------------- input strip
export function buildInputStrip(ctx: Ctx): void {
  const { state } = ctx;
  const strip = $("#rig-input", ctx.root);
  strip.innerHTML = `<h3>輸入</h3><div class="seg" id="rig-seg"><button data-src="test">測試音源</button><button data-src="live">吉他輸入</button></div><label class="dev">裝置 <select id="rig-dev"></select></label><div class="istatus" id="rig-istatus"></div><div class="knobs2" id="rig-iknobs"></div>`;
  const setSource = (src: InputSource) => {
    if (state.input.source === src) return;
    const prev = state.input.source;
    state.input.source = src;
    renderInput(ctx);
    ctx.emit("input", { ...inputOut(ctx), changed: "source" }, () => {
      state.input.source = prev;
      renderInput(ctx);
    });
  };
  for (const b of strip.querySelectorAll<HTMLElement>("#rig-seg button")) b.addEventListener("click", () => setSource(b.dataset.src as InputSource));
  $<HTMLSelectElement>("#rig-dev", strip).addEventListener("change", (e) => {
    const prev = state.input.deviceId;
    state.input.deviceId = (e.target as HTMLSelectElement).value || null;
    ctx.emit("input", { ...inputOut(ctx), changed: "device" }, () => {
      state.input.deviceId = prev;
      renderInput(ctx);
    });
  });
  const kn = $("#rig-iknobs", strip);
  for (const [i, key] of (["gain", "gate"] as const).entries()) {
    const spec = INPUT_KNOBS[i]!;
    kn.append(
      makeKnob(ctx, {
        spec,
        style: "chrome",
        persistent: true,
        get: () => state.input[key],
        set: (v) => {
          state.input[key] = v;
          ctx.emit("input", { ...inputOut(ctx), changed: key });
        },
      }),
    );
  }
  renderInput(ctx);
}

/** The `input` event reports gain/gate in dB, the state keeps knob positions. */
export function inputOut(ctx: Ctx) {
  const i = ctx.state.input;
  return { source: i.source, deviceId: i.deviceId, gain: knobValue(INPUT_KNOBS[0]!, i.gain), gate: knobValue(INPUT_KNOBS[1]!, i.gate) };
}

export function renderInput(ctx: Ctx): void {
  const { state } = ctx;
  for (const b of ctx.root.querySelectorAll<HTMLElement>("#rig-seg button")) b.classList.toggle("on", b.dataset.src === state.input.source);
  const sel = $<HTMLSelectElement>("#rig-dev", ctx.root);
  const live = state.input.source === "live";
  sel.innerHTML = `<option value="">系統預設</option>` + state.devices.map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join("");
  sel.value = state.input.deviceId ?? "";
  if (sel.value !== (state.input.deviceId ?? "")) sel.value = "";
  sel.disabled = !live;
  const st = $("#rig-istatus", ctx.root);
  st.textContent = state.status.text;
  st.className = `istatus ${state.status.kind}`;
  for (const id of ["rig-pluck", "rig-riff"]) ($(`#${id}`, ctx.root) as HTMLButtonElement).disabled = live;
  $("#rig-docknote", ctx.root).style.display = live ? "" : "none";
}

// ---------------------------------------------------------------- library, latency, tuner, meters
export function renderLib(ctx: Ctx): void {
  const lib = $("#rig-lib", ctx.root);
  lib.innerHTML = "";
  const free = PEDAL_TYPES.filter((t) => !ctx.state.chain.some((x) => x.id === t));
  if (!free.length) {
    lib.innerHTML = '<div class="empty">七顆都在鏈上了</div>';
    return;
  }
  for (const t of free) {
    const b = el("button", "", `<i></i>${PEDALS[t].zh}`);
    b.style.setProperty("--c", PEDALS[t].color);
    b.addEventListener("click", () => addPedal(ctx, t));
    lib.append(b);
  }
}

export function renderLatency(ctx: Ctx): void {
  const l = ctx.state.latency;
  const cell = (v: number | null, cls = "") => (v == null ? `<b class="na ${cls}">未回報</b>` : `<b class="${cls}">${v.toFixed(1)} ms</b>`);
  $("#rig-latency", ctx.root).innerHTML =
    `<span>輸入</span>${cell(l.input)}<span>處理</span>${cell(l.processing)}<span>輸出</span>${cell(l.output)}<span class="tot">合計</span>${cell(l.total, "tot")}`;
}

export function renderTuner(ctx: Ctx): void {
  const t = ctx.state.tuner;
  $("#rig-tnote", ctx.root).textContent = t ? t.note : "—";
  $("#rig-tcents", ctx.root).textContent = t ? `${t.hz.toFixed(1)} Hz · ${t.cents > 0 ? "+" : ""}${Math.round(t.cents)} cents` : "v1 才開放";
  $("#rig-tneedle", ctx.root).style.left = `calc(${50 + (t ? Math.max(-50, Math.min(50, t.cents)) : 0)}% - 2px)`;
}

export function paintMeter(ctx: Ctx, which: "in" | "out", db: number): void {
  const m = $(which === "in" ? "#rig-min" : "#rig-mout", ctx.root);
  $("i", m).style.width = (isFinite(db) ? Math.max(0, Math.min(1, (db + 60) / 60)) : 0) * 100 + "%";
  if (which === "out") {
    m.classList.toggle("hot", db > -1);
    $("#rig-outdb", ctx.root).textContent = isFinite(db) ? `${db.toFixed(1)} dBFS` : "靜音";
  }
}
