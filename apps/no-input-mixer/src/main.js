import { openAudio } from "./audio.js";
import { registerWorklet } from "@audiorective/core";
import feedbackSource from "./feedback.js?raw";
const $ = (s) => document.querySelector(s);
const names = ["Low", "Mid", "High"];
const presets = [
  ["Drift", [9.09, 6.06, 4.54], [75, 71, 68], [24, 36, 46]],
  ["Glass", [6.81, 4.54, 3.41], [63, 63, 63], [82, 78, 72]],
  ["Tide", [13.63, 9.11, 9.04], [74, 75, 74], [13, 34, 31]],
  ["Rift", [18.2, 5.42, 3.67], [86, 82, 73], [88, 79, 91]],
];
let ctx,
  node,
  scope,
  rightScope,
  opening,
  cut = false,
  pressure = false,
  preset = 0;
let pad = null;
let levels = [0, 0, 0];
const master = { volume: 26, bend: 0 };
const channels = names.map(() => ({ connected: true }));
const controls = [];
function send() {
  drawCables();
  if (!node) return;
  node.port.postMessage({
    cut,
    volume: master.volume / 100,
    channels: channels.map((c) => ({
      left: c.trim * 0.01 * (0.8 - 0.004 * c.pan),
      right: c.trim * 0.01 * (0.8 + 0.004 * c.pan),
      source: c.source,
      connected: c.connected,
      ms: c.ms * 2 ** (-(master.bend + (pad?.x ?? 0) * 7) / 12),
      send: (c.send / 100) * (pressure ? 1.24 : 1) * (1 + (pad?.y ?? 0) * 0.28),
      damping: 1 - Math.exp((-2 * Math.PI * (420 * 2 ** (c.color / 23))) / ctx.sampleRate),
    })),
  });
}
async function connect() {
  ctx = openAudio();
  await ctx.resume();
  await registerWorklet(ctx, "returns", feedbackSource);
  node = new AudioWorkletNode(ctx, "returns", { numberOfInputs: 0, outputChannelCount: [2] });
  node.port.onmessage = (e) => (levels = e.data);
  scope = ctx.createAnalyser();
  rightScope = ctx.createAnalyser();
  rightScope.fftSize = scope.fftSize = 2048;
  const split = ctx.createChannelSplitter(2);
  node.connect(ctx.destination);
  node.connect(split);
  split.connect(scope, 0);
  split.connect(rightScope, 1);
  $("#power").textContent = "Pause";
  $("#cut").disabled = false;
  showHint();
  document.body.classList.add("running");
  send();
}
function start() {
  return (opening ??= connect().catch((e) => {
    $("#hint").textContent = "Audio unavailable. Use a browser that supports AudioWorklet.";
    ctx?.close();
    ctx = null;
    opening = null;
    throw e;
  }));
}
$("#power").onclick = async () => {
  if (!node) {
    await start();
    if (preset === 1) channels.forEach((_, j) => tap(j));
    return;
  }
  if (ctx.state === "running") await ctx.suspend();
  else await ctx.resume();
  showHint();
  const live = ctx.state === "running";
  document.body.classList.toggle("running", live);
  $("#power").textContent = live ? "Pause" : "Resume";
};
function showHint() {
  $("#hint").textContent = cut
    ? "Feedback is cut. Lower the faders, then press Restore."
    : ctx?.state === "running"
      ? "Strike 1–3 or drag the scope. Hold Space to boost. Esc cuts feedback."
      : "Start at low volume. Press Power or Resume, then raise one fader.";
}
function gate(value) {
  cut = value;
  showHint();
  document.body.classList.toggle("cut", cut);
  $("#cut").textContent = cut ? "Restore" : "Cut";
  send();
}
$("#cut").onclick = () => gate(!cut);
function control(parent, obj, key, label, min, max, step, unit, fader = false) {
  const el = document.createElement("label");
  el.className = fader ? "slider" : "knob";
  el.innerHTML =
    "<span>" +
    label +
    '</span><div class="travel"><i></i><input aria-label="' +
    (obj === master ? "" : names[channels.indexOf(obj)] + " ") +
    label +
    '" type="range" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '"></div><output></output>';
  parent.append(el);
  const input = el.querySelector("input"),
    track = input.parentNode,
    out = el.querySelector("output");
  function show() {
    input.value = obj[key];
    const pct = (obj[key] - min) / (max - min);
    track.style.setProperty("--angle", pct * 286 - 143 + "deg");
    track.style.setProperty("--pos", 100 - pct * 100 + "%");
    out.textContent =
      key === "pan"
        ? obj[key] === 0
          ? "Center"
          : (obj[key] < 0 ? "L " : "R ") + Math.abs(obj[key])
        : obj[key].toFixed(step === 0.01 ? 2 : step === 0.1 ? 1 : 0) + unit;
  }
  controls.push(show);
  function set(v) {
    input.value = v;
    obj[key] = +input.value;
    show();
    send();
    el.classList.add("editing");
    clearTimeout(el.timer);
    el.timer = setTimeout(() => el.classList.remove("editing"), 850);
    if (obj !== master) $("#patches .on")?.classList.remove("on");
  }
  input.oninput = () => set(input.value);
  let origin;
  input.onpointerdown = (e) => {
    e.preventDefault();
    input.focus({ preventScroll: true });
    input.setPointerCapture(e.pointerId);
    origin = [e.clientX, e.clientY, obj[key]];
    if (fader) move(e);
  };
  function move(e) {
    if (!input.hasPointerCapture(e.pointerId)) return;
    const box = input.getBoundingClientRect();
    if (fader) set(min + (max - min) * (input.surfacePoint ? 1 - input.surfacePoint(e)[1] : (box.bottom - e.clientY) / box.height));
    else set(origin[2] + ((origin[1] - e.clientY + e.clientX - origin[0]) * (max - min)) / 160);
  }
  input.onpointermove = move;
  input.onwheel = (e) => {
    e.preventDefault();
    set(obj[key] - Math.sign(e.deltaY) * Math.max(step, (max - min) / 100));
  };
}
function tap(i) {
  start().then(() => node.port.postMessage({ tap: i }));
  const key = keys[i];
  key.classList.add("active");
  clearTimeout(key.timer);
  key.timer = setTimeout(() => key.classList.remove("active"), 160);
}
const keys = [],
  meters = Array.from(document.querySelectorAll(".bars i")),
  switches = [];
