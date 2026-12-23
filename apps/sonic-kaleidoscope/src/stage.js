import { t as translateLabel } from "./i18n";
import { openAudio, closeAudio, channel } from "./audio.js";

import "./style.css";
const $ = (id) => document.getElementById(id),
  stage = $("stage"),
  c = stage.getContext("2d");
const { sin, cos, PI, abs, exp, sqrt, round, floor, hypot, min, max, random } = Math,
  T = PI * 2;
const clamp = (x, a = 0, b = 1) => max(a, min(b, x));
const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31, 33, 36];
const hz = (i) => 130.8128 * 2 ** (scale[i] / 12);
function grad(x, y, u, v, ...colors) {
  const g = c.createLinearGradient(x, y, u, v);
  colors.forEach((z, i) => g.addColorStop(i / (colors.length - 1), z));
  return g;
}
function bg(...a) {
  c.fillStyle = a.length === 1 ? a[0] : grad(0, 0, 0, 500, ...a);
  c.fillRect(0, 0, 1000, 500);
}
function path(fill, stroke, w = 1) {
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = w;
    c.stroke();
  }
}
function rect(x, y, w, h, r, z, k, l) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  path(z, k, l);
}
function oval(x, y, r, h, z, k, w) {
  c.beginPath();
  c.ellipse(x, y, r, h, 0, 0, T);
  path(z, k, w);
}
function dot(x, y, r, z, k, w) {
  oval(x, y, r, r, z, k, w);
}
function line(x, y, u, v, z, w = 1) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(u, v);
  path(null, z, w);
}
function poly(a, z, k, w) {
  c.beginPath();
  a.forEach(([x, y]) => c.lineTo(x, y));
  c.closePath();
  path(z, k, w);
}
function txt(t, x, y, z = "#fff", s = 16, align = "center") {
  c.textAlign = align;
  c.textBaseline = "middle";
  c.font = "600 " + s + "px system-ui";
  c.fillStyle = z;
  c.fillText(translateLabel(String(t)), x, y);
}
function local(x, y, a, fn) {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  fn();
  c.restore();
}
function glow(x, y, r, col) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, col);
  g.addColorStop(1, col.slice(0, 7) + "00");
  dot(x, y, r, g);
}
const stars = seq(220, () => [random() * 1000, random() * 500, random() * 1.6 + 0.3]);

let definition;
let ac,
  out,
  meter,
  session,
  buffer,
  custom,
  peak = 0,
  playing = false,
  time = 0,
  scene,
  drag = false,
  rev = 0;
const wave = new Float32Array(1024);
function prepare() {
  if (!ac) {
    ac = openAudio();
    out = ac.createDynamicsCompressor();
    meter = ac.createAnalyser();
    out.connect(meter).connect(ac.destination);
  }
  if (!session) {
    const strip = channel(0.68);
    session = strip.input;
    strip.output.connect(out);
  }
}
function melody() {
  const sr = 24000,
    b = ac.createBuffer(1, sr * 8, sr),
    a = b.getChannelData(0);
  const notes = [5, 8, 9, 7, 4, 7, 9, 10, 8, 3, 5, 7, 2, 5, 8, 7];
  for (let i = 0; i < a.length; i++) {
    let t = i / sr,
      j = floor(t * 2),
      u = t % 0.5,
      f = hz(notes[j]),
      v = T * u * f;
    let lead = (sin(v) + 0.42 * sin(v * 2.003) + 0.2 * sin(v * 3)) * exp(-5 * u) * min(1, u * 130);
    let bass = sin(T * hz([0, 4, 3, 2][floor(j / 4)]) * 0.5 * (t % 2)) * sin((PI * (t % 2)) / 2);
    a[i] = 0.38 * lead + 0.2 * bass + 0.12 * sin(T * (105 * u - 60 * u * u)) * exp(-18 * u);
  }
  return b;
}
function play() {
  prepare();
  ac.resume();
  if (!playing) {
    playing = true;
    $("play").textContent = "Ⅱ Pause";
    if (!scene.started) {
      scene.started = true;
      scene.start?.();
    }
  }
}
function pause() {
  playing = false;
  ac?.suspend();
  $("play").textContent = "▶ Resume";
}
function bus(pan = 0) {
  let p = ac.createStereoPanner();
  p.pan.value = clamp(pan, -1, 1);
  p.connect(session);
  return p;
}

