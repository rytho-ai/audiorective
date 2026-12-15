import { addPedal } from "./chain";
import type { Ctx } from "./ctx";
import { $, el, esc } from "./dom";
import { INPUT_KNOBS, PEDALS, PEDAL_TYPES, knobValue } from "./defs";
import { makeKnob } from "./knob";
import type { InputSource } from "./types";

/** The static page skeleton. Everything dynamic is filled by the render functions. */
export const SKELETON = `
<div class="bar">
  <h1>Guitar Rig</h1>
  <div class="preset"><button aria-label="Previous preset">‹</button><div class="name">Preset</div><button aria-label="Next preset">›</button><button>Save</button></div>
  <div class="scenes"><button>S1</button><button class="empty">S2</button><button class="empty">S3</button><button class="empty">S4</button></div>
  <div class="meters"><div class="mlab">In <div class="meter" id="rig-min"><i></i></div></div><div class="mlab">Out <div class="meter" id="rig-mout"><i></i></div><span id="rig-outdb">—</span></div></div>
</div>

<section class="inputstrip" id="rig-input"></section>

<section class="stage">
  <div class="cap"><span>Signal chain: guitar → pedals → amp. Drag gear to reorder (drop it off the floor to cancel), stomp a switch to bypass, drag a knob up or down to adjust, click a unit to open it below.</span><span id="rig-chaintext"></span></div>
  <div class="floor"><div class="row" id="rig-row"></div></div>
</section>

<section class="lower">
  <div class="editor" id="rig-editor"></div>
  <div class="side">
    <div class="card"><h3>Library</h3><div class="lib" id="rig-lib"></div></div>
    <div class="card latency"><h3>Latency</h3><div class="grid" id="rig-latency"></div></div>
    <div class="card tuner"><h3>Tuner</h3><div class="note" id="rig-tnote">—</div><div class="cents" id="rig-tcents">Play a note…</div><div class="needle"><i id="rig-tneedle"></i></div></div>
  </div>
</section>

<div class="dock">
  <button class="primary" id="rig-pluck">Pluck (Space)</button>
  <button id="rig-riff">Loop riff</button>
  <div class="note" id="rig-docknote">These two work only when the input is the test source.</div>
</div>
<div class="toast" id="rig-toast"></div>`;

// ---------------------------------------------------------------- input strip
export function buildInputStrip(ctx: Ctx): void {
  const { state } = ctx;
  const strip = $("#rig-input", ctx.root);
  strip.innerHTML = `<h3>Input</h3><div class="seg" id="rig-seg"><button data-src="test">Test source</button><button data-src="live">Guitar input</button></div><label class="dev">Device <select id="rig-dev"></select></label><div class="istatus" id="rig-istatus"></div><div class="knobs2" id="rig-iknobs"></div>`;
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
  sel.innerHTML =
    `<option value="">System default</option>` + state.devices.map((d) => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join("");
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
    lib.innerHTML = '<div class="empty">All ten are on the chain</div>';
    return;
  }
  for (const t of free) {
    const b = el("button", "", `<i></i>${PEDALS[t].name}`);
    b.style.setProperty("--c", PEDALS[t].color);
    b.addEventListener("click", () => addPedal(ctx, t));
    lib.append(b);
  }
}

export function renderLatency(ctx: Ctx): void {
  const l = ctx.state.latency;
  const cell = (v: number | null, cls = "") => (v == null ? `<b class="na ${cls}">not reported</b>` : `<b class="${cls}">${v.toFixed(1)} ms</b>`);
  $("#rig-latency", ctx.root).innerHTML =
    `<span>Input</span>${cell(l.input)}<span>Processing</span>${cell(l.processing)}<span>Output</span>${cell(l.output)}<span class="tot">Total</span>${cell(l.total, "tot")}`;
}

export function renderTuner(ctx: Ctx): void {
  const t = ctx.state.tuner;
  $("#rig-tnote", ctx.root).textContent = t ? t.note : "—";
  $("#rig-tcents", ctx.root).textContent = t ? `${t.hz.toFixed(1)} Hz · ${t.cents > 0 ? "+" : ""}${Math.round(t.cents)} cents` : "Play a note…";
  $("#rig-tneedle", ctx.root).style.left = `calc(${50 + (t ? Math.max(-50, Math.min(50, t.cents)) : 0)}% - 2px)`;
}

export function paintMeter(ctx: Ctx, which: "in" | "out", db: number): void {
  const m = $(which === "in" ? "#rig-min" : "#rig-mout", ctx.root);
  $("i", m).style.width = (isFinite(db) ? Math.max(0, Math.min(1, (db + 60) / 60)) : 0) * 100 + "%";
  if (which === "out") {
    m.classList.toggle("hot", db > -1);
    $("#rig-outdb", ctx.root).textContent = isFinite(db) ? `${db.toFixed(1)} dBFS` : "silent";
  }
}