channels.forEach((ch, i) => {
  const strip = document.createElement("section");
  strip.className = "channel";
  strip.innerHTML = `<div class="dials"></div>
    <button class="bay" aria-label="${names[i]} return switch" aria-pressed="true">Loop</button>
    <div class="rail"><b>${i + 1}</b></div>
    <button class="key" title="Press ${i + 1} to strike the ${names[i]} channel">${names[i]}</button>`;
  $(".tracks").append(strip);
  const bay = strip.querySelector(".bay");
  function syncSwitch() {
    bay.setAttribute("aria-pressed", ch.connected);
    bay.title = ch.connected ? "Disconnect return" : "Reconnect return";
  }
  switches.push(syncSwitch);
  bay.onclick = () => {
    ch.connected = !ch.connected;
    syncSwitch();
    send();
  };
  const dials = strip.querySelector(".dials");
  control(dials, ch, "ms", "Delay", 2.5, 22, 0.01, " ms");
  control(dials, ch, "color", "Tone", 0, 100, 1, "%");
  control(dials, ch, "pan", "Pan", -100, 100, 1, "");
  control(dials, ch, "trim", "Level", 0, 125, 1, "%");
  control(strip.querySelector(".rail"), ch, "send", "Loop", 0, 100, 1, "%", true);
  keys.push(strip.querySelector(".key"));
  keys[i].onpointerdown = () => tap(i);
  keys[i].onclick = (e) => {
    if (!e.detail) tap(i);
  };
});
control($(".controls"), master, "bend", "Pitch", -7, 7, 0.1, " st");
control($(".controls"), master, "volume", "Level", 0, 100, 1, "%");
function load(i) {
  selectedOut = null;
  preset = i;
  const [, times, sends, colors] = presets[i];
  channels.forEach((c, j) =>
    Object.assign(c, { source: j, connected: true, pan: (j - 1) * 50, trim: 100, ms: times[j], send: sends[j], color: colors[j] }),
  );
  master.bend = 0;
  controls.forEach((show) => show());
  switches.forEach((show) => show());
  Array.from($("#patches").children).forEach((b, j) => b.classList.toggle("on", j === i));
  send();
}
presets.forEach(([name], i) => {
  const btn = document.createElement("button");
  btn.textContent = name;
  btn.onclick = () => {
    load(i);
    if (node && !cut) channels.forEach((_, j) => tap(j));
  };
  $("#patches").append(btn);
});
$("#reset").onclick = () => load(preset);
let selectedOut = null,
  lastPatch;