function source(fallback = melody) {
  buffer = custom || fallback();
  const el = document.createElement("label");
  el.className = "file";
  el.textContent = "Load audio";
  let input = document.createElement("input");
  input.type = "file";
  input.accept = "audio/*";
  input.className = "audio-file";
  el.append(input);
  $("extra").append(el);
  const id = rev;
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      const b = await ac.decodeAudioData(await file.arrayBuffer());
      if (b.duration < 0.5) throw Error();
      if (id !== rev) return;
      custom = b;
      load();
      play();
      $("notice").textContent = "Local audio " + file.name;
    } catch {
      if (id === rev) $("notice").textContent = "Choose a supported audio file at least half a second long. The current track is unchanged.";
    }
  };
  if (custom) {
    $("notice").textContent = "Use a local audio file";
    button("Restore track", () => {
      custom = null;
      load();
      play();
    });
  }
}
function button(name, fn) {
  let b = document.createElement("button");
  b.textContent = name;
  b.dataset.tool = name;
  b.onclick = () => {
    play();
    fn(b);
  };
  $("extra").append(b);
  return b;
}
function slide(label, a, b, v, fn) {
  let l = document.createElement("label"),
    r = document.createElement("input");
  r.type = "range";
  r.min = a;
  r.max = b;
  r.value = v;
  r.oninput = () => {
    play();
    fn(+r.value);
  };
  l.append(label, r);
  $("extra").append(l);
  return r;
}
function info(t) {
  t = translateLabel(t);
  if ($("info").textContent !== t) $("info").textContent = t;
}
function arrangeTools() {
  const dock = $("extra");
  const layout = {
    Scan: ["Load audio", "Restore track", "Freeze scan", "Grain", "Drift"],
    Symmetry: ["4 mirrors"],
    Fragments: ["Collect"],
    Editing: ["Undo cut", "Clear shards"],
  };
  const controls = Array.from(dock.children).filter((el) => !el.matches(".needles,.memoryShelf"));
  const parts = Object.entries(layout).map(([name, tools]) => {
    const box = document.createElement("div");
    box.className = "tools";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", name);
    const parent = ["Symmetry", "Editing"].includes(name) ? $("options") : dock;
    parent.append(box);
    return { name, tools, box };
  });
  for (const el of controls) {
    const key = el.dataset.tool || el.getAttribute("aria-label") || el.querySelector("button,summary")?.textContent || el.textContent.trim();
    const part = parts.find((p) => p.tools.includes(key)) || parts[0];
    part.box.append(el);
  }
}
function load() {
  scene?.dispose?.();
  stage.hidden = false;

  rev++;
  drag = false;
  playing = false;
  time = 0;
  peak = 0;
  if (session) {
    session.disconnect();
    session = null;
  }
  if (ac) {
    closeAudio();
    ac = null;
    meter = null;
  }
  const def = definition;
  document.title = "Sonic Kaleidoscope · Audiorective";
  $("title").textContent = "Sonic Kaleidoscope";
  $("tips").textContent = def.tip;
  $("notice").textContent = "";
  $("extra").replaceChildren();
  $("options").replaceChildren();
  info("");
  $("play").textContent = "▶ Start";
  stage.setAttribute("aria-label", def.tip);
  prepare();
  scene = def.make();
  arrangeTools();
  draw(0);
}
function draw(dt) {
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.lineCap = "round";
  c.lineJoin = "round";
  c.save();
  scene.draw(dt, time);
  c.restore();
}
let last = 0;
function frame(ts) {
  let dt = min(0.08, (ts - last) / 1000);
  last = ts;
  if (playing) {
    time += dt;
    draw(dt);
    meter.getFloatTimeDomainData(wave);
    for (let v of wave) peak = max(peak, abs(v));
  } else if (scene.animatePaused?.(dt)) draw(0);
  requestAnimationFrame(frame);
}
function point(e) {
  let b = stage.getBoundingClientRect();
  return { x: clamp((e.clientX - b.left) / b.width) * 1000, y: clamp((e.clientY - b.top) / b.height) * 500 };
}
function mount(app) {
  definition = app;
  $("play").onclick = () => (playing ? pause() : play());
  const reset = $("reset");
  let confirmation;
  function cancelReset() {
    clearTimeout(confirmation);
    confirmation = undefined;
    reset.textContent = "Reset session";
  }
  reset.onblur = cancelReset;
  reset.onclick = () => {
    if (confirmation) {
      cancelReset();
      load();
      return;
    }
    reset.textContent = "Confirm reset";
    confirmation = setTimeout(cancelReset, 3000);
  };

  stage.onpointerdown = (e) => {
    stage.setPointerCapture(e.pointerId);
    drag = true;
    play();
    scene.down?.(point(e));
  };
  stage.onpointermove = (e) => {
    if (drag) scene.move?.(point(e));
  };
  stage.onlostpointercapture = () => {
    if (drag) scene.up?.();
    drag = false;
  };
  window.onkeydown = (e) => {
    if (e.target.matches("input,select,summary,textarea,[contenteditable]")) return;
    if (e.code === "Space" && $("play").dataset.space === "song") {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (!e.repeat) $("play").click();
      return;
    }
    if (e.repeat) return;
    if (e.code === "Space" && e.target.matches("button,a")) return;
    if (e.code === "Space") {
      e.preventDefault();
      $("play").click();
    }
    if (e.key === "Escape") document.body.classList.remove("film");
  };
  $("leave").onclick = () => document.body.classList.remove("film");
  $("film").onclick = () => document.body.classList.toggle("film");
  stage.ondblclick = () => document.body.classList.remove("film");
  load();
  requestAnimationFrame(frame);
}

