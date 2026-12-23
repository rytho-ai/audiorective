import { t as translateLabel } from "./i18n";
import { openAudio, closeAudio, channel } from "./audio.js";
import { playSound } from "@audiorective/core";
import "./style.css";
const $ = (id) => document.getElementById(id),
  stage = $("stage"),
  c = stage.getContext("2d");
const { sin, cos, PI, abs, exp, sqrt, round, floor, min, max, random } = Math,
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

function txt(t, x, y, z = "#fff", s = 16, align = "center") {
  c.textAlign = align;
  c.textBaseline = "middle";
  c.font = "600 " + s + "px system-ui";
  c.fillStyle = z;
  c.fillText(translateLabel(String(t)), x, y);
}

let definition;
let ac,
  out,
  meter,
  session,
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
function tone(f, d = 0.55, v = 0.19, type = "sine", pan = 0, end = 0, delay = 0, destination = null) {
  let t = ac.currentTime + delay,
    o = ac.createOscillator(),
    g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (end) o.frequency.exponentialRampToValueAtTime(end, t + d * 0.85);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(v, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g);
  playSound(ac, () => ({ output: g, sources: [o], duration: d + 0.02 }), destination ?? bus(pan), {
    when: t,
    velocity: 1,
    pitch: 0,
    duration: d + 0.02,
  });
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
    Play: ["Drag", "Orbit magnet", "RPM"],
    Weights: ["+ Add", "Remove", "Pin", "Brass", "Suspension", "Depth", "Length", "Tension", "Tune"],
    Forces: ["Gravity direction", "Breeze on", "Gust", "Wind"],
    Loop: ["Record force", "Play loop", "Stop loop", "Clear forces"],
  };
  const controls = Array.from(dock.children).filter((el) => !el.matches(".needles,.memoryShelf"));
  const parts = Object.entries(layout).map(([name, tools]) => {
    const box = document.createElement("div");
    box.className = "tools";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", name);
    dock.append(box);
    return { name, tools, box };
  });
  for (const el of controls) {
    const key = el.dataset.tool || el.getAttribute("aria-label") || el.querySelector("button,summary")?.textContent || el.textContent.trim();
    const part = parts.find((p) => p.tools.includes(key)) || parts[0];
    part.box.append(el);
  }
  const page = document.createElement("select");
  page.setAttribute("aria-label", "Sculpture controls");
  for (const { name } of parts) page.add(new Option(name));
  const hints = [
    definition.tip,
    "Tap a weight, then choose a material or adjust its suspension.",
    "Choose a gravity direction. Try a gust or turn on the breeze for continuous motion.",
    "Choose Record force and drag across the stage. Release to loop your path.",
  ];
  page.onchange = () => {
    parts.forEach(({ box }, i) => (box.hidden = i !== page.selectedIndex));
    $("tips").textContent = hints[page.selectedIndex];
  };
  page.onchange();
  dock.prepend(page);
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
  document.title = "Brass Rain · Audiorective";
  $("title").textContent = "Brass Rain";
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
  min,
  max,
  random,
  T,
  clamp,
  seq,
  hz,
  bg,
  txt,
  ac,
  out,
  session,
  time,
  rev,
  play,
  tone,
  button,
  slide,
  info,
  draw,
  mount,
};