const colors = ["#65efce", "#fbc075", "#89bfff"];
const sockets = names.flatMap((name, i) =>
  ["out", "return"].map((type, j) => {
    const b = document.createElement("button");
    b.textContent = name;
    b.setAttribute("aria-label", name + " " + type);
    b.style.gridColumn = j + 1;
    b.style.gridRow = i + 2;
    b.onclick = () => {
      if (!j) selectedOut = i;
      else if (selectedOut !== null) {
        channels[i].source = selectedOut;
        channels[i].connected = true;
        switches[i]();
        selectedOut = null;
      } else selectedOut = channels[i].source;
      send();
    };
    $("#wires").append(b);
    return b;
  }),
);
function drawCables() {
  const signature = selectedOut + ":" + channels.map((c) => (c.connected ? c.source : "x")).join("");
  if (signature === lastPatch) return;
  lastPatch = signature;
  $("#wires svg").innerHTML = channels
    .map(({ source, connected }, i) => {
      const a = 20 + 40 * source,
        b = 20 + 40 * i;
      sockets[i * 2].style.color = colors[i];
      sockets[i * 2].setAttribute("aria-pressed", selectedOut === i);
      sockets[i * 2 + 1].style.color = connected ? colors[source] : "#84939d";
      sockets[i * 2 + 1].setAttribute("aria-pressed", selectedOut !== null);
      return connected
        ? '<path d="M0 ' + a + " C48 " + a + " 52 " + (b + 18) + " 100 " + b + '" fill="none" stroke="' + colors[source] + '" stroke-width="4"/>'
        : "";
    })
    .join("");
  $("#routing small").textContent = selectedOut === null ? "Pick an output, then a return." : names[selectedOut] + " out → choose a return";
}
function patch(offset) {
  selectedOut = null;
  channels.forEach((c, i) => {
    c.source = (i + offset) % 3;
    c.connected = true;
    switches[i]();
  });
  send();
}
$("#ring").onclick = () => patch(2);
$("#direct").onclick = () => patch(0);
load(0);
function push(on) {
  pressure = on;
  $("#push").classList.toggle("active", on);
  if (on) start();
  send();
}
$("#push").onpointerdown = (e) => {
  e.currentTarget.setPointerCapture(e.pointerId);
  push(true);
};
$("#push").onlostpointercapture = () => push(false);
window.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) push(true);
  }
  if (e.repeat) return;
  if (/^[123]$/.test(e.key)) tap(+e.key - 1);
  if (e.key === "Escape" && node) gate(true);
};
window.onkeyup = (e) => {
  if (e.code === "Space") push(false);
};
window.onblur = () => {
  pad = null;
  push(false);
};
const osc = $("canvas"),
  g = osc.getContext("2d"),
  samples = new Float32Array(2048);