// A stereo electric piano, soft bass, brushed hats and staggered echoes.
function nocturne(drums) {
  const sr = 32000,
    n = sr * 16,
    b = ac.createBuffer(2, n, sr),
    l = b.getChannelData(0),
    r = b.getChannelData(1);
  const notes = [
    [48, 55, 59, 62, 64],
    [45, 52, 55, 59, 60],
    [41, 48, 52, 55, 57],
    [43, 50, 53, 57, 62],
  ];
  function key(m, beat, amp, dur, pan) {
    const f = 440 * 2 ** ((m - 69) / 12),
      offset = round(beat * sr);
    for (let j = 0; j < dur * sr; j++) {
      let t = j / sr,
        k = (offset + j) % n,
        a = T * f * t,
        env = amp * min(1, t * 105) * exp((-4.75 * t) / dur);
      let y = env * (sin(a + 0.42 * exp(-9 * t) * sin(a * 2)) + 0.18 * sin(a * 2.003) + 0.07 * sin(a * 4.01));
      l[k] += y * (1 - pan);
      r[k] += y * (1 + pan);
    }
  }
  for (let i = 0; i < 8; i++) {
    const chord = notes[i % 4],
      s = i * 2;
    chord.forEach((m, j) => key(m, s + j * 0.028, 0.076, 3.4, (j - 2) * 0.22));
    key(chord[0] - 12, s, 0.195, 2.1, 0);
    for (let j = 0; j < 4; j++)
      key(chord[[2, 4, 3, 1, 4, 1, 3, 4][(i + j) % 8]] + 12, s + [0, 0.74, 1, 1.5][j], j === 0 ? 0.12 : 0.084, 1.5, sin(i + j) * 0.34);
    if (drums)
      for (let j = 0; j < 8; j++) {
        let k = round((s + j * 0.25) * sr);
        for (let a = 0; a < sr * 0.24; a++) {
          let t = a / sr,
            v = (random() - 0.5) * 0.14 * exp(-67 * t);
          if (j % 4 === 0 || j === 3) v += 0.45 * sin(T * (48 * t + 2.9 * (1 - exp(-41 * t)))) * exp(-16 * t);
          if (j % 4 === 2) v += (random() - 0.5) * 0.31 * exp(-21 * t);
          l[k + a] += v;
          r[k + a] += v;
        }
      }
  }
  for (let i = 0; i < n; i++) {
    let k = (i + n - 12000) % n;
    l[i] += 0.19 * r[k];
    r[i] += 0.17 * l[k];
  }
  return b;
}
export {
  $,
  stage,
  c,
  sin,
  cos,
  PI,
  abs,
  exp,
  sqrt,
  round,
  floor,
  hypot,
  min,
  max,
  T,
  clamp,
  seq,
  grad,
  bg,
  path,
  rect,
  dot,
  line,
  poly,
  txt,
  local,
  glow,
  stars,
  ac,
  session,
  buffer,
  playing,
  bus,
  source,
  button,
  slide,
  info,
  mount,
  nocturne,
};