const right = new Float32Array(2048);
const screen = $(".screen");
function bend(e) {
  if (!screen.hasPointerCapture(e.pointerId)) return;
  const box = screen.getBoundingClientRect();
  const clamp = (x) => Math.max(-1, Math.min(1, x));
  const [u, v] = screen.surfacePoint ? screen.surfacePoint(e) : [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
  pad = { x: clamp(2 * u - 1), y: clamp(1 - 2 * v) };
  send();
}
screen.onpointerdown = (e) => {
  screen.setPointerCapture(e.pointerId);
  start();
  bend(e);
};
screen.onpointermove = bend;
screen.onlostpointercapture = () => {
  pad = null;
  send();
};
function draw() {
  const live = ctx?.state === "running" && node;
  meters.forEach((m, i) => {
    const energy = live ? Math.min(1, Math.sqrt(levels[i]) * 1.2) : 0;
    m.style.height = energy * 100 + "%";
  });
  g.fillStyle = "#05191e60";
  g.fillRect(0, 0, 640, 380);
  let sum = 0;
  if (live) {
    scope.getFloatTimeDomainData(samples);
    rightScope.getFloatTimeDomainData(right);
    for (let i = 0; i < samples.length; i++) sum += samples[i] ** 2 + right[i] ** 2;
  }
  const rms = Math.sqrt(sum / (samples.length * 2)),
    db = 20 * Math.log10(rms);
  g.fillStyle = "#9dffe2";
  if (db < -65) g.fillRect(317, 187, 6, 6);
  else {
    // Plot left against a short offset of the right channel to open mono traces.
    const offset = Math.round(ctx.sampleRate * 0.0017);
    const scale = Math.min(2400, 107 / rms);
    g.beginPath();
    for (let i = offset; i < samples.length; i++) g.lineTo(320 + samples[i] * scale, 190 + right[i - offset] * scale * 0.61);
    g.strokeStyle = "#72ffcccc";
    g.lineWidth = 4;
    g.shadowColor = "#16deb7";
    g.shadowBlur = 6;
    g.stroke();
    g.shadowBlur = 0;
  }
  if (pad) {
    const x = 320 * (1 + pad.x),
      y = 190 * (1 - pad.y);
    g.strokeStyle = "#ffda83";
    g.beginPath();
    g.arc(x, y, 15, 0, Math.PI * 2);
    g.stroke();
    g.fillRect(x - 3, y - 3, 6, 6);
  }
  $("#level").textContent = !live ? "Idle" : db < -65 ? "Silent" : db.toFixed(1) + " dBFS";
  requestAnimationFrame(draw);
}
draw();
// Coordinates on the milled faceplate are measured from its top left.
// The same orthographic projection places the native controls on the hardware.
async function instrument() {
  const [B, parts] = await Promise.all([import("three"), fetch("r03.mesh?v=1").then((r) => r.json())]);
  const renderer = new B.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(Math.max(devicePixelRatio, 1.5), 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = B.VSMShadowMap;
  const camera = new B.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const scene = new B.Scene(),
    desk = $(".desk"),
    stage = $("#studio");
  const body = new B.Group();
  body.position.set(-4.2, 0, -6);
  scene.add(body);
  const shapes = {};
  for (const [name, { p, n, i }] of Object.entries(parts)) {
    const geo = new B.BufferGeometry();
    geo.setAttribute("position", new B.Float32BufferAttribute(p, 3));
    geo.setAttribute("normal", new B.Float32BufferAttribute(n, 3));
    geo.setIndex(i);
    shapes[name] = geo;
  }
  function add(geo, material, x, y, z, parent = body, shadow = true) {
    const m = new B.Mesh(geo, material);
    m.position.set(x, y, z);
    parent.add(m);
    m.castShadow = m.receiveShadow = shadow;
    return m;
  }
  const paint = (color, metalness = 0.22, roughness = 0.4) => new B.MeshStandardMaterial({ color, metalness, roughness });
  const flat = (color) => new B.MeshBasicMaterial({ color });
  const navy = paint(0x102c48, 0.33),
    base = paint(0x102035, 0.52),
    rubber = paint(0x091527, 0.12);
  const alloy = paint(0xb0c3ce, 0.77, 0.29),
    mint = paint(0x54ebbb, 0.19, 0.32),
    pearl = paint(0xe5f1ec);
  const blue = paint(0x5291c0, 0.4),
    dark = paint(0x283f5d),
    lit = flat(0x8affd1),
    off = flat(0x294958);
  function texture(w, h) {
    const el = document.createElement("canvas");
    el.width = w;
    el.height = h;
    const tex = new B.CanvasTexture(el);
    tex.colorSpace = B.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return [tex, el.getContext("2d")];
  }
  const [env, sky] = texture(1024, 512);
  sky.fillStyle = "#8498aa";
  sky.fillRect(0, 0, 1024, 512);
  for (const [x, w, color] of [
    [0, 135, "#202c40"],
    [160, 118, "#ffffff"],
    [306, 23, "#ffffff"],
    [404, 180, "#152436"],
    [652, 70, "#fff1d9"],
    [873, 130, "#243348"],
  ]) {
    sky.fillStyle = color;
    sky.fillRect(x, 50, w, 420);
  }
  sky.fillStyle = "#f1faff";
  sky.fillRect(0, 0, 1024, 100);
  env.mapping = B.EquirectangularReflectionMapping;
  scene.environment = env;
  scene.environmentIntensity = 0.74;
  const sun = new B.DirectionalLight(0xfff7e9, 2.05);
  sun.position.set(-6, 11, -5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 4;
  sun.shadow.blurSamples = 8;
  Object.assign(sun.shadow.camera, { left: -9, right: 9, bottom: -9, top: 9, near: 0.1, far: 32 });
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00016;
  scene.add(sun);
  const fill = new B.DirectionalLight(0xc3ebff, 1.25);
  fill.position.set(5, 3, -4);
  scene.add(fill);
  const floor = add(new B.PlaneGeometry(80, 80), new B.ShadowMaterial({ opacity: 0.17 }), 4, -0.94, 6, body, false);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const [ao, brush] = texture(512, 768);
  brush.filter = "blur(18px)";
  brush.fillStyle = "#14203483";
  brush.fillRect(56, 85, 410, 598);
  brush.filter = "blur(6px)";
  brush.fillStyle = "#0f1b2866";
  brush.fillRect(61, 86, 390, 579);
  function decal(tex, x, y, z, w, h, parent = body) {
    const mat = new B.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const m = add(new B.PlaneGeometry(w, h), mat, x, y, z, parent, false);
    m.rotation.x = -Math.PI / 2;
    return m;
  }
  decal(ao, 4.28, -0.937, 6.12, 10.6, 15.7);
  add(shapes.shell, base, 4.2, -0.53, 6);
  add(shapes.plate, navy, 4.2, -0.07, 6);
  for (const x of [0.019, 8.381]) add(shapes.side, alloy, x, -0.51, 6);
  const [print, p] = texture(1680, 2400);
  p.scale(200, 200);
  const ink = "#e5f2f4",
    muted = "#a9c4d4",
    sea = "#72efc6";
  function label(text, x, z, size = 0.225, color = ink, align = "center", weight = 500) {
    p.fillStyle = color;
    p.font = weight + " " + size * 100 + "px system-ui";
    p.textAlign = align;
    p.textBaseline = "middle";
    p.save();
    p.translate(x, z);
    p.scale(0.01, 0.01);
    p.fillText(text, 0, 0);
    p.restore();
  }
  function line(x, z, w, h, color = "#7899ad77") {
    p.fillStyle = color;
    p.fillRect(x, z, w, h);
  }
  decal(print, 4.2, 0.006, 6, 8.4, 12);
  label("R–03", 0.48, 0.681, 0.7, ink, "left", 650);
  label("RELET", 2.39, 0.56, 0.31, sea, "left", 700);
  label("NO INPUT    /    FEEDBACK MIXER", 2.4, 0.913, 0.175, muted, "left", 600);
  line(0.39, 1.19, 7.62, 0.022);
  line(6.01, 2.39, 0.021, 9.16);
  line(0.38, 2.19, 7.64, 0.021);
  line(0.38, 7.6, 5.37, 0.021);
  const screw = new B.CylinderGeometry(0.065, 0.065, 0.02, 20);
  const slit = new B.BoxGeometry(0.098, 0.01, 0.02);
  for (const x of [0.27, 8.13])
    for (const z of [0.27, 11.71]) {
      add(screw, alloy, x, 0.016, z);
      add(slit, rubber, x, 0.028, z).rotation.y = 0.63 * x;
    }
  const dynamic = [],
    targets = [];
  function target(el, x, z, w, h, elevation) {
    targets.push({ el, x, z, w, h, elevation });
    Object.assign(el.style, { width: w * 100 + "px", height: h * 100 + "px" });
  }
  const trim = new B.BoxGeometry(0.042, 0.022, 0.23);
  const controls3d = [];
  function knob(el, x, z, finish, white) {
    const input = el.querySelector("input");
    const name = el.querySelector("span").textContent;
    x -= 0.258;
    label(name === "Pitch" ? "Tune" : name, x + 0.84, z - 0.035, 0.229, ink, "center", 600);
    decal(halo, x + 0.065, 0.009, z + 0.07, 1.24, 1.24);
    for (let i = -5; i <= 5; i++) {
      p.save();
      p.translate(x, z);
      p.rotate(i * 0.5);
      line(-0.012, -0.515, 0.024, i % 5 ? 0.056 : 0.088, i % 5 ? muted : ink);
      p.restore();
    }
    add(shapes.skirt, rubber, x, 0.012, z);
    const rotor = new B.Group();
    rotor.position.set(x, 0.117, z);
    body.add(rotor);
    add(shapes.encoder, finish, 0, 0, 0, rotor);
    add(shapes.cap, finish, 0, 0.36, 0, rotor);
    add(trim, white ? flat(0xf5ffff) : base, 0, 0.529, -0.143, rotor);
    target(input, x, z, 1.31, 1.18, 0.43);
    controls3d.push({ input, rotor });
  }
  const [halo, pen] = texture(128, 128);
  const rad = pen.createRadialGradient(64, 64, 5, 64, 64, 64);
  rad.addColorStop(0, "#030e1bcc");
  rad.addColorStop(0.62, "#030e1b88");
  rad.addColorStop(1, "#030e1b00");
  pen.fillStyle = rad;
  pen.fillRect(0, 0, 128, 128);
  function key(btn, x, z, w, material, lightText = false) {
    const group = new B.Group();
    body.add(group);
    group.position.set(x, 0, z);
    const socket = add(shapes.key, rubber, x, -0.065, z);
    socket.scale.set(w / 1.31 + 0.062, 1, 1.14);
    const cap = add(shapes.key, material, 0, 0.105, 0, group);
    cap.scale.x = w / 1.31;
    const [tex, k] = texture(320, 116);
    decal(tex, 0, 0.211, 0, w, 0.54, group);
    const isPatch = btn.parentNode.id === "patches";
    const isBay = btn.classList.contains("bay");
    const led = isBay || isPatch ? add(new B.CylinderGeometry(0.054, 0.054, 0.014, 16), lit, -w * 0.37, 0.214, 0, group, false) : null;
    let prev = "";
    dynamic.push(() => {
      const on = isBay ? btn.getAttribute("aria-pressed") === "true" : btn.classList.contains("on");
      if (led) led.material = on ? lit : off;
      const pressed = btn.matches(":active") || btn.classList.contains("active");
      group.position.y = pressed ? -0.085 : 0;
      if (prev !== btn.textContent) {
        k.clearRect(0, 0, 320, 116);
        k.fillStyle = lightText ? "#e7fafc" : "#102536";
        k.font = "600 55px system-ui";
        k.textAlign = "center";
        k.textBaseline = "middle";
        k.fillText(btn.textContent, led ? 178 : 160, 57, led ? 222 : 284);
        tex.needsUpdate = true;
        prev = btn.textContent;
      }
    });
    target(btn, x, z, w + 0.08, 0.74, 0.18);
  }
  const patchKeys = document.querySelectorAll("#patches button");
  patchKeys.forEach((btn, i) => key(btn, 1.06 + 1.37 * i, 1.68, 1.21, dark, true));
  key($("#power"), 7.01, 0.78, 1.79, mint);
  key($("#cut"), 7.06, 1.68, 1.57, rubber, true);
  const rows = [mint, pearl, blue, dark];
  document.querySelectorAll(".channel").forEach((channel, i) => {
    const x = 1.18 + 1.915 * i;
    const all = (q) => channel.querySelector(q);
    channel.querySelectorAll(".knob").forEach((el, j) => knob(el, x, 2.92 + j * 1.32, rows[j], j > 1));
    key(all(".bay"), x, 8.035, 1.28, rubber, true);
    label("0" + (i + 1), x - 0.59, 8.73, 0.266, sea);
    const fader = all(".slider input");
    add(shapes.strip, rubber, x, 0.002, 9.676);
    for (let j = 0; j <= 10; j++) {
      const w = j % 5 ? 0.13 : 0.25;
      line(x - 0.135 - w, 8.68 + j * 0.198, w, 0.017, muted);
      line(x + 0.135, 8.68 + j * 0.198, w, 0.017, muted);
    }
    const slider = new B.Group();
    body.add(slider);
    slider.position.x = x;
    add(shapes.slide, alloy, 0, 0.17, 0, slider);
    add(new B.BoxGeometry(0.74, 0.013, 0.062), rubber, 0, 0.326, 0, slider);
    decal(halo, 0.035, 0.05, 0.05, 1.15, 0.79, slider);
    dynamic.push(() => (slider.position.z = 10.66 - fader.value * 0.0198));
    target(fader, x, 9.67, 1.16, 1.98, 0.26);
    key(all(".key"), x, 11.25, 1.31, pearl);
  });
  document.querySelectorAll(".controls .knob").forEach((el, i) => knob(el, 7.04, 5.56 + i * 1.32, i ? alloy : mint, false));
  key($("#push"), 7.04, 8.035, 1.45, mint);
  key($("#reset"), 7.04, 11.25, 1.42, dark, true);
  for (let i = 0; i < 10; i++) line(6.52, 8.68 + i * 0.133, 1.04, 0.052, "#091c2e");
  label("RETURN", 7.04, 10.28, 0.19, muted);
  label("III", 7.04, 10.54, 0.15, sea);
  add(shapes.display, rubber, 7.04, 0.028, 3.587).scale.z = 0.881;
  const [display, d] = texture(384, 540);
  decal(display, 7.04, 0.109, 3.587, 1.54, 2.17);
  target(screen, 7.04, 3.587, 1.66, 2.36, 0.12);
  function scopeDisplay() {
    d.fillStyle = "#05191e";
    d.fillRect(0, 0, 384, 540);
    d.fillStyle = sea;
    d.font = "600 37px monospace";
    d.textAlign = "center";
    d.fillText("OUTPUT", 192, 51);
    d.drawImage(osc, 0, 74, 384, 230);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 10; j++) {
        d.fillStyle = parseFloat(meters[i].style.height) > j * 10 ? (j > 7 ? "#fff1ac" : sea) : "#16363a";
        d.fillRect(59 + i * 96, 452 - j * 13, 74, 9);
      }
    d.fillStyle = ink;
    d.fillText($("#level").textContent, 192, 513);
    display.needsUpdate = true;
  }
  const view = $("#view");
  let fixed = false,
    angle = 0,
    goal = 0,
    dirty = true;
  const readout = $("#reading");
  function layout() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    const x = Math.sin(angle),
      z = Math.cos(angle);
    const pitch = (0.72 * angle) / 0.36;
    camera.position.set(x * Math.sin(pitch) * 20, Math.cos(pitch) * 20, z * Math.sin(pitch) * 20);
    camera.up.set(-x * Math.cos(pitch), Math.sin(pitch), -z * Math.cos(pitch));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const projectedWidth = 8.4 * z + 12 * x;
    const projectedHeight = (12 * z + 8.4 * x) * Math.cos(pitch) + 1.4 * Math.sin(pitch);
    const s = Math.min((w - 22) / projectedWidth, (h - 22) / projectedHeight);
    Object.assign(camera, { left: -w / 2 / s, right: w / 2 / s, top: h / 2 / s, bottom: -h / 2 / s });
    camera.updateProjectionMatrix();
    const project = (x, y, z) => {
      const v = new B.Vector3(x - 4.2, y, z - 6).project(camera);
      return [((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2];
    };
    const [ox, oy] = project(0, 0, 0),
      [ax, ay] = project(1, 0, 0),
      [bx, by] = project(0, 0, 1);
    const a = (ax - ox) / 100,
      b = (ay - oy) / 100,
      c = (bx - ox) / 100,
      e = (by - oy) / 100;
    for (const item of targets) {
      const { el, x, z, w, h, elevation } = item;
      const [u, v] = project(x - w / 2, elevation, z - h / 2);
      const mat = new DOMMatrix([a, b, c, e, u, v]);
      el.style.transform = mat.toString();
      const inv = mat.inverse();
      el.surfacePoint = (ev) => {
        const r = stage.getBoundingClientRect();
        const q = inv.transformPoint({ x: ev.clientX - r.left, y: ev.clientY - r.top });
        return [q.x / (100 * w), q.y / (100 * h)];
      };
    }
  }
  function resize() {
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    goal = fixed ? 0 : stage.clientWidth < 550 ? 0.14 : 0.36;
    angle = goal;
    layout();
    dirty = true;
  }
  document.body.classList.add("hardware");
  stage.prepend(renderer.domElement);
  view.onclick = () => {
    fixed = !fixed;
    goal = fixed ? 0 : stage.clientWidth < 550 ? 0.14 : 0.36;
    view.textContent = fixed ? "Angle ↗" : "Top ↓";
  };
  resize();
  new ResizeObserver(resize).observe(stage);
  stage.addEventListener("input", () => (dirty = true));
  for (const event of ["pointerdown", "pointerup", "pointercancel", "keydown", "keyup", "click", "blur"])
    window.addEventListener(event, () => (dirty = true), true);
  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (angle !== goal) {
      angle += (goal - angle) * (1 - Math.exp(-Math.min(70, t - last) * 0.013));
      if (Math.abs(goal - angle) < 0.001) angle = goal;
      layout();
      dirty = true;
    }
    if (!dirty && t - last < 1000 / (ctx?.state === "running" ? 40 : 8)) return;
    if (dirty) renderer.shadowMap.needsUpdate = true;
    dirty = false;
    last = t;
    for (const { input, rotor } of controls3d) {
      rotor.rotation.y = (0.5 - (input.value - input.min) / (input.max - input.min)) * 4.99;
    }
    const active = desk.querySelector("label.editing, label:focus-within, label:hover");
    readout.textContent = active ? active.querySelector("input").getAttribute("aria-label") + " " + active.querySelector("output").textContent : "";
    dynamic.forEach((f) => f());
    scopeDisplay();
    renderer.render(scene, camera);
  }
  frame(performance.now());
}
instrument().catch((e) => {
  document.body.classList.remove("hardware");
  console.warn("Using the flat mixer", e);
});
